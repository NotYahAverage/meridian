import { Rng } from '../core/rng';
import type { Game } from '../game/Game';
import { hashStr } from '../sim/research/Generate';
import { FEATURES, type FeatureId, MASSINGS, type Movement, ROOFS, WALLS, type WallKind, WINDOW_TYPES, wallPalette } from '../sim/style/Movements';
import { lockedBecause } from '../sim/design/Ideas';
import { h } from './dom';

/** A style being worked on: `id` is set when it is one of the player's own, already saved. */
export interface StyleDraft {
  id?: number;
  look: Movement;
}

/** Buildings the preview can show the style on. */
const SAMPLES = [
  { kind: 'midrise', label: 'Apartment block', w: 24, d: 18, floors: 8 },
  { kind: 'lowrise', label: 'Low-rise flats', w: 20, d: 16, floors: 4 },
  { kind: 'townhouse', label: 'Townhouses', w: 18, d: 12, floors: 3 },
  { kind: 'house', label: 'House', w: 12, d: 10, floors: 2 },
  { kind: 'shop', label: 'Shop', w: 14, d: 12, floors: 2 },
  { kind: 'office', label: 'Offices', w: 26, d: 20, floors: 8 },
  { kind: 'tower', label: 'Tower', w: 24, d: 24, floors: 20 },
];

const FRAMES = ['White', 'Warm stone', 'Charcoal', 'Bronze'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const WALL_NAME: Record<WallKind, string> = { render: 'Render', brick: 'Brick', stone: 'Stone', beton: 'Raw concrete', panel: 'Panels', timber: 'Timber', glass: 'Glass', siding: 'Siding' };

/** A new draft copied from any style, looking the same to start with. */
export function copyStyle(source: Movement): StyleDraft {
  const look = structuredClone(source);
  // A style of your own draws only the features it lists, so balconies the source hung by habit are listed.
  if (!look.explicit && look.axes.green + look.axes.heavy > -0.4 && !look.features.includes('balconies')) look.features.push('balconies');
  look.explicit = true;
  look.local = false;
  look.name = `${source.short} copy`;
  return { look };
}

/** Shows a building in a style on `img`, now or once it has been drawn. */
export function stylePicture(game: Game, img: HTMLImageElement, look: Movement, sample = SAMPLES[0], seed = 4242, yaw = (7 * Math.PI) / 6, big = false): void {
  const key = `style:${hashStr(JSON.stringify([look, sample.kind, seed, yaw, big]))}`;
  img.dataset.key = key;
  const show = (url: string) => {
    if (img.dataset.key !== key) return;
    img.src = url;
    img.classList.add('ready');
  };
  const ready = game.thumbs.request(key, { kind: 'building', style: sample.kind, w: sample.w, d: sample.d, floors: sample.floors, level: 3, seed, look: structuredClone(look), yaw, big }, show);
  if (ready) show(ready);
}

/** The editor: a live preview beside everything that makes up a style. */
export function styleEditor(game: Game, draft: StyleDraft, done: (saved: boolean) => void): HTMLElement {
  const look = draft.look;
  let sample = SAMPLES[0], seed = 4242, step = 7;
  const img = h('img', { class: 'ds-img', alt: 'Preview of the style', draggable: 'false' }) as HTMLImageElement;
  const draw = () => stylePicture(game, img, look, sample, seed, (step * Math.PI) / 6, true);
  const set = (change: () => void) => {
    change();
    draw();
  };

  // Only what the architects have learned (the idea cards) can be picked; what the style already uses stays.
  const known = game.city!.design.known();
  const select = (label: string, options: string[], value: number, on: (i: number) => void, lock?: (i: number) => string | null) => {
    const el = h('select', { class: 'select', 'aria-label': label }, ...options.map((o, i) => {
      const why = i === value ? null : lock?.(i);
      return h('option', { value: String(i), selected: i === value, disabled: !!why, title: why ?? '' }, why ? `${o} (locked: ${why})` : o);
    })) as HTMLSelectElement;
    el.onchange = () => set(() => on(Number(el.value)));
    return h('label', { class: 'field' }, h('span', null, label), el);
  };
  const colourInput = (label: string, value: number, on: (c: number) => void) => {
    const el = h('input', { type: 'color', 'aria-label': label, value: `#${value.toString(16).padStart(6, '0')}` }) as HTMLInputElement;
    el.onchange = () => set(() => on(parseInt(el.value.slice(1), 16)));
    return el;
  };
  const colours = (label: string, ...inputs: HTMLElement[]) => h('div', { class: 'field' }, h('span', null, label), h('div', { class: 'se-colours' }, ...inputs));
  const slider = (label: string, min: number, max: number, value: number, on: (v: number) => void) => {
    const el = h('input', { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(value), 'aria-label': label }) as HTMLInputElement;
    el.onchange = () => set(() => on(Number(el.value)));
    return h('label', { class: 'field' }, h('span', null, label), el);
  };
  /** Fresh colours that suit a material. */
  const paletteFor = (wall: WallKind) => {
    const r = new Rng(hashStr(wall, look.accent));
    return wallPalette(wall, r.next(), look.axes, r);
  };

  // Wall and base colours follow their material, so their swatches are rebuilt when it changes.
  const wallSwatches = h('div', null);
  const baseSwatch = h('div', null);
  const roofSwatch = h('div', null);
  const swatches = () => {
    wallSwatches.replaceChildren(colours('Wall colours', ...look.wallColors.map((c, i) => colourInput(`Wall colour ${i + 1}`, c, (v) => (look.wallColors[i] = v)))));
    baseSwatch.replaceChildren(colours('Ground floor colour', colourInput('Ground floor colour', look.baseColor, (v) => (look.baseColor = v))));
    roofSwatch.replaceChildren(colours('Roof colour', colourInput('Roof colour', look.roofColors[0], (v) => (look.roofColors = [v]))));
  };
  swatches();

  const name = h('input', { class: 'text-input', maxlength: '40', value: look.name, 'aria-label': 'Style name' }) as HTMLInputElement;
  name.oninput = () => (look.name = name.value);
  // Typing stays in the box; Esc still closes the studio.
  name.addEventListener('keydown', (e) => { if (e.code !== 'Escape') e.stopPropagation(); });

  const controls = h('div', { class: 'se-controls' },
    h('label', { class: 'field' }, h('span', null, 'Name'), name),
    select('Shape', MASSINGS.map(cap), MASSINGS.indexOf(look.massing), (i) => (look.massing = MASSINGS[i]), (i) => lockedBecause(known, 'massing', MASSINGS[i])),
    select('Walls', WALLS.map((w) => WALL_NAME[w]), WALLS.indexOf(look.wall), (i) => {
      look.wall = WALLS[i];
      look.wallColors = paletteFor(look.wall);
      swatches();
    }, (i) => lockedBecause(known, 'wall', WALLS[i])),
    wallSwatches,
    select('Ground floor', WALLS.map((w) => WALL_NAME[w]), WALLS.indexOf(look.base), (i) => {
      look.base = WALLS[i];
      look.baseColor = paletteFor(look.base)[0];
      swatches();
    }, (i) => lockedBecause(known, 'wall', WALLS[i])),
    baseSwatch,
    select('Roof', ROOFS.map(cap), ROOFS.indexOf(look.roof), (i) => {
      const was = look.roof;
      look.roof = ROOFS[i];
      if ((was === 'green') !== (look.roof === 'green')) look.roofColors = look.roof === 'green' ? [0x5f7a3c, 0x6b8243] : [0x3a3d42];
      swatches();
    }, (i) => lockedBecause(known, 'roof', ROOFS[i])),
    roofSwatch,
    select('Windows', [...WINDOW_TYPES], look.windows[0], (i) => (look.windows[0] = i)),
    select('Second window', [...WINDOW_TYPES], look.windows[1], (i) => (look.windows[1] = i)),
    select('Window frames', FRAMES, look.frameTone, (i) => (look.frameTone = i)),
    colours('Trim, accent and glass',
      colourInput('Trim colour', look.trim, (v) => (look.trim = v)),
      colourInput('Accent colour', look.accent, (v) => (look.accent = v)),
      colourInput('Glass colour', look.glass, (v) => (look.glass = v))),
    slider('Storey height', 2.7, 3.8, look.floorH, (v) => (look.floorH = v)),
    slider('Window spacing', 2.4, 4.4, look.bay, (v) => (look.bay = v)),
  );

  const features = h('div', { class: 'se-features' }, ...FEATURES.map((f) => {
    const why = look.features.includes(f.id) ? null : lockedBecause(known, 'feature', f.id);
    const box = h('input', { type: 'checkbox', checked: look.features.includes(f.id), disabled: !!why }) as HTMLInputElement;
    box.onchange = () => set(() => (look.features = box.checked ? [...look.features, f.id] : look.features.filter((x: FeatureId) => x !== f.id)));
    return h('label', { class: 'check', 'data-tip': why ? `Locked: ${why}` : f.look }, box, f.name);
  }));

  const kind = select('Preview on', SAMPLES.map((s) => s.label), 0, (i) => (sample = SAMPLES[i]));
  const turn = (by: number) => set(() => (step = (step + by + 12) % 12));
  const preview = h('div', { class: 'se-preview' },
    h('div', { class: 'ds-pic' }, img,
      h('button', { class: 'ds-turn left', 'aria-label': 'Turn left', onclick: () => turn(-1) }, '‹'),
      h('button', { class: 'ds-turn right', 'aria-label': 'Turn right', onclick: () => turn(1) }, '›')),
    h('div', { class: 'field-row' }, kind, h('button', { class: 'btn', onclick: () => set(() => seed++) }, 'Another building')),
    h('div', { class: 'ds-section' }, 'Features'),
    features,
  );
  draw();

  const save = () => {
    game.city!.style.save(look, draft.id);
    game.play('good');
    done(true);
  };
  return h('div', { class: 'se' }, preview,
    h('div', null, controls, h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', 'data-se': 'save', onclick: save }, draft.id === undefined ? 'Save style' : 'Save changes'),
      h('button', { class: 'btn', onclick: () => done(false) }, 'Cancel'))));
}
