import { describe, expect, it } from 'vitest';
import { buildingSignature, generateFor } from '../src/render/buildings/BuildingRenderer';
import { City } from '../src/sim/City';
import { fillZone } from '../src/sim/CityCommands';
import { fastForward } from '../src/sim/CitySim';
import { deserializeCity, serializeCity } from '../src/sim/save/Serializer';
import { type Movement } from '../src/sim/style/Movements';
import { Zone } from '../src/sim/types';
import { servicedGrid } from './helpers';

function town(): City {
  const city = new City({ name: 'Own', seed: 1234, preset: 'lakes', flatTerrain: 10, civSeed: 6 });
  city.economy.money = 5_000_000;
  servicedGrid(city);
  const sp = city.terrain.spawn;
  fillZone(city, sp.endX + 120, sp.endZ - 100, Zone.ResMed);
  fastForward(city, 24 * 30);
  return city;
}

describe('styles of the player’s own', () => {
  it('are saved without taking over new building, dress one building, and survive a reload', () => {
    const city = town();
    const local = city.style.movements[0];
    const mine = city.style.save({ ...local, name: 'Harbour brick', wall: 'brick', roof: 'gable' })!;
    expect(mine.custom).toBe(true);
    expect(city.style.blend().map((e) => e.movement.id)).toEqual([0]);

    const b = [...city.buildings.all.values()].find((x) => city.style.canDress(x))!;
    const classic = generateFor(b, city.style.movementOf(b));
    city.buildings.flushChanges();
    expect(city.style.dress(b.id, mine.id)).toBe(true);
    expect(city.buildings.changes.get(b.id)).toBe('geometry');
    expect(generateFor(b, city.style.movementOf(b)).pos).not.toEqual(classic.pos);

    // An edit redraws the buildings in it.
    city.buildings.flushChanges();
    const before = buildingSignature(b, mine.rev);
    const edited = city.style.save({ ...mine, wall: 'timber' }, mine.id)!;
    expect(edited.id).toBe(mine.id);
    expect(buildingSignature(b, edited.rev)).not.toBe(before);
    expect(city.buildings.changes.get(b.id)).toBe('geometry');

    const again = deserializeCity(JSON.parse(JSON.stringify(serializeCity(city))), { flatTerrain: 10 });
    expect(again.style.get(mine.id)).toEqual(edited);
    expect(again.buildings.get(b.id)!.movement).toBe(mine.id);
    expect(again.style.pinned.has(b.id)).toBe(true);
    again.style.release(b.id);
    expect(again.style.pinned.has(b.id)).toBe(false);
  });

  it('only the player’s styles can be overwritten, and values from outside are brought into range', () => {
    const city = town();
    const local = city.style.movements[0];
    expect(city.style.save({ ...local }, 0)).toBeNull();
    expect(city.style.movements[0].local).toBe(true);
    const bad = city.style.save({ ...local, name: '  ', wall: 'cheese', floorH: 99, windows: [40, NaN], features: ['nope', 'pilotis', 'pilotis'], wallColors: [] } as unknown as Movement)!;
    expect(bad.name).toBe('My style');
    expect(bad.wall).toBe('render');
    expect(bad.floorH).toBe(3.8);
    expect(bad.windows).toEqual([7, 0]);
    expect(bad.features).toEqual(['pilotis']);
    expect(bad.wallColors.length).toBe(1);
  });
});

import { IDEAS, lockedBecause } from '../src/sim/design/Ideas';

describe('idea cards gate the style editor', () => {
  it('locks what is not learned, frees what is', () => {
    const start = new Set(IDEAS.filter((i) => i.start).map((i) => i.id));
    expect(lockedBecause(start, 'wall', 'brick')).toBeNull();
    expect(lockedBecause(start, 'wall', 'glass')).toMatch(/office/i);
    expect(lockedBecause(start, 'feature', 'arcade')).not.toBeNull();
    expect(lockedBecause(new Set([...start, 'glass']), 'wall', 'glass')).toBeNull();
    expect(lockedBecause(start, 'massing', 'block')).toBeNull();
  });
});
