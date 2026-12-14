import { TANK } from '../config.js';
import { createRng, deriveSeed } from '../../../pond/js/rng.js';

export const SNAIL_SALT = 0x54a11;

export const SNAIL_KNOBS = {
  count: 4,
  maxCount: 4,
  panelMax: 16,
  sizeMin: 0.015,
  sizeMax: 0.025,
  colliderShare: 0.45,
  speedMin: 0.002,
  speedMax: 0.004,
  crawlMin: 12,
  crawlMax: 34,
  pauseMin: 3,
  pauseMax: 10,
  wanderTurn: 0.07,
  wanderEvery: 5,
  resumeTurn: 0.65,
  respawnTime: 600,
  respawnSpread: 60,
  rockShare: 0.5,
  sandMargin: 0.025,
  sandRescueStep: 0.005,
  waterMargin: 0.025,
  cornerMargin: 0.025,
  rockClear: 0.022,
  rockSeam: 0.002,
  rockOffset: 5e-5,
  rockTol: 4e-4,
  rockStepMinLimit: 0.005,
  rockStepScale: 6,
  rockStepMinDot: -0.2,
  minRockUp: -0.25,
  keepFromHer: 0.28,
  minSpacing: 0.12,
  clingBreak: 0.045,
  clingHold: 2.5,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* Distance inside the four vertical glass panes; `out` receives the inward unit normal. */
export function glassDistance(x, y, z, tank = TANK, out = null) {
  const hw = tank.w / 2, hd = tank.d / 2;
  const dL = x + hw, dR = hw - x, dB = z + hd, dF = hd - z;
  let d = dL, nx = 1, nz = 0;
  if (dR < d) { d = dR; nx = -1; nz = 0; }
  if (dB < d) { d = dB; nx = 0; nz = 1; }
  if (dF < d) { d = dF; nx = 0; nz = -1; }
  if (out) { out[0] = nx; out[1] = 0; out[2] = nz; }
  return d;
}

export function snapToGlass(p, n, tank = TANK) {
  const hw = tank.w / 2, hd = tank.d / 2;
  if (n[0] > 0.5) { p[0] = -hw; p[2] = clamp(p[2], -hd, hd); n[0] = 1; n[1] = 0; n[2] = 0; }
  else if (n[0] < -0.5) { p[0] = hw; p[2] = clamp(p[2], -hd, hd); n[0] = -1; n[1] = 0; n[2] = 0; }
  else if (n[2] > 0.5) { p[2] = -hd; p[0] = clamp(p[0], -hw, hw); n[0] = 0; n[1] = 0; n[2] = 1; }
  else { p[2] = hd; p[0] = clamp(p[0], -hw, hw); n[0] = 0; n[1] = 0; n[2] = -1; }
  return p;
}

/* Damped Newton projection onto a positive offset outside the rock zero-isosurface so a foot never tests as inside rock. */
export function projectRock(x, y, z, rockDist, k = SNAIL_KNOBS, outP = [0, 0, 0], outN = [0, 1, 0]) {
  if (!rockDist) return false;
  let px = x, py = y, pz = z;
  const target = k.rockOffset, g = [0, 1, 0];
  for (let it = 0; it < 8; it++) {
    const d = rockDist(px, py, pz, g);
    if (!Number.isFinite(d)) return false;
    const err = d - target;
    if (d > 0 && Math.abs(err) <= target * 0.6) {
      outP[0] = px; outP[1] = py; outP[2] = pz;
      outN[0] = g[0]; outN[1] = g[1]; outN[2] = g[2];
      return true;
    }
    const step = clamp(err * 0.8, -0.015, 0.015);
    px -= g[0] * step; py -= g[1] * step; pz -= g[2] * step;
  }
  let d = rockDist(px, py, pz, g);
  if (d <= 0 && Number.isFinite(d)) {
    const lift = target - d;
    px += g[0] * lift; py += g[1] * lift; pz += g[2] * lift;
    d = rockDist(px, py, pz, g);
  }
  if (!(d > 0 && d <= k.rockTol)) return false;
  outP[0] = px; outP[1] = py; outP[2] = pz;
  outN[0] = g[0]; outN[1] = g[1]; outN[2] = g[2];
  return true;
}

function anyTangent(n, out) {
  let tx = Math.abs(n[1]) < 0.9 ? -n[2] : 1, ty = 0, tz = Math.abs(n[1]) < 0.9 ? n[0] : 0;
  const dot = tx * n[0] + ty * n[1] + tz * n[2];
  tx -= dot * n[0]; ty -= dot * n[1]; tz -= dot * n[2];
  const l = Math.hypot(tx, ty, tz) || 1;
  out[0] = tx / l; out[1] = ty / l; out[2] = tz / l;
  return out;
}

/* Minimal-arc parallel transport of tangent `dir` from `n0` to `n1` so 90° edges never collapse the heading to zero. */
export function transportTangent(dir, n0, n1, out = [0, 0, 1]) {
  const c = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2];
  let vx = dir[0], vy = dir[1], vz = dir[2];
  if (c < 0.999999 && c > -0.999) {
    const kx = n0[1] * n1[2] - n0[2] * n1[1], ky = n0[2] * n1[0] - n0[0] * n1[2], kz = n0[0] * n1[1] - n0[1] * n1[0];
    const kv = (kx * vx + ky * vy + kz * vz) / (1 + c);
    const cx = ky * vz - kz * vy, cy = kz * vx - kx * vz, cz = kx * vy - ky * vx;
    vx = vx * c + cx + kx * kv; vy = vy * c + cy + ky * kv; vz = vz * c + cz + kz * kv;
  }
  const d = vx * n1[0] + vy * n1[1] + vz * n1[2];
  vx -= d * n1[0]; vy -= d * n1[1]; vz -= d * n1[2];
  const l = Math.hypot(vx, vy, vz);
  if (l < 1e-9) return anyTangent(n1, out);
  out[0] = vx / l; out[1] = vy / l; out[2] = vz / l;
  return out;
}

export function turnTangent(dir, n, angle, out = [0, 0, 1]) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const cx = n[1] * dir[2] - n[2] * dir[1], cy = n[2] * dir[0] - n[0] * dir[2], cz = n[0] * dir[1] - n[1] * dir[0];
  let vx = dir[0] * ca + cx * sa, vy = dir[1] * ca + cy * sa, vz = dir[2] * ca + cz * sa;
  const d = vx * n[0] + vy * n[1] + vz * n[2];
  vx -= d * n[0]; vy -= d * n[1]; vz -= d * n[2];
  const l = Math.hypot(vx, vy, vz);
  if (l < 1e-9) return anyTangent(n, out);
  out[0] = vx / l; out[1] = vy / l; out[2] = vz / l;
  return out;
}

/* Unit quaternion orienting local +Y to surface normal `n` and local +Z to crawl heading `dir`. */
export function snailQuat(n, dir, out = [0, 0, 0, 1]) {
  const yx = n[0], yy = n[1], yz = n[2];
  let zx = dir[0], zy = dir[1], zz = dir[2];
  const yd = yx * zx + yy * zy + yz * zz;
  zx -= yd * yx; zy -= yd * yy; zz -= yd * yz;
  const zl = Math.hypot(zx, zy, zz);
  if (zl > 1e-9) { zx /= zl; zy /= zl; zz /= zl; } else { const t = anyTangent(n, out); zx = t[0]; zy = t[1]; zz = t[2]; }
  const xx = yy * zz - yz * zy, xy = yz * zx - yx * zz, xz = yx * zy - yy * zx;
  const tr = xx + yy + zz;
  let qx, qy, qz, qw;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    qw = 0.25 * s; qx = (yz - zy) / s; qy = (zx - xz) / s; qz = (xy - yx) / s;
  } else if (xx > yy && xx > zz) {
    const s = Math.sqrt(1 + xx - yy - zz) * 2;
    qw = (yz - zy) / s; qx = 0.25 * s; qy = (yx + xy) / s; qz = (zx + xz) / s;
  } else if (yy > zz) {
    const s = Math.sqrt(1 + yy - xx - zz) * 2;
    qw = (zx - xz) / s; qx = (yx + xy) / s; qy = 0.25 * s; qz = (zy + yz) / s;
  } else {
    const s = Math.sqrt(1 + zz - xx - yy) * 2;
    qw = (xy - yx) / s; qx = (zx + xz) / s; qy = (zy + yz) / s; qz = 0.25 * s;
  }
  const l = Math.hypot(qx, qy, qz, qw) || 1;
  out[0] = qx / l; out[1] = qy / l; out[2] = qz / l; out[3] = qw / l;
  return out;
}

function invQuatVec(q, vx, vy, vz, out) {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + qy * tz - qz * ty;
  out[1] = vy + qw * ty + qz * tx - qx * tz;
  out[2] = vz + qw * tz + qx * ty - qy * tx;
}

function quatVec(q, vx, vy, vz, out) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + qy * tz - qz * ty;
  out[1] = vy + qw * ty + qz * tx - qx * tz;
  out[2] = vz + qw * tz + qx * ty - qy * tx;
}

/* Signed distance to the divider world's panel and boulders when no baked rockwork grid is loaded. */
export function primitiveRockDistance(prims) {
  if (!prims?.length) return null;
  const loc = [0, 0, 0], g = [0, 1, 0];
  return (x, y, z, out) => {
    let best = Infinity;
    for (const p of prims) {
      const dx = x - p.pos[0], dy = y - p.pos[1], dz = z - p.pos[2];
      let d;
      if (p.kind === 'sphere') {
        const l = Math.hypot(dx, dy, dz);
        d = l - p.size[0];
        if (l > 1e-12) { g[0] = dx / l; g[1] = dy / l; g[2] = dz / l; } else { g[0] = 0; g[1] = 1; g[2] = 0; }
      } else if (p.kind === 'capsule') {
        invQuatVec(p.rot, dx, dy, dz, loc);
        const cy = clamp(loc[1], -p.size[0], p.size[0]), vx = loc[0], vy = loc[1] - cy, vz = loc[2], l = Math.hypot(vx, vy, vz);
        d = l - p.size[1];
        if (l > 1e-12) quatVec(p.rot, vx / l, vy / l, vz / l, g); else quatVec(p.rot, 1, 0, 0, g);
      } else if (p.kind === 'box') {
        invQuatVec(p.rot, dx, dy, dz, loc);
        const ax = Math.abs(loc[0]) - p.size[0], ay = Math.abs(loc[1]) - p.size[1], az = Math.abs(loc[2]) - p.size[2];
        const ox = Math.max(0, ax), oy = Math.max(0, ay), oz = Math.max(0, az), outL = Math.hypot(ox, oy, oz);
        if (outL > 0) {
          d = outL;
          quatVec(p.rot, (loc[0] < 0 ? -ox : ox) / outL, (loc[1] < 0 ? -oy : oy) / outL, (loc[2] < 0 ? -oz : oz) / outL, g);
        } else if (ax >= ay && ax >= az) {
          d = ax; quatVec(p.rot, loc[0] < 0 ? -1 : 1, 0, 0, g);
        } else if (ay >= az) {
          d = ay; quatVec(p.rot, 0, loc[1] < 0 ? -1 : 1, 0, g);
        } else {
          d = az; quatVec(p.rot, 0, 0, loc[2] < 0 ? -1 : 1, g);
        }
      } else continue;
      if (d < best) { best = d; if (out) { out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; } }
    }
    return best;
  };
}

export class SnailsCore {
  constructor({
    seed = 1,
    tank = TANK,
    waterY = 0.9,
    floorAt = () => 0.05,
    rockDist = null,
    herPos = null,
    knobs = {},
  } = {}) {
    this.knobs = { ...SNAIL_KNOBS, ...knobs };
    this.tank = tank;
    this.waterY = waterY;
    this.floorAt = floorAt;
    this.rockDist = rockDist;
    this.herPos = herPos;
    this.rng = createRng(deriveSeed(seed | 0, SNAIL_SALT));
    this.time = 0;
    this.nextId = 1;
    this.meals = 0;
    this.mealLog = [];
    this.pendingRespawns = 0;
    this.nextRespawnAt = Infinity;
    this.list = [];
    this.onGone = [];
    this.onGone.add = (fn) => { if (typeof fn === 'function' && !this.onGone.includes(fn)) this.onGone.push(fn); return this.onGone; };
    this.onGone.delete = (fn) => { const i = this.onGone.indexOf(fn); if (i >= 0) this.onGone.splice(i, 1); return i >= 0; };
    this._rP = [0, 0, 0]; this._rN = [0, 1, 0]; this._gN = [0, 0, 1]; this._tN = [0, 1, 0]; this._d = [0, 0, 1]; this._cand = [0, 0, 1];
    this._up = [0, 1, 0];

    const startCount = Math.max(0, Math.round(this.knobs.count));
    for (let i = 0; i < startCount; i++) this.spawn({ force: true });
  }

  _drawRespawnDelay() {
    const k = this.knobs, s = Math.max(0, k.respawnSpread);
    return Math.max(0.1, k.respawnTime + (s > 0 ? this.rng.range(-s, s) : 0));
  }

  _validBounds(x, y, z, rescueClearance) {
    const k = this.knobs, bed = this.floorAt(x, z);
    return y <= this.waterY - k.waterMargin
      && (rescueClearance === undefined ? y >= bed + k.sandMargin : y - bed > rescueClearance);
  }

  _validRockStep(s, p, n, ds) {
    const k = this.knobs;
    return Math.hypot(p[0] - s.p[0], p[1] - s.p[1], p[2] - s.p[2]) <= Math.max(k.rockStepMinLimit, k.rockStepScale * ds)
      && n[0] * s.n[0] + n[1] * s.n[1] + n[2] * s.n[2] >= k.rockStepMinDot;
  }

  _clearOfCrowd(x, y, z, relax) {
    const k = this.knobs, her = this.herPos?.();
    const keepHer = relax ? k.keepFromHer * 0.45 : k.keepFromHer;
    if (her && Number.isFinite(her[0] + her[1] + her[2]) && Math.hypot(x - her[0], y - her[1], z - her[2]) < keepHer) return false;
    const minSep = relax ? k.minSpacing * 0.35 : k.minSpacing;
    for (const s of this.list) if (Math.hypot(x - s.p[0], y - s.p[1], z - s.p[2]) < minSep) return false;
    return true;
  }

  _sampleGlass(relax) {
    const k = this.knobs, hw = this.tank.w / 2, hd = this.tank.d / 2, m = k.cornerMargin;
    const maxY = this.waterY - k.waterMargin, perim = 2 * (this.tank.w + this.tank.d);
    for (let t = 0; t < 60; t++) {
      const u = this.rng.range(0, perim), y = this.rng.range(0.08, Math.max(0.09, maxY));
      let x = 0, z = 0, nx = 0, nz = 0;
      if (u < this.tank.w) {
        x = this.rng.range(-hw + m, hw - m); z = hd; nz = -1;
      } else if (u < this.tank.w + this.tank.d) {
        x = hw; z = this.rng.range(-hd + m, hd - m); nx = -1;
      } else if (u < 2 * this.tank.w + this.tank.d) {
        x = this.rng.range(-hw + m, hw - m); z = -hd; nz = 1;
      } else {
        x = -hw; z = this.rng.range(-hd + m, hd - m); nx = 1;
      }
      if (!this._validBounds(x, y, z)) continue;
      if (this.rockDist && this.rockDist(x, y, z, this._tN) < k.rockClear) continue;
      if (!this._clearOfCrowd(x, y, z, relax)) continue;
      return { p: [x, y, z], n: [nx, 0, nz], surface: 'glass' };
    }
    return null;
  }

  _sampleRock(relax) {
    if (!this.rockDist) return null;
    const k = this.knobs, hw = this.tank.w / 2 - 0.02, hd = this.tank.d / 2 - 0.02;
    const maxY = this.waterY - k.waterMargin, p = this._rP, n = this._rN;
    for (let t = 0; t < 120; t++) {
      const rx = this.rng.range(-hw, hw), ry = this.rng.range(0.08, Math.max(0.09, maxY)), rz = this.rng.range(-hd, hd);
      const d0 = this.rockDist(rx, ry, rz, n);
      if (!(Math.abs(d0) < 0.08)) continue;
      if (!projectRock(rx, ry, rz, this.rockDist, k, p, n)) continue;
      if (n[1] < Math.max(k.minRockUp, -0.1)) continue;
      if (glassDistance(p[0], p[1], p[2], this.tank) < 0.02) continue;
      if (!this._validBounds(p[0], p[1], p[2])) continue;
      // Require open water outside the shell so a snail never spawns wedged inside a millimeter crevice.
      if (this.rockDist(p[0] + n[0] * 0.022, p[1] + n[1] * 0.022, p[2] + n[2] * 0.022, this._tN) < 0.015) continue;
      if (!this._clearOfCrowd(p[0], p[1], p[2], relax)) continue;
      return { p: [p[0], p[1], p[2]], n: [n[0], n[1], n[2]], surface: 'rock' };
    }
    return null;
  }

  _pickSpot() {
    const wantRock = !!this.rockDist && this.rng.chance(this.knobs.rockShare);
    for (const relax of [false, true]) {
      const first = wantRock ? this._sampleRock(relax) : this._sampleGlass(relax);
      if (first) return first;
      const second = wantRock ? this._sampleGlass(relax) : this._sampleRock(relax);
      if (second) return second;
    }
    return null;
  }

  spawn({ force = false } = {}) {
    const k = this.knobs, cap = force ? k.panelMax : k.maxCount;
    if (this.list.length >= cap) return null;
    const spot = this._pickSpot();
    if (!spot) return null;
    const id = `snail:${this.nextId++}`;
    const size = this.rng.range(k.sizeMin, k.sizeMax);
    const radius = size * k.colliderShare;
    const speed = this.rng.range(k.speedMin, k.speedMax);
    const dir = turnTangent(anyTangent(spot.n, [0, 0, 1]), spot.n, this.rng.range(0, Math.PI * 2), [0, 0, 1]);
    const crawl = this.rng.chance(0.75);
    const snail = {
      id,
      p: spot.p,
      n: spot.n,
      surface: spot.surface,
      entry: null,
      dir,
      size,
      radius,
      speed,
      tint: this.rng.int(0, 1),
      phase: crawl ? 'crawl' : 'pause',
      phaseLeft: crawl ? this.rng.range(2, k.crawlMax) : this.rng.range(1, k.pauseMax),
      turnRate: crawl ? this.rng.range(-k.wanderTurn, k.wanderTurn) : 0,
      wanderLeft: this.rng.range(1, k.wanderEvery),
    };
    this.list.push(snail);
    if (this.list.length >= k.maxCount) {
      this.pendingRespawns = 0;
      this.nextRespawnAt = Infinity;
    }
    return snail;
  }

  eat(idOrSnail, beforeNotify = null) {
    const id = typeof idOrSnail === 'string' ? idOrSnail : idOrSnail?.id ?? String(idOrSnail);
    const idx = this.list.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    const [removed] = this.list.splice(idx, 1);
    this.meals++;
    this.mealLog.push({ id: removed.id, t: this.time, p: [...removed.p], surface: removed.surface });
    if (this.list.length + this.pendingRespawns < this.knobs.maxCount) {
      const wasIdle = this.pendingRespawns === 0;
      this.pendingRespawns++;
      if (wasIdle) this.nextRespawnAt = this.time + this._drawRespawnDelay();
    }
    beforeNotify?.(removed);
    for (const fn of [...this.onGone]) fn(removed.id);
    return true;
  }

  get(id) {
    return this.list.find((s) => s.id === id) ?? null;
  }

  byEntry(entry) {
    return entry ? (this.list.find((s) => s.entry === entry) ?? null) : null;
  }

  /* Commits a step only when all surface, rock, sand, and water invariants hold on the destination point. */
  _tryStep(s, dir, ds, rescueClearance) {
    const k = this.knobs, tank = this.tank, hw = tank.w / 2, hd = tank.d / 2;
    const rP = this._rP, rN = this._rN, gN = this._gN, tN = this._tN, nextDir = this._d;
    if (s.surface === 'glass') {
      let qx = s.p[0] + dir[0] * ds, qy = s.p[1] + dir[1] * ds, qz = s.p[2] + dir[2] * ds;
      let nx = s.n[0], nz = s.n[2];
      // Crossing an aquarium corner turns the snail onto the meeting pane by the remaining arc length.
      if (nz !== 0 && Math.abs(qx) > hw) {
        const over = Math.abs(qx) - hw;
        nx = qx > 0 ? -1 : 1; qx = qx > 0 ? hw : -hw;
        qz = clamp(s.p[2] + nz * over, -hd, hd); nz = 0;
      } else if (nx !== 0 && Math.abs(qz) > hd) {
        const over = Math.abs(qz) - hd;
        nz = qz > 0 ? -1 : 1; qz = qz > 0 ? hd : -hd;
        qx = clamp(s.p[0] + nx * over, -hw, hw); nx = 0;
      } else {
        gN[0] = nx; gN[1] = 0; gN[2] = nz;
        rP[0] = qx; rP[1] = qy; rP[2] = qz;
        snapToGlass(rP, gN, tank);
        qx = rP[0]; qy = rP[1]; qz = rP[2]; nx = gN[0]; nz = gN[2];
      }
      const dr = this.rockDist ? this.rockDist(qx, qy, qz, tN) : Infinity;
      if (dr > k.rockSeam || (dr > 0 && dir[0] * tN[0] + dir[1] * tN[1] + dir[2] * tN[2] >= 0)) {
        if (!this._validBounds(qx, qy, qz, rescueClearance)) return false;
        gN[0] = nx; gN[1] = 0; gN[2] = nz;
        transportTangent(dir, s.n, gN, nextDir);
        s.p[0] = qx; s.p[1] = qy; s.p[2] = qz;
        s.n[0] = nx; s.n[1] = 0; s.n[2] = nz;
        s.dir[0] = nextDir[0]; s.dir[1] = nextDir[1]; s.dir[2] = nextDir[2];
        return true;
      }
      if (!projectRock(qx, qy, qz, this.rockDist, k, rP, rN)) return false;
      if (rN[1] < k.minRockUp || glassDistance(rP[0], rP[1], rP[2], tank) < 0
        || !this._validRockStep(s, rP, rN, ds) || !this._validBounds(...rP, rescueClearance)) return false;
      transportTangent(dir, s.n, rN, nextDir);
      if (glassDistance(rP[0] + nextDir[0] * ds, rP[1] + nextDir[1] * ds, rP[2] + nextDir[2] * ds, tank) < 0) return false;
      s.surface = 'rock';
      s.p[0] = rP[0]; s.p[1] = rP[1]; s.p[2] = rP[2];
      s.n[0] = rN[0]; s.n[1] = rN[1]; s.n[2] = rN[2];
      s.dir[0] = nextDir[0]; s.dir[1] = nextDir[1]; s.dir[2] = nextDir[2];
      return true;
    }

    // Flat tangent steps stall on a sharp convex lip; dipping slightly inward wraps the foot onto the meeting top.
    let ok = projectRock(s.p[0] + dir[0] * ds, s.p[1] + dir[1] * ds, s.p[2] + dir[2] * ds, this.rockDist, k, rP, rN);
    if (!ok || Math.hypot(rP[0] - s.p[0], rP[1] - s.p[1], rP[2] - s.p[2]) < 0.2 * ds) {
      ok = projectRock(
        s.p[0] + (dir[0] - 0.5 * s.n[0]) * ds,
        s.p[1] + (dir[1] - 0.5 * s.n[1]) * ds,
        s.p[2] + (dir[2] - 0.5 * s.n[2]) * ds,
        this.rockDist, k, rP, rN,
      );
    }
    if (!ok || rN[1] < k.minRockUp || !this._validRockStep(s, rP, rN, ds)) return false;
    const dg = glassDistance(rP[0], rP[1], rP[2], tank, gN);
    if (dg >= 1e-4 || (dg >= 0 && dir[0] * gN[0] + dir[1] * gN[1] + dir[2] * gN[2] >= 0)) {
      if (!this._validBounds(...rP, rescueClearance)) return false;
      if (Math.hypot(rP[0] - s.p[0], rP[1] - s.p[1], rP[2] - s.p[2]) < 0.1 * ds) return false;
      transportTangent(dir, s.n, rN, nextDir);
      s.p[0] = rP[0]; s.p[1] = rP[1]; s.p[2] = rP[2];
      s.n[0] = rN[0]; s.n[1] = rN[1]; s.n[2] = rN[2];
      s.dir[0] = nextDir[0]; s.dir[1] = nextDir[1]; s.dir[2] = nextDir[2];
      return true;
    }
    snapToGlass(rP, gN, tank);
    if (!this._validBounds(...rP, rescueClearance)) return false;
    transportTangent(dir, s.n, gN, nextDir);
    if (this.rockDist) {
      const d0 = this.rockDist(rP[0], rP[1], rP[2], tN);
      const d1 = this.rockDist(rP[0] + nextDir[0] * 0.003, rP[1] + nextDir[1] * 0.003, rP[2] + nextDir[2] * 0.003, tN);
      if (!(d0 > 0 && d1 > k.rockSeam)) return false;
    }
    s.surface = 'glass';
    s.p[0] = rP[0]; s.p[1] = rP[1]; s.p[2] = rP[2];
    s.n[0] = gN[0]; s.n[1] = gN[1]; s.n[2] = gN[2];
    s.dir[0] = nextDir[0]; s.dir[1] = nextDir[1]; s.dir[2] = nextDir[2];
    return true;
  }

  _stepSnail(s, dt) {
    const k = this.knobs;
    // If sand rose beneath a resting snail, slide it upward before normal grazing resumes.
    const bed = this.floorAt(s.p[0], s.p[2]);
    const floorMin = bed + k.sandMargin;
    if (s.p[1] < floorMin) {
      const clearance = s.p[1] - bed;
      const up = turnTangent([0, 1, 0], s.n, 0, this._up);
      if (this._tryStep(s, up, k.sandRescueStep, clearance)) return;
      // A flat rock top can gain clearance by crawling toward thinner sand.
      for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
        turnTangent(up, s.n, angle, this._cand);
        if (this._tryStep(s, this._cand, k.sandRescueStep, clearance)) return;
      }
      return;
    }

    s.phaseLeft -= dt;
    if (s.phaseLeft <= 0) {
      if (s.phase === 'crawl') {
        s.phase = 'pause';
        s.phaseLeft = this.rng.range(k.pauseMin, k.pauseMax);
        s.turnRate = 0;
      } else {
        s.phase = 'crawl';
        s.phaseLeft = this.rng.range(k.crawlMin, k.crawlMax);
        s.speed = this.rng.range(k.speedMin, k.speedMax);
        turnTangent(s.dir, s.n, this.rng.range(-k.resumeTurn, k.resumeTurn), s.dir);
        s.turnRate = this.rng.range(-k.wanderTurn, k.wanderTurn);
        s.wanderLeft = this.rng.range(1.5, k.wanderEvery);
      }
    }

    if (s.phase !== 'crawl') return;
    s.wanderLeft -= dt;
    if (s.wanderLeft <= 0) {
      s.turnRate = this.rng.range(-k.wanderTurn, k.wanderTurn);
      s.wanderLeft = this.rng.range(1.5, k.wanderEvery);
    }
    if (s.turnRate !== 0) turnTangent(s.dir, s.n, s.turnRate * dt, s.dir);

    const ds = s.speed * dt;
    if (!(ds > 0)) return;
    if (this._tryStep(s, s.dir, ds)) return;

    const sign = this.rng.chance(0.5) ? 1 : -1;
    const angles = [0.75 * sign, -0.75 * sign, 1.55 * sign, -1.55 * sign, 2.4 * sign, -2.4 * sign, Math.PI];
    for (const a of angles) {
      turnTangent(s.dir, s.n, a, this._cand);
      if (this._tryStep(s, this._cand, ds)) return;
    }
    turnTangent(s.dir, s.n, Math.PI, s.dir);
  }

  tick(dt) {
    if (!(dt > 0)) return null;
    this.time += dt;
    let spawned = null;
    if (this.pendingRespawns > 0 && this.time >= this.nextRespawnAt) {
      this.pendingRespawns--;
      if (this.list.length < this.knobs.maxCount) {
        spawned = this.spawn({ force: false });
        if (!spawned) this.pendingRespawns++;
      }
      this.nextRespawnAt = this.pendingRespawns > 0 && this.list.length < this.knobs.maxCount
        ? this.time + this._drawRespawnDelay()
        : Infinity;
      if (this.list.length >= this.knobs.maxCount) this.pendingRespawns = 0;
    }
    for (const s of this.list) if (!s.plucked) this._stepSnail(s, dt);
    return spawned;
  }

  describe() {
    let glass = 0, rock = 0;
    for (const s of this.list) { if (s.surface === 'rock') rock++; else glass++; }
    const wait = this.pendingRespawns > 0 && Number.isFinite(this.nextRespawnAt)
      ? ` · next in ${Math.max(0, Math.ceil(this.nextRespawnAt - this.time))} s`
      : '';
    return `${this.list.length} alive (glass ${glass}, rock ${rock}) · eaten ${this.meals}${wait}`;
  }
}

// Model units are shell diameters, angles radians, times seconds.
export const SNAIL_MOVE_KNOBS = {
  rippleSide: 0.05,
  rippleLift: 0.02,
  rippleLength: 0.42,
  rippleRatio: 4,
  glideFull: 0.1,
  glideEase: 0.5,
  stalkYaw: 0.22,
  stalkPitch: 0.14,
  stalkBusy: 0.7,
  twitchMin: 1.5,
  twitchMax: 5,
  twitchDip: 0.3,
  twitchTime: 0.25,
  flinchIn: 0.08,
  flinchOut: 1.2,
  flinchShrink: 0.6,
  flinchDip: 0.35,
  headSweep: 0.12,
  headRate: 0.8,
  shellLag: 0.6,
  shellFollow: 0.35,
  shellRock: 0.025,
};

// Measured off the model's right tentacle; the left mirrors it in x.
export const SNAIL_STALK = { base: [0.08, 0.195, 0.47], tip: [0.27, 0.236, 0.725], reach: 0.035 };
export const SNAIL_NECK = [0, 0.1, 0.32];
export const SNAIL_SHELL_PIVOT = [0, 0.1, -0.1];

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* Per vertex: side-signed foot weight, left stalk, right stalk, head. A pure function of rest position, so the unwelded seams move together. */
export function snailMoveWeights(pos) {
  const n = pos.length / 3, out = new Float32Array(n * 4);
  const [bx, by, bz] = SNAIL_STALK.base, [tx, ty, tz] = SNAIL_STALK.tip;
  const dx = tx - bx, dy = ty - by, dz = tz - bz, dd = dx * dx + dy * dy + dz * dz;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], ax = Math.abs(x);
    const band = smooth(0.005, 0.035, y) * (1 - smooth(0.11, 0.17, y));
    out[i * 4] = Math.sign(x) * smooth(0.08, 0.26, ax) * band;
    const vx = ax - bx, vy = y - by, vz = z - bz, t = clamp((vx * dx + vy * dy + vz * dz) / dd, 0, 1);
    const gap = Math.hypot(vx - dx * t, vy - dy * t, vz - dz * t);
    const stalk = y > 0.16 && gap < SNAIL_STALK.reach ? t ** 1.2 * (1 - smooth(0.6 * SNAIL_STALK.reach, SNAIL_STALK.reach, gap)) : 0;
    out[i * 4 + (x < 0 ? 1 : 2)] = stalk;
    out[i * 4 + 3] = smooth(0.3, 0.5, z) * smooth(0, 0.05, y);
  }
  return out;
}

function hash01(seed, n) {
  let h = Math.imul((seed ^ 0x9e3779b9) + Math.imul(n, 0x85ebca6b), 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x27d4eb2f); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export function snailMoveState(seed) {
  const m = { seed: seed >>> 0, n: 0, clock: 0, wave: 0, glide: 0, retract: 0, twitch: [0, 0], twitchAt: [0, 0], shellYaw: 0, shellRoll: 0, a: [0, 0, 0, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0] };
  for (let s = 0; s < 2; s++) m.twitchAt[s] = 0.5 + 4 * hash01(m.seed, 7 + s);
  return m;
}

/* `speed` in shell diameters per second over the surface; `touched` while an arm is on it or holds it. Draws nothing from the core's generator. */
export function stepSnailMove(m, dt, speed, touched, k = SNAIL_MOVE_KNOBS) {
  if (!(dt > 0)) return m;
  const TAU = Math.PI * 2;
  m.glide += (clamp(speed / k.glideFull, 0, 1) - m.glide) * (1 - Math.exp(-dt / k.glideEase));
  // Half-wave shell rock reads the phase too, hence the 2-turn wrap.
  m.wave = (m.wave + dt * TAU * speed * k.rippleRatio / k.rippleLength) % (2 * TAU);
  const want = touched ? 1 : 0;
  m.retract += (want - m.retract) * (1 - Math.exp(-dt / (m.retract < want ? k.flinchIn : k.flinchOut)));
  const busy = 1 + k.stalkBusy * m.glide, calm = 1 - m.retract, c = (m.clock += dt * busy);
  for (let s = 0; s < 2; s++) {
    const ph = TAU * hash01(m.seed, s);
    if (c >= m.twitchAt[s]) {
      m.twitch[s] = 1;
      m.twitchAt[s] = c + k.twitchMin + (k.twitchMax - k.twitchMin) * hash01(m.seed, 100 + m.n++);
    }
    m.twitch[s] *= Math.exp(-dt * busy / k.twitchTime);
    m.b[s * 2] = calm * (k.stalkYaw * (0.65 * Math.sin(c * 1.3 + ph) + 0.35 * Math.sin(c * 2.9 + 2 * ph)) + 0.5 * k.twitchDip * m.twitch[s] * (s ? 1 : -1));
    m.b[s * 2 + 1] = calm * k.stalkPitch * (0.6 * Math.sin(c * 0.9 + 1.7 * ph) + 0.4 * Math.sin(c * 2.3 + ph)) - k.twitchDip * m.twitch[s] - k.flinchDip * m.retract;
  }
  const ph = TAU * hash01(m.seed, 2), hr = k.headRate;
  const head = k.headSweep * (1 - 0.6 * m.glide) * calm * (0.7 * Math.sin(c * hr + ph) + 0.3 * Math.sin(c * 2.1 * hr));
  const lag = 1 - Math.exp(-dt / k.shellLag);
  m.shellYaw += (-k.shellFollow * head - m.shellYaw) * lag;
  m.shellRoll += (k.shellRock * m.glide * Math.sin(m.wave / 2) - m.shellRoll) * lag;
  m.a[0] = m.wave; m.a[1] = k.rippleSide * m.glide; m.a[2] = k.rippleLift * m.glide; m.a[3] = k.flinchShrink * m.retract;
  m.c[0] = head; m.c[1] = TAU / k.rippleLength;
  return m;
}
