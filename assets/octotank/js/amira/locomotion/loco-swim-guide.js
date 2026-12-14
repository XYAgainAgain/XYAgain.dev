import { LB_STEP, levelPose, nextWaypoint, pursuit, pathLeft, perchAim, segmentClearance } from './swim-route-core.js';
import { landAim } from './loco-para-core.js';
import { clamp } from './loco-travel-core.js';

const FACE_COS = 0.7, UP = [0, 1, 0];

export function _course(c, out) {
  const T = this.trip;
  if (!T) return NaN;
  if (T.hold) {
    // On the spot the last course stands: a squeeze never pushes along a vanishing line.
    const H = T.hold, dx = H.p[0] - c[0], dy = H.p[1] - c[1], dz = H.p[2] - c[2], l = Math.hypot(dx, dy, dz);
    if (l > 1e-3) { T.dir[0] = dx / l; T.dir[1] = dy / l; T.dir[2] = dz / l; }
    T.off[0] = 0; T.off[1] = 0; T.off[2] = 0;
    out[0] = T.dir[0]; out[1] = T.dir[1]; out[2] = T.dir[2];
    return l;
  }
  T.idx = nextWaypoint(T.points, T.idx, c, this.knobs.wpR);
  const w = pursuit(T.points, T.idx, c, this.knobs.look, this._w ??= [0, 0, 0], T.off), dx = w[0] - c[0], dy = w[1] - c[1], dz = w[2] - c[2], l = Math.hypot(dx, dy, dz);
  if (l > 1e-6) { T.dir[0] = dx / l; T.dir[1] = dy / l; T.dir[2] = dz / l; }
  out[0] = T.dir[0]; out[1] = T.dir[1]; out[2] = T.dir[2];
  return pathLeft(T.points, T.idx, c);
}

/* Why thrust ends: she will coast onto the approach, her trip was dropped, or the way is blocked past replanning. */
export function _cut(c, v) {
  const T = this.trip, k = this.knobs;
  if (!T) return 'no trip';
  if (T.d && this.loco.desire !== T.d) return 'dropped';
  if (T.hold) return this._holdTick(T);
  if (T.station?.end) return 'let go';
  // Every sixth tick her line to the next waypoint, the approach included, keeps blockR off the rock (or her clearance
  // if less), and again on the tick she commits to the coast, so a knock off the last leg can't coast her into a ledge.
  const checked = T.ticks++ % 6 === 0;
  if (checked) { const why = this._recheck(c); if (why) return why; }
  const P = T.points, last = P.length - 1;
  if (T.idx === last) {
    const w = P[last], left = Math.hypot(w[0] - c[0], w[1] - c[1], w[2] - c[2]);
    if (T.station) { if (left <= k.holdSlow) this._hold(T.target.p, { look: T.station.look, why: T.station.why }); return null; }
    const along = left > 1e-6 ? (v[0] * (w[0] - c[0]) + v[1] * (w[1] - c[1]) + v[2] * (w[2] - c[2])) / left : 0, E = this.jet.engine;
    // A lifting swim's squeeze finishes its travel into the glide, so she coasts that much farther.
    const ahead = E.lift ? Math.max(0, along) + E.travelLeft() : Math.max(0, along);
    if (left - k.cutSlack <= ahead / Math.max(1e-3, this.loco.mantle.knobs.damping)) {
      if (checked) return 'coast';
      const P0 = T.points, why = this._recheck(c);
      return why ?? (T.points === P0 ? 'coast' : null);
    }
  }
  return null;
}

/* 'blocked' when her line to the next waypoint has lost its clearance past replanning; a replan swaps the route in. */
export function _recheck(c) {
  const T = this.trip, k = this.knobs, need = Math.min(k.blockR, this.space(c[0], c[1], c[2]) - k.legTol);
  if (!(segmentClearance(this.space, c, T.points[T.idx], need) < need)) return null;
  const r = T.replans < k.replans ? this.route(c, T.target.a, null, true) : null;
  if (!r) return 'blocked';
  T.points = r.points; T.idx = 1; T.replans++;
  if (this.last) this.last.replans = T.replans;
  // As a redirect does: a live push ends and this tick's thrust takes the new course (?pushoff=0 leaves it to the next tick).
  this.loco.reachMode?.rerouted();
  const P = this.loco.pushMode;
  if (P?.run) { P.end('replan'); this._course(c, this.jet._d); }
  this._drawRoute();
  return null;
}

export function _pose(d, out) {
  const T = this.trip, f = Math.hypot(d[0], d[2]);
  if (T?.hold) {
    const L = T.hold.look, c = this.jet.c, fx = L ? L[0] - c[0] : T.face[0], fz = L ? L[2] - c[2] : T.face[2], l = Math.hypot(fx, fz);
    if (l > 1e-6) { T.face[0] = fx / l; T.face[1] = 0; T.face[2] = fz / l; }
    return levelPose(T.face, this.knobs.pitchMax, out, null, 0.25, T.tilt ?? 0);
  }
  if (T && f >= 0.25) { T.bear ??= [0, 0]; T.bear[0] = d[0] / f; T.bear[1] = d[2] / f; }
  return levelPose(d, this.knobs.pitchMax, out, T?.bear ?? null, 0.25, T?.tilt ?? 0);
}

/* m/s² on top of the speed hold: the spring back onto the route from her offset across it, and her speed shortfall's
   leaky integral along course d, which outlasts a steady drag (an arm on the rock, a toy) the hold alone stalls under. */
export function _pull(out, c, v, d, dt) {
  const T = this.trip, k = this.knobs;
  out[0] = 0; out[1] = 0; out[2] = 0;
  if (!T) return out;
  // Pulsing, each squeeze makes up her shortfall from her speed as it begins, so only the spring is left here.
  if (this.jet.pulsing) {
    T.push = 0;
    for (let i = 0; i < 3; i++) out[i] = -k.trackK * T.off[i];
    return out;
  }
  const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
  T.push = clamp((T.push ?? 0) + ((T.speed * this.guide.slow(c) - along) - (T.push ?? 0) / k.pushT) * dt, 0, k.accelMax / 2 / Math.max(1e-6, k.pushK));
  for (let i = 0; i < 3; i++) out[i] = -k.trackK * T.off[i] + k.pushK * T.push * d[i];
  return out;
}

// m/s up, as the track spring over the side damping closes her offset.
export function _liftAim() {
  const T = this.trip, k = this.knobs, g = k.trackK / Math.max(1e-3, k.sideKv);
  if (T?.hold) return g * (T.hold.p[1] - this.jet.c[1]);
  return T ? -g * T.off[1] : 0;
}

/* Unit from c toward q; on the spot, level toward `look`, else her heading. */
export function _stationDir(c, q, look) {
  const dx = q[0] - c[0], dy = q[1] - c[1], dz = q[2] - c[2], l = Math.hypot(dx, dy, dz);
  if (l > 1e-3) return [dx / l, dy / l, dz / l];
  const fx = look ? look[0] - c[0] : 0, fz = look ? look[2] - c[2] : 0, f = Math.hypot(fx, fz), yaw = this.loco.pose.yaw;
  return f > 1e-6 ? [fx / f, 0, fz / f] : [Math.cos(yaw), 0, Math.sin(yaw)];
}

/* Seconds to swim route pts at v m/s, slowed where it runs tight, sampled every 2 cm. */
export function _expectT(pts, v) {
  const fast = this.knobs.fastRoute && !!this.lower, wide = this.clearances().wide;
  let t = 0;
  const p = [0, 0, 0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = Math.max(1, Math.ceil(L / 0.02));
    for (let j = 0; j < n; j++) {
      const f = (j + 0.5) / n;
      p[0] = a[0] + (b[0] - a[0]) * f; p[1] = a[1] + (b[1] - a[1]) * f; p[2] = a[2] + (b[2] - a[2]) * f;
      // Where the bound reaches `wide`, so does the live room, and her speed is full.
      const full = fast && this.lower(p[0], p[1], p[2], wide - LB_STEP) >= wide;
      t += L / n / Math.max(1e-3, v * (full ? 1 : this._slow(p)));
    }
  }
  return t;
}

/* Her speed's share where the room around her is between the route's clearance and `wide`. */
export function _slow(c) {
  const k = this.knobs, { clear, wide } = this.clearances(), room = this.space(c[0], c[1], c[2]);
  return clamp(k.slowMin + (1 - k.slowMin) * ((room - clear) / Math.max(1e-6, wide - clear)), k.slowMin, 1);
}

/* Where the room around her falls between the route's clearance (0) and `wide` (1). */
export function _room(c) {
  const { clear, wide } = this.clearances();
  return clamp((this.space(c[0], c[1], c[2]) - clear) / Math.max(1e-6, wide - clear), 0, 1);
}

/* The parachute's reach for the perch: out along its surface and down into it, turning toward the spot as she nears it.
   A trip cut short spreads her arms out and down, reaching for nothing. */
export function _aim(arm, out) {
  const T = this._live(), c = this.jet.c, pk = this.para, o = this._aimK;
  if (!T) { out[0] = 0; out[1] = -1; out[2] = 0; return out; }
  o.down = pk.paraDown; o.reachR = pk.reachR; o.share = T.failed || T.letGo ? 0 : pk.reachShare; o.cos0 = pk.reachCos0; o.cos1 = pk.reachCos1;
  if (T.failed || T.letGo) { perchAim(arm.frame.p, arm.frame.d, c, UP, Infinity, this._b3, o, out); return out; }
  const p = T.target.p, n = T.target.n, b = this._b3;
  const rx = p[0] - c[0], ry = p[1] - c[1], rz = p[2] - c[2], rn = rx * n[0] + ry * n[1] + rz * n[2];
  const tx = rx - rn * n[0], ty = ry - rn * n[1], tz = rz - rn * n[2], left = Math.hypot(tx, ty, tz);
  if (left > 1e-3) { b[0] = tx / left; b[1] = ty / left; b[2] = tz / left; }
  perchAim(arm.frame.p, arm.frame.d, p, n, left, b, o, out);
  return out;
}

/* Down on a top once its rock lies straight under her centroid and her arms hold it or she has stopped (with ?land=0, once
   her crown is near it, the Jet's own test); on a face once enough arms seal on it. Other rock under her misses the trip. */
export function _touchdown(near) {
  const T = this._live();
  if (!T || T.failed) return near;
  if (T.letGo) return near;
  if (T.target.kind === 'face') return this._faceCount(T.target.n, this.knobs.faceHolds) >= this.knobs.faceHolds;
  if (!this._landing()) return near;
  const k = this.knobs, c = this.jet.c, p = T.target.p, n = T.target.n;
  if (!(this.dist(c[0], c[1] - k.touchH, c[2]) <= 0.01)) return false;
  const rx = c[0] - p[0], ry = c[1] - p[1], rz = c[2] - p[2], rn = rx * n[0] + ry * n[1] + rz * n[2];
  if (rn < -k.missDrop || Math.hypot(rx - rn * n[0], ry - rn * n[1], rz - rn * n[2]) > k.missOff) { T.failed = 'missed'; return near; }
  return this._faceCount(T.target.n, k.touchSeals) >= k.touchSeals || this.jet.speed < k.touchSpeed;
}

export function _landing() { const T = this.trip; return !!this.knobs.land && !!T && !T.failed && T.target.kind === 'top'; }

export function _facing() { const T = this.trip; return !!T && !T.failed && T.target.kind === 'face'; }

/* The trip in flight; a desire dropped or replaced mid-glide cancels it, as a dropped thrust does. */
export function _live() {
  const T = this.trip;
  if (T && !T.failed && T.d && this.jet.phase === 'glide' && this.loco.desire !== T.d) T.failed = 'dropped';
  return T;
}

/* The glide's push toward a landing with rock under her (landAim), or null. */
export function _drift(c, v, out) {
  this._live();
  const T0 = this.trip;
  // Let go, her spread arms brake her sink to the parachute's.
  if (T0?.letGo && !T0.failed) { landAim(c, v, T0.drop, UP, this.loco.mantle.knobs.damping, this._dropK ??= { ...this.knobs, sinkMax: this.para.sinkV }, out); return out; }
  if (!this._landing()) return null;
  const T = this.trip;
  landAim(c, v, T.target.p, T.target.n, this.loco.mantle.knobs.damping, this.knobs, out);
  return out;
}

// Arms with an anchor on a surface facing like n, counted up to max.
export function _faceCount(n, max) {
  const A = this.loco.arms;
  let k = 0;
  for (let a = 0; a < this.loco.n && k < max; a++) {
    const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
    for (let i = 0; i < cnt; i++) if (list[i].n[0] * n[0] + list[i].n[1] * n[1] + list[i].n[2] * n[2] > FACE_COS) { k++; break; }
  }
  return k;
}

// Each arm's first anchor on a surface facing like n, as [arm, anchor].
export function _faceHolds(n) {
  const A = this.loco.arms, out = [];
  for (let a = 0; a < this.loco.n; a++) {
    const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
    for (let i = 0; i < cnt; i++) if (list[i].n[0] * n[0] + list[i].n[1] * n[1] + list[i].n[2] * n[2] > FACE_COS) { out.push([a, list[i]]); break; }
  }
  return out;
}
