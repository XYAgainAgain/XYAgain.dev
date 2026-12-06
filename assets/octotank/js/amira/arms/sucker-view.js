import * as THREE from 'three/webgpu';

/* Debug only: a small marker on every sealed sucker, off until toggled (S on the panel). */

export class SuckerView {
  constructor(arms, scene, { interp = false } = {}) {
    this.arms = arms;
    const max = arms.layouts.reduce((n, L) => n + L.n, 0);
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0022, 6, 4), new THREE.MeshBasicMaterial({ color: 0x7dffb0 }), max);
    // Its bounds are the spawn pose's and never follow the arms, so culling would hide markers that are in view.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.count = 0;
    this.max = max;
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
    this._p = [0, 0, 0];
    // Per sucker, indexed by its place across all arms: the last two ticks' points and whether each was sealed.
    this._interp = interp ? { prev: new Float32Array(max * 3), cur: new Float32Array(max * 3), had: new Uint8Array(max), has: new Uint8Array(max), list: new Int32Array(max), n: 0, layouts: [], live: false } : null;
  }

  get visible() { return this.mesh.visible; }
  set visible(v) { this.mesh.visible = !!v; }

  /* Markers shown since the last tick start at the latest tick's seals. */
  refreshShown() { if (this._interp && this.mesh.visible && !this._interp.live) this._capture('snap'); }

  update(mode) {
    if (this._interp) { this._capture(mode); return; }
    if (!this.mesh.visible) return;
    const arms = this.arms, m = this._m, p = this._p;
    let n = 0;
    for (let a = 0; a < arms.arms.length; a++) {
      const sealed = arms.banks[a].sealed;
      for (let i = 0; i < sealed.length; i++) {
        if (!sealed[i] || n >= this.max || !arms.suckerPoint(a, i, p)) continue;
        m.makeTranslation(p[0], p[1], p[2]);
        this.mesh.setMatrixAt(n++, m);
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  _capture(mode) {
    const I = this._interp, arms = this.arms, p = this._p;
    if (!this.mesh.visible) { I.live = false; return; }
    if (mode === 'shift' && I.live) {
      [I.prev, I.cur] = [I.cur, I.prev];
      [I.had, I.has] = [I.has, I.had];
    }
    I.has.fill(0);
    let n = 0, g = 0;
    for (let a = 0; a < arms.arms.length; a++) {
      const sealed = arms.banks[a].sealed;
      for (let i = 0; i < sealed.length; i++, g++) {
        if (!sealed[i] || g >= this.max || !arms.suckerPoint(a, i, p)) continue;
        I.cur[g * 3] = p[0]; I.cur[g * 3 + 1] = p[1]; I.cur[g * 3 + 2] = p[2];
        I.has[g] = 1;
        I.list[n++] = g;
      }
    }
    // A re-laid arm (a fresh layout object) renumbers its suckers and every one after it.
    let relaid = false;
    for (let a = 0; a < arms.layouts.length; a++) { relaid ||= arms.layouts[a] !== I.layouts[a]; I.layouts[a] = arms.layouts[a]; }
    if (mode !== 'shift' || !I.live || relaid) { I.prev.set(I.cur); I.had.set(I.has); }
    I.n = n; I.live = true;
  }

  /* The markers a fraction t of the way from the previous tick to the latest; a newly sealed one sits at its latest. */
  draw(t) {
    const I = this._interp;
    if (!I || !this.mesh.visible || !I.live) return;
    const m = this._m;
    for (let k = 0; k < I.n; k++) {
      const g = I.list[k], P = I.had[g] ? I.prev : I.cur, C = I.cur, o = g * 3;
      m.makeTranslation(P[o] + (C[o] - P[o]) * t, P[o + 1] + (C[o + 1] - P[o + 1]) * t, P[o + 2] + (C[o + 2] - P[o + 2]) * t);
      this.mesh.setMatrixAt(k, m);
    }
    this.mesh.count = I.n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
