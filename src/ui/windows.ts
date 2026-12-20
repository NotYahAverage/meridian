import { h } from './dom';
import { icon } from './icons';

let z = 120;

/** Lines the minimised title bars up along the bottom edge. */
function dock(): void {
  let x = 0;
  for (const w of document.querySelectorAll<HTMLElement>('.win.min')) {
    if (w.closest('.hidden')) continue;
    w.style.setProperty('--slot', `${x}px`);
    x += w.offsetWidth + 6;
  }
}

/**
 * Makes `win` behave like a desktop window: drag it by `head`, minimise, fill the
 * screen or close (the close button already in `head`). `layer` is the element
 * that is shown, hidden and stacked: the window itself, or a modal's backdrop.
 */
export function windowize(win: HTMLElement, head: HTMLElement, layer: HTMLElement = win): void {
  win.classList.add('win');
  let x = 0, y = 0;
  const button = (name: string, glyph: string, fn: () => void) =>
    h('button', { class: 'icon-btn small win-btn', 'aria-label': name, 'data-tip': name, onclick: fn }, icon(glyph, 14));
  const min = (on: boolean) => {
    win.classList.toggle('min', on);
    if (on) win.classList.remove('max');
    dock();
  };
  const max = () => {
    min(false);
    win.classList.toggle('max');
  };
  head.lastElementChild!.before(button('Minimize', 'minus', () => min(!win.classList.contains('min'))), button('Fullscreen', 'expand', max));
  head.addEventListener('dblclick', (e) => { if (!(e.target as Element).closest('button')) max(); });
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    if (win.classList.contains('min')) return min(false);
    if (win.classList.contains('max')) return;
    const r = win.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    const start = { x, y };
    head.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      // The whole window stays on screen.
      x = start.x + Math.max(Math.min(m.clientX - from.x, innerWidth - r.right), -r.left);
      y = start.y + Math.max(Math.min(m.clientY - from.y, innerHeight - r.bottom), -r.top);
      win.style.translate = `${x}px ${y}px`;
    };
    const up = () => { head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); head.removeEventListener('pointercancel', up); };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  });
  win.addEventListener('pointerdown', () => (layer.style.zIndex = String(++z)), true);
  // A resized screen puts windows back where they fit.
  addEventListener('resize', () => {
    x = y = 0;
    win.style.translate = '';
  });
  // Opening puts it in front; closing forgets that it was minimised.
  let hidden = true;
  new MutationObserver(() => {
    const now = layer.classList.contains('hidden');
    if (now === hidden) return;
    hidden = now;
    if (now) min(false);
    else layer.style.zIndex = String(++z);
  }).observe(layer, { attributeFilter: ['class'] });
}
