import { Rng } from '../../core/rng';
import { type Massing, type Movement, styledSeed } from '../../sim/style/Movements';
import { type GeoBuilder, type Mat, P, type RGB, hex, mixRGB, shade } from './BuildingKit';
import { cornice, outline, parapet } from './architecture';
import { type Face, type Kit, type Side, type Vol, WALL_PAT, face, faceBalcony, faceBox, facePanel, finGrid, pediment, quoins, roofOver, solarSkin } from './styled';

/**
 * How apartment blocks are composed. A movement has a facade grammar (the two
 * crowns and bay rhythms it favours, how it hangs balconies, what it uses for
 * contrast); each building picks from it by its own seed. So blocks in one
 * movement share a language without being copies. Every face is composed:
 * base, body and top, with a rhythm of bays across it.
 */

export type Crown = 'plain' | 'cornice' | 'band' | 'attic' | 'frame';
export type Rhythm = 'even' | 'centre' | 'ends' | 'repeat' | 'ribbons' | 'fins';
export type Balconies = 'columns' | 'paired' | 'staggered' | 'running';
type Accent = 'tone' | 'base' | 'timber';

export interface FacadePlan {
  crown: Crown;
  rhythm: Rhythm;
  balconies: Balconies | null;
  backBalconies: boolean;
  /** Side walls: windows all over, or a mostly solid gable end. */
  endwalls: boolean;
  /** The first floor over the ground is finished like the base. */
  doubleBase: boolean;
  /** A stair tower on the back. */
  core: boolean;
  /** One end of the block is a floor lower, with a terrace. */
  stepped: -1 | 0 | 1;
  accent: Accent;
  accentWindow: number;
}

/** The movement's two favourites among the options that fit, best first. */
function favourites<T>(r: Rng, options: [T, number][]): T[] {
  return options.map(([k, v]) => [k, v + (r.next() - 0.5) * 0.7] as const).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k);
}

export type PlanUse = 'homes' | 'shop' | 'mixed' | 'office';

export function planFacade(look: Movement, seed: number, floors: number, massing: Massing, use: PlanUse = 'homes'): FacadePlan {
  const a = look.axes;
  const has = (f: Movement['features'][number]) => look.features.includes(f);
  // The family draws only on what the movement saves, so it is the same after a reload.
  const fam = new Rng((look.wallColors[0] ^ Math.imul(look.accent, 31) ^ Math.imul(look.glass, 131)) >>> 0);
  const own = new Rng((Math.imul(seed + 1, 0x9e3779b1) ^ 0xfacade) >>> 0);
  const pick = <T>(list: T[]): T => list[list.length > 1 && own.chance(0.35) ? 1 : 0];

  // Blocks and slabs are one volume; terraces, stacks and courtyards shape themselves.
  const single = massing === 'block' || massing === 'slab';
  const pitched = look.roof === 'gable' || look.roof === 'hip' || look.roof === 'mansard';
  const shaped = look.roof === 'butterfly' || look.roof === 'shed' || look.roof === 'vault';
  let crowns = favourites<Crown>(fam, [
    ['plain', 0],
    ['cornice', a.ornate * 0.8 + a.heavy * 0.3],
    ['band', a.hand * 0.3 + 0.15],
    ['attic', a.green * 0.5 - a.ornate * 0.2 + 0.2],
    ['frame', -a.hand * 0.6 - a.heavy * 0.2],
      // Courtyard wings meet at right angles, where anything projecting from their tops would collide.
  ].filter(([c]) => !(pitched && (c === 'attic' || c === 'frame')) && !(!single && c === 'attic') && !(massing === 'courtyard' && (c === 'cornice' || c === 'frame'))) as [Crown, number][]);
  // A shaped roof sits on a set-back top floor, not across the whole block.
  if (shaped && single && floors >= 4) crowns = ['attic'];

  const rhythms = has('briseSoleil') ? (['even'] as Rhythm[]) : favourites<Rhythm>(fam, ([
    ['even', 0],
    ['centre', a.ornate * 0.4 + 0.25],
    ['ends', a.ornate * 0.4 + a.heavy * 0.4],
    ['repeat', a.hand * 0.6 + a.dense * 0.3],
    ['ribbons', -a.hand * 0.7 - a.ornate * 0.3],
    ['fins', a.heavy * 0.5 - a.hand * 0.2 + a.dense * 0.2],
  ] as [Rhythm, number][]).filter(([k]) => {
    if (has('monumental')) return k === 'fins' || k === 'ends';
    // An all-glass box with nothing across it reads as blank.
    if (look.wall === 'glass') return k === 'ribbons' || k === 'centre' || k === 'ends';
    return true;
  }));

  // Offices and shops have no balconies; a low shop is too small for a stair tower or a stepped roof.
  const homey = use === 'homes' || use === 'mixed';
  const hung = homey && (has('planters') || has('loggias') || has('balconies') || (!look.explicit && a.green + a.heavy > -0.4));
  const balconies = favourites<Balconies>(fam, [
    ['columns', 0.2],
    ['paired', a.heavy * 0.3 + a.ornate * 0.2],
    ['staggered', -a.ornate * 0.3 + a.green * 0.3],
    ['running', -a.hand * 0.5 - a.heavy * 0.2],
  ]);
  const accents = favourites<Accent>(fam, [['tone', 0.3], ['base', a.heavy * 0.4 + a.ornate * 0.3], ['timber', a.green * 0.4 + a.hand * 0.3]]);
  const windows = favourites(fam, [[2, a.ornate * 0.5 + 0.2], [6, -a.heavy * 0.5 + 0.1], [1, a.hand * 0.4], [look.windows[1], 0.3]] as [number, number][]);

  const rhythm = pick(rhythms);
  const crown = pick(crowns);
  return {
    crown,
    rhythm,
    balconies: hung ? pick(balconies) : null,
    backBalconies: homey && a.hand + a.green > 0.2 && own.chance(0.6),
    endwalls: look.wall !== 'glass' && own.chance(a.heavy > 0 || a.hand > 0.3 ? 0.55 : 0.3),
    doubleBase: use !== 'mixed' && floors >= 5 && look.base !== look.wall && own.chance(0.45 + 0.25 * Math.max(0, a.ornate + a.heavy)),
    core: use !== 'shop' && !has('briseSoleil') && single && own.chance(0.6),
    stepped: use !== 'shop' && single && !pitched && !shaped && floors >= 6 && !has('cantilever') && (rhythm === 'even' || rhythm === 'repeat') && own.chance(0.4) ? (own.chance(0.5) ? 1 : -1) : 0,
    accent: pick(accents),
    accentWindow: pick(windows),
  };
}

// ── Geometry ────────────────────────────────────────────────────────────────

/** A windowed finish with one window family. */
function finish(k: Kit, pattern: number, color: RGB, window: number, oy: number, bay: number): Mat {
  return { color, pattern, seed: styledSeed(window, k.look.frameTone, k.s & 3), fh: k.fh, bay, oy };
}

/** The contrasting finish for accent bays, stair towers and crowns. */
function accentFinish(k: Kit, plan: FacadePlan, window: number, oy: number, bay: number): Mat {
  if (plan.accent === 'timber') return finish(k, P.TIMBERW, hex(0x9a6b42), window, oy, bay);
  const base = hex(k.look.baseColor);
  const differs = Math.abs(base[0] + base[1] + base[2] - (k.wallCol[0] + k.wallCol[1] + k.wallCol[2])) > 0.25;
  if (plan.accent === 'base' && differs && k.look.base !== 'glass') return finish(k, WALL_PAT[k.look.base], base, window, oy, bay);
  const light = (k.wallCol[0] + k.wallCol[1] + k.wallCol[2]) / 3 > 0.55;
  const tone = light ? mixRGB(shade(k.wallCol, 0.7), k.accent, 0.2) : mixRGB(k.wallCol, [1, 1, 1], 0.5);
  return finish(k, k.look.wall === 'glass' ? P.PANEL : WALL_PAT[k.look.wall], tone, window, oy, bay);
}

/**
 * A bay standing out from a face: windowed front, plain cheeks, a cap and a
 * soffit. With `o0` behind the face it can rise above the roof.
 */
function bayBox(g: GeoBuilder, F: Face, u0: number, u1: number, o0: number, o1: number, y0: number, y1: number, front: Mat, cheek: Mat): void {
  const [ax, az] = F.at(u0, o0), [bx, bz] = F.at(u1, o0), [cx, cz] = F.at(u1, o1), [dx, dz] = F.at(u0, o1);
  g.wall(cx, cz, dx, dz, y0, y1, front);
  g.wall(dx, dz, ax, az, y0, y1, cheek);
  g.wall(bx, bz, cx, cz, y0, y1, cheek);
  if (o0 < 0) g.wall(ax, az, bx, bz, y0, y1, cheek);
  const x0 = Math.min(ax, cx), x1 = Math.max(ax, cx), z0 = Math.min(az, cz), z1 = Math.max(az, cz);
  g.flat(x0, z0, x1, z1, y1, cheek);
  // 1 mm inside the cap, so the underside is never the outermost edge seen from above.
  const e = 0.001;
  if (y0 > 0.1) g.quad([x0 + e, y0, z0 + e], [x1 - e, y0, z0 + e], [x1 - e, y0, z1 - e], [x0 + e, y0, z1 - e], [0, -1, 0], cheek, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
}

type Cell = 'window' | 'accent' | 'core';

function cellsFor(plan: FacadePlan, side: Side, n: number): Cell[] {
  const cells: Cell[] = Array(n).fill('window');
  if (side === 1 || side === 3) return cells;
  if (plan.rhythm === 'centre' && n >= 3) {
    const m = (n % 2 ? 1 : 2) + (n >= 9 ? 2 : 0);
    cells.fill('accent', (n - m) / 2, (n + m) / 2);
  } else if (plan.rhythm === 'ends' && n >= 4) {
    const m = n >= 9 ? 2 : 1;
    cells.fill('accent', 0, m).fill('accent', n - m);
  } else if (plan.rhythm === 'repeat') {
    for (let j = 1; j < n - 1; j += 3) cells[j] = 'accent';
  }
  if (side === 2 && plan.core && n >= 3) cells[n >= 6 ? 1 : n >> 1] = 'core';
  return cells;
}

export interface VolumeOpts {
  /** The volume standing on the ground floor. */
  lowest: boolean;
  /** Nothing is stacked on it: it takes the crown and the roof. */
  crowned: boolean;
  /** A stair tower may run up its back. */
  core: boolean;
}

/** One volume of an apartment block: its walls, top and everything on its faces. */
export function apartmentVolume(g: GeoBuilder, k: Kit, r: Rng, v: Vol, plan: FacadePlan, opts: VolumeOpts): void {
  const look = k.look;
  const fh = k.fh;
  const glassy = look.wall === 'glass';
  const module = glassy ? 3.4 : k.bay;
  const floors = Math.round((v.y1 - v.y0) / fh);
  const crown: Crown = !opts.crowned ? 'plain' : plan.crown === 'attic' && (floors < 3 || v.x1 - v.x0 < 9 || v.z1 - v.z0 < 9) ? 'cornice' : plan.crown;
  const top = crown === 'attic' ? v.y1 - fh : v.y1;
  const flatRoofed = look.roof === 'flat' || look.roof === 'green';

  // ── Roof and crown (first: raised bays are measured from the parapet). ──
  let roofTop = v.y1;
  if (crown === 'attic') {
    const x0 = v.x0 + 1.2, x1 = v.x1 - 1.2, z0 = v.z0 + 1.9, z1 = v.z1 - 1.2;
    g.flat(v.x0, v.z0, v.x1, v.z1, top, { color: hex(0x9a8b74), pattern: P.WOOD, seed: k.ss, fh: 3, bay: 1 });
    parapet(g, v.x0, v.z0, v.x1, v.z1, top, 0.55, k.plain, k.trim, 0.25);
    const m = accentFinish(k, plan, 6, top, glassy ? 1.7 : module);
    g.box(x0, z0, x1, z1, top, v.y1 + 0.25, m, null);
    roofTop = roofOver(g, k, r, x0, z0, x1, z1, v.y1 + 0.25, { big: true });
    if (look.axes.green > 0) for (let x = v.x0 + 2; x < v.x1 - 1.5; x += 3.5) g.prop({ kind: 'bush', x, y: top, z: v.z0 + 1, rot: x, scale: r.range(0.45, 0.7) });
  } else if (opts.crowned) {
    // A mansard with ornament brings its own cornice.
    if (crown === 'cornice' && !(look.roof === 'mansard' && k.has('ornament'))) cornice(g, v.x0, v.z0, v.x1, v.z1, v.y1, 1.25, k.trim);
    roofTop = roofOver(g, k, r, v.x0, v.z0, v.x1, v.z1, v.y1, { big: true });
    if (crown === 'frame') frame(g, k, v);
  }

  // ── Storeys ──
  const baseTop = plan.doubleBase && opts.lowest && floors >= 4 ? v.y0 + fh : v.y0;
  const bandFrom = crown === 'band' && floors >= 3 ? top - fh : top;
  const body = k.wall(v.y0);

  for (const side of [0, 1, 2, 3] as Side[]) {
    const core = side === 2 && opts.core && plan.core;
    if (!v.sides[side]) continue;
    const F = face(side, v.x0, v.z0, v.x1, v.z1);
    const n = Math.max(1, Math.round(F.len / module));
    const bw = F.len / n;
    const winBay = glassy ? bw / 2 : bw;
    const cells = cellsFor(core ? plan : { ...plan, core: false }, side, n);
    const gable = plan.endwalls && (side === 1 || side === 3) && n >= 3 && F.len >= 9;
    const accent = accentFinish(k, plan, plan.accentWindow, v.y0, winBay);
    const cheek: Mat = { color: accent.color, pattern: P.TRIM, seed: k.ss };
    const storeys: [number, number, Mat][] = [
      [v.y0, baseTop, { ...k.base(v.y0), fh, bay: winBay }],
      [baseTop, bandFrom, { ...body, bay: winBay }],
      [bandFrom, top, accentFinish(k, plan, 6, v.y0, winBay)],
    ];
    const wall = (u0: number, u1: number, y0: number, y1: number) => {
      for (const [a, b, m] of storeys) if (Math.min(b, y1) - Math.max(a, y0) > 0.05) facePanel(g, F, u0, u1, 0, Math.max(a, y0), Math.min(b, y1), m);
    };
    if (gable) {
      // A solid end with one column of windows.
      const mid = n >> 1;
      const solid: Mat = { color: accent.color, pattern: look.wall === 'beton' ? P.CONCRETE : P.TRIM, seed: k.ss, fh: 3, bay: 3 };
      facePanel(g, F, 0, mid * bw, 0, v.y0, top, solid);
      wall(mid * bw, (mid + 1) * bw, v.y0, top);
      facePanel(g, F, (mid + 1) * bw, F.len, 0, v.y0, top, solid);
    } else {
      for (let j = 0, e = 0; j < n; j = e) {
        for (e = j + 1; e < n && cells[e] === cells[j];) e++;
        const u0 = j * bw, u1 = e * bw;
        if (cells[j] === 'window') wall(u0, u1, v.y0, top);
        else if (cells[j] === 'core') {
          // The stair tower: slot windows from the ground to above a flat roof.
          const rise = opts.crowned && flatRoofed && crown !== 'attic';
          bayBox(g, F, u0, u1, rise ? -0.7 : 0, 0.45, 0.05, rise ? roofTop + 1.1 : top + 0.04, accentFinish(k, plan, 7, 0.05, bw / 2), cheek);
        } else {
          // Oriels start a floor up; pavilions and centre bays run the full height and may break the skyline.
          const oriel = plan.rhythm === 'repeat';
          const y0 = oriel && floors >= 3 ? v.y0 + fh : v.y0;
          if (y0 > v.y0) wall(u0, u1, v.y0, y0);
          const rise = !oriel && opts.crowned && flatRoofed && (crown === 'plain' || crown === 'cornice');
          const out = oriel ? 0.55 : 0.65;
          // Never level with the eaves: a cap there would share the plane of a cornice.
          const yt = rise ? roofTop + 0.33 : top + 0.04;
          bayBox(g, F, u0, u1, rise ? -0.7 : 0, out, y0, yt, accent, cheek);
          if (rise && side === 0 && plan.rhythm === 'centre' && k.has('ornament')) pediment(g, F.at((u0 + u1) / 2, 0)[0], v.z0 - out, yt, u1 - u0, k);
        }
      }
    }

    // ── Bands, pilasters and screens. ──
    if (k.has('briseSoleil')) finGrid(g, F, v.y0, top + 0.04, k, glassy ? 0.5 : 0.7);
    else if (plan.rhythm === 'fins') {
      const heavy = k.has('monumental');
      const half = heavy ? 0.45 : 0.18;
      const m: Mat = { color: shade(k.wallCol, heavy ? 1.05 : 0.82), pattern: look.wall === 'beton' ? P.CONCRETE : P.TRIM, seed: k.ss };
      for (let j = 0; j <= n; j += 2) faceBox(g, F, Math.max(0, j * bw - half), Math.min(F.len, j * bw + half), 0, heavy ? 0.5 : 0.3, v.y0, top + 0.07, m);
    }
    if (k.has('solarSkin') && side === 3) solarSkin(g, F, v.y0, top, k);

    // ── Balconies ──
    const hung = side === 0 || (side === 2 && plan.backBalconies);
    if (!hung || !plan.balconies || k.has('briseSoleil')) continue;
    const planted = k.has('planters');
    const style = side === 2 ? 'columns' : plan.balconies;
    const depth = planted ? 1.1 : 1.3;
    const add = (u0: number, u1: number, y: number) => faceBalcony(g, F, u0, u1, y + 0.02, depth, k, r, planted, k.has('loggias'));
    for (let y = v.y0 + (opts.lowest ? fh : 0), f = 0; y <= top - fh + 0.1; y += fh, f++) {
      if (y >= bandFrom - 0.1 && crown === 'band') break;
      for (let j = 0; j < n; j++) {
        if (cells[j] !== 'window') continue;
        if (style === 'columns' && j % 2 === 0) add(j * bw + 0.3, (j + 1) * bw - 0.3, y);
        else if (style === 'staggered' && (j + f) % 2 === 0) add(j * bw + 0.3, (j + 1) * bw - 0.3, y);
        else if (style === 'paired' && j % 3 === 0 && cells[j + 1] === 'window') add(j * bw + 0.3, (j + 2) * bw - 0.3, y);
        else if (style === 'running') {
          let e = j + 1;
          while (e < n && cells[e] === 'window') e++;
          add(j * bw + 0.3, e * bw - 0.3, y);
          j = e - 1;
        }
      }
    }
  }

  // ── Courses that run all the way round. ──
  // A wing with no front starts inside another: its courses stop short of that one's.
  const zf = v.sides[0] ? v.z0 : v.z0 + 0.62;
  if (plan.rhythm === 'ribbons' && !k.has('briseSoleil')) {
    const slab: Mat = { color: mixRGB(hex(look.trim), [1, 1, 1], look.frameTone >= 2 ? 0.55 : 0.1), pattern: P.TRIM, seed: k.ss };
    for (let y = v.y0 + fh; y < top - 0.5; y += fh) outline(g, v.x0, zf, v.x1, v.z1, y - 0.15, y + 0.12, 0.3, slab, v.sides);
  } else if (k.has('ornament')) {
    for (let y = v.y0 + fh * 2; y < top - 0.5; y += fh * 2) outline(g, v.x0, zf, v.x1, v.z1, y - 0.1, y + 0.08, 0.07, k.trim, v.sides);
    // Bays, pilasters and fins stand where the corner stones would.
    if (plan.rhythm !== 'ends' && plan.rhythm !== 'fins' && !k.has('briseSoleil')) quoins(g, v.x0, v.z0, v.x1, v.z1, v.y0, top - 0.2, k);
  }
  if (baseTop > v.y0) outline(g, v.x0, zf, v.x1, v.z1, baseTop - 0.16, baseTop + 0.14, 0.16, k.trim, v.sides);
  if (bandFrom < top) outline(g, v.x0, zf, v.x1, v.z1, bandFrom - 0.18, bandFrom + 0.1, 0.22, k.trim, v.sides);
}

/** An open frame standing over the roof: posts round the edge and a beam on them. */
function frame(g: GeoBuilder, k: Kit, v: Vol): void {
  const y = v.y1 + 3.1;
  const m: Mat = { color: k.look.frameTone >= 2 ? hex(0x3a3d40) : hex(k.look.trim), pattern: P.TRIM, seed: k.ss };
  const post = (x: number, z: number) => g.box(x - 0.14, z - 0.14, x + 0.14, z + 0.14, v.y1, y, m, null);
  const nx = Math.max(2, Math.round((v.x1 - v.x0) / 6)), nz = Math.max(1, Math.round((v.z1 - v.z0) / 7));
  for (let i = 0; i <= nx; i++) {
    const x = v.x0 + ((v.x1 - v.x0) * i) / nx;
    post(x, v.z0);
    post(x, v.z1);
  }
  for (let i = 1; i < nz; i++) {
    const z = v.z0 + ((v.z1 - v.z0) * i) / nz;
    post(v.x0, z);
    post(v.x1, z);
  }
  outline(g, v.x0, v.z0, v.x1, v.z1, y, y + 0.3, 0.18, m);
}
