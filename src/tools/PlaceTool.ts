import type * as THREE from 'three';
import { formatMoney } from '../core/math';
import { type AreaPreview, placeArea, placeService, previewArea, previewPlacement } from '../sim/CityCommands';
import { SERVICE_BY_ID, sizedType } from '../sim/services/ServiceTypes';

/** Placing one of these highlights the ones already built, so players can see existing coverage. */
const SAME_KIND: Record<string, string[]> = {
  police_station: ['police_station', 'police_hq'],
  police_hq: ['police_station', 'police_hq'],
  fire_station: ['fire_station', 'fire_hq'],
  fire_hq: ['fire_station', 'fire_hq'],
  clinic: ['clinic', 'hospital'],
  hospital: ['clinic', 'hospital'],
};
const SAME_CODE = 5;
import { type CursorLabel, type PointerInfo, Tool } from './Tool';

/** Places a service, park or utility building facing the nearest road, or drags out the ones that are areas. */
export class PlaceTool extends Tool {
  readonly id = 'place';
  typeId = 'police_station';
  private flip = false;
  private preview: ReturnType<typeof previewPlacement> | null = null;
  private area: AreaPreview | null = null;
  /** Where an area drag started. */
  private anchor: { x: number; z: number } | null = null;

  configure(typeId: string): void {
    this.typeId = typeId;
    this.flip = false;
    this.anchor = this.area = this.preview = null;
  }

  activate(): void {
    this.highlightSameKind();
  }

  /** Highlights existing police stations, fire stations or health buildings while placing another. */
  private highlightSameKind(): void {
    const city = this.game.city;
    const w = this.game.world;
    if (!city || !w) return;
    w.buildings.clearHighlights(SAME_CODE);
    const kinds = SAME_KIND[this.typeId];
    if (!kinds) return;
    const ids: number[] = [];
    for (const b of city.buildings.all.values()) if (b.typeId && kinds.includes(b.typeId)) ids.push(b.id);
    w.buildings.setHighlight(ids, SAME_CODE);
  }

  deactivate(): void {
    const w = this.game.world;
    if (!w) return;
    w.ghost.clearBuilding();
    w.terrain.uniforms.uRing.value.w = 0;
    w.buildings.clearHighlights(3);
    w.buildings.clearHighlights(SAME_CODE);
    this.anchor = this.area = this.preview = null;
  }

  onMove(p: THREE.Vector3 | null, _e: PointerInfo): void {
    const city = this.game.city;
    const w = this.game.world;
    if (!city || !w || !p) return;
    this.hover = p;
    if (SERVICE_BY_ID.get(this.typeId)?.area) {
      this.showArea(p);
      return;
    }
    this.preview = previewPlacement(city, this.typeId, p.x, p.z, this.flip);
    w.buildings.clearHighlights(3);
    this.highlightSameKind();
    if (this.preview.frame) {
      const st0 = SERVICE_BY_ID.get(this.typeId)!;
      w.ghost.showBuilding(this.typeId, this.preview.frame, this.preview.valid, st0.look ? { style: st0.style, floors: st0.floors ?? 2, level: 3, look: st0.look } : undefined);
      w.buildings.setHighlight(this.preview.conflicts.map((b) => b.id), 3);
      const st = SERVICE_BY_ID.get(this.typeId)!;
      const o = this.preview.frame.obb;
      const ring = w.terrain.uniforms.uRing.value;
      if (st.radius > 0) ring.set(o.cx, o.cz, st.radius, 1);
      else ring.w = 0;
    } else {
      w.ghost.clearBuilding();
      w.terrain.uniforms.uRing.value.w = 0;
    }
    this.game.reapplySelection();
  }

  onDown(p: THREE.Vector3 | null, e: PointerInfo): void {
    const city = this.game.city;
    if (!city || !p) return;
    if (SERVICE_BY_ID.get(this.typeId)?.area) {
      this.anchor = { x: p.x, z: p.z };
      this.showArea(p);
      return;
    }
    const res = placeService(city, this.typeId, p.x, p.z, this.flip);
    if (!res.ok) {
      this.game.audio.play('error');
      this.game.toastError(res.error ?? 'Cannot place here');
      return;
    }
    this.game.audio.play('build');
    this.game.flashMoney(-(res.cost ?? 0));
    if (res.building) this.game.world?.effects.burst(res.building.cx, res.building.y, res.building.cz, Math.max(res.building.hw, res.building.hd));
    this.game.world?.ghost.clearBuilding();
    this.highlightSameKind();
    this.onMove(p, e);
  }

  onUp(p: THREE.Vector3 | null): void {
    const city = this.game.city;
    const a = this.anchor;
    const b = p ?? this.hover;
    this.anchor = null;
    if (!city || !a || !b) return;
    const res = placeArea(city, this.typeId, a.x, a.z, b.x, b.z);
    if (!res.ok) {
      this.game.audio.play('error');
      this.game.toastError(res.error ?? 'Cannot place here');
      return;
    }
    this.game.audio.play('build');
    this.game.flashMoney(-(res.cost ?? 0));
    for (const n of res.buildings ?? []) this.game.world?.effects.burst(n.cx, n.y, n.cz, Math.max(n.hw, n.hd));
    this.game.world?.ghost.clearBuilding();
    this.showArea(b);
  }

  onCancel(): boolean {
    if (!this.anchor) return false;
    this.anchor = null;
    if (this.hover) this.showArea(this.hover);
    return true;
  }

  private showArea(p: { x: number; z: number }): void {
    const city = this.game.city!;
    const w = this.game.world!;
    const a = this.anchor ?? p;
    const pv = (this.area = previewArea(city, this.typeId, a.x, a.z, p.x, p.z));
    w.buildings.clearHighlights(3);
    w.buildings.setHighlight(pv.conflicts.map((b) => b.id), 3);
    if (pv.lots.length) w.ghost.showBuilding(this.typeId, pv.lots, pv.valid);
    else w.ghost.clearBuilding();
    const o = pv.lots[0]?.obb;
    const radius = o ? sizedType(pv.type, o.hw, o.hd).radius : 0;
    if (o && radius > 0) w.terrain.uniforms.uRing.value.set(o.cx, o.cz, radius, 1);
    else w.terrain.uniforms.uRing.value.w = 0;
    this.game.reapplySelection();
  }

  onKey(code: string): boolean {
    if (this.game.keys.matches('flip', code)) {
      this.flip = !this.flip;
      if (this.hover) this.onMove(this.hover, { x: 0, y: 0, ndc: null as unknown as THREE.Vector2, shift: false, ctrl: false, alt: false, down: false });
      return true;
    }
    return false;
  }

  label(): CursorLabel | null {
    const st = SERVICE_BY_ID.get(this.typeId);
    if (!st) return null;
    if (st.area) {
      const av = this.area;
      if (!av?.lots.length) return { title: st.name, lines: ['Drag over open land to mark out the area'], error: av?.error };
      const o = av.lots[0].obb;
      const sized = sizedType(st, o.hw, o.hd);
      const size = st.area === 'one' ? `${Math.round(o.hw * 2)} × ${Math.round(o.hd * 2)} m` : `${av.lots.length} × ${st.name}`;
      const lines = [`${size} · Cost ${formatMoney(av.cost)} · Upkeep ${formatMoney(sized.upkeep * (st.area === 'one' ? 1 : av.lots.length))}/mo`];
      if (av.conflicts.length) lines.push(`Replaces ${av.conflicts.length} building${av.conflicts.length > 1 ? 's' : ''}`);
      lines.push(this.anchor ? 'Release to build' : 'Drag to set the size');
      return { title: st.name, lines, error: av.error, good: av.valid };
    }
    const pv = this.preview;
    const cost = this.game.city ? this.game.city.research.costOf(st) : st.cost;
    const lines = [`Cost ${formatMoney(cost)} · Upkeep ${formatMoney(st.upkeep)}/mo`];
    if (pv?.conflicts.length) lines.push(`Replaces ${pv.conflicts.length} building${pv.conflicts.length > 1 ? 's' : ''}`);
    lines.push('R to flip side of street');
    return { title: st.name, lines, error: pv && !pv.valid ? pv.error : undefined, good: pv?.valid };
  }
}
