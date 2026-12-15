import { splitPush, spreadLoad, rootWrench } from './arm-rod.js';

/* Methods bound to Arms via forwarders in arms.js. */

export function _recordPush(t, pen, n, x, y, z, r) {
  const k = this._rec * this.loose.length + t;
  if (pen <= this.pushPen[k]) return;
  this.pushPen[k] = pen;
  const o = k * 6, d = r - pen;
  this.pushNP[o] = n[0]; this.pushNP[o + 1] = n[1]; this.pushNP[o + 2] = n[2];
  this.pushNP[o + 3] = x - n[0] * d; this.pushNP[o + 4] = y - n[1] * d; this.pushNP[o + 5] = z - n[2] * d;
}

export function _pushToys(dt) {
  const nL = this.loose.length, P = this.pushPen, NP = this.pushNP, v = this._v3, cap = this.knobs.pushN * dt, c = this.counts, TI = this.toyImpulse;
  const byRod = this.rodKnobs.toyPush === 'rod' && !this.shadow;
  for (let a = 0; a < this.arms.length; a++) {
    if (byRod && this.rods[a]) continue;
    const ep = this.episodes[a];
    for (let t = 0; t < nL; t++) {
      const k = a * nL + t, pen = P[k];
      if (!(pen > 0)) continue;
      const toy = this.loose[t];
      // Skip held or reach-tracked toys; incidental touches push.
      if ((ep?.h && ep.toy === toy) || this.track[a] === toy) continue;
      const inv = this.phys.inverseMass(toy);
      if (!(inv > 0)) continue;
      const o = k * 6, nx = NP[o], ny = NP[o + 1], nz = NP[o + 2], px = NP[o + 3], py = NP[o + 4], pz = NP[o + 5];
      this.phys.pointVelocity(toy, px, py, pz, v);
      const want = pen / dt + (v[0] * nx + v[1] * ny + v[2] * nz);
      if (!(want > 0)) continue;
      const J = Math.min(want / inv, cap);
      this.phys.impulseAt(toy, -nx * J, -ny * J, -nz * J, px, py, pz);
      TI[k * 3] -= nx * J; TI[k * 3 + 1] -= ny * J; TI[k * 3 + 2] -= nz * J;
      c.pushes++;
      if (J / dt > c.pushMaxN) c.pushMaxN = J / dt;
    }
  }
}

/* Applies smoothed grip loads to rod.ext (zeroed here each tick, owned by Arms). */
export function _gripLoads(dt) {
  const k = this.knobs, rk = this.rodKnobs, R = this.reaction, f = dt > 0 ? 1 - Math.exp(-dt / Math.max(1e-3, rk.gripLoadTau)) : 0;
  for (let a = 0; a < this.arms.length; a++) {
    const body = this.rods[a];
    if (!body?.rod || this.shadow) continue;
    body.rod.ext.fill(0); body.rod.clearMass();
    const ep = this.episodes[a];
    if (!rk.gripLoad || !ep?.h || ep.frozen) continue;
    const L = ep.load, inv = rk.gripMass ? this.phys.inverseMass(ep.toy) : 0, kg = inv > 0 ? 1 / inv : 0, t = this._v3;
    t[0] = R[a * 3]; t[1] = R[a * 3 + 1]; t[2] = R[a * 3 + 2];
    // Subtract m·a because toy mass rides on grip nodes, avoiding double-counting inertia.
    if (kg > 0 && dt > 0) {
      const v = ep.toy.body.GetLinearVelocity(), vx = v.GetX(), vy = v.GetY(), vz = v.GetZ(), V = ep.vel ??= [vx, vy, vz];
      t[0] += kg * (vx - V[0]) / dt; t[1] += kg * (vy - V[1]) / dt; t[2] += kg * (vz - V[2]) / dt;
      V[0] = vx; V[1] = vy; V[2] = vz;
    }
    for (let c = 0; c < 3; c++) L[c] += (t[c] - L[c]) * f;
    const m = Math.hypot(L[0], L[1], L[2]), cap = Math.max(k.minGrip, ep.capEma * k.breakMargin), s = m > cap ? cap / m : 1;
    if (!Number.isFinite(m)) { L.fill(0); continue; }
    const j = this._segAt(body, ep.arc), v = this._p3, fr = Math.max(0, Math.min(1, (ep.arc - body.arc0[j]) / body.len0[j]));
    v[0] = L[0] * s; v[1] = L[1] * s; v[2] = L[2] * s;
    spreadLoad(body.rod.ext, j, fr, v);
    if (kg > 0) { body.rod.addMass(j, (1 - fr) * kg); body.rod.addMass(j + 1, fr * kg); }
  }
  this._loadLive = rk.gripLoad;
}

/* Splits rod–toy contact impulses before settle() converts displacements to velocity. */
export function _rodPush(a, dt) {
  const body = this.rods[a], rod = body.rod, X = body.X, x = rod.x, n = body.n, T = this.rodToy[a], TN = this.rodToyN[a], M = rod.Mp;
  const nL = this.loose.length, ep = this.episodes[a], TI = this.toyImpulse, O = this.rodOther, c = this.counts, s = this._v3;
  const on = this.rodKnobs.toyPush === 'rod', placed = body._placed;
  const cnt = this._toyCnt ??= new Uint16Array(nL);
  cnt.fill(0);
  if (on && !placed) for (let i = 1; i < n; i++) if (T[i]) cnt[T[i] - 1]++;
  for (let i = 1; i < n; i++) {
    const o = 3 * i, t = T[i] - 1;
    let ox = X[o] - x[o], oy = X[o + 1] - x[o + 1], oz = X[o + 2] - x[o + 2];
    if (placed) continue;
    if (on && t >= 0 && !(ep?.h && ep.toy === this.loose[t])) {
      const toy = this.loose[t], inv = this.phys.inverseMass(toy), nx = TN[o], ny = TN[o + 1], nz = TN[o + 2], d = ox * nx + oy * ny + oz * nz;
      const r = body.rad[i], cx = X[o] - nx * r, cy = X[o + 1] - ny * r, cz = X[o + 2] - nz * r, v = this.phys.pointVelocity(toy, cx, cy, cz, this._p3);
      // Each touching node gets a share of toy mass and only pushes against penetration the toy’s separating speed leaves behind.
      const close = d + Math.min(0, v[0] * nx + v[1] * ny + v[2] * nz) * dt;
      const j = inv > 0 && d > 0 ? splitPush(rod.Wp, i, nx, ny, nz, close, dt, inv * cnt[t], s) : 0;
      if (d > 0 && inv > 0) { X[o] -= d * nx; X[o + 1] -= d * ny; X[o + 2] -= d * nz; ox -= d * nx; oy -= d * ny; oz -= d * nz; }
      if (j > 0) {
        this.phys.impulseAt(toy, -nx * j, -ny * j, -nz * j, cx, cy, cz);
        const q = (a * nL + t) * 3;
        TI[q] -= nx * j; TI[q + 1] -= ny * j; TI[q + 2] -= nz * j;
        // Advance x and v alongside X so settle() does not arrest the mass-split push.
        if (body._joined) for (let u = 0; u < 3; u++) { x[o + u] += s[u]; rod.v[o + u] += s[u] / dt; }
        X[o] += s[0]; X[o + 1] += s[1]; X[o + 2] += s[2];
        c.pushes++;
        if (j / dt > c.pushMaxN) c.pushMaxN = j / dt;
      }
    }
    const w = 9 * i;
    O[a * 3] += (M[w] * ox + M[w + 1] * oy + M[w + 2] * oz) / dt;
    O[a * 3 + 1] += (M[w + 3] * ox + M[w + 4] * oy + M[w + 5] * oz) / dt;
    O[a * 3 + 2] += (M[w + 6] * ox + M[w + 7] * oy + M[w + 8] * oz) / dt;
  }
}

/* The mantle takes the wrench next tick, minus any plant hold its spring bears, including a seal released this tick that held through the solve. */
export function _rootWrench(a) {
  const body = this.rods[a], m = this.mantle, L = this.rootLoad, F = this._wF ??= [0, 0, 0], T = this._wT ??= [0, 0, 0];
  if (body._placed || body.intent.valid === false || typeof m.addWrench !== 'function') return false;
  const hold = m.armMode?.[a] === 1 || this.seals[a]?.plantSeg >= 0;
  if (!rootWrench(body.rod, hold, F, T) || !m.addWrench(a, F, T, this.rodKnobs.wrenchSpread === 'body')) return false;
  for (let c = 0; c < 3; c++) { L[a * 6 + c] = F[c]; L[a * 6 + 3 + c] = T[c]; }
  return true;
}
