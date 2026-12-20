import * as THREE from 'three';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Plays `draw` from 0 to 1 over `ms`. */
function animate(ms: number, draw: (t: number) => void, end: () => void): void {
  const from = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - from) / ms);
    draw(t);
    if (t < 1) requestAnimationFrame(step);
    else end();
  };
  requestAnimationFrame(step);
}

/** A rubber stamp comes down on (x, y) and throws ink, paper dust and a shockwave across the screen. */
export function stampBurst(x: number, y: number): void {
  if (calm()) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'sign-fx';
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  document.body.append(canvas);
  const g = canvas.getContext('2d')!;
  const bits = (n: number, speed: number, size: number) => Array.from({ length: n }, () => {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random());
    return { vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6 - speed * 0.3, r: size * (0.3 + Math.random()), spin: Math.random() * 12 - 6 };
  });
  const ink = bits(70, 260, 5), scraps = bits(34, 330, 9);
  const HIT = 0.14;
  animate(1100, (t) => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (t < HIT) {
      // The stamp itself, falling towards the paper with its shadow closing in.
      const k = (t / HIT) ** 2, lift = (1 - k) * 220;
      g.fillStyle = `rgba(0,0,0,${0.15 + k * 0.3})`;
      g.beginPath();
      g.ellipse(x, y + 6, 90 + lift * 0.3, 22 + lift * 0.1, -0.15, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.translate(x, y - lift);
      g.rotate(-0.15);
      g.fillStyle = '#4a2a18';
      g.fillRect(-72, -34, 144, 34);
      g.fillStyle = '#7a4a28';
      g.fillRect(-20, -92, 40, 60);
      g.beginPath();
      g.arc(0, -100, 30, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#9d2b22';
      g.fillRect(-76, -4, 152, 10);
      g.restore();
      return;
    }
    const s = (t - HIT) / (1 - HIT), sec = s * 0.95, fade = 1 - s;
    g.fillStyle = `rgba(255,244,214,${Math.max(0, 0.55 - s * 4)})`;
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const [delay, color, width] of [[0, '255,226,160', 14], [0.08, '157,43,34', 6]] as const) {
      const k = (s - delay) / 0.45;
      if (k <= 0 || k >= 1) continue;
      g.strokeStyle = `rgba(${color},${1 - k})`;
      g.lineWidth = width * (1 - k) + 1;
      g.beginPath();
      g.ellipse(x, y, 40 + 380 * (1 - (1 - k) ** 3), 18 + 200 * (1 - (1 - k) ** 3), -0.15, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = `rgba(157,43,34,${fade})`;
    for (const p of ink) {
      g.beginPath();
      g.arc(x + p.vx * sec, y + p.vy * sec + 420 * sec * sec, p.r * (1 - s * 0.5), 0, Math.PI * 2);
      g.fill();
    }
    for (const p of scraps) {
      g.save();
      g.translate(x + p.vx * sec * (1 - s * 0.4), y + p.vy * sec + 300 * sec * sec);
      g.rotate(p.spin * sec);
      g.fillStyle = `rgba(239,233,220,${fade})`;
      g.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r * Math.abs(Math.cos(p.spin * sec * 2)));
      g.restore();
    }
  }, () => canvas.remove());
}

/** A column of light and a ring rolling out over the ground where the order takes effect. */
export function siteFlare(parent: THREE.Object3D, x: number, y: number, z: number): void {
  if (calm()) return;
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 64).rotateX(-Math.PI / 2), mat);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0), mat.clone());
  mat.depthTest = false; // the flat ring would be cut to pieces by uneven ground (after the clone: ring only)
  for (const m of [ring, beam]) {
    m.position.set(x, y + 0.6, z);
    m.frustumCulled = false;
    m.renderOrder = 16;
    parent.add(m);
  }
  animate(2200, (t) => {
    const out = 1 - (1 - t) ** 3;
    ring.scale.setScalar(4 + out * 70);
    mat.opacity = (1 - t) * 0.9;
    beam.scale.set(16 * (1 - t) + 1, 20 + out * 120, 16 * (1 - t) + 1);
    (beam.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.45;
  }, () => {
    for (const m of [ring, beam]) {
      parent.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
}
