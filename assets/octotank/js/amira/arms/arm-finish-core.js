import { coneClamp, len3, normalize3 } from './arm-chain-core.js';
import { slerp3 } from './arm-reach-core.js';

/* The exported functions run with the Arm as `this`; arm-core.js forwards its methods here. */

/* Turn segment i - 1 about its solved start from where point i is now toward (tx, ty, tz), in steps of sweepStep of
   its radius: each step that meets a surface is pushed out and put back at length, so a segment driven into a
   surface folds along it, keeping its length and its side. Returns 0 if it met nothing, 1 if it ended clear, 2 if not. */
export function _swing(i, world, body, tx, ty, tz) {
  const k = this.knobs, X = this.X, o = i * 3, n = this._n, L = this.len[i - 1], c = this._f.d, g = this._f.u;
  const px = X[o - 3], py = X[o - 2], pz = X[o - 1];
  c[0] = X[o] - px; c[1] = X[o + 1] - py; c[2] = X[o + 2] - pz;
  g[0] = tx - px; g[1] = ty - py; g[2] = tz - pz;
  normalize3(g, 0, 1, 0);
  normalize3(c, g[0], g[1], g[2]);
  let total = Math.acos(Math.max(-1, Math.min(1, c[0] * g[0] + c[1] * g[1] + c[2] * g[2])));
  const dth = Math.max(1e-3, this.rad[i] * k.sweepStep / L);
  let cnt = Math.max(1, Math.ceil(total / dth));
  // A turn longer than sweepMax checks goes only as far as it was checked; the rest is next tick's.
  if (cnt > k.sweepMax) { slerp3(c, g, k.sweepMax * dth / total, g); total = k.sweepMax * dth; cnt = k.sweepMax; }
  let hit = false, inside = false;
  for (let s = 1; s <= cnt; s++) {
    if (cnt === 1) { c[0] = g[0]; c[1] = g[1]; c[2] = g[2]; } else {
      const left = Math.acos(Math.max(-1, Math.min(1, c[0] * g[0] + c[1] * g[1] + c[2] * g[2])));
      if (left > 1e-9) slerp3(c, g, Math.min(1, total / cnt / left), c);
    }
    let x = px + c[0] * L, y = py + c[1] * L, z = pz + c[2] * L;
    inside = true;
    for (let it = 0; it < 2; it++) {
      const pen = this._pen(i, x, y, z, world, body, n);
      if (!(pen > 0)) { inside = false; break; }
      hit = true;
      // Met head-on, the push runs back along the segment and gives no way around: it tips over a step toward its
      // posed suckers, as a tip curls onto what it meets (the solved side turns with the fold and would chase itself).
      const cn = c[0] * n[0] + c[1] * n[1] + c[2] * n[2];
      if (cn < -k.headOn) {
        const sk = this.SKp, j = i - 1;
        let ux = sk[j * 3], uy = sk[j * 3 + 1], uz = sk[j * 3 + 2];
        const un = ux * n[0] + uy * n[1] + uz * n[2];
        ux -= un * n[0]; uy -= un * n[1]; uz -= un * n[2];
        const ul = len3(ux, uy, uz);
        if (ul > 1e-6) { x += ux / ul * dth * L; y += uy / ul * dth * L; z += uz / ul * dth * L; }
      }
      x += n[0] * pen; y += n[1] * pen; z += n[2] * pen;
      c[0] = x - px; c[1] = y - py; c[2] = z - pz;
      normalize3(c, g[0], g[1], g[2]);
      x = px + c[0] * L; y = py + c[1] * L; z = pz + c[2] * L;
    }
  }
  X[o] = px + c[0] * L; X[o + 1] = py + c[1] * L; X[o + 2] = pz + c[2] * L;
  if (hit) { if (i < this._hit) this._hit = i; if (this._touched) this._touched[i] = 1; }
  return hit ? (inside ? 2 : 1) : 0;
}

/* Re-seat point i at its segment length from i - 1, along dir (x, y, z), inside the bend cone. */
export function _seat(i, x, y, z, widen) {
  const X = this.X, a = (i - 1) * 3, F = this.frame;
  let rx, ry, rz;
  if (i === 1) { rx = F.d[0]; ry = F.d[1]; rz = F.d[2]; }
  else {
    rx = X[a] - X[a - 3]; ry = X[a + 1] - X[a - 2]; rz = X[a + 2] - X[a - 1];
    const l = len3(rx, ry, rz);
    if (l < 1e-12) { rx = F.d[0]; ry = F.d[1]; rz = F.d[2]; } else { rx /= l; ry /= l; rz /= l; }
  }
  const t = this._t;
  t[0] = x; t[1] = y; t[2] = z;
  normalize3(t, rx, ry, rz);
  const lim = Math.min(Math.PI, this.lim[i - 1] * widen);
  coneClamp(t, 0, rx, ry, rz, Math.cos(lim), Math.sin(lim));
  const L = this.len[i - 1];
  X[i * 3] = X[a] + t[0] * L; X[i * 3 + 1] = X[a + 1] + t[1] * L; X[i * 3 + 2] = X[a + 2] + t[2] * L;
}

/* Root to tip. Each segment turns from where it pointed last tick toward where the pose aims it, by as much as the
   pose itself turned it plus a slow catch-up, and its end point slides there around whatever it meets: it stays on
   the side of a solid it came from, and a part contact held back never snaps the rest of the way at once. A trailing
   segment leans toward where it pointed last tick, so the part past a reach's bend is dragged along. */
export function _sweep(world, body) {
  const k = this.knobs, X = this.X, D = this.D, F = this.frame, P = this.P, dr = this.drag;
  const lag = this.started ? Math.exp(-this._dt / Math.max(1e-3, k.dragTau)) : 0, dir = this._c;
  const swept = this.started && !this._jumped && k.sweepStep > 0 && Number.isFinite(P[this.n * 3 - 1]);
  X[0] = F.p[0]; X[1] = F.p[1]; X[2] = F.p[2];
  for (let i = 1; i < this.n; i++) {
    const j = i - 1, gd = dr[j] * lag;
    dir[0] = D[j * 3]; dir[1] = D[j * 3 + 1]; dir[2] = D[j * 3 + 2];
    if (gd > 1e-4) {
      const px = P[i * 3] - P[j * 3], py = P[i * 3 + 1] - P[j * 3 + 1], pz = P[i * 3 + 2] - P[j * 3 + 2], pl = len3(px, py, pz);
      if (pl > 1e-9) { dir[0] += (px / pl - dir[0]) * gd; dir[1] += (py / pl - dir[1]) * gd; dir[2] += (pz / pl - dir[2]) * gd; }
    }
    if (!swept) {
      this._seat(i, dir[0], dir[1], dir[2]);
      for (let it = 0; it < k.collideIters; it++) {
        this._project(i, world, body);
        const a = (i - 1) * 3;
        this._seat(i, X[i * 3] - X[a], X[i * 3 + 1] - X[a + 1], X[i * 3 + 2] - X[a + 2]);
      }
      this._project(i, world, body);
      this._unfold(i, world, body);
      continue;
    }
    // A dragged segment's lag is its program's, already smooth; every other gap closes no faster than catchUp.
    this._held = gd < k.dragFree;
    // Two legs, as the arm moves: carried along with the point before, then turned about it.
    const o = i * 3, sd = this._turn(i, dir, world, body), L = this.len[j], tx = X[o], ty = X[o + 1], tz = X[o + 2];
    X[o] = X[o - 3] + sd[0] * L; X[o + 1] = X[o - 2] + sd[1] * L; X[o + 2] = X[o - 1] + sd[2] * L;
    // A carry shorter than the point's radius can't cross anything (her breathing moves every point a little each
    // tick); the swing's first check meets whatever it ends in.
    this._short = false;
    if (len3(X[o] - P[o], X[o + 1] - P[o + 1], X[o + 2] - P[o + 2]) > this.rad[i]) this._travel(i, world, body, P[o], P[o + 1], P[o + 2]);
    // A carry cut short leaves the point behind its segment's start; turning it from there would re-seat it unchecked.
    if (this._short) continue;
    const met = this._swing(i, world, body, tx, ty, tz);
    if (met < 2) continue;
    // Back to length from the solved point before; what that leaves inside a surface is a sliver, so it leaves as it came.
    for (let it = 0; it < k.collideIters; it++) {
      const a = (i - 1) * 3;
      this._seat(i, X[i * 3] - X[a], X[i * 3 + 1] - X[a + 1], X[i * 3 + 2] - X[a + 2], Infinity);
      if (!this._project(i, world, body)) break;
    }
    // Wedged where no direction at full length is clear and squeezed well short, it folds the way the cone and the
    // surfaces allow; a sliver short is left alone, since the fold jumps.
    const a = j * 3;
    if (len3(X[o] - X[a], X[o + 1] - X[a + 1], X[o + 2] - X[a + 2]) < this.len[j] * k.sweepUnfold) this._unfold(i, world, body);
  }
}

/* Point i's new place for the swept solve: segment i - 1 turns from last tick's solved direction toward dir (clamped
   into the bend cone off the solved segment before), by the pose's own turn of it this tick plus catchUp. Returns
   last tick's direction. */
export function _turn(i, dir, world, body) {
  const k = this.knobs, X = this.X, P = this.P, D = this.D, Dp = this.Dp, F = this.frame, j = i - 1, o = i * 3, L = this.len[j];
  normalize3(dir, D[j * 3], D[j * 3 + 1], D[j * 3 + 2]);
  let rx, ry, rz;
  if (i === 1) { rx = F.d[0]; ry = F.d[1]; rz = F.d[2]; }
  else {
    rx = X[o - 3] - X[o - 6]; ry = X[o - 2] - X[o - 5]; rz = X[o - 1] - X[o - 4];
    const l = len3(rx, ry, rz);
    if (l < 1e-12) { rx = F.d[0]; ry = F.d[1]; rz = F.d[2]; } else { rx /= l; ry /= l; rz /= l; }
  }
  // Only a pose driving the segment into something may fold it past the joint's limit: contact then stops it there.
  const inCone = dir[0] * rx + dir[1] * ry + dir[2] * rz >= this.limCos[j];
  const pressed = !inCone && this._pen(i, X[o - 3] + dir[0] * L, X[o - 2] + dir[1] * L, X[o - 1] + dir[2] * L, world, body, this._n) > 0;
  if (!pressed) coneClamp(dir, 0, rx, ry, rz, this.limCos[j], this.limSin[j]);
  const s = this._a;
  s[0] = P[o] - P[o - 3]; s[1] = P[o + 1] - P[o - 2]; s[2] = P[o + 2] - P[o - 1];
  normalize3(s, dir[0], dir[1], dir[2]);
  // How far the joint was bent last tick, and whether contact put it past its limit: such a fold is kept, unfolding at
  // unfoldRate, until it is back within the limit. Compared as cosines; the angles are only taken when needed.
  let qx = F.d[0], qy = F.d[1], qz = F.d[2];
  if (i > 1) { qx = P[o - 3] - P[o - 6]; qy = P[o - 2] - P[o - 5]; qz = P[o - 1] - P[o - 4]; const ql = len3(qx, qy, qz) || 1; qx /= ql; qy /= ql; qz /= ql; }
  const foldCos = s[0] * qx + s[1] * qy + s[2] * qz, W = this._was, Fd = this._folded;
  if (foldCos >= this.limCos[j]) Fd[i] = 0; else if (W[i] || W[j]) Fd[i] = 1;
  const gapCos = Math.max(-1, Math.min(1, s[0] * dir[0] + s[1] * dir[1] + s[2] * dir[2]));
  let allow = Infinity;
  if (this._held) {
    const posedCos = D[j * 3] * Dp[j * 3] + D[j * 3 + 1] * Dp[j * 3 + 1] + D[j * 3 + 2] * Dp[j * 3 + 2];
    allow = (posedCos > 1 - 1e-12 ? 0 : Math.acos(Math.max(-1, posedCos))) + k.catchUp * this._dt;
  }
  const gap = allow < Math.PI && gapCos < Math.cos(allow) ? Math.acos(gapCos) : 0;
  if (gap > allow) {
    const fold = Math.acos(Math.max(-1, Math.min(1, foldCos)));
    slerp3(s, dir, allow / gap, dir);
    // A held-back segment bends no farther than its joint allows off the one before, or than contact already folded it:
    // a fold unfolds at the turn's pace, never at once.
    const keep = Fd[i] ? Math.min(Math.PI, fold - k.unfoldRate * this._dt) : 0;
    if (pressed) { /* contact, not the cone, stops it */ }
    else if (keep > this.lim[j]) coneClamp(dir, 0, rx, ry, rz, Math.cos(keep), Math.sin(keep));
    else coneClamp(dir, 0, rx, ry, rz, this.limCos[j], this.limSin[j]);
  }
  X[o] = X[o - 3] + dir[0] * L; X[o + 1] = X[o - 2] + dir[1] * L; X[o + 2] = X[o - 1] + dir[2] * L;
  return s;
}

/* Met head-on, the cone and the contact disagree and the segment collapses; a wider cone folds it instead. Driven
   into a corner, every widening still aims into it, so the last try folds the way the surfaces push. */
export function _unfold(i, world, body) {
  const X = this.X, a = (i - 1) * 3, L = this.len[i - 1] * (1 - this.knobs.foldSlack), push = this._push3;
  for (let widen = 1.5; widen <= 3.76; widen += 0.75) {
    let dx = X[i * 3] - X[a], dy = X[i * 3 + 1] - X[a + 1], dz = X[i * 3 + 2] - X[a + 2];
    if (len3(dx, dy, dz) > L) return;
    if (widen > 3.01) {
      // Only a real jam folds along the push: taken on a hair's margin it flips tick to tick and throws the arm.
      if (len3(dx, dy, dz) > this.len[i - 1] * this.knobs.foldJam) return;
      if (!push || !(len3(push[0], push[1], push[2]) > 1e-6)) return;
      dx = push[0]; dy = push[1]; dz = push[2];
    }
    this._seat(i, dx, dy, dz, widen);
    this._project(i, world, body);
  }
}

/* One round after the arm-on-arm push: bend limits as minimum spans across each triple, so a kink pressed into a
   surface rounds off by lifting the points before it; then lengths from the root, then contact has the last word.
   `feed` off leaves the contact hold to whoever calls _feedback with another chain's contact (a rod arm's body). */
export function finishPass(world, body, last, feed) {
  if (this.valid === false) return;
  this._focus(world, this.knobs.focusPad);
  const X = this.X, n = this.n, F = this.frame, len = this.len, lim = this.limCos;
  const Q = this.started && !this._jumped && this.knobs.sweepStep > 0 ? this.Q : null;
  X[0] = F.p[0]; X[1] = F.p[1]; X[2] = F.p[2];
  const Tc = Q ? this._touched : null, Fd = this._folded;
  for (let j = 0; j < n - 1; j++) {
    // Where contact holds the arm, or folded a joint that is still unfolding, it may bend past the limit: lifted back
    // here, it would be pushed in again next tick, and a touch flickering on and off would make them take turns.
    if (Tc && (Tc[j + 1] || Tc[j] || (j > 0 && Tc[j - 1]) || Fd[j + 1])) continue;
    // Joint 0 bends against a pinned virtual point one segment back along the root's outward direction.
    let ax, ay, az, la;
    if (j === 0) { la = len[0]; ax = F.p[0] - F.d[0] * la; ay = F.p[1] - F.d[1] * la; az = F.p[2] - F.d[2] * la; }
    else { la = len[j - 1]; ax = X[j * 3 - 3]; ay = X[j * 3 - 2]; az = X[j * 3 - 1]; }
    const span = Math.sqrt(la * la + len[j] * len[j] + 2 * la * len[j] * lim[j]);
    const c = (j + 1) * 3;
    let ux = X[c] - ax, uy = X[c + 1] - ay, uz = X[c + 2] - az;
    const d = len3(ux, uy, uz);
    if (d >= span || d < 1e-9) continue;
    ux /= d; uy /= d; uz /= d;
    const wa = j <= 1 ? 0 : 1, corr = (span - d) / (wa + 1);
    X[c] += ux * corr; X[c + 1] += uy * corr; X[c + 2] += uz * corr;
    if (wa) { X[j * 3 - 3] -= ux * corr; X[j * 3 - 2] -= uy * corr; X[j * 3 - 1] -= uz * corr; }
  }
  for (let i = 1; i < n; i++) {
    const a = (i - 1) * 3;
    let dx = X[i * 3] - X[a], dy = X[i * 3 + 1] - X[a + 1], dz = X[i * 3 + 2] - X[a + 2];
    const l = len3(dx, dy, dz);
    if (l < 1e-12) { dx = F.d[0]; dy = F.d[1]; dz = F.d[2]; } else { dx /= l; dy /= l; dz /= l; }
    X[i * 3] = X[a] + dx * len[i - 1]; X[i * 3 + 1] = X[a + 1] + dy * len[i - 1]; X[i * 3 + 2] = X[a + 2] + dz * len[i - 1];
    // Re-seated off a point the passes before moved, it slides there from where it last lay clear, keeping its side; a
    // move shorter than one check can't cross anything, so a plain push-out does.
    const m = Q ? len3(X[i * 3] - Q[i * 3], X[i * 3 + 1] - Q[i * 3 + 1], X[i * 3 + 2] - Q[i * 3 + 2]) : Infinity;
    // Not moved since it last lay clear, it is still clear (by a hair: stillTol) and needs no check, unless the last round
    // finds it touching; the last round still checks its segment's middle.
    const still = m < this.knobs.stillTol && !(last && this._touched[i]);
    if (still && !last) continue;
    let moved = still ? false : Q && m > this.rad[i] * this.knobs.sweepStep ? this._travel(i, world, body, Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2]) : this._project(i, world, body);
    if (!last) continue;
    // A long segment can cut the corner of a lip or a small toy between its two points: swing its end to lift its middle.
    if (world) {
      const nrm = this._n, pen = world.collide((X[a] + X[i * 3]) / 2, (X[a + 1] + X[i * 3 + 1]) / 2, (X[a + 2] + X[i * 3 + 2]) / 2, (this.rad[i - 1] + this.rad[i]) / 2, nrm, i);
      if (pen > 0) {
        const fx = X[i * 3], fy = X[i * 3 + 1], fz = X[i * 3 + 2];
        X[i * 3] += 2 * pen * nrm[0]; X[i * 3 + 1] += 2 * pen * nrm[1]; X[i * 3 + 2] += 2 * pen * nrm[2];
        if (Q) { this._seat(i, X[i * 3] - X[a], X[i * 3 + 1] - X[a + 1], X[i * 3 + 2] - X[a + 2], Infinity); this._travel(i, world, body, fx, fy, fz); continue; }
        moved = true;
      }
    }
    if (!moved || Q) continue;
    for (let c = 0; c < this.knobs.collideIters; c++) {
      this._seat(i, X[i * 3] - X[a], X[i * 3 + 1] - X[a + 1], X[i * 3 + 2] - X[a + 2], 3);
      if (!this._project(i, world, body)) break;
    }
  }
  if (Q) Q.set(X);
  this._solveSK();
  if (last && feed) this._feedback();
}

/* The pose ignores contact and would drive on through what the arm lies on. Where contact holds the arm, the springs'
   targets take the shape it left, touched segments as solved and free ones keeping their posed world direction, so
   the bends follow through the springs (nothing in the pose jumps) and come to rest against it; then it relaxes.
   The contact is this chain's own unless src ({ X, touched, hit }) brings another's. */
export function _feedback(src) {
  // A held pose bakes nothing in: its contact offsets are frozen with it. A recoil holds its flinch the same way, or
  // contact would press it back onto the thing it flinched from.
  if (this.goal?.kind === 'still' || this.goal?.kind === 'recoil') return;
  if (this.goal?.kind === 'wrap' && !this.knobs.wrapFeedback) return;
  // A resting curl keeps pressing into what it wraps, so feedback fades out with rest.
  const k = this.knobs, w = k.contactFeedback * (1 - this.restW * k.feedbackRest), S = this.n - 1;
  const X = src ? src.X : this.X, h = src ? src.hit : this._hit, Tc = src ? src.touched : this._touched;
  if (!(w > 0) || !this.started || h >= this.n || !Number.isFinite(X[this.n * 3 - 1])) return;
  const D = this.D, H = this._fh ??= new Float64Array(this.n * 3), Fb = this._fb ??= new Float64Array(S * 2), d = this._t;
  H[0] = X[0]; H[1] = X[1]; H[2] = X[2];
  for (let s = 0; s < S; s++) {
    d[0] = D[s * 3]; d[1] = D[s * 3 + 1]; d[2] = D[s * 3 + 2];
    if (s + 1 >= h && Tc[s + 1]) { d[0] = X[s * 3 + 3] - X[s * 3]; d[1] = X[s * 3 + 4] - X[s * 3 + 1]; d[2] = X[s * 3 + 5] - X[s * 3 + 2]; normalize3(d, D[s * 3], D[s * 3 + 1], D[s * 3 + 2]); }
    H[s * 3 + 3] = H[s * 3] + d[0]; H[s * 3 + 4] = H[s * 3 + 1] + d[1]; H[s * 3 + 5] = H[s * 3 + 2] + d[2];
  }
  this.bendsFromPoints(H, Fb);
  // A shape the joints can't hold is never asked for, or the offset would grow by the unreachable part every tick.
  this._clampBends(Fb, null);
  const V = this.vel, T = this.tgt, Rb = this.rest;
  for (let j = Math.max(0, h - 1); j < S; j++) {
    // Only joints contact bent, and the one after each such run that keeps the free part's direction: elsewhere the pose
    // is the program's own (a grip, a spring still on its way), not contact's to bake in.
    if (!Tc[j + 1] && !Tc[j]) continue;
    const du = (Fb[j * 2] - T[j * 2]) * w, dv = (Fb[j * 2 + 1] - T[j * 2 + 1]) * w;
    if (!Number.isFinite(du + dv)) continue;
    Rb[j * 2] += du; Rb[j * 2 + 1] += dv;
    if (!Tc[j + 1]) continue;
    // Speed that drove the bend into the contact is spent there, never returned as a bounce.
    const c = V[j * 2] * du + V[j * 2 + 1] * dv;
    if (c < 0) { const l2 = du * du + dv * dv; V[j * 2] -= c / l2 * du; V[j * 2 + 1] -= c / l2 * dv; }
  }
}
