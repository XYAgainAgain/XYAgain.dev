import * as THREE from 'three/webgpu';
import { uniform, texture3D, vec3, float, mix } from 'three/tsl';
import { section } from '../diag/sections.js';
import { ROCK_LIGHT_KNOBS, decodeRockLight, hashBytes } from './rock-light-core.js';

export async function loadRockLight(field) {
  try {
    const r = await fetch(new URL('../../layout/rock-light.bin', import.meta.url));
    if (!r.ok) throw new Error(`rock-light.bin: ${r.status}`);
    const light = await decodeRockLight(new Uint8Array(await r.arrayBuffer()));
    if (light.rockHash !== hashBytes(new Uint8Array(field.codes.buffer)) || light.vertices !== field.mesh().positions.length / 3) throw new Error('rock-light.bin was baked from other rockwork');
    return new RockLight(light);
  } catch (err) {
    console.warn('Tank: no baked rock light, so the lamp reaches through the rock.', err);
    return null;
  }
}

export class RockLight {
  constructor(light, knobs = {}) {
    this.light = light;
    this.knobs = { ...ROCK_LIGHT_KNOBS, ...knobs };
    const { nx, ny, nz, h } = light;
    const map = this.map = new THREE.Data3DTexture(light.volume, nx, ny, nz);
    map.format = THREE.RGFormat; map.type = THREE.UnsignedByteType;
    map.minFilter = map.magFilter = THREE.LinearFilter;
    map.unpackAlignment = 1; map.needsUpdate = true;
    const u = this.u = { lamp: uniform(1), ambient: uniform(1), bounce: uniform(0), reach: uniform(1), lift: uniform(0), crevice: uniform(0) };
    const scale = vec3(1 / (nx * h), 1 / (ny * h), 1 / (nz * h));
    const offset = vec3((0.5 - light.x0 / h) / nx, (0.5 - light.y0 / h) / ny, (0.5 - light.z0 / h) / nz);
    const read = (world, normal) => texture3D(map, world.add(normal.mul(u.lift)).mul(scale).add(offset)).level(float(0));
    this.lampAt = (world, normal) => mix(float(1), read(world, normal).r, u.lamp);
    this.openAt = (world, normal) => mix(float(1), mix(u.bounce, float(1), read(world, normal).g.mul(u.reach).min(1)), u.ambient);
    this.sync();
    this.installControls();
  }

  sync() {
    const k = this.knobs, u = this.u, unit = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
    u.lamp.value = k.enabled ? unit(k.lamp) : 0;
    u.ambient.value = k.enabled ? unit(k.ambient) : 0;
    u.crevice.value = k.enabled ? unit(k.crevice) : 0;
    u.bounce.value = unit(k.bounce);
    u.reach.value = Number.isFinite(k.reach) ? Math.max(0, k.reach) : ROCK_LIGHT_KNOBS.reach;
    u.lift.value = Number.isFinite(k.lift) ? k.lift : ROCK_LIGHT_KNOBS.lift;
  }

  installControls() {
    const k = this.knobs, percent = (v) => `${Math.round(v * 100)}%`;
    this.actions = [
      { name: 'Rock blocks light', label: () => `Rock blocks light: ${k.enabled ? 'on' : 'off'}`, run: () => { k.enabled = !k.enabled; this.sync(); } },
      ...[
        ['Lamp shadow', 'lamp', [0, 0.5, 0.75, 0.9, 1]],
        ['Shade under rock', 'ambient', [0, 0.5, 0.75, 0.9, 1]],
        ['Light left in the dark', 'bounce', [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.45]],
        ['Crevice shade', 'crevice', [0, 0.25, 0.5, 0.75, 1]],
      ].map(([name, key, values]) => ({ type: 'range', name, values, get: () => k[key], label: () => `${name}: ${percent(k[key])}`, set: (v) => { k[key] = v; this.sync(); } })),
    ];
    for (const action of this.actions) section('rock-light').add(action);
  }

  dispose() {
    this.map.dispose();
    for (const action of this.actions) if (action.button) action.button.disabled = true;
  }
}
