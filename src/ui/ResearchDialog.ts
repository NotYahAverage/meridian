import { formatInt, formatMoney } from '../core/math';
import type { Game } from '../game/Game';
import { Clock } from '../sim/Clock';
import { projectEconomy } from '../sim/CitySim';
import { DAYS_PER_MONTH } from '../sim/constants';
import type { Decision, DecisionOption, Design, Discovery, Plan } from '../sim/research/Generate';
import { describeEffect } from '../sim/research/Generate';
import { FIELD_BY_ID, FIELDS, type FieldId, FUNCTION_LABEL, isLiveField, LIVE_FIELDS, PRINCIPLES, PRINCIPLE_BY_ID, type Principle, RESOURCE_BY_ID, TAG_NAMES } from '../sim/research/Knowledge';
import { POLICIES } from '../sim/policies/Policies';
import { MASTERY_NAMES, MASTERY_STEPS, MILESTONES, masteryLevel } from '../sim/research/Progress';
import { AUTO_DECIDE_DAYS, type Center, ITERATE_AFTER_DAYS, REFRESH_DAYS, type RetrofitOffer, UPGRADE_COST } from '../sim/research/Research';
import { SERVICE_BY_ID, SERVICE_TYPES, type ServiceType } from '../sim/services/ServiceTypes';
import { h } from './dom';
import { icon } from './icons';
import { GOALS, outcomeOf } from '../sim/research/Generate';
import { COMPONENT_LABEL, type FunctionKind, MODIFIER_LABEL, type ModifierKind } from '../sim/research/Knowledge';

/** How the "Aim for" choices and the outcome lines name each kind of facility. */
const GOAL_NAME: Record<FunctionKind, { short: string; a: string; icon: string }> = {
  powerGen: { short: 'Power', a: 'a power station', icon: 'power' },
  storage: { short: 'Storage', a: 'an energy store', icon: 'power' },
  water: { short: 'Water', a: 'a water works', icon: 'water' },
  sewage: { short: 'Sewage', a: 'a wastewater works', icon: 'sewage' },
  waste: { short: 'Waste', a: 'a waste plant', icon: 'garbage' },
  scrubber: { short: 'Clean air', a: 'an air-cleaning station', icon: 'cloud' },
  farm: { short: 'Farm', a: 'an urban farm', icon: 'tree' },
  clinic: { short: 'Health', a: 'a health centre', icon: 'health' },
  school: { short: 'Learning', a: 'a learning centre', icon: 'education' },
  civic: { short: 'Landmark', a: 'a civic landmark', icon: 'landmark' },
};
import { Modal } from './Menus';
import { type Bench, type BenchInput, createBench } from './ResearchBench';

/** Each choice is pictured with the game's own render of a building it is about. */
const BUILD_ART: Record<FunctionKind, string> = { powerGen: 'gas_plant', storage: 'solar_farm', water: 'water_purification', sewage: 'treatment_plant', waste: 'recycling_center', scrubber: 'botanical_garden', farm: 'community_garden', clinic: 'clinic', school: 'library', civic: 'museum' };
const MOD_ART: Record<ModifierKind, string> = { buildCost: 'city_hall', powerUse: 'wind_turbine', waterUse: 'water_tower', garbage: 'incinerator', roadCapacity: 'bus_depot', industryEfficiency: 'incinerator', industryPollution: 'incinerator', powerPollution: 'coal_plant', happiness: 'town_park', landValue: 'central_park', boost: 'university' };

/** What an experiment gives, in two or three words. */
function givesOf(p: Plan): string {
  const out = outcomeOf(p);
  const comp = PRINCIPLE_BY_ID.get(p.principle)!.comp;
  return out.build ? `New ${FUNCTION_LABEL[out.build]}` : out.mod ? `Better ${MODIFIER_LABEL[out.mod]}` : comp ? `New ${COMPONENT_LABEL[comp]}` : 'New knowledge';
}

type Tab = 'centres' | 'web' | 'discoveries' | 'buildings' | 'history';

const FIELD_ICON: Partial<Record<FieldId, string>> = { energy: 'power', water: 'water', environment: 'tree' };
const formatShort = (v: number) => (Math.abs(v) >= 1000 ? `$${Math.round(v / 100) / 10}k` : `$${Math.round(v)}`);

const hexCss = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const fieldColor = (_f: FieldId) => 'var(--accent)';

function fieldChip(f: FieldId): HTMLElement {
  const def = FIELD_BY_ID.get(f)!;
  return h('span', { class: 'rs-chip', style: '' }, def.name);
}

const OUTCOME_LABEL: Record<string, [string, string]> = {
  breakthrough: ['Big success', 'good'],
  success: ['Success', 'good'],
  partial: ['Partial success', 'warn'],
  unexpected: ['Unexpected discovery', 'info'],
  failure: ['Failed (next try is safer)', 'bad'],
  interrupted: ['Interrupted', 'bad'],
  abandoned: ['Stopped', 'warn'],
};

function outcomeBadge(o: string): HTMLElement {
  const [label, cls] = OUTCOME_LABEL[o] ?? [o, 'info'];
  return h('span', { class: `rs-badge ${cls}` }, label);
}

const pctRange = (p: number) => `${Math.max(5, Math.round((p - 0.07) * 100))}–${Math.min(97, Math.round((p + 0.07) * 100))}%`;
const dateOf = (day: number) => Clock.monthLabel(Math.floor(day / DAYS_PER_MONTH));

/** Stat rows for a generated building, from its real numbers. */
export function designRows(d: Design, cost: number): [string, string][] {
  const s = d.stats;
  const rows: [string, string][] = [['Function', FUNCTION_LABEL[d.fn]], ['Footprint', `${s.w} × ${s.d} m`], ['Cost', formatMoney(cost)], ['Upkeep', `${formatMoney(s.upkeep)}/month`]];
  if (s.output && s.kind === 'power') rows.push(['Output', `${s.output} MW`]);
  if (s.storage) rows.push(['Storage', `up to ${s.storage} MW at the peak`]);
  if (s.output && (s.kind === 'water' || s.kind === 'sewage')) rows.push(['Capacity', `${formatInt(s.output)} m³/day`]);
  if (s.capacity && s.kind !== 'garbage') rows.push(['Serves', `${formatInt(s.capacity)} residents`]);
  if (s.kind === 'garbage') rows.push(['Processes', `${formatInt(s.capacity)} units/day`]);
  if (s.radius) rows.push(['Reach', `${s.radius} m radius`]);
  if (s.attractiveness) rows.push(['Attractiveness', `${Math.round(s.attractiveness * 100)}%`]);
  if (s.tourism) rows.push(['Tourism', `up to ${formatMoney(s.tourism)}/month`]);
  if (s.pollution > 0) rows.push(['Pollution', s.pollution > 0.45 ? 'High' : s.pollution > 0.2 ? 'Moderate' : 'Low']);
  if (s.pollution < 0) rows.push(['Air cleaning', `${Math.round(-s.pollution * 100)}% strength`]);
  if (s.jobs) rows.push(['Jobs', `${s.jobs}`]);
  rows.push(['Placement', s.needsShore ? 'Beside a road, on a shoreline' : 'Beside a road']);
  return rows;
}

function rowsEl(rows: [string, string][]): HTMLElement {
  return h('div', { class: 'rs-grid' }, ...rows.flatMap(([k, v]) => [h('span', null, k), h('b', null, v)]));
}


const SVG = 'http://www.w3.org/2000/svg';
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, ...children: (SVGElement | string)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(c);
  return el;
}

/** The status mark inside a research-map node. */
function mark(cls: string, x: number, y: number): SVGSVGElement {
  const el = icon(cls.includes('locked') ? 'lock' : cls === 'found' ? 'check' : cls === 'active' ? 'clock' : cls.includes('upgrade') ? 'upgrade' : cls.includes('offered') ? 'play' : 'flask', 16, 'web-mark');
  el.setAttribute('x', String(x));
  el.setAttribute('y', String(y));
  return el;
}

const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The civilization's science in one window: research centres and their
 * experiments, the knowledge web, the archive of discoveries, the buildings
 * they designed and a timeline of every experiment.
 */
export class ResearchDialog extends Modal {
  private tab: Tab = 'centres';
  private centreId = 0;
  private search = '';
  private filter: FieldId | 'all' = 'all';
  private focus = '';
  private seen = -1;
  /** Partner chosen for a proposal before it starts. */
  private partnerFor = new Map<string, number>();
  private logField: FieldId | 'all' = 'all';
  private logKind: 'all' | 'found' | 'setback' | 'milestone' = 'all';
  /** Choice on the bench, per lab. */
  private picked = new Map<number, string>();
  /** Method picked on the research map. */
  private node = '';
  /** Fold-outs the player has opened, so a redraw doesn't shut them. */
  private openFolds = new Set<string>();

  constructor(game: Game) {
    super(game, 'Research', 'research-modal');
  }

  open(opts: { tab?: Tab; centreId?: number; discoveryId?: string; designId?: string } = {}): void {
    if (opts.tab) this.tab = opts.tab;
    if (opts.centreId) this.centreId = opts.centreId;
    if (opts.discoveryId) {
      this.tab = 'discoveries';
      this.focus = opts.discoveryId;
      this.search = '';
      this.filter = 'all';
    }
    if (opts.designId) {
      this.tab = 'buildings';
      this.focus = opts.designId;
    }
    this.render();
    super.open();
  }

  /** Keeps the window current while experiments run (not while the pointer is over it). */
  update(): void {
    const city = this.game.city;
    if (!this.isOpen || !city || city.research.version === this.seen) return;
    if (this.el.querySelector('.modal')?.matches(':hover') && this.tab !== 'centres') return;
    const active = document.activeElement;
    if ((active instanceof HTMLInputElement || active instanceof HTMLSelectElement) && this.el.contains(active)) return;
    this.render();
  }

  private render(): void {
    const city = this.game.city;
    const b = this.body;
    const keep = b.scrollTop;
    b.innerHTML = '';
    if (!city) return;
    const r = city.research;
    this.seen = r.version;
    const tabs: [Tab, string, number][] = [
      ['centres', 'Experiments', 0],
      ['web', 'Research map', 0],
      ['discoveries', 'Results', r.discoveries.length],
      ['buildings', 'Buildings', r.designs.size],
      ['history', 'History', r.records.length],
    ];
    b.append(
      h('div', { class: 'rs-tabs', role: 'tablist' },
        ...tabs.map(([id, label, n]) => h('button', { class: `ci-tab${this.tab === id ? ' active' : ''}`, role: 'tab', onclick: () => { this.game.play('click'); this.tab = id; this.render(); } }, label, n ? h('span', { class: 'rs-count' }, String(n)) : null)),
        r.centers.size ? this.autoSwitch() : null,
      ),
    );
    if (this.tab === 'centres') this.renderCentres(b);
    else if (this.tab === 'web') this.renderWeb(b);
    else if (this.tab === 'discoveries') this.renderDiscoveries(b);
    else if (this.tab === 'buildings') this.renderBuildings(b);
    else this.renderHistory(b);
    b.scrollTop = keep;
  }

  // ── Budget, decisions and staff ──

  private controls(): HTMLElement {
    const city = this.game.city!;
    const r = city.research;
    const readout = h('b', null);
    const show = () => {
      const speed = 0.4 + 0.6 * r.funding;
      readout.textContent = `${Math.round(r.funding * 100)}% · speed ×${speed.toFixed(2)} · ${formatMoney(r.monthlyCost())}/month now`;
    };
    show();
    const slider = h('input', { type: 'range', class: 'rs-budget', min: '50', max: '200', step: '5', value: String(Math.round(r.funding * 100)), 'aria-label': 'Research budget' }) as HTMLInputElement;
    slider.addEventListener('input', () => {
      r.setFunding(Number(slider.value) / 100);
      show();
    });
    slider.addEventListener('change', () => {
      projectEconomy(city);
      slider.blur();
      this.render();
    });
    const u = r.universities();
    const centres = [...r.centers.values()];
    const edu = centres.length ? centres.reduce((a, c) => a + r.education(c), 0) / centres.length : 0;
    return h('div', { class: 'rs-controls' },
      h('div', { class: 'rs-control' }, h('span', { class: 'rs-label' }, 'Research budget'), slider, readout, h('span', { class: 'rs-muted' }, 'More money, faster research')),
      h('div', { class: 'rs-control', 'data-tip': 'Education coverage around your centres improves the odds; every university (up to three) adds trained staff: better odds and faster work.' },
        h('span', { class: 'rs-label' }, 'Staff (better odds)'),
        h('b', null, `${u ? `${u} universit${u === 1 ? 'y' : 'ies'}` : 'No university'} · education ${Math.round(edu * 100)}%`),
        u ? null : h('span', { class: 'rs-muted' }, 'A university trains researchers'),
      ),
    );
  }

  private autoSwitch(): HTMLElement {
    const r = this.game.city!.research;
    return h('button', {
      class: `rs-auto${r.autoDecide ? ' on' : ''}`, role: 'switch', 'aria-checked': String(r.autoDecide),
      'data-tip': `On: a decision left ${AUTO_DECIDE_DAYS} days is made for you, the safest way.`,
      onclick: () => { r.autoDecide = !r.autoDecide; r.version++; this.game.play('click'); this.render(); },
    }, h('i'), 'Auto-decide');
  }

  // ── Centres ──

  private renderCentres(b: HTMLElement): void {
    const game = this.game;
    const city = game.city!;
    const r = city.research;
    const centres = [...r.centers.values()];
    if (!centres.length) {
      b.append(
        h('div', { class: 'rs-empty' },
          icon('flask', 30),
          h('div', { class: 'rs-empty-title' }, 'Build a Utility Lab to start'),
          h('div', null, 'Its surroundings decide what it studies.'),
          h('button', { class: 'btn primary', onclick: () => this.placeCentre() }, icon('build', 14), `Build a Utility Lab (${formatMoney(SERVICE_BY_ID.get('research_center')!.cost)})`),
        ),
      );
      return;
    }
    if (!r.centers.has(this.centreId)) this.centreId = centres[0].id;
    const suggested = this.suggestion();
    const now = this.nowBox(suggested);
    if (now) b.append(now);
    if (centres.length > 1) {
      b.append(h('div', { class: 'rs-centre-list' }, ...centres.map((c) => {
        const busy = c.assisting !== undefined ? `Helping ${r.centers.get(c.assisting)?.name ?? ''}` : c.active ? (c.active.pending ? 'Decision needed' : `${Math.round(c.active.progress * 100)}%`) : 'Free';
        return h('button', { class: `rs-centre-pick${c.id === this.centreId ? ' active' : ''}${c.active?.pending ? ' alert' : ''}`, style: `--c:${fieldColor(c.field)}`, onclick: () => { this.centreId = c.id; this.render(); } },
          h('b', null, c.name), h('span', null, `${FIELD_BY_ID.get(c.field)!.name} · ${busy}`));
      })));
    }
    const c = r.centers.get(this.centreId)!;
    const op = r.operational(c);
    const bld = city.buildings.get(c.id);
    const nextCost = UPGRADE_COST[c.equipment + 1];
    const mastery = Object.entries(c.mastery ?? {}).filter(([, xp]) => (xp ?? 0) > 0).sort((a, b2) => (b2[1] ?? 0) - (a[1] ?? 0)) as [FieldId, number][];
    b.append(
      h('div', { class: 'rs-centre' },
        h('div', { class: 'rs-centre-head' },
          h('div', { class: 'rs-badge-round', style: `--c:${fieldColor(c.field)}` }, icon(FIELD_ICON[c.field] ?? 'flask', 24)),
          h('div', { class: 'rs-grow' },
            h('div', { class: 'rs-centre-name' }, c.name),
            h('div', { class: 'rs-centre-sub' }, fieldChip(c.field), ...c.secondary.map(fieldChip),
              h('span', { class: `rs-badge ${op.ok ? 'good' : 'warn'}` }, c.assisting !== undefined ? 'Helping' : op.ok ? `Level ${c.equipment}` : op.reason ?? ''))),
          h('div', { class: 'rs-centre-actions' },
            bld ? h('button', { class: 'btn small', onclick: () => { this.close(); game.flyTo(bld.cx, bld.cz, 260); } }, icon('compass', 13), 'Find') : null,
            c.equipment < 3
              ? h('button', { class: 'btn small', 'data-tip': 'Better chances, faster work, more experiments to choose from and harder methods unlocked.', disabled: city.economy.canAfford(nextCost) ? null : '', onclick: () => this.act(r.upgrade(c.id)) }, icon('upgrade', 13), `Upgrade ${formatShort(nextCost)}`)
              : h('span', { class: 'rs-muted' }, 'Fully upgraded'),
          ),
        ),
        this.fold('lab', 'About this lab',
          h('div', { class: 'rs-muted' }, `Experiments finished: ${c.completed} · education nearby: ${Math.round(r.education(c) * 100)}%`),
          mastery.length ? h('div', { class: 'rs-mastery' }, h('span', { class: 'rs-label' }, 'Experience'), ...mastery.map(([f, xp]) => this.masteryChip(f, xp))) : null,
          h('div', { class: 'rs-two' },
            h('div', null, h('div', { class: 'section-title' }, 'Why it studies this'), ...c.factors.map((f) => h('div', { class: 'rs-factor' }, fieldChip(f.field), h('span', null, f.label)))),
            h('div', null, h('div', { class: 'section-title' }, 'Materials it can use'), this.substances(c)),
          ),
        ),
      ),
    );
    if (c.active) b.append(this.activeBlock(c));
    if (c.assisting !== undefined) {
      const lead = r.centers.get(c.assisting);
      if (lead) b.append(h('div', { class: 'hint small' }, `This centre is helping ${lead.name} with “${lead.active?.plan.title ?? 'an experiment'}”. It can start its own work when that finishes.`, ' ', h('button', { class: 'rs-link', onclick: () => { this.centreId = lead.id; this.render(); } }, 'Go to it')));
    }
    b.append(h('div', { class: 'rs-section-head' },
      h('div', { class: 'section-title' }, c.active ? 'Up next' : 'Pick one'),
      h('button', {
        class: 'btn small',
        disabled: city.clock.day - c.lastRefresh < REFRESH_DAYS ? '' : null,
        'data-tip': `Swaps these for new ones. Possible every ${REFRESH_DAYS} days.`,
        onclick: () => { if (r.refresh(c, true)) this.render(); },
      }, icon('swap', 13), city.clock.day - c.lastRefresh < REFRESH_DAYS ? `New choices in ${REFRESH_DAYS - (city.clock.day - c.lastRefresh)} days` : 'Swap choices')));
    b.append(this.goalPicker(c));
    if (!c.offers.length) b.append(h('div', { class: 'hint small' }, op.ok ? 'No experiments right now. Try again later, finish more research, or build a lab somewhere else.' : 'Experiments appear once the lab is open and has spare power.'));
    const matches = (p: Plan) => !!c.goal && outcomeOf(p).build === c.goal;
    if (c.goal && c.offers.length && !c.offers.some(matches)) {
      const tier2 = PRINCIPLES.some((p) => p.build === c.goal && p.tier > c.equipment);
      b.append(h('div', { class: 'hint small rs-goal-miss' }, icon('info', 13),
        `None of these can give you ${GOAL_NAME[c.goal].a} yet. `,
        tier2 ? 'Upgrading the lab unlocks more. ' : '',
        'You can also try another lab or wait for new choices.'));
    }
    const grid = h('div', { class: 'rs-picks' });
    // What was asked for comes first.
    const offers = [...c.offers].sort((x, y) => Number(matches(y)) - Number(matches(x)));
    const best = suggested?.centre.id === c.id ? suggested.plan.id : undefined;
    const sel = offers.find((p) => p.id === this.picked.get(c.id)) ?? offers.find((p) => p.id === best)
      ?? offers.find((p) => r.requirements(c, p).every((q) => q.ok)) ?? offers[0];
    // A busy lab shows what's waiting, without a second bench.
    for (const p of offers) grid.append(this.pickTile(c, p, !c.active && p === sel, p.id === best));
    b.append(grid);
    if (sel && !c.active) b.append(this.planStage(c, sel));
    const briefs = r.briefs().slice(0, 4);
    if (briefs.length) {
      b.append(this.fold('briefs', `City problems research can help with (${briefs.length})`,
        h('div', { class: 'rs-muted' }, 'The council pays part of the start cost of an experiment that tackles one.'),
        h('div', { class: 'rs-brief-row' }, ...briefs.map((br) => h('div', { class: 'rs-brief', style: `--c:${fieldColor(br.field)}` },
          h('div', { class: 'rs-brief-head' }, h('b', null, br.title), h('span', { class: 'rs-badge warn' }, `council pays ${Math.round(br.grant * 100)}%`)),
          h('div', { class: 'rs-brief-text' }, br.text),
          h('div', { class: 'rs-brief-foot' }, fieldChip(br.field),
            br.x !== undefined ? h('button', { class: 'rs-link', onclick: () => { this.close(); game.flyTo(br.x!, br.z!, 320); } }, icon('compass', 12), 'Find on map') : null),
        ))),
      ));
    }
    b.append(this.fold('settings', 'Budget and staff', this.controls()));
  }

  private fold(key: string, summary: string, ...children: (Node | null)[]): HTMLElement {
    const el = h('details', { class: 'rs-details' }, h('summary', null, summary), ...children) as HTMLDetailsElement;
    el.open = this.openFolds.has(key);
    el.addEventListener('toggle', () => (el.open ? this.openFolds.add(key) : this.openFolds.delete(key)));
    return el;
  }

  /** The best experiment to start now: one that solves a city problem, else the safest. */
  private suggestion(): { centre: Center; plan: Plan } | null {
    const r = this.game.city!.research;
    let best: { centre: Center; plan: Plan } | null = null, top = -1;
    for (const c of r.centers.values()) {
      if (c.active) continue;
      for (const p of c.offers) {
        if (r.requirements(c, p).some((q) => !q.ok)) continue;
        const score = (p.brief ? 2 : 0) + (c.goal && outcomeOf(p).build === c.goal ? 4 : 0) + r.oddsFor(c, p).chance;
        if (score > top) { top = score; best = { centre: c, plan: p }; }
      }
    }
    return best;
  }

  /** What to do next, when the lab below doesn't already show it. */
  private nowBox(suggested: { centre: Center; plan: Plan } | null): HTMLElement | null {
    const r = this.game.city!.research;
    const centres = [...r.centers.values()];
    const go = (c: Center, selector: string, label: string) =>
      h('button', { class: 'btn primary', onclick: () => { this.centreId = c.id; this.render(); this.body.querySelector(selector)?.scrollIntoView({ block: 'center' }); } }, label);
    const box = (cls: string, ic: string, title: string, text: string, btn: HTMLElement | null) =>
      h('div', { class: `rs-now ${cls}` }, h('span', { class: 'rs-badge-round' }, icon(ic, 24)), h('div', { class: 'rs-grow' }, h('b', null, title), h('span', null, text)), btn);
    const waiting = centres.find((c) => c.active?.pending);
    if (waiting) return waiting.id === this.centreId ? null : box('alert', 'flag', 'Decision needed', waiting.name, go(waiting, '.rs-decision', 'Decide'));
    const busy = centres.find((c) => c.active);
    if (busy) return busy.id === this.centreId ? null : box('', 'clock', `Researching: ${PRINCIPLE_BY_ID.get(busy.active!.plan.principle)!.name}`, `${r.daysLeft(busy)} days left`, go(busy, '.rs-active', 'View'));
    if (suggested) return suggested.centre.id === this.centreId ? null : box('', 'flask', 'Nothing researching', `Try ${PRINCIPLE_BY_ID.get(suggested.plan.principle)!.name.toLowerCase()}`, go(suggested.centre, '.rs-plan', 'Show me'));
    const c = r.centers.get(this.centreId)!;
    const blocked = c.offers[0] ? r.requirements(c, c.offers[0]).find((q) => !q.ok)?.label : r.operational(c).reason;
    return box('alert', 'warning', 'Can’t start yet', blocked ?? 'Your lab is preparing ideas.', null);
  }

  /** "Looking for": steer a lab toward one kind of building. */
  private goalPicker(c: Center): HTMLElement {
    const r = this.game.city!.research;
    const btn = (goal: FunctionKind | undefined, label: string, ic: string) =>
      h('button', {
        class: `rs-goal${c.goal === goal ? ' active' : ''}`,
        'aria-pressed': c.goal === goal ? 'true' : 'false',
        onclick: () => { r.setGoal(c.id, goal); this.render(); },
      }, icon(ic, 13), label);
    return h('div', { class: 'rs-goals' },
      h('div', { class: 'rs-goal-row', role: 'group', 'aria-label': 'Show' }, btn(undefined, 'Anything', 'flask'), ...GOALS.map((g) => btn(g, GOAL_NAME[g].short, GOAL_NAME[g].icon))),
    );
  }

  private masteryChip(f: FieldId, xp: number): HTMLElement {
    const level = masteryLevel(xp);
    const next = MASTERY_STEPS[level + 1];
    const tip = `${MASTERY_NAMES[level]} in ${FIELD_BY_ID.get(f)!.name}: +${level * 3}% chance of success and better results.${next !== undefined ? ` ${Math.ceil((next - xp) * 2) / 2} more experience to ${MASTERY_NAMES[level + 1]}.` : ''}`;
    return h('span', { class: 'rs-mchip', style: `--c:${fieldColor(f)}`, 'data-tip': tip },
      FIELD_BY_ID.get(f)!.name.split(' ')[0], ' ',
      h('span', { class: 'rs-dots' }, ...[1, 2, 3].map((k) => h('i', { class: k <= level ? 'on' : '' }))),
    );
  }

  private substances(c: Center): HTMLElement {
    const reach = this.game.city!.research.resourcesFor(c);
    return h('div', { class: 'rs-subs' }, ...[...reach.entries()].map(([id, v]) => {
      const res = RESOURCE_BY_ID.get(id)!;
      const tip = `${res.name} — ${res.source}. ${Object.entries(res.props).map(([k, x]) => `${k} ${Math.round((x as number) * 100)}%`).join(', ')}${v.ok ? '' : `. ${v.why}`}`;
      return h('span', { class: `rs-sub${v.ok ? '' : ' off'}`, 'data-tip': tip }, res.name);
    }));
  }

  private activeBlock(c: Center): HTMLElement {
    const city = this.game.city!;
    const r = city.research;
    const a = c.active!;
    const p = a.plan;
    const odds = r.oddsFor(c, p);
    const partner = a.partnerId !== undefined ? r.centers.get(a.partnerId) : undefined;
    const bench = createBench({
      inputs: this.benchInputs(c, p),
      progress: a.progress, chance: odds.chance, daysLeft: r.daysLeft(c), paused: !!a.pending, output: givesOf(p), picture: (set) => this.picture(p, set),
    });
    const el = h('div', { class: 'rs-active', style: `--c:${fieldColor(p.field)}` },
      h('div', { class: 'rs-active-head' },
        h('div', null,
          h('span', { class: 'rs-label' }, 'Researching now'),
          h('div', { class: 'rs-plan-title' }, p.title),
          h('div', { class: 'rs-plan-sub' }, fieldChip(p.field), ` ${formatShort(a.spent)} spent · ${formatShort(Math.round(p.monthly * r.funding))}/mo`),
          partner ? h('div', { class: 'rs-plan-sub' }, icon('people', 12), `Joint work with ${partner.name}`) : null,
        ),
        h('button', { class: 'btn small danger', 'data-tip': 'No refund. The next try at this method will be safer.', onclick: async () => {
          if (await this.game.ui.confirm('Stop research?', `Stop “${p.title}”? Money already spent is not refunded.`, 'Stop research')) { r.abandon(c.id); this.render(); }
        } }, 'Stop research'),
      ),
      bench.el as unknown as HTMLElement,
      h('div', { class: 'rs-muted' }, a.pending ? 'Your call' : a.status === 'Running' ? `${r.daysLeft(c)} days left` : a.status, ` · ${Math.round(odds.chance * 100)}% chance`),
      a.choices.length ? h('div', { class: 'rs-muted' }, 'Decisions so far: ', a.choices.map((ch) => ch.label).join(' → ')) : null,
    );
    if (a.pending) el.append(this.decisionBlock(c, a.pending, bench));
    return el;
  }

  /** A pending decision: each option with what it does to the odds, the result, the cost and the time. */
  private decisionBlock(c: Center, d: Decision, bench: Bench): HTMLElement {
    const city = this.game.city!;
    const r = city.research;
    const p = c.active!.plan;
    const now = r.oddsFor(c, p).chance;
    const card = (o: DecisionOption) => {
      const after = r.oddsFor(c, p, [{ stage: d.stage, option: o }]).chance;
      const afford = o.cost <= 0 || city.economy.canAfford(o.cost);
      return h('button', { class: 'rs-option', 'data-tip': o.detail, disabled: afford ? null : '', onmouseenter: () => bench.preview(after, r.daysLeft(c) + o.days), onmouseleave: () => bench.preview(null), onfocus: () => bench.preview(after, r.daysLeft(c) + o.days), onblur: () => bench.preview(null), onclick: () => this.act(r.decide(c.id, o.id)) },
        h('b', null, o.label),
        h('span', { class: 'rs-meter', 'data-tip': 'Chance of success' }, h('i', { style: `width:${Math.round(after * 100)}%` })),
        h('div', { class: 'rs-stats' },
          h('span', { class: after >= now ? 'pos' : 'neg', 'data-tip': 'Chance of success' }, `${Math.round(after * 100)}%`, Math.round((after - now) * 100) ? h('small', null, `${after > now ? '+' : '−'}${Math.abs(Math.round((after - now) * 100))}`) : null),
          h('span', { 'data-tip': 'Extra cost' }, icon('money', 12), o.cost ? formatMoney(o.cost) : 'Free'),
          h('span', { 'data-tip': 'Time change' }, icon('clock', 12), o.days ? `${o.days > 0 ? '+' : '−'}${Math.abs(o.days)} d` : '0 d'),
        ),
        o.anomaly ? h('span', { class: 'rs-option-meta' }, `May lead into ${FIELD_BY_ID.get(o.anomaly)!.name.toLowerCase()}`) : null,
        o.publish ? h('span', { class: 'rs-option-meta' }, 'Ends the experiment now') : null,
      );
    };
    const sites = d.options.filter((o) => o.site);
    return h('div', { class: 'rs-decision' },
      h('div', { class: 'rs-decision-title', 'data-tip': d.prompt }, icon('flag', 14), d.title),
      
      h('div', { class: 'rs-options' }, ...d.options.map(card)),
      sites.length
        ? h('div', { class: 'rs-sites' }, h('span', { class: 'rs-muted' }, 'See the sites:'), ...sites.map((o) => h('button', { class: 'rs-link', onclick: () => { this.close(); this.game.flyTo(o.site!.x, o.site!.z, 300); } }, icon('compass', 12), o.label)))
        : null,
    );
  }

  private benchInputs(c: Center, p: Plan): BenchInput[] {
    const reach = this.game.city!.research.resourcesFor(c).get(p.resource);
    return [
      { name: RESOURCE_BY_ID.get(p.resource)!.name, sub: reach?.ok ? 'Nearby' : 'Not reachable', ok: !!reach?.ok },
      { name: PRINCIPLE_BY_ID.get(p.principle)!.name, sub: 'Method', ok: true },
      { name: 'Spare power', sub: `+${(1 + p.power).toFixed(1)} MW`, ok: true },
    ];
  }

  private picture(p: Plan, set: (url: string) => void): void {
    const out = outcomeOf(p);
    const st = SERVICE_BY_ID.get((out.build && BUILD_ART[out.build]) || (out.mod && MOD_ART[out.mod]) || 'library')!;
    // Same key as the build menu, so the render is shared.
    const url = this.game.thumbs.request(`svc:${st.id}`, { kind: 'building', style: st.style, w: st.w, d: st.d, floors: st.floors ?? 2, level: st.look ? 3 : 1, seed: 4242, look: st.look }, set);
    if (url) set(url);
  }

  private partnerOf(c: Center, p: Plan): number | undefined {
    const id = this.partnerFor.get(p.id);
    return this.game.city!.research.partnersFor(c).some((x) => x.id === id) ? id : undefined;
  }

  /** One choice: picture, what it gives, and the three numbers. */
  private pickTile(c: Center, p: Plan, selected: boolean, suggested: boolean): HTMLElement {
    const r = this.game.city!.research;
    const partner = this.partnerOf(c, p);
    const chance = Math.round(r.oddsFor(c, p, [], partner).chance * 100);
    const locked = !c.active && r.requirements(c, p).some((q) => !q.ok);
    const out = outcomeOf(p);
    const img = h('img', { alt: '', draggable: 'false' }) as HTMLImageElement;
    this.picture(p, (url) => { img.src = url; img.classList.add('ready'); });
    const tag = suggested ? '★ Suggested' : p.brief ? p.brief.title : p.kind === 'synthesis' ? 'Combo' : p.kind === 'followup' ? 'Follow-up' : p.kind === 'iteration' ? 'Upgrade' : out.shore ? 'Shoreline' : '';
    return h('button', {
      class: `rs-pick${selected ? ' active' : ''}${locked ? ' locked' : ''}`, 'aria-pressed': String(selected), disabled: c.active ? '' : null,
      onclick: () => {
        this.picked.set(c.id, p.id);
        this.game.play('click');
        this.render();
        this.body.querySelector('.rs-plan')?.scrollIntoView({ block: 'nearest' });
      },
    },
      h('span', { class: 'rs-pick-art' }, img, h('span', { class: 'rs-pick-mark', 'data-tip': locked ? 'Not ready yet' : out.build ? 'A new building' : 'An improvement' }, icon(locked ? 'lock' : out.build ? 'plus' : 'upgrade', 14))),
      h('b', null, givesOf(p)),
      h('small', null, tag || PRINCIPLE_BY_ID.get(p.principle)!.name),
      h('span', { class: 'rs-meter', 'data-tip': 'Chance of success' }, h('i', { style: `width:${chance}%` })),
      h('span', { class: 'rs-pick-foot' },
        h('span', null, `${chance}%`),
        h('span', null, icon('money', 12), formatShort(p.cost)),
        h('span', null, icon('clock', 12), `${r.estimateDays(c, p, partner)} d`)),
    );
  }

  /** The chosen experiment on the bench, with one Start button. */
  private planStage(c: Center, p: Plan): HTMLElement {
    const r = this.game.city!.research;
    const unmet = r.requirements(c, p).filter((q) => !q.ok);
    const partners = r.partnersFor(c);
    const partnerId = this.partnerOf(c, p);
    const odds = r.oddsFor(c, p, [], partnerId);
    const days = r.estimateDays(c, p, partnerId);
    const bench = createBench({
      inputs: this.benchInputs(c, p), progress: 0, chance: odds.chance, daysLeft: days, paused: false, idle: true,
      output: givesOf(p), picture: (set) => this.picture(p, set),
    });
    const choose = (id: number | undefined, label: string, ic: string) => h('button', {
      class: `rs-partner${partnerId === id ? ' active' : ''}`, 'aria-pressed': String(partnerId === id),
      onclick: () => {
        if (id === undefined) this.partnerFor.delete(p.id);
        else this.partnerFor.set(p.id, id);
        this.render();
      },
    }, icon(ic, 14), label);
    return h('div', { class: 'rs-plan' },
      bench.el as unknown as HTMLElement,
      h('div', { class: 'rs-plan-side' },
        h('div', { class: 'rs-cost', 'data-tip': `Then ${formatShort(Math.round(p.monthly * r.funding))} a month while it runs` }, h('b', null, formatShort(p.cost)), h('span', null, `+${formatShort(Math.round(p.monthly * r.funding))}/mo · ${days} days`)),
        partners.length ? h('div', { class: 'rs-partners', 'data-tip': 'A free lab can help: +8% chance, better results, 30% faster. It can’t run its own experiment meanwhile.' }, choose(undefined, 'Alone', 'flask'), ...partners.map((x) => choose(x.id, x.name, 'people'))) : null,
        unmet.length ? h('div', { class: 'rs-reqs' }, ...unmet.map((q) => h('div', { class: 'no' }, icon('lock', 12), q.label))) : null,
        h('button', { class: 'btn primary rs-start', disabled: unmet.length ? '' : null, onclick: () => { this.partnerFor.delete(p.id); this.act(r.start(c.id, p.id, partnerId)); } }, icon(unmet.length ? 'lock' : 'play', 18), 'Start research'),
        this.fold(`plan:${p.id}`, 'More info',
          h('div', { class: 'rs-plan-sum' }, p.summary),
          h('div', { class: 'rs-list' }, h('div', { class: 'rs-label' }, 'Possible results'), ...p.prospects.map((t) => h('div', null, t))),
          h('div', { class: 'rs-list clues' }, ...p.clues.map((t) => h('div', null, t))),
          h('div', { class: 'rs-factors' }, ...odds.factors.map(([k, v]) => h('span', { class: v >= 0 ? 'pos' : 'neg' }, `${k} ${v >= 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}`))),
          rowsEl([['Chance', pctRange(odds.chance)], ...(p.grant ? [['Council pays', formatMoney(p.grant)] as [string, string]] : [])]),
        ),
      ),
    );
  }

  private act(res: { ok: boolean; error?: string }): void {
    if (!res.ok) {
      this.game.toastError(res.error ?? 'Not possible');
      return;
    }
    this.game.play('click');
    this.render();
  }

  private placeCentre(): void {
    this.close();
    this.game.ui.toolbar.select('services');
    this.game.setTool('place', (t: import('../tools/PlaceTool').PlaceTool) => t.configure('research_center'));
    this.game.ui.toolbar.renderTray();
  }

  // ── Knowledge web ──

  private renderWeb(b: HTMLElement): void {
    const r = this.game.city!.research;
    const sum = r.summary();
    b.append(h('div', { class: 'rs-web-legend' },
      h('span', null, h('i', { class: 'lg found' }), 'Done'),
      h('span', null, h('i', { class: 'lg active' }), 'Researching now'),
      h('span', null, h('i', { class: 'lg open' }), 'Unlocked'),
      h('span', null, h('i', { class: 'lg hint' }), 'Locked'),
    ));
    const detail = h('div', { class: 'rs-node-detail' });
    const map = this.web(detail);
    b.append(detail, h('div', { class: 'rs-web-wrap' }, map));
    // Milestones: reached and under way first; untouched ones fold away.
    b.append(h('div', { class: 'section-title' }, 'Goals', h('span', { class: 'rs-muted' }, ` · ${r.milestones.size} of ${MILESTONES.length}`)));
    const frac = (m: (typeof MILESTONES)[number]) => {
      const [have, need] = m.progress(sum);
      return Math.min(1, have / need);
    };
    const ms = [...MILESTONES].sort((x, y) => Number(r.milestones.has(y.id)) - Number(r.milestones.has(x.id)) || frac(y) - frac(x));
    const card = (m: (typeof MILESTONES)[number]) => {
      const [have, need] = m.progress(sum);
      const done = r.milestones.has(m.id);
      return h('div', { class: `rs-milestone${done ? ' done' : ''}`, style: m.field ? `--c:${fieldColor(m.field)}` : '' },
        h('div', { class: 'rs-milestone-head', 'data-tip': m.goal }, done ? icon('milestone', 14) : icon('flag', 14), h('b', null, m.title)),
        h('div', { class: 'meter' }, h('div', { class: 'meter-fill', style: `width:${Math.round((Math.min(have, need) / need) * 100)}%` })),
        h('div', { class: 'rs-milestone-foot' }, h('span', null, done ? `Reached ${dateOf(r.milestoneDays.get(m.id) ?? 0)}` : `${Math.min(have, need)} of ${need}`), h('span', { class: 'rs-reward' }, m.reward)),
      );
    };
    const shown = ms.filter((m) => r.milestones.has(m.id) || frac(m) > 0);
    const rest = ms.filter((m) => !shown.includes(m));
    b.append(h('div', { class: 'rs-milestones' }, ...(shown.length ? shown : rest.slice(0, 4)).map(card)));
    const folded = shown.length ? rest : rest.slice(4);
    if (folded.length) b.append(h('details', { class: 'rs-details' }, h('summary', null, `${folded.length} more`), h('div', { class: 'rs-milestones' }, ...folded.map(card))));
    // Mastery by centre.
    const centres = [...r.centers.values()];
    // The utility fields, and any other a centre gained experience in before research narrowed.
    const shownFields = FIELDS.filter((f) => LIVE_FIELDS.includes(f.id) || centres.some((c) => (c.mastery?.[f.id] ?? 0) > 0));
    if (centres.length) {
      b.append(h('div', { class: 'section-title' }, 'Lab experience'));
      b.append(h('div', { class: 'rs-mtable' },
        h('div', { class: 'rs-mrow head' }, h('span', null, ''), ...shownFields.map((f) => h('span', { 'data-tip': f.name }, f.name.split(' ')[0]))),
        ...centres.map((c) => h('div', { class: 'rs-mrow' }, h('span', null, c.name),
          ...shownFields.map((f) => {
            const l = r.masteryOf(c, f.id);
            return h('span', { 'data-tip': `${MASTERY_NAMES[l]} · ${c.mastery?.[f.id] ?? 0} experience` }, h('span', { class: 'rs-dots' }, ...[1, 2, 3].map((k) => h('i', { class: k <= l ? 'on' : '', style: `--c:${fieldColor(f.id)}` }))));
          }))),
      ));
    }
  }

  /** Where a method stands for this city, in words. */
  private stateOf(p: Principle): { cls: string; label: string; why: string } {
    const r = this.game.city!.research;
    const centres = [...r.centers.values()];
    if (centres.some((c) => c.active?.plan.principle === p.id)) return { cls: 'active', label: 'Researching now', why: 'A lab is working on this.' };
    if (r.discoveries.some((d) => d.principle === p.id)) return { cls: 'found', label: '✓ Done', why: 'You have results from this.' };
    const tags = r.civ().tags;
    const missing = (p.needs ?? []).filter((t) => !tags.has(t));
    if (missing.length) return { cls: 'hint locked', label: `Locked: needs ${missing.map((t) => TAG_NAMES[t] ?? t).join(', ')}`, why: 'Locked. Finish the research listed below first.' };
    const offering = centres.filter((c) => c.offers.some((o) => o.principle === p.id));
    if (offering.length && offering.every((c) => c.active || c.assisting !== undefined)) return { cls: 'open', label: 'Waiting: lab is busy', why: 'A lab can start this when its current experiment finishes.' };
    if (offering.length) return { cls: 'open offered', label: 'Ready to start', why: 'A lab is offering this experiment now.' };
    if (!centres.length) return { cls: 'open', label: 'Needs a Utility Lab', why: 'Build a Utility Lab to research this.' };
    if (centres.every((c) => c.equipment < p.tier)) return { cls: 'open upgrade', label: `Needs lab level ${p.tier}`, why: `Upgrade a lab to level ${p.tier}.` };
    return { cls: 'open', label: 'Unlocked', why: 'No lab is offering it right now. It needs a lab that works in this field and has a suitable material: show different experiments, or try another lab.' };
  }

  /** Methods that teach a piece of knowledge (the prerequisites for others). */
  private teachers(tag: string): Principle[] {
    const r = this.game.city!.research;
    return PRINCIPLES.filter((p) => p.gives.includes(tag) && !p.needs?.includes(tag) && (isLiveField(p.field) || r.discoveries.some((d) => d.principle === p.id)));
  }

  private web(detail: HTMLElement): SVGSVGElement {
    const r = this.game.city!.research;
    const tags = r.civ().tags;
    const done = new Set(r.discoveries.map((d) => d.principle));
    // What research can still reach, plus anything the city already studied.
    const shown = PRINCIPLES.filter((p) => done.has(p.id) || (isLiveField(p.field) && (p.needs ?? []).every((t) => tags.has(t) || this.teachers(t).length)));
    const cols = FIELDS.filter((f) => shown.some((p) => p.field === f.id));
    const colW = 236, nodeW = 200, nodeH = 46, rowH = 60, top = 40;
    const pos = new Map<string, { x: number; y: number }>();
    const nodes = new Map<string, SVGElement>();
    const heads: SVGElement[] = [];
    const edges: [string, string, SVGElement][] = [];
    let rows = 1;
    const select = (p: Principle) => {
      this.node = p.id;
      for (const [id, el] of nodes) el.classList.toggle('sel', id === p.id);
      for (const [from, to, el] of edges) el.classList.toggle('sel', from === p.id || to === p.id);
      this.nodeDetail(detail, p);
    };
    cols.forEach((f, col) => {
      const x = col * colW + 8;
      heads.push(svg('text', { x: x + nodeW / 2, y: 18, 'text-anchor': 'middle', class: 'web-head', fill: hexCss(f.color) }, f.name));
      const list = shown.filter((p) => p.field === f.id).sort((a, b) => (a.needs?.length ?? 0) - (b.needs?.length ?? 0) || a.tier - b.tier);
      list.forEach((p, row) => {
        const y = top + row * rowH;
        pos.set(p.id, { x, y });
        const s = this.stateOf(p);
        const g = svg('g', { class: `web-node ${s.cls}`, tabindex: 0, role: 'button', 'aria-label': `${p.name}: ${s.label}` },
          svg('rect', { x, y, width: nodeW, height: nodeH, rx: nodeH / 2 }),
          svg('circle', { cx: x + 23, cy: y + nodeH / 2, r: 15, class: 'web-dot' }),
          mark(s.cls, x + 15, y + nodeH / 2 - 8),
          svg('text', { x: x + 45, y: y + 19, class: 'web-name' }, trim(p.name, 24)),
          svg('text', { x: x + 45, y: y + 35, class: 'web-sub' }, s.cls.includes('locked') ? 'Locked' : s.label),
          svg('title', {}, `${p.name}: ${s.label}`),
        );
        g.style.setProperty('--c', hexCss(f.color));
        g.addEventListener('click', () => select(p));
        g.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') select(p); });
        nodes.set(p.id, g);
      });
      rows = Math.max(rows, list.length);
    });
    for (const p of shown) {
      for (const tag of p.needs ?? []) {
        for (const from of this.teachers(tag)) {
          const a = pos.get(from.id), b = pos.get(p.id);
          if (!a || !b) continue;
          const sameCol = a.x === b.x;
          const x1 = sameCol || a.x < b.x ? a.x + nodeW : a.x;
          const x2 = sameCol || a.x > b.x ? b.x + nodeW : b.x;
          const y1 = a.y + nodeH / 2, y2 = b.y + nodeH / 2;
          const d = sameCol ? `M${x1},${y1} C${x1 + 28},${y1} ${x2 + 28},${y2} ${x2},${y2}` : `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;
          edges.push([from.id, p.id, svg('path', { d, class: 'web-edge basis' })]);
        }
      }
    }
    const width = cols.length * colW + 8;
    const height = top + rows * rowH + 10;
    const root = svg('svg', { class: 'rs-web', width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Research map' }, ...heads, ...edges.map((e) => e[2]), ...nodes.values());
    const first = shown.find((p) => p.id === this.node) ?? shown.find((p) => ['active', 'open offered'].includes(this.stateOf(p).cls)) ?? shown[0];
    if (first) select(first);
    return root;
  }

  private nodeDetail(el: HTMLElement, p: Principle): void {
    const r = this.game.city!.research;
    const tags = r.civ().tags;
    const s = this.stateOf(p);
    const results = r.discoveries.filter((d) => d.principle === p.id);
    const lab = [...r.centers.values()].find((c) => c.active?.plan.principle === p.id || c.offers.some((o) => o.principle === p.id))
      ?? (s.cls === 'open upgrade' ? [...r.centers.values()][0] : undefined);
    const gives = [
      p.build ? `A new ${FUNCTION_LABEL[p.build]}` : '',
      p.mod ? `City-wide improvement to ${MODIFIER_LABEL[p.mod]}` : '',
      p.comp ? `A new material: ${COMPONENT_LABEL[p.comp]}` : '',
      ...p.gives.map((t) => `Knowledge: ${TAG_NAMES[t] ?? t}`),
    ].filter(Boolean);
    el.innerHTML = '';
    const pills = (label: string, items: HTMLElement[]) => h('div', { class: 'rs-pills' }, h('span', { class: 'rs-label' }, label), ...items);
    el.append(
      h('div', { class: 'rs-plan-title' }, p.name, ' ', h('span', { class: 'rs-badge info' }, s.label)),
      pills('Gives', gives.map((t) => h('span', { class: 'rs-pill' }, t))),
      p.needs?.length ? pills('Needs', p.needs.map((t) => h('span', { class: `rs-pill ${tags.has(t) ? 'met' : 'unmet'}`, 'data-tip': `Learned from: ${this.teachers(t).map((x) => x.name).join(' or ')}` }, icon(tags.has(t) ? 'check' : 'lock', 11), TAG_NAMES[t] ?? t))) : h('span'),
      h('div', { class: 'rs-rel' },
        ...results.map((d) => h('button', { class: 'rs-link', onclick: () => this.open({ discoveryId: d.id }) }, `See result: ${d.name}`)),
        lab ? h('button', { class: 'btn small primary', onclick: () => { this.centreId = lab.id; this.tab = 'centres'; this.render(); } }, 'Go to the lab') : null),
    );
    el.title = s.why;
  }

  // ── Discoveries ──

  private renderDiscoveries(b: HTMLElement): void {
    const r = this.game.city!.research;
    if (!r.discoveries.length) {
      b.append(h('div', { class: 'rs-empty' }, icon('flask', 30), h('div', { class: 'rs-empty-title' }, 'No results yet'), h('div', null, 'Finish an experiment to see it here.')));
      return;
    }
    const input = h('input', { class: 'rs-search', type: 'search', placeholder: 'Search', value: this.search }) as HTMLInputElement;
    input.addEventListener('input', () => {
      this.search = input.value;
      this.renderList(list);
    });
    const used = new Set(r.discoveries.map((d) => d.field));
    b.append(
      h('div', { class: 'rs-filters' }, input,
        h('div', { class: 'rs-filter-row' },
          h('button', { class: `rs-filter${this.filter === 'all' ? ' active' : ''}`, onclick: () => { this.filter = 'all'; this.render(); } }, 'All fields'),
          ...FIELDS.filter((f) => used.has(f.id)).map((f) => h('button', { class: `rs-filter${this.filter === f.id ? ' active' : ''}`, style: '', onclick: () => { this.filter = f.id; this.render(); } }, f.name)),
        ),
      ),
    );
    const list = h('div', { class: 'rs-disc-list' });
    b.append(list);
    this.renderList(list);
  }

  private renderList(list: HTMLElement): void {
    const r = this.game.city!.research;
    list.innerHTML = '';
    const q = this.search.trim().toLowerCase();
    const matches = r.discoveries.filter((d) => (this.filter === 'all' || d.field === this.filter) && (!q || [d.name, d.classification, d.description, PRINCIPLE_BY_ID.get(d.principle)?.name ?? '', RESOURCE_BY_ID.get(d.resource)?.name ?? ''].join(' ').toLowerCase().includes(q)));
    if (!matches.length) list.append(h('div', { class: 'hint small' }, 'No results match.'));
    for (const d of [...matches].reverse()) list.append(this.discoveryCard(d));
    if (this.focus) {
      const el = list.querySelector(`[data-disc="${this.focus}"]`);
      el?.scrollIntoView({ block: 'center' });
      el?.classList.add('focus');
      this.focus = '';
    }
  }

  private discoveryCard(d: Discovery): HTMLElement {
    const r = this.game.city!.research;
    const by = (id: string) => r.discoveries.find((x) => x.id === id);
    const led = r.discoveries.filter((x) => x.basis.includes(d.id));
    const design = d.designId ? r.designs.get(d.designId) : undefined;
    const retro = r.retrofitOffers().find((o) => o.id === d.id);
    const link = (x: Discovery) => h('button', { class: 'rs-link', onclick: () => { this.focus = x.id; this.search = ''; this.filter = 'all'; this.render(); } }, x.name);
    return h('div', { class: 'rs-disc', 'data-disc': d.id, style: `--c:${fieldColor(d.field)}` },
      h('div', { class: 'rs-disc-head' },
        h('div', null, h('div', { class: 'rs-disc-name', 'data-tip': d.description }, d.name), h('div', { class: 'rs-disc-class' }, d.classification)),
        h('div', { class: 'rs-disc-tags' }, fieldChip(d.field), outcomeBadge(d.outcome)),
      ),
      d.effects.length || d.drawbacks.length
        ? h('div', { class: 'rs-effects' }, ...d.effects.map((e) => h('span', { class: 'pos' }, describeEffect(e))), ...d.drawbacks.map((e) => h('span', { class: 'neg' }, describeEffect(e))))
        : null,
      h('div', { class: 'rs-use' }, this.useLine(d)),
      design ? h('button', { class: 'btn small primary', onclick: () => this.build(design) }, icon('build', 13), `Place ${design.name}`) : null,
      retro ? this.retrofitBlock(retro) : null,
      h('div', { class: 'rs-disc-meta' },
        h('span', null, `${dateOf(d.day)} · ${d.centerName} · quality ${Math.round(d.quality * 100)}%`),
        d.tags.length ? h('span', null, `Learned ${d.tags.map((t) => TAG_NAMES[t] ?? t).join(', ')}`) : null,
      ),
      d.basis.length ? h('div', { class: 'rs-rel' }, h('span', null, 'Based on'), ...d.basis.map(by).filter((x): x is Discovery => !!x).map(link)) : null,
      d.opened.length ? h('div', { class: 'rs-rel' }, h('span', null, 'Unlocked experiments'), ...d.opened.map((id) => h('i', null, PRINCIPLE_BY_ID.get(id)?.name ?? id))) : null,
      led.length ? h('div', { class: 'rs-rel' }, h('span', null, 'Led to'), ...led.map(link)) : null,
      design ? h('div', { class: 'rs-rel' }, h('span', null, 'Building'), h('button', { class: 'rs-link', onclick: () => { this.tab = 'buildings'; this.focus = design.id; this.render(); } }, design.name)) : null,
    );
  }

  /** Where the player can use a result. */
  private useLine(d: Discovery): string {
    if (d.designId) return 'Ready to place';
    if (d.effects.length) return 'Active city-wide';
    return 'Opens new experiments';
  }

  private retrofitBlock(o: RetrofitOffer): HTMLElement {
    const city = this.game.city!;
    const r = city.research;
    const done = r.retrofits.get(o.id);
    return h('div', { class: `rs-retrofit${o.applied ? ' done' : ''}` },
      h('div', { class: 'rs-retrofit-head' }, icon('upgrade', 14), h('b', null, o.title), o.applied ? h('span', { class: 'rs-badge good' }, 'In effect') : null),
      h('div', { class: 'rs-muted' }, o.summary),
      o.applied
        ? h('div', { class: 'rs-muted' }, `Carried out ${dateOf(done?.day ?? 0)} on ${o.buildings} building${o.buildings === 1 ? '' : 's'} for ${formatMoney(o.cost)}.`)
        : o.buildings
          ? h('button', { class: 'btn small', disabled: city.economy.canAfford(o.cost) ? null : '', onclick: () => this.act(r.applyRetrofit(o.id)) }, icon('build', 13), `Upgrade ${o.buildings} ${o.targetLabel} (${formatMoney(o.cost)})`)
          : h('div', { class: 'rs-muted' }, `You have no ${o.targetLabel} to upgrade yet.`),
    );
  }

  // ── Buildings ──

  private renderBuildings(b: HTMLElement): void {
    const r = this.game.city!.research;
    const designs = [...r.designs.values()];
    const offers = r.retrofitOffers();
    if (offers.length) {
      b.append(h('div', { class: 'section-title' }, 'Upgrades'));
      b.append(h('div', { class: 'rs-retrofits' }, ...offers.map((o) => this.retrofitBlock(o))));
    }
    if (!designs.length) {
      b.append(h('div', { class: 'rs-empty' }, icon('build', 30), h('div', { class: 'rs-empty-title' }, 'No new buildings yet'), h('div', null, 'Some experiments can end in one.')));
      return;
    }
    if (offers.length) b.append(h('div', { class: 'section-title' }, 'Buildings'));
    const grid = h('div', { class: 'rs-designs' });
    for (const d of designs.reverse()) grid.append(this.designCard(d));
    b.append(grid);
    if (this.focus) {
      const el = grid.querySelector(`[data-design="${this.focus}"]`);
      el?.scrollIntoView({ block: 'center' });
      el?.classList.add('focus');
      this.focus = '';
    }
  }

  private designCard(d: Design): HTMLElement {
    const city = this.game.city!;
    const r = city.research;
    const st = SERVICE_BY_ID.get(d.serviceId);
    const cost = st ? r.costOf(st) : d.stats.cost;
    const built = [...city.buildings.all.values()].filter((x) => x.typeId === d.serviceId).length;
    const img = h('img', { class: 'rs-design-img', alt: `${d.name} preview`, draggable: 'false' }) as HTMLImageElement;
    const show = (url: string) => {
      img.src = url;
      img.classList.add('ready');
    };
    const ready = this.game.thumbs.request(`svc:${d.serviceId}`, { kind: 'building', style: d.style, w: d.stats.w, d: d.stats.d, floors: 2, level: 1, seed: 4242 }, show);
    if (ready) show(ready);
    const disc = r.discoveries.find((x) => x.id === d.discoveryId);
    const rec = r.records.find((x) => x.discoveryId === d.discoveryId);
    const prev = d.lineage ? r.designs.get(d.lineage) : undefined;
    const next = [...r.designs.values()].find((x) => x.lineage === d.id);
    const name = h('input', { class: 'rs-rename', value: d.name, maxlength: '40', 'aria-label': 'Building name', 'data-tip': 'Rename this building' }) as HTMLInputElement;
    const commit = () => {
      if (name.value.trim() && name.value !== d.name && r.renameDesign(d.id, name.value)) {
        this.game.play('click');
        this.game.ui.toolbar.renderTray();
      }
      name.blur();
      this.render();
    };
    name.addEventListener('change', commit);
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') {
        name.value = d.name;
        name.blur();
      }
      e.stopPropagation();
    });
    const inService = d.builtDay !== undefined ? city.clock.day - d.builtDay : -1;
    const history: [string, string][] = [];
    if (disc) history.push(['Discovered', `${dateOf(disc.day)} at ${disc.centerName}`]);
    if (rec?.decisions.length) history.push(['Decisions', rec.decisions.join(' → ')]);
    if (rec?.partner) history.push(['Jointly with', rec.partner]);
    history.push(['Version', `${d.version ?? 1}${prev ? ` (developed from ${prev.name})` : ''}`]);
    history.push(['In service', d.builtDay !== undefined ? `since ${dateOf(d.builtDay)}, ${built} built` : 'not built yet']);
    if (!next && (d.version ?? 1) < 4) history.push(['Next version', d.builtDay === undefined ? `Build one: after ${ITERATE_AFTER_DAYS} days in service your scientists can develop it further` : inService >= ITERATE_AFTER_DAYS ? 'Ready to develop: look for it among the proposals' : `Can be developed in ${ITERATE_AFTER_DAYS - inService} days`]);
    if (next) history.push(['Superseded by', next.name]);
    return h('div', { class: 'rs-design', 'data-design': d.id, style: `--c:${fieldColor(d.field)}` },
      h('div', { class: 'rs-design-pic' }, img),
      h('div', { class: 'rs-design-body' },
        name,
        h('div', { class: 'rs-disc-class', 'data-tip': d.description }, `${FUNCTION_LABEL[d.fn]} · ${disc && disc.name !== d.name ? `from ${disc.name}` : `designed at ${disc?.centerName ?? 'your utility lab'}`}${built ? ` · ${built} built` : ''}`),
        rowsEl(designRows(d, cost)),
        h('div', { class: 'rs-traits' }, ...d.traits.slice(0, 8).map((t) => h('span', null, t))),
        h('button', { class: 'btn primary', disabled: city.economy.canAfford(cost) ? null : '', onclick: () => this.build(d) }, icon('build', 13), `Place on map (${formatMoney(cost)})`),
        h('details', { class: 'rs-details' }, h('summary', null, 'History'), rowsEl(history)),
        this.compare(d, cost),
      ),
    );
  }

  /** The design against the city's ordinary buildings that do the same job. */
  private compare(d: Design, cost: number): HTMLElement | null {
    const city = this.game.city!;
    const peers = SERVICE_TYPES.filter((t) => t.kind === d.stats.kind && !t.designId && t.kind !== 'research' && !(d.stats.storage && !t.storage) && t.id !== d.serviceId).slice(0, 5);
    if (!peers.length) return null;
    const s = d.stats;
    const main = (t: { kind: string; output: number; capacity: number; attractiveness: number; storage?: number }) =>
      t.kind === 'power' ? (t.storage ? `${t.storage} MW stored` : `${t.output} MW`) : t.kind === 'water' || t.kind === 'sewage' ? `${formatInt(t.output)} m³/day` : t.capacity ? formatInt(t.capacity) : t.attractiveness ? `${Math.round(t.attractiveness * 100)}%` : '—';
    const poll = (v: number) => (v > 0.45 ? 'High' : v > 0.2 ? 'Moderate' : v > 0 ? 'Low' : v < 0 ? 'Cleans' : 'None');
    const row = (label: string, t: { cost: number; upkeep: number; radius: number; pollution: number; kind: string; output: number; capacity: number; attractiveness: number; storage?: number }, c: number, mine: boolean) =>
      h('tr', { class: mine ? 'mine' : '' }, h('td', null, label), h('td', null, formatMoney(c)), h('td', null, formatMoney(t.upkeep)), h('td', null, main(t)), h('td', null, t.radius ? `${t.radius} m` : '—'), h('td', null, poll(t.pollution)));
    return h('details', { class: 'rs-details' },
      h('summary', null, `Compare with ${peers.length === 1 ? peers[0].name : `${peers.length} similar buildings`}`),
      h('table', { class: 'rs-compare' },
        h('thead', null, h('tr', null, ...['Building', 'Cost', 'Upkeep', s.kind === 'power' || s.kind === 'water' || s.kind === 'sewage' ? 'Output' : s.capacity ? 'Serves' : 'Appeal', 'Reach', 'Pollution'].map((x) => h('th', null, x)))),
        h('tbody', null, row(d.name, { ...s }, cost, true), ...peers.map((t: ServiceType) => row(t.name, t, city.research.costOf(t), false))),
      ),
    );
  }

  private build(d: Design): void {
    this.close();
    this.game.ui.toolbar.select(d.stats.category === 'landmarks' ? 'parks' : d.stats.category);
    this.game.setTool('place', (t: import('../tools/PlaceTool').PlaceTool) => t.configure(d.serviceId));
    this.game.ui.toolbar.renderTray();
  }

  // ── History ──

  private renderHistory(b: HTMLElement): void {
    const r = this.game.city!.research;
    if (!r.records.length && !r.milestones.size) {
      b.append(h('div', { class: 'rs-empty' }, icon('clock', 30), h('div', { class: 'rs-empty-title' }, 'Nothing finished yet')));
      return;
    }
    const kinds: [typeof this.logKind, string][] = [['all', 'Everything'], ['found', 'Discoveries'], ['setback', 'Setbacks'], ['milestone', 'Milestones']];
    const used = new Set(r.records.map((x) => x.field));
    b.append(h('div', { class: 'rs-filters' },
      h('div', { class: 'rs-filter-row' }, ...kinds.map(([k, label]) => h('button', { class: `rs-filter${this.logKind === k ? ' active' : ''}`, onclick: () => { this.logKind = k; this.render(); } }, label))),
      h('div', { class: 'rs-filter-row' },
        h('button', { class: `rs-filter${this.logField === 'all' ? ' active' : ''}`, onclick: () => { this.logField = 'all'; this.render(); } }, 'All fields'),
        ...FIELDS.filter((f) => used.has(f.id)).map((f) => h('button', { class: `rs-filter${this.logField === f.id ? ' active' : ''}`, style: '', onclick: () => { this.logField = f.id; this.render(); } }, f.name)),
      ),
    ));
    type Entry = { day: number; el: HTMLElement; important: boolean };
    const entries: Entry[] = [];
    if (this.logKind !== 'milestone') {
      for (const rec of r.records) {
        if (this.logField !== 'all' && rec.field !== this.logField) continue;
        const found = !!rec.discoveryId;
        if (this.logKind === 'found' && !found) continue;
        if (this.logKind === 'setback' && found) continue;
        const disc = rec.discoveryId ? r.discoveries.find((x) => x.id === rec.discoveryId) : undefined;
        const important = rec.outcome === 'breakthrough' || rec.outcome === 'unexpected' || !!disc?.designId;
        entries.push({
          day: rec.day,
          important,
          el: h('div', { class: `rs-tl-item${important ? ' key' : ''}`, style: `--c:${fieldColor(rec.field)}` },
            h('i', { class: 'rs-tl-dot' }),
            h('div', null,
              h('div', { class: 'rs-log-head' }, h('b', null, rec.title), outcomeBadge(rec.outcome)),
              h('div', { class: 'rs-muted' }, `Day ${rec.day} · ${rec.centerName}${rec.partner ? ` with ${rec.partner}` : ''}${rec.chance ? ` · ${Math.round(rec.chance * 100)}% expected` : ''}${rec.decisions.length ? ` · ${rec.decisions.join(' → ')}` : ''}`),
              rec.insight ? h('div', { class: 'rs-insight' }, rec.insight) : null,
              disc ? h('button', { class: 'rs-link', onclick: () => this.open({ discoveryId: disc.id }) }, `Discovered: ${disc.name}`) : null,
            ),
          ),
        });
      }
    }
    if ((this.logKind === 'all' || this.logKind === 'milestone') && this.logField === 'all') {
      for (const id of r.milestones) {
        const m = MILESTONES.find((x) => x.id === id);
        if (!m) continue;
        entries.push({
          day: r.milestoneDays.get(id) ?? 0,
          important: true,
          el: h('div', { class: 'rs-tl-item key rs-tl-ms' }, h('i', { class: 'rs-tl-dot' }), h('div', null, h('div', { class: 'rs-log-head' }, h('b', null, `Milestone: ${m.title}`), h('span', { class: 'rs-badge good' }, 'Reached')), h('div', { class: 'rs-muted' }, m.reward))),
        });
      }
    }
    if (!entries.length) {
      b.append(h('div', { class: 'hint small' }, 'Nothing matches.'));
      return;
    }
    entries.sort((a, b2) => b2.day - a.day);
    const tl = h('div', { class: 'rs-timeline' });
    let month = -1;
    for (const e of entries) {
      const m = Math.floor(e.day / DAYS_PER_MONTH);
      if (m !== month) {
        month = m;
        tl.append(h('div', { class: 'rs-tl-month' }, Clock.monthLabel(m)));
      }
      tl.append(e.el);
    }
    b.append(tl);
  }
}

/** The moment of discovery: what was found, why it matters and what it opens. */
export class DiscoveryDialog extends Modal {
  constructor(game: Game) {
    super(game, 'Discovery', 'discovery-modal');
  }

  show(id: string): void {
    const city = this.game.city;
    const d = city?.research.discoveries.find((x) => x.id === id);
    if (!city || !d) return;
    const r = city.research;
    const design = d.designId ? r.designs.get(d.designId) : undefined;
    const retro = r.retrofitOffers().find((o) => o.id === d.id);
    const b = this.body;
    b.innerHTML = '';
    const img = h('img', { class: 'rs-design-img', alt: '', draggable: 'false' }) as HTMLImageElement;
    if (design) {
      const show = (url: string) => {
        img.src = url;
        img.classList.add('ready');
      };
      const ready = this.game.thumbs.request(`svc:${design.serviceId}`, { kind: 'building', style: design.style, w: design.stats.w, d: design.stats.d, floors: 2, level: 1, seed: 4242 }, show);
      if (ready) show(ready);
    }
    const st = design ? SERVICE_BY_ID.get(design.serviceId) : undefined;
    // The first discovery in a field can make a new policy possible.
    const firstInField = r.discoveries.filter((x) => x.field === d.field).length === 1;
    const unlocked = firstInField ? POLICIES.filter((p) => p.requiresField === d.field && !city.policies.lockReason(p.id)) : [];
    b.append(
      h('div', { class: 'rs-reveal', style: '' },
        h('div', { class: 'rs-reveal-kicker' }, d.outcome === 'unexpected' ? 'Research complete: a surprise' : d.outcome === 'breakthrough' ? 'Research complete: big success' : d.outcome === 'partial' ? 'Research complete: partial success' : 'Research complete'),
        h('div', { class: 'rs-reveal-name' }, d.name),
        h('div', { class: 'rs-disc-tags' }, fieldChip(d.field), h('span', { class: 'rs-muted' }, d.classification)),
        design ? h('div', { class: 'rs-design-pic big' }, img) : null,
        h('div', { class: 'rs-disc-desc' }, d.description),
        d.effects.length || d.drawbacks.length ? h('div', null, h('div', { class: 'section-title' }, 'Active now, across the city'), h('div', { class: 'rs-effects' }, ...d.effects.map((e) => h('span', { class: 'pos' }, describeEffect(e))), ...d.drawbacks.map((e) => h('span', { class: 'neg' }, describeEffect(e))))) : null,
        design ? h('div', null, h('div', { class: 'section-title' }, (design.version ?? 1) > 1 ? 'The next version of your building' : 'A building only your city has'), rowsEl(designRows(design, st ? r.costOf(st) : design.stats.cost))) : null,
        retro && !retro.applied ? h('div', null, h('div', { class: 'section-title' }, 'You can now upgrade existing buildings'), h('div', { class: 'rs-muted' }, retro.summary)) : null,
        unlocked.length ? h('div', { class: 'hint small' }, `New policy available: ${unlocked.map((p) => p.name).join(', ')} (City Info → Policies).`) : null,
        d.opened.length ? h('div', null, h('div', { class: 'section-title' }, 'Unlocked experiments'), h('div', { class: 'rs-traits' }, ...d.opened.map((pid) => h('span', null, PRINCIPLE_BY_ID.get(pid)?.name ?? pid)))) : null,
        d.tags.length && !d.opened.length ? h('div', { class: 'hint small' }, `Your scientists learned ${d.tags.map((t) => TAG_NAMES[t] ?? t).join(' and ')}. This can unlock more experiments.`) : null,
      ),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn', onclick: () => { this.close(); this.game.ui.research.open({ discoveryId: d.id }); } }, 'See all results'),
        design ? h('button', { class: 'btn primary', onclick: () => { this.close(); this.game.ui.research.open({ designId: design.id }); } }, icon('build', 14), 'See the new building') : h('button', { class: 'btn primary', onclick: () => this.close() }, 'Back to the city'),
      ),
    );
    this.open();
  }
}

