import { describe, expect, it } from 'vitest';
import { City } from '../src/sim/City';
import { buildRoad, previewRoad, snap } from '../src/sim/CityCommands';
import { nodeRaised, raisedLift, OVERPASS_MIN_CROSS } from '../src/sim/roads/Overpass';
import { smoothControl, squareUp } from '../src/sim/roads/RoadPlanner';
import type { RoadTypeId } from '../src/sim/roads/RoadTypes';
import { Purpose, VM } from '../src/sim/traffic/Vehicles';

/** A flat empty city with one highway running east, from x=600 to x=1800 at z=1300. */
function city(): City {
  const c = new City({ name: 'Onramp', seed: 12, preset: 'highlands', flatTerrain: 10, unlimitedMoney: true, empty: true });
  c.peakPopulation = 10_000;
  build(c, 600, 1300, 1800, 1300, 'highway');
  return c;
}
const plan = (c: City, ax: number, az: number, bx: number, bz: number, type: RoadTypeId = 'street') =>
  previewRoad(c, type, snap(c, ax, az, type), snap(c, bx, bz, type), null);
function build(c: City, ax: number, az: number, bx: number, bz: number, type: RoadTypeId = 'street') {
  const p = plan(c, ax, az, bx, bz, type);
  expect(p.error).toBeUndefined();
  return { p, res: buildRoad(c, p) };
}
const segs = (c: City, type: RoadTypeId) => [...c.roads.segments.values()].filter((s) => s.type === type);
const merges = (c: City) => [...c.layout.nodes.values()].filter((l) => l.kind === 'merge');

describe('highways', () => {
  it('take no intersections and no sharp joins', () => {
    const c = city();
    expect(plan(c, 1200, 1500, 1200, 1300).error).toMatch(/no intersections/);
    expect(plan(c, 1200, 1300, 1200, 1500).error).toMatch(/no intersections/);
    expect(plan(c, 1200, 1500, 1200, 1300, 'highway').error).toMatch(/only join/);
    expect(plan(c, 1800, 1300, 1800, 1600, 'highway').error).toMatch(/bend gently/);
    expect(plan(c, 1800, 1300, 2100, 1330, 'highway').error).toBeUndefined();
    // The dead end still takes a street.
    expect(plan(c, 1800, 1300, 1950, 1300).error).toBeUndefined();
  });

  it('are lifted over a street that crosses them, with no junction', () => {
    const c = city();
    const { p, res } = build(c, 1200, 1100, 1200, 1500);
    expect(res.ok).toBe(true);
    expect(p.events.length).toBe(0);
    expect(p.lifts.length).toBe(1);
    expect(segs(c, 'street').length).toBe(1);
    const up = segs(c, 'highway').filter((s) => s.raised);
    expect(up.length).toBeGreaterThan(0);
    const hit = c.roads.nearestSegment(1200, 1300, 3, (s) => s.type === 'highway')!;
    expect(raisedLift(c.roads, hit.seg, hit.proj.s)).toBeGreaterThanOrEqual(OVERPASS_MIN_CROSS);
    // A second street beside the first extends the overpass rather than failing.
    expect(build(c, 1260, 1100, 1260, 1500).res.ok).toBe(true);
    const next = c.roads.nearestSegment(1260, 1300, 3, (s) => s.type === 'highway')!;
    expect(raisedLift(c.roads, next.seg, next.proj.s)).toBeGreaterThanOrEqual(OVERPASS_MIN_CROSS);
    expect([...c.roads.nodes.keys()].some((id) => nodeRaised(c.roads, id))).toBe(true);
  });

  it('rise by themselves where a new one crosses a street', () => {
    const c = city();
    build(c, 1000, 1600, 1600, 1600);
    const { p } = build(c, 1300, 1450, 1300, 1900, 'highway');
    expect(p.events.every((e) => e.kind === 'cut')).toBe(true);
    expect(segs(c, 'highway').some((s) => s.raised)).toBe(true);
    expect(segs(c, 'street').length).toBe(1);
  });
});

describe('highway ramps', () => {
  it('leave and join at a tangent, the drawing order giving the direction', () => {
    const c = city();
    build(c, 900, 1400, 1100, 1400);
    build(c, 1400, 1400, 1600, 1400);
    // South of an eastbound highway is its right-hand side.
    const off = build(c, 800, 1300, 1000, 1400, 'ramp').p;
    const on = build(c, 1500, 1400, 1700, 1300, 'ramp').p;
    expect(off.ctrl.z).toBeCloseTo(1300, 0);
    expect(on.ctrl.z).toBeCloseTo(1300, 0);
    expect(merges(c).length).toBe(2);
    expect(segs(c, 'ramp').every((s) => s.oneway === 1)).toBe(true);
    // The highway isn't trimmed or signalled where ramps meet it.
    expect(merges(c).every((l) => l.control === 'none' && l.arms.filter((a) => a.trim === 0).length === 2)).toBe(true);
  });

  it('move the junction along the highway to keep the angle gentle', () => {
    const c = city();
    const p = plan(c, 1300, 1300, 1300, 1420, 'ramp');
    expect(p.error).toBeUndefined();
    expect(p.start.x).toBeLessThan(1300 - 100);
  });

  it('route on and off without turning back, and traffic flows', () => {
    const c = city();
    build(c, 900, 1400, 1100, 1400);
    build(c, 800, 1300, 1000, 1400, 'ramp');
    const street = segs(c, 'street')[0];
    const stretch = (x: number) => c.roads.nearestSegment(x, 1300, 3, (s) => s.type === 'highway')!;
    const from = stretch(650), past = stretch(1700);
    const to = { segId: street.id, s: street.length / 2 };
    const route = c.paths.find({ segId: from.seg.id, s: from.proj.s }, to)!;
    expect(route.legs.map((l) => c.roads.getSegment(l.segId).type)).toContain('ramp');
    // Beyond the exit, the westbound side has no way onto an eastbound off-ramp.
    expect(c.paths.find({ segId: past.seg.id, s: past.proj.s }, to)).toBeNull();
    // The ramp is one-way: no way from the street back onto the highway.
    expect(c.paths.find(to, { segId: from.seg.id, s: from.proj.s })).toBeNull();

    const spawn = () => c.vehicles.spawn({ route, model: VM.sedan, color: 0xffffff, purpose: Purpose.Visitor });
    let arrived = c.vehicles.arrived;
    for (let t = 0; t < 1200; t++) {
      if (t % 40 === 0 && t < 400) spawn();
      c.vehicles.update(0.1);
    }
    arrived = c.vehicles.arrived - arrived;
    expect(arrived).toBeGreaterThan(5);
    expect(c.vehicles.despawnedStuck).toBe(0);
  });
});

describe('drawing', () => {
  it('carries a road on smoothly from a dead end', () => {
    const c = city();
    build(c, 1000, 1600, 1200, 1600);
    const start = snap(c, 1200, 1600, 'street');
    const ctrl = smoothControl(c.roads, start, { x: 1350, z: 1700 })!;
    expect(ctrl.z).toBeCloseTo(1600, 1);
    expect(ctrl.x).toBeGreaterThan(1200);
    // Backwards is a corner, not a continuation.
    expect(smoothControl(c.roads, start, { x: 1100, z: 1650 })).toBeNull();
  });

  it('eases a nearly straight or square road onto it', () => {
    const o = { x: 0, z: 0 };
    expect(squareUp(o, { x: 100, z: 4 }, 0).z).toBeCloseTo(0, 6);
    expect(squareUp(o, { x: -3, z: 100 }, 0).x).toBeCloseTo(0, 6);
    expect(squareUp(o, { x: 100, z: 30 }, 0).z).toBe(30);
  });

  it('uses a junction that is close by instead of making another beside it', () => {
    const c = city();
    build(c, 1000, 1600, 1400, 1600);
    build(c, 1200, 1600, 1200, 1800);
    const before = c.roads.nodes.size;
    build(c, 1209, 1450, 1209, 1592);
    expect(c.roads.nodes.size).toBe(before + 1);
  });
});
