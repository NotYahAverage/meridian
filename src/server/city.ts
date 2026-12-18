/**
 * A city that stays up like a Minecraft server: this program sits in the host's seat without a
 * screen, so the city runs for whoever joins. The owner and their friends list may join, the
 * owner sets the speed, and the clock stops while nobody is there.
 *
 *   npm run city "OwnerName" "path/to/town.meridian.json"    first time (export the city in game)
 *   npm run city                                             afterwards
 *   add the word online for an https link
 */
// @ts-ignore: the project has no @types/node
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Coop, type CoopHost, type CoopMsg } from '../net/coop';
import { finishTick } from '../sim/CitySim';
import type { City } from '../sim/City';
import { TICK_SECONDS } from '../sim/constants';
import { type SaveData, deserializeCity, migrate, serializeCity } from '../sim/save/Serializer';
import { type GameSpeed, SPEED_MULT } from '../sim/types';

declare const process: any;

const SAVE_SECONDS = 60;
const dir: string = process.env.MERIDIAN_CITY_DIR ?? 'server/data';
const cityFile = `${dir}/city.json`;
const configFile = `${dir}/city-server.json`;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
  throw new Error(message);
};
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
/** Writes beside the file and renames, so a crash cannot leave half a city. */
const writeJson = (path: string, value: unknown) => {
  writeFileSync(`${path}.tmp`, JSON.stringify(value));
  renameSync(`${path}.tmp`, path);
};
const open = (save: SaveData): City => {
  const city = deserializeCity(migrate(save));
  city.disasters.enabled = false;
  return city;
};

const args: string[] = process.argv.slice(2);
const online = args.includes('online');
const importFile = args.find((a) => a.endsWith('.json'));
const config: { owner?: string; code?: string } = existsSync(configFile) ? readJson(configFile) : {};
const owner = args.find((a) => a !== 'online' && a !== importFile) ?? config.owner ?? fail('Say who owns this city: npm run city "YourUsername" "town.meridian.json"');

mkdirSync(dir, { recursive: true });
if (importFile) {
  const save = readJson(importFile) as SaveData;
  open(save); // refuses a file that is not a city before anything is replaced
  if (existsSync(cityFile)) copyFileSync(cityFile, `${dir}/city.backup-${Date.now()}.json`);
  writeJson(cityFile, save);
}
if (!existsSync(cityFile)) fail('No city yet. In the game choose Save as / export, then: npm run city "YourUsername" "that-file.meridian.json"');

let changed = false;
const game: CoopHost = {
  city: open(readJson(cityFile)),
  speed: 1,
  saving: false,
  setSpeed: (s) => {
    if (s in SPEED_MULT) game.speed = s as GameSpeed;
  },
  loadShared: async (save) => void (game.city = open(save)),
  coopNotice: (text) => console.log(text),
  coopEnded: () => {},
};

const accounts: any = await import(new URL('../accounts.mjs', import.meta.url).href);
const { createRelay }: any = await import(new URL('../relay.mjs', import.meta.url).href);
const server = createRelay();
const inbox: CoopMsg[] = [];
const room = server.hostRoom({
  code: config.code,
  allow: (user: { id: string } | null) => accounts.accessTo(owner, user?.id),
  onMessage: (msg: CoopMsg) => inbox.push(msg),
});
const coop = new Coop(game, true, (msg) => room.send(msg));
writeJson(configFile, { owner, code: room.code });

const save = () => {
  if (!changed) return;
  try {
    finishTick(game.city!);
    writeJson(cityFile, serializeCity(game.city!));
    changed = false;
  } catch (e) {
    console.error('Saving the city failed:', (e as Error).message);
  }
};
// Registered before the tunnel's own handlers, so the city is saved before anything exits.
// SIGHUP is the console window being closed.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { save(); process.exit(0); });
setInterval(save, SAVE_SECONDS * 1000);

let last = performance.now();
let due = 0;
setInterval(() => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.25);
  last = now;
  for (const msg of inbox.splice(0)) {
    // Anything a player does is worth saving, even with the clock paused.
    if (msg.t === 'cmd') changed = true;
    coop.receive(msg);
  }
  coop.pump();
  due = coop.players.size ? due + dt * SPEED_MULT[game.speed] : 0;
  // A city too big to keep up runs slower instead of falling ever further behind.
  for (let n = 0; due >= TICK_SECONDS && n < 8; n++, due -= TICK_SECONDS) {
    coop.tick();
    changed = true;
  }
  due = Math.min(due, TICK_SECONDS);
}, 50);

const port = Number(process.env.PORT ?? 8787);
server.on('error', (e: { code?: string; message: string }) => fail(e.code === 'EADDRINUSE' ? `Port ${port} is in use: is co-op already running?` : e.message));
server.listen(port, () => {
  console.log(`\nCity server: ${game.city!.name}, owned by ${owner}\n  Join: http://localhost:${port}/?room=${room.code}`);
  if (!accounts.hasAccount(owner)) console.log(`  There is no account called "${owner}" yet: create it on this server before anyone can join.`);
  if (online) void import(new URL('../tunnel.mjs', import.meta.url).href).then((t: any) => t.openTunnel(port));
});
