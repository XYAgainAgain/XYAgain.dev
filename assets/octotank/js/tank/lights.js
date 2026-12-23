import * as THREE from 'three/webgpu';
import { Fn, uniform, positionWorld, normalWorld, normalWorldGeometry, mix } from 'three/tsl';
import { section } from '../diag/sections.js';
import { LAMP_DIR } from './rock-light-core.js';

// ?pane=legacy restores the 27° rim light (below Snell's window, glares off sand).
export const LIGHT_KNOBS = { key: 2.2, fill: 1.4, rim: 0 };
export const LEGACY_LIGHTS = { key: 2.2, fill: 1.2, rim: 0.8 };

export class TankLights {
  constructor(scene, renderer, { legacy = false, rockLight = null } = {}) {
    Object.assign(this, { scene, renderer, rockLight });
    this.knobs = { ...(legacy ? LEGACY_LIGHTS : LIGHT_KNOBS) };
    this.fill = rockLight ? new THREE.AmbientLight() : new THREE.HemisphereLight(0x9fc4ff, 0x1a2230, this.knobs.fill);
    // Above-water light enters via Snell's window: key elevation must be ≥ 41.4°.
    this.key = new THREE.DirectionalLight(0xfff2d8, this.knobs.key);
    this.key.position.set(...LAMP_DIR);
    if (rockLight) this.shadeWith(rockLight);
    this.rim = new THREE.DirectionalLight(0x6fa0ff, this.knobs.rim);
    this.rim.position.set(-0.8, 0.5, -0.6);
    scene.add(this.fill, this.key, this.rim);
    this.sync();
    this.installControls();
  }

  // A light's colorNode replaces its color and intensity, so the uniforms carry both.
  shadeWith(rockLight) {
    const u = this.u = { key: uniform(new THREE.Color()), sky: uniform(new THREE.Color()), ground: uniform(new THREE.Color()) };
    this.key.colorNode = Fn(() => u.key.mul(rockLight.lampAt(positionWorld, normalWorldGeometry)))();
    this.fill.colorNode = Fn(() => mix(u.ground, u.sky, normalWorld.y.mul(0.5).add(0.5)).mul(rockLight.openAt(positionWorld, normalWorldGeometry)))();
  }

  sync() {
    const k = this.knobs, at = (v) => (Number.isFinite(v) ? Math.max(0, v) : 0);
    this.fill.intensity = at(k.fill); this.key.intensity = at(k.key); this.rim.intensity = at(k.rim);
    this.rim.visible = this.rim.intensity > 0;
    if (!this.u) return;
    this.u.key.value.copy(this.key.color).multiplyScalar(this.key.intensity);
    this.u.sky.value.set(0x9fc4ff).multiplyScalar(this.fill.intensity); this.u.ground.value.set(0x1a2230).multiplyScalar(this.fill.intensity);
  }

  installControls() {
    this.actions = [
      ['Key light', 'key', [0, 1, 1.5, 2, 2.2, 2.5, 3]],
      ['Fill light', 'fill', [0.8, 1, 1.2, 1.4, 1.6, 2]],
    ].map(([name, key, values]) => ({
      type: 'range', name, values, get: () => this.knobs[key], label: () => `${name}: ${this.knobs[key] ? this.knobs[key] : 'off'}`,
      set: (value) => { this.knobs[key] = value; this.sync(); },
    }));
    for (const action of this.actions) section('lights').add(action);
  }

  dispose() {
    for (const light of [this.fill, this.key, this.rim]) { light.removeFromParent(); light.dispose?.(); }
    for (const action of this.actions ?? []) if (action.button) action.button.disabled = true;
  }
}
