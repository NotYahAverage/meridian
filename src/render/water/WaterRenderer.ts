import * as THREE from 'three';
import { HM_RES, WATER_LEVEL, WORLD_SIZE } from '../../sim/constants';
import type { Terrain } from '../../sim/world/Terrain';
import { GLSL_COMMON, globalUniforms, patchMaterial } from '../shared';

/**
 * Water surface: depth-tinted colour from the terrain and animated shoreline foam.
 */
export class WaterRenderer {
  readonly mesh: THREE.Mesh;
  private depthTex: THREE.DataTexture;
  private version = 0;
  private wait = 0;

  constructor(terrain: Terrain) {
    const res = HM_RES;
    const data = new Uint8Array(res * res);
    for (let i = 0; i < res * res; i++) {
      const d = WATER_LEVEL - terrain.base[i];
      data[i] = Math.max(0, Math.min(255, Math.round((d / 24) * 255)));
    }
    this.depthTex = new THREE.DataTexture(data, res, res, THREE.RedFormat);
    this.depthTex.magFilter = THREE.LinearFilter;
    this.depthTex.minFilter = THREE.LinearFilter;
    this.depthTex.wrapS = this.depthTex.wrapT = THREE.ClampToEdgeWrapping;
    this.depthTex.needsUpdate = true;

    const geo = new THREE.PlaneGeometry(WORLD_SIZE * 4, WORLD_SIZE * 4, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(WORLD_SIZE / 2, WATER_LEVEL, WORLD_SIZE / 2);
    // Flat and diffuse on purpose: no waves or reflections, so a screen full of water costs almost nothing.
    const mat = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false });
    const depthTex = this.depthTex;
    patchMaterial(mat, 'water', (shader) => {
      Object.assign(shader.uniforms, globalUniforms, { uDepth: { value: depthTex } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWPos;
uniform sampler2D uDepth;
uniform float uTime;
${GLSL_COMMON}
`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  vec2 uv = vWPos.xz / ${WORLD_SIZE.toFixed(1)};
  float depth = texture2D(uDepth, uv).r * 24.0; // clamped at the edges by the texture
  if (max(abs(uv.x - 0.5), abs(uv.y - 0.5)) > 0.5) depth = max(depth, 4.0);
  // Lighter as the bed rises.
  vec3 col = mix(m_srgb(vec3(0.22, 0.47, 0.46)), m_srgb(vec3(0.04, 0.16, 0.22)), smoothstep(0.3, 11.0, depth));
  // White around the edges; the noise is only worth sampling in the shallows.
  float foam = 0.0;
  if (depth < 1.2) {
    float n = m_vnoise(vWPos.xz * 0.15 + uTime * 0.3);
    foam = (1.0 - smoothstep(0.0, 0.7 + n * 0.5, depth)) * (0.55 + 0.45 * sin(uTime * 1.6 + n * 6.0));
  }
  diffuseColor.rgb = mix(col, vec3(0.9), foam * 0.6);
  diffuseColor.a = max(mix(0.25, 0.94, smoothstep(0.0, 4.5, depth)), foam * 0.7);
}
`,
        );
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.renderOrder = 2;
    this.mesh.matrixAutoUpdate = false;
  }

  /** Re-reads water depth after the ground changed (throttled while the player drags). */
  syncTerrain(terrain: Terrain, dt: number): void {
    this.wait -= dt;
    if (terrain.waterVersion === this.version || this.wait > 0) return;
    this.version = terrain.waterVersion;
    this.wait = 0.2;
    const data = this.depthTex.image.data as Uint8Array;
    const b = terrain.base;
    for (let i = 0; i < data.length; i++) {
      const d = WATER_LEVEL - b[i];
      data[i] = d <= 0 ? 0 : Math.min(255, Math.round((d / 24) * 255));
    }
    this.depthTex.needsUpdate = true;
  }
}
