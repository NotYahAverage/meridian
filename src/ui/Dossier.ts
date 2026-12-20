import { h } from './dom';

/** A folder of official papers: tabbed sheets, a reference line and a place to sign. */
export function dossier(opts: { reference: string; title: string; from: string; pages: [string, () => Node[]][]; page: number; onPage: (i: number) => void; footer?: Node }): HTMLElement {
  const page = Math.min(opts.page, opts.pages.length - 1);
  return h('article', { class: 'doc' },
    h('nav', { class: 'doc-tabs', role: 'tablist' }, ...opts.pages.map(([label], i) => h('button', { class: i === page ? 'on' : '', role: 'tab', 'aria-selected': String(i === page), onclick: () => opts.onPage(i) }, label))),
    h('div', { class: 'doc-sheet' },
      h('header', { class: 'doc-head' }, h('div', null, h('h2', null, opts.title), h('div', null, opts.from)), h('div', { class: 'doc-ref' }, opts.reference, h('br'), `Sheet ${page + 1} of ${opts.pages.length}`)),
      ...opts.pages[page][1](),
      opts.footer ?? null,
    ),
  );
}

/** The signature line. `done` runs once enough has been written, or on Enter (which writes a flourish). */
export function signature(label: string, done: () => void, nib: () => void = () => {}): HTMLElement {
  const canvas = h('canvas', { class: 'doc-sign', width: 640, height: 128, tabindex: 0, role: 'button', 'aria-label': `${label}. Draw your signature, or press Enter.` }) as HTMLCanvasElement;
  const fill = h('i', null);
  const g = canvas.getContext('2d')!;
  g.strokeStyle = '#1d2f5e';
  g.lineCap = g.lineJoin = 'round';
  type Point = { x: number; y: number };
  let last: Point | null = null;
  let width = 5, inked = 0, scratched = 0, signed = false;
  const at = (e: PointerEvent): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
  };
  const finish = () => {
    if (signed) return;
    signed = true;
    done();
  };
  const stroke = (p: Point) => {
    const d = Math.hypot(p.x - last!.x, p.y - last!.y);
    // A quick pen leaves a finer line than a slow one.
    width += (Math.max(2.5, 8 - d * 0.14) - width) * 0.35;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(last!.x, last!.y);
    g.lineTo(p.x, p.y);
    g.stroke();
    inked += d;
    last = p;
    fill.style.width = `${Math.min(100, (inked / 180) * 100)}%`;
    if (inked - scratched > 34) {
      scratched = inked;
      nib();
    }
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    last = at(e);
  };
  canvas.onpointermove = (e) => {
    if (last && !signed) stroke(at(e));
  };
  canvas.onpointerup = () => {
    last = null;
    // A tap or a dot is not a signature.
    if (inked >= 180) finish();
  };
  let writing = false;
  canvas.onkeydown = (e) => {
    if (e.key !== 'Enter' || writing || signed) return;
    writing = true;
    const curve = (t: number): Point => ({ x: 60 + t * 420 + Math.sin(t * 19) * 34, y: 76 - Math.sin(t * 23) * 36 * (1 - t * 0.6) });
    last = curve(0);
    let t = 0;
    const step = () => {
      if (!canvas.isConnected) return;
      t = Math.min(1, t + 0.045);
      stroke(curve(t));
      if (t < 1) requestAnimationFrame(step);
      else finish();
    };
    requestAnimationFrame(step);
  };
  return h('div', { class: 'doc-signing' }, canvas, h('div', { class: 'doc-ink' }, fill), h('span', null, label));
}
