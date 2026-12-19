// Accounts for online co-op: a chosen username, a random user ID and a password; then
// each player's friends list and invite inbox. Serves POST /account/* and checks
// session tokens for the relay.
// shortcut: one JSON file held in memory, rewritten on every change; one server process only.
// Move to node:sqlite before running several processes or many thousands of accounts.
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
// OWASP scrypt setting N=2^15, r=8, p=3: 32 MiB per hash.
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

// Short, so that a copied token does not stay useful for long.
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS_PER_USER = 5;
const MAX_USERS = 10_000;
const MAX_BODY = 4096;
const MAX_FRIENDS = 100;
const MAX_INVITES = 20;
const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_ROUTES = new Set(['/account/register', '/account/login', '/account/password']);
/** For signed-in players; the value is how many calls one account may make in ten minutes. */
const SIGNED_IN = new Map([['/account/me', 600], ['/account/friends', 30], ['/account/invite', 20], ['/account/dismiss', 60]]);
const ROUTES = new Set([...PASSWORD_ROUTES, ...SIGNED_IN.keys(), '/account/logout']);
// ASCII only, so no two names can look alike through look-alike letters.
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9_-]| (?! )){1,18}[A-Za-z0-9]$/;
const BAD_LOGIN = 'Wrong name or password.';
const MIN_PASSWORD = 12;
// Words that, padded with digits or symbols, are among the first an attacker tries.
// shortcut: a short list, not a breached-password list; add one if accounts are ever attacked.
const COMMON = new Set(['password', 'passwordpassword', 'passw', 'qwerty', 'qwertyuiop', 'qwertyqwerty', 'letmein', 'letmeinplease', 'iloveyou', 'iloveyouforever', 'welcome', 'admin', 'administrator', 'meridian', 'meridiancity', 'citybuilder', 'monkey', 'dragon', 'football', 'sunshine', 'trustno', 'changeme']);
const RUNS = ['01234567890123456789', '98765432109876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm'];

const dataFile = () => resolve(process.env.MERIDIAN_DATA || resolve(dirname(fileURLToPath(import.meta.url)), 'data', 'accounts.json'));

let db = null;

function load() {
  if (db) return db;
  let json = { users: {}, sessions: {} };
  try {
    json = JSON.parse(readFileSync(dataFile(), 'utf8'));
  } catch (e) {
    // Only a missing file means "no accounts yet". A damaged one must never be overwritten.
    if (e.code !== 'ENOENT') throw new Error('account data file is unreadable');
  }
  db = { users: new Map(Object.entries(json.users)), sessions: new Map(Object.entries(json.sessions)) };
  return db;
}

function save() {
  const now = Date.now();
  for (const [key, s] of db.sessions) if (s.expires <= now) db.sessions.delete(key);
  const file = dataFile();
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const text = JSON.stringify({ users: Object.fromEntries(db.users), sessions: Object.fromEntries(db.sessions) });
    writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    pushRemote(text);
  } catch (e) {
    db = null; // forget the unsaved change, so memory and disk agree
    throw e;
  }
}

// Hosts with a wiped disk (Render's free plan) keep the accounts in Supabase as well:
// SUPABASE_URL and SUPABASE_SECRET_KEY turn that on. The table is in server/supabase.sql.
function remote() {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env;
  if (!url || !key) return null;
  // The old service_role keys (JWTs) go in Authorization too; the new sb_secret_ keys must not.
  const auth = { apikey: key, ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }) };
  return { table: `${url.replace(/\/$/, '')}/rest/v1/meridian_store`, auth };
}
let pushing = Promise.resolve();

function pushRemote(text) {
  const r = remote();
  if (!r) return;
  // One write at a time, in order, so an older save cannot land after a newer one.
  pushing = pushing.then(() => fetch(r.table, { method: 'POST', headers: { ...r.auth, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'accounts', value: text }) }).then((res) => { if (!res.ok) console.error('Supabase save failed', res.status); })).catch((e) => console.error('Supabase save failed', e.message));
}

/** Call once before serving: copies the accounts from Supabase onto the local disk. */
export async function restoreAccounts() {
  const r = remote();
  if (!r) return;
  const res = await fetch(`${r.table}?key=eq.accounts&select=value`, { headers: r.auth });
  if (!res.ok) throw new Error(`Could not read the accounts from Supabase (${res.status})`);
  const [row] = await res.json();
  if (!row) return;
  JSON.parse(row.value);
  const file = dataFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, row.value, { mode: 0o600 });
  db = null;
}

/** Fixed-window counters, in memory: a restart clears them. */
const windows = new Map();

/** Counts one attempt; returns the seconds to wait when over the limit, else 0. */
function limited(key, max, ms) {
  const now = Date.now();
  if (windows.size > 10_000) for (const [k, w] of windows) if (w.until <= now) windows.delete(k);
  let w = windows.get(key);
  if (!w || w.until <= now) windows.set(key, (w = { count: 0, until: now + ms }));
  return ++w.count > max ? Math.ceil((w.until - now) / 1000) : 0;
}

class Refusal extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function limit(key, max, ms) {
  const wait = limited(key, max, ms);
  if (wait) throw new Refusal(429, 'Too many attempts. Try again later.', wait);
}

const tokenKey = (token) => createHash('sha256').update(token).digest('hex');
const hashPassword = (password, salt) => scryptAsync(password.normalize('NFKC'), salt, 32, SCRYPT);

/** The session token in a request, if it has the right shape. */
function bearer(req) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '');
  return m ? m[1] : null;
}

// Events, not for-await: leaving that loop early destroys the socket before the 413 is sent.
function readBody(req) {
  return new Promise((done, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) return void chunks.push(chunk);
      req.pause();
      fail(new Refusal(413, 'Request too large.'));
    });
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') return body;
  } catch {
    // The parser's message quotes the body, which holds a password: drop it.
  }
  throw new Refusal(400, 'Bad request.');
}

function newSession(userId) {
  const token = randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_MS;
  const { sessions } = load(); // reloaded if a failed write dropped it during the hash
  const mine = [...sessions].filter(([, s]) => s.userId === userId);
  for (const [key] of mine.slice(0, Math.max(0, mine.length - MAX_SESSIONS_PER_USER + 1))) sessions.delete(key);
  sessions.set(tokenKey(token), { userId, expires });
  save();
  return { token, expires };
}

function checkPassword(password, name) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 128) throw new Refusal(400, `Passwords are ${MIN_PASSWORD} to 128 characters.`);
  const lower = password.normalize('NFKC').toLowerCase();
  const squeeze = (t) => t.replace(/[^a-z0-9]/g, '');
  if (new Set(lower).size < 5 || COMMON.has(lower.replace(/[^a-z]/g, '')) || RUNS.some((r) => r.includes(lower)) || squeeze(lower).includes(squeeze(name.toLowerCase()))) {
    throw new Refusal(400, 'That password is too easy to guess. Avoid your name, common words and patterns; a few unrelated words work well.');
  }
}

async function register(name, password, ip) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new Refusal(400, 'Names are 3 to 20 letters, digits, spaces, - or _, starting and ending with a letter or digit.');
  // A name of only digits could be mistaken for somebody's user ID.
  if (/^\d+$/.test(name)) throw new Refusal(400, 'Names need at least one letter.');
  checkPassword(password, name);
  // Counted only once the input is valid, so typing mistakes do not use it up.
  limit(`register:${ip}`, 10, 60 * 60_000);
  const key = name.toLowerCase();
  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt);
  // Checked after the await: two requests for one name cannot both pass.
  const { users } = load();
  if (users.has(key)) throw new Refusal(409, 'That name is taken.');
  if (users.size >= MAX_USERS) throw new Refusal(503, 'This server is not taking new accounts.');
  const id = newUserId(users);
  users.set(key, { id, name, salt: salt.toString('base64'), hash: hash.toString('base64') });
  return { name, ...newSession(id) };
}

/** Random, so that an ID says nothing about when or in what order an account was made. */
function newUserId(users) {
  const taken = new Set([...users.values()].map((u) => u.id));
  let id;
  do id = String(randomInt(100_000_000, 1_000_000_000));
  while (taken.has(id));
  return id;
}

function userById(id) {
  for (const u of load().users.values()) if (u.id === id) return u;
  return null;
}

/** The player with this username or user ID. */
function find(who) {
  const text = typeof who === 'string' ? who.trim() : '';
  const user = /^\d{9}$/.test(text) ? userById(text) : load().users.get(text.toLowerCase());
  if (!user) throw new Refusal(404, 'No player with that username or ID.');
  return user;
}

const liveInvites = (user) => (user.inbox ?? []).filter((i) => i.sent > Date.now() - INVITE_MS);
const player = (u) => ({ id: u.id, name: u.name });

/** Everything the game shows about a signed-in player. */
function profile(user) {
  const friends = (user.friends ?? []).map(userById).filter(Boolean).map(player);
  const invites = liveInvites(user).map((i) => ({ i, from: userById(i.from) })).filter((x) => x.from).map(({ i, from }) => ({ ...player(from), code: i.code, sent: i.sent }));
  return { ...player(user), friends, invites };
}

function social(path, me, { add, remove, to, code, from }) {
  if (path === '/account/friends') {
    const friends = new Set(me.friends ?? []);
    if (add !== undefined) {
      const other = find(add);
      if (other.id === me.id) throw new Refusal(400, 'That is you.');
      if (!friends.has(other.id) && friends.size >= MAX_FRIENDS) throw new Refusal(400, 'Your friends list is full.');
      friends.add(other.id);
    }
    friends.delete(remove);
    me.friends = [...friends];
    save();
  } else if (path === '/account/invite') {
    if (typeof code !== 'string' || !/^[A-Z0-9]{6}$/.test(code)) throw new Refusal(400, 'Bad invite code.');
    const other = find(to);
    if (other.id === me.id) throw new Refusal(400, 'That is you.');
    // One invite per sender, the newest, so nobody can fill another player's inbox alone.
    other.inbox = [...liveInvites(other).filter((i) => i.from !== me.id), { from: me.id, code, sent: Date.now() }].slice(-MAX_INVITES);
    save();
    return { to: player(other) };
  } else if (path === '/account/dismiss') {
    me.inbox = liveInvites(me).filter((i) => i.from !== from);
    save();
  }
  return profile(me);
}

const DUMMY_SALT = randomBytes(16);

/** The account this name and password belong to; counts against the guessing limit. */
async function authenticate(name, password) {
  if (typeof name !== 'string' || typeof password !== 'string' || name.length > 20 || password.length > 128) throw new Refusal(401, BAD_LOGIN);
  const key = name.toLowerCase();
  // Against guessing one name from many addresses.
  limit(`name:${key}`, 20, 60 * 60_000);
  const user = load().users.get(key);
  // An unknown name costs the same hash, so timing does not tell which names exist.
  const hash = await hashPassword(password, user ? Buffer.from(user.salt, 'base64') : DUMMY_SALT);
  if (!user || !timingSafeEqual(hash, Buffer.from(user.hash, 'base64'))) throw new Refusal(401, BAD_LOGIN);
  // The password may have been changed while this one was being hashed.
  if (load().users.get(key)?.hash !== user.hash) throw new Refusal(401, BAD_LOGIN);
  return { key, user };
}

async function login(name, password) {
  const { user } = await authenticate(name, password);
  return { name: user.name, ...newSession(user.id) };
}

/** Takes the current password, not a token: a stolen token must not be able to take the account. */
async function changePassword(name, password, newPassword) {
  checkPassword(newPassword, typeof name === 'string' ? name : '');
  const { key, user } = await authenticate(name, password);
  const salt = randomBytes(16);
  const hash = await hashPassword(newPassword, salt);
  const { users, sessions } = load();
  if (users.get(key)?.hash !== user.hash) throw new Refusal(401, BAD_LOGIN);
  users.set(key, { ...user, salt: salt.toString('base64'), hash: hash.toString('base64') });
  // Everyone signed in with the old password is signed out, a thief included.
  for (const [token, s] of sessions) if (s.userId === user.id) sessions.delete(token);
  return { name: user.name, ...newSession(user.id) };
}

function send(res, status, body, headers = {}) {
  // Any origin is safe here: no cookies, so a foreign page has nothing to borrow.
  res.writeHead(status, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  });
  res.end(body ? JSON.stringify(body) : undefined);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * The player's address, for rate limits. Behind a tunnel every request arrives from this
 * computer, so with MERIDIAN_TRUST_PROXY set the address the tunnel appended (the last one;
 * earlier ones are whatever the sender claimed) is used instead.
 */
export function clientIp(req) {
  const ip = req.socket.remoteAddress ?? '';
  // Render's proxy is not loopback; the address it appended (the last one) is the real client.
  if (process.env.MERIDIAN_TRUST_PROXY === 'render') return req.headers['x-forwarded-for']?.split(',').pop().trim() || ip;
  if (!process.env.MERIDIAN_TRUST_PROXY || !LOOPBACK.has(ip)) return ip;
  return req.headers['x-forwarded-for']?.split(',').pop().trim() || ip;
}

/** What this account is to the player `ownerName`: 'owner', 'friend' or null. */
export function accessTo(ownerName, userId) {
  const owner = load().users.get(ownerName.toLowerCase());
  if (!owner || !userId) return null;
  if (owner.id === userId) return 'owner';
  return owner.friends?.includes(userId) ? 'friend' : null;
}

export const hasAccount = (name) => load().users.has(name.toLowerCase());

/** Serves the account routes. Returns false, untouched, for any other URL. */
export async function handleAccountRequest(req, res) {
  const path = (req.url ?? '').split('?')[0];
  if (!ROUTES.has(path)) return false;
  try {
    if (req.method === 'OPTIONS') send(res, 204);
    else if (req.method !== 'POST') send(res, 405, { error: 'Use POST.' }, { Allow: 'POST, OPTIONS' });
    else if (path === '/account/logout') {
      const token = bearer(req);
      if (token && load().sessions.delete(tokenKey(token))) save();
      send(res, 204);
    } else if (SIGNED_IN.has(path)) {
      const user = await sessionUser(bearer(req));
      if (!user) throw new Refusal(401, 'Sign in again.');
      limit(`${path}:${user.id}`, SIGNED_IN.get(path), 10 * 60_000);
      const body = await readJson(req);
      // Read again: the account may have changed while the body arrived.
      send(res, 200, social(path, userById(user.id), body));
    } else {
      const ip = clientIp(req);
      if (path !== '/account/register') limit(`login:${ip}`, 10, 10 * 60_000);
      const { name, password, newPassword } = await readJson(req);
      if (path === '/account/register') send(res, 200, await register(name, password, ip));
      else if (path === '/account/login') send(res, 200, await login(name, password));
      else send(res, 200, await changePassword(name, password, newPassword));
    }
  } catch (e) {
    if (e instanceof Refusal) {
      // The rest of an oversized body is never read, so the connection cannot be reused.
      const headers = e.status === 413 ? { Connection: 'close' } : e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {};
      send(res, e.status, { error: e.message }, headers);
    } else {
      console.error('account request failed:', e.code ?? e.name);
      if (!res.headersSent) send(res, 500, { error: 'The server could not do that.' });
    }
  }
  return true;
}

/** The stored account a live session token belongs to, or null. */
async function sessionUser(token) {
  if (typeof token !== 'string' || token.length !== 43) return null;
  const s = load().sessions.get(tokenKey(token));
  return s && s.expires > Date.now() ? userById(s.userId) : null;
}

/** Whose session this token is, or null when it is unknown or expired. */
export async function verifyToken(token) {
  try {
    const user = await sessionUser(token);
    return user && player(user);
  } catch (e) {
    console.error('account check failed:', e.message);
    return null;
  }
}
