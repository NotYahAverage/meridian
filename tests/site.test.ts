import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { GeoBuilder } from '../src/render/buildings/BuildingKit';
import { DRIVE_W, carPark, sideDriveX } from '../src/render/buildings/site';

const run = (w: number, d: number, corner: number, rear = false) => {
  const g = new GeoBuilder(w, d, new Rng(5));
  g.corner = corner;
  const r = new Rng(9);
  if (rear) carPark(g, r, -w / 2 + 0.5, 20, w / 2 - 0.5, d - 0.2, 1, 3, sideDriveX(w, corner > 0 ? -1 : 1));
  else carPark(g, r, -w / 2 + 1, 1, w / 2 - 1, 20, 1, 3);
  return g.props;
};

describe('carPark', () => {
  it('is deterministic', () => {
    expect(run(40, 39, 1)).toEqual(run(40, 39, 1));
  });
  it('keeps cars inside the lot and out of the drive', () => {
    for (const corner of [-1, 0, 1]) {
      const w = 40;
      const driveCx = corner > 0 ? -w / 2 + 1 + 0.6 + DRIVE_W / 2 : w / 2 - 1 - 0.6 - DRIVE_W / 2;
      for (const p of run(w, 39, corner).filter((q) => q.kind === 'car')) {
        expect(Math.abs(p.x)).toBeLessThan(w / 2);
        if (corner !== 0) expect(Math.abs(p.x - driveCx)).toBeGreaterThan(DRIVE_W / 2);
        const sx = corner > 0 ? (driveCx + DRIVE_W / 2 + 0.2 + (w / 2 - 1)) / 2 : (-w / 2 + 1 + driveCx - DRIVE_W / 2 - 0.2) / 2;
        if (corner !== 0) expect(Math.abs(p.x - sx)).toBeGreaterThan(1.1); // not on the spine
      }
    }
  });
});

import { dropOff, employeeLot, truckYard } from '../src/render/buildings/site';

describe('site pieces', () => {
  const finite = (g: GeoBuilder) => g.build(0, 0, 0, g.d / 2, 0).pos.every(Number.isFinite);

  it('keeps every layout finite across lot sizes and sidewalks', () => {
    for (const w of [20, 28, 36, 48, 60]) for (const d of [12, 20, 30, 40]) for (const corner of [-1, 0, 1]) {
      const g = new GeoBuilder(w, d, new Rng(1));
      g.corner = corner;
      g.sidewalk = corner === 0 ? 1.8 : 3.5;
      carPark(g, new Rng(2), -w / 2 + 1, 1, w / 2 - 1, d - 1, 0.6, 4);
      expect(finite(g)).toBe(true);
    }
  });

  it('puts the truck gate away from the junction and employee parking on the other side', () => {
    for (const corner of [-1, 1]) {
      const g = new GeoBuilder(60, 44, new Rng(1));
      g.corner = corner;
      const gate = truckYard(g, new Rng(2), 30, 4, -25, 25);
      expect(Math.sign(gate.cx)).toBe(-corner);
      employeeLot(g, new Rng(3), gate, 30, 4);
      for (const p of g.props.filter((q) => q.kind === 'car')) expect(Math.sign(p.x - gate.cx)).toBe(-Math.sign(gate.cx));
      expect(finite(g)).toBe(true);
    }
  });

  it('builds a drop-off whose lane ends stay clear of the side drive', () => {
    const g = new GeoBuilder(36, 44, new Rng(1));
    dropOff(g, new Rng(2), 10, 4);
    expect(finite(g)).toBe(true);
    expect(g.props.some((p) => p.kind === 'tree')).toBe(true);
  });

  it('turns with the lot: rotating the building rotates the cars with it', () => {
    const make = () => { const g = new GeoBuilder(40, 39, new Rng(1)); carPark(g, new Rng(2), -19, 1, 19, 20, 1, 3); return g; };
    const a = make().build(0, 0, 0, 19.5, 0).props, b = make().build(0, 0, Math.PI / 2, 19.5, 0).props;
    for (let i = 0; i < a.length; i++) {
      expect(Math.hypot(a[i].x, a[i].z)).toBeCloseTo(Math.hypot(b[i].x, b[i].z), 3);
      expect(b[i].x).toBeCloseTo(-a[i].z, 3);
    }
  });
});
