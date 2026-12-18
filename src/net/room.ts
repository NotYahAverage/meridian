/** The connection to a co-op relay (server/relay.mjs): server-sent events down, POST up. */
import { getSession } from './account';
import type { CoopMsg } from './coop';

export interface Room {
  code: string;
  /** The relay this room is on. */
  server: string;
  /** What to send a friend. */
  link: string;
  isHost: boolean;
  /** Joined a city server as its owner, who sets the speed there. */
  isOwner: boolean;
  send(msg: CoopMsg): void;
  listen(onMsg: (msg: CoopMsg) => void, onLost: () => void): void;
  close(): void;
}

interface Ticket { room: string; id: string; secret: string; host: boolean; lan?: string; public?: string; owner?: boolean }

async function enter(server: string, path: string, body: object): Promise<Room> {
  const base = `${server.replace(/\/+$/, '')}/coop`;
  let res: Response;
  const session = getSession(server);
  const auth: Record<string, string> = session ? { Authorization: `Bearer ${session.token}` } : {};
  try {
    res = await fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the server');
  }
  const out = (await res.json().catch(() => ({}))) as Ticket & { error?: string };
  if (!res.ok) throw new Error(out.error ?? `Server error ${res.status}`);
  const who = `room=${out.room}&id=${out.id}&secret=${out.secret}`;
  let events: EventSource | null = null;
  let queue: CoopMsg[] = [];
  let sending = false;
  let lost = (): void => undefined;

  // One request at a time keeps messages in order; whatever piles up goes in the next one.
  const flush = async (): Promise<void> => {
    if (sending || !queue.length) return;
    sending = true;
    const batch = queue;
    queue = [];
    try {
      const r = await fetch(`${base}/send?${who}`, { method: 'POST', body: JSON.stringify(batch) });
      if (!r.ok) throw new Error(String(r.status));
    } catch {
      lost();
      return;
    }
    sending = false;
    void flush();
  };

  return {
    code: out.room,
    server,
    // The server's https address if it has one. Otherwise "localhost" means nothing on a
    // friend's computer: use this one's network address.
    link: `${out.public || (/\/\/(localhost|127\.0\.0\.1)\b/.test(server) && out.lan) || server.replace(/\/+$/, '')}/?room=${out.room}`,
    isHost: out.host,
    isOwner: !!out.owner,
    send(msg) {
      queue.push(msg);
      // Let messages made in the same frame travel together.
      queueMicrotask(() => void flush());
    },
    listen(onMsg, onLost) {
      lost = onLost;
      events = new EventSource(`${base}/events?${who}`);
      events.onmessage = (e) => onMsg(JSON.parse(e.data as string) as CoopMsg);
      // A dropped stream would lose actions, so it ends the session rather than reconnecting.
      events.onerror = () => {
        events?.close();
        onLost();
      };
    },
    close() {
      events?.close();
      queue = [];
    },
  };
}

export const openRoom = (server: string, name: string): Promise<Room> => enter(server, 'room', { name });
export const joinRoom = (server: string, code: string, name: string): Promise<Room> => enter(server, 'join', { code: code.trim().toUpperCase(), name });
