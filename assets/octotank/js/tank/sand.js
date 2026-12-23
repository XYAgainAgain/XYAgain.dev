import { TANK, SAND_GRID } from '../config.js';
import { section } from '../diag/sections.js';
import { readPose, verticalSpan } from './toy-ripples.js';
import { SandField } from './sand-core.js';
import { SandCollider } from './sand-collider.js';
import { SandContacts } from './sand-contacts.js';

export class TankSand {
  constructor(phys, knobs = {}) {
    this.phys = phys;
    this.field = new SandField(TANK.w, TANK.d, SAND_GRID.nx, SAND_GRID.nz, knobs);
    this.knobs = this.field.knobs;
    this.contacts = new SandContacts(phys, this.field);
    this.collider = new SandCollider(phys, this.field);
    phys.terrain = this.collider;
    this.contactTime = 0; this.collisionTime = 0; this.maskTime = 0;
    this.metrics = { tickMs: 0, updates: 0, maskBakes: 0, contacts: 0 };
    this.rebuildMask();
    this.installControls();
  }

  rebuildMask() {
    const prims = [], poses = [];
    for (const e of this.phys.rigid) {
      if (e.motion !== 'static' || e.tag === 'wall' || e === this.collider.entry) continue;
      const pose = readPose(e.body, new Float64Array(12));
      poses.push(e, this.phys.Jolt.getPointer(e.body.GetShape()), ...e.size, ...pose);
      if (['box', 'sphere', 'capsule', 'cylinder'].includes(e.kind)) prims.push({ kind: e.kind, size: e.size, pose });
    }
    if (this.maskPose?.length === poses.length && poses.every((v, i) => v === this.maskPose[i])) return false;
    const f = this.field, mask = new Uint8Array(f.h.length), interval = new Float64Array(2), rock = this.phys.rockwork?.field, normal = [0, 0, 0];
    for (let j = 0; j < f.nz; j++) for (let i = 0; i < f.nx; i++) {
      const p = j * f.nx + i;
      const x = i * f.dx - f.width / 2, z = j * f.dz - f.depth / 2;
      if (rock && rock.distance(x, f.base[p], z, normal) < 0.005) { mask[p] = 1; continue; }
      for (const primitive of prims) {
        if (verticalSpan(primitive.kind, primitive.size, primitive.pose, x, z, interval) && f.base[p] >= interval[0] - 0.001 && f.base[p] <= interval[1] + 0.001) { mask[p] = 1; break; }
      }
    }
    f.setMask(mask); this.maskPose = poses; this.metrics.maskBakes++;
    return true;
  }

  tick(dt) {
    const started = performance.now();
    this.contactTime += dt;
    if (this.contactTime + 1e-8 < 1 / 30) { this.metrics.tickMs = 0; return; }
    dt = this.contactTime; this.contactTime = 0;
    this.contacts.update(dt);
    const contacted = performance.now(); this.field.step(dt);
    const evolved = performance.now();
    this.collisionTime += dt; this.maskTime += dt;
    if (this.collisionTime + 1e-8 >= 1 / 15) { this.collider.update(); this.collisionTime %= 1 / 15; }
    if (this.maskTime >= 0.5) { this.rebuildMask(); this.maskTime = 0; }
    this.metrics.tickMs = performance.now() - started; this.metrics.contacts = this.contacts.count; this.metrics.updates++;
    this.metrics.contactMs = contacted - started; this.metrics.evolveMs = evolved - contacted; this.metrics.colliderMs = performance.now() - evolved;
  }

  reset() { this.field.reset(); this.maskPose = null; this.rebuildMask(); this.collider.update(true); }

  installControls() {
    const controls = section('sand');
    this.actions = [
      { name: 'Reset sand', label: () => 'Reset sand', run: () => this.reset() },
      { name: 'Rebuild sand mask', label: () => 'Rebuild sand mask', run: () => { this.maskPose = null; this.rebuildMask(); } },
      ...[
        ['Terrain unevenness', 'unevenness', [0, 0.003, 0.005, 0.008, 0.01, 0.015], (v) => `${Math.round(v * 1000)} mm`],
        ['Dig strength', 'strength', [0, 0.25, 0.5, 1, 1.5, 2, 3], (v) => `${v}×`],
        ['Healing half-life', 'healHalfLife', [0, 15, 30, 60, 120, 300], (v) => v ? `${v} sec` : 'off'],
        ['Den healing half-life', 'intentHalfLife', [0, 3600, 21600, 86400, 604800], (v) => v ? `${+(v / 3600).toFixed(1)} hr` : 'off'],
        ['Gravel settling', 'slump', [0, 0.5, 1, 2, 4, 8], (v) => `${v}×`],
        ['Excavation limit', 'limit', [0.01, 0.02, 0.03, 0.04], (v) => `${Math.round(v * 100)} cm`],
      ].map(([name, key, values, format]) => ({ type: 'range', name, values, get: () => this.knobs[key], label: () => `${name}: ${format(this.knobs[key])}`,
        set: (value) => { this.knobs[key] = value; if (key === 'unevenness' || key === 'limit') this.reset(); } })),
    ];
    for (const action of this.actions) controls.add(action);
  }

  dispose() {
    this.collider.dispose(); if (this.phys.terrain === this.collider) this.phys.terrain = null;
    for (const action of this.actions ?? []) if (action.button) action.button.disabled = true;
  }
}
