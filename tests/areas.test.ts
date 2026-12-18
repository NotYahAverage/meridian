import { describe, expect, it } from 'vitest';
import { buildingsCutOffBy, bulldozeRoad, fitOutline, placeArea, placeOutline, previewArea, previewOutline } from '../src/sim/CityCommands';
import { polyArea } from '../src/core/geom2d';
import { deserializeCity, serializeCity } from '../src/sim/save/Serializer';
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

  it('fits a park to a road-bounded block, keeps its shape through a save, and leaves open ground alone', () => {
    const city = setup();
    road(city, 1100, 1000, 1100, 1200);
    road(city, 1100, 1200, 1400, 1150);
    road(city, 1400, 1150, 1400, 1000);
    expect(fitOutline(city, 1250, 900)).toBeNull();
    const pts = fitOutline(city, 1250, 1080)!;
    // A trapezoid about 300 m wide and 150 to 200 m deep, less the roads round it.
    expect(polyArea(pts)).toBeGreaterThan(40_000);
    expect(polyArea(pts)).toBeLessThan(54_000);
    // Four sides, give or take a point where the roads bend: no stair steps.
    expect(pts.length / 2).toBeLessThan(12);
    expect(previewOutline(city, 'central_park', pts).error).toBeUndefined();
    const [b] = placeOutline(city, 'central_park', pts).buildings!;
    expect(b.outline!.length).toBe(pts.length);
    const loaded = deserializeCity(serializeCity(city)).buildings.get(b.id)!;
    expect(loaded.outline!.length).toBe(pts.length);
    // A boundary over a road is refused.
    expect(previewOutline(city, 'central_park', [1450, 950, 1550, 950, 1550, 1050, 1450, 1050]).error).toBe('Overlaps a road');
  });
});
