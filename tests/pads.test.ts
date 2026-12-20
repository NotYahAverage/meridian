import { describe, expect, it } from 'vitest';
import { City } from '../src/sim/City';
import { newBuilding } from '../src/sim/buildings/Buildings';
import { conformTerrain } from '../src/sim/world/TerrainConform';

describe('lot pads', () => {
  it('keep the ground under the lower of two neighbouring floors', () => {
    const c = new City({ name: 'Pads', seed: 1, preset: 'highlands', flatTerrain: 10, unlimitedMoney: true, empty: true });
    const at = (cx: number, y: number) => newBuilding({ kind: 'zoned', typeId: 'house', style: 'house', cx, cz: 1000, angle: 0, hw: 6, hd: 6, y });
    c.buildings.add(at(1000, 11));
    c.buildings.add(at(1012, 16));
    conformTerrain(c.terrain, c.roads, c.buildings, { minX: 960, minZ: 960, maxX: 1060, maxZ: 1040 });
    for (let x = 994; x <= 1006; x += 1) expect(c.terrain.heightAt(x, 1000)).toBeLessThan(11);
  });
});
