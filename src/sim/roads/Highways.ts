/**
 * Highways are controlled-access: nothing joins or crosses one at grade. Roads cross
 * on an overpass, and get on and off by one-way ramps that leave and join at a tangent.
 */
import { type P2, type PolyPoint, pointAt } from '../../core/geom2d';
import { nodeRaised } from './Overpass';
import type { RoadNetwork, RoadSegment } from './RoadNetwork';
import { ROAD_TYPES, isFreeway } from './RoadTypes';

/** The highway pieces meeting at a node. */
export function freewayArms(net: RoadNetwork, nodeId: number): RoadSegment[] {
  const n = net.nodes.get(nodeId);
  return n ? n.segs.map((id) => net.getSegment(id)).filter((s) => isFreeway(s.type)) : [];
}

export interface Along {
  segId: number;
  /** Arc length from the segment's a end. */
  s: number;
}

/** Stretch of one segment, a-end arc lengths. */
export interface Span {
  segId: number;
  s0: number;
  s1: number;
}

/**
 * Walks `dist` metres along a highway from a point, toward the b end of its segment
 * or the a end, carrying on only through plain joins. Returns where it ends up and
 * the stretches passed over, or null if the highway ends or something joins it first.
 * With `stopRaised`, stops early where the highway is already up.
 */
export function walkHighway(net: RoadNetwork, from: Along, dist: number, towardB: boolean, stopRaised = false): { at: Along; spans: Span[] } | null {
  let seg = net.getSegment(from.segId);
  let s = from.s;
  let left = dist;
  const spans: Span[] = [];
  for (let guard = 0; guard < 64; guard++) {
    const room = towardB ? seg.length - s : s;
    const step = Math.min(left, room);
    const to = towardB ? s + step : s - step;
    spans.push({ segId: seg.id, s0: Math.min(s, to), s1: Math.max(s, to) });
    if (left <= room) return { at: { segId: seg.id, s: to }, spans };
    left -= room;
    const node = net.getNode(towardB ? seg.b : seg.a);
    if (stopRaised && nodeRaised(net, node.id)) return { at: { segId: seg.id, s: to }, spans };
    if (node.segs.length !== 2 || node.outside) return null;
    const next = net.getSegment(node.segs[0] === seg.id ? node.segs[1] : node.segs[0]);
    if (!isFreeway(next.type)) return null;
    towardB = next.a === node.id;
    s = towardB ? 0 : next.length;
    seg = next;
  }
  return null;
}

/** The stretches of highway to carry on piers so something can pass under at `at`, or null if there isn't room. */
export function liftSpans(net: RoadNetwork, at: Along, reach: number): Span[] | null {
  const ahead = walkHighway(net, at, reach, true, true);
  const back = walkHighway(net, at, reach, false, true);
  if (!ahead || !back) return null;
  const bySeg = new Map<number, Span>();
  for (const sp of [...ahead.spans, ...back.spans]) {
    if (net.getSegment(sp.segId).elevated) return null;
    const have = bySeg.get(sp.segId);
    if (!have) bySeg.set(sp.segId, { ...sp });
    else {
      have.s0 = Math.min(have.s0, sp.s0);
      have.s1 = Math.max(have.s1, sp.s1);
    }
  }
  return [...bySeg.values()];
}

/** Shortest piece worth cutting off when lifting. */
const MIN_CUT = 7;

/** Raises the highway around a point (splitting it where the climb begins and ends). */
export function liftHighway(net: RoadNetwork, x: number, z: number, reach: number): void {
  const hit = net.nearestSegment(x, z, 3, (s) => isFreeway(s.type));
  if (!hit) return;
  const spans = liftSpans(net, { segId: hit.seg.id, s: hit.proj.s }, reach);
  if (!spans) return;
  for (const sp of spans) {
    let seg = net.getSegment(sp.segId);
    if (seg.raised) continue;
    if (sp.s1 < seg.length - MIN_CUT) seg = net.splitSegment(seg.id, sp.s1).first;
    if (sp.s0 > MIN_CUT) seg = net.splitSegment(seg.id, sp.s0).second;
    net.raise(seg.id);
  }
}

/** How far a ramp may move its junction along the highway to get a gentle enough angle. */
const MAX_SLIDE = 260;
/** Shortest length of highway a ramp runs beside. */
const MIN_TAPER = 60;

export interface RampShape {
  /** Where the ramp meets the highway (may have moved along it from the point picked). */
  at: Along & { x: number; z: number };
  /** Control point: on the highway's tangent, so the ramp leaves and joins parallel to it. */
  ctrl: P2;
  error?: string;
}

/**
 * Shapes a ramp between a point on a highway and another point. The side of the
 * highway the other point lies on picks the carriageway (traffic keeps right);
 * `off` ramps leave it going forwards, on-ramps arrive the same way.
 */
export function shapeRamp(net: RoadNetwork, from: Along, other: P2, off: boolean): RampShape {
  const p: PolyPoint = { x: 0, z: 0, tx: 0, tz: 0, i: 0 };
  let at = from;
  const frame = () => {
    const seg = net.getSegment(at.segId);
    pointAt(seg.poly, at.s, p);
    const lat = (other.x - p.x) * -p.tz + (other.z - p.z) * p.tx;
    const dir = lat >= 0 ? 1 : -1;
    const along = (other.x - p.x) * p.tx * dir + (other.z - p.z) * p.tz * dir;
    return { seg, lat: Math.abs(lat), dir, along };
  };
  let f = frame();
  const bad = (error: string): RampShape => ({ at: { ...at, x: p.x, z: p.z }, ctrl: { x: p.x, z: p.z }, error });
  if (f.lat < ROAD_TYPES[f.seg.type].halfWidth + 6) return bad('Take the ramp further out from the highway');
  const need = Math.max(MIN_TAPER, f.lat * 1.2);
  // Twice, so the second pass settles on a curving highway.
  for (let pass = 0; pass < 2; pass++) {
    // Metres to slide the junction forwards along the carriageway.
    const slide = off ? Math.min(0, f.along - need) : Math.max(0, f.along + need);
    if (Math.abs(slide) < 0.5) break;
    if (Math.abs(slide) > MAX_SLIDE) return bad(off ? 'Traffic leaves a highway going forwards: end the ramp further ahead' : 'Traffic joins a highway going forwards: start the ramp further back');
    const moved = walkHighway(net, at, Math.abs(slide), slide * f.dir > 0);
    if (!moved) return bad('Not enough highway here for a ramp');
    at = moved.at;
    f = frame();
  }
  pointAt(net.getSegment(at.segId).poly, at.s, p);
  const k = f.along * f.dir;
  return { at: { ...at, x: p.x, z: p.z }, ctrl: { x: p.x + p.tx * k, z: p.z + p.tz * k } };
}
