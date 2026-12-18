/**
 * The signed-in account for online co-op. Guests need none: an invite code is enough,
 * an account only adds a name that stays yours.
 */

const KEY = 'meridian.account';

interface Stored {
  token: string;
  name: string;
  /** The server that issued the token; it is never to be sent anywhere else. */
  server: string;
  expires: number;
}

/** The server's HTTP origin, from an http(s) or ws(s) address; null if it is neither. */
function origin(serverUrl: string): string | null {
  try {
    const url = new URL(serverUrl.replace(/^ws/i, 'http'));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Whether a password or token would cross a network unencrypted. Accounts refuse such servers. */
export function isInsecureServer(serverUrl: string): boolean {
  const server = origin(serverUrl);
  if (!server) return false;
  const url = new URL(server);
  return url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function read(): Stored | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    return s && s.expires > Date.now() ? s : null;
  } catch {
    return null;
  }
}

/**
 * The current session, or null. Pass the server about to receive the token: a session
 * from a different server is then not returned.
 */
export function getSession(serverUrl?: string): { token: string; name: string } | null {
  const s = read();
  if (!s || (serverUrl !== undefined && s.server !== origin(serverUrl))) return null;
  return { token: s.token, name: s.name };
}

async function post(server: string, path: string, init: RequestInit): Promise<Response> {
  try {
    // No redirects: one could carry the password on to another address.
    return await fetch(server + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), ...init });
  } catch {
    throw new Error('Could not reach the server.');
  }
}

async function signIn(path: string, serverUrl: string, fields: { name: string; password: string; newPassword?: string }): Promise<{ token: string; name: string }> {
  const server = origin(serverUrl);
  if (!server) throw new Error('That is not a server address.');
  if (isInsecureServer(serverUrl)) throw new Error('This server is not encrypted, so signing in is turned off. You can still play as a guest.');
  const res = await post(server, path, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) });
  const body = (await res.json().catch(() => null)) as { token?: string; name?: string; expires?: number; error?: string } | null;
  if (!res.ok || !body?.token || !body.name || !body.expires) throw new Error(body?.error ?? 'The server did not accept that.');
  const stored: Stored = { token: body.token, name: body.name, expires: body.expires, server };
  try {
    localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    throw new Error('Signed in, but this device would not keep the session.');
  }
  return { token: stored.token, name: stored.name };
}

export function register(serverUrl: string, name: string, password: string): Promise<{ token: string; name: string }> {
  return signIn('/account/register', serverUrl, { name, password });
}

export function login(serverUrl: string, name: string, password: string): Promise<{ token: string; name: string }> {
  return signIn('/account/login', serverUrl, { name, password });
}

/** Sets a new password, which signs this account out everywhere else. */
export function changePassword(serverUrl: string, name: string, password: string, newPassword: string): Promise<{ token: string; name: string }> {
  return signIn('/account/password', serverUrl, { name, password, newPassword });
}

export interface Player {
  id: string;
  name: string;
}
export interface Invite extends Player {
  /** The room code of the city. */
  code: string;
  sent: number;
}
export interface Profile extends Player {
  friends: Player[];
  invites: Invite[];
}

/** The server the signed-in account lives on; invites are to cities there. */
export function sessionServer(): string | null {
  return read()?.server ?? null;
}

/** A call made as the signed-in player. */
async function call<T>(path: string, fields: object = {}): Promise<T> {
  const s = read();
  if (!s) throw new Error('Sign in first.');
  const res = await post(s.server, path, { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` }, body: JSON.stringify(fields) });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  // The server no longer knows this session: forget it, unless a newer one has replaced it.
  if (res.status === 401 && read()?.token === s.token) localStorage.removeItem(KEY);
  if (!res.ok || !body) throw new Error(body?.error ?? 'The server did not accept that.');
  return body;
}

/** Your username and ID, your friends and your inbox. */
export const getProfile = (): Promise<Profile> => call('/account/me');
/** Adds by username or user ID. */
export const addFriend = (who: string): Promise<Profile> => call('/account/friends', { add: who });
export const removeFriend = (id: string): Promise<Profile> => call('/account/friends', { remove: id });
/** Puts an invite to the city with this room code in a player's inbox. */
export const sendInvite = (to: string, code: string): Promise<{ to: Player }> => call('/account/invite', { to, code });
export const dismissInvite = (from: string): Promise<Profile> => call('/account/dismiss', { from });

/** Forgets the session here, then asks its server to end it. Never fails. */
export async function logout(): Promise<void> {
  const s = read();
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored that we could reach.
  }
  // If the server is unreachable the token simply runs out on its own.
  if (s) await post(s.server, '/account/logout', { headers: { Authorization: `Bearer ${s.token}` } }).catch(() => {});
}
