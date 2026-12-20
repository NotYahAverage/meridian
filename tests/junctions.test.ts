import { describe, expect, it } from 'vitest';
import { City } from '../src/sim/City';
import { buildRoad, previewRoad, snap } from '../src/sim/CityCommands';

const city = () => new City({ name: 'Gap', seed: 12, preset: 'highlands', flatTerrain: 10, unlimitedMoney: true, empty: true });
const plan = (c: City, ax: number, az: number, bx: number, bz: number) => previewRoad(c, 'avenue', snap(c, ax, az, 'avenue'), snap(c, bx, bz, 'avenue'), null);

describe('junction spacing', () => {
  it('refuses a side road that leaves no room for a car before the next junction', () => {
    const c = city();
    buildRoad(c, plan(c, 1000, 1500, 1500, 1500));
    buildRoad(c, plan(c, 1200, 1500, 1200, 1700));
    expect(plan(c, 1238, 1500, 1238, 1700).error).toBe('Too close to another junction');
    expect(plan(c, 1238, 1400, 1238, 1600).error).toBe('Too close to another junction');
    expect(plan(c, 1260, 1500, 1260, 1700).error).toBeUndefined();
  });
});
