import { describe, expect, it } from 'vitest';
import { planDrives } from '../src/render/buildings/driveSpacing';

const inset = 4.25;
const pos = (l: { s: number; side: number; w: number }, e: number) => l.s + e * (l.side > 0 ? 1 : -1) * (l.w / 2 - inset);

describe('planDrives', () => {
  it('keeps neighbouring drives apart and away from the road ends', () => {
    for (const side of [1, -1]) {
      const lots = [0, 1, 2, 3, 4].map((i) => ({ id: i, s: 22 + i * 42, side, w: 40 }));
      const len = 5 * 42 + 44;
      const edges = planDrives(lots, len, inset);
      const at = lots.map((l) => pos(l, edges.get(l.id)!));
      for (let i = 1; i < at.length; i++) expect(Math.abs(at[i] - at[i - 1])).toBeGreaterThan(25);
      expect(at[0]).toBeGreaterThan(20);
      expect(len - at[4]).toBeGreaterThan(20);
    }
  });
  it('is deterministic and leaves each side of the road independent', () => {
    const lots = [{ id: 1, s: 30, side: 1, w: 30 }, { id: 2, s: 30, side: -1, w: 30 }];
    expect(planDrives(lots, 200, inset)).toEqual(planDrives([...lots].reverse(), 200, inset));
  });
});
