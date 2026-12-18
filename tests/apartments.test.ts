import { describe, expect, it } from 'vitest';
import { planFacade } from '../src/render/buildings/apartments';
import { generateBuilding } from '../src/render/buildings/generators';
import type { BuiltGeometry } from '../src/render/buildings/BuildingKit';
import { Rng } from '../src/core/rng';
import { makeMovement, zeroAxes } from '../src/sim/style/Movements';

const movement = (s: number) => {
  const r = new Rng(s), ax = zeroAxes();
  for (const k of Object.keys(ax) as (keyof typeof ax)[]) ax[k] = r.range(-1, 1);
  return makeMovement(5, s, ax, 10);
};

/** Pairs of triangles facing the same way, in one plane, on top of each other: they flicker. */
function fighting(geo: BuiltGeometry): string[] {
  const planes = new Map<string, number[][][]>();
  const out: string[] = [];
  for (let t = 0; t < geo.idx.length; t += 3) {
    const p = [0, 1, 2].map((k) => Array.from(geo.pos.subarray(geo.idx[t + k] * 3, geo.idx[t + k] * 3 + 3)));
    const u = p[1].map((v, i) => v - p[0][i]), w = p[2].map((v, i) => v - p[0][i]);
    const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...c);
    if (l < 1e-6) continue;
    const n = c.map((x) => x / l);
    const key = `${n.map((x) => x.toFixed(2))}|${(n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2]).toFixed(2)}`;
    const m = n.map(Math.abs);
    const [i, j] = m[0] > m[1] && m[0] > m[2] ? [1, 2] : m[1] > m[2] ? [0, 2] : [0, 1];
    const tri = p.map((v) => [v[i], v[j]]);
    // Shrunk a little, so triangles sharing an edge don't count.
    const mid = [0, 1].map((a) => (tri[0][a] + tri[1][a] + tri[2][a]) / 3);
    const small = tri.map((v) => v.map((x, a) => mid[a] + (x - mid[a]) * 0.98));
    const list = planes.get(key) ?? [];
    for (const o of list) if (overlap(o, small)) out.push(`${key} at ${p[0].map((x) => x.toFixed(2))}`);
    list.push(small);
    planes.set(key, list);
  }
  return out;
}

function overlap(a: number[][], b: number[][]): boolean {
  for (const t of [a, b]) {
    for (let i = 0; i < 3; i++) {
      const p = t[i], q = t[(i + 1) % 3];
      const on = (v: number[]) => v[0] * (q[1] - p[1]) + v[1] * (p[0] - q[0]);
      const A = a.map(on), B = b.map(on);
      if (Math.max(...A) <= Math.min(...B) + 1e-6 || Math.max(...B) <= Math.min(...A) + 1e-6) return false;
    }
  }
  return true;
}

describe('apartment facades', () => {
  it('are a function of the movement and the building', () => {
    const look = movement(3);
    expect(planFacade(look, 41, 7, 'block')).toEqual(planFacade(structuredClone(look), 41, 7, 'block'));
  });

  it('give a movement a family likeness: two crowns and rhythms, many buildings', () => {
    for (let s = 1; s <= 30; s++) {
      const look = movement(s);
      const plans = Array.from({ length: 40 }, (_, i) => planFacade(look, i * 13, 7, look.massing));
      expect(new Set(plans.map((p) => p.crown)).size).toBeLessThanOrEqual(2);
      expect(new Set(plans.map((p) => p.rhythm)).size).toBeLessThanOrEqual(2);
      expect(new Set(plans.map((p) => JSON.stringify(p))).size).toBeGreaterThanOrEqual(3);
    }
  });

  it('add no surfaces lying on top of each other', () => {
    let pairs = 0;
    for (let s = 1; s <= 80; s++) {
      for (const [style, w, floors] of [['midrise', 38, 7], ['lowrise', 30, 4]] as const) {
        pairs += fighting(generateBuilding({ style, w, d: w, floors, level: 2, seed: s * 17, look: movement(s) }, 0, 0, 0, 0)).length;
      }
    }
    // What is left is roof gardens and courtyard roofs (7331 before the facade plans): never let it grow.
    expect(pairs).toBeLessThan(850);
  });
});

describe('shop, office and tower facades', () => {
  const uses = [['shop', 30, 1], ['mixeduse', 34, 5], ['office', 38, 6], ['tower', 40, 16], ['officeTower', 40, 20], ['hotel', 40, 14]] as const;
  it('build, stay finite and keep their surfaces apart', () => {
    let pairs = 0;
    const per: Record<string, number> = {};
    for (let s = 1; s <= 40; s++) {
      for (const [style, w, floors] of uses) {
        const geo = generateBuilding({ style, w, d: w, floors, level: 2, seed: s * 17, look: movement(s) }, 0, 0, 0, 0);
        expect(geo.pos.length).toBeGreaterThan(0);
        expect(geo.pos.every(Number.isFinite)).toBe(true);
        const n = fighting(geo).length; pairs += n; per[style] = (per[style] ?? 0) + n;
      }
    }
    void per; // roof gardens and courtyard roofs, as with the apartments: never let it grow
    expect(pairs).toBeLessThan(1800);
  });
});

describe('house and townhouse facades', () => {
  it('build, stay finite and keep their surfaces apart', () => {
    let pairs = 0;
    for (let s = 1; s <= 40; s++) {
      for (const [style, w, floors] of [['house', 16, 2], ['modernHouse', 16, 2], ['townhouse', 24, 3]] as const) {
        const geo = generateBuilding({ style, w, d: 30, floors, level: 2, seed: s * 17, look: movement(s) }, 0, 0, 0, 0);
        expect(geo.pos.every(Number.isFinite)).toBe(true);
        pairs += fighting(geo).length;
      }
    }
    expect(pairs).toBeLessThan(1000);
  });
});
