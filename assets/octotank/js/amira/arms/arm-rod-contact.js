/* RodArm's contact, clearance, settle, and floor-grip methods, called with the RodArm as this; len3 is a plain helper. */
import { projectPoint, travelPoint, focusChain, bodyRadius } from './arm-core.js';
import { solidsOf, capLength, sidePush, foldTarget } from './arm-clear-core.js';

const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

/* One round of the rod's own contact, after the arm-on-arm push: each point carried from where it last lay clear to
   where it is now, around whatever it meets, with no length seating or bend limit; the last round lifts the middle of
   a segment cutting a corner by its far end. */
export function contact(world, body, last = false) {
  if (this.intent.valid === false) return;
  focusChain(this, world, this.knobs.focusPad);
  const X = this.X, Q = this.Q, n = this.n, k = this.knobs, first = this._first;
  for (let i = 1; i < n; i++) {
    const o = i * 3, m = len3(X[o] - Q[o], X[o + 1] - Q[o + 1], X[o + 2] - Q[o + 2]);
    // A point the later rounds left where the first one cleared it is still clear.
    if (!first && m < k.stillTol) continue;
    if (!this._fresh && m > this.rad[i] * k.sweepStep) travelPoint(this, i, world, body, Q[o], Q[o + 1], Q[o + 2]);
    else projectPoint(this, i, world, body);
  }
  const S = last && world && this.k.clear ? solidsOf(world) : null;
  if (last) this._late = null;
  if (last && world) {
    const nrm = this._n, nb = this._mb ??= [0, 0, 0], fixes = Math.max(1, Math.round(this.k.cutFixes) || 1);
    for (let i = 1; i < n; i++) {
      const a = (i - 1) * 3, o = i * 3;
      // A segment dragged across a rounded lip can still cut it after one push, its far end stopped on the way out.
      for (let f = 0; f < fixes; f++) {
        const mx = (X[a] + X[o]) / 2, my = (X[a + 1] + X[o + 1]) / 2, mz = (X[a + 2] + X[o + 2]) / 2, mr = (this.rad[i - 1] + this.rad[i]) / 2;
        let pen = world.collide(mx, my, mz, mr, nrm, i), dir = nrm;
        // Her skin too, where a segment spans her curves: its points sit on her, its middle sinks in.
        if (body && this.k.cutSkin) { const pb = body.collide(mx, my, mz, bodyRadius(mr, i - 0.5, k.bodySkip), nb); if (pb > pen) { pen = pb; dir = nb; } }
        if (!(pen > 0)) break;
        // Only the far end moves, twice the depth, carried there around whatever it meets: the near one has already
        // cleared, and a middle's push can point into a thin wall the end lies beyond.
        const fx = X[o], fy = X[o + 1], fz = X[o + 2];
        X[o] += 2 * pen * dir[0]; X[o + 1] += 2 * pen * dir[1]; X[o + 2] += 2 * pen * dir[2];
        if (dir === nrm && world.berthHit === true) { const b = this._berth; b[o] += 2 * pen * dir[0]; b[o + 1] += 2 * pen * dir[1]; b[o + 2] += 2 * pen * dir[2]; }
        travelPoint(this, i, world, body, fx, fy, fz);
        this._touched[i] = 1;
        if (i < this._hit) this._hit = i;
      }
    }
  }
  if (S) this._clear(world, body, S);
  if (last) this._rock = this._onFurniture(world);
  Q.set(X);
  this._fresh = false;
  this._first = false;
}

/* The last round's word on the bounded solids, root to tip: a segment cutting one is pushed off across itself toward where it
   lay last tick, else put back there, else folded in beside its neighbor; then the stretch cap, along a segment now clear. */
export function _clear(world, body, S) {
  this._late = S;
  for (let i = 1; i < this.n; i++) this._clearSeg(i, world, body, S);
}

/* Segment i (nodes i − 1 to i) cleared of the bounded solids S, then capped along its now-clear line. */
export function _clearSeg(i, world, body, S) {
  const X = this.X, P = this.started ? this.P : null, k = this.k, l0 = this.intent.len0, st = this.clearStats;
  const nrm = this._cn ??= [0, 0, 0], tmp = this._ct ??= [0, 0, 0], tgt = this._cg ??= [0, 0, 0];
  const fixes = Math.max(0, Math.round(k.clearFixes) || 0), tol = k.clearTol > 0 ? k.clearTol : 0;
  const a = 3 * (i - 1), o = 3 * i, ra = this.rad[i - 1], rb = this.rad[i];
  const max = k.stretchCap > 0 ? k.stretchCap * l0[i - 1] : Infinity, reach = Number.isFinite(max) ? max : 2 * l0[i - 1];
  let cut = this._cut(S, a, o, ra, rb, nrm);
  if (cut > tol) {
    this._touched[i] = 1;
    if (i < this._hit) this._hit = i;
    for (let f = 0; f < fixes && cut > tol; f++) {
      if (!sidePush(S, X, a, o, ra, rb, P, cut, nrm, k, reach, tmp, tgt)) break;
      this._moveTo(i, world, body, tgt[0], tgt[1], tgt[2]);
      cut = this._cut(S, a, o, ra, rb, nrm);
      st.pushed++;
    }
    if (cut > tol && P) {
      X[o] = P[o]; X[o + 1] = P[o + 1]; X[o + 2] = P[o + 2];
      projectPoint(this, i, world, body);
      cut = this._cut(S, a, o, ra, rb, nrm);
      if (cut > tol) {
        this._moveTo(i, world, body, P[o] + X[a] - P[a], P[o + 1] + X[a + 1] - P[a + 1], P[o + 2] + X[a + 2] - P[a + 2]);
        cut = this._cut(S, a, o, ra, rb, nrm);
      }
      if (!(cut > tol)) st.reverted++;
    }
    // Last, the free ball beside its neighbor: always clear, though a node threaded past a wall comes back through it.
    if (cut > tol) {
      foldTarget(S, X, a, o, Math.max(ra, rb), Math.max(0, k.foldMin) * l0[i - 1], reach, tgt);
      X[o] = tgt[0]; X[o + 1] = tgt[1]; X[o + 2] = tgt[2];
      projectPoint(this, i, world, body);
      st.folded++;
    }
  }
  if (capLength(X, a, o, max)) st.capped++;
}

/* Settle's word after a toy's push moved nodes since the last round: each moved node out of the solids, then every segment
   it touches cleared and capped the same way, the furniture alone, so the push's share into the toy stands. */
export function _clearLate() {
  const X = this.X, Q = this.Q, S = this._late, l0 = this.intent.len0, cap = this.k.stretchCap > 0 ? this.k.stretchCap : Infinity;
  this._late = null;
  if (!S) {
    for (let i = 1; i < this.n; i++) if (capLength(X, 3 * (i - 1), 3 * i, cap * l0[i - 1])) this.clearStats.capped++;
    return;
  }
  // Another arm's contact may have left a focus on the solids; these nodes need all of them.
  let unfocused = false;
  for (let i = 1; i < this.n; i++) {
    const a = 3 * (i - 1), o = 3 * i;
    const movedA = X[a] !== Q[a] || X[a + 1] !== Q[a + 1] || X[a + 2] !== Q[a + 2];
    const movedO = X[o] !== Q[o] || X[o + 1] !== Q[o + 1] || X[o + 2] !== Q[o + 2];
    if (!movedA && !movedO) { if (capLength(X, a, o, cap * l0[i - 1])) this.clearStats.capped++; continue; }
    if (!unfocused) { S.unfocus?.(); unfocused = true; }
    // Only out of a bounded solid it sank in: the floor and the glass are point contact's, and a push off them here buzzed.
    if (movedO && S.gap(X[o], X[o + 1], X[o + 2], this.rad[i]) < this.rad[i] - this.k.clearTol) projectPoint(this, i, S, null);
    this._clearSeg(i, S, null, S);
  }
}

/* How far segment a–o cuts the bounded solids past its own ends. */
export function _cut(S, a, o, ra, rb, out) {
  const X = this.X;
  return S.cut(X[a], X[a + 1], X[a + 2], X[o], X[o + 1], X[o + 2], ra, rb, out, this.k.clearTol);
}

/* Point i carried to (x, y, z) around whatever it meets on the way. */
export function _moveTo(i, world, body, x, y, z) {
  const X = this.X, o = 3 * i, fx = X[o], fy = X[o + 1], fz = X[o + 2];
  X[o] = x; X[o + 1] = y; X[o + 2] = z;
  travelPoint(this, i, world, body, fx, fy, fz);
}

/* After the last round: what contact moved, the rod keeps as velocity (a point pushed out of a rock must not keep
   its inward speed, or it goes back in); then the frames turn onto the corrected segments. her (a joined rod's, from
   Arms): her body, center, velocity and spin, mass, inverse inertia, and the push P and turn L she takes back. */
export function settle(dt, her = null, share = 1) {
  if (this.intent.valid === false) return;
  const rod = this.rod, X = this.X, x = rod.x, n = this.n, h = this._placed ? 0 : dt, joined = this._joined, nb = this._nb ??= [0, 0, 0];
  // A toy's push since the last round can stretch a segment or swing it into a solid; clearance and the cap have the last word.
  if (this.k.clear) this._clearLate();
  for (let i = 1; i < n; i++) {
    const o = i * 3, dx = X[o] - x[o], dy = X[o + 1] - x[o + 1], dz = X[o + 2] - x[o + 2];
    if (dx === 0 && dy === 0 && dz === 0) continue;
    // A node pushed out of her own skin pushes her back, or every arm resting on her would shove her along. Only the push
    // along her skin's normal, as deep as the node sat in her, is hers: the rest is the floor's, a rock's, or a berth's.
    const pen = joined && her ? her.body.collide(x[o], x[o + 1], x[o + 2], bodyRadius(this.rad[i], i, this.knobs.bodySkip), nb) : 0;
    const B = this._berth, s = pen > 0 ? Math.min(pen, dx * nb[0] + dy * nb[1] + dz * nb[2] - Math.max(0, B[o] * nb[0] + B[o + 1] * nb[1] + B[o + 2] * nb[2])) : 0;
    if (s > 0) {
      const c = her.c, rx = x[o] - c[0], ry = x[o + 1] - c[1], rz = x[o + 2] - c[2], w = her.w, v = her.v, nx = nb[0], ny = nb[1], nz = nb[2];
      const cx = ry * nz - rz * ny, cy = rz * nx - rx * nz, cz = rx * ny - ry * nx, I = her.Ii;
      // A rod handing its share of her down meets her at that share, as the shared solve does: the rest of the push goes to her spring.
      const extra = share * (1 / her.M + cx * (I[0] * cx + I[1] * cy + I[2] * cz) + cy * (I[3] * cx + I[4] * cy + I[5] * cz) + cz * (I[6] * cx + I[7] * cy + I[8] * cz));
      const j = share * rod.pushOutOn(i, nx * s, ny * s, nz * s, h, v[0] + w[1] * rz - w[2] * ry, v[1] + w[2] * rx - w[0] * rz, v[2] + w[0] * ry - w[1] * rx, extra);
      if (j > 0) {
        her.P[0] -= nx * j; her.P[1] -= ny * j; her.P[2] -= nz * j; her.L[0] -= cx * j; her.L[1] -= cy * j; her.L[2] -= cz * j;
        // The next contact, on any rod, meets her as this one left her: against a frozen her, many at once over-push.
        const iM = j / her.M;
        v[0] -= nx * iM; v[1] -= ny * iM; v[2] -= nz * iM;
        w[0] -= (I[0] * cx + I[1] * cy + I[2] * cz) * j; w[1] -= (I[3] * cx + I[4] * cy + I[5] * cz) * j; w[2] -= (I[6] * cx + I[7] * cy + I[8] * cz) * j;
      }
      const qx = dx - nx * s, qy = dy - ny * s, qz = dz - nz * s;
      if (qx * qx + qy * qy + qz * qz > 1e-12) rod.pushOut(i, qx, qy, qz, h);
    }
    // Coupled, the push-out only stops the node's closing speed, along the push through its own inverse mass: any more,
    // or any sideways, would reach her through the solve as a fling or a drift.
    else if (joined) rod.pushOut(i, dx, dy, dz, h);
    else rod.displace(i, dx, dy, dz, h);
  }
  rod.alignFrames();
  X.set(x);
  this.Q.set(X);
  this._radii();
  this._frames();
}

export function _floorJoints(dt) {
  const rod = this.rod, k = this.k, G = this._gs ??= new Float64Array(rod.n).fill(1), f = dt > 0 ? 1 - Math.exp(-dt / Math.max(1e-3, k.gripSoftTau)) : 0;
  if (!this.started) { G.fill(1); return; }
  for (let j = 1; j < rod.n; j++) {
    G[j] += ((rod.gripRate[j] > 0 ? k.gripSoft : 1) - G[j]) * f;
    rod.bendScale[j] *= G[j];
  }
}

/* After settle: which nodes lie on the floor for the next tick's solve; sdf is the furniture alone, so a toy or another arm never grips. */
export function floorGrip(sdf, on = true) {
  const k = this.k, rod = this.rod, X = this.X, g = on && k.grip > 0 ? k.grip : 0, nrm = this._n, gap = k.gripGap;
  let live = false;
  if (g > 0) for (let i = 1; i < this.n; i++) {
    const o = i * 3, lies = sdf.collide(X[o], X[o + 1], X[o + 2], this.rad[i] + gap, nrm) > 0 && nrm[1] >= k.gripCos;
    rod.gripRate[i] = lies ? g : 0;
    if (!lies) continue;
    live = true;
    rod.gripMax[i] = k.gripMax; rod.gripN[o] = nrm[0]; rod.gripN[o + 1] = nrm[1]; rod.gripN[o + 2] = nrm[2];
  }
  else rod.gripRate.fill(0);
  rod._gLive = live;
}

export { len3 };
