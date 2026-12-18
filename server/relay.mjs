// Co-op relay for Meridian. Passes messages between the host and the guests of a
// room, and serves the built game so friends only need a link. No dependencies.
//   npm run coop        then open http://localhost:8787
//   npm run online      the same, with an https link for friends elsewhere (online.mjs)
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIST = resolve(fileURLToPath(import.meta.url), '../../dist');
const MAX_PLAYERS = 8;
const MAX_ROOMS = 100;
/** A whole city travels in one message, from the host. Everything else is small. */
const MAX_BODY = 64 * 1024 * 1024;
const MAX_GUEST_BODY = 1024 * 1024;
const MAX_ENTRY_BODY = 4096;
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary' };

// Accounts are optional: without them players join under the name they type.
let accounts = null;
const accountsFile = new URL('./accounts.mjs', import.meta.url);
if (existsSync(accountsFile)) accounts = await import(accountsFile);

/** This computer's address on the local network, for invite links. */
function lanAddress(port) {
  const nic = Object.values(networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal);
  return nic ? `http://${nic.address}:${port}` : undefined;
}

export function createRelay() {
  const rooms = new Map();
  const misses = new Map();

  const code = () => Array.from(randomBytes(6), (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
  const emit = (p, msg) => p.res?.write(`data: ${JSON.stringify(msg)}\n\n`);
  const reply = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const clientIp = (req) => accounts?.clientIp(req) ?? req.socket.remoteAddress;

  function readBody(req, max) {
    return new Promise((done, fail) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > max) return req.destroy();
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          done(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (e) {
          fail(e);
        }
      });
      req.on('error', fail);
    });
  }

  async function signedIn(req) {
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    return token && accounts ? accounts.verifyToken(token) : null;
  }

  function playerName(user, typed) {
    if (user) return user.name;
    const name = String(typed ?? '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 24) || 'Player';
    // Account names cannot hold parentheses, so nobody can pass for a signed-in player.
    return accounts ? `${name} (guest)` : name;
  }

  function add(room, name, host) {
    const p = { id: randomBytes(6).toString('hex'), secret: randomBytes(18).toString('hex'), name, host, res: null };
    room.players.set(p.id, p);
    // A player who never opens their stream gives the seat back.
    setTimeout(() => !p.res && drop(room, p), 30_000).unref();
    return p;
  }

  function drop(room, p) {
    if (!room.players.delete(p.id)) return;
    p.res?.end();
    if (p.host) {
      for (const other of [...room.players.values()]) {
        emit(other, { t: 'end' });
        other.res?.end();
      }
      rooms.delete(room.code);
    } else for (const other of room.players.values()) if (other.host) emit(other, { t: 'leave', id: p.id, name: p.name });
  }

  /** The host speaks to every guest; a guest only to the host, and only to ask. */
  function forward(room, p, msg) {
    if (p.host) {
      if (!['sync', 'tick', 'cmd', 'speed'].includes(msg?.t)) return;
      for (const other of room.players.values()) if (!other.host) emit(other, msg);
    } else if (msg?.t === 'cmd' || msg?.t === 'resync' || (msg?.t === 'speed' && p.owner)) {
      for (const other of room.players.values()) if (other.host) emit(other, msg);
    }
  }

  /**
   * A host living in this process (the city server). `allow(user)` answers 'owner', 'friend'
   * or nothing for each person joining. Returns the function that sends the host's messages.
   */
  function hostRoom({ code: roomCode = code(), allow, onMessage }) {
    const room = { code: roomCode, players: new Map(), allow };
    rooms.set(roomCode, room);
    const p = add(room, 'City server', true);
    p.res = { write: (line) => onMessage(JSON.parse(line.slice('data: '.length))), end: () => {} };
    return { code: roomCode, send: (msg) => forward(room, p, msg) };
  }

  /** Six-letter codes are only safe if guessing them is slow. */
  function guessing(req, missed) {
    const ip = clientIp(req);
    const now = Date.now();
    const m = misses.get(ip);
    const fresh = !m || now - m.since > 60_000;
    if (missed) misses.set(ip, fresh ? { since: now, n: 1 } : { since: m.since, n: m.n + 1 });
    return !fresh && m.n >= 10;
  }

  async function coop(req, res, url) {
    const path = url.pathname.slice('/coop/'.length);
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method === 'POST' && path === 'room') {
      const body = await readBody(req, MAX_ENTRY_BODY);
      if (rooms.size >= MAX_ROOMS) return reply(res, 503, { error: 'The server is full' });
      const room = { code: code(), players: new Map() };
      rooms.set(room.code, room);
      const p = add(room, playerName(await signedIn(req), body.name), true);
      // The https address friends should use, when there is one.
      return reply(res, 200, { room: room.code, id: p.id, secret: p.secret, host: true, lan: lanAddress(req.socket.localPort), public: process.env.MERIDIAN_PUBLIC_URL });
    }
    if (req.method === 'POST' && path === 'join') {
      const body = await readBody(req, MAX_ENTRY_BODY);
      if (guessing(req, false)) return reply(res, 429, { error: 'Too many wrong codes. Try again in a minute.' });
      const room = rooms.get(String(body.code));
      if (!room) {
        guessing(req, true);
        return reply(res, 404, { error: 'No city with that code' });
      }
      if (room.players.size >= MAX_PLAYERS) return reply(res, 403, { error: 'That city is full' });
      const user = await signedIn(req);
      const access = room.allow?.(user);
      if (room.allow && !access) return reply(res, 403, { error: 'Only the owner and their friends can join this city. Sign in first.' });
      const p = add(room, playerName(user, body.name), false);
      p.owner = access === 'owner';
      return reply(res, 200, { room: room.code, id: p.id, secret: p.secret, host: false, owner: p.owner, public: process.env.MERIDIAN_PUBLIC_URL });
    }
    const room = rooms.get(url.searchParams.get('room'));
    const p = room?.players.get(url.searchParams.get('id'));
    if (!p || p.secret !== url.searchParams.get('secret')) return reply(res, 403, { error: 'Not in this room' });
    if (req.method === 'GET' && path === 'events') {
      if (p.res) return reply(res, 409, { error: 'Already connected' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write(': hello\n\n');
      p.res = res;
      const alive = setInterval(() => res.write(': alive\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(alive);
        drop(room, p);
      });
      // Both sides are now listening: tell the host about the guest (and the guest about the host).
      if (!p.host) for (const other of room.players.values()) if (other.host) {
        emit(other, { t: 'join', id: p.id, name: p.name });
        emit(p, { t: 'join', id: other.id, name: other.name });
      }
      return;
    }
    if (req.method === 'POST' && path === 'send') {
      const batch = await readBody(req, p.host ? MAX_BODY : MAX_GUEST_BODY);
      if (!Array.isArray(batch)) return reply(res, 400, { error: 'Bad message' });
      for (const msg of batch) forward(room, p, msg);
      return reply(res, 200, {});
    }
    reply(res, 404, { error: 'Not found' });
  }

  function serveGame(req, res, url) {
    let path;
    try {
      path = resolve(join(DIST, decodeURIComponent(url.pathname)));
    } catch {
      return res.writeHead(400).end();
    }
    if (path === DIST) path = join(DIST, 'index.html');
    if (!path.startsWith(DIST + sep) || !existsSync(path) || !statSync(path).isFile()) return res.writeHead(404).end('Not found. Build the game first: npm run build');
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://relay');
      // The dev server and the desktop app run on other origins. No cookies are used.
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (url.pathname.startsWith('/coop/')) return await coop(req, res, url);
      if (accounts && url.pathname.startsWith('/account/') && (await accounts.handleAccountRequest(req, res))) return;
      serveGame(req, res, url);
    } catch (e) {
      console.error(e.message);
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  server.hostRoom = hostRoom;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 8787);
  await (await import('./accounts.mjs')).restoreAccounts();
  createRelay().listen(port, () => console.log(`Meridian co-op on http://localhost:${port}`));
}
