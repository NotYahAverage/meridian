import { clamp, formatInt, formatMoney } from '../core/math';
import type { Game } from '../game/Game';
import type { LotFrame } from '../sim/buildings/Spawner';
import { agenda, CLERK, grantRequest, type Matter, orderWorks, UTILITIES, type UtilityKind, WORKS } from '../sim/mayor/Agenda';
import { COMPANIES, COMPANY_BY_ID, type Company } from '../sim/mayor/Companies';
import { type Decision, type Design, lotBox, mayorDecide, mayorPriority, mayorSwearIn, type Priority, type Proposal, STAGES, stageOf } from '../sim/mayor/Mayor';
import { IDEAS } from '../sim/design/Ideas';
import { GROUP_BY_ID, GROUPS } from '../sim/design/Tastes';
import { describePlace } from '../sim/research/Briefs';
import { SERVICE_BY_ID } from '../sim/services/ServiceTypes';
import { FEATURE_BY_ID } from '../sim/style/Movements';
import { ROOF_ICON } from './DesignStudio';
import { dossier, signature } from './Dossier';
import { siteFlare, stampBurst } from './signFx';
import { h } from './dom';
import { icon } from './icons';
import { Modal } from './Menus';

const PRIORITIES: [Priority, string, string][] = [['any', 'All', 'check'], ['commercial', 'Shops', 'shop'], ['office', 'Offices', 'office'], ['residential', 'Homes', 'home'], ['none', 'None', 'close']];

/** The wall swatch and roof shape a scheme is drawn with, as in the Design Studio. */
function drawing(d: Design): HTMLElement {
  const wall = IDEAS.find((i) => i.wall === d.look.wall);
  const roof = IDEAS.find((i) => i.roof === d.look.roof);
  const features = d.look.features.map((f) => FEATURE_BY_ID.get(f)?.name).filter(Boolean);
  return h('div', { class: 'mo-look', 'data-tip': [wall?.name, roof?.name, ...features].filter(Boolean).join(' · ') },
    h('span', { 'data-idea': wall?.id ?? '' }, h('i', { class: 'ds-swatch' })),
    icon(ROOF_ICON[roof?.id ?? ''] ?? 'home', 18),
  );
}

type View = 'desk' | 'meeting' | 'file' | 'report' | 'contacts';

const keyOf = (m: Matter) => `${m.kind}:${m.id ?? m.utility ?? m.service ?? m.zone ?? m.title}`;
const TABS: [View, string, string][] = [['desk', 'Desk', 'flag'], ['report', 'Report', 'stats'], ['contacts', 'Contacts', 'people']];
const ICONS: Record<Matter['kind'], string> = { meeting: 'build', petition: 'people', bike: 'bike', research: 'flask', works: 'power', request: 'build', zoning: 'zone', budget: 'stats', road: 'road', empty: 'people' };

/**
 * The mayor's office: what needs you, the city at a glance, what is being built
 * and the people you deal with. Every answer goes to the system that owns it.
 */
export class MayorDesk extends Modal {
  private view: View = 'desk';
  /** The matter whose paper is open. */
  private file = '';
  /** A paper just picked up slides onto the desk; redraws of it don't. */
  private fresh = false;
  private shown = '';
  private reply = '';
  private waiting = 0;
  private waitingStamp = '';
  /** The papers: sheet open, design on the model, and whose they are. */
  private page = 0;
  private pick = 1;
  private reading = -1;
  private readonly top = h('div', { class: 'mo-top' });
  private readonly content = h('div', { class: 'mo-content' });

  constructor(game: Game) {
    super(game, "Mayor's Office", 'mayor-modal');
    this.body.append(this.top, this.content);
    // Docked beside the city: the real streets are what's being discussed.
    this.el.classList.add('mayor-back');
  }

  override open(view: View = 'desk'): void {
    this.view = view;
    this.reply = '';
    this.game.setTool('inspect');
    super.open();
    this.render();
  }

  override close(): void {
    this.game.world?.ghost.clearBuilding();
    super.close();
  }

  /** Flies the city's camera to a place, keeping it clear of the papers on the left. */
  private look(x: number, z: number, distance = 260): void {
    const yaw = this.game.cam.goal.yaw, off = distance * 0.22;
    this.game.flyTo(x - Math.sin(yaw) * off, z + Math.cos(yaw) * off, distance);
  }

  /** Stands the drawing being read on its lot in the city. */
  private showDrawing(): void {
    const w = this.game.world;
    if (!w) return;
    const p = this.view === 'meeting' ? this.game.city!.mayor.open : undefined;
    if (!p) return w.ghost.clearBuilding();
    const d = p.designs[this.pick];
    w.ghost.showBuilding(`design:${p.id}:${this.pick}:${d.floors}:${d.look.wall}`, { obb: lotBox(p.site, d.w, d.d), y: p.site.y } as LotFrame, true, d);
  }

  /** How many matters are waiting, for the rail badge. */
  pending(): number {
    const city = this.game.city;
    if (!city) return 0;
    const stamp = this.stamp();
    if (stamp !== this.waitingStamp) {
      this.waitingStamp = stamp;
      this.waiting = agenda(city).length;
    }
    return this.waiting;
  }

  /** Re-renders while open, when something has changed. */
  update(): void {
    if (this.isOpen && this.stamp() !== this.shown) this.render();
  }

  private stamp(): string {
    const city = this.game.city!;
    // Papers being read aren't redrawn by the calendar.
    const day = this.view === 'meeting' || this.view === 'file' ? '' : city.clock.day;
    return `${city.name}:${city.mayor.version}:${city.bikeRequests.version}:${day}:${city.economy.money >= 0}`;
  }

  private see(fx: number, fz: number): void {
    this.close();
    this.game.flyTo(fx, fz, 220);
  }

  private go(view: View): void {
    this.fresh = view === 'file' || view === 'meeting';
    this.view = view;
    this.reply = '';
    this.game.play('paper');
    this.render();
  }

  /** Leaves the office for the screen or tool that handles something. */
  private leave(to: () => void): void {
    this.close();
    to();
  }

  private decide(p: Proposal, decision: Decision, slot = 0): void {
    // In co-op the answer goes to the host and there is nothing to report yet.
    const r = mayorDecide(this.game.city!, p.id, decision, slot) as ReturnType<typeof mayorDecide> | undefined;
    if (r) this.reply = r.ok ? r.reply ?? '' : r.error ?? '';
    this.waitingStamp = '';
    // The meeting is over once nothing is left to answer.
    if (!this.game.city!.mayor.open) this.view = 'desk';
    if (r && !r.ok) this.game.play('warning');
    this.render();
  }

  private render(): void {
    const city = this.game.city;
    if (!city) return;
    this.shown = this.stamp();
    const fresh = this.fresh;
    this.fresh = false;
    if (this.view === 'meeting' && !city.mayor.open) this.view = 'desk';
    const welcome = !city.mayor.sworn;
    if (welcome) this.view = 'desk';
    const matter = this.view === 'file' ? agenda(city).find((m) => keyOf(m) === this.file) : undefined;
    if (this.view === 'file' && !matter) this.view = 'desk';
    const tab = this.view === 'meeting' || this.view === 'file' ? 'desk' : this.view;
    const top: (HTMLElement | null)[] = [
      this.masthead(),
      welcome ? null : h('div', { class: 'mo-tabs', role: 'tablist' }, ...TABS.map(([v, label, glyph]) => h('button', { class: v === tab ? 'on' : '', role: 'tab', 'data-view': v, 'aria-selected': String(v === tab), onclick: () => this.go(v) }, icon(glyph, 14), label))),
      this.reply ? h('blockquote', { class: 'mo-reply' }, this.reply) : null,
    ];
    this.top.replaceChildren(...top.filter((x) => x !== null));
    this.content.replaceChildren(welcome ? this.welcome() : this.view === 'meeting' ? this.meeting() : matter ? this.paper(matter) : this.view === 'report' ? this.report() : this.view === 'contacts' ? this.contacts() : this.desk());
    this.body.dataset.view = welcome || matter ? 'meeting' : this.view;
    if (fresh) this.content.querySelector('.doc')?.classList.add('fresh');
    this.showDrawing();
  }

  /** The first meeting: the clerk's letter, signed to take office. */
  private welcome(): HTMLElement {
    const city = this.game.city!;
    const letter = (): Node[] => [
      h('p', null, `Mayor, welcome. ${city.name} is empty land and one road in. I will bring you whatever needs a decision.`),
      h('h3', null, 'First'),
      h('ol', { class: 'doc-terms' }, h('li', null, 'Draw a street from the highway.'), h('li', null, 'Zone land for homes and shops.'), h('li', null, 'Give them power, water and sewage.')),
    ];
    const footer = this.signFoot('Take office', 'Sign, or press Enter', 'Sworn in', () => {
      mayorSwearIn(city);
      // The tutorial takes over from here when it was asked for.
      if (this.game.ui.guide.running) this.close();
      else this.render();
    });
    return dossier({ reference: 'File 000', title: 'Your first day', from: `${CLERK.rep}, ${CLERK.name}`, pages: [['Welcome', letter]], page: 0, onPage: () => {}, footer });
  }

  private masthead(): HTMLElement {
    const city = this.game.city!;
    const e = city.economy;
    const net = sum(e.projection.income) - sum(e.projection.expense);
    const spare = (k: UtilityKind) => city.utilities.totals[k].production - city.utilities.totals[k].consumption;
    const fig = (label: string, value: string, bad = false) => h('div', { class: bad ? 'bad' : '' }, h('b', null, value), h('span', null, label));
    return h('header', { class: 'mo-mast' },
      h('div', { class: 'mo-title' }, h('b', null, `Mayor of ${city.name}`), h('span', null, city.clock.dateString())),
      fig('Treasury', e.unlimited ? '∞' : formatMoney(e.money, true), e.money < 0 && !e.unlimited),
      fig('Per month', `${net >= 0 ? '+' : ''}${formatMoney(net, true)}`, net < 0),
      fig('Residents', formatInt(city.stats.population)),
      fig('Jobs', formatInt(city.stats.jobs)),
      fig('Power spare', `${spare('power').toFixed(1)} MW`, spare('power') < 0),
      fig('Water spare', `${formatInt(Math.round(spare('water')))} m³`, spare('water') < 0),
      fig('Happiness', `${Math.round(city.stats.happiness)}%`, city.stats.population > 0 && city.stats.happiness < 45),
    );
  }

  // ── Desk ──────────────────────────────────────────────────────────────────

  private desk(): HTMLElement {
    const city = this.game.city!;
    const matters = agenda(city);
    const works = [...city.buildings.all.values()].filter((b) => b.kind === 'service' && b.progress < 1);
    const power = (glyph: string, label: string, act: () => void) => h('button', { class: 'btn', onclick: () => this.leave(act) }, icon(glyph, 16), label);
    const tb = () => this.game.ui.toolbar;
    return h('div', { class: 'mo-desk' },
      h('div', { class: 'mo-col' },
        h('h3', { class: 'mo-h' }, matters.length ? `To sign · ${matters.length}` : 'To sign'),
        matters.length ? h('ul', { class: 'mo-matters' }, ...matters.map((m) => this.matter(m))) : h('div', { class: 'mo-status' }, icon('check', 24), 'Nothing is waiting.'),
      ),
      h('div', { class: 'mo-col' },
        h('h3', { class: 'mo-h' }, 'Under construction'),
        city.mayor.projects.length || works.length ? null : h('div', { class: 'mo-sub' }, 'Nothing on site.'),
        ...city.mayor.projects.map((x) => this.project(x)),
        ...works.slice(0, 4).map((b) => h('div', { class: 'mo-work' }, h('span', null, SERVICE_BY_ID.get(b.typeId)?.name ?? 'Public works'), h('i', null, h('u', { style: { width: `${Math.round(b.progress * 100)}%` } })), h('button', { class: 'btn small', 'aria-label': 'See the site', onclick: () => this.see(b.cx, b.cz) }, icon('eye', 12)))),
        h('h3', { class: 'mo-h' }, 'Your powers'),
        h('div', { class: 'mo-powers' },
          power('zone', 'Zone land', () => tb().select('zoning')),
          power('build', 'Build', () => tb().select('services')),
          power('stats', 'Budget', () => this.game.ui.openPanel('budget')),
          power('check', 'Policies', () => this.game.ui.openPanel('policies')),
          power('flask', 'Research', () => this.game.ui.research.open()),
          power('brush', 'Design', () => this.game.ui.studio.open()),
        ),
        this.priorities(),
      ),
    );
  }

  private matter(m: Matter): HTMLElement {
    const acts: HTMLElement[] = [h('button', {
      class: 'btn small primary',
      onclick: () => {
        if (m.kind === 'meeting') return this.read();
        this.file = keyOf(m);
        this.go('file');
        if (m.x !== undefined) this.look(m.x, m.z!);
      },
    }, 'Open file')];
    if (m.x !== undefined) acts.push(h('button', { class: 'btn small', 'aria-label': 'Show in the city', 'data-tip': 'Show in the city', onclick: () => this.look(m.x!, m.z!) }, icon('eye', 12)));
    return h('li', { class: `mo-matter${m.urgent ? ' urgent' : ''}`, 'data-matter': m.kind },
      icon(ICONS[m.kind], 18),
      h('div', null, h('span', { class: 'mo-sub' }, m.from), h('b', null, m.title), h('span', { class: 'mo-sub' }, m.note)),
      h('div', { class: 'mo-acts' }, ...acts),
    );
  }

  /** The signature line at the foot of a paper: a stamp lands, then it is done. */
  private signFoot(title: string, note: string, word: string, run: () => { x: number; z: number } | void): HTMLElement {
    const city = this.game.city!;
    const footer: HTMLElement = h('footer', { class: 'doc-foot', 'data-stamp': word },
      h('div', null, h('b', null, title), h('span', null, note)),
      signature(`Mayor of ${city.name}`, () => {
        // Where the paper is now: it slides away before the money leaves.
        const from = footer.getBoundingClientRect();
        footer.classList.add('stamped');
        // The sound and the jolt wait for the falling stamp to hit.
        stampBurst(from.right - 110, from.top + from.height / 2);
        setTimeout(() => this.game.play('stamp'), 150);
        footer.closest('.doc')?.classList.add('jolt');
        // Time to see the stamp land, then the paper is filed away and the city answers.
        setTimeout(() => {
          footer.closest('.doc')?.classList.add('filed');
          this.game.play('paper');
        }, 850);
        setTimeout(() => {
          if (this.game.city !== city) return;
          const before = city.economy.money;
          const site = run();
          this.payoff(Math.round(before - city.economy.money), from, site || undefined);
        }, 1150);
      }, () => this.game.play('pen')),
    );
    return footer;
  }

  /** What the signature bought: the money leaves the desk and dust rises on the site. */
  private payoff(spent: number, from: DOMRect, site?: { x: number; z: number }): void {
    if (spent > 0 && from.width) {
      const chip = h('div', { class: 'mo-chip', style: { left: `${from.left + 24}px`, top: `${from.top}px` } }, `−${formatMoney(spent)}`);
      chip.onanimationend = () => chip.remove();
      document.body.append(chip);
    }
    const w = this.game.world;
    if (!site || !w) return;
    const y = this.game.city!.terrain.heightAt(site.x, site.z);
    this.look(site.x, site.z, 200);
    // Twice, so it is still rising when the camera arrives.
    // Once the camera has mostly arrived.
    setTimeout(() => {
      siteFlare(w.ghost.group, site.x, y, site.z);
      w.effects.burst(site.x, y, site.z, 26, 90);
    }, 700);
  }

  /** One matter written up: signing it is how the mayor gets it done. */
  private paper(m: Matter): HTMLElement {
    const city = this.game.city!;
    const done = (text: string, ok = true) => {
      this.reply = text;
      this.waitingStamp = '';
      this.view = 'desk';
      if (!ok) this.game.play('warning');
      this.render();
    };
    const clauses: [string, string, () => void][] = [];
    let order: [string, string, () => void];
    switch (m.kind) {
      case 'petition':
        order = ['Give your promise', 'Promised', () => { city.people.answer(m.id!, true); done('Promise made. They will hold you to it.'); }];
        clauses.push(['Refuse', 'They will remember', () => { city.people.answer(m.id!, false); done('Refused.'); }]);
        break;
      case 'bike':
        order = ['Fund the lanes', 'Funded', () => { const r = city.bikeRequests.approve(m.id!); done(r.ok ? 'The lanes are in.' : r.error ?? '', r.ok); }];
        clauses.push(['Decline', 'No lanes', () => { city.bikeRequests.decline(m.id!); done('Declined.'); }]);
        break;
      case 'works':
        order = ['Order the works', 'Approved', () => { const r = orderWorks(city, m.utility!); done(`${WORKS.rep}: “${r.ok ? 'Crews are on it.' : r.error}”`, r.ok); if (r.ok && r.x !== undefined) return { x: r.x, z: r.z! }; }];
        clauses.push(['Research instead', 'Ask the scientists', () => this.leave(() => this.game.ui.research.open())]);
        break;
      case 'request':
        order = ['Authorise construction', 'Approved', () => { const r = grantRequest(city, m.service!, { x: m.x!, z: m.z! }); done(r.ok ? 'Approved. Crews are on their way.' : r.error ?? '', r.ok); if (r.ok) return { x: m.x!, z: m.z! }; }];
        break;
      case 'research':
        order = ['Call the scientists in', 'Summoned', () => this.leave(() => this.game.ui.research.open({ tab: 'centres', centreId: m.id }))];
        break;
      case 'zoning':
        order = ['Issue a zoning order', 'Ordered', () => this.leave(() => this.game.ui.toolbar.pickZone(m.zone!))];
        break;
      case 'road':
        order = ['Order the first street', 'Ordered', () => this.leave(() => this.game.ui.toolbar.openCategory('roads'))];
        break;
      case 'budget':
        order = ['Call for the books', 'Seen', () => this.leave(() => this.game.ui.openPanel('budget'))];
        break;
      default:
        order = ['Order an inspection', 'Ordered', () => { if (m.x !== undefined) this.look(m.x, m.z!); done(m.x !== undefined ? 'Take a look.' : 'Noted.'); }];
    }
    clauses.push(['Not now', 'Back to the desk', () => this.go('desk')]);
    const sheet = (): Node[] => [
      h('p', null, m.title),
      h('dl', { class: 'doc-facts' }, h('dt', null, 'From'), h('dd', null, m.from), h('dt', null, 'Particulars'), h('dd', null, m.note), h('dt', null, 'Priority'), h('dd', null, m.urgent ? 'Urgent' : 'Routine')),
      h('ul', { class: 'doc-answers' }, ...clauses.map(([label, note, run]) => h('li', null, h('button', { class: 'doc-clause', onclick: run }, h('b', null, label), h('span', null, note))))),
    ];
    const [title, word, run] = order;
    return dossier({ reference: m.kind.toUpperCase(), title, from: m.from, pages: [['Paper', sheet]], page: 0, onPage: () => {}, footer: this.signFoot(title, 'Sign, or press Enter', word, run) });
  }

  private priorities(): HTMLElement {
    const city = this.game.city!;
    return h('div', { class: 'mo-priority', role: 'group', 'aria-label': 'Development priority' }, h('span', null, 'Invite'),
      ...PRIORITIES.map(([v, label, glyph]) => h('button', { class: v === city.mayor.priority ? 'on' : '', 'aria-pressed': String(v === city.mayor.priority), onclick: () => { mayorPriority(city, v); this.render(); } }, icon(glyph, 14), label)));
  }

  // ── Meeting ───────────────────────────────────────────────────────────────

  private relations(c: Company): HTMLElement {
    const mayor = this.game.city!.mayor;
    const r = mayor.relation(c.id);
    const terms = mayor.terms(c.id);
    return h('div', { class: 'mo-company' },
      h('div', null,
        h('div', { class: 'mo-name' }, c.name),
        h('div', { class: 'mo-sub' }, `${c.rep}, ${c.role}`),
      ),
      r.memory.length
        ? h('div', { class: 'mo-memory' }, ...r.memory.slice(0, 6).map((n) => h('b', { class: n.delta < 0 ? 'bad' : 'good', 'data-tip': n.text }, `${n.delta > 0 ? '+' : '−'}${Math.abs(n.delta)}`)))
        : null,
      h('div', { class: 'mo-standing', 'data-tip': 'How they see City Hall. It sets how often they come, what they offer and what they ask.' },
        h('div', { class: 'mo-meter' }, h('i', { style: { left: `${(r.standing + 100) / 2}%` } })),
        h('div', { class: `mo-sub tier-${terms.tier}` }, `Relations: ${terms.label}`),
      ),
    );
  }

  /** Opens the developer's file, with the camera on their site. */
  private read(): void {
    const p = this.game.city!.mayor.open;
    if (!p) return;
    if (this.reading !== p.id) {
      this.reading = p.id;
      this.page = 0;
      this.pick = 1;
    }
    this.go('meeting');
    const d = p.designs[this.pick];
    const box = lotBox(p.site, d.w, d.d);
    this.look(box.cx, box.cz);
  }

  private meeting(): HTMLElement {
    const city = this.game.city!;
    const mayor = city.mayor;
    const p = mayor.open!;
    const c = COMPANY_BY_ID.get(p.company)!;
    const terms = mayor.terms(c.id);
    const kind = p.trade === 'office' ? 'Offices' : p.trade === 'residential' ? 'Housing' : 'Commerce';
    const days = Math.max(0, p.expires - city.clock.day);
    const where = `${p.street}, ${describePlace(city, p.site.fx, p.site.fz)}`;
    const rows = p.designs.map((d, i) => ({ d, fx: mayor.effects(p, i), cost: mayor.contribution(p, i) }));
    const d = p.designs[this.pick];
    const cost = mayor.contribution(p, this.pick);
    const show = (i: number) => { this.pick = i; this.game.play('paper'); this.render(); };

    const table = (entries: [string, (r: (typeof rows)[number]) => string][]) => h('table', { class: 'doc-table' },
      h('thead', null, h('tr', null, h('th', null, ''), ...rows.map((r, i) => h('th', { class: i === this.pick ? 'on' : '' }, r.d.name)))),
      h('tbody', null, ...entries.map(([label, f]) => h('tr', null, h('th', null, label), ...rows.map((r, i) => h('td', { class: i === this.pick ? 'on' : '' }, f(r)))))),
    );
    const letter = (): Node[] => [
      h('p', null, `Mayor, ${c.name} asks leave to build on a lot of ${p.site.w} × ${p.site.d} m at ${where}. We bring three designs and will pay to build the one you authorise. We ask the city to contribute to the streets and services around it.`),
      h('p', null, c.about),
      h('dl', { class: 'doc-facts' }, ...([['Applicant', c.name], ['Represented by', `${c.rep}, ${c.role}`], ['Purpose', kind], ['Location', where], ['Standing with City Hall', terms.label], ['Answer due', `${days} days`]] as const).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
    ];
    const designs = (): Node[] => [
      h('h3', null, 'Which one gets built?'),
      h('div', { class: 'doc-plates' }, ...rows.map(({ d: x }, i) => {
        const img = h('img', { alt: `Drawing of ${x.name}` });
        const url = this.game.thumbs.request(`mayor:${p.id}:${i}:${x.floors}:${x.look.wall}:${x.look.wallColors[0]}`,
          { kind: 'building', style: x.style, w: x.w, d: x.d, floors: x.floors, level: x.level, seed: x.seed, look: x.look, big: true }, (u) => (img.src = u));
        if (url) img.src = url;
        return h('button', { class: `doc-plate${i === this.pick ? ' on' : ''}`, 'aria-pressed': String(i === this.pick), onclick: () => show(i) },
          img, h('b', null, `${'ABC'[i]}. ${x.name}`), h('span', null, `${x.w} × ${x.d} m · ${x.floors} floor${x.floors > 1 ? 's' : ''}`), drawing(x));
      })),
      h('div', { class: 'doc-note' }, 'The chosen drawing stands on its lot in the city.'),
      h('h3', null, 'Another style'),
      h('div', { class: 'mo-styles' },
        ...city.style.movements.slice(-6).map((mv) => h('button', { class: 'btn small', disabled: !!p.changed, 'data-tip': 'Redraw all three: you pay +15%, +1 mo', onclick: () => this.decide(p, 'style', mv.id + 1) }, h('i', { style: { background: `#${mv.wallColors[0].toString(16).padStart(6, '0')}` } }), mv.name)),
        h('button', { class: 'btn small', onclick: () => this.leave(() => this.game.ui.studio.open({ tab: 'styles' })) }, icon('plus', 12), 'New style'),
      ),
    ];
    const figures = (): Node[] => [table([
      ['Floors', (r) => String(r.d.floors)],
      ['Footprint', (r) => `${r.d.w} × ${r.d.d} m`],
      ['Developer spends', (r) => formatMoney(r.d.cost, true)],
      ['City pays', (r) => formatMoney(r.cost)],
      ['Build time', (r) => `${r.d.months} mo`],
      [p.trade === 'residential' ? 'Homes' : 'Jobs', (r) => formatInt(r.fx.households || r.fx.jobs)],
      ['Tax a month', (r) => formatMoney(r.fx.tax)],
      ['Power', (r) => `${r.fx.power.toFixed(1)} MW${r.fx.short.includes('power') ? ' (short)' : ''}`],
      ['Water', (r) => `${Math.round(r.fx.water)} m³${r.fx.short.includes('water') ? ' (short)' : ''}`],
    ])];
    const risk = mayor.walkRisk();
    const answer = (label: string, effect: string, decision: Decision, off = false) =>
      h('li', null, h('button', { class: 'doc-clause', disabled: off, onclick: () => this.decide(p, decision) }, h('b', null, label), h('span', null, off ? 'Already used' : effect)));
    const conditions = (): Node[] => [
      h('ol', { class: 'doc-terms' },
        h('li', null, `The applicant builds at its own expense. The city contributes ${formatMoney(cost)} on signature.`),
        h('li', null, `The work follows drawing ${'ABC'[this.pick]} and takes about ${d.months} months.`),
        h('li', null, `This offer lapses in ${days} days.`),
      ),
      h('h3', null, 'Or answer back'),
      h('ul', { class: 'doc-answers' },
        answer('Build lower', 'Smaller, one month more', 'lower', !!p.changed),
        answer('Haggle', `Cheaper; walk risk ${risk < 0.12 ? 'low' : risk < 0.25 ? 'medium' : 'high'}`, 'negotiate', !!p.negotiated),
        answer('Decide later', '60 days more, price up 10%', 'postpone', !!p.postponed),
        answer('Reject', 'Hurts relations', 'reject'),
      ),
    ];
    const can = city.economy.canAfford(cost);
    const footer = can
      ? this.signFoot(`Authorise ${d.name}`, `City pays ${formatMoney(cost)}`, 'Approved', () => {
        if (mayor.open?.id !== p.id) return;
        this.decide(p, 'approve', this.pick);
        return { x: p.site.fx, z: p.site.fz };
      })
      : h('footer', { class: 'doc-foot' }, h('div', null, h('b', null, `Authorise ${d.name}`), h('span', null, `The city cannot pay ${formatMoney(cost)}`)));
    return dossier({ reference: `File ${String(p.id).padStart(3, '0')}`, title: `Application to build: ${kind.toLowerCase()}`, from: c.name, pages: [['Letter', letter], ['Designs', designs], ['Figures', figures], ['Terms', conditions]], page: this.page, onPage: (i) => { this.page = i; this.game.play('paper'); this.render(); }, footer });
  }

  // ── Report and contacts ───────────────────────────────────────────────────

  private report(): HTMLElement {
    const city = this.game.city!;
    const e = city.economy;
    const table = (title: string, rows: [string, string, boolean?][]) => h('section', null, h('h3', { class: 'mo-h' }, title),
      rows.length ? h('dl', { class: 'mo-ledger' }, ...rows.flatMap(([k, v, bad]) => [h('dt', null, k), h('dd', { class: bad ? 'bad' : '' }, v)])) : h('div', { class: 'mo-sub' }, 'Nothing yet.'));
    const money = (o: Partial<Record<string, number>>, sign: string): [string, string, boolean][] => Object.entries(o).filter(([, v]) => Math.round(v ?? 0)).map(([k, v]) => [k, `${sign}${formatMoney(v!)}`, sign === '−']);
    // Your record: what organisations and residents remember of you, latest first.
    const record = [
      ...COMPANIES.flatMap((c) => city.mayor.relation(c.id).memory.map((n) => ({ day: n.day, who: c.name, text: n.text, delta: n.delta }))),
      ...city.people.memories.map((n) => ({ day: n.day, who: GROUP_BY_ID.get(n.group)!.name, text: n.why, delta: n.delta })),
    ].sort((a, b) => b.day - a.day).slice(0, 10);
    return h('div', { class: 'mo-report' },
      table('Money, per month', [...money(e.projection.income, '+'), ...money(e.projection.expense, '−')]),
      table('Infrastructure, used / made', (Object.keys(UTILITIES) as UtilityKind[]).map((k) => {
        const t = city.utilities.totals[k];
        const n = (v: number) => (k === 'power' ? v.toFixed(1) : formatInt(Math.round(v)));
        return [UTILITIES[k].label, `${n(t.consumption)} / ${n(t.production)} ${UTILITIES[k].unit}`, t.shortfall > 0];
      })),
      table('Demand', (['residential', 'commercial', 'industrial', 'office'] as const).map((k) => [k[0].toUpperCase() + k.slice(1), `${Math.round(city.demand.value[k])}%`])),
      table('Your record', record.map((n) => [`${n.who}: ${n.text}`, `${n.delta > 0 ? '+' : '−'}${Math.abs(Math.round(n.delta))}`, n.delta < 0])),
    );
  }

  private contacts(): HTMLElement {
    const city = this.game.city!;
    const card = (name: string, who: string, about: string, state: string) => h('article', { class: 'mo-contact' }, h('div', { class: 'mo-name' }, name), h('div', { class: 'mo-sub' }, who), h('p', null, about), h('div', { class: 'mo-sub' }, state));
    const centres = [...city.research.centers.values()];
    const short = (Object.keys(UTILITIES) as UtilityKind[]).some((k) => city.utilities.totals[k].shortfall > 0);
    return h('div', { class: 'mo-contacts' },
      h('h3', { class: 'mo-h' }, 'Developers'),
      ...COMPANIES.map((c) => h('article', { class: 'mo-contact' }, this.relations(c), h('p', null, c.about), h('div', { class: 'mo-sub' }, icon('clock', 12), city.mayor.status(c)))),
      h('h3', { class: 'mo-h' }, 'Administration'),
      card(WORKS.name, `${WORKS.rep}, ${WORKS.role}`, WORKS.about, short ? 'Dealing with a shortage.' : 'No shortages.'),
      card('Research', centres.length ? `${centres.length} centre${centres.length > 1 ? 's' : ''}` : 'No centre yet', 'Turns city problems into new buildings and bonuses, if you pay.', centres.some((c) => c.active) ? 'Work under way.' : 'Waiting for a commission.'),
      h('h3', { class: 'mo-h' }, 'Residents'),
      h('div', { class: 'mo-groups' }, ...GROUPS.map((g) => {
        const mood = Math.round(city.people.mood(g.id));
        return h('div', { class: 'mo-work', 'data-tip': `${g.members}: mood ${mood}%` }, h('span', null, g.name), h('i', null, h('u', { style: { width: `${mood}%`, background: g.color } })));
      })),
    );
  }

  private head(title: string, left: string, site: { fx: number; fz: number }): HTMLElement {
    return h('div', { class: 'mo-head' },
      h('b', null, title),
      h('span', { class: 'mo-sub' }, icon('clock', 12), left),
      h('button', { class: 'btn small', 'data-tip': 'See the site', onclick: () => this.see(site.fx, site.fz) }, icon('eye', 13), 'Site'),
    );
  }

  private project(p: Proposal): HTMLElement {
    const b = this.game.city!.buildings.get(p.buildingId!);
    const d = p.designs[p.chosen!];
    const progress = b?.progress ?? 0;
    const stage = stageOf(progress);
    return h('section', { class: 'mo-project' },
      this.head(`${d.name} · ${p.street}`, `${Math.max(1, Math.ceil((1 - progress) * d.months))} mo`, p.site),
      h('ol', { class: 'mo-stages' }, ...STAGES.map((s, i) => h('li', { class: i < stage ? 'done' : i === stage ? 'now' : '', 'data-tip': s.label },
        h('i', null, h('u', { style: { width: `${i < stage ? 100 : i > stage ? 0 : clamp((progress - s.from) / ((STAGES[i + 1]?.from ?? 1) - s.from), 0, 1) * 100}%` } })), i === stage ? s.label : ''))),
    );
  }
}

const sum = (o: Partial<Record<string, number>>) => Object.values(o).reduce<number>((n, v) => n + (v ?? 0), 0);
