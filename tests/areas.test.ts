import { describe, expect, it } from 'vitest';
import { buildingsCutOffBy, bulldozeRoad, placeArea, previewArea } from '../src/sim/CityCommands';
import { SERVICE_BY_ID, serviceOf } from '../src/sim/services/ServiceTypes';
import { makeCity, road } from './helpers';

describe('areas', () => {
  const setup = () => {
    const city = makeCity({ empty: true, unlimited: true });
    road(city, 1000, 1000, 1600, 1000);
    city.peakPopulation = 20_000;
    return city;
  };

  it('a drag fills a wind farm off the road; a click gives one turbine', () => {
    const city = setup();
    expect(previewArea(city, 'wind_turbine', 1100, 1100, 1100, 1100).lots.length).toBe(1);
    const res = placeArea(city, 'wind_turbine', 1100, 1060, 1300, 1200);
    expect(res.ok).toBe(true);
    expect(res.buildings!.length).toBeGreaterThan(8);
    expect(res.buildings!.every((b) => b.segId && b.side === 0)).toBe(true);
    expect(res.cost).toBe(res.buildings!.length * SERVICE_BY_ID.get('wind_turbine')!.cost);
  });

  it('a park is one building of the dragged size, costing and reaching more', () => {
    const city = setup();
    const res = placeArea(city, 'central_park', 1050, 1040, 1450, 1200);
    expect(res.ok).toBe(true);
    const [b] = res.buildings!;
    expect(res.buildings!.length).toBe(1);
    expect(b.hw * b.hd * 4).toBeGreaterThan(50_000);
    const st = SERVICE_BY_ID.get('central_park')!;
    expect(serviceOf(b)!.upkeep).toBeGreaterThan(st.upkeep * 5);
    expect(serviceOf(b)!.radius).toBeGreaterThan(st.radius);
    expect(previewArea(city, 'central_park', 1050, 960, 1450, 1040).error).toBeTruthy();
  });

  it('removing the only road cuts an area off', () => {
    const city = setup();
    const [b] = placeArea(city, 'central_park', 1100, 1050, 1300, 1150).buildings!;
    expect(buildingsCutOffBy(city, b.segId)).toContain(b);
    bulldozeRoad(city, b.segId);
    expect(city.buildings.get(b.id)!.segId).toBe(0);
  });
});
