/** The research bench: a live schematic of one experiment. Inputs feed an apparatus that fills with progress.
 *  Pipe thickness = chance of success, wobble = risk, flow speed = time. Hovering a decision option previews it. */
const NS = 'http://www.w3.org/2000/svg';

export interface BenchInput { name: string; sub: string; ok: boolean }
export interface BenchState {
  inputs: BenchInput[];
  /** 0..1 */
  progress: number;
  /** 0..1 chance of success */
  chance: number;
  /** Days still to run; drives flow speed. */
  daysLeft: number;
  /** Waiting for the player. */
  paused: boolean;
  /** Not started: the apparatus reads the chance instead of progress. */
  idle?: boolean;
  output: string;
  /** Hands the output's picture to the callback once it is rendered. */
  picture?: (set: (url: string) => void) => void;
}
export interface Bench { el: SVGSVGElement; preview(chance: number | null, days?: number): void }

const W = 760, H = 250, AX = 320, AY = 40, AW = 110, AH = 170, OX = 590;

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

function wobble(x0: number, y0: number, x1: number, y1: number, amp: number, ph: number): string {
  const N = 8;
  let d = `M${x0},${y0}`;
  for (let i = 1; i <= N; i++) {
    const t = i / N;
    const y = y0 + (y1 - y0) * t * t * (3 - 2 * t) + (i < N ? Math.sin(ph * 2 + i * 1.9 + y0) * amp : 0);
    d += ` L${(x0 + (x1 - x0) * t).toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

export function createBench(s: BenchState): Bench {
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'rs-bench', role: 'img', 'aria-label': `${s.output}: ${Math.round(s.progress * 100)}% done, ${Math.round(s.chance * 100)}% chance` });
  const n = Math.max(1, s.inputs.length);
  const ys = s.inputs.map((_, i) => (n === 1 ? H / 2 : 36 + (i * (H - 72)) / (n - 1)));
  const pipes = s.inputs.map((inp, i) => {
    const y = ys[i];
    const g = svgEl('g', { class: `rs-bn${inp.ok ? '' : ' off'}` }, svg);
    svgEl('rect', { x: 14, y: y - 22, width: 160, height: 44 }, g);
    svgEl('text', { x: 26, y: y - 3, class: 'rs-bt' }, g, inp.name);
    svgEl('text', { x: 26, y: y + 14, class: 'rs-bs' }, g, inp.sub);
    return { y, p: svgEl('path', { class: 'rs-pipe' }, svg), f: svgEl('path', { class: 'rs-flow' }, svg) };
  });
  const out = svgEl('path', { class: 'rs-pipe' }, svg);
  const outf = svgEl('path', { class: 'rs-flow' }, svg);
  svgEl('rect', { x: AX, y: AY, width: AW, height: AH, class: 'rs-app' }, svg);
  const fh = (AH - 8) * (s.idle ? s.chance : s.progress);
  svgEl('rect', { x: AX + 4, y: AY + AH - 4 - fh, width: AW - 8, height: fh, class: `rs-fill${s.paused ? ' paused' : s.idle ? ' idle' : ''}` }, svg);
  for (let i = 1; i < 6; i++) svgEl('line', { x1: AX, x2: AX + 12, y1: AY + (i * AH) / 6, y2: AY + (i * AH) / 6, class: 'rs-tick' }, svg);
  svgEl('text', { x: AX + AW / 2, y: AY + AH / 2 + 8, 'text-anchor': 'middle', class: 'rs-bp' }, svg, `${Math.round((s.idle ? s.chance : s.progress) * 100)}%`);
  svgEl('text', { x: AX + AW / 2, y: AY - 10, 'text-anchor': 'middle', class: 'rs-bs' }, svg, s.idle ? 'CHANCE' : s.paused ? 'WAITING FOR YOU' : 'RUNNING');
  // Output: the thing being worked toward, still a blueprint.
  const bld = svgEl('g', {}, svg);
  svgEl('rect', { x: OX, y: 60, width: 150, height: 115, class: 'rs-out' }, bld);
  if (s.picture) {
    const image = svgEl('image', { x: OX + 3, y: 63, width: 144, height: 109 }, bld);
    s.picture((url) => image.setAttribute('href', url));
  } else for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) svgEl('rect', { x: OX + 16 + c * 32, y: 84 + r * 26, width: 18, height: 14, class: 'rs-win' }, bld);
  // Two short lines, split at a space.
  const words = s.output.split(' ');
  let l1 = '';
  while (words.length && (l1 + ' ' + words[0]).trim().length <= 20) l1 = (l1 + ' ' + words.shift()).trim();
  const l2 = words.join(' ');
  svgEl('text', { x: OX + 75, y: 192, 'text-anchor': 'middle', class: 'rs-bt' }, svg, l1 || l2.slice(0, 20));
  if (l1 && l2) svgEl('text', { x: OX + 75, y: 210, 'text-anchor': 'middle', class: 'rs-bt' }, svg, l2.length > 22 ? `${l2.slice(0, 21)}…` : l2);

  let shownChance = s.chance;
  let target = s.chance;
  let days = s.daysLeft;
  let frames = 0;
  const draw = (now: number): void => {
    frames++;
    if (!svg.isConnected && frames > 8) return; // dialog re-rendered or closed
    if (svg.getBoundingClientRect().width === 0) { requestAnimationFrame(draw); return; } // dialog hidden: skip the work
    shownChance += (target - shownChance) * 0.18;
    const w = 2 + shownChance * 9;
    const amp = (1 - shownChance) * 9;
    const dur = s.paused ? 0 : Math.max(0.3, 2.4 - days / 12);
    const ph = now / 500;
    for (const { p, f, y } of pipes) {
      const d = wobble(174, y, AX, AY + AH / 2 + (y - H / 2) / 4, amp, ph);
      p.setAttribute('d', d); f.setAttribute('d', d);
      p.setAttribute('stroke-width', w.toFixed(1)); f.setAttribute('stroke-width', Math.max(1.5, w / 3).toFixed(1));
      (f as SVGElement).style.animationDuration = dur ? `${dur}s` : '0s';
      (f as SVGElement).style.opacity = dur ? '1' : '0';
    }
    const d = wobble(AX + AW, AY + AH / 2, OX, 120, amp, ph + 1.3);
    out.setAttribute('d', d); outf.setAttribute('d', d);
    out.setAttribute('stroke-width', w.toFixed(1)); outf.setAttribute('stroke-width', Math.max(1.5, w / 3).toFixed(1));
    (outf as SVGElement).style.animationDuration = dur ? `${dur}s` : '0s';
    (outf as SVGElement).style.opacity = dur ? '1' : '0';
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  return {
    el: svg,
    preview(chance, d) {
      target = chance ?? s.chance;
      days = d ?? s.daysLeft;
    },
  };
}
