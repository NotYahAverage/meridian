import { describe, expect, it } from 'vitest';
import { bulldozeBuilding, placeService } from '../src/sim/CityCommands';
import { tickCity } from '../src/sim/CitySim';
import { TICKS_PER_DAY } from '../src/sim/constants';
import { agenda, constructionRequests, grantRequest, orderWorks } from '../src/sim/mayor/Agenda';
import { newBuilding } from '../src/sim/buildings/Buildings';
import { termsFor } from '../src/sim/mayor/Companies';
import { lotBox, mayorDecide, stageOf } from '../src/sim/mayor/Mayor';
import { deserializeCity, serializeCity } from '../src/sim/save/Serializer';
import { BuildingState, Problem, Zone } from '../src/sim/types';
import { makeCity, road, servicedGrid } from './helpers';

/** A serviced city with a stretch of empty commercial frontage, ready for a developer. */
function town() {
  const city = makeCity({ unlimited: false });
  city.economy.money = 1_000_000;
  servicedGrid(city);
  for (const b of city.buildings.all.values()) {
    b.state = BuildingState.Active;
    b.progress = 1;
  }
  city.recomputeUtilities();
  const x0 = city.terrain.spawn.endX, z0 = city.terrain.spawn.endZ;
  road(city, x0 + 100, z0 - 200, x0 + 500, z0 - 200, 'street');
  for (let x = x0 + 120; x <= x0 + 480; x += 12) city.zones.paintCircle(x, z0 - 230, 34, Zone.Commercial);
  city.stats.population = 500;
  city.demand.value.commercial = 60;
  return city;
}

function proposal(city = town()) {
  expect(city.mayor.propose('commercial')).toBe(true);
  return { city, p: city.mayor.open! };
}

/** Runs construction without the demand model or growth getting a say in the test. */
function build(city: ReturnType<typeof town>, days: number, until: () => boolean = () => false) {
  for (let h = 0; h < days * TICKS_PER_DAY && !until(); h++) tickCity(city);
}

describe('mayor: developer proposals', () => {
  it('brings three schemes that really differ, on a lot that fits them all', () => {
    const { city, p } = proposal();
    const [a, b, c] = p.designs;
    for (const key of ['floors', 'w', 'd', 'jobs', 'cost', 'months', 'style'] as const) {
      expect(new Set(p.designs.map((x) => x[key])).size, key).toBeGreaterThanOrEqual(key === 'months' ? 2 : 3);
    }
    expect(new Set(p.designs.map((x) => x.look.wall)).size).toBeGreaterThanOrEqual(2);
    expect(a.cost).toBeLessThan(b.cost);
    expect(b.cost).toBeLessThan(c.cost);
    expect(city.mayor.effects(p, 2).power).toBeGreaterThan(city.mayor.effects(p, 0).power);
    for (const d of p.designs) expect(d.months).toBeGreaterThanOrEqual(3);
  });

  it('comes on its own when demand and land allow, one at a time, and not when held off', () => {
    const city = town();
    city.mayor.setPriority('none');
    city.clock.tick = 20 * TICKS_PER_DAY;
    city.mayor.tick();
    expect(city.mayor.open).toBeUndefined();
    city.mayor.setPriority('any');
    city.mayor.tick();
    city.mayor.tick();
    expect(city.mayor.proposals).toHaveLength(1);
    city.mayor.decide(city.mayor.open!.id, 'reject');
    city.mayor.tick();
    expect(city.mayor.open).toBeUndefined();
  });

  it('keeps the held lot free of ordinary growth', () => {
    const { city, p } = proposal();
    const box = lotBox(p.site, p.site.w, p.site.d);
    expect(city.spawner.held(box)).toBe(true);
    for (let i = 0; i < 400; i++) {
      const b = city.spawner.trySpawn(Zone.Commercial, city.rng);
      if (b) city.addBuilding(b);
    }
    expect(city.mayor.decide(p.id, 'approve', 2).ok).toBe(true);
  });

  it('builds the approved scheme in stages, through a save, and keeps its design', () => {
    const { city, p } = proposal();
    const money = city.economy.money, cost = city.mayor.contribution(p, 1);
    const d = p.designs[1];
    expect(mayorDecide(city, p.id, 'approve', 1).ok).toBe(true);
    expect(city.economy.money).toBe(money - cost);
    const b = city.buildings.get(p.buildingId!)!;
    expect([b.floors, b.style, b.jobs, b.seed]).toEqual([d.floors, d.style, d.jobs, d.seed]);
    expect(city.style.get(b.movement)?.name).toBe(d.look.name);

    build(city, d.months * 30, () => stageOf(b.progress) >= 2);
    expect(stageOf(b.progress)).toBe(2);

    const loaded = deserializeCity(JSON.parse(JSON.stringify(serializeCity(city))), { flatTerrain: 10 });
    const q = loaded.mayor.projects[0];
    expect(q.buildingId).toBe(p.buildingId);
    expect(loaded.mayor.relation('northbank').standing).toBe(city.mayor.relation('northbank').standing);
    const standing = loaded.mayor.relation('northbank').standing;
    build(loaded, d.months * 30 + 5, () => q.state === 'done');
    expect(q.state).toBe('done');
    expect(loaded.mayor.relation('northbank').standing).toBeGreaterThan(standing);
    const done = loaded.buildings.get(q.buildingId!)!;
    expect(done.state).toBe(BuildingState.Active);
    expect([done.floors, done.style, done.movement]).toEqual([d.floors, d.style, b.movement]);
  });

  it('makes changes and bargaining cost something', () => {
    const { city, p } = proposal();
    const before = p.designs.map((d) => ({ floors: d.floors, jobs: d.jobs, months: d.months }));
    expect(city.mayor.decide(p.id, 'lower').ok).toBe(true);
    expect(p.designs[2].floors).toBeLessThan(before[2].floors);
    expect(p.designs[2].jobs).toBeLessThan(before[2].jobs);
    expect(city.mayor.relation('northbank').standing).toBeLessThan(0);
    expect(city.mayor.decide(p.id, 'style').ok).toBe(false);
    const standing = city.mayor.relation('northbank').standing, rate = p.rate;
    city.mayor.decide(p.id, 'negotiate');
    expect(city.mayor.relation('northbank').standing).toBeLessThan(standing);
    if (p.state === 'open') expect(p.rate).toBeLessThan(rate);
  });

  it('keeps a lost month when redrawn after a counter-offer', () => {
    const { city, p } = proposal();
    const months = p.designs[2].months;
    p.negotiated = 'countered';
    city.mayor.decide(p.id, 'style');
    expect(p.designs[2].months).toBe(months + 2);
  });

  it('remembers: rejection sours terms and ends visits, fair dealing improves them', () => {
    const city = town();
    for (let i = 0; i < 3; i++) {
      expect(city.mayor.propose('commercial')).toBe(true);
      city.mayor.decide(city.mayor.open!.id, 'reject');
    }
    expect(termsFor(city.mayor.relation('northbank').standing).tier).toBe('cold');
    city.clock.tick = 1000 * TICKS_PER_DAY;
    city.mayor.tick();
    expect(city.mayor.open).toBeUndefined();

    city.mayor.relation('northbank').standing = -20;
    city.mayor.propose('commercial');
    const wary = city.mayor.open!.designs[2];
    const wariness = [wary.floors, city.mayor.open!.rate];
    city.mayor.decide(city.mayor.open!.id, 'reject');
    city.mayor.relation('northbank').standing = 60;
    city.mayor.propose('commercial');
    const partner = city.mayor.open!;
    expect(partner.designs[2].floors).toBeGreaterThan(wariness[0]);
    expect(partner.rate).toBeLessThan(wariness[1]);
  });

  it('notices when the lot is built over or the project is torn down', () => {
    const { city, p } = proposal();
    const box = lotBox(p.site, p.site.w, p.site.d);
    city.peakPopulation = 10_000;
    expect(placeService(city, 'pocket_park', box.cx, box.cz).ok).toBe(true);
    city.mayor.tick();
    expect(p.state).toBe('withdrawn');

    const next = proposal();
    next.city.mayor.decide(next.p.id, 'approve', 0);
    const standing = next.city.mayor.relation('northbank').standing;
    bulldozeBuilding(next.city, next.p.buildingId!);
    expect(next.p.state).toBe('withdrawn');
    expect(next.city.mayor.relation('northbank').standing).toBe(standing - 30);
  });
});

describe("mayor: the office's agenda", () => {
  it('brings a developer meeting and a City Works shortage, and ordering the fix builds it', () => {
    const city = town();
    expect(city.mayor.propose('commercial')).toBe(true);
    city.utilities.totals.water = { ...city.utilities.totals.water, production: 0, consumption: 50, shortfall: 50 };
    const matters = agenda(city);
    expect(matters.map((m) => m.kind)).toEqual(expect.arrayContaining(['meeting', 'works']));
    const before = city.buildings.all.size;
    expect(orderWorks(city, 'water').ok).toBe(true);
    expect(city.buildings.all.size).toBe(before + 1);
    expect(agenda(city).some((m) => m.utility === 'water')).toBe(false);
  });

  it('lets a housing developer propose homes, with its own temper and memory', () => {
    const city = town();
    const x0 = city.terrain.spawn.endX, z0 = city.terrain.spawn.endZ;
    road(city, x0 + 100, z0 + 260, x0 + 500, z0 + 260, 'street');
    road(city, x0 + 300, z0 + 200, x0 + 300, z0 + 260, 'street');
    for (let x = x0 + 120; x <= x0 + 480; x += 12) city.zones.paintCircle(x, z0 + 295, 34, Zone.ResMed);
    city.recomputeUtilities();
    expect(city.mayor.propose('residential')).toBe(true);
    const p = city.mayor.open!;
    expect(p.company).toBe('hearth');
    expect(p.designs.every((d) => d.households > 0 && d.jobs === 0)).toBe(true);
    expect(city.mayor.effects(p, 2).tax).toBeGreaterThan(0);
    mayorDecide(city, p.id, 'reject', 0);
    expect(city.mayor.relation('hearth').standing).toBe(-7);
    expect(city.mayor.relation('northbank').standing).toBe(0);
  });
});

describe('mayor: construction requests and style', () => {
  it('asks for the most missing service where it is missing, and building it answers the request', () => {
    const { city } = { city: town() };
    city.stats.population = 500;
    for (const b of city.buildings.all.values()) if (b.kind === 'zoned') b.state = BuildingState.Active;
    const x0 = city.terrain.spawn.endX, z0 = city.terrain.spawn.endZ;
    city.buildings.add(newBuilding({ kind: 'zoned', typeId: 'house_small', style: 'house', zone: Zone.ResLow, cx: x0 + 300, cz: z0 - 240, angle: 0, hw: 8, hd: 12, state: BuildingState.Active, progress: 1 }));
    const [first] = constructionRequests(city);
    expect(first.share).toBeGreaterThan(0.3);
    expect(grantRequest(city, first.service, first).ok).toBe(true);
    expect(constructionRequests(city).some((r) => r.service === first.service)).toBe(false);
  });

  it('redraws the schemes in the style the mayor picks', () => {
    const { city, p } = proposal();
    const mine = city.style.save({ ...structuredClone(city.style.movements[0]), name: 'Harbour Red', wallColors: [0xaa3322] })!;
    expect(city.mayor.decide(p.id, 'style', mine.id + 1).ok).toBe(true);
    expect(p.designs.every((d) => d.look.name === 'Harbour Red')).toBe(true);
  });
});

describe('mayor: the desk says what is wrong', () => {
  it('asks a new town for a street first, and for no zoning before there is one', () => {
    const city = makeCity({ unlimited: false });
    city.demand.value.residential = 90;
    const kinds = agenda(city).map((m) => m.kind);
    expect(kinds).toContain('road');
    expect(kinds).not.toContain('zoning');
  });

  it('warns that zoned land has no sewage, and passes on rubbish, joblessness and unhappiness', () => {
    const city = town();
    for (const [id, b] of [...city.buildings.all]) if (b.typeId === 'treatment_plant') city.removeBuilding(id);
    city.stats.population = 0;
    city.recomputeUtilities();
    expect(agenda(city).some((m) => m.utility === 'sewage')).toBe(true);
    city.stats.population = 40;
    city.stats.happiness = 30;
    city.stats.unemployment = 0.25;
    const titles = agenda(city).map((m) => m.title);
    expect(titles).toContain('“There is no work here.”');
    expect(titles).toContain('“We are not happy here.”');
    const b = [...city.buildings.all.values()][0];
    b.problems |= Problem.Garbage;
    expect(agenda(city).some((m) => m.service === 'landfill')).toBe(true);
  });

  it('greets a new mayor once, and never a city saved before the greeting', () => {
    const city = makeCity();
    expect(city.mayor.sworn).toBe(false);
    city.mayor.sworn = true;
    const saved = serializeCity(city);
    expect(deserializeCity(saved).mayor.sworn).toBe(true);
    city.mayor.load(undefined);
    expect(city.mayor.sworn).toBe(true);
  });
});

