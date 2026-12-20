import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CameraController } from '../src/render/CameraController';

describe('camera limits', () => {
  it('free cam looks up in place and flies anywhere; classic stays limited', () => {
    const camera = new THREE.PerspectiveCamera();
    const cam = new CameraController(camera);
    const still = { x: 0, y: 0, inside: false };
    cam.apply();
    const from = camera.position.clone();
    cam.look(0, -1000);
    cam.jumpTo({ ...cam.goal });
    cam.apply();
    expect(cam.goal.pitch).toBeLessThan(-1);
    expect(camera.position.distanceTo(from)).toBeLessThan(1e-6);
    cam.zoom(1e4);
    expect(cam.goal.distance).toBeGreaterThan(1e6);

    cam.rotateKeys = () => true;
    cam.update(0.016, 900, still, 1600);
    expect(cam.goal.pitch).toBeGreaterThan(0);
    expect(cam.goal.distance).toBeLessThanOrEqual(3600);
    expect(cam.goal.alt).toBe(0);
  });
});
