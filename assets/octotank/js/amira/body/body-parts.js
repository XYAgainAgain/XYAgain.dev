import * as THREE from 'three/webgpu';
import { EYE, EYE_KNOBS, pupilBand, levelStep, clampCone } from './mantle-core.js';
import { createRng } from '../../../../pond/js/rng.js';


export const PART_KNOBS = {
  eyeRadius: 0.0085,      // m (15–20 mm measured)
  eyeOut: 0.25,           // radii outside skin
  siphonLength: 0.032,    // m; 19–53% of mantle length in O. vulgaris
  siphonBase: 0.0085,
  siphonTip: 0.0045,
  siphonForward: 1.2,
  siphonSwing: 0.45,      // rad
  siphonPeriod: 9,        // s
  siphonFlare: 0.35,
  squishMin: 0.7,
  squishMax: 1.3,
  ...EYE_KNOBS,
};

const COLUMNS = 24, ROWS = 6;
const UP = [0, 1, 0];
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Vector3(), _g = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Matrix4(), _f = new THREE.Matrix4(), _p = new THREE.Matrix4();
const _quat = new THREE.Quaternion(), _y = new THREE.Vector3(0, 1, 0), _one = new THREE.Vector3(1, 1, 1), _s = new THREE.Matrix4();

export class BodyParts {
  constructor(mantle, scene, knobs = {}, { seed = 1, eyeKnobs = null } = {}) {
    this.mantle = mantle;
    this.knobs = { ...PART_KNOBS, ...knobs };
    if (eyeKnobs) for (const key of Object.keys(EYE_KNOBS)) Object.defineProperty(this.knobs, key, {
      enumerable: true, get: () => eyeKnobs[key], set: (value) => { eyeKnobs[key] = value; },
    });
    this.rng = createRng(seed);
    const k = this.knobs, shell = mantle.shell;
    this.restNormals = vertexNormals(shell.positions, shell.faces, shell.count);
    this.mats = {
      // Double-sided only to share the others' shader
      eye: new THREE.MeshStandardMaterial({ color: 0xe0a92a, roughness: 0.18, metalness: 0, side: THREE.DoubleSide }),
      pupil: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.6, side: THREE.DoubleSide }),
      siphon: new THREE.MeshStandardMaterial({ color: 0x9a6cbd, roughness: 0.45, side: THREE.DoubleSide }),
    };
    this.parts = [];
    this.time = 0;
    this.open = 1 - Math.max(0, Math.min(1, k.light));
    this.statocyst = { est: [0, 1, 0], tracking: false };
    this.frame = {};
    this._shown = -1;
    this.pupilGeo = new THREE.BufferGeometry();
    // Multiple rows keep wide pupils on the sphere instead of chord-sinking.
    this.pupilGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((COLUMNS + 1) * (ROWS + 1) * 3), 3));
    // Three.js lights a mesh without normals as facing up; explicit (0, 1, 0) lets the pupils share the eyes' shader.
    this.pupilGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((COLUMNS + 1) * (ROWS + 1) * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const index = [];
    for (let j = 0; j < COLUMNS; j++) {
      for (let r = 0; r < ROWS; r++) {
        const a = j * (ROWS + 1) + r, b = a + ROWS + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.pupilGeo.setIndex(index);
    this._band = new Float32Array((COLUMNS + 1) * 4);
    const eyeGeo = new THREE.SphereGeometry(k.eyeRadius, 24, 16);
    this.eyes = Array.from(shell.eyes, (a, e) => {
      const n = this._restNormal(a);
      const center = this._restPoint(a).addScaledVector(n, k.eyeRadius * k.eyeOut);
      const part = this._mount(a, new THREE.Mesh(eyeGeo, this.mats.eye), new THREE.Matrix4().makeTranslation(center.x, center.y, center.z), scene);
      const pupil = new THREE.Mesh(this.pupilGeo, this.mats.pupil);
      pupil.matrixAutoUpdate = false;
      pupil.frustumCulled = false;
      scene.add(pupil);
      const side = e === EYE.left ? -1 : 1, rest = [0, 0, side];
      return { name: e === EYE.left ? 'left' : 'right', side, part, pupil, rest, gaze: [...rest], want: [...rest], wander: [...rest], target: null, next: 0, center: [0, 0, 0] };
    });
    // Base uses exact midline siphonPoint rather than the nearest ridden vertex.
    const siphonGeo = new THREE.CylinderGeometry(k.siphonTip, k.siphonBase, k.siphonLength, 14, 1, true);
    siphonGeo.translate(0, k.siphonLength / 2, 0);
    const sn = this._restNormal(shell.siphon).setZ(0).normalize();
    this.siphonRest = sn.clone().add(new THREE.Vector3(k.siphonForward, 0, 0)).normalize();
    this.siphonBase = new THREE.Vector3(...shell.siphonPoint).addScaledVector(sn, -k.siphonBase * 0.3);
    this.siphon = this._mount(shell.siphon, new THREE.Mesh(siphonGeo, this.mats.siphon), this._siphonPose(0, new THREE.Matrix4()), scene);
    this.siphon.restInv = this.siphon.rest.clone().invert();
    this.advance(null, 0);
    this.update();
  }

  _restPoint(i) { const p = this.mantle.shell.positions; return new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); }
  _restNormal(i) { const n = this.restNormals; return new THREE.Vector3(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]); }

  _siphonPose(angle, out) {
    _g.copy(this.siphonRest).applyAxisAngle(_y, angle);
    return out.compose(this.siphonBase, _quat.setFromUnitVectors(_y, _g), _one);
  }

  _mount(a, mesh, restPose, scene) {
    const nbr = this.mantle.neighbors[a], P = this.mantle.shell.positions;
    const b = nbr[0];
    const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2];
    const el = Math.hypot(ex, ey, ez);
    let c = nbr[1], best = Infinity;
    for (const j of nbr) {
      if (j === b) continue;
      const fx = P[j * 3] - P[a * 3], fy = P[j * 3 + 1] - P[a * 3 + 1], fz = P[j * 3 + 2] - P[a * 3 + 2];
      const cos = Math.abs(ex * fx + ey * fy + ez * fz) / (el * Math.hypot(fx, fy, fz));
      if (cos < best) { best = cos; c = j; }
    }
    const part = { a, b, c, flip: false, mesh, rest: new THREE.Matrix4(), offset: new THREE.Matrix4(), lenRest: 0 };
    frame(P, [0, 0, 0], part, part.rest);
    if (_n.dot(this._restNormal(a)) < 0) { part.flip = true; frame(P, [0, 0, 0], part, part.rest); }
    part.lenRest = el;
    part.offset.copy(part.rest).invert().multiply(restPose);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    scene.add(mesh);
    this.parts.push(part);
    return part;
  }

  /* A null target returns the eye to idle glances. */
  look(eye, point) {
    const e = this.eyes[this._eye(eye)];
    e.target = point ? [point.x ?? point[0], point.y ?? point[1], point.z ?? point[2]] : null;
    return e.name;
  }

  eyeFor(point) {
    const p = [point.x ?? point[0], point.y ?? point[1], point.z ?? point[2]], F = this.mantle.bodyFrame(this.frame);
    let best = 'left', score = Infinity;
    for (const e of this.eyes) {
      const d = toBody(F, p[0] - e.center[0], p[1] - e.center[1], p[2] - e.center[2], [0, 0, 0]);
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      const turn = Math.acos(Math.max(-1, Math.min(1, (d[0] * e.rest[0] + d[1] * e.rest[1] + d[2] * e.rest[2]) / l))) - (e.name === 'left' ? this.knobs.favor : 0);
      if (turn < score) { score = turn; best = e.name; }
    }
    return best;
  }

  lookAt(point) { return this.look(this.eyeFor(point), point); }

  gaze(eye, out = [0, 0, 0]) { return toWorld(this.mantle.bodyFrame(this.frame), this.eyes[this._eye(eye)].gaze, out); }

  _eye(eye) { return eye === 'left' || eye === EYE.left ? EYE.left : EYE.right; }

  _matrix(part, out) {
    const P = this.mantle.positions, o = this.mantle.origin, k = this.knobs;
    frame(P, o, part, _m);
    const l = Math.hypot(P[part.b * 3] - P[part.a * 3], P[part.b * 3 + 1] - P[part.a * 3 + 1], P[part.b * 3 + 2] - P[part.a * 3 + 2]);
    const s = Math.max(k.squishMin, Math.min(k.squishMax, part.lenRest > 0 ? l / part.lenRest : 1));
    _q.makeScale(s, s, s);
    return out.multiplyMatrices(_m, _q).multiply(part.offset);
  }

  update() {
    const P = this.mantle.positions, o = this.mantle.origin, k = this.knobs, now = this.time;
    if (this.siphon?.restInv) {
      const A = this._aim;
      if (A) {
        frame(P, o, this.siphon, _s);
        _g.set(A[0], A[1], A[2]).transformDirection(_s.invert()).transformDirection(this.siphon.rest);
        this.siphon.offset.copy(this.siphon.restInv).multiply(_p.compose(this.siphonBase, _quat.setFromUnitVectors(_y, _g), _one));
      } else {
        const swing = k.siphonSwing * Math.sin((2 * Math.PI * now) / Math.max(0.1, k.siphonPeriod));
        this.siphon.offset.copy(this.siphon.restInv).multiply(this._siphonPose(swing, _p));
      }
    }
    for (const part of this.parts) {
      this._matrix(part, part.mesh.matrix);
      if (part === this.siphon) {
        const w = 1 + k.siphonFlare * (this.mantle.outflow ?? 0);
        part.mesh.matrix.multiply(_f.makeScale(w, 1, w));
      }
      part.mesh.matrixWorldNeedsUpdate = true;
    }
    this._drawEyes();
  }

  advance(attention, dt) {
    this.time = this.mantle.phys?.time ?? 0;
    attention?.aimEyes(this);
    const k = this.knobs, F = this.mantle.bodyFrame(this.frame), st = this.statocyst;
    // Statocyst up lives in body frame so it turns with her until catching up.
    const upB = this._upB ??= [0, 0, 0];
    upB[0] = F.f[1]; upB[1] = F.u[1]; upB[2] = F.s[1];
    levelStep(st, upB, dt, k);
    const g = Math.max(0, Math.min(1, k.levelGain)), lev = this._lev ??= [0, 0, 0];
    for (let a = 0; a < 3; a++) lev[a] = UP[a] + (st.est[a] - UP[a]) * g;
    const ll = Math.hypot(lev[0], lev[1], lev[2]) || 1;
    for (let a = 0; a < 3; a++) lev[a] /= ll;
    const roll = Math.atan2(-lev[2], lev[1]), cr = Math.cos(-roll), sr = Math.sin(-roll);
    const light = this.lit >= 0 ? k.light * this.lit / k.litOpen : k.light;
    const want = Math.min(1, 1 - Math.max(0, Math.min(1, light)) + k.noticeOpen * (this.notice ?? 0));
    this.open += (want - this.open) * (1 - Math.pow(2, -dt / Math.max(1e-3, k.pupilHalf)));
    const d = this._d ??= [0, 0, 0];
    const now = this.time, ease = 1 - Math.exp(-dt / Math.max(1e-3, k.gazeTime));
    for (const e of this.eyes) {
      // Rest gaze aims level and slightly forward; skin normal there leans back.
      e.rest[0] = Math.sin(k.eyeAhead); e.rest[1] = 0; e.rest[2] = e.side * Math.cos(k.eyeAhead);
      _c.setFromMatrixPosition(this._matrix(e.part, _p));
      e.center[0] = _c.x; e.center[1] = _c.y; e.center[2] = _c.z;
      if (e.target) {
        toBody(F, e.target[0] - _c.x, e.target[1] - _c.y, e.target[2] - _c.z, d);
      } else {
        if (now >= e.next) {
          randomInCone(e.rest, k.saccadeCone, this.rng, e.wander);
          e.next = now + this.rng.range(k.saccadeMin, Math.max(k.saccadeMin, k.saccadeMax));
        }
        // Undo body roll for body-relative idle glances; targets are world-space.
        d[0] = e.wander[0]; d[1] = e.wander[1] * cr - e.wander[2] * sr; d[2] = e.wander[1] * sr + e.wander[2] * cr;
      }
      const l = Math.hypot(d[0], d[1], d[2]);
      if (l > 1e-9) { for (let a = 0; a < 3; a++) d[a] /= l; clampCone(e.rest, d, k.eyeTurn, e.want); }
      for (let a = 0; a < 3; a++) e.gaze[a] += (e.want[a] - e.gaze[a]) * ease;
      const gl = Math.hypot(e.gaze[0], e.gaze[1], e.gaze[2]) || 1;
      for (let a = 0; a < 3; a++) e.gaze[a] /= gl;
    }
  }

  _drawEyes() {
    if (Math.abs(this.open - this._shown) > 1e-3) this._shape();
    const F = this.mantle.bodyFrame(this.frame);
    const levW = toWorld(F, this._lev, this._levW ??= [0, 0, 0]), gw = this._gw ??= [0, 0, 0];
    for (const e of this.eyes) {
      const m = e.part.mesh.matrix;
      _c.setFromMatrixPosition(m);
      toWorld(F, e.gaze, gw);
      _n.set(gw[0], gw[1], gw[2]);
      _e1.set(levW[1] * gw[2] - levW[2] * gw[1], levW[2] * gw[0] - levW[0] * gw[2], levW[0] * gw[1] - levW[1] * gw[0]);
      if (_e1.lengthSq() < 1e-8) _e1.set(F.f[0], F.f[1], F.f[2]);
      _e1.normalize();
      _e2.crossVectors(_n, _e1);
      const scale = _g.setFromMatrixColumn(m, 0).length();
      e.pupil.matrix.makeBasis(_e1.multiplyScalar(scale), _e2.multiplyScalar(scale), _n.multiplyScalar(scale));
      e.pupil.matrix.setPosition(_c);
      e.pupil.matrixWorldNeedsUpdate = true;
    }
  }

  _shape() {
    const b = pupilBand(this.open, COLUMNS, this.knobs, this._band), pos = this.pupilGeo.attributes.position, r = this.knobs.eyeRadius;
    const R2 = (r * 1.015) ** 2;
    for (let j = 0; j <= COLUMNS; j++) {
      const x = b[j * 4] * r, top = b[j * 4 + 1] * r, bottom = b[j * 4 + 3] * r;
      for (let row = 0; row <= ROWS; row++) {
        const y = bottom + ((top - bottom) * row) / ROWS;
        pos.setXYZ(j * (ROWS + 1) + row, x, y, Math.sqrt(Math.max(0, R2 - x * x - y * y)));
      }
    }
    pos.needsUpdate = true;
    this._shown = this.open;
  }

  // Only matrixWorld blends; water reads siphon mouth from matrix.
  interpolate() {
    const pose = () => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() });
    this._drawn = [...this.parts.map((p) => p.mesh), ...this.eyes.map((e) => e.pupil)].map((mesh) => {
      mesh.matrixWorldAutoUpdate = false;
      mesh.matrixWorld.copy(mesh.matrix);
      return { mesh, prev: pose(), cur: pose() };
    });
    this._blendPose = pose();
    this.capture(true);
  }

  /* After update(); matrices are rotation × per-axis scale so decompose has no shear. */
  capture(snap) {
    for (const { mesh, prev, cur } of this._drawn ?? []) {
      if (!snap) { prev.p.copy(cur.p); prev.q.copy(cur.q); prev.s.copy(cur.s); }
      mesh.matrix.decompose(cur.p, cur.q, cur.s);
      if (snap) { prev.p.copy(cur.p); prev.q.copy(cur.q); prev.s.copy(cur.s); }
    }
  }

  /* Slerped so large single-tick turns preserve part scale. */
  draw(t) {
    const b = this._blendPose;
    for (const { mesh, prev, cur } of this._drawn ?? []) {
      b.p.lerpVectors(prev.p, cur.p, t); b.q.slerpQuaternions(prev.q, cur.q, t); b.s.lerpVectors(prev.s, cur.s, t);
      mesh.matrixWorld.compose(b.p, b.q, b.s);
    }
  }

  aimSiphon(dir) {
    if (!(dir && Number.isFinite(dir[0] + dir[1] + dir[2]) && Math.hypot(dir[0], dir[1], dir[2]) > 1e-6)) { this._aim = null; return; }
    const a = this._aim = this._aimAt ??= [0, 0, 0];
    a[0] = dir[0]; a[1] = dir[1]; a[2] = dir[2];
  }

  siphonAim(out = new THREE.Vector3()) {
    return out.setFromMatrixColumn(this.siphon.mesh.matrix, 1).normalize();
  }
}

function toBody(F, x, y, z, out) {
  out[0] = x * F.f[0] + y * F.f[1] + z * F.f[2];
  out[1] = x * F.u[0] + y * F.u[1] + z * F.u[2];
  out[2] = x * F.s[0] + y * F.s[1] + z * F.s[2];
  return out;
}

function toWorld(F, v, out) {
  for (let a = 0; a < 3; a++) out[a] = F.f[a] * v[0] + F.u[a] * v[1] + F.s[a] * v[2];
  return out;
}

function randomInCone(rest, cone, rng, out) {
  const ang = cone * Math.sqrt(rng.next()), az = 2 * Math.PI * rng.next();
  const ax = Math.abs(rest[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let px = ax[1] * rest[2] - ax[2] * rest[1], py = ax[2] * rest[0] - ax[0] * rest[2], pz = ax[0] * rest[1] - ax[1] * rest[0];
  const pl = Math.hypot(px, py, pz);
  px /= pl; py /= pl; pz /= pl;
  const qx = rest[1] * pz - rest[2] * py, qy = rest[2] * px - rest[0] * pz, qz = rest[0] * py - rest[1] * px;
  const c = Math.cos(ang), s = Math.sin(ang), ca = Math.cos(az), sa = Math.sin(az);
  out[0] = rest[0] * c + (px * ca + qx * sa) * s;
  out[1] = rest[1] * c + (py * ca + qy * sa) * s;
  out[2] = rest[2] * c + (pz * ca + qz * sa) * s;
  return out;
}

function frame(P, o, part, out) {
  const { a, b, c } = part;
  _e1.set(P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]);
  _e2.set(P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]);
  if (_e1.lengthSq() < 1e-14) _e1.set(1, 0, 0);
  _e1.normalize();
  _n.crossVectors(_e1, _e2);
  if (_n.lengthSq() < 1e-14) _n.set(0, 1, 0).cross(_e1);
  if (_n.lengthSq() < 1e-14) _n.set(0, 0, 1);
  _n.normalize();
  if (part.flip) _n.negate();
  _e2.crossVectors(_n, _e1);
  out.makeBasis(_e1, _e2, _n);
  out.setPosition(P[a * 3] + o[0], P[a * 3 + 1] + o[1], P[a * 3 + 2] + o[2]);
  return out;
}

function vertexNormals(P, faces, count) {
  const N = new Float32Array(count * 3);
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f] * 3, b = faces[f + 1] * 3, c = faces[f + 2] * 3;
    const bx = P[b] - P[a], by = P[b + 1] - P[a + 1], bz = P[b + 2] - P[a + 2];
    const cx = P[c] - P[a], cy = P[c + 1] - P[a + 1], cz = P[c + 2] - P[a + 2];
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    for (const v of [a, b, c]) { N[v] += nx; N[v + 1] += ny; N[v + 2] += nz; }
  }
  for (let i = 0; i < count; i++) {
    const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
    N[i * 3] /= l; N[i * 3 + 1] /= l; N[i * 3 + 2] /= l;
  }
  return N;
}
