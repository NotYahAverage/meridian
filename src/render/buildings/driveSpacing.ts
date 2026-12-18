/**
 * Decides which edge of each lot its drive sits on so that neighbouring drives stay apart and none is
 * close to a junction. Lots on one side of one road are taken in order along the road; each picks the edge
 * whose drive is furthest from both the road's ends and the drive of the lot before it.
 */
export interface DriveLot {
  id: number;
  /** Arc length of the lot's centre along its road. */
  s: number;
  /** +1 right of the road's direction, -1 left (decides which way local +x runs). */
  side: number;
  /** Frontage width. */
  w: number;
}

/** Furthest distance that still counts as "clear"; beyond it more room makes no difference. */
const CLEAR = 60;

/** Edge (-1 left, +1 right in lot space) for each lot's drive. `inset` is the drive's centre distance from the lot edge. */
export function planDrives(lots: DriveLot[], roadLength: number, inset: number): Map<number, -1 | 1> {
  const out = new Map<number, -1 | 1>();
  const prev = new Map<number, number>();
  for (const l of [...lots].sort((a, b) => a.s - b.s)) {
    let best: -1 | 1 = -1, bestScore = -Infinity;
    for (const e of [-1, 1] as const) {
      // Local +x follows the road's direction on the right-hand side and opposes it on the left.
      const sd = l.s + e * (l.side > 0 ? 1 : -1) * (l.w / 2 - inset);
      const last = prev.get(l.side);
      const score = Math.min(CLEAR, sd, roadLength - sd, last === undefined ? CLEAR : Math.abs(sd - last));
      if (score > bestScore + 1e-6) { bestScore = score; best = e; }
    }
    out.set(l.id, best);
    prev.set(l.side, l.s + best * (l.side > 0 ? 1 : -1) * (l.w / 2 - inset));
  }
  return out;
}
