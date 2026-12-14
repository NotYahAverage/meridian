import { Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { generateFor, rayHitsBuilding } from '../src/render/buildings/BuildingRenderer';
import { newBuilding } from '../src/sim/buildings/Buildings';

describe('picking', () => {
  it('a house is picked by the house, not by its garden', () => {
    const b = newBuilding({ kind: 'zoned', typeId: 'house_large', style: 'house', cx: 0, cz: 0, angle: 0, hw: 11, hd: 17, floors: 2 });
    const geo = generateFor(b);
    const down = (x: number, z: number) => rayHitsBuilding(new Ray(new Vector3(x, 100, z), new Vector3(0, -1, 0)), geo, 0, geo.height);
    let hits = 0, total = 0;
    for (let x = -10.5; x < 11; x++) for (let z = -16.5; z < 17; z++) { total++; if (down(x, z) !== null) hits++; }
    expect(hits).toBeGreaterThan(20);
    expect(hits).toBeLessThan(total * 0.7);
  });
});
