import { section } from './panel.js';

export async function _drawRoute() {
  const scene = globalThis.tank?.scene;
  if (!scene || !this.knobs.show) { if (this.view) this.view.visible = false; return; }
  try {
    const THREE = await import('three/webgpu');
    const pts = this.trip?.points ?? this._shown ?? [];
    this._shown = pts;
    if (!this.view) {
      this.view = new THREE.InstancedMesh(new THREE.SphereGeometry(0.008, 8, 6), new THREE.MeshBasicMaterial({ color: 0x7fe0ff }), 64);
      this.view.frustumCulled = false;
      this.view.userData.noContact = true;
      scene.add(this.view);
    }
    const m4 = new THREE.Matrix4();
    this.view.count = Math.min(64, pts.length);
    for (let i = 0; i < this.view.count; i++) this.view.setMatrixAt(i, m4.makeTranslation(pts[i][0], pts[i][1], pts[i][2]));
    this.view.instanceMatrix.needsUpdate = true;
    this.view.visible = true;
  } catch (err) { console.warn('Tank: route markers failed', err); }
}

export function installSwimControls(loco, swim, massCentroid) {
  const k = swim.knobs, loc = section('swim');
  loc.add({
    name: 'Swimming',
    switch: 'swim',
    on: () => !!k.on,
    label: () => `Swimming: ${k.on ? 'on' : 'off'}`,
    hint: 'Lets her swim along routes.',
    run: () => { k.on = !k.on; },
  });
  section('poke').add({ key: '`', name: 'Swim to a perch', label: () => 'Swim to a perch', run: () => {
    const s = swim.on && swim.ensure() && swim.pickPerch(massCentroid(loco.mantle));
    const fix = !!loco.arms.knobs?.smallFix;
    const r = !swim.on ? 'swims off' : s ? swim.ask(s.p, { urgency: 0.5, source: 'key' }) : fix ? 'no perch she can reach' : 'no perch';
    if (fix) swim.say?.(r === true ? `swimming to ${s.name}` : `no swim to a perch: ${typeof r === 'string' ? r : `no trip to ${s.name}`}`);
    return r;
  } });
  loc.add({ type: 'range', name: 'Perch share', values: [0, 0.15, 0.3, 0.5], get: () => k.perchShare, set: (v) => { k.perchShare = v; }, label: () => `Perch share ${k.perchShare} of her picks` });
  loc.add({ type: 'range', name: 'Swim speed calm', values: [0.05, 0.08, 0.1, 0.15], get: () => k.speedCalm, set: (v) => { k.speedCalm = v; }, label: () => `Swim calm ${Math.round(k.speedCalm * 100)} cm/s` });
  loc.add({ type: 'range', name: 'Swim speed restless', values: [0.1, 0.15, 0.2, 0.25], get: () => k.speedRestless, set: (v) => { k.speedRestless = v; }, label: () => `Swim restless ${Math.round(k.speedRestless * 100)} cm/s` });
  loc.add({ type: 'range', name: 'Route clearance', values: [0.01, 0.02, 0.03, 0.04], get: () => k.margin, set: (v) => { k.margin = v; }, label: () => `Route clearance: girth + ${Math.round(k.margin * 100)} cm` });
  loc.add({
    name: 'Touchdown',
    switch: 'land',
    on: () => !!k.land,
    label: () => `Touchdown: ${k.land ? 'on' : 'off'}`,
    hint: 'Aims her landing over the rock, slows her descent, and plants her feet.',
    run: () => { k.land = !k.land; },
  });
  loc.add({
    name: 'Hovering',
    switch: 'holdstation',
    on: () => !!k.hover,
    label: () => `Hovering: ${k.hover ? 'on' : 'off'}`,
    hint: 'Lets her pause and look from midwater.',
    run: () => { k.hover = !k.hover; },
  });
  loc.add({ type: 'range', name: 'Hover length', values: [0.1, 0.25, 0.4], get: () => k.hoverBudget, set: (v) => { k.hoverBudget = v; }, label: () => `A hold lasts about ${Math.round(k.hoverBudget / k.hoverCost)} s (design)` });
  section('poke').add({ name: 'Hover above her', label: () => (swim.holding ? 'Let go' : 'Hover above her'), run: () => {
    if (swim.holding) return swim.release('let go');
    const c = massCentroid(loco.mantle);
    for (const up of [0.3, 0.22, 0.15]) { const r = swim.hover([c[0], c[1] + up, c[2]], { why: 'key' }); if (r === true) return true; }
    return 'no room above her';
  } });
  section('show').add({ name: 'Show route', label: () => (k.show ? 'Route: shown' : 'Route: hidden'), run: () => { k.show = !k.show; swim._drawRoute(); } });
}
