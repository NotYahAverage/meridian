import { WORLD_SIZE } from '../constants';

/** The map is divided into LAND_TILES × LAND_TILES parcels of land. */
export const LAND_TILES = 12;
export const LAND_TILE = WORLD_SIZE / LAND_TILES;
/** Price of the first parcel of flat land; each parcel bought adds LAND_PRICE_GROWTH of that to the next. */
export const LAND_BASE_PRICE = 150_000;
export const LAND_PRICE_GROWTH = 0.08;
/** Samples per side of the ocean map (32 to a parcel). */
export const SEA_RES = LAND_TILES * 32;

/** Which of a parcel's n × n sample points are dry land. */
export function landMask(i: number, n: number, isWater: (x: number, z: number) => boolean): boolean[] {
  const x0 = (i % LAND_TILES) * LAND_TILE, z0 = Math.floor(i / LAND_TILES) * LAND_TILE, step = LAND_TILE / n;
  return Array.from({ length: n * n }, (_, k) => !isWater(x0 + ((k % n) + 0.5) * step, z0 + (Math.floor(k / n) + 0.5) * step));
}

/**
 * Which parts of the map the city owns. Roads, zoning, buildings, terraforming
 * and planting only happen on owned land. The city starts with the 3 × 3
 * parcels around its centre and grows one neighbouring parcel at a time.
 */
export class Land {
  readonly owned = new Uint8Array(LAND_TILES * LAND_TILES).fill(1);
  /** Parcels bought so far (drives the price). */
  bought = 0;
  /** Parcel at the middle of the starting land. */
  cx = 0;
  cz = 0;
  /** Bumped on every change (for the renderer). */
  version = 0;
  /** Ocean samples: water that reaches the map's edge. Inland lakes count as land. */
  readonly sea = new Uint8Array(SEA_RES * SEA_RES);
  /** Part of each parcel that isn't ocean, 0–1, from the map as generated. 0 is never sold and free to bridge over. */
  readonly share = new Float32Array(LAND_TILES * LAND_TILES).fill(1);

  survey(isWater: (x: number, z: number) => boolean): void {
    const n = SEA_RES, step = WORLD_SIZE / n, todo: number[] = [];
    const flood = (k: number) => {
      if (this.sea[k] || !isWater(((k % n) + 0.5) * step, (Math.floor(k / n) + 0.5) * step)) return;
      this.sea[k] = 1;
      todo.push(k);
    };
    this.sea.fill(0);
    for (let a = 0; a < n; a++) [a, n * (n - 1) + a, a * n, a * n + n - 1].forEach(flood);
    // The loop also visits what flood adds to the list.
    for (const k of todo) {
      if (k % n > 0) flood(k - 1);
      if (k % n < n - 1) flood(k + 1);
      if (k >= n) flood(k - n);
      if (k < n * (n - 1)) flood(k + n);
    }
    for (let i = 0; i < this.share.length; i++) this.share[i] = landMask(i, 32, (x, z) => this.isSea(x, z)).filter(Boolean).length / 1024;
  }

  isSea(x: number, z: number): boolean {
    const at = (v: number) => Math.min(SEA_RES - 1, Math.max(0, Math.floor((v / WORLD_SIZE) * SEA_RES)));
    return this.sea[at(z) * SEA_RES + at(x)] === 1;
  }

  static index(tx: number, tz: number): number {
    return tz * LAND_TILES + tx;
  }

  tileAt(x: number, z: number): number {
    const tx = Math.floor(x / LAND_TILE), tz = Math.floor(z / LAND_TILE);
    if (tx < 0 || tz < 0 || tx >= LAND_TILES || tz >= LAND_TILES) return -1;
    return Land.index(tx, tz);
  }

  /** The city may build here: its own parcel, or open water. */
  ownsPoint(x: number, z: number): boolean {
    const i = this.tileAt(x, z);
    return i >= 0 && (this.owned[i] === 1 || this.share[i] === 0);
  }

  /** The city's own parcel (reshaping the ground needs this, so open water can't be filled in for free). */
  holdsDeed(x: number, z: number): boolean {
    const i = this.tileAt(x, z);
    return i >= 0 && this.owned[i] === 1;
  }

  /** Nothing left to buy. */
  get soldOut(): boolean {
    return this.owned.every((v, i) => v === 1 || this.share[i] === 0);
  }

  /** True if every parcel the rectangle touches is owned. */
  ownsRect(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    for (let z = minZ; ; z = Math.min(maxZ, z + LAND_TILE)) {
      for (let x = minX; ; x = Math.min(maxX, x + LAND_TILE)) {
        if (!this.ownsPoint(x, z)) return false;
        if (x >= maxX) break;
      }
      if (z >= maxZ) break;
    }
    return true;
  }

  get allOwned(): boolean {
    return this.owned.every((v) => v === 1);
  }

  get ownedCount(): number {
    let n = 0;
    for (const v of this.owned) n += v;
    return n;
  }

  /** A new city starts with the 3 × 3 parcels around its centre plus any listed points (the highway). */
  startAround(x: number, z: number, extra: { x: number; z: number }[] = []): void {
    this.owned.fill(0);
    this.bought = 0;
    const cx = (this.cx = Math.min(LAND_TILES - 2, Math.max(1, Math.floor(x / LAND_TILE))));
    const cz = (this.cz = Math.min(LAND_TILES - 2, Math.max(1, Math.floor(z / LAND_TILE))));
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.owned[Land.index(cx + dx, cz + dz)] = 1;
    for (const p of extra) {
      const i = this.tileAt(Math.min(WORLD_SIZE - 1, Math.max(0, p.x)), Math.min(WORLD_SIZE - 1, Math.max(0, p.z)));
      if (i >= 0) this.owned[i] = 1;
    }
    this.version++;
  }

  /** Unowned land that touches owned land, directly or across open water (the only parcels for sale). */
  isBuyable(i: number): boolean {
    if (this.owned[i] || this.share[i] === 0) return false;
    const seen = new Set([i]);
    // A Set's loop also visits what is added to it while it runs.
    for (const k of seen) {
      const x = k % LAND_TILES;
      for (const n of [x > 0 ? k - 1 : -1, x < LAND_TILES - 1 ? k + 1 : -1, k - LAND_TILES, k + LAND_TILES]) {
        if (n < 0 || n >= this.owned.length) continue;
        if (this.owned[n]) return true;
        if (this.share[n] === 0) seen.add(n);
      }
    }
    return false;
  }

  get buyable(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.owned.length; i++) if (this.isBuyable(i)) out.push(i);
    return out;
  }

  /** Base price of the next parcel: rises smoothly with the parcels bought so far (before terrain and roads). */
  get price(): number {
    return LAND_BASE_PRICE * (1 + this.bought * LAND_PRICE_GROWTH);
  }

  /** Marks one parcel as owned (the caller has already charged for it). */
  grant(i: number): void {
    if (!this.isBuyable(i)) return;
    this.owned[i] = 1;
    this.bought++;
    this.version++;
  }

  /** Parcel centre in world coordinates. */
  static center(i: number): { x: number; z: number } {
    return { x: ((i % LAND_TILES) + 0.5) * LAND_TILE, z: (Math.floor(i / LAND_TILES) + 0.5) * LAND_TILE };
  }

  serialize(): LandData | undefined {
    return this.allOwned ? undefined : { owned: [...this.owned], bought: this.bought, rings: true, cx: this.cx, cz: this.cz };
  }

  load(data: LandData | undefined): void {
    if (!data || data.owned.length !== this.owned.length) this.owned.fill(1);
    else this.owned.set(data.owned.map((v) => (v ? 1 : 0)));
    // Saves from when whole rings or single parcels were sold: centre on the owned land.
    let sx = 0, sz = 0, n = 0;
    for (let i = 0; i < this.owned.length; i++) {
      if (!this.owned[i]) continue;
      sx += i % LAND_TILES;
      sz += Math.floor(i / LAND_TILES);
      n++;
    }
    const mid = (LAND_TILES - 1) / 2;
    const ok = data?.rings && data.cx !== undefined && data.cz !== undefined;
    this.cx = ok ? data!.cx! : Math.min(LAND_TILES - 2, Math.max(1, Math.round(n ? sx / n : mid)));
    this.cz = ok ? data!.cz! : Math.min(LAND_TILES - 2, Math.max(1, Math.round(n ? sz / n : mid)));
    this.bought = ok ? data!.bought : Math.max(0, n - 9);
    this.version++;
  }
}

export interface LandData {
  owned: number[];
  bought: number;
  /** Set once land is sold in rings around (cx, cz). */
  rings?: boolean;
  cx?: number;
  cz?: number;
}
