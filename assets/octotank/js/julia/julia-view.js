import * as THREE from 'three/webgpu';
import { createJulia } from '../../models/julia/julia.js';
import { section } from '../diag/panel.js';
import { SHAPE } from './julia-core.js';

const DOING = { hover: 'hanging about', patrol: 'out for a swim', fetch: 'heading over', turn: 'turning around', back: 'backing in', freeze: 'startled', flee: 'bolting' };

export class JuliaView {
  constructor(julia, scene) {
    this.julia = julia;
    this.model = createJulia();
    this.knobs = { glow: 1, light: 1 };
    this.gain = this.model.uniforms.gain.value; this.candela = this.model.light.intensity;
    // The body is a cylinder on its side, so its quarter turn comes off here.
    this.mesh = new THREE.Group();
    this.mesh.name = 'Julia';
    const upright = new THREE.Group();
    upright.rotation.z = Math.PI / 2;
    upright.add(this.model.group);
    this.model.group.position.set(...SHAPE.model);
    this.mesh.add(upright);
    this.parts = this.model.group.children.filter((m) => m.isMesh);
    for (const m of this.parts) { m.userData.trackName = 'Julia'; m.userData.noContact = true; }
    scene.add(this.mesh);
    this.installControls();
  }

  get doing() {
    const m = this.julia.mind;
    return m.mode === 'hold' ? `${m.job === 'rest' ? 'resting on' : 'grazing'} the ${m.dock?.kind ?? 'rock'}` : DOING[m.mode];
  }

  update(t) {
    const { phase, tuck, reach } = this.julia;
    this.model.drive({ t, jet: phase, tuck, reach });
  }

  installControls() {
    const { julia, knobs: k } = this, percent = (v) => `${Math.round(v * 100)}%`;
    this.actions = [
      { name: 'Julia', label: () => `Julia: ${this.doing}`, run: () => julia.mind.moveOn() },
      { type: 'range', name: 'Glow', values: [0, 0.5, 0.75, 1, 1.5, 2, 3], get: () => k.glow, label: () => `Glow: ${percent(k.glow)}`, set: (v) => { k.glow = v; this.model.uniforms.gain.value = this.gain * v; } },
      { type: 'range', name: 'Light on the tank', values: [0, 0.25, 0.5, 1, 2, 4], get: () => k.light, label: () => `Light on the tank: ${percent(k.light)}`, set: (v) => { k.light = v; this.model.light.intensity = this.candela * v; } },
      { name: 'Startle her', label: () => 'Startle her', run: () => julia.startle() },
    ];
    for (const action of this.actions) section('julia').add(action);
  }
}
