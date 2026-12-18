import { type OBB, type PolyPoint, distanceToPolyEdge, obbBounds, obbIntersects, pointAt, pointInOBB, pointInPoly, polyArea, polysCross, projectOnPolyline } from '../core/geom2d';
import { shared } from './shared';
import { dredgeBerth } from './world/Terraform';
import { formatInt } from '../core/math';
import { liftHighway } from './roads/Highways';
import type { City } from './City';
import { type Building, lotOBB, newBuilding } from './buildings/Buildings';
import { type LotFrame, lotFrame } from './buildings/Spawner';
import { TRANSIT_UNLOCK, roadUnlocked, ZONE_UNLOCK } from './progress/Progress';
import type { RoadNode, RoadSegment } from './roads/RoadNetwork';
import { type RoadPlan, type Snap, planParams, planRoad, snapPoint, subCurveControl } from './roads/RoadPlanner';
import { isCityRoad, isFreeway, ROAD_TYPES, type RoadTypeId, canBeOneWay } from './roads/RoadTypes';
import { AREA_ROAD_REACH, SERVICE_BY_ID, type ServiceType, serviceOf, sizedType } from './services/ServiceTypes';
import { BUS, type BusStop, type TransitLine } from './transit/Transit';
import { METRO_UNLOCK, type MetroLine } from './transit/Metro';
import { BuildingState, Zone } from './types';
import { MAX_ACTIVE_TRIALS, type ProtoSpec, protoSpec } from './design/Trials';
import { WATER_LEVEL } from './constants';
import { TreeKind } from './world/Nature';

export { TRANSIT_UNLOCK } from './progress/Progress';

export interface CommandResult {
  ok: boolean;
  error?: string;
  cost?: number;
}

function err(error: string): CommandResult {
  return { ok: false, error };
}

// ── Roads ───────────────────────────────────────────────────────────────────

export function previewRoad(city: City, type: RoadTypeId, start: Snap, end: Snap, ctrl: { x: number; z: number } | null, raised = false): RoadPlan {
  const plan = planRoad(city.roads, city.terrain, type, start, end, ctrl, raised);
  if (plan.valid && !roadUnlocked(type, city.peakPopulation)) {
    plan.valid = false;
    plan.error = `Unlocks at ${formatInt(ROAD_TYPES[type].unlockPopulation)} population`;
  }
  if (plan.valid && !city.economy.canAfford(plan.cost)) {
    plan.valid = false;
    plan.error = 'Not enough money';
  }
  return plan;
}

export function snap(city: City, x: number, z: number, type: RoadTypeId, enabled = true): Snap {
  return snapPoint(city.roads, x, z, type, enabled);
}

/** Resolves a snapped endpoint to a node, splitting segments as needed. */
function resolveSnap(city: City, s: Snap): RoadNode {
  const net = city.roads;
  if (s.kind === 'node' && s.nodeId !== undefined && net.nodes.has(s.nodeId)) return net.getNode(s.nodeId);
  if (s.kind === 'segment' || s.kind === 'node') {
    const hit = net.nearestSegment(s.x, s.z, 3);
    if (hit) {
      if (hit.proj.s < 1) return net.getNode(hit.seg.a);
      if (hit.proj.s > hit.seg.length - 1) return net.getNode(hit.seg.b);
      return net.splitSegment(hit.seg.id, hit.proj.s).node;
    }
  }
  const existing = net.nearestNode(s.x, s.z, 0.5);
  if (existing) return existing;
  return net.addNode(s.x, s.z);
}

function inheritName(city: City, node: RoadNode, dir: { x: number; z: number }, type: RoadTypeId): string | null {
  const tmp = { x: 0, z: 0 };
  for (const sid of node.segs) {
    const seg = city.roads.getSegment(sid);
    if (seg.type !== type) continue;
    city.roads.endDirection(seg, node.id, tmp);
    // Continuation: existing road leaves the node opposite to the new one.
    if (tmp.x * dir.x + tmp.z * dir.z < -0.8) return seg.name;
  }
  return null;
}

function buildRoadNow(city: City, plan: RoadPlan): CommandResult & { segIds?: number[] } {
  if (!plan.valid) return err(plan.error ?? 'Invalid road');
  if (!roadUnlocked(plan.type, city.peakPopulation)) return err('Road type is locked');
  if (!city.economy.spend(plan.cost)) return err('Not enough money');
  const net = city.roads;
  const ts = planParams(plan);
  const startNode = resolveSnap(city, plan.start);
  const mids: RoadNode[] = [];
  for (const e of plan.events) {
    if (e.kind === 'node' && e.nodeId !== undefined && net.nodes.has(e.nodeId)) mids.push(net.getNode(e.nodeId));
    else if (e.kind === 'cut') mids.push(net.addNode(e.x, e.z));
    else mids.push(resolveSnap(city, { kind: 'segment', x: e.x, z: e.z }));
  }
  const endNode = resolveSnap(city, plan.end);
  const nodes = [startNode, ...mids, endNode];

  const sx = plan.start.x, sz = plan.start.z, cx = plan.ctrl.x, cz = plan.ctrl.z, ex = plan.end.x, ez = plan.end.z;
  const p: PolyPoint = { x: 0, z: 0, tx: 0, tz: 0, i: 0 };
  pointAt(plan.poly, 0, p);
  let name = inheritName(city, startNode, { x: p.tx, z: p.tz }, plan.type);
  if (!name) {
    pointAt(plan.poly, plan.poly.length, p);
    name = inheritName(city, endNode, { x: -p.tx, z: -p.tz }, plan.type);
  }
  if (!name) name = city.namer.next(plan.type);

  const segIds: number[] = [];
  const stops = [0, ...plan.events.map((e) => e.s), plan.length];
  for (let k = 0; k < nodes.length - 1; k++) {
    if (nodes[k].id === nodes[k + 1].id) continue;
    const middle = (stops[k] + stops[k + 1]) / 2;
    const raised = !!plan.raised || plan.over.some(([lo, hi]) => middle > lo && middle < hi);
    const ctrl = plan.curved ? subCurveControl(sx, sz, cx, cz, ex, ez, ts[k], ts[k + 1]) : undefined;
    const oneway = plan.type === 'ramp' || (plan.oneway && canBeOneWay(plan.type)) ? 1 : 0;
    const seg = net.addSegment(nodes[k].id, nodes[k + 1].id, plan.type, { ctrl, name, builtTick: city.clock.tick, elevated: plan.elevated, oneway, raised });
    segIds.push(seg.id);
  }
  for (const l of plan.lifts) liftHighway(net, l.x, l.z, l.reach);
  city.processRoadChanges();
  city.events.emit('built', { x: (sx + ex) / 2, z: (sz + ez) / 2, kind: 'road' });
  return { ok: true, cost: plan.cost, segIds };
}

/** Refund given when bulldozing a road (generous if built very recently). */
export function roadRefund(city: City, seg: RoadSegment): number {
  const cost = seg.length * ROAD_TYPES[seg.type].costPerMeter;
  const recent = city.clock.tick - seg.builtTick < 48;
  return Math.round(cost * (recent ? 0.9 : 0.2));
}

/** Buildings that would lose road access if the segment were removed. */
export function buildingsCutOffBy(city: City, segId: number): Building[] {
  const out: Building[] = [];
  for (const b of city.buildings.onSegment(segId)) {
    const ca = Math.cos(b.angle), sa = Math.sin(b.angle);
    const fx = b.cx + sa * b.hd;
    const fz = b.cz - ca * b.hd;
    const zonedOnly = b.kind === 'zoned';
    const off = b.side === 0;
    const hit = city.roads.nearestSegment(off ? b.cx : fx, off ? b.cz : fz, off ? AREA_ROAD_REACH + Math.max(b.hw, b.hd) : 30, (s) => s.id !== segId && (!zonedOnly || ROAD_TYPES[s.type].zoning));
    if (!hit || (!off && hit.proj.dist > ROAD_TYPES[hit.seg.type].halfWidth + 6)) out.push(b);
  }
  return out;
}

function bulldozeRoadNow(city: City, segId: number): CommandResult {
  const seg = city.roads.segments.get(segId);
  if (!seg) return err('Road not found');
  const refund = roadRefund(city, seg);
  const mid = { x: seg.poly.pts[Math.floor(seg.poly.count / 2) * 2], z: seg.poly.pts[Math.floor(seg.poly.count / 2) * 2 + 1] };
  city.roads.removeSegment(segId);
  city.processRoadChanges();
  city.economy.refund(refund);
  city.events.emit('demolished', { x: mid.x, z: mid.z, kind: 'road' });
  return { ok: true, cost: -refund };
}

/** "Maple Street" upgraded to an avenue becomes "Maple Avenue". */
export function renameForType(name: string, type: RoadTypeId, fresh: () => string): string {
  const parts = name.split(' ');
  if (isFreeway(type) || parts.length < 2 || name.startsWith('Route') || name.startsWith('Interstate') || name.includes('Expressway')) return fresh();
  const root = parts.slice(0, -1).join(' ');
  const suffix = type === 'avenue' ? 'Avenue' : type === 'boulevard' ? 'Boulevard' : type === 'lane' ? 'Lane' : type === 'parkway' ? 'Parkway' : 'Street';
  return `${root} ${suffix}`;
}

export function upgradeCost(seg: RoadSegment, type: RoadTypeId): number {
  const diff = ROAD_TYPES[type].costPerMeter - ROAD_TYPES[seg.type].costPerMeter;
  return Math.max(0, Math.round(seg.length * diff * 1.1));
}

function upgradeRoadNow(city: City, segId: number, type: RoadTypeId): CommandResult {
  const raisedSeg = city.roads.segments.get(segId);
  if (raisedSeg?.raised && !isFreeway(type)) return err('Raised highways stay highways');
  const seg = city.roads.segments.get(segId);
  if (!seg) return err('Road not found');
  if (seg.type === type) return err('Already this road type');
  if (!roadUnlocked(type, city.peakPopulation)) return err(`Unlocks at ${formatInt(ROAD_TYPES[type].unlockPopulation)} population`);
  if (type === 'ramp' || seg.type === 'ramp') return err('Ramps are built and removed, not converted');
  // A highway has no intersections along it.
  if (isFreeway(type) && !isFreeway(seg.type) && [seg.a, seg.b].some((id) => city.roads.getNode(id).segs.filter((s) => city.roads.getSegment(s).type !== 'ramp').length > 2)) {
    return err('Highways have no intersections: remove the side roads first');
  }
  const cost = upgradeCost(seg, type);
  if (!city.economy.spend(cost)) return err('Not enough money');
  city.roads.retypeSegment(segId, type);
  seg.name = renameForType(seg.name, type, () => city.namer.next(type));
  city.processRoadChanges();
  city.events.emit('built', { x: (seg.minX + seg.maxX) / 2, z: (seg.minZ + seg.maxZ) / 2, kind: 'road' });
  return { ok: true, cost };
}

/** Bike lanes: building cost and monthly upkeep per metre of road (both sides), painted and protected. */
export const BIKE_LANE = {
  name: ['No bike lanes', 'Painted bike lanes', 'Protected bike lanes'],
  costPerMeter: [0, 14, 48],
  upkeepPerMeter: [0, 0.04, 0.1],
} as const;

/** Whether a road can have bike lanes (it needs kerbs and sidewalks; not on highways or roundabouts). */
export function canHaveBikeLane(seg: RoadSegment): boolean {
  const rt = ROAD_TYPES[seg.type];
  return rt.sidewalk > 0 && !rt.freeway && !seg.ring;
}

export function bikeLaneCost(seg: RoadSegment, kind: 0 | 1 | 2): number {
  return Math.round(seg.length * BIKE_LANE.costPerMeter[kind]);
}

/** Adds (or changes, or removes) bike lanes on a road. */
function setBikeLaneNow(city: City, segId: number, kind: 0 | 1 | 2): CommandResult {
  const seg = city.roads.segments.get(segId);
  if (!seg) return err('Road not found');
  if (!canHaveBikeLane(seg)) return err(seg.ring ? 'Not on a roundabout' : `${ROAD_TYPES[seg.type].name}s have no room for bike lanes`);
  if (seg.bikeLane === kind) return err(kind ? `Already has ${BIKE_LANE.name[kind].toLowerCase()}` : 'No bike lanes to remove');
  const cost = bikeLaneCost(seg, kind);
  if (!city.economy.spend(cost)) return err('Not enough money');
  city.roads.setBikeLane(segId, kind);
  city.processRoadChanges();
  if (kind) city.events.emit('built', { x: (seg.minX + seg.maxX) / 2, z: (seg.minZ + seg.maxZ) / 2, kind: 'road' });
  return { ok: true, cost };
}

/** Cycles a road between two-way, one-way (a→b) and one-way (b→a). */
function cycleRoadDirectionNow(city: City, segId: number): CommandResult & { oneway?: 0 | 1 | -1 } {
  const seg = city.roads.segments.get(segId);
  if (!seg) return err('Road not found');
  if (!canBeOneWay(seg.type)) return err(seg.type === 'ramp' ? 'Ramps are always one-way' : `${ROAD_TYPES[seg.type].name}s are already divided`);
  const next: 0 | 1 | -1 = seg.oneway === 0 ? 1 : seg.oneway === 1 ? -1 : 0;
  const cost = 150;
  if (!city.economy.spend(cost)) return err('Not enough money');
  city.roads.setOneway(segId, next);
  city.processRoadChanges();
  return { ok: true, cost, oneway: next };
}

// ── Zoning ──────────────────────────────────────────────────────────────────

export function zoneUnlocked(city: City, zone: Zone): boolean {
  return city.peakPopulation >= ZONE_UNLOCK[zone];
}

function flagRezoned(city: City, minX: number, minZ: number, maxX: number, maxZ: number): void {
  for (const b of city.buildings.queryRect(minX, minZ, maxX, maxZ)) {
    // Prototypes were placed by hand, not grown from the zone.
    if (b.kind !== 'zoned' || b.typeId === 'proto') continue;
    let mismatch = 0;
    let total = 0;
    for (const i of city.zones.cellsInOBB(lotOBB(b), -1)) {
      total++;
      if (city.zones.zone[i] !== b.zone) mismatch++;
    }
    if (total && mismatch > total * 0.5) {
      if (!b.rezoneDays) b.rezoneDays = 3;
    } else b.rezoneDays = 0;
  }
}

function paintZoneNow(city: City, x: number, z: number, radius: number, zone: Zone): CommandResult & { changed?: number } {
  if (!zoneUnlocked(city, zone)) return err(`Unlocks at ${formatInt(ZONE_UNLOCK[zone])} population`);
  const changed = city.zones.paintCircle(x, z, radius, zone);
  if (changed) flagRezoned(city, x - radius - 40, z - radius - 40, x + radius + 40, z + radius + 40);
  return { ok: true, changed };
}

/** The street side a "fill" click at (x, z) refers to. */
export function fillTarget(city: City, x: number, z: number): { seg: RoadSegment; side: number } | null {
  const hit = city.roads.nearestSegment(x, z, 60, (s) => ROAD_TYPES[s.type].zoning && !s.elevated);
  if (!hit) return null;
  return { seg: hit.seg, side: hit.proj.side };
}

/** Zones one whole side of the nearest street. */
function fillZoneNow(city: City, x: number, z: number, zone: Zone): CommandResult & { changed?: number } {
  if (!zoneUnlocked(city, zone)) return err(`Unlocks at ${formatInt(ZONE_UNLOCK[zone])} population`);
  const t = fillTarget(city, x, z);
  if (!t) return err('Click near a street to fill along it');
  const changed = city.zones.fillSide(t.seg, t.side, zone);
  if (changed) flagRezoned(city, t.seg.minX - 60, t.seg.minZ - 60, t.seg.maxX + 60, t.seg.maxZ + 60);
  return { ok: true, changed };
}

// ── Service placement ───────────────────────────────────────────────────────

export interface PlacementPreview {
  valid: boolean;
  error?: string;
  type: ServiceType;
  frame: LotFrame | null;
  /** Zoned buildings that will be replaced. */
  conflicts: Building[];
}

export function previewPlacement(city: City, typeId: string, x: number, z: number, flip = false): PlacementPreview {
  const st = SERVICE_BY_ID.get(typeId);
  if (!st) throw new Error(`Unknown service ${typeId}`);
  const res: PlacementPreview = { valid: false, type: st, frame: null, conflicts: [] };
  const hit = city.roads.nearestSegment(x, z, Math.max(st.w, st.d) + 30, (s) => isCityRoad(s.type) && !s.elevated);
  if (!hit) {
    res.error = 'Must be placed next to a road';
    return res;
  }
  const seg = hit.seg;
  const half = st.w / 2;
  const s = Math.min(Math.max(hit.proj.s, seg.trimA + half + 0.5), seg.length - seg.trimB - half - 0.5);
  const side = flip ? -hit.proj.side : hit.proj.side;
  const f = lotFrame(city.terrain, seg, Number.isFinite(s) ? s : seg.length / 2, side, st.w, st.d, 1);
  res.frame = f;
  if (seg.length - seg.trimA - seg.trimB < st.w * 0.6) {
    res.error = 'Road segment is too short';
    return res;
  }
  if (st.unique && [...city.buildings.all.values()].some((b) => b.typeId === st.id)) {
    res.error = 'Your city already has one';
    return res;
  }
  if (city.peakPopulation < st.unlockPopulation) {
    res.error = `Unlocks at ${formatInt(st.unlockPopulation)} population`;
    return res;
  }
  const o = f.obb;
  const ground = groundProblem(city, o);
  if (ground) {
    res.error = ground;
    return res;
  }
  const ca = Math.cos(o.angle), sa = Math.sin(o.angle);
  if (st.needsShore && city.terrain.shoreDistanceAt(o.cx, o.cz) > Math.max(o.hw, o.hd) + 50) {
    res.error = 'Must be placed on a shoreline';
    return res;
  }
  if (st.id === 'cargo_port') {
    // The back of the lot is the quay: water right behind it (the berth is dredged)
    // and deep water not far beyond.
    const base = (k: number) => city.terrain.sampleBase(o.cx - (o.hd + k) * sa, o.cz + (o.hd + k) * ca);
    if (base(14) > WATER_LEVEL - 0.3) {
      res.error = 'The quay (back of the lot) must face the water';
      return res;
    }
    if (![40, 70, 100, 130].some((k) => base(k) < WATER_LEVEL - 3)) {
      res.error = 'Needs deep water within about 130 m of the quay';
      return res;
    }
  }
  const clash = overlapProblem(city, o, res.conflicts);
  if (clash) {
    res.error = clash;
    return res;
  }
  if (!city.economy.canAfford(st.cost)) {
    res.error = 'Not enough money';
    return res;
  }
  res.valid = true;
  return res;
}

/** Limits, land ownership, water and slope under a lot placed by hand. */
function groundProblem(city: City, o: OBB): string | undefined {
  const [minX, minZ, maxX, maxZ] = obbBounds(o);
  if (!city.terrain.inBounds(minX, minZ, 2) || !city.terrain.inBounds(maxX, maxZ, 2)) return 'Outside the city limits';
  if (!city.land.ownsRect(minX, minZ, maxX, maxZ)) return 'You don\'t own this land yet. Buy it in City Info → Land';
  const ca = Math.cos(o.angle), sa = Math.sin(o.angle);
  let lo = Infinity, hi = -Infinity;
  // An outlined lot is sampled every few metres, and only inside its boundary.
  const du = o.poly ? Math.min(0.5, 8 / o.hw) : 0.5, dv = o.poly ? Math.min(0.5, 8 / o.hd) : 0.5;
  for (let u = -1; u <= 1.001; u += du) {
    for (let v = -1; v <= 1.001; v += dv) {
      const px = o.cx + u * o.hw * ca - v * o.hd * sa;
      const pz = o.cz + u * o.hw * sa + v * o.hd * ca;
      if (o.poly && !pointInPoly(o.poly, px, pz)) continue;
      if (city.terrain.isWater(px, pz, 0.3)) return 'Cannot build on water';
      const h = city.terrain.sampleBase(px, pz);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  if (hi - lo > 8) return 'Terrain is too steep';
  return undefined;
}

/** Roads and service buildings block a lot; zoned buildings in the way are listed to be replaced. */
function overlapProblem(city: City, o: OBB, conflicts: Building[], replacing = 0): string | undefined {
  if (!city.spawner.clearOfRoads(o, 0.4)) return 'Overlaps a road';
  const [minX, minZ, maxX, maxZ] = obbBounds(o);
  for (const b of city.buildings.queryRect(minX, minZ, maxX, maxZ)) {
    if (b.id === replacing || !obbIntersects(o, lotOBB(b), -0.3)) continue;
    if (b.kind === 'service' || b.typeId === 'proto') return 'Overlaps another building';
    conflicts.push(b);
  }
  return undefined;
}

function placeServiceNow(city: City, typeId: string, x: number, z: number, flip = false): CommandResult & { building?: Building } {
  const pv = previewPlacement(city, typeId, x, z, flip);
  if (!pv.valid || !pv.frame) return err(pv.error ?? 'Cannot place here');
  const st = pv.type;
  const cost = city.research.costOf(st);
  if (!city.economy.spend(cost)) return err('Not enough money');
  for (const c of pv.conflicts) city.removeBuilding(c.id, 'replace');
  const b = addService(city, st, pv.frame);
  city.coverageDirty = true;
  city.recomputeUtilities();
  city.events.emit('built', { x: b.cx, z: b.cz, kind: 'service' });
  return { ok: true, cost, building: b };
}

/** Puts a paid-for service building on its lot. */
function addService(city: City, st: ServiceType, f: LotFrame): Building {
  const b = newBuilding({
    kind: 'service',
    typeId: st.id,
    style: st.style,
    cx: f.obb.cx,
    cz: f.obb.cz,
    angle: f.obb.angle,
    hw: f.obb.hw,
    hd: f.obb.hd,
    y: f.y,
    seed: Math.floor(city.rng.next() * 0x7fffffff),
    floors: st.floors ?? 2,
    level: st.look ? 3 : 1,
    outline: f.outline,
    // A signature landmark is drawn in its movement's style.
    movement: st.movementId ?? 0,
    buildDays: st.category === 'parks' ? 1.5 : 2 + Math.min(st.look ? 24 : 8, st.cost / 12_000),
    segId: f.seg.id,
    segS: f.s,
    side: f.side,
    jobs: st.jobs,
  });
  city.addBuilding(b);
  // Its id exists now: the centre takes its identity from the site.
  if (st.kind === 'research') city.research.onCenterPlaced(b);
  if (st.id === 'cargo_port') dredgeBerth(city, b);
  return b;
}

// -- Areas ---------------------------------------------------------------------

export interface AreaPreview {
  valid: boolean;
  error?: string;
  type: ServiceType;
  /** One lot per building the area will get (a park is a single big one). */
  lots: LotFrame[];
  conflicts: Building[];
  cost: number;
}

const AREA_MAX_SIDE = 640;
const AREA_MAX_UNITS = 60;

/** An area dragged from (ax, az) to (bx, bz), squared to the nearest street. A click gives one unit. */
export function previewArea(city: City, typeId: string, ax: number, az: number, bx: number, bz: number): AreaPreview {
  const st = SERVICE_BY_ID.get(typeId);
  if (!st?.area) throw new Error(`${typeId} is not an area`);
  const res: AreaPreview = { valid: false, type: st, lots: [], conflicts: [], cost: 0 };
  const usable = (s: RoadSegment) => isCityRoad(s.type) && !s.elevated;
  const near = city.roads.nearestSegment(ax, az, AREA_ROAD_REACH * 2, usable);
  let angle = 0;
  if (near) {
    const p: PolyPoint = { x: 0, z: 0, tx: 0, tz: 0, i: 0 };
    pointAt(near.seg.poly, near.proj.s, p);
    angle = Math.atan2(p.tz, p.tx);
  }
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const du = (bx - ax) * ca + (bz - az) * sa;
  const dv = -(bx - ax) * sa + (bz - az) * ca;
  // Smaller than one unit: that unit, centred under the pointer. Otherwise it grows from the first corner.
  const side = (d: number, min: number) => (Math.abs(d) <= min ? { size: min, mid: d / 2 } : { size: Math.min(AREA_MAX_SIDE, Math.abs(d)), mid: (Math.sign(d) * Math.min(AREA_MAX_SIDE, Math.abs(d))) / 2 });
  const u = side(du, st.w), v = side(dv, st.d);
  const lot = (lu: number, lv: number, w: number, d: number): LotFrame | null => {
    const cx = ax + lu * ca - lv * sa, cz = az + lu * sa + lv * ca;
    const hit = city.roads.nearestSegment(cx, cz, AREA_ROAD_REACH + Math.max(w, d) / 2, usable);
    if (!hit) return null;
    const o = { cx, cz, angle, hw: w / 2, hd: d / 2 };
    const [minX, minZ, maxX, maxZ] = obbBounds(o);
    const y = [[cx, cz], [minX, minZ], [maxX, minZ], [minX, maxZ], [maxX, maxZ]].reduce((sum, [x, z]) => sum + city.terrain.sampleBase(x, z), 0) / 5 + 0.2;
    // Side 0: it has no kerb frontage, so it never takes up room along the street.
    return { seg: hit.seg, s: hit.proj.s, side: 0, obb: o, y };
  };
  if (city.peakPopulation < st.unlockPopulation) res.error = `Unlocks at ${formatInt(st.unlockPopulation)} population`;
  let why: string | undefined;
  if (st.area === 'one') {
    const f = lot(u.mid, v.mid, u.size, v.size);
    if (f) {
      res.lots.push(f);
      why = groundProblem(city, f.obb) ?? overlapProblem(city, f.obb, res.conflicts);
      res.cost = city.research.costOf(sizedType(st, f.obb.hw, f.obb.hd));
    }
  } else {
    const gap = st.gap ?? 0;
    const nu = Math.max(1, Math.floor((u.size + gap) / (st.w + gap)));
    const nv = Math.max(1, Math.floor((v.size + gap) / (st.d + gap)));
    for (let i = 0; i < nu && res.lots.length < AREA_MAX_UNITS; i++) {
      for (let j = 0; j < nv && res.lots.length < AREA_MAX_UNITS; j++) {
        const f = lot(u.mid + (i - (nu - 1) / 2) * (st.w + gap), v.mid + (j - (nv - 1) / 2) * (st.d + gap), st.w, st.d);
        if (!f) continue;
        // A farm fits itself around what's there: no unit goes on a road, water or someone's home.
        const hits: Building[] = [];
        const bad = groundProblem(city, f.obb) ?? overlapProblem(city, f.obb, hits) ?? (hits.length ? 'Overlaps buildings' : undefined);
        if (bad) why = bad;
        else res.lots.push(f);
      }
    }
    res.cost = res.lots.length * city.research.costOf(st);
    if (res.lots.length) why = undefined;
  }
  res.error ??= why ?? (!res.lots.length ? 'Too far from any road' : !city.economy.canAfford(res.cost) ? 'Not enough money' : undefined);
  res.valid = !res.error;
  return res;
}

/** The direction of the street nearest a point, which areas are squared to. */
export function areaAngle(city: City, x: number, z: number): number {
  const near = city.roads.nearestSegment(x, z, AREA_ROAD_REACH * 2, (s) => isCityRoad(s.type) && !s.elevated);
  if (!near) return 0;
  const p: PolyPoint = { x: 0, z: 0, tx: 0, tz: 0, i: 0 };
  pointAt(near.seg.poly, near.proj.s, p);
  return Math.atan2(p.tz, p.tx);
}

const FIT_CELL = 4;
const FIT_HALF = AREA_MAX_SIDE / 2 / FIT_CELL;

/** The outline (world x,z pairs) of the open ground around a point that roads close in, or null if they don't. */
export function fitOutline(city: City, x: number, z: number): number[] | null {
  const angle = areaAngle(city, x, z);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const world = (i: number, j: number): [number, number] => [x + i * FIT_CELL * ca - j * FIT_CELL * sa, z + i * FIT_CELL * sa + j * FIT_CELL * ca];
  const n = 2 * FIT_HALF + 1;
  const key = (i: number, j: number) => (j + FIT_HALF) * n + i + FIT_HALF;
  const services = [...city.buildings.all.values()].filter((b) => b.kind === 'service').map(lotOBB);
  const open = (i: number, j: number) => {
    const [px, pz] = world(i, j);
    const hit = city.roads.nearestSegment(px, pz, 40);
    if (hit && hit.proj.dist < ROAD_TYPES[hit.seg.type].halfWidth + 4) return false;
    return city.land.ownsRect(px, pz, px, pz) && !city.terrain.isWater(px, pz, 0.3) && !services.some((o) => pointInOBB(o, px, pz, 2));
  };
  if (!open(0, 0)) return null;
  const inside = new Set([key(0, 0)]);
  const todo: [number, number][] = [[0, 0]];
  const seen = new Set(inside);
  while (todo.length) {
    const [i, j] = todo.pop()!;
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      // Reached the edge of the search: nothing closes this ground in.
      if (Math.abs(a) >= FIT_HALF || Math.abs(b) >= FIT_HALF) return null;
      const k = key(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      if (!open(a, b)) continue;
      inside.add(k);
      todo.push([a, b]);
    }
  }
  // The sides of filled cells that face empty ones, chained into loops; the longest is the outer edge.
  const next = new Map<string, [number, number][]>();
  const edge = (a: [number, number], b: [number, number]) => next.set(`${a}`, [...(next.get(`${a}`) ?? []), b]);
  for (const k of inside) {
    const i = (k % n) - FIT_HALF, j = Math.floor(k / n) - FIT_HALF;
    if (!inside.has(key(i, j - 1))) edge([i, j], [i + 1, j]);
    if (!inside.has(key(i + 1, j))) edge([i + 1, j], [i + 1, j + 1]);
    if (!inside.has(key(i, j + 1))) edge([i + 1, j + 1], [i, j + 1]);
    if (!inside.has(key(i - 1, j))) edge([i, j + 1], [i, j]);
  }
  let loop: [number, number][] = [];
  for (const [from, tos] of next) {
    while (tos.length) {
      const run: [number, number][] = [];
      let at = tos.pop()!;
      run.push(at);
      while (`${at}` !== from) {
        const to = next.get(`${at}`)?.pop();
        if (!to) break;
        at = to;
        run.push(at);
      }
      if (run.length > loop.length) loop = run;
    }
  }
  // Cell corners sit half a cell out from the centres that were tested.
  // Pull the stair-stepped cell corners onto the kerb line, so straight and curved sides come out clean.
  const pts = loop.map(([i, j]) => kerbSnap(city, world(i - 0.5, j - 0.5)));
  const simple = simplify([...pts, pts[0]], 1.2).slice(0, -1);
  return simple.length >= 3 ? simple.flat() : null;
}

function kerbSnap(city: City, [x, z]: [number, number]): [number, number] {
  const proj = { s: 0, dist: 0, x: 0, z: 0, side: 1 };
  for (let pass = 0; pass < 2; pass++) {
    for (const seg of city.roads.segmentsIn(x - 20, z - 20, x + 20, z + 20)) {
      const edge = ROAD_TYPES[seg.type].halfWidth + 1;
      projectOnPolyline(seg.poly, x, z, proj);
      // Past the end of a segment the nearest point is its tip, which would drag corners inwards.
      if (proj.dist > edge + 8 || proj.dist < 0.1 || proj.s < 0.01 || proj.s > seg.length - 0.01) continue;
      x = proj.x + ((x - proj.x) * edge) / proj.dist;
      z = proj.z + ((z - proj.z) * edge) / proj.dist;
    }
  }
  return [x, z];
}

/** Douglas–Peucker: drops points within `tol` of the line through their neighbours. */
function simplify(p: [number, number][], tol: number): [number, number][] {
  if (p.length < 3) return p;
  const [a, b] = [p[0], p[p.length - 1]];
  let far = 0, at = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = distanceToPolyEdge([...a, ...b], p[i][0], p[i][1]);
    if (d > far) [far, at] = [d, i];
  }
  return far <= tol ? [a, b] : [...simplify(p.slice(0, at + 1), tol).slice(0, -1), ...simplify(p.slice(at), tol)];
}

/** A one-building area (a park) with the given boundary, as world x,z pairs. */
export function previewOutline(city: City, typeId: string, pts: number[]): AreaPreview {
  const st = SERVICE_BY_ID.get(typeId);
  if (st?.area !== 'one') throw new Error(`${typeId} has no outline`);
  const res: AreaPreview = { valid: false, type: st, lots: [], conflicts: [], cost: 0 };
  const angle = areaAngle(city, pts[0], pts[1]);
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const local: number[] = [];
  for (let i = 0; i < pts.length; i += 2) local.push(pts[i] * ca + pts[i + 1] * sa, -pts[i] * sa + pts[i + 1] * ca);
  const us = local.filter((_, i) => i % 2 === 0), vs = local.filter((_, i) => i % 2 === 1);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const o: OBB = { cx: cu * ca - cv * sa, cz: cu * sa + cv * ca, angle, hw: (u1 - u0) / 2, hd: (v1 - v0) / 2, poly: pts };
  const outline = local.map((n, i) => (i % 2 ? n - v0 : n - cu));
  const hit = city.roads.nearestSegment(o.cx, o.cz, AREA_ROAD_REACH + Math.max(o.hw, o.hd) * 2, (s) => isCityRoad(s.type) && !s.elevated);
  const area = polyArea(pts);
  let why: string | undefined;
  if (city.peakPopulation < st.unlockPopulation) why = `Unlocks at ${formatInt(st.unlockPopulation)} population`;
  else if (!hit) why = 'Too far from any road';
  else if (area < 800) why = 'Too small for a park';
  else if (Math.max(o.hw, o.hd) * 2 > AREA_MAX_SIDE) why = 'Too large';
  else if (polysCross(pts, pts)) why = 'The boundary crosses itself';
  if (hit) {
    let sum = 0;
    for (let i = 0; i < pts.length; i += 2) sum += city.terrain.sampleBase(pts[i], pts[i + 1]);
    res.lots.push({ seg: hit.seg, s: hit.proj.s, side: 0, obb: o, y: sum / (pts.length / 2) + 0.2, outline });
    why ??= groundProblem(city, o) ?? overlapProblem(city, o, res.conflicts);
    res.cost = city.research.costOf(sizedType(st, o.hw, o.hd, area));
  }
  res.error = why ?? (!city.economy.canAfford(res.cost) ? 'Not enough money' : undefined);
  res.valid = !res.error;
  return res;
}

function placeAreaNow(city: City, typeId: string, ax: number, az: number, bx: number, bz: number): CommandResult & { buildings?: Building[] } {
  return buildArea(city, previewArea(city, typeId, ax, az, bx, bz));
}

function placeOutlineNow(city: City, typeId: string, pts: number[]): CommandResult & { buildings?: Building[] } {
  return buildArea(city, previewOutline(city, typeId, pts));
}

function buildArea(city: City, pv: AreaPreview): CommandResult & { buildings?: Building[] } {
  if (!pv.valid) return err(pv.error ?? 'Cannot place here');
  if (!city.economy.spend(pv.cost)) return err('Not enough money');
  for (const c of pv.conflicts) city.removeBuilding(c.id, 'replace');
  const buildings = pv.lots.map((f) => addService(city, pv.type, f));
  city.coverageDirty = true;
  city.recomputeUtilities();
  city.events.emit('built', { x: buildings[0].cx, z: buildings[0].cz, kind: 'service' });
  return { ok: true, cost: pv.cost, buildings };
}

// -- Prototypes ----------------------------------------------------------------

export interface PrototypePreview {
  valid: boolean;
  error?: string;
  frame: LotFrame | null;
  conflicts: Building[];
  spec: ProtoSpec;
}

/** Where a design from the sketchbook would go, facing the nearest road (optionally in place of a building). */
export function previewPrototype(city: City, sketchId: string, x: number, z: number, flip = false, replacing = 0): PrototypePreview {
  const sk = city.design.sketches.find((k) => k.id === sketchId);
  if (!sk) throw new Error(`Unknown sketch ${sketchId}`);
  const c = sk.concept;
  const spec = protoSpec(c);
  const res: PrototypePreview = { valid: false, frame: null, conflicts: [], spec };
  const hit = city.roads.nearestSegment(x, z, Math.max(c.w, c.d) + 30, (s) => isCityRoad(s.type) && !s.elevated && !s.ring);
  if (!hit) {
    res.error = 'Must be placed next to a road';
    return res;
  }
  const seg = hit.seg;
  const half = c.w / 2;
  const s = Math.min(Math.max(hit.proj.s, seg.trimA + half + 0.5), seg.length - seg.trimB - half - 0.5);
  const side = flip ? -hit.proj.side : hit.proj.side;
  const f = lotFrame(city.terrain, seg, Number.isFinite(s) ? s : seg.length / 2, side, c.w, c.d, 0.6);
  res.frame = f;
  if (seg.length - seg.trimA - seg.trimB < c.w * 0.6) {
    res.error = 'Road segment is too short';
    return res;
  }
  if (!city.design.canStartTrial()) {
    res.error = `Your architects can test ${MAX_ACTIVE_TRIALS} prototypes at a time`;
    return res;
  }
  if (c.floors > city.spawner.maxFloorsAt(f.obb.cx, f.obb.cz)) {
    res.error = 'The high-rise ban doesn\'t allow a building this tall here';
    return res;
  }
  const problem = groundProblem(city, f.obb) ?? overlapProblem(city, f.obb, res.conflicts, replacing);
  if (problem) {
    res.error = problem;
    return res;
  }
  if (!city.economy.canAfford(spec.cost)) {
    res.error = 'Not enough money';
    return res;
  }
  res.valid = true;
  return res;
}

/** Builds a design from the sketchbook as a prototype; its trial starts when it opens. */
function placePrototypeNow(city: City, sketchId: string, x: number, z: number, flip = false, replacing = 0): CommandResult & { building?: Building } {
  const pv = previewPrototype(city, sketchId, x, z, flip, replacing);
  if (!pv.valid || !pv.frame) return err(pv.error ?? 'Cannot place here');
  const sk = city.design.sketches.find((k) => k.id === sketchId)!;
  const { spec } = pv;
  if (!city.economy.spend(spec.cost)) return err('Not enough money');
  if (replacing && city.buildings.get(replacing)) city.removeBuilding(replacing, 'replace');
  for (const c of pv.conflicts) city.removeBuilding(c.id, 'replace');
  const f = pv.frame;
  const c = sk.concept;
  const b = newBuilding({
    kind: 'zoned',
    typeId: 'proto',
    style: spec.style,
    zone: spec.zone,
    cx: f.obb.cx,
    cz: f.obb.cz,
    angle: f.obb.angle,
    hw: f.obb.hw,
    hd: f.obb.hd,
    y: f.y,
    seed: Math.floor(city.rng.next() * 0x7fffffff),
    floors: c.floors,
    level: c.level,
    buildDays: spec.buildDays,
    segId: f.seg.id,
    segS: f.s,
    side: f.side,
    hhCap: spec.households,
    jobs: spec.jobs,
    landValue: city.landValue.at(f.obb.cx, f.obb.cz),
  });
  city.addBuilding(b);
  city.design.startTrial(sk, b, spec.cost);
  city.events.emit('built', { x: b.cx, z: b.cz, kind: 'service' });
  return { ok: true, cost: spec.cost, building: b };
}

/** Rebuilds a revised design on the lot of the prototype it revises. */
function rebuildPrototypeNow(city: City, sketchId: string, trialId: number): CommandResult & { building?: Building } {
  const t = city.design.trial(trialId);
  const old = t ? city.buildings.get(t.buildingId) : undefined;
  if (!t || !old) return err('The earlier prototype is gone: build the new one somewhere else');
  if (t.state === 'building' || t.state === 'testing') return err('Wait for the verdict before rebuilding it');
  // Its frontage point, so the new building faces the same street on the same side.
  const ca = Math.cos(old.angle), sa = Math.sin(old.angle);
  return placePrototype(city, sketchId, old.cx + old.hd * sa * 0.98, old.cz - old.hd * ca * 0.98, false, old.id);
}

function bulldozeBuildingNow(city: City, id: number): CommandResult {
  const b = city.buildings.get(id);
  if (!b) return err('Building not found');
  let refund = 0;
  if (b.kind === 'service') {
    const st = serviceOf(b);
    if (st) refund = Math.round(city.research.costOf(st) * (b.state === BuildingState.Construction ? 0.9 : 0.25));
  }
  city.removeBuilding(id, 'bulldoze');
  if (refund) city.economy.refund(refund);
  city.coverageDirty = true;
  return { ok: true, cost: -refund };
}

export function lotOf(b: Building): OBB {
  return lotOBB(b);
}

// ── Public transit ──────────────────────────────────────────────────────────

export interface StopPreview {
  valid: boolean;
  error?: string;
  seg?: RoadSegment;
  s: number;
  side: number;
  x: number;
  z: number;
  /** Road direction at the stop. */
  tx: number;
  tz: number;
}

/** Where a bus stop would go for a cursor position (snapped to the nearest curb). */
export function previewStop(city: City, x: number, z: number): StopPreview {
  const res: StopPreview = { valid: false, s: 0, side: 1, x, z, tx: 1, tz: 0 };
  const hit = city.roads.nearestSegment(x, z, 24, (s) => isCityRoad(s.type) && !s.elevated);
  if (!hit) {
    res.error = 'Place bus stops along a road';
    return res;
  }
  const seg = hit.seg;
  res.seg = seg;
  res.s = hit.proj.s;
  res.side = hit.proj.side >= 0 ? 1 : -1;
  const p = city.transit.stopPoint(seg, res.s, res.side);
  Object.assign(res, { x: p.x, z: p.z, tx: p.tx, tz: p.tz });
  if (city.peakPopulation < TRANSIT_UNLOCK) {
    res.error = `Unlocks at ${formatInt(TRANSIT_UNLOCK)} population`;
    return res;
  }
  const e = city.transit.checkStop(seg, res.s, res.side);
  if (e) {
    res.error = e;
    return res;
  }
  if (!city.economy.canAfford(BUS.stopCost)) {
    res.error = 'Not enough money';
    return res;
  }
  res.valid = true;
  return res;
}

function placeStopNow(city: City, x: number, z: number): CommandResult & { stop?: BusStop } {
  const pv = previewStop(city, x, z);
  if (!pv.valid || !pv.seg) return err(pv.error ?? 'Cannot place a stop here');
  if (!city.economy.spend(BUS.stopCost)) return err('Not enough money');
  const stop = city.transit.addStop(pv.seg, pv.s, pv.side);
  city.events.emit('built', { x: stop.x, z: stop.z, kind: 'stop' });
  return { ok: true, cost: BUS.stopCost, stop };
}

function removeStopNow(city: City, id: number): CommandResult {
  const st = city.transit.stops.get(id);
  if (!st) return err('Stop not found');
  city.transit.removeStop(id);
  city.economy.refund(Math.round(BUS.stopCost * 0.5));
  city.events.emit('demolished', { x: st.x, z: st.z, kind: 'stop' });
  return { ok: true, cost: -Math.round(BUS.stopCost * 0.5) };
}

function createLineNow(city: City, stops: number[], name?: string): CommandResult & { line?: TransitLine } {
  const unique = stops.filter((id, i) => city.transit.stops.has(id) && stops.indexOf(id) === i);
  if (unique.length < 2) return err('A bus line needs at least two stops');
  if (!city.economy.spend(BUS.lineCost)) return err('Not enough money');
  const line = city.transit.addLine(unique, name);
  return { ok: true, cost: BUS.lineCost, line };
}

function deleteLineNow(city: City, id: number): CommandResult {
  if (!city.transit.lines.has(id)) return err('Line not found');
  city.transit.removeLine(id);
  return { ok: true };
}

function setLineBusesNow(city: City, id: number, buses: number): CommandResult {
  if (!city.transit.lines.has(id)) return err('Line not found');
  city.transit.setBuses(id, buses);
  return { ok: true };
}

// ── Roundabouts ─────────────────────────────────────────────────────────────

export interface RoundaboutPreview {
  valid: boolean;
  error?: string;
  nodeId?: number;
  x: number;
  z: number;
  r: number;
  type: RoadTypeId;
  cost: number;
}

/** Checks whether the junction near (x, z) can become a roundabout. */
export function previewRoundabout(city: City, x: number, z: number): RoundaboutPreview {
  const res: RoundaboutPreview = { valid: false, x, z, r: 0, type: 'street', cost: 0 };
  const node = city.roads.nearestNode(x, z, 16);
  if (!node || node.segs.length < 3) {
    res.error = 'Click an intersection';
    return res;
  }
  res.nodeId = node.id;
  res.x = node.x;
  res.z = node.z;
  const segs = node.segs.map((id) => city.roads.getSegment(id));
  if (node.outside || segs.some((s) => isFreeway(s.type))) {
    res.error = 'Highways need interchanges, not roundabouts';
    return res;
  }
  if (segs.some((s) => s.ring)) {
    res.error = 'This is already a roundabout';
    return res;
  }
  if (segs.some((s) => s.elevated)) {
    res.error = 'Not on a bridge';
    return res;
  }
  const big = segs.some((s) => s.type !== 'street');
  res.type = big ? 'avenue' : 'street';
  res.r = big ? 30 : 21;
  if (segs.some((s) => s.length < res.r + 16)) {
    res.error = 'The roads at this junction are too short';
    return res;
  }
  res.cost = Math.round(2 * Math.PI * res.r * ROAD_TYPES[res.type].costPerMeter * 1.2 + 2000);
  if (!city.economy.canAfford(res.cost)) {
    res.error = 'Not enough money';
    return res;
  }
  res.valid = true;
  return res;
}

/** Replaces a junction with a one-way ring (counter-clockwise: right-hand traffic). */
function buildRoundaboutNow(city: City, x: number, z: number): CommandResult & { segIds?: number[] } {
  const pv = previewRoundabout(city, x, z);
  if (!pv.valid || pv.nodeId === undefined) return err(pv.error ?? 'Cannot build a roundabout here');
  if (!city.economy.spend(pv.cost)) return err('Not enough money');
  const net = city.roads;
  const center = net.getNode(pv.nodeId);
  const cx = center.x, cz = center.z, R = pv.r;
  const name = net.getSegment(center.segs[0]).name;
  // Cut every arm at the ring and drop the pieces inside it.
  const ring: { id: number; a: number }[] = [];
  for (const sid of [...center.segs]) {
    const seg = net.getSegment(sid);
    const atA = seg.a === center.id;
    const split = net.splitSegment(sid, atA ? R : seg.length - R);
    const inner = atA ? split.first : split.second;
    net.removeSegment(inner.id);
    ring.push({ id: split.node.id, a: Math.atan2(split.node.z - cz, split.node.x - cx) });
  }
  // Circulate in decreasing angle (counter-clockwise seen from above); fill wide gaps.
  ring.sort((p, q) => q.a - p.a);
  const full: { id: number; a: number }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const from = ring[i];
    const to = ring[(i + 1) % ring.length];
    full.push(from);
    let gap = from.a - to.a;
    if (gap <= 0) gap += Math.PI * 2;
    const extra = Math.ceil(gap / (Math.PI * 0.55)) - 1;
    for (let k = 1; k <= extra; k++) {
      const a = from.a - (gap * k) / (extra + 1);
      const n = net.addNode(cx + Math.cos(a) * R, cz + Math.sin(a) * R);
      full.push({ id: n.id, a });
    }
  }
  const segIds: number[] = [];
  for (let i = 0; i < full.length; i++) {
    const from = full[i];
    const to = full[(i + 1) % full.length];
    let gap = from.a - to.a;
    if (gap <= 0) gap += Math.PI * 2;
    const mid = from.a - gap / 2;
    const k = R / Math.cos(gap / 2);
    const seg = net.addSegment(from.id, to.id, pv.type, {
      ctrl: { x: cx + Math.cos(mid) * k, z: cz + Math.sin(mid) * k },
      name: name ? `${name} Circle` : '',
      builtTick: city.clock.tick,
      oneway: 1,
      ring: true,
    });
    segIds.push(seg.id);
  }
  const id = net.nextRoundaboutId++;
  net.roundabouts.set(id, { id, x: cx, z: cz, r: R });
  city.processRoadChanges();
  city.events.emit('built', { x: cx, z: cz, kind: 'road' });
  return { ok: true, cost: pv.cost, segIds };
}

// ── Trees ───────────────────────────────────────────────────────────────────

export const TREE_COST = 25;
export const TREE_CLEAR_COST = 6;

/** Plants up to `count` saplings at random free spots within a disc. */
function plantTreesNow(city: City, x: number, z: number, radius: number, count: number): CommandResult & { planted?: number } {
  const t = city.terrain;
  const nat = city.nature;
  const rng = nat.rng;
  let planted = 0;
  for (let attempt = 0; attempt < count * 5 && planted < count; attempt++) {
    if (!city.economy.canAfford(TREE_COST)) {
      if (!planted) return err('Not enough money');
      break;
    }
    const a = rng.next() * Math.PI * 2;
    const r = radius * Math.sqrt(rng.next());
    const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    if (!t.buildable(px, pz, 8)) continue;
    const h = t.sampleBase(px, pz);
    if (h < WATER_LEVEL + 1.2 || t.slopeAt(px, pz) > 0.6) continue;
    const zi = city.zones.index(px, pz);
    if (zi < 0 || city.zones.roadCover[zi] || city.zones.occupant[zi]) continue;
    const hit = city.roads.nearestSegment(px, pz, 24);
    if (hit && hit.proj.dist < ROAD_TYPES[hit.seg.type].halfWidth + 1.8) continue;
    if (city.transit.stopNear(px, pz, 4)) continue;
    if (nat.nearestTree(px, pz, 4.2) < 4.2) continue;
    const pick = rng.next();
    const kind = h > 32 ? (pick < 0.7 ? TreeKind.Pine : TreeKind.Oak) : pick < 0.45 ? TreeKind.Oak : pick < 0.8 ? TreeKind.Maple : pick < 0.95 ? TreeKind.Pine : TreeKind.Bush;
    const scale = kind === TreeKind.Bush ? rng.range(0.7, 1.1) : rng.range(0.85, 1.3);
    nat.add(px, pz, kind, scale, rng.next() * Math.PI * 2, city.clock.day);
    city.economy.spend(TREE_COST, 'Construction');
    planted++;
  }
  if (!planted) return err('No room for trees here');
  city.achievements.counters.treesPlanted += planted;
  return { ok: true, cost: planted * TREE_COST, planted };
}

/** Removes every tree within a disc. */
function clearTreesNow(city: City, x: number, z: number, radius: number): CommandResult & { removed?: number } {
  const n = city.nature.countDisc(x, z, radius);
  if (!n) return err('No trees here');
  const cost = n * TREE_CLEAR_COST;
  if (!city.economy.spend(cost, 'Construction')) return err('Not enough money');
  city.nature.clearDisc(x, z, radius);
  return { ok: true, cost, removed: n };
}

// ── Metro ───────────────────────────────────────────────────────────────────

/** Checks a metro line through these stations (in order, looping back); returns cost and any error. */
export function previewMetroLine(city: City, stations: number[], loop = true): { cost: number; tunnel: number; error: string } {
  const m = city.transit.metro;
  const tunnel = m.newTunnelLength(stations, loop);
  const cost = m.costOf(stations, loop);
  if (city.peakPopulation < METRO_UNLOCK) return { cost, tunnel, error: `Metro unlocks at ${formatInt(METRO_UNLOCK)} residents` };
  const n = stations.length;
  for (let k = 0; k < (loop ? n : n - 1); k++) {
    if (n < 2) break;
    const e = m.checkHop(stations[k], stations[(k + 1) % n]);
    if (e) return { cost, tunnel, error: e };
  }
  return { cost, tunnel, error: '' };
}

function createMetroLineNow(city: City, stations: number[], name?: string): CommandResult & { line?: MetroLine } {
  const m = city.transit.metro;
  const unique = stations.filter((id, i) => m.station(id) && stations.indexOf(id) === i);
  if (unique.length < 2) return err('A metro line needs at least two stations');
  const pv = previewMetroLine(city, unique);
  if (pv.error) return err(pv.error);
  if (!city.economy.spend(pv.cost)) return err('Not enough money');
  const line = m.addLine(unique, name);
  return { ok: true, cost: pv.cost, line };
}

function deleteMetroLineNow(city: City, id: number): CommandResult {
  if (!city.transit.metro.lines.has(id)) return err('Line not found');
  city.transit.metro.removeLine(id);
  return { ok: true };
}

function setMetroTrainsNow(city: City, id: number, trains: number): CommandResult {
  if (!city.transit.metro.lines.has(id)) return err('Line not found');
  city.transit.metro.setTrains(id, trains);
  return { ok: true };
}

// ── Shared cities: every action above goes to the other players through these ──

export const bulldozeRoad = shared('bulldozeRoad', bulldozeRoadNow);
export const upgradeRoad = shared('upgradeRoad', upgradeRoadNow);
export const setBikeLane = shared('setBikeLane', setBikeLaneNow);
export const cycleRoadDirection = shared('cycleRoadDirection', cycleRoadDirectionNow);
export const paintZone = shared('paintZone', paintZoneNow);
export const fillZone = shared('fillZone', fillZoneNow);
export const placeService = shared('placeService', placeServiceNow);
export const placeArea = shared('placeArea', placeAreaNow);
export const placeOutline = shared('placeOutline', placeOutlineNow);
export const placePrototype = shared('placePrototype', placePrototypeNow);
export const rebuildPrototype = shared('rebuildPrototype', rebuildPrototypeNow);
export const bulldozeBuilding = shared('bulldozeBuilding', bulldozeBuildingNow);
export const placeStop = shared('placeStop', placeStopNow);
export const removeStop = shared('removeStop', removeStopNow);
export const createLine = shared('createLine', createLineNow);
export const deleteLine = shared('deleteLine', deleteLineNow);
export const setLineBuses = shared('setLineBuses', setLineBusesNow);
export const buildRoundabout = shared('buildRoundabout', buildRoundaboutNow);
export const plantTrees = shared('plantTrees', plantTreesNow);
export const clearTrees = shared('clearTrees', clearTreesNow);
export const createMetroLine = shared('createMetroLine', createMetroLineNow);
export const deleteMetroLine = shared('deleteMetroLine', deleteMetroLineNow);
export const setMetroTrains = shared('setMetroTrains', setMetroTrainsNow);
// A road plan holds computed geometry: send what it was drawn from and plan it again on the other side.
export const buildRoad = shared('buildRoad', buildRoadNow, {
  pack: ([p]) => [p.type, p.start, p.end, p.curved ? p.ctrl : null, !!p.raised, !!p.oneway],
  unpack: (city, [type, start, end, ctrl, raised, oneway]): [RoadPlan] => [Object.assign(previewRoad(city, type, start, end, ctrl, raised), { oneway: oneway as boolean })],
});
