import { capFor, feetTurn } from './locomotion-core.js';
import { steerAccel } from './loco-jet-core.js';
import { hzGains } from './stance-core.js';
import { newRigid } from '../arms/rod-coupler-core.js';
import { IDLE, PLANTED, RECOVER, STATION, COOL } from './loco-recruit.js';

const ANCHOR = 1, FEEL = 2;

/* Each tick restBrace is on: a starting brace makes the braceFeelers free arms nearest her heading feelers and every other braceable arm an anchor. True while she is still enough for an anchor to hold. */
export function _braceRoles(on, dt) {
  const k = this.knobs, m = this.mantle, w = m.rigidState(this._braceRigid ??= newRigid()).w, f = 1 - Math.exp(-dt / Math.max(1e-3, k.braceTau));
  this._stillV += (Math.hypot(this.v[0], this.v[1], this.v[2]) - this._stillV) * f;
  this._stillW += (Math.hypot(w[0], w[1], w[2]) - this._stillW) * f;
  if (!on) { this.braceRole.fill(0); this.braceHeld.fill(0); this._braceT = NaN; this._braceBore = false; return false; }
  const A = this.arms, R = this.braceRole;
  if (!(Math.abs(this.time - dt - this._braceT) < 1e-6)) {
    const hx = Math.cos(this.pose.yaw), hz = Math.sin(this.pose.yaw), rank = this._braceRank ??= [], lead = this._braceLead ??= new Float64Array(this.n);
    this.braceHeld.fill(0);
    this._braceBore = false;
    rank.length = 0;
    for (let a = 0; a < this.n; a++) {
      R[a] = A.braceable(a) ? ANCHOR : 0;
      if (!R[a] || A.arms[a].goal || A.episodes?.[a]?.h || !(this.role[a] === IDLE || this.role[a] === COOL)) continue;
      const rf = m.rootFrame(a, this._rf), nl = Math.hypot(rf.n[0], rf.n[2]);
      lead[a] = nl > 1e-6 ? (rf.n[0] * hx + rf.n[2] * hz) / nl : -1;
      rank.push(a);
    }
    rank.sort((x, y) => lead[y] - lead[x] || x - y);
    for (let i = 0; i < Math.min(Math.round(k.braceFeelers), rank.length); i++) R[rank[i]] = FEEL;
  }
  this._braceT = this.time;
  // Last tick's solve: a two-way anchor with its hold on bore her, so a stance after it has weight to take over.
  for (let a = 0; a < this.n && !this._braceBore; a++) this._braceBore = R[a] === ANCHOR && !!A.joined?.[a] && !A.oneWay?.[a] && A.rods?.[a]?.braceW > 0;
  return this._stillV < k.braceSpeed && this._stillW < k.braceSpin;
}

export function _canBrace() {
  for (let a = 0; a < this.n; a++) if (this.arms.braceable?.(a)) return true;
  return false;
}

/* Arm a's role in the brace while free of every program, else 0. An anchor holds its shape once she is still, until it works. */
export function _braceArm(a, role, still) {
  const A = this.arms, H = this.braceHeld, R = this.braceRole[a], grip = !!A.episodes?.[a]?.h;
  // A grip alone makes the role BUSY; an anchor with no program is still free.
  const part = !A.arms[a].goal && (grip ? R === ANCHOR && this.knobs.braceGrips : role === IDLE || role === COOL) ? R : 0;
  if (part !== ANCHOR) H[a] = 0;
  else if (still) H[a] = 1;
  return part;
}

/* Sinks by the bases' mean lift, never rises: what her arms bore passes to what is under her. */
export function _yieldStance(dt) {
  const P = this.stanceP;
  let e = 0;
  for (let a = 0; a < this.n; a++) e += P[a * 3 + 1] - this.mantle.rootWorld(a, this._p3)[1];
  if (!(e > 0)) return;
  const s = (e / this.n) * (1 - Math.exp(-dt / this.knobs.stanceYield));
  for (let a = 0; a < this.n; a++) P[a * 3 + 1] -= s;
}

export function _stanceGains() {
  const k = this.knobs, s = this._stance, t = hzGains(k.stanceHz, this._gT ??= { k: 0, d: 0 }), l = hzGains(k.stanceTiltHz, this._gL ??= { k: 0, d: 0 });
  s.kT = s.kY = t.k; s.dT = s.dY = t.d; s.kL = l.k; s.dL = l.d; s.holdN = k.stanceHoldN;
  this.mantle.stance = s;
}

/* A couple on her whole body: one foot's spring would shove sideways as well as turn, sliding her on a low-grip floor. */
export function _turnOnFeet(eYaw) {
  const m = this.mantle, n = m.shell.count, a = this._alpha ??= [0, 0, 0], R = this._feetAcc ??= new Float32Array(n * 3);
  a[1] = -feetTurn(eYaw, this.pose.yawRate, -m.rigidState().w[1], this.knobs);
  steerAccel(m.positions, m.vertexMass, n, a, R);
  m.addAccel(R, { neutral: 'force' });
}

/* Dropped at once, each let-go steps her body by the arm's whole cap; righting wants her free of every hold, and an arm another program or a grip took is no longer hers to pull with. */
export function _fading(a) {
  const k = this.knobs, g = this.arms.arms[a].goal;
  return this.role[a] === RECOVER && k.strokeFade > 0 && this.roleT[a] < k.strokeFade && this._fadeCap[a] > 0 && !this.flipped
    && (!g || g.loco === this) && !this.arms.episodes?.[a]?.h;
}

/* Righting takes her on a tick the gait pinned every base for the perch hold: kept holds get their springs back, the rest go free. */
export function unpinPerch() {
  // The gait's test for the hold; with ?stance=0 nothing was pinned.
  if (!(this.perching && this.perchHold && this.knobs.stanceFrame && this.mantle.armFrame)) return;
  const m = this.mantle, k = this.knobs;
  this.perchHold = false;
  for (let a = 0; a < this.n; a++) {
    const role = this.role[a];
    m.armFrame[a] = 0;
    if (role === STATION || role === PLANTED) {
      let cap = role === STATION ? k.stationN : capFor(this.desire?.urgency ?? 0, this.holdF[a], k);
      for (const mo of this._modeList) cap = mo.cap?.(this, a, cap) ?? cap;
      this._spring(a, 0, cap);
    } else { m.armMode[a] = 0; m.armCap[a] = Infinity; }
  }
}

export { ANCHOR, FEEL };
