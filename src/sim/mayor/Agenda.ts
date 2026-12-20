import { formatInt, formatMoney } from '../../core/math';
import type { City } from '../City';
import { placeService, previewPlacement } from '../CityCommands';
import { GROUP_BY_ID } from '../design/Tastes';
import { cityCentre, describePlace } from '../research/Briefs';
import { isFreeway, ROAD_TYPES } from '../roads/RoadTypes';
import { SERVICE_BY_ID } from '../services/ServiceTypes';
import { BuildingState, isResidential, Problem, Zone } from '../types';
import { COMPANY_BY_ID } from './Companies';

/**
 * Everything waiting on the mayor, read from the systems that already own it:
 * developers, petitions, street requests, scientists and City Works.
 */

export const WORKS = { name: 'City Works', rep: 'Priya Raman', role: 'Chief Engineer', about: 'Power, water and sewage. Blunt, and only calls when the numbers do.' };

export const CLERK = { name: 'Town Clerk', rep: 'Sam Ortiz' };

export type UtilityKind = 'power' | 'water' | 'sewage';
export const UTILITIES: Record<UtilityKind, { label: string; unit: string; fix: string }> = {
  power: { label: 'Power', unit: 'MW', fix: 'wind_turbine' },
  water: { label: 'Water', unit: 'm³', fix: 'water_tower' },
  sewage: { label: 'Sewage', unit: 'm³', fix: 'septic_tank' },
};

export interface Matter {
  kind: 'meeting' | 'petition' | 'bike' | 'research' | 'works' | 'request' | 'zoning' | 'budget' | 'road' | 'empty';
  /** The proposal, petition, request or centre it is about. */
  id?: number;
  utility?: UtilityKind;
  /** The service residents are asking for. */
  service?: string;
  zone?: Zone;
  from: string;
  title: string;
  note: string;
  urgent: boolean;
  x?: number;
  z?: number;
}

/** City Works' warning for one utility, or null while there is room to spare. */
export function worksWarning(city: City, kind: UtilityKind): { title: string; short: boolean } | null {
  const { production, consumption, shortfall } = city.utilities.totals[kind];
  const u = UTILITIES[kind];
  // Already being dealt with: don't ask the mayor to pay twice.
  for (const b of city.buildings.all.values()) if (b.progress < 1 && b.kind === 'service' && SERVICE_BY_ID.get(b.typeId)?.kind === kind) return null;
  if (shortfall > 0.05) return { title: `${u.label}: ${formatInt(Math.ceil(shortfall))} ${u.unit} short`, short: true };
  if (!city.roads.segments.size || (production > 0 && consumption < production * 0.85)) return null;
  if (production <= 0) return consumption > 0 || city.stats.population > 0 || ZONING.some((z) => z.zones.some((zone) => city.zones.countZoned(zone) > 0)) ? { title: `No ${u.label.toLowerCase()} supply`, short: true } : null;
  return { title: `${u.label} nearly at capacity`, short: false };
}

/** A lot beside one of the city's streets where a service fits, nearest the centre first. */
export function findSite(city: City, typeId: string, c = cityCentre(city)): { x: number; z: number } | null {
  const st = SERVICE_BY_ID.get(typeId)!;
  const segs = [...city.roads.segments.values()].sort((a, b) => Math.hypot(a.cx - c.x, a.cz - c.z) - Math.hypot(b.cx - c.x, b.cz - c.z));
  for (const s of segs) {
    const { pts, count } = s.poly;
    for (const t of [0.5, 0.25, 0.75]) {
      const i = clampIndex(Math.floor((count - 1) * t), count);
      const x = pts[i * 2], z = pts[i * 2 + 1];
      const dx = pts[i * 2 + 2] - x, dz = pts[i * 2 + 3] - z;
      const len = Math.hypot(dx, dz) || 1;
      const off = ROAD_TYPES[s.type].halfWidth + Math.max(st.w, st.d) / 2 + 2;
      for (const side of [1, -1]) {
        const at = { x: x - (dz / len) * off * side, z: z + (dx / len) * off * side };
        if (previewPlacement(city, typeId, at.x, at.z).valid) return at;
      }
    }
  }
  return null;
}

const clampIndex = (i: number, count: number) => Math.max(0, Math.min(count - 2, i));

/** The mayor orders City Works' standard fix: found a lot and build it. */
export function orderWorks(city: City, kind: UtilityKind): { ok: boolean; error?: string; x?: number; z?: number } {
  const id = UTILITIES[kind].fix;
  const at = findSite(city, id);
  if (!at) return { ok: false, error: 'No room beside a street. Place one yourself.' };
  // In co-op the order goes to the host and there is nothing to report yet.
  const r = placeService(city, id, at.x, at.z) as ReturnType<typeof placeService> | undefined;
  return { ok: r?.ok ?? true, error: r?.error, ...at };
}

const WANTS = [
  { kind: 'health', service: 'clinic', title: 'a clinic' },
  { kind: 'education', service: 'elementary_school', title: 'a school' },
  { kind: 'fire', service: 'fire_station', title: 'a fire station' },
  { kind: 'police', service: 'police_station', title: 'a police station' },
  { kind: 'park', service: 'pocket_park', title: 'a park' },
] as const;

/** What residents want built, most needed first: where the most homes go without, and a spot among them. */
export function constructionRequests(city: City): { service: string; title: string; share: number; x: number; z: number }[] {
  // A small town only asks once it is unhappy.
  const { population, happiness } = city.stats;
  if (population < 100 && !(population > 0 && happiness < 45)) return [];
  const homes = [...city.buildings.all.values()].filter((b) => b.kind === 'zoned' && isResidential(b.zone) && b.state === BuildingState.Active);
  const out = [];
  for (const w of WANTS) {
    if (city.peakPopulation < SERVICE_BY_ID.get(w.service)!.unlockPopulation) continue;
    // One already on the way is the answer.
    if ([...city.buildings.all.values()].some((b) => b.progress < 1 && b.kind === 'service' && SERVICE_BY_ID.get(b.typeId)?.kind === w.kind)) continue;
    const without = homes.filter((b) => city.coverage.at(w.kind, b.cx, b.cz) < 0.2);
    const share = without.length / (homes.length || 1);
    if (share < 0.3) continue;
    // The home with the most unserved neighbours.
    const near = (h: (typeof homes)[number]) => without.filter((o) => Math.hypot(o.cx - h.cx, o.cz - h.cz) < 200).length;
    const spot = without.filter((_, i) => i % Math.ceil(without.length / 40) === 0).sort((a, b) => near(b) - near(a))[0];
    out.push({ service: w.service, title: w.title, share, x: spot.cx, z: spot.cz });
  }
  return out.sort((a, b) => b.share - a.share).slice(0, 3);
}

/** The mayor grants a request: built beside the street nearest to where it is needed. */
export function grantRequest(city: City, service: string, at: { x: number; z: number }): { ok: boolean; error?: string } {
  const site = findSite(city, service, at);
  if (!site) return { ok: false, error: 'No room beside a street. Place one yourself.' };
  const r = placeService(city, service, site.x, site.z) as ReturnType<typeof placeService> | undefined;
  return { ok: r?.ok ?? true, error: r?.error };
}

const ZONING: { demand: 'residential' | 'commercial' | 'industrial' | 'office'; zones: Zone[]; title: string }[] = [
  { demand: 'residential', zones: [Zone.ResLow, Zone.ResMed, Zone.ResHigh], title: 'People want homes' },
  { demand: 'commercial', zones: [Zone.Commercial, Zone.CommercialHigh], title: 'Traders want premises' },
  { demand: 'industrial', zones: [Zone.Industrial, Zone.IndustrialLight], title: 'Industry wants land' },
  { demand: 'office', zones: [Zone.Office], title: 'Firms want offices' },
];

export function agenda(city: City): Matter[] {
  const out: Matter[] = [];
  const day = city.clock.day;
  const p = city.mayor.open;
  if (p) {
    const c = COMPANY_BY_ID.get(p.company)!;
    out.push({ kind: 'meeting', id: p.id, from: c.name, title: `${c.rep} asks to meet`, note: `${p.street} · ${Math.max(0, p.expires - day)} days`, urgent: true, x: p.site.fx, z: p.site.fz });
  }
  for (const k of Object.keys(UTILITIES) as UtilityKind[]) {
    const w = worksWarning(city, k);
    const fix = SERVICE_BY_ID.get(UTILITIES[k].fix)!;
    if (w) out.push({ kind: 'works', utility: k, from: WORKS.name, title: w.title, note: `${fix.name} · ${formatMoney(fix.cost)}`, urgent: w.short });
  }
  for (const q of city.people.petitions) {
    if (q.state !== 'open') continue;
    out.push({ kind: 'petition', id: q.id, from: GROUP_BY_ID.get(q.group)!.name, title: q.text, note: `${Math.max(0, 30 - (day - q.day))} days`, urgent: true });
  }
  for (const r of city.bikeRequests.open) {
    const seg = city.roads.segments.get(r.segId);
    if (!seg) continue;
    const mid = Math.floor(seg.poly.count / 2) * 2;
    out.push({ kind: 'bike', id: r.id, from: `Residents of ${r.street}`, title: 'Bike lanes, please', note: formatMoney(city.bikeRequests.costOf(r)), urgent: r.asks > 1, x: seg.poly.pts[mid], z: seg.poly.pts[mid + 1] });
  }
  for (const c of city.research.centers.values()) {
    if (c.active?.pending) out.push({ kind: 'research', id: c.id, from: 'Your scientists', title: c.active.pending.prompt, note: 'Research decision', urgent: false });
  }
  constructionRequests(city).forEach((r, i) => {
    out.push({ kind: 'request', service: r.service, from: `Residents, ${describePlace(city, r.x, r.z)}`, title: `We need ${r.title}`, note: `${i ? '' : 'Needed most · '}${Math.round(r.share * 100)}% of homes without · ${formatMoney(SERVICE_BY_ID.get(r.service)!.cost)}`, urgent: r.share > 0.7, x: r.x, z: r.z });
  });
  const streets = [...city.roads.segments.values()].some((s) => !isFreeway(s.type));
  if (!streets) out.push({ kind: 'road', from: `${CLERK.rep}, ${CLERK.name}`, title: '“We need a first street.”', note: 'Draw it from the highway', urgent: true });
  complaints(city, out);
  for (const z of streets ? ZONING : []) {
    if (city.demand.value[z.demand] < 50) continue;
    if (z.zones.reduce((n, zone) => n + city.zones.countFree(zone), 0) >= 20) continue;
    out.push({ kind: 'zoning', zone: z.zones[0], from: 'Planning Office', title: z.title, note: 'No zoned land left', urgent: false });
  }
  const net = sum(city.economy.projection.income) - sum(city.economy.projection.expense);
  if (!city.economy.unlimited && (city.economy.money < 0 || net < 0)) {
    out.push({ kind: 'budget', from: 'Treasurer', title: city.economy.money < 0 ? 'The city is in debt' : 'Spending exceeds income', note: `${formatMoney(net)} / month`, urgent: city.economy.money < 0 });
  }
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

/** What residents and the clerk bring in when something has gone wrong. */
function complaints(city: City, out: Matter[]): void {
  const all = [...city.buildings.all.values()];
  const rubbish = all.filter((b) => b.problems & Problem.Garbage);
  const collecting = all.some((b) => b.progress < 1 && b.kind === 'service' && SERVICE_BY_ID.get(b.typeId)?.kind === 'garbage');
  if (rubbish.length && !collecting) {
    const at = rubbish[0];
    out.push({ kind: 'request', service: 'landfill', from: `Residents, ${describePlace(city, at.cx, at.cz)}`, title: '“Nobody collects our rubbish.”', note: `${rubbish.length} affected · Landfill ${formatMoney(SERVICE_BY_ID.get('landfill')!.cost)}`, urgent: true, x: at.cx, z: at.cz });
  }
  const empty = all.filter((b) => b.state === BuildingState.Abandoned);
  if (empty.length) {
    out.push({ kind: 'empty', from: `${CLERK.rep}, ${CLERK.name}`, title: '“People are leaving.”', note: `${empty.length} building${empty.length > 1 ? 's' : ''} abandoned`, urgent: true, x: empty[0].cx, z: empty[0].cz });
  }
  const { population, happiness, unemployment } = city.stats;
  if (population <= 0) return;
  if (unemployment > 0.1) out.push({ kind: 'zoning', zone: Zone.Commercial, from: 'Residents', title: '“There is no work here.”', note: `${Math.round(unemployment * 100)}% jobless`, urgent: unemployment > 0.2 });
  if (happiness < 45) out.push({ kind: 'empty', from: 'Residents', title: '“We are not happy here.”', note: `${Math.round(happiness)}% happy`, urgent: happiness < 30 });
}

const sum = (o: Partial<Record<string, number>>) => Object.values(o).reduce<number>((n, v) => n + (v ?? 0), 0);
