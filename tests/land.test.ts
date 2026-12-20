import { describe, expect, it } from 'vitest';
import { City } from '../src/sim/City';
import { buildRoad, previewRoad, snap } from '../src/sim/CityCommands';
import { LAND_BASE_PRICE, LAND_TILE, Land } from '../src/sim/world/Land';
import { deserializeCity, serializeCity } from '../src/sim/save/Serializer';

function limited(): City {
  const city = new City({ name: 'Parcels', seed: 31, preset: 'coastal', flatTerrain: 10 });
  const s = city.startPoint;
  city.land.startAround(s.x, s.z, [...city.roads.nodes.values()]);
  city.economy.money = 2_000_000;
  return city;
}

describe('land ownership', () => {
  it('starts with the land around the city and the highway', () => {
    const city = limited();
    expect(city.land.ownsPoint(city.startPoint.x, city.startPoint.z)).toBe(true);
    for (const n of city.roads.nodes.values()) expect(city.land.ownsPoint(Math.min(3071, n.x), Math.min(3071, n.z))).toBe(true);
    expect(city.land.allOwned).toBe(false);
  });

  it('blocks roads on unowned land until its parcel is bought, at a rising price', () => {
    const city = limited();
    const land = city.land;
    const i = land.buyable[0];
    expect(i).toBeGreaterThanOrEqual(0);
    const c = Land.center(i);
    const plan = previewRoad(city, 'street', snap(city, c.x - 60, c.z, 'street', false), snap(city, c.x + 60, c.z, 'street', false), null);
    expect(plan.valid).toBe(false);
    expect(plan.error).toMatch(/own this land/);
    const money = city.economy.money, cost = city.landPrice(i);
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeLessThanOrEqual(Math.round(LAND_BASE_PRICE * 1.3));
    expect(city.buyLand(i).ok).toBe(true);
    expect(city.economy.money).toBe(money - cost);
    expect(land.owned[i]).toBe(1);
    expect(land.price).toBeGreaterThan(LAND_BASE_PRICE);
    const ok = previewRoad(city, 'street', snap(city, c.x - 60, c.z, 'street', false), snap(city, c.x + 60, c.z, 'street', false), null);
    expect(ok.error).toBeUndefined();
    expect(buildRoad(city, ok).ok).toBe(true);
  });

  it('only sells parcels next to owned land, until the whole map is owned', () => {
    const city = limited();
    const land = city.land;
    city.economy.money = 1e10;
    const far = land.owned.findIndex((v, i) => !v && !land.isBuyable(i));
    expect(city.buyLand(far).ok).toBe(false);
    while (land.buyable.length) expect(city.buyLand(land.buyable[0]).ok).toBe(true);
    expect(land.soldOut).toBe(true);
    expect(city.buyLand(0).ok).toBe(false);
  });

  it('never sells open water, but lets the city bridge it and reach past it', () => {
    const city = limited();
    const land = city.land;
    land.owned.fill(0);
    land.share.fill(1);
    land.owned[0] = 1;
    land.share[1] = 0;
    expect(land.isBuyable(1)).toBe(false);
    expect(city.buyLand(1).error).toBe('The ocean is not for sale');
    expect(land.isBuyable(2)).toBe(true);
    const c = Land.center(1);
    expect(land.ownsPoint(c.x, c.z)).toBe(true);
    expect(land.holdsDeed(c.x, c.z)).toBe(false);
  });

  it('prices a shoreline parcel by the square of its dry share', () => {
    const city = limited();
    const i = city.land.buyable[0];
    city.land.share[i] = 1;
    const full = city.landPrice(i);
    city.land.share[i] = 0.5;
    expect(Math.abs(city.landPrice(i) - full / 4)).toBeLessThanOrEqual(1000);
    city.land.share[i] = 0.001;
    expect(city.landPrice(i)).toBe(1000);
  });

  it('counts only water reaching the map edge as ocean, not inland lakes', () => {
    const land = new Land();
    // An ocean along the west edge, and a lake in the middle of parcel (5, 5).
    const c = Land.center(5 * 12 + 5);
    land.survey((x, z) => x < LAND_TILE / 2 || Math.hypot(x - c.x, z - c.z) < 100);
    expect(land.share[0]).toBe(0.5);
    expect(land.share[5 * 12 + 5]).toBe(1);
    expect(land.isSea(c.x, c.z)).toBe(false);
  });

  it('measures each parcel from the terrain', () => {
    const { share } = new City({ name: 'Coast', seed: 31, preset: 'coastal' }).land;
    expect([...share].every((v) => v >= 0 && v <= 1)).toBe(true);
    expect([...share].some((v) => v > 0 && v < 1)).toBe(true);
  });

  it('survives a save', () => {
    const city = limited();
    expect(city.buyLand(city.land.buyable[0]).ok).toBe(true);
    const again = deserializeCity(serializeCity(city), { flatTerrain: 10 });
    expect([...again.land.owned]).toEqual([...city.land.owned]);
    expect(again.land.price).toBe(city.land.price);
    expect(again.land.buyable).toEqual(city.land.buyable);
    // Older saves (no land data) own the whole map.
    const old = serializeCity(new City({ name: 'Old', seed: 3, preset: 'coastal', flatTerrain: 10 }));
    delete (old as { land?: unknown }).land;
    expect(deserializeCity(old, { flatTerrain: 10 }).land.allOwned).toBe(true);
    expect(LAND_TILE).toBe(512);
  });
});
