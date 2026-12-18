import { describe, expect, it } from 'vitest';
import { City } from '../src/sim/City';
import { fillZone } from '../src/sim/CityCommands';
import { fastForward } from '../src/sim/CitySim';
import { deserializeCity, serializeCity } from '../src/sim/save/Serializer';
import { Zone } from '../src/sim/types';
import { servicedGrid } from './helpers';

function town(): City {
  const city = new City({ name: 'Districts', seed: 1234, preset: 'lakes', flatTerrain: 10, civSeed: 6 });
  city.economy.money = 5_000_000;
  servicedGrid(city);
  return city;
}

const house = (cx: number, cz: number, i: number) => ({ seed: i * 7919, id: 100000 + i, style: 'house' as const, cx, cz });

describe('district style guidelines', () => {
  it('pull new buildings strongest in the middle and fade towards the border', () => {
    const city = town();
    const sp = city.terrain.spawn;
    const x = sp.endX + 300, z = sp.endZ;
    const mine = city.style.save({ ...city.style.movements[0], name: 'Mine' })!;
    const d = city.districts.create('Test')!;
    city.districts.paint(x, z, 160, d.id);
    city.districts.setStyle(d.id, mine.id, 'require');
    const share = (px: number) => {
      let n = 0;
      for (let i = 1; i <= 300; i++) if (city.style.pick(house(px, z, i)) === mine.id) n++;
      return n / 300;
    };
    const centre = share(x), edge = share(x + 150), outside = share(x + 400);
    expect(centre).toBeGreaterThan(0.85);
    expect(edge).toBeLessThan(centre - 0.2);
    expect(edge).toBeGreaterThan(outside);
    expect(outside).toBe(0);
    // Encouraging leans less than requiring; no guideline means no pull.
    city.districts.setStyle(d.id, mine.id, 'encourage');
    expect(share(x)).toBeLessThan(0.75);
    city.districts.setStyle(d.id, null);
    expect(share(x)).toBe(0);
  });

  it('are kept in the save, and a required style is renovated into old buildings', () => {
    const city = town();
    const sp = city.terrain.spawn;
    fillZone(city, sp.endX + 120, sp.endZ - 100, Zone.ResLow);
    fastForward(city, 24 * 100);
    const mine = city.style.save({ ...city.style.movements[0], name: 'Mine', wall: 'brick' })!;
    const d = city.districts.create('Old')!;
    city.districts.paint(sp.endX + 120, sp.endZ - 100, 400, d.id);
    const before = [...city.buildings.all.values()].filter((b) => city.style.canDress(b) && b.movement === 0).length;
    expect(before).toBeGreaterThan(0);
    city.districts.setStyle(d.id, mine.id, 'require');
    const again = deserializeCity(JSON.parse(JSON.stringify(serializeCity(city))), { flatTerrain: 10 });
    expect(again.districts.list.get(d.id)).toEqual(expect.objectContaining({ style: mine.id, rule: 'require' }));
    fastForward(city, 24 * 30 * 3);
    const now = [...city.buildings.all.values()].filter((b) => city.style.canDress(b) && b.movement === mine.id).length;
    expect(now).toBeGreaterThan(0);
  });
});
