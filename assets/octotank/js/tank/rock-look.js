import * as THREE from 'three/webgpu';
import { Fn, uniform, texture3D, attribute, positionWorld, normalWorldGeometry, transformDirection, cameraViewMatrix, vec3, float, mix, smoothstep, fwidth } from 'three/tsl';
import { section } from '../diag/sections.js';
import { ROCK_LOOK_KNOBS, GRAIN_SIZE, buildVolumes } from './rock-look-core.js';

// Repeat sizes in m; the odd ratios keep the layers from lining up.
const BROAD = 0.53, HEWN = 0.37, MID = 0.171, FINE = 0.047;
// Stretches two layers along the basalt columns
const COLUMN = 0.4;

const WORKER_WAIT = 8000;   // ms

/* Builds the volumes off the page's thread, or on it when the worker fails or stays silent. */
export async function loadVolumes() {
  let worker = null, timer = 0;
  try {
    return await new Promise((resolve, reject) => {
      worker = new Worker(new URL('./rock-look-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = worker.onmessageerror = reject;
      timer = setTimeout(reject, WORKER_WAIT);
    });
  } catch { return buildVolumes(); } finally { clearTimeout(timer); worker?.terminate(); }
}

/* Basalt for the baked rockwork. `rockLight` supplies the per-vertex shade; without it, crevices and edges stay plain. */
export class RockLook {
  constructor(rockLight = null, volumes = buildVolumes(), knobs = {}) {
    this.rockLight = rockLight;
    this.knobs = { ...ROCK_LOOK_KNOBS, ...knobs };
    const volume = (bytes) => {
      const map = new THREE.Data3DTexture(bytes, GRAIN_SIZE, GRAIN_SIZE, GRAIN_SIZE);
      map.format = THREE.RGBAFormat; map.type = THREE.UnsignedByteType;
      map.minFilter = map.magFilter = THREE.LinearFilter;
      map.wrapS = map.wrapT = map.wrapR = THREE.RepeatWrapping;
      map.needsUpdate = true;
      return map;
    };
    const grain = this.grain = volume(volumes.grain), facets = this.facets = volume(volumes.facets);
    const u = this.u = Object.fromEntries(Object.keys(ROCK_LOOK_KNOBS).map((key) => [key, uniform(1)]));
    const shade = () => (rockLight ? attribute('rockShade', 'vec4') : vec3(1, 1, 0));
    const read = (p, map = grain) => texture3D(map, p).level(float(0));
    const slope = (t) => t.xyz.mul(2).sub(1);
    // No mipmaps on the volumes, so each layer fades out before its texels go under a pixel.
    const keep = (tile) => float(1).sub(smoothstep(0.6, 2.4, fwidth(positionWorld).length().mul(GRAIN_SIZE / tile)));
    const layers = () => {
      const p = positionWorld;
      const broad = read(p.div(BROAD)).toVar();
      return {
        broad, hewn: read(p.add(slope(broad).mul(0.05)).mul(vec3(1, COLUMN, 1)).div(HEWN), facets).toVar(), mid: read(p.mul(vec3(1, COLUMN, 1)).div(MID)).toVar(), fine: read(p.div(FINE)).toVar(),
        midKeep: keep(MID).toVar(), fineKeep: keep(FINE).toVar(),
      };
    };
    const material = this.material = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
    material.colorNode = Fn(() => {
      const { broad, hewn, mid, fine, midKeep, fineKeep } = layers(), s = shade().toVar(), n = normalWorldGeometry;
      const grit = mix(float(0.5), fine.a, fineKeep).toVar(), streak = mix(float(0.5), mid.a, midKeep).toVar();
      const rind = smoothstep(0.38, 0.66, broad.a.add(streak.sub(0.5).mul(0.35)).add(hewn.a.sub(0.6).mul(0.5)));
      const rock = mix(vec3(0.043, 0.048, 0.056), vec3(0.132, 0.121, 0.11), rind).mul(streak.mul(1.1).add(0.4)).mul(grit.mul(1.1).add(0.45)).mul(smoothstep(0.1, 0.55, hewn.a).mul(0.6).add(0.4)).toVar();
      const rust = smoothstep(0.6, 0.8, broad.a.oneMinus().add(streak.mul(0.25))).mul(u.rust).mul(0.35);
      rock.assign(mix(rock, vec3(0.17, 0.082, 0.045).mul(grit.add(0.4)), rust.clamp(0, 1)));
      const worn = smoothstep(0.12, 0.6, s.z).mul(streak.add(0.35)).mul(u.edges).mul(0.3).clamp(0, 1);
      rock.assign(mix(rock, vec3(0.17, 0.182, 0.2), worn));
      const silt = smoothstep(0.62, 0.92, n.y.add(streak.sub(0.5).mul(0.4))).mul(grit.oneMinus().mul(0.7).add(0.3)).mul(u.silt).mul(0.4).clamp(0, 1);
      rock.assign(mix(rock, vec3(0.2, 0.178, 0.145), silt));
      const cavity = rockLight ? mix(float(1), s.x.mul(s.x).mul(s.y.mul(0.5).add(0.5)), rockLight.u.crevice) : float(1);
      return rock.mul(cavity).mul(u.brightness);
    })();
    material.roughnessNode = Fn(() => mix(float(0.5), read(positionWorld.div(FINE)).a, keep(FINE)).mul(0.3).add(0.68))();
    if (rockLight) material.aoNode = Fn(() => { const s = shade(); return mix(float(1), s.x.mul(s.y), rockLight.u.crevice); })();
    material.normalNode = Fn(() => {
      const { broad, hewn, mid, fine, midKeep, fineKeep } = layers(), n = normalWorldGeometry;
      const tilt = slope(broad).mul(0.3).add(slope(hewn).mul(vec3(1, COLUMN, 1)).mul(1.7)).add(slope(mid).mul(vec3(1, COLUMN, 1)).mul(midKeep).mul(0.75)).add(slope(fine).mul(fineKeep).mul(0.7)).mul(u.relief).toVar();
      return transformDirection(n.sub(tilt.sub(n.mul(tilt.dot(n)))).normalize(), cameraViewMatrix);
    })();
    this.sync();
    this.installControls();
  }

  dress(geometry) {
    if (this.rockLight) geometry.setAttribute('rockShade', new THREE.BufferAttribute(this.rockLight.light.vertex, 4, true));
    return this.material;
  }

  sync() { for (const key in this.u) this.u[key].value = Number.isFinite(this.knobs[key]) ? Math.max(0, this.knobs[key]) : 1; }

  installControls() {
    const k = this.knobs;
    this.actions = [['Rock brightness', 'brightness', [0.5, 0.75, 1, 1.25, 1.5, 2]], ['Rock relief', 'relief', [0, 0.5, 1, 1.5, 2]], ['Worn edges', 'edges', [0, 0.5, 1, 1.5]], ['Rust stains', 'rust', [0, 0.5, 1, 2]], ['Silt on ledges', 'silt', [0, 0.5, 1, 1.5]]]
      .map(([name, key, values]) => ({ type: 'range', name, values, get: () => k[key], label: () => `${name}: ${Math.round(k[key] * 100)}%`, set: (v) => { k[key] = v; this.sync(); } }));
    for (const action of this.actions) section('rock-look').add(action);
  }

  dispose() {
    this.grain.dispose(); this.facets.dispose(); this.material.dispose();
    for (const action of this.actions) if (action.button) action.button.disabled = true;
  }
}
