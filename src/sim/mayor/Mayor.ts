import { type OBB, obbIntersects } from '../../core/geom2d';
import { clamp } from '../../core/math';
import { Rng } from '../../core/rng';
import { capacityFor, type ZonedStyle } from '../buildings/Archetypes';
import { newBuilding, type Building } from '../buildings/Buildings';
import { lotFrame } from '../buildings/Spawner';
import type { City } from '../City';
import { DAYS_PER_MONTH, ZONE_DEPTH } from '../constants';
import { compileConcept } from '../design/Concept';
import { IDEAS } from '../design/Ideas';
import { hashStr } from '../research/Generate';
import { ROAD_TYPES } from '../roads/RoadTypes';
import { powerUse, waterUse } from '../services/ServiceTypes';
import { shared } from '../shared';
import { FEATURE_BY_ID, type Movement } from '../style/Movements';
import { BuildingState, Zone } from '../types';
import { COMPANIES, COMPANY_BY_ID, type Company, companyFor, type Scheme, type Terms, termsFor, type Trade } from './Companies';

/**
 * The mayor's dealings with developers. Developers watch demand and free zoned land,
 * holds a lot and brings three schemes. The mayor approves, haggles or turns them down,
 * and the company remembers. An approved scheme is built in the city over a few months.
 * A project is a proposal in a later state.
 */

export interface Design {
  name: string;
  style: ZonedStyle;
  typeId: string;
  w: number;
  d: number;
  floors: number;
  level: number;
  seed: number;
  look: Movement;
  jobs: number;
  households: number;
  /** What the developer puts into building it. */
  cost: number;
  months: number;
  districtStyle?: boolean;
}

export type ProposalState = 'open' | 'building' | 'done' | 'rejected' | 'withdrawn' | 'expired';

export interface Proposal {
  id: number;
  company: string;
  trade: Trade;
  state: ProposalState;
  day: number;
  expires: number;
  /** Front-centre of the held lot, its bearing, and the largest scheme's size. */
  site: { fx: number; fz: number; angle: number; y: number; w: number; d: number; zone: Zone };
  street: string;
  designs: Design[];
  /** The city's share of each scheme's cost. */
  rate: number;
  changed?: 'lower' | 'style';
  negotiated?: 'accepted' | 'countered';
  postponed?: boolean;
  chosen?: number;
  buildingId?: number;
  /** Construction stage last announced. */
  stage: number;
  finished?: number;
}

export interface MemoryNote {
  day: number;
  text: string;
  delta: number;
}

export type Priority = 'any' | 'commercial' | 'office' | 'residential' | 'none';

/** How one company and City Hall stand. */
export interface Relation {
  standing: number;
  /** Proposals turned down in a row. */
  rejections: number;
  nextVisit: number;
  memory: MemoryNote[];
}

export type Decision = 'approve' | 'lower' | 'style' | 'negotiate' | 'postpone' | 'reject';

export interface DecisionResult {
  ok: boolean;
  error?: string;
  /** What the developer's representative says back. */
  reply?: string;
}

export interface MayorSave {
  v: 1;
  priority: Priority;
  sworn?: boolean;
  nextId: number;
  relations: [string, Relation][];
  proposals: Proposal[];
}

/** Where each stage of construction begins (share of the build time). */
export const STAGES = [
  { from: 0, label: 'Clearing the site' },
  { from: 0.12, label: 'Foundations' },
  { from: 0.25, label: 'Structural frame' },
  { from: 0.6, label: 'Exterior' },
  { from: 0.95, label: 'Fitting out' },
] as const;

export function stageOf(progress: number): number {
  let i = 0;
  while (i + 1 < STAGES.length && progress >= STAGES[i + 1].from) i++;
  return i;
}

const ANSWER_DAYS = 90;
const FIRST_DAY = 10;
const MIN_POPULATION = 100;
const DEMAND_NEEDED = 25;
const SITE_TRIES = 80;
const ZONES: Record<Trade, Zone[]> = { commercial: [Zone.Commercial, Zone.CommercialHigh], office: [Zone.Office], residential: [Zone.ResMed, Zone.ResHigh] };
const TRADES: Trade[] = ['commercial', 'office', 'residential'];

export class Mayor {
  priority: Priority = 'any';
  /** False until a new city's mayor has signed in at City Hall. */
  sworn = false;
  private relations = new Map<string, Relation>();
  proposals: Proposal[] = [];
  version = 0;
  private nextId = 1;
  private lastDay = 0;

  constructor(private city: City) {}

  relation(company: string): Relation {
    let r = this.relations.get(company);
    if (!r) this.relations.set(company, (r = { standing: 0, rejections: 0, nextVisit: FIRST_DAY, memory: [] }));
    return r;
  }

  terms(company: string): Terms {
    return termsFor(this.relation(company).standing);
  }

  private busy(company: string): boolean {
    return this.projects.filter((p) => p.company === company).length >= this.terms(company).capacity;
  }

  get open(): Proposal | undefined {
    return this.proposals.find((p) => p.state === 'open');
  }

  get projects(): Proposal[] {
    return this.proposals.filter((p) => p.state === 'building');
  }

  projectOf(buildingId: number): Proposal | undefined {
    return this.proposals.find((p) => p.buildingId === buildingId);
  }

  /** True where a lot is being held for an unanswered proposal. */
  holds(o: OBB): boolean {
    const p = this.open;
    return !!p && obbIntersects(o, lotBox(p.site, p.site.w, p.site.d), -0.3);
  }

  /** The city's share of a scheme at today's terms. */
  contribution(p: Proposal, slot: number): number {
    return Math.round((p.designs[slot].cost * p.rate) / 500) * 500;
  }

  /** What approving a scheme would add to the city. */
  effects(p: Proposal, slot: number): { jobs: number; households: number; tax: number; power: number; water: number; short: string[] } {
    const d = p.designs[slot];
    const lv = this.city.landValue.at(p.site.fx, p.site.fz);
    const fake = { state: BuildingState.Active, kind: 'zoned', zone: p.site.zone, level: d.level, workers: d.jobs, households: d.households, hhCap: d.households, residents: Math.round(d.households * 2.4), efficiency: 1 } as Building;
    const power = powerUse(d.households, d.jobs), water = waterUse(d.households, d.jobs);
    const hit = this.road(p.site);
    const comp = hit ? this.city.componentOfSegment(hit.seg.id) : -1;
    const short: string[] = [];
    if (this.city.utilities.available('power', comp) < power) short.push('power');
    if (this.city.utilities.available('water', comp) < water) short.push('water');
    return { jobs: d.jobs, households: d.households, tax: Math.round(this.city.economy.buildingTax(fake, lv)), power, water, short };
  }

  /** Why a developer has or hasn't come knocking. */
  status(company: Company): string {
    const day = this.city.clock.day;
    const terms = this.terms(company.id);
    const r = this.relation(company.id);
    if (this.open?.company === company.id) return 'Waiting for your answer.';
    if (this.priority === 'none') return 'You asked developers to hold off.';
    if (this.priority !== 'any' && !company.trades.includes(this.priority)) return 'Not invited under your priority.';
    if (!terms.capacity) return 'Not dealing with City Hall for now.';
    if (this.busy(company.id)) return 'Busy building.';
    if (day < r.nextVisit) return `Next visit in about ${Math.ceil((r.nextVisit - day) / DAYS_PER_MONTH)} mo.`;
    if (this.city.stats.population < MIN_POPULATION) return `Watching for ${MIN_POPULATION} residents.`;
    const trades = this.trades().filter((t) => company.trades.includes(t));
    if (!trades.length) return 'Waiting for more demand.';
    const big = company.schemes[trades[0]]![2];
    return `Needs a free ${big.w} × ${big.d} m lot zoned for ${trades[0] === 'residential' ? 'medium or dense housing' : trades[0] === 'office' ? 'offices' : 'commerce'}.`;
  }

  // ── Time ──────────────────────────────────────────────────────────────────

  tick(): void {
    const day = this.city.clock.day;
    if (day !== this.lastDay) {
      this.lastDay = day;
      // Goodwill lost comes back slowly.
      if (day % 10 === 0) for (const r of this.relations.values()) if (r.standing < 0) r.standing++;
    }
    for (const p of this.proposals) if (p.state === 'building') this.watch(p);
    const p = this.open;
    if (p) {
      if (!this.lotFree(p)) this.close(p, 'withdrawn', -10, `Lost the lot on ${p.street}`);
      else if (day >= p.expires) this.close(p, 'expired', -8, `No answer on ${p.street}`);
      return;
    }
    if (this.priority === 'none' || day < FIRST_DAY || this.city.stats.population < MIN_POPULATION) return;
    for (const trade of this.trades()) {
      const id = companyFor(trade).id;
      if (day >= this.relation(id).nextVisit && !this.busy(id) && this.propose(trade)) return;
    }
  }

  /** Trades with enough demand to be worth a visit, keenest first. */
  private trades(): Trade[] {
    const dv = this.city.demand.value;
    return TRADES
      .filter((t) => (this.priority === 'any' || this.priority === t) && dv[t] >= DEMAND_NEEDED)
      .sort((a, b) => dv[b] - dv[a]);
  }

  private watch(p: Proposal): void {
    const b = this.city.buildings.get(p.buildingId!);
    if (!b) return;
    const d = p.designs[p.chosen!];
    if (b.progress >= 1) {
      p.state = 'done';
      p.finished = this.city.clock.day;
      this.remember(p.company, 10, `Opened ${d.name}`);
      this.city.emitNotice({ severity: 'good', icon: 'build', title: `${d.name} is open`, text: `${COMPANY_BY_ID.get(p.company)!.name} finished on ${p.street}.`, x: b.cx, z: b.cz });
      this.city.news.file(`project-${p.id}`, 45, 'good', `${d.name} opens on ${p.street}`, `${COMPANY_BY_ID.get(p.company)!.name} has handed over the ${d.floors}-storey scheme the mayor approved: room for ${d.households ? `${d.households} households` : `${d.jobs} jobs`}.`, { x: b.cx, z: b.cz });
      return;
    }
    const stage = stageOf(b.progress);
    if (stage <= p.stage) return;
    p.stage = stage;
    this.version++;
    if (stage === 2 || stage === 3) this.city.emitNotice({ severity: 'info', icon: 'build', title: `${d.name}: ${STAGES[stage].label.toLowerCase()}`, text: `On ${p.street}.`, x: b.cx, z: b.cz });
  }

  // ── Proposals ─────────────────────────────────────────────────────────────

  /** Holds a lot and puts three schemes to the mayor. False when there is nowhere to build. */
  propose(trade: Trade): boolean {
    const company = companyFor(trade);
    const schemes = company.schemes[trade]!;
    const rng = new Rng(hashStr(this.city.seed, 'mayor', this.city.clock.tick, trade));
    const site = this.findSite(trade, Math.max(...schemes.map((s) => s.w)), Math.max(...schemes.map((s) => s.d)), rng);
    if (!site) return false;
    const terms = this.terms(company.id);
    const day = this.city.clock.day;
    const tax = this.city.economy.taxes[trade];
    const hit = this.road(site)!;
    const p: Proposal = {
      id: this.nextId++, company: company.id, trade, state: 'open', day, expires: day + ANSWER_DAYS, site,
      street: hit.seg.name || 'an unnamed road',
      // Higher taxes make the developer ask the city for more.
      rate: (company.share + Math.max(0, tax - 9) * 0.01) * terms.price,
      designs: [], stage: 0,
    };
    const district = this.districtStyle(site);
    p.designs = schemes.map((s, i) => this.draw(p, s, i, terms.ambition, i === 1 ? district : undefined, rng));
    this.proposals.push(p);
    this.trim();
    this.version++;
    this.city.emitNotice({ severity: 'info', icon: 'build', title: `${company.name} requests a meeting`, text: `Three schemes for ${p.street}.`, x: site.fx, z: site.fz, quiet: true });
    this.city.events.emit('mayor', { type: 'proposal', id: p.id });
    return true;
  }

  private draw(p: Proposal, s: Scheme, i: number, ambition: number, district: Movement | undefined, rng: Rng): Design {
    const city = this.city;
    let floors = Math.max(1, Math.round(s.floors * ambition));
    if (s.style === 'shop') floors = Math.min(2, floors);
    floors = Math.min(floors, city.spawner.maxFloorsAt(p.site.fx, p.site.fz));
    const level = ambition < 1 ? Math.min(2, s.level) : s.level;
    let look: Movement;
    if (district) look = structuredClone(district);
    else {
      const base = city.style.blend()[0]?.movement ?? city.style.movements[0];
      look = compileConcept({ text: s.text, added: [], removed: [] }, { civSeed: city.research.civSeed, day: city.clock.day, known: new Set(IDEAS.map((x) => x.id)), base }).look;
      // Each visit's schemes come in their own shade.
      const k = (p.id + i) % look.wallColors.length;
      look.wallColors = [...look.wallColors.slice(k), ...look.wallColors.slice(0, k)];
      look.name = s.name;
    }
    const design: Design = { name: s.name, style: s.style, typeId: s.typeId, w: s.w, d: s.d, floors, level, seed: Math.floor(rng.next() * 0x7fffffff), look, jobs: 0, households: 0, cost: 0, months: 0, ...(district ? { districtStyle: true } : {}) };
    price(design);
    return design;
  }

  private districtStyle(site: Proposal['site']): Movement | undefined {
    const id = this.city.districts.list.get(this.city.districts.at(site.fx, site.fz))?.style;
    return id === undefined ? undefined : this.city.style.get(id);
  }

  private findSite(trade: Trade, w: number, d: number, rng: Rng): Proposal['site'] | null {
    const city = this.city;
    const lists = city.zones.zoneLists();
    for (const zone of ZONES[trade]) {
      const list = lists[zone];
      for (let a = 0; list?.length && a < SITE_TRIES; a++) {
        const cell = list[Math.floor(rng.next() * list.length)];
        if (city.zones.occupant[cell]) continue;
        const c = city.zones.cellCenter(cell);
        const hit = city.roads.nearestSegment(c.x, c.z, ZONE_DEPTH + 20, (s) => ROAD_TYPES[s.type].zoning && !s.elevated && !s.ring);
        if (!hit || !city.isConnectedToOutside(hit.seg.id)) continue;
        const comp = city.componentOfSegment(hit.seg.id);
        if (city.utilities.available('power', comp) <= 0.01 || city.utilities.available('water', comp) <= 1) continue;
        const s = city.spawner.packPosition(hit.seg, hit.proj.side, hit.proj.s, w);
        if (s === null) continue;
        const f = lotFrame(city.terrain, hit.seg, s, hit.proj.side, w, d);
        if (!city.spawner.checkLot(f, zone).ok) continue;
        const sin = Math.sin(f.obb.angle), cos = Math.cos(f.obb.angle);
        return { fx: f.obb.cx + sin * (d / 2), fz: f.obb.cz - cos * (d / 2), angle: f.obb.angle, y: f.y, w, d, zone };
      }
    }
    return null;
  }

  private road(site: Proposal['site']) {
    return this.city.roads.nearestSegment(site.fx, site.fz, 30, (s) => ROAD_TYPES[s.type].zoning && !s.elevated);
  }

  private lotFree(p: Proposal): boolean {
    const { site } = p;
    if (!this.road(site)) return false;
    return this.city.spawner.checkLot({ obb: lotBox(site, site.w, site.d), y: site.y } as Parameters<City['spawner']['checkLot']>[0], site.zone, true).ok;
  }

  // ── Decisions ─────────────────────────────────────────────────────────────

  decide(id: number, decision: Decision, slot = 0): DecisionResult {
    const p = this.open;
    if (!p || p.id !== id) return { ok: false, error: 'That proposal is no longer open' };
    switch (decision) {
      case 'approve':
        return this.approve(p, slot);
      case 'lower':
      case 'style':
        return this.change(p, decision, slot);
      case 'negotiate':
        return this.negotiate(p);
      case 'postpone':
        if (p.postponed) return { ok: false, error: 'Already postponed once' };
        p.postponed = true;
        p.expires += 60;
        p.rate *= 1.1;
        this.remember(p.company, -3, `Kept waiting on ${p.street}`);
        return { ok: true, reply: 'We can wait, but prices will not. Our terms are up 10%.' };
      case 'reject': {
        const r = this.relation(p.company);
        const penalty = Math.round((12 + 6 * r.rejections) * COMPANY_BY_ID.get(p.company)!.grudge);
        r.rejections++;
        this.close(p, 'rejected', -penalty, `Turned down on ${p.street}`);
        return { ok: true, reply: r.standing <= -40 ? 'We will take our money to another city.' : r.rejections > 1 ? 'Again. Our board is losing patience.' : 'Disappointing. We will be careful what we bring next.' };
      }
    }
  }

  /** `pick` is one more than the id of the city style the mayor chose; 0 leaves it to the district. */
  private change(p: Proposal, kind: 'lower' | 'style', pick = 0): DecisionResult {
    if (p.changed) return { ok: false, error: 'They will only redraw once' };
    p.changed = kind;
    const delay = p.negotiated === 'countered' ? 2 : 1;
    if (kind === 'style') {
      const look = this.city.style.get(pick - 1) ?? this.districtStyle(p.site) ?? this.city.style.blend()[0]?.movement ?? this.city.style.movements[0];
      for (const d of p.designs) {
        d.look = structuredClone(look);
        d.districtStyle = true;
        price(d);
        d.months += delay;
      }
      // Redrawing is paid for by the city.
      p.rate *= 1.15;
    } else {
      for (const d of p.designs) {
        d.floors = Math.max(1, Math.round(d.floors * 0.65));
        price(d);
        d.months += delay;
      }
    }
    this.remember(p.company, kind === 'lower' ? -4 : -3, kind === 'lower' ? 'Asked to build lower' : 'Asked to redraw');
    return { ok: true, reply: kind === 'lower' ? 'Lower it is. Smaller, and a month lost to redrawing.' : 'We will redraw. It costs a month, and you share the fee.' };
  }

  /** How likely they are to walk if pushed on price. */
  walkRisk(): number {
    const p = this.open;
    if (!p) return 0;
    return clamp(0.18 - this.relation(p.company).standing / 250 + COMPANY_BY_ID.get(p.company)!.nerve + (p.changed ? 0.12 : 0), 0.03, 0.6);
  }

  private negotiate(p: Proposal): DecisionResult {
    if (p.negotiated) return { ok: false, error: 'Their offer is final' };
    const walk = this.walkRisk();
    const accept = clamp(0.4 + this.relation(p.company).standing / 150, 0.1, 0.85);
    const roll = hashStr(this.city.seed, 'haggle', p.id, p.day) / 4294967296;
    if (roll < walk) {
      this.close(p, 'withdrawn', -15, `Pushed too hard on ${p.street}`);
      return { ok: true, reply: 'That is not a deal we can sign. We are withdrawing.' };
    }
    if (roll < walk + accept) {
      p.negotiated = 'accepted';
      p.rate *= 0.6;
      this.remember(p.company, -4, 'Drove a hard bargain');
      return { ok: true, reply: 'Agreed. The city pays 40% less, and we will remember it.' };
    }
    p.negotiated = 'countered';
    p.rate *= 0.85;
    for (const d of p.designs) d.months++;
    this.remember(p.company, -6, 'Haggled over the price');
    return { ok: true, reply: 'We can meet you partway: 15% off, but we need another month.' };
  }

  private approve(p: Proposal, slot: number): DecisionResult {
    const city = this.city;
    const d = p.designs[slot];
    if (!d) return { ok: false, error: 'No such scheme' };
    const hit = this.road(p.site);
    if (!hit || !this.lotFree(p)) {
      this.close(p, 'withdrawn', -10, `Lost the lot on ${p.street}`);
      return { ok: false, error: 'The lot is no longer free' };
    }
    const cost = this.contribution(p, slot);
    if (!city.economy.spend(cost, 'Construction')) return { ok: false, error: 'Not enough money' };
    const movement = this.movementFor(d.look);
    const box = lotBox(p.site, d.w, d.d);
    const b = newBuilding({
      kind: 'zoned', typeId: d.typeId, style: d.style, zone: p.site.zone,
      cx: box.cx, cz: box.cz, angle: box.angle, hw: box.hw, hd: box.hd, y: p.site.y,
      seed: d.seed, floors: d.floors, level: d.level, hhCap: d.households, buildDays: d.months * DAYS_PER_MONTH,
      segId: hit.seg.id, segS: hit.proj.s, side: hit.proj.side, jobs: d.jobs,
      landValue: city.landValue.at(box.cx, box.cz),
    });
    // Before the building exists, so its own lot is no longer held.
    p.state = 'building';
    p.chosen = slot;
    city.addBuilding(b);
    // The approved drawings, whatever the city's blend or its combos would have made of the lot.
    b.movement = movement;
    b.jobs = d.jobs;
    city.style.pinned.add(b.id);
    p.buildingId = b.id;
    city.recomputeUtilities();
    city.events.emit('built', { x: b.cx, z: b.cz, kind: 'service' });
    const r = this.relation(p.company);
    r.rejections = 0;
    r.nextVisit = city.clock.day + termsFor(r.standing).gap;
    this.remember(p.company, p.changed || p.negotiated ? 4 : 8, `Approved ${d.name}`);
    city.news.file(`approval-${p.id}`, 40, 'good', `Mayor approves ${d.name}`, `${COMPANY_BY_ID.get(p.company)!.name} breaks ground on ${p.street}. The city puts in $${cost.toLocaleString('en-US')}.`, { x: b.cx, z: b.cz });
    return { ok: true, reply: `Thank you. Crews are on site, and we expect to hand over in ${d.months} months.` };
  }

  /** The city style a scheme is built in: saved once, then reused. */
  private movementFor(look: Movement): number {
    const style = this.city.style;
    if (style.movements[look.id]?.name === look.name) return look.id;
    const same = style.movements.find((m) => m.name === look.name && m.wall === look.wall && m.wallColors[0] === look.wallColors[0]);
    if (same) return same.id;
    return style.save(look)!.id;
  }

  // ── Memory ────────────────────────────────────────────────────────────────

  private remember(company: string, delta: number, text: string): void {
    const r = this.relation(company);
    r.standing = clamp(r.standing + delta, -100, 100);
    r.memory.unshift({ day: this.city.clock.day, text, delta });
    r.memory.length = Math.min(r.memory.length, 8);
    this.version++;
  }

  private close(p: Proposal, state: ProposalState, delta: number, why: string): void {
    p.state = state;
    this.remember(p.company, delta, why);
    const r = this.relation(p.company);
    r.nextVisit = this.city.clock.day + termsFor(r.standing).gap;
    this.city.events.emit('mayor', { type: 'closed', id: p.id });
  }

  onBuildingRemoved(id: number, reason: string): void {
    const p = this.projectOf(id);
    if (!p || (p.state !== 'building' && p.state !== 'done')) return;
    const recent = p.state === 'building' || this.city.clock.day - p.finished! < 360;
    const blamed = reason === 'bulldoze' || reason === 'replace' || reason === 'road' || reason === 'rezone';
    p.state = 'withdrawn';
    p.buildingId = undefined;
    if (recent && blamed) this.remember(p.company, -30, `Demolished our project on ${p.street}`);
    this.version++;
  }

  private trim(): void {
    while (this.proposals.length > 12) {
      const i = this.proposals.findIndex((p) => p.state !== 'open' && p.state !== 'building' && p.state !== 'done');
      if (i < 0) return;
      this.proposals.splice(i, 1);
    }
  }

  setPriority(priority: Priority): void {
    this.priority = priority;
    this.version++;
  }

  serialize(): MayorSave {
    return structuredClone({ v: 1 as const, priority: this.priority, sworn: this.sworn, nextId: this.nextId, relations: [...this.relations], proposals: this.proposals });
  }

  load(data: MayorSave | undefined): void {
    this.lastDay = this.city.clock.day;
    if (!data) {
      this.sworn = true;
      // Older cities: nobody calls the moment they are opened.
      for (const c of COMPANIES) this.relation(c.id).nextVisit = this.city.clock.day + 5;
      return;
    }
    const d = structuredClone(data);
    this.priority = d.priority;
    this.sworn = d.sworn ?? true;
    this.nextId = d.nextId;
    this.relations = new Map(d.relations ?? []);
    // Saves from before there was a second developer.
    this.proposals = d.proposals.map((p) => ({ ...p, company: p.company ?? 'northbank', designs: p.designs.map((x) => ({ ...x, households: x.households ?? 0 })) }));
    this.version++;
  }
}

/** The lot of a `w` × `d` scheme sharing the site's frontage. */
export function lotBox(site: { fx: number; fz: number; angle: number }, w: number, d: number): OBB {
  return { cx: site.fx - Math.sin(site.angle) * (d / 2), cz: site.fz + Math.cos(site.angle) * (d / 2), angle: site.angle, hw: w / 2, hd: d / 2 };
}

/** Jobs or homes, the developer's spend and the build time, from a scheme's size. */
function price(d: Design): void {
  const cap = capacityFor(d.style, d.w, d.d, d.floors, d.level);
  // The shop figure ignores frontage; a wide arcade holds more.
  d.jobs = d.style === 'shop' ? Math.round((cap.jobs * d.w) / 20) : cap.jobs;
  d.households = cap.households;
  const fit = [0, 0.85, 1, 1.4][d.level];
  const extras = 1 + 0.08 * d.look.features.filter((f) => FEATURE_BY_ID.has(f)).length;
  d.cost = Math.round(((12_000 + d.jobs * 900 + d.households * 700) * fit * extras * 1.15) / 500) * 500;
  d.months = clamp(Math.round(2 + d.floors * 0.25 + (d.w * d.d) / 800), 3, 8);
}

export const mayorDecide = shared('mayorDecide', (city: City, id: number, decision: Decision, slot: number) => city.mayor.decide(id, decision, slot));
export const mayorSwearIn = shared('mayorSwearIn', (city: City) => {
  city.mayor.sworn = true;
  city.mayor.version++;
});
export const mayorPriority = shared('mayorPriority', (city: City, priority: Priority) => city.mayor.setPriority(priority));
