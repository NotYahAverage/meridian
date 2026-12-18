// @ts-ignore: the project has no @types/node
import { mkdtempSync, rmSync } from 'node:fs';
// @ts-ignore: the project has no @types/node
import type { AddressInfo } from 'node:net';
// @ts-ignore: the project has no @types/node
import { tmpdir } from 'node:os';
// @ts-ignore: the project has no @types/node
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, no types
import { createRelay } from '../server/relay.mjs';

declare const process: { env: Record<string, string> };
const dir = mkdtempSync(join(tmpdir(), 'meridian-relay-'));
let base = '';
let server: ReturnType<typeof createRelay>;
const open: AbortController[] = [];

beforeAll(async () => {
  process.env.MERIDIAN_DATA = join(dir, 'accounts.json');
  server = createRelay();
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  open.forEach((a) => a.abort());
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers });
  return { status: res.status, body: (await res.json()) as any };
};

/** Opens a player's stream; next() gives the following message. */
async function stream(t: { room: string; id: string; secret: string }) {
  const abort = new AbortController();
  open.push(abort);
  const res = await fetch(`${base}/coop/events?room=${t.room}&id=${t.id}&secret=${t.secret}`, { signal: abort.signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  const next = async (): Promise<any> => {
    for (;;) {
      const m = /data: (.*)\n\n/.exec(buf);
      if (m) {
        buf = buf.slice(m.index + m[0].length);
        return JSON.parse(m[1]);
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buf += value;
    }
  };
  return { next };
}

const send = (t: { room: string; id: string; secret: string }, batch: unknown[]) => post(`/coop/send?room=${t.room}&id=${t.id}&secret=${t.secret}`, batch);

describe('co-op relay', () => {
  it('hands out the https address when it has one, and drops oversized entry requests', async () => {
    expect((await post('/coop/room', { name: 'a' })).body.public).toBeUndefined();
    process.env.MERIDIAN_PUBLIC_URL = 'https://example.test';
    expect((await post('/coop/room', { name: 'a' })).body.public).toBe('https://example.test');
    delete process.env.MERIDIAN_PUBLIC_URL;
    await expect(post('/coop/join', { code: 'x'.repeat(5000) })).rejects.toThrow();
  });

  it('invites by code, names signed-in players by their account, and keeps guests from posing as the host', async () => {
    const reg = await post('/account/register', { name: 'RelayTester', password: 'relay-test-only-1' }, { 'Content-Type': 'application/json' });
    expect(reg.status).toBeLessThan(300);

    const host = (await post('/coop/room', { name: 'Someone else' }, { Authorization: `Bearer ${reg.body.token}` })).body;
    expect(host.host).toBe(true);
    const hostIn = await stream(host);
    expect((await post('/coop/join', { code: 'NOPE00', name: 'x' })).status).toBe(404);
    const guest = (await post('/coop/join', { code: host.room, name: '<Bo>' })).body;
    const guestIn = await stream(guest);
    expect(await hostIn.next()).toMatchObject({ t: 'join', name: 'Bo (guest)' });
    expect(await guestIn.next()).toMatchObject({ t: 'join', name: 'RelayTester' });

    await send(guest, [{ t: 'sync', save: {} }, { t: 'tick' }, { t: 'cmd', name: 'x', args: [] }]);
    expect(await hostIn.next()).toMatchObject({ t: 'cmd' });
    await send(host, [{ t: 'tick' }]);
    expect(await guestIn.next()).toMatchObject({ t: 'tick' });
    expect((await send({ ...guest, secret: 'wrong' }, [])).status).toBe(403);

    open[0].abort();
    expect(await guestIn.next()).toMatchObject({ t: 'end' });
  });
});
