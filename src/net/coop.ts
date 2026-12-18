/**
 * Shared cities. Everyone runs the same simulation; the host decides the order
 * of actions and owns the clock. If a copy ever drifts, all players reload the
 * host's city.
 */
import type { City } from '../sim/City';
import { finishTick, tickCity } from '../sim/CitySim';
import { type SaveData, serializeCity } from '../sim/save/Serializer';
import { COMMANDS, type Gate } from '../sim/shared';
import type { GameSpeed } from '../sim/types';
// Registers the city actions.
import '../sim/CityCommands';
import '../sim/world/Terraform';

export type CoopMsg =
  | { t: 'sync'; save: SaveData; speed: GameSpeed }
  | { t: 'tick'; sum?: string }
  | { t: 'cmd'; name: string; args: unknown[] }
  | { t: 'speed'; speed: GameSpeed }
  | { t: 'resync' }
  // From the relay.
  | { t: 'join' | 'leave'; id: string; name: string }
  | { t: 'end' };

/** What co-op needs from the game. */
export interface CoopHost {
  city: City | null;
  speed: GameSpeed;
  readonly saving: boolean;
  setSpeed(s: GameSpeed): void;
  /** Replaces the city with this one, keeping the player's view. */
  loadShared(save: SaveData): Promise<void>;
  coopNotice(text: string): void;
  coopEnded(reason: string): void;
}

/** Actions called as methods on the city's parts rather than as commands. */
const METHODS = ['economy.setTax', 'economy.setBudget', 'economy.takeLoan', 'economy.repayLoan', 'districts.create', 'districts.remove', 'districts.rename', 'districts.paint', 'districts.setStyle', 'policies.set', 'policies.setLocal', 'style.save', 'style.dress', 'style.release', 'buyLand'];
/** Only the host may do these: they depend on designs the other players don't have. */
const HOST_ONLY = new Set(['placePrototype', 'rebuildPrototype']);
/** What a guest's call returns while the action is on its way to the host. */
const PENDING: Record<string, unknown> = { 'districts.create': null, 'districts.paint': 0, 'districts.setStyle': undefined, 'districts.remove': undefined, 'districts.rename': undefined, 'economy.takeLoan': null, 'economy.repayLoan': true, 'economy.setTax': undefined, 'economy.setBudget': undefined, 'policies.set': true, 'policies.setLocal': true, 'style.save': null, 'style.dress': true, 'style.release': undefined };
/** Game hours between drift checks. */
const CHECK_EVERY = 24;

export function checksum(city: City): string {
  return [city.clock.tick, Math.round(city.economy.money), city.buildings.all.size, city.roads.segments.size, city.population.residents, city.rng.state, city.districts.rngState].join(':');
}

export class Coop {
  private inbox: CoopMsg[] = [];
  private city: City | null = null;
  private methods = new Map<string, (...a: any[]) => unknown>();
  private gate: Gate | null = null;
  private busy = false;
  private needSync = false;
  private waiting = false;
  private lastSpeed: GameSpeed | -1 = -1;
  private sinceCheck = 0;
  private closed = false;
  /** Guests have nothing to show until the first city arrives. */
  synced = false;
  readonly players = new Map<string, string>();

  constructor(private game: CoopHost, readonly isHost: boolean, private send: (msg: CoopMsg) => void, private ownsClock = false) {
    this.synced = isHost;
  }

  receive(msg: CoopMsg): void {
    this.inbox.push(msg);
  }

  /** Called every frame: applies what has arrived, within a few milliseconds. */
  pump(): void {
    const game = this.game;
    if (this.busy || game.saving) return;
    if (this.city && game.city !== this.city) {
      // The player opened another city.
      if (!this.isHost) return this.stop('You left the shared city');
      this.needSync = true;
    }
    const t0 = performance.now();
    while (this.inbox.length && !this.busy && performance.now() - t0 < 12) this.handle(this.inbox.shift()!);
    if (this.isHost) {
      if (this.needSync && !this.busy) void this.sync();
      else if (game.speed !== this.lastSpeed) this.send({ t: 'speed', speed: (this.lastSpeed = game.speed) });
    } else if (this.synced && this.lastSpeed !== -1 && game.speed !== this.lastSpeed) {
      // The owner of a city server asks it for the new speed; anyone else is put back.
      if (this.ownsClock) this.send({ t: 'speed', speed: (this.lastSpeed = game.speed) });
      else game.setSpeed(this.lastSpeed);
    }
  }

  /** Host: advances the city one hour and tells the others to. A guest's clock is the host's. */
  tick(): void {
    const city = this.city;
    if (!this.isHost || !city || this.busy || city !== this.game.city) return;
    this.direct(() => tickCity(city));
    const check = ++this.sinceCheck >= CHECK_EVERY;
    if (check) this.sinceCheck = 0;
    this.send({ t: 'tick', sum: check ? checksum(city) : undefined });
  }

  stop(reason: string): void {
    this.closed = true;
    if (this.city) {
      this.city.gate = null;
      this.city.jobsInFrames = true;
    }
    this.city = null;
    this.inbox.length = 0;
    this.game.coopEnded(reason);
  }

  private handle(msg: CoopMsg): void {
    switch (msg.t) {
      case 'join':
        this.players.set(msg.id, msg.name);
        this.game.coopNotice(`${msg.name} joined`);
        if (this.isHost) this.needSync = true;
        break;
      case 'leave':
        this.players.delete(msg.id);
        this.game.coopNotice(`${msg.name} left`);
        break;
      case 'end':
        this.stop('The host ended the session');
        break;
      case 'resync':
        if (this.isHost) this.needSync = true;
        break;
      case 'sync':
        if (!this.isHost) void this.load(msg.save, msg.speed);
        break;
      case 'speed':
        // A host only gets this from a city server's owner; the relay drops everyone else's.
        if (this.isHost) this.game.setSpeed(msg.speed);
        else this.game.setSpeed((this.lastSpeed = msg.speed));
        break;
      case 'tick':
        if (!this.isHost && this.city) {
          this.direct(() => tickCity(this.city!));
          if (msg.sum && !this.waiting && msg.sum !== checksum(this.city)) {
            this.waiting = true;
            this.send({ t: 'resync' });
          }
        }
        break;
      case 'cmd':
        // Before the first sync a guest has no city; the sync will include this.
        if (!this.city || (this.isHost && HOST_ONLY.has(msg.name))) break;
        this.run(msg.name, msg.args);
        if (this.isHost) this.send(msg);
        break;
    }
  }

  private run(name: string, args: unknown[]): void {
    const city = this.city!;
    // Names and arguments come from another computer: unknown names are dropped, bad ones caught.
    const method = this.methods.get(name);
    const command = COMMANDS.get(name);
    if ((!method && !command) || !Array.isArray(args)) return;
    try {
      this.direct(() => (method ? method(...args) : command!.apply(city, args)));
    } catch (e) {
      console.error('co-op action failed', name, e);
    }
  }

  /** Runs something on the city without it being sent anywhere. */
  private direct<T>(fn: () => T): T {
    const city = this.city!;
    city.gate = null;
    try {
      return fn();
    } finally {
      city.gate = this.gate;
    }
  }

  private attach(city: City): void {
    this.city = city;
    // Background work spread over frames would finish at different times on each computer.
    // shortcut: large cities may hitch on busy hours; slice by fixed step counts if that matters.
    city.jobsInFrames = false;
    this.methods.clear();
    for (const path of METHODS) {
      const [a, b] = path.split('.');
      const target = (b ? (city as any)[a] : city) as any;
      const key = b ?? a;
      const orig = target[key].bind(target) as (...x: unknown[]) => unknown;
      this.methods.set(path, orig);
      target[key] = (...x: unknown[]) => (city.gate ? city.gate(path, x, () => orig(...x)) : orig(...x));
    }
    this.gate = (name, args, run) => {
      const packed = COMMANDS.get(name)?.pack(args) ?? args;
      if (this.isHost) {
        const out = this.direct(run);
        if (HOST_ONLY.has(name)) this.needSync = true;
        else this.send({ t: 'cmd', name, args: packed });
        return out;
      }
      if (HOST_ONLY.has(name)) return { ok: false, error: 'Only the host can do that in a shared city' };
      this.send({ t: 'cmd', name, args: packed });
      return name in PENDING ? PENDING[name] : { ok: true };
    };
    city.gate = this.gate;
  }

  /** Host: sends the city to everyone, and reloads it too so all copies start identical. */
  private async sync(): Promise<void> {
    const city = this.game.city;
    if (!city) return;
    this.busy = true;
    this.needSync = false;
    try {
      city.gate = null;
      finishTick(city);
      const json = JSON.stringify(serializeCity(city));
      this.send({ t: 'sync', save: JSON.parse(json), speed: this.game.speed });
      await this.game.loadShared(JSON.parse(json));
      if (this.closed) return;
      this.attach(this.game.city!);
      this.lastSpeed = -1;
      this.sinceCheck = 0;
    } finally {
      this.busy = false;
    }
  }

  private async load(save: SaveData, speed: GameSpeed): Promise<void> {
    this.busy = true;
    try {
      if (this.city) this.city.gate = null;
      await this.game.loadShared(save);
      if (this.closed) return;
      this.attach(this.game.city!);
      this.game.setSpeed((this.lastSpeed = speed));
      this.synced = true;
      this.waiting = false;
    } catch (e) {
      console.error(e);
      this.stop('Could not load the shared city');
    } finally {
      this.busy = false;
    }
  }
}
