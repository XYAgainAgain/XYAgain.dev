import { swimThrust, clamp, PumpTune, refillOpen } from './loco-jet-core.js';
import { pumpAxis, pumpPhase } from '../arms/arm-plant-core.js';

export const JET_GOALS = new Set(['trail', 'spread', 'tuck', 'stream', 'flat']);

/* Transfers arm a to the swim crew until `take(a)` reclaims it. */
export function lend(a) { if (!this.owned[a]) return false; this._letGo(a); return true; }

export function take(a) {
  if (this.phase === 'off' || this.owned[a] || (this.arms.claim && !this.arms.claim(a, 'mode'))) return false;
  this.owned[a] = 1;
  this._arm(a, this.phase === 'thrust' || this.coasting ? this._armMode() : this.kind === 'swim' && !this.guide ? 'tuck' : 'spread');
  this._carry(a);
  return true;
}

export function _crew() { const R = this.loco.reachMode; return R?.on ? R : null; }

/* Apply only the change from the guide's lift this tick. */
export function liftCrew(lift) {
  const s = this._lift, m = this.mantle, n = m.shell.count;
  if (!s || s.at !== this.loco.time || !(lift < 1)) return;
  const b = swimThrust(this._d, this.v, s.vw, s.drag, s.sink, this._swk, s.gate, s.ramp * lift, this._a3b ??= [0, 0, 0], s.pull, s.level);
  const x = b[0] - s.a3[0], y = b[1] - s.a3[1], z = b[2] - s.a3[2], T = this._liftT ??= new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { T[i * 3] = x; T[i * 3 + 1] = y; T[i * 3 + 2] = z; }
  m.addAccel(T, this._raw ??= { neutral: false });
}

export function _claimArms() {
  const A = this.arms;
  for (let a = 0; a < A.arms.length; a++) {
    const was = this.owned[a];
    this.owned[a] = 0;
    this._shed(a, true);
    const ep = A.episodes?.[a];
    if (ep?.h || (this._meant(ep) && this._wakes()) || A.owner?.[a] === 'held' || (A.claim && !A.claim(a, 'mode'))) {
      // A relaunch clears goals for arms it cannot reclaim.
      if (was && this.k.swimArms) this._letGo(a);
      continue;
    }
    this.owned[a] = 1;
    this._arm(a, this._armMode());
  }
}

export function _owns(a) {
  if (!this.owned[a]) return false;
  const A = this.arms, o = A.owner?.[a];
  if (!this._wakes() || !o || o === 'mode' || (o === 'idle' && A.claim?.(a, 'mode'))) return true;
  this._letGo(a);
  return false;
}

/* Drop incidental catches at launch. Towed toys pull on the body with every squeeze. */
export function _shed(a, launch) {
  const A = this.arms, ep = A.episodes?.[a];
  if (!ep || !this._wakes() || typeof A.dropToy !== 'function') return;
  if (launch ? !this._meant(ep) : this.owned[a]) A.dropToy(a, 'swim');
}

export function _meant(ep) { return !!ep && !!(ep.meant || ep.commanded || ep.stowed); }

export function _letGo(a) {
  const A = this.arms, g = A.arms[a].goal;
  if (g && JET_GOALS.has(g.kind)) A.arms[a].idle(!this.guide);
  A.unclaim?.(a, 'mode');
  if (A.carried) A.carried[a] = 0;
  this.owned[a] = 0;
}

export function _wakes() { return !!this.k.swimArms && !this.guide?.trail; }

export function _armMode() { return this.kind === 'swim' ? (this._wakes() ? 'flat' : 'tuck') : this._wakes() ? 'stream' : 'trail'; }

/* Use the guide's course for the wake to avoid velocity jitter from squeezes. */
export function _wakeTick(dt) {
  const s = this._src, k = this.k, c = this.c, d = this.guide?.wakeDir?.() ?? this._d, l = Math.hypot(d[0], d[1], d[2]);
  if (!this._wakeOn) { this.wake.clear(); s.S = 0; s.tuck = null; this._wakeOn = true; }
  // Clear wake history across teleports.
  else if (Math.hypot(c[0] - s.c[0], c[1] - s.c[1], c[2] - s.c[2]) > k.wakeJump) { this.wake.clear(); s.S = 0; s.tuck = 0; s.cut++; }
  // Pause the wake clock during a hold to preserve the cleared route.
  const held = d !== this._d;
  if (!held) this._wakeT += dt;
  s.S += this.speed * dt; s.spd = this.speed;
  if (l > 1e-9) { s.v[0] = d[0] / l; s.v[1] = d[1] / l; s.v[2] = d[2] / l; } else { s.v[0] = this.dir[0]; s.v[1] = this.dir[1]; s.v[2] = this.dir[2]; }
  s.c[0] = c[0]; s.c[1] = c[1]; s.c[2] = c[2];
  this.mantle.up(s.up);
  this.mantle.bodyFrame?.(this._bf ??= { f: s.fwd });
  s.room = this.guide?.room ? clamp(this.guide.room(c), 0, 1) : 1;
  if (!held) this.wake.push(c, this._wakeT);
  this.wake.update(c, this._wakeT, k.wakeLag, s.v);
  const sdf = this.arms.sdf;
  if (sdf) { sdf.unfocus?.(); this.wake.measure(c, this._roomFn ??= (x, y, z) => this.arms.sdf.distance(x, y, z, this._rn ??= [0, 0, 0])); }
  // Clear the last pump bend when the tail stroke ends.
  const pump = (this.phase === 'thrust' || this._tailStroke()) && this.pulsing && k.armPump ? clamp(k.pumpAmp, 0, 1) : 0, ph = this.clock.phase - k.pumpLag;
  const roomy = pump && k.pumpRoom > 0 ? clamp((this.wake.roomAt(0.3) - k.pumpRoom) / k.pumpRoom, 0, 1) : 1, size = pump * k.pumpAngle * s.room * roomy;
  s.flare = pump ? size * (refillOpen(ph, k.pumpClose) - 0.5) : 0;
  if (pump && (k.pumpTune || k.pumpStagger > 0)) this._tuneArms(size, ph);
  else this._pumpDrop();
  // Weight each arm's push by how much of its stroke clears rock.
  let n = 0;
  if (pump) for (let a = 0; a < 8; a++) { const g = this.arms.arms[a]?.goal; if (this.owned[a] && g?.src === s && (g.kind === 'stream' || g.kind === 'flat')) n += this.arms.rods?.[a]?._pq ?? 1; }
  this._web = pump ? k.webShare * (n / 8) * s.room * roomy : 0;
}

export function _tuneArms(size, ph) {
  const A = this.arms, s = this._src, k = this.k, F = (s.flares ??= new Float64Array(8)), T = (this._tunes ??= []), n = this._pumpN ??= [0, 0, 0];
  for (let a = 0; a < 8; a++) {
    const arm = A.arms[a], g = arm?.goal, t = (T[a] ??= new PumpTune());
    if (!this.owned[a] || g?.src !== s || !(g.kind === 'stream' || g.kind === 'flat')) { t.reset(); F[a] = s.flare; continue; }
    if (!k.pumpTune) { t.drop(); F[a] = size * (refillOpen(ph - pumpPhase(a, k, this.clock.hz), k.pumpClose) - 0.5); continue; }
    F[a] = t.gain * size * (refillOpen(ph + t.lead - pumpPhase(a, k, this.clock.hz), k.pumpClose) - 0.5);
    const c = pumpAxis(arm, n);
    t.sample(this.clock.squeezes, ph, c, c ? this._armSwing(a, n) : NaN, k);
  }
  // Pool the transfer estimates to reduce per-arm measurement noise.
  const p = clamp(k.pumpPool ?? 0, 0, 1);
  if (!(p > 0) || !k.pumpTune) return;
  let re = 0, im = 0, den = 0;
  for (const t of T) if (t?.H) { re += t.H[0]; im += t.H[1]; den += t.H[2]; }
  if (!(den > 0)) return;
  for (const t of T) if (t?.H) t.apply((1 - p) * (t.H[0] / t.H[2]) + (p * re) / den, (1 - p) * (t.H[1] / t.H[2]) + (p * im) / den, k);
}

/* Signed rod angle relative to the intent chain (rad). NaN past 2.5 rad. */
export function _armSwing(a, n) {
  const arm = this.arms.arms[a], X = this.arms.bodies?.[a]?.X, I = arm?.X;
  if (!X || !I) return NaN;
  const i = 3 * Math.round((arm.n - 1) / 2), rx = X[i] - X[0], ry = X[i + 1] - X[1], rz = X[i + 2] - X[2], ix = I[i] - I[0], iy = I[i + 1] - I[1], iz = I[i + 2] - I[2];
  const sn = (iy * rz - iz * ry) * n[0] + (iz * rx - ix * rz) * n[1] + (ix * ry - iy * rx) * n[2], th = Math.atan2(sn, ix * rx + iy * ry + iz * rz);
  return Math.abs(th) <= 2.5 ? th : NaN;
}

export function _pumpDrop() {
  this._src.flares = null;
  if (this._tunes) for (const t of this._tunes) t?.drop();
}

export function _arm(a, kind) {
  const A = this.arms, arm = A.arms[a], g = arm.goal;
  if (kind === 'trail') {
    const hop = !!this.guide?.trail, v = hop ? this.guide.trail(this._tv ??= [0, 0, 0]) : this.speed > 0.1 ? this._unitV() : this.axisThrust();
    const spread = hop ? this.guide.spread : this.k.jetSpread;
    if (g?.kind === 'trail') { g.v[0] = v[0]; g.v[1] = v[1]; g.v[2] = v[2]; if (hop) g.spread = spread; return; }
    if (typeof A.trail === 'function') A.trail(a, v, spread, this.k.trailStiff, this.k.trailTip);
  } else if (kind === 'spread' && this.guide) {
    const aim = this.guide.aim(a, A.arms[a], this._p);
    if (g?.kind === 'spread' && g.aim) { g.aim[0] = aim[0]; g.aim[1] = aim[1]; g.aim[2] = aim[2]; return; }
    if (typeof A.spread === 'function') A.spread(a, this.guide.down, aim);
  } else if (kind === 'spread') {
    if (g?.kind !== 'spread' && typeof A.spread === 'function') A.spread(a, this.k.spreadDown);
  } else if (kind === 'tuck') {
    if (g?.kind !== 'tuck' && typeof A.tuck === 'function') A.tuck(a);
  } else if (kind === 'stream' || kind === 'flat') {
    if ((g?.kind !== kind || g.src !== this._src) && typeof A[kind] === 'function') A[kind](a, this._src);
  }
}

// Keep grip reactions two-way.
export function _carry(a) { if (this.arms.carried && !this.arms.episodes?.[a]?.h) this.arms.carried[a] = 1; }
