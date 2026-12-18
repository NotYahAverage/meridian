import { WORLD_SIZE } from '../constants';

/** The map is divided into LAND_TILES × LAND_TILES parcels of land. */
export const LAND_TILES = 12;
export const LAND_TILE = WORLD_SIZE / LAND_TILES;
/** Price of the first parcel of flat land; each parcel bought adds LAND_PRICE_GROWTH of that to the next. */
export const LAND_BASE_PRICE = 150_000;
export const LAND_PRICE_GROWTH = 0.08;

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

  static index(tx: number, tz: number): number {
    return tz * LAND_TILES + tx;
  }

  tileAt(x: number, z: number): number {
    const tx = Math.floor(x / LAND_TILE), tz = Math.floor(z / LAND_TILE);
    if (tx < 0 || tz < 0 || tx >= LAND_TILES || tz >= LAND_TILES) return -1;
    return Land.index(tx, tz);
  }

  ownsPoint(x: number, z: number): boolean {
    const i = this.tileAt(x, z);
    return i >= 0 && this.owned[i] === 1;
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

  /** Unowned parcels that touch owned land (the only ones for sale). */
  isBuyable(i: number): boolean {
    if (this.owned[i]) return false;
    const x = i % LAND_TILES, z = Math.floor(i / LAND_TILES);
    return (x > 0 && !!this.owned[i - 1]) || (x < LAND_TILES - 1 && !!this.owned[i + 1]) || (z > 0 && !!this.owned[i - LAND_TILES]) || (z < LAND_TILES - 1 && !!this.owned[i + LAND_TILES]);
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
