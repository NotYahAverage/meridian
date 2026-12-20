import * as THREE from 'three';
import { clamp } from '../../core/math';
import { Rng } from '../../core/rng';
import type { Building } from '../../sim/buildings/Buildings';
import type { City } from '../../sim/City';
import { lotBox, STAGES, stageOf } from '../../sim/mayor/Mayor';
import { type BuiltGeometry, GeoBuilder, hex, type Mat, P } from './BuildingKit';
import { mergeBuilt } from './BuildingRenderer';

/**
 * What stands on a developer's lot while the mayor's decision plays out: survey stakes
 * round a held lot, then cleared ground, foundations, the structural frame rising floor
 * by floor and scaffolding as the finished facade climbs after it. The facade itself is
 * the real building, cut off by the shader (see `cladding`).
 */

/** Height (m) up to which a project's real building shows: nothing until the exterior goes on. */
export function cladding(progress: number, height: number): number {
  if (progress < STAGES[3].from) return 0;
  const t = clamp((progress - STAGES[3].from) / (STAGES[4].from - STAGES[3].from), 0, 1);
  return progress >= STAGES[4].from ? Math.min(255, Math.ceil(height) + 3) : Math.min(255, Math.round(1 + t * (height + 1)));
}

const m = (color: number, pattern: number): Mat => ({ color: hex(color), pattern, seed: 7, fh: 3, bay: 3 });
const DIRT = m(0x8d765a, P.DIRT);
const SOIL = m(0x705a42, P.DIRT);
const CONCRETE = m(0xb3aea4, P.CONCRETE);
const STEEL = m(0x5c5f63, P.METAL);
const HOARDING = m(0x2e5b78, P.TRIM);
const CABIN = m(0xe4e1d8, P.TRIM);
const PLANT = m(0xe0a526, P.TRIM);
const DARK = m(0x2c2c2e, P.TRIM);
const NET = m(0xd9772e, P.TRIM);
const TIMBER = m(0xb08a5a, P.TRIM);

type Plate = [number, number, number, number];

/** The building's outline in lot space at a height: whatever reaches above it, so setbacks show. */
function footprint(b: Building, geo: BuiltGeometry, above: number): Plate {
  const ca = Math.cos(b.angle), sa = Math.sin(b.angle);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < geo.vertexCount; i++) {
    if (geo.pos[i * 3 + 1] - b.y < above) continue;
    const dx = geo.pos[i * 3] - b.cx, dz = geo.pos[i * 3 + 2] - b.cz;
    const x = dx * ca + dz * sa, z = -dx * sa + dz * ca + b.hd;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  // Just inside the walls, so the frame never pokes through the finished face.
  return x0 > x1 ? [-b.hw + 3, 6, b.hw - 3, b.hd * 2 - 3] : [x0 + 0.8, z0 + 0.8, x1 - 0.8, z1 - 0.8];
}

function fence(g: GeoBuilder, hw: number, d: number): void {
  const t = 0.12, gate = 3.5;
  g.box(-hw, 0, -gate, t, 0, 2.2, HOARDING, HOARDING);
  g.box(gate, 0, hw, t, 0, 2.2, HOARDING, HOARDING);
  g.box(-hw, d - t, hw, d, 0, 2.2, HOARDING, HOARDING);
  g.box(-hw, t, -hw + t, d - t, 0, 2.2, HOARDING, HOARDING);
  g.box(hw - t, t, hw, d - t, 0, 2.2, HOARDING, HOARDING);
}

function excavator(g: GeoBuilder, x: number, z: number): void {
  g.box(x - 1.6, z - 1.3, x + 1.6, z - 0.6, 0, 0.7, DARK, DARK);
  g.box(x - 1.6, z + 0.6, x + 1.6, z + 1.3, 0, 0.7, DARK, DARK);
  g.box(x - 1.2, z - 0.9, x + 1.0, z + 0.9, 0.7, 1.6, PLANT, PLANT);
  g.box(x - 1.1, z - 0.8, x, z + 0.2, 1.6, 2.8, STEEL, PLANT);
  g.box(x + 0.6, z - 0.15, x + 3.4, z + 0.15, 2.2, 2.55, PLANT, PLANT);
  g.box(x + 3.1, z - 0.15, x + 3.4, z + 0.15, 0.5, 2.2, PLANT, PLANT);
  g.box(x + 2.8, z - 0.6, x + 3.9, z + 0.6, 0, 0.6, DARK, DARK);
}

function heap(g: GeoBuilder, x: number, z: number, r: number): void {
  for (let i = 0; i < 3; i++) {
    const s = r * (1 - i * 0.3);
    g.box(x - s, z - s * 0.8, x + s, z + s * 0.8, i * 0.6, (i + 1) * 0.6, SOIL, SOIL);
  }
}

/** Columns on a grid between two heights. */
function columns(g: GeoBuilder, [x0, z0, x1, z1]: [number, number, number, number], y0: number, y1: number, size: number, mat: Mat): void {
  const nx = Math.max(1, Math.round((x1 - x0) / 7)), nz = Math.max(1, Math.round((z1 - z0) / 7));
  for (let i = 0; i <= nx; i++) {
    for (let k = 0; k <= nz; k++) {
      const x = x0 + ((x1 - x0 - size) * i) / nx, z = z0 + ((z1 - z0 - size) * k) / nz;
      g.box(x, z, x + size, z + size, y0, y1, mat, mat);
    }
  }
}

/** The site at one moment. `step` is floors framed or clad. */
function site(b: Building, geo: BuiltGeometry, stage: number, step: number): BuiltGeometry {
  const hw = b.hw, d = b.hd * 2;
  const g = new GeoBuilder(hw * 2, d, new Rng(b.seed));
  const plate = footprint(b, geo, Math.min(3, geo.height * 0.4));
  const [x0, z0, x1, z1] = plate;
  const fh = clamp((geo.height * 0.9) / Math.max(1, b.floors), 2.7, 4.2);

  g.box(-hw, 0, hw, d, -0.3, 0.1, DIRT, DIRT);
  fence(g, hw, d);
  g.box(-hw + 0.8, 0.8, -hw + 6.8, 3.4, 0.1, 2.8, CABIN, STEEL);
  if (stage >= 2) g.box(-hw + 0.8, 0.8, -hw + 6.8, 3.4, 2.8, 5.4, CABIN, STEEL);

  if (stage === 0) {
    excavator(g, 0, d * 0.55);
    heap(g, -hw * 0.5, d * 0.7, 3);
    heap(g, hw * 0.5, d * 0.35, 2.4);
  } else if (stage === 1) {
    // Footings and rebar first, then the slab over half the plate.
    columns(g, plate, 0.1, 0.7, 1.6, CONCRETE);
    columns(g, plate, 0.7, 2.2, 0.25, STEEL);
    g.box(x0, z0, (x0 + x1) / 2, z1, 0.1, 0.55, CONCRETE, CONCRETE);
    excavator(g, hw * 0.45, d * 0.25);
    heap(g, -hw + 4, d - 4, 2.5);
  } else {
    g.box(x0, z0, x1, z1, 0.1, 0.55, CONCRETE, CONCRETE);
    // Timber and steel waiting to go up.
    for (let i = 0; i < 3; i++) g.box(hw - 4.5, 2 + i * 1.6, hw - 1, 3 + i * 1.6, 0.1, 0.9, i === 1 ? STEEL : TIMBER, i === 1 ? STEEL : TIMBER);
  }

  if (stage === 2 || stage === 3) {
    const floors = stage === 2 ? step : b.floors;
    for (let f = 0; f < floors; f++) {
      const y = 0.55 + f * fh;
      const at = footprint(b, geo, Math.min(y + 1, geo.height * 0.85));
      columns(g, at, y, y + fh - 0.25, 0.45, STEEL);
      g.box(at[0], at[1], at[2], at[3], y + fh - 0.25, y + fh, CONCRETE, CONCRETE);
    }
    // Columns for the floor about to be poured.
    const top = 0.55 + floors * fh;
    if (stage === 2) columns(g, footprint(b, geo, Math.min(top + 1, geo.height * 0.85)), top, top + fh * 0.6, 0.3, STEEL);
  }
  if (stage === 3) {
    // Scaffolding and netting where the facade is being fixed.
    const y = step * 3, o = 1.1;
    const [x0, z0, x1, z1] = footprint(b, geo, Math.min(y + 1, geo.height * 0.85));
    for (const [a, c, e, f] of [[x0 - o, z0 - o, x1 + o, z0 - o + 0.3], [x0 - o, z1 + o - 0.3, x1 + o, z1 + o], [x0 - o, z0 - o, x0 - o + 0.3, z1 + o], [x1 + o - 0.3, z0 - o, x1 + o, z1 + o]]) {
      g.box(a, c, e, f, y, y + 1.2, NET, NET);
    }
    columns(g, [x0 - o, z0 - o, x1 + o, z1 + o], 0.1, y + 1.2, 0.15, STEEL);
  }
  return g.build(b.cx, b.cz, b.angle, b.hd, b.y);
}

/** Orange stakes and tape round a lot that is being held. */
function stakes(city: City, p: NonNullable<City['mayor']['open']>): BuiltGeometry {
  const { w, d, angle } = p.site;
  const box = lotBox(p.site, w, d);
  const g = new GeoBuilder(w, d, new Rng(p.id));
  const hw = w / 2;
  for (let i = 0; i <= 6; i++) {
    for (const [x, z] of [[-hw + (w * i) / 6, 0], [-hw + (w * i) / 6, d], [-hw, (d * i) / 6], [hw, (d * i) / 6]]) g.box(x - 0.15, z - 0.15, x + 0.15, z + 0.15, -3, 1.8, NET, NET);
  }
  for (const [a, c, e, f] of [[-hw, -0.05, hw, 0.05], [-hw, d - 0.05, hw, d + 0.05], [-hw - 0.05, 0, -hw + 0.05, d], [hw - 0.05, 0, hw + 0.05, d]]) g.box(a, c, e, f, 1.1, 1.35, PLANT, PLANT);
  const y = Math.max(p.site.y, city.terrain.heightAt(box.cx, box.cz));
  return g.build(box.cx, box.cz, angle, d / 2, y);
}

export class ProjectSites {
  private meshes = new Map<string, THREE.Mesh>();

  constructor(private city: City, private material: THREE.Material, private depth: THREE.Material, private group: THREE.Group) {}

  /** Brings the sites up to date; meshes are rebuilt only when something visibly changes. */
  update(geometryOf: (id: number) => BuiltGeometry | undefined): void {
    const want = new Set<string>();
    const add = (key: string, baseY: number, make: () => BuiltGeometry) => {
      want.add(key);
      if (this.meshes.has(key)) return;
      // Slot -1: no per-building state, drawn as built.
      const mesh = new THREE.Mesh(mergeBuilt([{ geo: make(), slot: -1, baseY }]), this.material);
      mesh.customDepthMaterial = this.depth;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.meshes.set(key, mesh);
    };
    const open = this.city.mayor.open;
    if (open) add(`held:${open.id}`, open.site.y, () => stakes(this.city, open));
    for (const p of this.city.mayor.projects) {
      const b = this.city.buildings.get(p.buildingId!);
      const geo = b && geometryOf(b.id);
      if (!b || !geo || b.progress >= 1) continue;
      const stage = stageOf(b.progress);
      const step = stage === 2
        ? Math.ceil(((b.progress - STAGES[2].from) / (STAGES[3].from - STAGES[2].from)) * b.floors)
        : stage === 3 ? Math.floor(cladding(b.progress, geo.height) / 3) : 0;
      add(`${p.id}:${stage}:${step}`, b.y, () => site(b, geo, stage, step));
    }
    for (const [key, mesh] of this.meshes) {
      if (want.has(key)) continue;
      this.group.remove(mesh);
      mesh.geometry.dispose();
      this.meshes.delete(key);
    }
  }
}
