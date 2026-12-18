import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-ignore: the project has no @types/node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
// @ts-ignore
import { createServer } from 'node:http';
// @ts-ignore
import { tmpdir } from 'node:os';
// @ts-ignore
import { join } from 'node:path';
// @ts-ignore: plain JS module without types
import { clientIp, handleAccountRequest, verifyToken } from '../server/accounts.mjs';
import { addFriend, changePassword, dismissInvite, getProfile, getSession, isInsecureServer, login, logout, register, removeFriend, sendInvite } from '../src/net/account';

const HOUR = 3_600_000;
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'staple under the bridge';
let dir = '';
let url = '';
let server: any;
let clock = Date.now();

function listen(handle: (req: any, res: any) => Promise<boolean>): Promise<any> {
  const s = createServer(async (req: any, res: any) => {
    if (!(await handle(req, res))) res.writeHead(418).end();
  });
  return new Promise((done) => s.listen(0, '127.0.0.1', () => done(s)));
}

async function post(path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url + path, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as any };
}

const stored = () => readFileSync(join(dir, 'accounts.json'), 'utf8') as string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'meridian-accounts-'));
  vi.stubEnv('MERIDIAN_DATA', join(dir, 'accounts.json'));
  server = await listen(handleAccountRequest);
  url = `http://127.0.0.1:${server.address().port}`;
});

// Each test starts hours after the last, so no rate limit carries over.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime((clock += 2 * HOUR));
});

afterAll(() => {
  server.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('accounts', () => {
  it('registers, signs in, verifies and signs out, keeping no secrets on disk', async () => {
    const made = await post('/account/register', { name: 'Ada Lovelace', password: PASSWORD });
    expect(made.status).toBe(200);
    expect(made.headers.get('access-control-allow-origin')).toBe('*');
    expect(await verifyToken(made.body.token)).toEqual({ id: expect.any(String), name: 'Ada Lovelace' });

    // The name is matched without case and keeps the spelling it was made with.
    const again = await post('/account/login', { name: 'ada lovelace', password: PASSWORD });
    expect(again.body.name).toBe('Ada Lovelace');
    expect(again.body.token).not.toBe(made.body.token);

    expect(stored()).not.toContain(PASSWORD);
    expect(stored()).not.toContain(made.body.token);

    expect((await post('/account/logout', undefined, { Authorization: `Bearer ${again.body.token}` })).status).toBe(204);
    expect(await verifyToken(again.body.token)).toBeNull();
    expect(await verifyToken(made.body.token)).not.toBeNull();
  });

  it('gives a wrong password and an unknown name the same answer', async () => {
    await post('/account/register', { name: 'constructor', password: PASSWORD });
    const wrong = await post('/account/login', { name: 'constructor', password: 'not the password' });
    const unknown = await post('/account/login', { name: 'nobody here', password: PASSWORD });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body).toEqual(unknown.body);
    expect((await post('/account/login', { name: '__proto__', password: PASSWORD })).status).toBe(401);
  });

  it('lets only one of two simultaneous registrations take a name', async () => {
    const both = await Promise.all(['Twin', 'twin'].map((name) => post('/account/register', { name, password: PASSWORD })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('refuses bad input', async () => {
    const log = vi.spyOn(console, 'error');
    for (const name of ['ab', 'a'.repeat(21), ' lead', 'trail ', 'two  spaces', '<b>x</b>', 'Аda', 12, undefined]) {
      expect((await post('/account/register', { name, password: PASSWORD })).status, String(name)).toBe(400);
    }
    for (const password of ['short', 'x'.repeat(129), 12345678, undefined]) {
      expect((await post('/account/register', { name: 'Grace', password })).status).toBe(400);
    }
    // Long enough, and still among the first guesses.
    for (const password of ['passwordpassword', 'Password1234!', '123456789012', 'aaaaaaaaaaaaaa', 'qwertyuiopas', 'xx-Grace-Hopper-99']) {
      expect((await post('/account/register', { name: 'Grace Hopper', password })).status, password).toBe(400);
    }
    for (const body of ['{"password":"hunter2hunter2', 'null', '']) {
      expect((await post('/account/register', body)).status).toBe(400);
    }
    expect((await post('/account/register', { name: 'Grace', password: 'x'.repeat(5000) })).status).toBe(413);
    expect((await fetch(`${url}/account/login`)).status).toBe(405);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('answers the preflight from the desktop build and leaves other URLs alone', async () => {
    const pre = await fetch(`${url}/account/login`, { method: 'OPTIONS', headers: { Origin: 'app://meridian' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toContain('Authorization');
    expect((await post('/account/other')).status).toBe(418);
    expect((await post('/rooms')).status).toBe(418);
  });

  it('limits sign-in and registration attempts, then lets up', async () => {
    const guess = () => post('/account/login', { name: 'whoever', password: 'guess guess' });
    for (let i = 0; i < 10; i++) expect((await guess()).status).toBe(401);
    const blocked = await guess();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    vi.setSystemTime((clock += HOUR));
    expect((await guess()).status).toBe(401);

    for (let i = 0; i < 10; i++) expect((await post('/account/register', { name: `bulk ${i}`, password: PASSWORD })).status).toBe(200);
    expect((await post('/account/register', { name: 'bulk 10', password: PASSWORD })).status).toBe(429);
  });

  it('signs every other session out when the password changes, and needs the old password', async () => {
    const { body: thief } = await post('/account/register', { name: 'Victim', password: PASSWORD });
    const change = (password: string, newPassword: string, headers = {}) => post('/account/password', { name: 'Victim', password, newPassword }, headers);

    // A token alone, however valid, cannot change it.
    expect((await change('not the password', NEW_PASSWORD, { Authorization: `Bearer ${thief.token}` })).status).toBe(401);
    expect((await change(PASSWORD, 'short')).status).toBe(400);
    expect(await verifyToken(thief.token)).not.toBeNull();

    const changed = await change(PASSWORD, NEW_PASSWORD);
    expect(changed.status).toBe(200);
    expect(await verifyToken(thief.token)).toBeNull();
    expect(await verifyToken(changed.body.token)).not.toBeNull();
    expect((await post('/account/login', { name: 'Victim', password: PASSWORD })).status).toBe(401);
    expect((await post('/account/login', { name: 'Victim', password: NEW_PASSWORD })).status).toBe(200);
  });

  it('stops guessing at one name', async () => {
    await post('/account/register', { name: 'Target', password: PASSWORD });
    // Ten minutes apart, so that only the per-name limit can be what stops it.
    for (let i = 0; i < 20; i++) {
      if (i === 10) vi.setSystemTime((clock += HOUR / 5));
      expect((await post('/account/login', { name: 'Target', password: 'guess guess' })).status).toBe(401);
    }
    vi.setSystemTime((clock += HOUR / 5));
    expect((await post('/account/login', { name: 'target', password: PASSWORD })).status).toBe(429);
  });

  it('expires tokens and rejects made-up ones', async () => {
    const { body } = await post('/account/register', { name: 'Expiring', password: PASSWORD });
    vi.setSystemTime(body.expires - 1000);
    expect(await verifyToken(body.token)).not.toBeNull();
    vi.setSystemTime(body.expires + 1000);
    expect(await verifyToken(body.token)).toBeNull();
    for (const bad of ['', 'x'.repeat(43), undefined, null, 5]) expect(await verifyToken(bad)).toBeNull();
  });

  it('keeps sessions across a restart, and never overwrites a damaged data file', async () => {
    const { body } = await post('/account/register', { name: 'Persistent', password: PASSWORD });
    const restart = async () => {
      vi.resetModules();
      // @ts-ignore
      const fresh = await import('../server/accounts.mjs');
      expect(fresh.verifyToken).not.toBe(verifyToken);
      return fresh;
    };
    expect((await (await restart()).verifyToken(body.token))?.name).toBe('Persistent');

    const good = stored();
    writeFileSync(join(dir, 'accounts.json'), '{"users":');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = await listen((await restart()).handleAccountRequest);
    const res = await fetch(`http://127.0.0.1:${broken.address().port}/account/register`, { method: 'POST', body: JSON.stringify({ name: 'Newcomer', password: PASSWORD }) });
    expect(res.status).toBe(500);
    expect(stored()).toBe('{"users":');
    broken.close();
    log.mockRestore();
    writeFileSync(join(dir, 'accounts.json'), good);
  });
});

describe('friends and invites', () => {
  const sign = async (name: string) => {
    const { token } = (await post('/account/register', { name, password: PASSWORD })).body;
    const as = async (path: string, body: object = {}) => post(path, body, { Authorization: `Bearer ${token}` });
    return { as, me: (await as('/account/me')).body };
  };

  it('gives every player a random nine-digit user ID', async () => {
    const ids: string[] = [];
    for (const name of ['Id One', 'Id Two', 'Id Three']) ids.push((await sign(name)).me.id);
    expect(ids.every((id) => /^[1-9]\d{8}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(3);
    expect(Number(ids[1]) - Number(ids[0])).not.toBe(1); // not handed out in order
    expect((await post('/account/register', { name: '123456789', password: PASSWORD })).status).toBe(400);
  });

  it('finds players by username or ID, and keeps invites until the other player is back', async () => {
    const ann = await sign('Ann');
    const ben = await sign('Ben');
    const friend = { id: ben.me.id, name: 'Ben' };

    expect((await ann.as('/account/friends', { add: 'bEn' })).body.friends).toEqual([friend]);
    expect((await ann.as('/account/friends', { add: ben.me.id })).body.friends).toEqual([friend]);
    expect((await ann.as('/account/friends', { add: 'Nobody At All' })).status).toBe(404);
    expect((await ann.as('/account/friends', { add: 'Ann' })).status).toBe(400);
    expect((await ann.as('/account/friends', { remove: ben.me.id })).body.friends).toEqual([]);

    // Ben is not asking for anything while these arrive; a second one replaces the first.
    expect((await ann.as('/account/invite', { to: 'Ben', code: 'AAAAAA' })).body.to).toEqual(friend);
    await ann.as('/account/invite', { to: ben.me.id, code: 'BBBBBB' });
    vi.setSystemTime((clock += 24 * HOUR));
    const { invites } = (await ben.as('/account/me')).body;
    expect(invites).toEqual([{ id: ann.me.id, name: 'Ann', code: 'BBBBBB', sent: expect.any(Number) }]);

    expect((await ben.as('/account/dismiss', { from: ann.me.id })).body.invites).toEqual([]);
    await ann.as('/account/invite', { to: 'Ben', code: 'CCCCCC' }); // Ann's token is a day old, still good
    vi.setSystemTime((clock += 7 * 24 * HOUR - 1000));
    expect(await verifyToken('x'.repeat(43))).toBeNull();
    const later = (await post('/account/login', { name: 'Ben', password: PASSWORD })).body.token;
    vi.setSystemTime((clock += 2000));
    expect((await post('/account/me', {}, { Authorization: `Bearer ${later}` })).body.invites).toEqual([]);
  });

  it('refuses strangers, bad codes, self-invites and floods', async () => {
    const eve = await sign('Eve');
    await sign('Fay');
    for (const path of ['/account/me', '/account/friends', '/account/invite', '/account/dismiss']) {
      expect((await post(path, {})).status, path).toBe(401);
      expect((await post(path, {}, { Authorization: `Bearer ${'x'.repeat(43)}` })).status, path).toBe(401);
    }
    for (const code of ['abc', 'http://evil', undefined]) expect((await eve.as('/account/invite', { to: 'Fay', code })).status).toBe(400);
    expect((await eve.as('/account/invite', { to: 'Eve', code: 'AAAAAA' })).status).toBe(400);
    for (let i = 4; i < 20; i++) await eve.as('/account/invite', { to: 'Fay', code: 'AAAAAA' });
    expect((await eve.as('/account/invite', { to: 'Fay', code: 'AAAAAA' })).status).toBe(429);
  });
});

describe('address behind a tunnel', () => {
  it('is the one the tunnel appended, and only when a tunnel is expected', () => {
    const from = (remoteAddress: string, forwarded?: string) => clientIp({ socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } });
    expect(from('127.0.0.1', '6.6.6.6, 203.0.113.9')).toBe('127.0.0.1');
    vi.stubEnv('MERIDIAN_TRUST_PROXY', '1');
    expect(from('127.0.0.1', '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
    expect(from('::1')).toBe('::1');
    // A direct caller cannot choose its own address.
    expect(from('192.168.1.20', '6.6.6.6')).toBe('192.168.1.20');
    vi.stubEnv('MERIDIAN_TRUST_PROXY', '');
  });
});

describe('account client', () => {
  it('adds a friend and delivers an invite through the client', async () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) });
    await register(url, 'Guest Gus', PASSWORD);
    const gus = await getProfile();
    await register(url, 'Host Hal', PASSWORD);
    expect((await addFriend(gus.id)).friends).toEqual([{ id: gus.id, name: 'Guest Gus' }]);
    expect((await sendInvite(gus.id, 'ZZ22ZZ')).to.name).toBe('Guest Gus');
    expect((await removeFriend(gus.id)).friends).toEqual([]);
    await login(url, 'Guest Gus', PASSWORD);
    const [invite] = (await getProfile()).invites;
    expect(invite.name).toBe('Host Hal');
    expect((await dismissInvite(invite.id)).invites).toEqual([]);
    // A session the server has ended is forgotten here too.
    const stored = items.get('meridian.account')!;
    await logout();
    items.set('meridian.account', stored);
    await expect(getProfile()).rejects.toThrow('Sign in again.');
    expect(getSession()).toBeNull();
  });

  it('keeps a session for its own server only, and ends it on sign-out', async () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) });
    const ws = url.replace('http', 'ws');

    await register(ws, 'Client One', PASSWORD);
    await expect(register(ws, 'Client One', PASSWORD)).rejects.toThrow('That name is taken.');
    const { token } = await login(url, 'Client One', PASSWORD);
    expect(getSession()).toEqual({ token, name: 'Client One' });
    expect(getSession(ws)).toEqual({ token, name: 'Client One' });
    expect(getSession('wss://elsewhere.example')).toBeNull();

    // A half-typed server address is no session, not a crash.
    for (const typed of ['', '192.168.1.20:8787', 'http://', 'localhost:8787']) expect(getSession(typed), typed).toBeNull();
    const after = await changePassword(url, 'Client One', PASSWORD, NEW_PASSWORD);
    expect(await verifyToken(token)).toBeNull();
    expect(getSession(url)).toEqual(after);

    await logout();
    expect(getSession()).toBeNull();
    expect(await verifyToken(after.token)).toBeNull();
    await expect(login('http://127.0.0.1:1', 'Client One', PASSWORD)).rejects.toThrow('Could not reach the server.');
  });

  it('never sends a password across a network in the clear', async () => {
    const sent = vi.spyOn(globalThis, 'fetch');
    await expect(login('http://192.168.1.20:8787', 'Client One', PASSWORD)).rejects.toThrow('not encrypted');
    await expect(register('ws://play.example', 'Client One', PASSWORD)).rejects.toThrow('not encrypted');
    expect(sent).not.toHaveBeenCalled();
    sent.mockRestore();
    expect(isInsecureServer('ws://192.168.1.20:8080')).toBe(true);
    expect(isInsecureServer('ws://localhost:8080')).toBe(false);
    expect(isInsecureServer('wss://play.example')).toBe(false);
    expect(isInsecureServer('not a url')).toBe(false);
  });
});
