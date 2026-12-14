import { swimThrust, clamp, PumpTune, refillOpen } from './loco-jet-core.js';
import { pumpAxis, pumpPhase } from '../arms/arm-plant-core.js';

export const JET_GOALS = new Set(['trail', 'spread', 'tuck', 'stream', 'flat']);

/* Arm a leaves the arms the jet owns for a stroke of the swim's crew; take(a) has it back. */
export function lend(a) { if (!this.owned[a]) return false; this._letGo(a); return true; }

export function take(a) {
  if (this.phase === 'off' || this.owned[a] || (this.arms.claim && !this.arms.claim(a, 'mode'))) return false;
  this.owned[a] = 1;
  this._arm(a, this.phase === 'thrust' || this.coasting ? this._armMode() : this.kind === 'swim' && !this.guide ? 'tuck' : 'spread');
  this._carry(a);
  return true;
}

// The swim's crew, while it may stroke.
export function _crew() { const R = this.loco.reachMode; return R?.on ? R : null; }

/* This tick's swim thrust again with share `lift` of the guide's lift, the difference added to her. */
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
    // A gripping arm keeps its prize, as does one tasting a toy it meant; everything else trails (or tucks, for the swim).
    const ep = A.episodes?.[a];
    if (ep?.h || (this._meant(ep) && this._wakes()) || A.owner?.[a] === 'held' || (A.claim && !A.claim(a, 'mode'))) {
      // A burst from the last one's glide: an arm it had and can't take again sheds the jet's goal here, not at landing.
      if (was && this.k.swimArms) this._letGo(a);
      continue;
    }
    this.owned[a] = 1;
    this._arm(a, this._armMode());
  }
}

/* Whether the jet has arm a this tick. A grip taken after the launch hands the arm to 'held' (Arms._grip); with the swim
   arms in use, the jet lets it go to the grip's program, and takes back an arm nothing holds. */
export function _owns(a) {
  if (!this.owned[a]) return false;
  const A = this.arms, o = A.owner?.[a];
  if (!this._wakes() || !o || o === 'mode' || (o === 'idle' && A.claim?.(a, 'mode'))) return true;
  this._letGo(a);
  return false;
}

/* With the swim arms in use, a toy caught by a touch goes at the launch (one reached for or carried stays), and an arm
   the jet has keeps none: a toy towed at arm's length tugs her body every squeeze. */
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

/* With swim arms on, a jet's arms stream and a swim's trail flat along her wake; off, they trail and tuck. A hop keeps
   the trail its guide aims. */
export function _wakes() { return !!this.k.swimArms && !this.guide?.trail; }

export function _armMode() { return this.kind === 'swim' ? (this._wakes() ? 'flat' : 'tuck') : this._wakes() ? 'stream' : 'trail'; }

/* The state the arms' swim goals read: her course for her travel, since her centroid's velocity swings with every squeeze,
   shell wobble, and turn in a tight den; her up; the room a swim's guide knows; the arms' pump with the pulse; the wake. */
export function _wakeTick(dt) {
  const s = this._src, k = this.k, c = this.c, d = this.guide?.wakeDir?.() ?? this._d, l = Math.hypot(d[0], d[1], d[2]);
  if (!this._wakeOn) { this.wake.clear(); s.S = 0; s.tuck = null; this._wakeOn = true; }
  // A jump no swim makes in a tick (a teleport, a reset that skipped her locomotion) would join both places in the wake.
  else if (Math.hypot(c[0] - s.c[0], c[1] - s.c[1], c[2] - s.c[2]) > k.wakeJump) { this.wake.clear(); s.S = 0; s.tuck = 0; s.cut++; }
  // Holding station, her wake's clock stops, so her arms keep lying along the cleared route instead of sagging onto her bob.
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
  // Thrust, and a stroke the tail carries: the clock stops with them, and a coast would hold the last squeeze's bend.
  const pump = (this.phase === 'thrust' || this._tailStroke()) && this.pulsing && k.armPump ? clamp(k.pumpAmp, 0, 1) : 0, ph = this.clock.phase - k.pumpLag;
  const roomy = pump && k.pumpRoom > 0 ? clamp((this.wake.roomAt(0.3) - k.pumpRoom) / k.pumpRoom, 0, 1) : 1, size = pump * k.pumpAngle * s.room * roomy;
  s.flare = pump ? size * (refillOpen(ph, k.pumpClose) - 0.5) : 0;
  if (pump && (k.pumpTune || k.pumpStagger > 0)) this._tuneArms(size, ph);
  else this._pumpDrop();
  // Each arm counts as far as it strokes: its rod quiets on rock.
  let n = 0;
  if (pump) for (let a = 0; a < 8; a++) { const g = this.arms.arms[a]?.goal; if (this.owned[a] && g?.src === s && (g.kind === 'stream' || g.kind === 'flat')) n += this.arms.rods?.[a]?._pq ?? 1; }
  this._web = pump ? k.webShare * (n / 8) * s.room * roomy : 0;
}

/* Each owned arm's share of the pump: its learner's gain and lead on the shared stroke, and what that arm made of the last command. */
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
  // One pulse of one arm is a noisy reading, so each arm's transfer leans on the pool of every arm's fit by pumpPool.
  const p = clamp(k.pumpPool ?? 0, 0, 1);
  if (!(p > 0) || !k.pumpTune) return;
  let re = 0, im = 0, den = 0;
  for (const t of T) if (t?.H) { re += t.H[0]; im += t.H[1]; den += t.H[2]; }
  if (!(den > 0)) return;
  for (const t of T) if (t?.H) t.apply((1 - p) * (t.H[0] / t.H[2]) + (p * re) / den, (1 - p) * (t.H[1] / t.H[2]) + (p * im) / den, k);
}

/* Arm a's rod against its intent chain at half its length, turned about n (rad): continuous across her travel, NaN past 2.5 rad. */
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

/* Set or refresh arm a's goal through the arms' wrappers; without them the arm is left to its own program. */
export function _arm(a, kind) {
  const A = this.arms, arm = A.arms[a], g = arm.goal;
  if (kind === 'trail') {
    // A hop's arms stream behind along its own bearing, lifted off the sand, not down the slope of a climbing launch.
    const hop = !!this.guide?.trail, v = hop ? this.guide.trail(this._tv ??= [0, 0, 0]) : this.speed > 0.1 ? this._unitV() : this.axisThrust();
    const spread = hop ? this.guide.spread : this.k.jetSpread;
    if (g?.kind === 'trail') { g.v[0] = v[0]; g.v[1] = v[1]; g.v[2] = v[2]; if (hop) g.spread = spread; return; }
    if (typeof A.trail === 'function') A.trail(a, v, spread, this.k.trailStiff, this.k.trailTip);
  } else if (kind === 'spread' && this.guide) {
    // A hop's parachute: each arm's own aim, refreshed every tick as she nears the target.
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

// An arm that caught a toy on the way stays two-way: its grip's reaction is hers to feel.
export function _carry(a) { if (this.arms.carried && !this.arms.episodes?.[a]?.h) this.arms.carried[a] = 1; }
