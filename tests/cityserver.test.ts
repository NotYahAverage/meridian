// @ts-ignore: the project has no @types/node
import { mkdtempSync, rmSync } from 'node:fs';
// @ts-ignore: the project has no @types/node
import { tmpdir } from 'node:os';
// @ts-ignore: the project has no @types/node
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
// @ts-ignore: plain JS module without types
import { createRelay } from '../server/relay.mjs';
// @ts-ignore: plain JS module without types
import { accessTo } from '../server/accounts.mjs';

const dir = mkdtempSync(join(tmpdir(), 'meridian-city-'));
vi.stubEnv('MERIDIAN_DATA', join(dir, 'accounts.json'));
const server = createRelay();
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`;

afterAll(() => {
  server.closeAllConnections();
  server.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const post = async (path: string, body: object, token?: string) => {
  const res = await fetch(url + path, { method: 'POST', body: JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: (await res.json()) as any };
};
const signUp = async (name: string) => (await post('/account/register', { name, password: 'correct horse battery' })).body.token as string;

describe('city server room', () => {
  it('lets in only the owner and their friends, and only the owner sets the speed', async () => {
    const [own, pal, other] = [await signUp('Owner'), await signUp('Pal'), await signUp('Other')];
    await post('/account/friends', { add: 'Pal' }, own);
    const heard: any[] = [];
    const room = server.hostRoom({ code: 'CITY22', allow: (u: { id: string } | null) => accessTo('Owner', u?.id), onMessage: (m: unknown) => heard.push(m) });
    expect(room.code).toBe('CITY22');

    const join = (token?: string) => post('/coop/join', { code: 'CITY22', name: 'x' }, token);
    expect((await join()).status).toBe(403);
    expect((await join(other)).status).toBe(403);
    const owner = (await join(own)).body;
    const friend = (await join(pal)).body;
    expect([owner.owner, friend.owner]).toEqual([true, false]);

    const send = (t: any, speed: number) => post(`/coop/send?room=CITY22&id=${t.id}&secret=${t.secret}`, [{ t: 'speed', speed }]);
    await send(friend, 3);
    await send(owner, 2);
    expect(heard).toEqual([{ t: 'speed', speed: 2 }]);
  });
});
