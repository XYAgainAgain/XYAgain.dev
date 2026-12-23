import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { snailSheen } from './snail-sheen.js';
import { SNAIL_MOVE_KNOBS, SNAIL_STALK, SNAIL_NECK, SNAIL_SHELL_PIVOT, snailQuat, snailMoveWeights, snailMoveState, stepSnailMove } from './snails-core.js';
import { SNAIL_MODEL } from '../../models/snails/snail-model.js';

function urlLook() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).get('snaillook') === 'old' ? 'old' : 'model';
}

const trackName = (s) => `snail ${s.id.slice(s.id.indexOf(':') + 1)}`;

const number = (s) => parseInt(s.id.slice(s.id.indexOf(':') + 1), 10) || 0;

function b64(s) {
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function decode(part, scale) {
  const q = new Int16Array(b64(part.pos)), pos = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) pos[i] = q[i] * scale;
  const uq = new Uint16Array(b64(part.uv)), uv = new Float32Array(uq.length);
  for (let i = 0; i < uq.length; i++) uv[i] = uq[i] / 65535;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(b64(part.index)), 1));
  // Keep exported normals; recomputing creases UV seams.
  const nq = new Int8Array(b64(part.nrm)), nrm = new Float32Array(nq.length);
  for (let i = 0; i < nq.length; i++) nrm[i] = nq[i] / 127;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.computeBoundingSphere();
  geo.boundingSphere.radius *= 1.2;
  return { geo, pos };
}

function buildModel(move) {
  const M = SNAIL_MODEL, shell = decode(M.shell, M.posScale), body = decode(M.body, M.posScale);
  body.geo.boundingSphere.radius += BEND_LIMIT;
  if (move) body.geo.setAttribute('snailMove', new THREE.BufferAttribute(snailMoveWeights(body.pos), 4));
  const sq = new Uint8Array(b64(M.body.sole)), sole = new Float32Array(sq.length);
  for (let i = 0; i < sq.length; i++) sole[i] = sq[i] / 255;
  const bend = [];
  for (let i = 0; i < sole.length; i++) if (sole[i] > 0.004) bend.push(i);
  return { shellGeo: shell.geo, geo: body.geo, base: body.pos, sole, bend: Int32Array.from(bend) };
}

// Per-snail uniforms read from body mesh userData (snailA/B/C).
function motionNode() {
  const { Fn, attribute, userData, positionLocal, vec3, float, sin, cos, sign, abs, length } = TSL;
  return Fn(() => {
    const w = attribute('snailMove', 'vec4'), a = userData('snailA', 'vec4'), b = userData('snailB', 'vec4'), c = userData('snailC', 'vec4');
    const p = positionLocal.toVar();
    const side = sign(w.x), foot = abs(w.x);
    const crest = sin(p.z.mul(c.y).add(a.x).sub(side.min(0).mul(Math.PI)));
    p.addAssign(vec3(side.mul(foot).mul(a.y).mul(crest.mul(0.5).add(0.5)), foot.mul(a.z).mul(crest), 0));
    const [bx, by, bz] = SNAIL_STALK.base;
    for (const [wt, base, yaw, pitch] of [[w.y, vec3(-bx, by, bz), b.x, b.y], [w.z, vec3(bx, by, bz), b.z, b.w]]) {
      const r = p.sub(base).mul(float(1).sub(a.w.mul(wt))).toVar();
      const ang = yaw.mul(wt), cs = cos(ang), sn = sin(ang);
      p.assign(base.add(vec3(r.x.mul(cs).add(r.z.mul(sn)), r.y.add(pitch.mul(wt).mul(length(r.xz))), r.z.mul(cs).sub(r.x.mul(sn)))));
    }
    const neck = vec3(...SNAIL_NECK), h = p.sub(neck).toVar(), ang = c.x.mul(w.w), cs = cos(ang), sn = sin(ang);
    p.assign(neck.add(vec3(h.x.mul(cs).add(h.z.mul(sn)), h.y, h.z.mul(cs).sub(h.x.mul(sn)))));
    return p;
  })();
}

function modelMaterials(move) {
  const loader = new THREE.TextureLoader(), T = SNAIL_MODEL.textures;
  const sheen = snailSheen();
  const load = (name, color) => {
    const t = loader.load(new URL(`../../models/snails/${name}`, import.meta.url).href);
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const shellNormal = load(T.shellNormal), shellOrm = load(T.shellOrm), bodyNormal = load(T.bodyNormal), bodyOrm = load(T.bodyOrm);
  const shell = T.shell.map((n) => new THREE.MeshStandardMaterial({
    map: load(n, true), normalMap: shellNormal, roughnessMap: shellOrm, aoMap: shellOrm, roughness: 0.9, metalness: 0,
  }));
  // Clearcoat fakes wet film without a transmission pass.
  const body = T.body.map((n) => new THREE.MeshPhysicalMaterial({
    map: load(n, true), normalMap: bodyNormal, roughnessMap: bodyOrm, aoMap: bodyOrm, roughness: 1, metalness: 0,
    clearcoat: 1, clearcoatRoughness: 0.07, ior: 1.6, specularIntensity: 1,
  }));
  const dry = sheen.node(0.35), wet = sheen.node(0.8);
  for (const m of shell) m.envNode = dry;
  for (const m of body) m.envNode = wet;
  if (move) {
    const node = motionNode();
    for (const m of body) m.positionNode = node;
  }
  return { shell, body, shared: [shellNormal, shellOrm, bodyNormal, bodyOrm, sheen.map] };
}

// Rock-conforming footprint grid in model units.
const GX0 = -0.42, GXS = 0.21, GNX = 5, GZ0 = -0.82, GZS = 0.25, GNZ = 8;
const BEND_LIMIT = 0.35;

function buildShellGeometry() {
  const steps = 24, sides = 8, turns = 2.25 * Math.PI * 2, tilt = -0.26;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const pos = [], idx = [];
  const center = (u, out) => {
    const g = 0.08 + 0.92 * (u ** 1.35), th = u * turns, R = 0.27 * g;
    const x = R * Math.cos(th), y0 = 0.54 * (1 - g) + 0.22, z0 = R * Math.sin(th);
    out[0] = x;
    out[1] = y0 * ct - z0 * st + 0.09;
    out[2] = y0 * st + z0 * ct - 0.05;
    out[3] = 0.23 * g;
  };
  const c0 = [0, 0, 0, 0], c1 = [0, 0, 0, 0];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    center(u, c0);
    center(Math.min(1, u + 0.01) - (i === steps ? 0.01 : 0), c1);
    let tx = i === steps ? c0[0] - c1[0] : c1[0] - c0[0];
    let ty = i === steps ? c0[1] - c1[1] : c1[1] - c0[1];
    let tz = i === steps ? c0[2] - c1[2] : c1[2] - c0[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    let n1x = -tz, n1y = 0, n1z = tx;
    let nl = Math.hypot(n1x, n1y, n1z);
    if (nl < 1e-5) { n1x = 1; n1y = 0; n1z = 0; nl = 1; }
    n1x /= nl; n1y /= nl; n1z /= nl;
    const n2x = ty * n1z - tz * n1y, n2y = tz * n1x - tx * n1z, n2z = tx * n1y - ty * n1x;
    const r = c0[3];
    for (let s = 0; s < sides; s++) {
      const ph = (s / sides) * Math.PI * 2, cp = Math.cos(ph), sp = Math.sin(ph);
      pos.push(
        c0[0] + r * (cp * n1x + sp * n2x),
        Math.max(0.02, c0[1] + r * (cp * n1y + sp * n2y)),
        c0[2] + r * (cp * n1z + sp * n2z),
      );
    }
  }
  for (let i = 0; i < steps; i++) {
    const a = i * sides, b = (i + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides;
      idx.push(a + s, a + s1, b + s1, a + s, b + s1, b + s);
    }
  }
  center(0, c0);
  const apex = pos.length / 3;
  pos.push(c0[0], c0[1] + 0.02, c0[2]);
  for (let s = 0; s < sides; s++) idx.push(apex, (s + 1) % sides, s);
  center(1, c1);
  const cap = pos.length / 3;
  pos.push(c1[0], Math.max(0.03, c1[1]), c1[2]);
  const last = steps * sides;
  for (let s = 0; s < sides; s++) idx.push(cap, last + s, last + ((s + 1) % sides));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildFootGeometry() {
  const segs = 12, pos = [0, 0.14, 0.05], idx = [];
  const rings = [[0.45, 0.12], [0.82, 0.06], [1.0, 0.008]];
  for (const [rf, y] of rings) {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2, sn = Math.sin(a), cs = Math.cos(a);
      const zScale = cs >= 0 ? 0.62 : 0.52;
      pos.push(sn * 0.40 * rf, y, cs * zScale * rf + 0.04);
    }
  }
  for (let s = 0; s < segs; s++) idx.push(0, 1 + ((s + 1) % segs), 1 + s);
  for (let r = 0; r < rings.length - 1; r++) {
    const a = 1 + r * segs, b = a + segs;
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      idx.push(a + s, a + s1, b + s1, a + s, b + s1, b + s);
    }
  }
  const bot = pos.length / 3;
  pos.push(0, 0.005, 0.04);
  const rim = 1 + (rings.length - 1) * segs;
  for (let s = 0; s < segs; s++) idx.push(bot, rim + s, rim + ((s + 1) % segs));

  for (const side of [-1, 1]) {
    const base = pos.length / 3, bx = side * 0.12, by = 0.08, bz = 0.52, r = 0.032;
    pos.push(bx - r, by, bz, bx + r, by, bz, bx, by + r * 1.4, bz, bx, by - r * 0.6, bz);
    const tip = pos.length / 3;
    pos.push(side * 0.19, 0.19, 0.72);
    idx.push(base, base + 2, tip, base + 2, base + 1, tip, base + 1, base + 3, tip, base + 3, base, tip);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/* Reads the snails and changes nothing on them. */
export class SnailView {
  constructor({ scene, snails, field = null, look = urlLook(), move = true }) {
    this.snails = snails;
    this.field = field;
    this.move = move && look !== 'old';
    this.moveKnobs = { ...SNAIL_MOVE_KNOBS };
    this.meshes = new Map();
    this.trackables = [];
    this._q = [0, 0, 0, 1];
    this._n3 = [0, 1, 0];
    this._lift = new Float32Array(GNX * GNZ);
    if (look === 'old') {
      this.shellGeo = buildShellGeometry();
      this.footGeo = buildFootGeometry();
      this.shellMats = [
        new THREE.MeshStandardMaterial({ color: 0x6e533b, roughness: 0.86, metalness: 0.02 }),
        new THREE.MeshStandardMaterial({ color: 0x5b6240, roughness: 0.86, metalness: 0.02 }),
      ];
      this.footMat = new THREE.MeshStandardMaterial({ color: 0xcbbba0, roughness: 0.9, metalness: 0 });
    } else {
      this.model = buildModel(this.move);
      this.modelMats = modelMaterials(this.move);
    }
    this.group = new THREE.Group();
    this.group.name = 'Snails';
    scene.add(this.group);
    for (const s of snails.list) this.attach(s);
  }

  attach(s) {
    const mesh = new THREE.Group(), q = snailQuat(s.n, s.dir, this._q);
    let body, shell;
    if (this.model) {
      const M = this.model, geo = new THREE.BufferGeometry();
      // Clone attributes per snail so disposing an eaten snail doesn't free shared buffers.
      geo.setAttribute('position', new THREE.BufferAttribute(M.base.slice(), 3));
      geo.setAttribute('uv', M.geo.getAttribute('uv').clone());
      geo.setAttribute('normal', M.geo.getAttribute('normal').clone());
      geo.setIndex(M.geo.getIndex().clone());
      if (this.move) geo.setAttribute('snailMove', M.geo.getAttribute('snailMove').clone());
      geo.boundingSphere = M.geo.boundingSphere.clone();
      const mats = this.modelMats, variant = (number(s) + s.tint) % mats.body.length;
      body = new THREE.Mesh(geo, mats.body[variant]); shell = new THREE.Mesh(M.shellGeo, mats.shell[variant]);
      mesh.userData.noContact = true;
      mesh.userData.bent = { p: [NaN, 0, 0], n: [0, 0, 0], dir: [0, 0, 0], flat: true, body };
      if (this.move) {
        body.userData.snailA = new THREE.Vector4();
        body.userData.snailB = new THREE.Vector4();
        body.userData.snailC = new THREE.Vector4();
        mesh.userData.move = snailMoveState(number(s));
        mesh.userData.lastP = [...s.p];
      }
    } else {
      body = new THREE.Mesh(this.footGeo, this.footMat);
      shell = new THREE.Mesh(this.shellGeo, this.shellMats[s.tint % this.shellMats.length]);
    }
    body.userData.noContact = shell.userData.noContact = true;
    body.userData.trackName = shell.userData.trackName = trackName(s);
    this.trackables.push(body, shell);
    mesh.add(body, shell);
    mesh.scale.setScalar(s.size);
    mesh.position.fromArray(s.p);
    mesh.quaternion.fromArray(q);
    this.group.add(mesh);
    this.meshes.set(s, mesh);
    this._bend(s, mesh);
  }

  detach(s) {
    const mesh = this.meshes.get(s);
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.userData.bent?.body.geometry.dispose();
    this.trackables = this.trackables.filter((m) => m.parent !== mesh);
    this.meshes.delete(s);
  }

  // Once per tick: the crawl animation measures how far each snail moved.
  advance(dt) {
    for (const [s, mesh] of this.meshes) {
      mesh.position.fromArray(s.plucked && s.held || s.p);
      mesh.quaternion.fromArray(snailQuat(s.n, s.dir, this._q));
      this._bend(s, mesh);
      this._animate(s, mesh, dt);
    }
  }

  _bend(s, mesh) {
    const st = mesh.userData.bent;
    if (!st) return;
    const field = this.field, M = this.model, pos = st.body.geometry.getAttribute('position'), arr = pos.array;
    if (!field || s.surface !== 'rock' || s.plucked) {
      if (!st.flat) { arr.set(M.base); pos.needsUpdate = true; st.flat = true; st.p[0] = NaN; }
      return;
    }
    const p = s.p, n = s.n, d = s.dir;
    if (Math.hypot(p[0] - st.p[0], p[1] - st.p[1], p[2] - st.p[2]) < 2e-4
      && n[0] * st.n[0] + n[1] * st.n[1] + n[2] * st.n[2] > 0.9998
      && d[0] * st.dir[0] + d[1] * st.dir[1] + d[2] * st.dir[2] > 0.9998) return;
    for (let i = 0; i < 3; i++) { st.p[i] = p[i]; st.n[i] = n[i]; st.dir[i] = d[i]; }
    let fx = d[0], fy = d[1], fz = d[2];
    const dn = fx * n[0] + fy * n[1] + fz * n[2];
    fx -= dn * n[0]; fy -= dn * n[1]; fz -= dn * n[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    const lx = n[1] * fz - n[2] * fy, ly = n[2] * fx - n[0] * fz, lz = n[0] * fy - n[1] * fx;
    const k = s.size, lift = this._lift, n3 = this._n3;
    for (let iz = 0; iz < GNZ; iz++) {
      const z = (GZ0 + iz * GZS) * k;
      for (let ix = 0; ix < GNX; ix++) {
        const x = (GX0 + ix * GXS) * k;
        const gap = field.distance(p[0] + lx * x + fx * z, p[1] + ly * x + fy * z, p[2] + lz * x + fz * z, n3);
        const v = (gap - 2e-4) / k;
        lift[iz * GNX + ix] = v > BEND_LIMIT ? BEND_LIMIT : v < -BEND_LIMIT ? -BEND_LIMIT : v;
      }
    }
    const base = M.base, sole = M.sole, bend = M.bend;
    for (let j = 0; j < bend.length; j++) {
      const i = bend[j], x = base[i * 3], z = base[i * 3 + 2];
      let gx = (x - GX0) / GXS, gz = (z - GZ0) / GZS;
      gx = gx < 0 ? 0 : gx > GNX - 1.001 ? GNX - 1.001 : gx;
      gz = gz < 0 ? 0 : gz > GNZ - 1.001 ? GNZ - 1.001 : gz;
      const ix = gx | 0, iz = gz | 0, u = gx - ix, w = gz - iz, r = iz * GNX + ix;
      const h = (lift[r] * (1 - u) + lift[r + 1] * u) * (1 - w) + (lift[r + GNX] * (1 - u) + lift[r + GNX + 1] * u) * w;
      arr[i * 3 + 1] = base[i * 3 + 1] - sole[i] * h;
    }
    pos.needsUpdate = true;
    st.flat = false;
  }

  // Foot ripple follows actual crawl displacement and stops when blocked or carried.
  _animate(s, mesh, dt) {
    const m = mesh.userData.move;
    if (!m) return;
    const last = mesh.userData.lastP, [body, shell] = mesh.children;
    const speed = s.plucked ? 0 : Math.min(2 * this.snails.knobs.speedMax / s.size, Math.hypot(s.p[0] - last[0], s.p[1] - last[1], s.p[2] - last[2]) / dt / s.size);
    last[0] = s.p[0]; last[1] = s.p[1]; last[2] = s.p[2];
    stepSnailMove(m, dt, speed, !!s.plucked || s.touched, this.moveKnobs);
    body.userData.snailA.fromArray(m.a);
    body.userData.snailB.fromArray(m.b);
    body.userData.snailC.fromArray(m.c);
    const e = this._euler ??= new THREE.Euler(), v = this._pivot ??= new THREE.Vector3();
    shell.quaternion.setFromEuler(e.set(0, m.shellYaw, m.shellRoll));
    v.fromArray(SNAIL_SHELL_PIVOT);
    shell.position.fromArray(SNAIL_SHELL_PIVOT).sub(v.applyQuaternion(shell.quaternion));
  }

  destroy() {
    for (const s of [...this.meshes.keys()]) this.detach(s);
    this.group.removeFromParent();
    this.shellGeo?.dispose();
    this.footGeo?.dispose();
    for (const m of this.shellMats ?? []) m.dispose();
    this.footMat?.dispose();
    this.model?.geo.dispose();
    this.model?.shellGeo.dispose();
    if (this.modelMats) {
      for (const m of [...this.modelMats.shell, ...this.modelMats.body]) { m.map.dispose(); m.dispose(); }
      for (const t of this.modelMats.shared) t.dispose();
    }
  }
}
