import type { Rng } from '../../core/rng';
import { VM } from '../../sim/traffic/Vehicles';
import { type GeoBuilder, type Mat, P, hex } from './BuildingKit';

/**
 * Site planning for a commercial car park. Everything is in lot space (x across the frontage,
 * z away from the street, z=0 at the lot's street edge) so a rotated or moved lot needs nothing extra.
 *
 * Layout, in order: a curb cut and apron across the sidewalk, a two-way drive running the depth of
 * the lot, double-loaded 90° stall rows on the shader's 18.3 m cycle (5.5 stall, 7.3 aisle, 5.5 stall: 9x18 ft stalls, 24 ft aisle),
 * a paved pedestrian spine with zebra crossings, kerbed planting islands with trees and lamps,
 * and a planted edge. Intersection side comes from g.corner, sidewalk width from g.sidewalk.
 */

export const DRIVE_W = 7.3;
/** Least depth behind a building for a rear car park (one stall row, its aisle and margins). */
export const REAR_DEPTH = 15.2;
/** Least lot depth for a front car park with a full pair of rows. */
export const FRONT_DEPTH = 20.8;
/** Width a caller must leave free beside its building for a side drive from the street to rear parking. */
export const DRIVE_STRIP = 9.7;
const STALL = 2.7, ROW = 5.5, AISLE = 7.3, CYCLE = ROW * 2 + AISLE;
const MAX_RUN = 9;
const ISLAND = 1.8;
const SPINE = 2.2;

const q = (v: number): number => Math.round(v * 10) / 10;
const mat = (hexv: number, pattern: number, seed: number, fh = 3, bay = 3): Mat => ({ color: hex(hexv), pattern, seed, fh, bay });

/** Side of the lot (-1 left, +1 right) a drive should use: away from the nearest intersection. */
export function driveSide(g: GeoBuilder, r: Rng): -1 | 1 {
  return g.corner > 0 ? -1 : g.corner < 0 ? 1 : r.chance(0.5) ? -1 : 1;
}

/** Centre x of the side drive a building leaves room for with DRIVE_STRIP. */
export function sideDriveX(w: number, side: -1 | 1): number {
  return side < 0 ? -w / 2 + 0.5 + DRIVE_W / 2 : w / 2 - 0.5 - DRIVE_W / 2;
}

/** [a,b] minus the cut intervals, as the pieces that remain (at least `min` wide). */
export function gaps(a: number, b: number, cuts: [number, number][], min = 0.3): [number, number][] {
  let out: [number, number][] = [[a, b]];
  for (const [c0, c1] of cuts) {
    const next: [number, number][] = [];
    for (const [s, e] of out) {
      if (c1 <= s || c0 >= e) next.push([s, e]);
      else {
        if (c0 - s >= min) next.push([s, c0]);
        if (e - c1 >= min) next.push([c1, e]);
      }
    }
    out = next;
  }
  return out;
}

function lamp(g: GeoBuilder, x: number, z: number, seed: number): void {
  const metal = mat(0x3a3d41, P.METAL, seed);
  g.box(x - 0.07, z - 0.07, x + 0.07, z + 0.07, 0, 6.2, metal, metal);
  g.box(x - 0.45, z - 0.12, x + 0.45, z + 0.12, 6.2, 6.4, metal, metal);
}

/** Curb cut: concrete apron flaring out to the road edge, dropped to the gutter over the last half metre. */
export function curbCut(g: GeoBuilder, cx: number, sw: number, seed: number, z1: number, dw = DRIVE_W, drive?: Mat): void {
  const concrete = mat(0xb4b0a8, P.CONCRETE, seed);
  const cut = -(0.6 + sw);
  const hw = dw / 2, fl = 1.3;
  const y = 0.05, lip = -0.13, ramp = cut + 0.55;
  // Level part over the sidewalk and the strip behind it.
  g.quad([cx - hw - fl * 0.55, y, ramp], [cx - hw, y, 0], [cx + hw, y, 0], [cx + hw + fl * 0.55, y, ramp], [0, 1, 0], concrete, [[0, 0], [0, 1], [1, 1], [1, 0]]);
  // Ramp down to the road: the sloped quad fans out to the full flare.
  g.quad([cx - hw - fl, lip, cut], [cx - hw - fl * 0.55, y, ramp], [cx + hw + fl * 0.55, y, ramp], [cx + hw + fl, lip, cut], [0, 0.9, -0.43], concrete, [[0, 0], [0, 1], [1, 1], [1, 0]]);
  // Flared sides: little triangular wings either side of the cut.
  const wing = mat(0xa9a59d, P.CONCRETE, seed);
  for (const s of [-1, 1]) {
    const a: [number, number, number] = [cx + s * (hw + fl), lip, cut], b: [number, number, number] = [cx + s * (hw + fl * 0.55), y, ramp], c2: [number, number, number] = [cx + s * (hw + fl * 0.55), lip, cut];
    // Wound so it faces up on both sides.
    if (s < 0) g.tri(a, b, c2, [0, 1, 0], wing, [[0, 0], [1, 1], [1, 0]]);
    else g.tri(a, c2, b, [0, 1, 0], wing, [[0, 0], [1, 0], [1, 1]]);
  }
  // Asphalt drive from the lot edge into the site.
  g.flat(cx - hw, 0, cx + hw, z1, 0.052, drive ?? mat(0x47484b, P.CONCRETE, seed));
}

function car(g: GeoBuilder, r: Rng, x: number, z: number, rot: number): void {
  g.prop({ kind: 'car', x, y: 0.06, z, rot: rot + r.range(-0.04, 0.04), variant: r.pick([VM.sedan, VM.hatchback, VM.suv, VM.sedan]), color: r.pick([0xf2f2f0, 0x1b1c1f, 0xa9adb2, 0x5d6168, 0x1f3550, 0x8e1b1b, 0xc9bfa8, 0x3c7ac0]) });
}

/**
 * Car park inside the lot rectangle (x0,z0)-(x1,z1). A rectangle touching the street (z0 ≤ 2) is a
 * front lot and the drive enters straight into it; otherwise it is a rear lot and `driveX` gives the
 * centre of the side drive from the street (the caller leaves DRIVE_STRIP free beside its building).
 */
export function carPark(g: GeoBuilder, r: Rng, x0: number, z0: number, x1: number, z1: number, fill: number, seed: number, driveX?: number): void {
  const sw = g.sidewalk;
  const front = z0 <= 2;
  const W = x1 - x0;
  const asphalt = mat(0x47484b, P.CONCRETE, seed);
  const grass = mat(0x5f7a3c, P.GRASS, seed);
  const paving = mat(0xc4c0b6, P.PAVING, seed);
  const kerb = mat(0xb8b4ac, P.CONCRETE, seed);

  // Drives: one at the side away from the nearest intersection, or two on a wide frontage.
  const drives: number[] = [];
  if (driveX !== undefined) drives.push(driveX);
  else if (W > 50) drives.push(x0 + 0.6 + DRIVE_W / 2, x1 - 0.6 - DRIVE_W / 2);
  else drives.push(driveSide(g, r) < 0 ? x0 + 0.6 + DRIVE_W / 2 : x1 - 0.6 - DRIVE_W / 2);

  let xa = x0 + 1, xb = x1 - 1;
  const mid = (x0 + x1) / 2;
  for (const dx of drives) {
    if (dx < mid) xa = Math.max(xa, dx + DRIVE_W / 2 + 0.2);
    else xb = Math.min(xb, dx - DRIVE_W / 2 - 0.2);
  }
  xa = q(xa);
  const cuts: [number, number][] = drives.map((dx) => [dx - DRIVE_W / 2, dx + DRIVE_W / 2]);

  // Surface and the way in.
  g.flat(x0, z0, x1, z1, 0.05, asphalt);
  for (const dx of drives) {
    curbCut(g, dx, sw, seed, z0);
  }

  // Rows on the shader's cycle. Pairs share an aisle; a single row is kept only if its aisle fits.
  const zr = q(z0 + (front ? 1.2 : 1.4)), zb = z1 - 0.2;
  const rows: { z: number; back: boolean }[] = [];
  for (let k = 0; ; k++) {
    const a = q(zr + k * CYCLE);
    if (a + ROW > zb + 0.01) break;
    if (a + ROW + AISLE <= zb + 0.01) rows.push({ z: a, back: false });
    if (a + ROW * 2 + AISLE <= zb + 0.01) rows.push({ z: q(a + ROW + AISLE), back: true });
  }

  // Arriving cars pull off the road into the right-hand lane of the drive, just past the first row of stalls.
  // (Front lots only: a straight run in from the street is clear there.)
  if (front && rows.length) g.prop({ kind: 'driveway', x: drives[0] + (drives[0] < mid ? 1.4 : -1.4), y: 0.05, z: zr + ROW / 2, rot: Math.PI / 2 });

  // Pedestrian spine between the two halves of the stalls; it carries on to the sidewalk (front lot)
  // or along the side drive to the street (rear lot).
  const hasSpine = rows.length > 0 && xb - xa > 14;
  const sx = q((xa + xb) / 2);
  if (hasSpine) cuts.push([sx - SPINE / 2, sx + SPINE / 2]);
  const aisles = rows.filter((x) => !x.back).map((x) => [x.z + ROW, x.z + ROW + AISLE] as [number, number]);

  // Stall runs.
  const spans = hasSpine ? [[xa, sx - SPINE / 2 - 0.3], [sx + SPINE / 2 + 0.3, xb]] : [[xa, xb]];
  const islands: [number, number][] = [];
  const stalls: { x: number; z: number; back: boolean }[] = [];
  for (const [sa, sb] of spans) {
    let x = q(sa);
    while (x + STALL <= sb + 0.01) {
      const n = Math.min(MAX_RUN, Math.floor((sb - x + 0.01) / STALL));
      if (n < 1) break;
      const rx1 = q(x + n * STALL);
      for (const row of rows) {
        g.flat(x, row.z, rx1, row.z + ROW, 0.058, { color: asphalt.color, pattern: P.PARKING, seed, fh: row.z % CYCLE, bay: ((x % STALL) + STALL) % STALL });
        for (let i = 0; i < n; i++) stalls.push({ x: x + (i + 0.5) * STALL, z: row.z + ROW / 2, back: row.back });
      }
      x = rx1;
      if (sb - x >= STALL + ISLAND) { islands.push([x, x + ISLAND]); x += ISLAND; } else break;
    }
    // Whatever width is left at the end of a span becomes a planted island, not spare asphalt.
    if (rows.length && sb - x >= 0.8) islands.push([x, sb]);
  }

  // Accessible stalls on the row nearest the entrance, one group each side of the spine: the slot beside the
  // spine becomes a hatched 1.5 m+ access aisle, the next slot a 3 m blue stall, so the route runs to the walk.
  const ada = new Set<number>();
  if (hasSpine && rows.length) {
    const rz = rows[0].z + ROW / 2;
    const at = (x: number) => stalls.findIndex((t) => t.z === rz && Math.abs(t.x - x) < 0.05);
    const asphalt2 = asphalt;
    for (const sd of [-1, 1]) {
      const near = stalls.map((t, i) => ({ t, i })).filter((o) => o.t.z === rz && Math.sign(o.t.x - sx) === sd).sort((a, b) => Math.abs(a.t.x - sx) - Math.abs(b.t.x - sx))[0];
      if (!near) continue;
      const outer = at(near.t.x + sd * STALL);
      if (outer < 0) continue;
      ada.add(near.i); ada.add(outer);
      const xa2 = Math.min(near.t.x, stalls[outer].x) - STALL / 2, xb2 = xa2 + 2 * STALL;
      // Wipe the shader's stall line between the two slots, then paint.
      g.flat(xa2, rows[0].z, xb2, rows[0].z + ROW, 0.064, asphalt2);
      const bx = stalls[outer].x;
      g.flat(bx - 1.5, rows[0].z + 0.2, bx + 1.5, rows[0].z + ROW - 0.2, 0.066, mat(0x2f62a8, P.CONCRETE, seed));
      const white = mat(0xe9e7df, P.CONCRETE, seed);
      g.flat(bx - 1.6, rows[0].z + 0.1, bx - 1.5, rows[0].z + ROW, 0.07, white);
      g.flat(bx + 1.5, rows[0].z + 0.1, bx + 1.6, rows[0].z + ROW, 0.07, white);
      const ax = near.t.x;
      for (let k = -2; k <= 2; k++) g.flat(ax + k * 0.45 - 0.08, rows[0].z + 0.2, ax + k * 0.45 + 0.08, rows[0].z + ROW - 0.2, 0.068, white);
    }
  }

  // Cars.
  stalls.forEach((s, i) => {
    if (ada.has(i) || r.next() > fill) return;
    car(g, r, s.x, s.z, s.back ? Math.PI / 2 : -Math.PI / 2);
  });

  // Kerbed islands full of grass, a tree each, and a lamp on every other one.
  const iz1 = rows.length ? rows[rows.length - 1].z + ROW : zb;
  islands.forEach(([a, b], i) => {
    for (const row of rows) {
      g.box(a, row.z, b, row.z + ROW, 0, 0.14, kerb, grass, { sides: [true, true, true, true] });
      g.prop({ kind: 'tree', x: (a + b) / 2, y: 0.14, z: row.z + ROW / 2, rot: r.next() * 6, scale: r.range(0.6, 0.85), variant: r.int(0, 2) });
    }
    // Lamps stand on islands (never in an aisle), one per second island.
    if (i % 2 === 0 && rows.length) lamp(g, (a + b) / 2, rows[0].z + ROW / 2 + 1, seed);
  });

  // Spine paving with zebra bars over each aisle.
  if (hasSpine) {
    const zs = front ? -0.6 : z0;
    const pieces = gaps(zs, iz1, aisles.map(([a, b]) => [a - 0.01, b + 0.01] as [number, number]), 0.2);
    for (const [a, b] of pieces) g.flat(sx - SPINE / 2, a, sx + SPINE / 2, b, 0.062, paving);
    const paint = mat(0xe9e7df, P.CONCRETE, seed);
    for (const [a, b] of aisles) for (let k = -2; k <= 2; k++) g.flat(sx + k * 0.42 - 0.17, a, sx + k * 0.42 + 0.17, b, 0.07, paint);
  }

  // Rear lot: walk beside the side drive from the street to the building's back wall, and along it to the spine.
  if (!front && driveX !== undefined) {
    const inward = driveX < mid ? 1 : -1;
    const wx = driveX + inward * (DRIVE_W / 2 + 1.0);
    g.flat(wx - 0.8, -0.6, wx + 0.8, z0 + 1.3, 0.062, paving);
    if (hasSpine) g.flat(Math.min(wx, sx), z0 + 0.1, Math.max(wx, sx), z0 + 1.3, 0.062, paving);
  }

  // Planted edge to the street (front lot) and around the other sides, broken for drives and the spine.
  const zStreet = front ? zr : z0 + 1.3;
  if (front) {
    for (const [a, b] of gaps(x0, x1, cuts)) {
      g.flat(a, z0, b, zr - 0.3, 0.052, grass);
      const n = Math.max(1, Math.round((b - a) / 1.5));
      for (let i = 0; i < n; i++) {
        const x = a + ((b - a) * (i + 0.5)) / n;
        // Keep the sightline at the drive mouths clear: hedge only beyond 2.5 m of the pavement.
        if (cuts.some(([c0, c1]) => x > c0 - 2.5 && x < c1 + 2.5)) continue;
        g.prop({ kind: 'bush', x, y: 0, z: z0 + 0.6, rot: r.next() * 6, scale: r.range(0.55, 0.75) });
      }
      if (b - a > 9) g.prop({ kind: 'tree', x: (a + b) / 2, y: 0, z: z0 + 1.1, rot: r.next() * 6, scale: r.range(0.7, 1), variant: r.int(0, 2) });
    }
  }
  // Side and rear margins.
  const sideStrip = (a: number, b: number): void => {
    if (b - a < 0.4) return;
    g.flat(a, zStreet, b, z1, 0.052, grass);
    for (let z = zStreet + 1.2; z < z1 - 1; z += 3.2) g.prop({ kind: 'bush', x: (a + b) / 2, y: 0, z, rot: r.next() * 6, scale: r.range(0.5, 0.7) });
  };
  if (!drives.some((dx) => dx < mid)) sideStrip(x0, x0 + 1);
  if (!drives.some((dx) => dx >= mid)) sideStrip(x1 - 1, x1);
  // A last single row still needs its aisle in front of it, so planting starts beyond that.
  const lastRow = rows[rows.length - 1];
  const zEnd = !lastRow ? zr : lastRow.back ? lastRow.z + ROW : lastRow.z + ROW + AISLE;
  if (z1 - zEnd >= 1) {
    for (const [a, b] of gaps(xa, xb, hasSpine ? [[sx - SPINE / 2, sx + SPINE / 2]] : [])) {
      g.flat(a, zEnd, b, z1, 0.052, grass);
      for (let x = a + 1; x < b - 0.5; x += 2.2) g.prop({ kind: 'bush', x, y: 0, z: (zEnd + z1) / 2, rot: r.next() * 6, scale: r.range(0.5, 0.7) });
      if (b - a > 8) g.prop({ kind: 'tree', x: (a + b) / 2, y: 0, z: (zEnd + z1) / 2 - 0.3, rot: r.next() * 6, scale: r.range(0.8, 1.05), variant: r.int(0, 2) });
    }
  }
}

const asphaltMat = (seed: number): Mat => mat(0x47484b, P.CONCRETE, seed);

/** Zebra bars across [za, zb] at x, running along z (people cross in x). */
function zebra(g: GeoBuilder, x: number, za: number, zb: number, seed: number): void {
  const paint = mat(0xe9e7df, P.CONCRETE, seed);
  for (let k = -2; k <= 2; k++) g.flat(x + k * 0.42 - 0.17, za, x + k * 0.42 + 0.17, zb, 0.07, paint);
}

/**
 * Industrial gate and truck yard: an 8 m gate drive (curb cut, posts, open leaf, fence either side),
 * a lane to the docks and a dock apron deep enough for a truck to swing (11 m). The gate sits on the side
 * away from the junction. Returns the gate's x centre and side so employee parking can take the other side.
 */
export function truckYard(g: GeoBuilder, r: Rng, zDock: number, seed: number, xa: number, xb: number): { cx: number; side: -1 | 1 } {
  const gw = 8, w = g.w;
  const side = driveSide(g, r);
  const cx = side < 0 ? -w / 2 + 0.6 + gw / 2 : w / 2 - 0.6 - gw / 2;
  curbCut(g, cx, g.sidewalk, seed, zDock, gw);
  g.flat(xa, Math.max(0.5, zDock - 11), xb, zDock, 0.045, asphaltMat(seed));
  // Front fence either side of the gate, posts at the opening, the sliding leaf drawn back along the fence.
  const grey = hex(0x6f7478);
  const post = mat(0x55595d, P.METAL, seed);
  for (const [a, b] of gaps(-w / 2 + 0.2, w / 2 - 0.2, [[cx - gw / 2, cx + gw / 2]], 0.5)) {
    g.wall(b, 0.3, a, 0.3, 0, 2, { color: grey, pattern: P.WOOD, seed, fh: 3, bay: 1 });
  }
  for (const s of [-1, 1]) g.box(cx + s * (gw / 2 + 0.15) - 0.15, 0.15, cx + s * (gw / 2 + 0.15) + 0.15, 0.45, 0, 2.4, post, post);
  // A guard hut inside the gate.
  const hx = cx + (side < 0 ? 1 : -1) * (gw / 2 + 1.8);
  g.box(hx - 1, 1.2, hx + 1, 3.2, 0, 2.6, mat(0xd8d3c8, P.OFFICE, seed, 2.6, 2), mat(0x7d7a74, P.ROOF_FLAT, seed));
  return { cx, side };
}

/**
 * Office drop-off: a one-way lay-by inside the setback with a curb cut at each end, a planted median
 * between them and the sidewalk, and a paved walk straight to the entrance with a zebra over the lane.
 * Needs the building front at z0 >= 8.
 */
export function dropOff(g: GeoBuilder, r: Rng, z0: number, seed: number): void {
  const len = Math.max(14, Math.min(g.w - 16, 26)), laneZ = 1.8, laneW = 3.4;
  const asphalt = asphaltMat(seed), grass = mat(0x5f7a3c, P.GRASS, seed), paving = mat(0xc4c0b6, P.PAVING, seed);
  const ends = [-len / 2 + 1.8, len / 2 - 1.8];
  for (const x of ends) curbCut(g, x, g.sidewalk, seed, laneZ + 0.3, 3.6);
  g.flat(ends[0] - 1.8, laneZ, ends[1] + 1.8, laneZ + laneW, 0.052, asphalt);
  // Walk across the median and the lane to the door.
  g.flat(-1.5, -0.6, 1.5, laneZ, 0.062, paving);
  g.flat(-1.5, laneZ + laneW, 1.5, z0, 0.062, paving);
  zebra(g, 0, laneZ, laneZ + laneW, seed);
  // Median planting either side of the walk, kerbed, hedge low enough to keep sightlines at the cuts.
  for (const [a, b] of [[ends[0] + 1.8 + 0.3, -1.8], [1.8, ends[1] - 1.8 - 0.3]] as [number, number][]) {
    if (b - a < 1) continue;
    g.box(a, 0, b, laneZ - 0.2, 0, 0.14, mat(0xb8b4ac, P.CONCRETE, seed), grass);
    g.prop({ kind: 'tree', x: (a + b) / 2, y: 0.14, z: laneZ / 2, rot: r.next() * 6, scale: r.range(0.6, 0.8), variant: r.int(0, 2) });
  }
  // Planting between lane and building either side of the walk, and trees outside the lay-by.
  for (const [a, b] of gaps(-len / 2, len / 2, [[-1.8, 1.8]], 1)) {
    g.flat(a, laneZ + laneW + 0.3, b, z0 - 0.3, 0.052, grass);
    const n = Math.max(1, Math.round((b - a) / 1.6));
    for (let i = 0; i < n; i++) g.prop({ kind: 'bush', x: a + ((b - a) * (i + 0.5)) / n, y: 0, z: z0 - 1.2, rot: r.next() * 6, scale: r.range(0.55, 0.7) });
  }
  for (const s of [-1, 1]) {
    const x = s * (len / 2 + 3.5);
    if (Math.abs(x) < g.w / 2 - 2) g.prop({ kind: 'tree', x, y: 0, z: 3, rot: r.next() * 6, scale: r.range(0.8, 1), variant: r.int(0, 2) });
  }
  lamp(g, ends[1] + 2.6, laneZ + laneW + 0.8, seed);
}

/** Employee car park on the far side of the yard from the truck gate, with its own entrance; skipped when it won't fit. */
export function employeeLot(g: GeoBuilder, r: Rng, gate: { cx: number; side: -1 | 1 }, zDock: number, seed: number): void {
  const w = g.w, gw = 8;
  const a = gate.side < 0 ? gate.cx + gw / 2 + 1 : -w / 2 + 1;
  const b = gate.side < 0 ? w / 2 - 1 : gate.cx - gw / 2 - 1;
  const zEnd = zDock - 12;
  if (b - a < 22 || zEnd - 1 < 13) return;
  carPark(g, r, a, 1, b, zEnd, 0.7, seed, gate.side < 0 ? b - 0.6 - DRIVE_W / 2 : a + 0.6 + DRIVE_W / 2);
}
