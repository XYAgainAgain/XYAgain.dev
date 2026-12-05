import { ROLE } from './locomotion-core.js';
import { RIGHT_KNOBS, ROLL_TURNS, supportDot, clinging, flipped, backLatch, rollingUp, ringUp, fitRotation, quatApply, rollDir, rollSense, rollReach, turnDir, nearSide, rightPull } from './loco-right-core.js';

/* The righting reflex: on her back, every hold and the stance let go (they only pin her there) and the arm bases on her
   downhill side pull down to the floor until she rolls over. Listens after the climb, whose support it reads. */

const { planted: PLANTED, station: STATION } = ROLE;
const UP = [0, 1, 0];

export class Right {
  constructor(loco) {
    this.name = 'right';
    this.loco = loco;
    for (const key in RIGHT_KNOBS) loco.knobs[key] ??= RIGHT_KNOBS[key];
    this.k = loco.knobs;
    this.on = false;            // the latch: on her back against what holds her up
    this.t = 0;                 // s the latch has been on
    this.phase = '';            // '' | 'wait' | 'right', for the panel and the harness
    this.dir = [1, 0, 0];
    this.sense = 0;             // which way the reach goes, held near level; 0 until an episode's first pull
    this.still = 0;             // s she has lain still while not upside down, inside the latch
    this.turn = 0;              // which of ROLL_TURNS the arms are trying
    this.best = -1;             // the most upright she has come since the last try began, and when
    this.bestT = 0;
    this.restUntil = -Infinity; // a give-up's rest: no new latch until then
    this.stats = { n: 0, time: 0, longest: 0, released: 0, gaveUp: 0 };
    this._up = [0, 1, 0]; this._h = [0, 0, 0]; this._arcD = [NaN]; this._arcR = [NaN]; this._n = [0, 1, 0]; this._p = [0, 0, 0]; this._c = [0, 0, 0]; this._cPrev = null; this._f = { f: [1, 0, 0], u: [0, 1, 0], s: [0, 0, 1] };
    this._q = [0, 0, 0, 1]; this._up0 = null; this._hist = []; this._sUp = [0, 1, 0];
    this.fadeT = Infinity;      // s since the reflex let go, while its pull eases off
    this.letGoT = -Infinity;    // when it last let a hold go
    this._tgt = new Float64Array(loco.n * 3); this._cap = new Float64Array(loco.n);
    this._listen = (dt) => this._tick(dt);
    // A reset starts her fresh: no give-up's rest carried into the next scenario, and no speed read across the jump.
    this._listen.reset = () => { this._clear(); this.restUntil = -Infinity; this._cPrev = null; this._hist.length = 0; this._up0 = null; };
    loco.listeners.add(this._listen);
  }

  _clear() {
    this.on = false; this.t = 0; this.still = 0; this.phase = ''; this.fadeT = Infinity;
    this.loco.flipped = false;
    this.loco.mantle.wetOff = false;
  }

  _tick(dt) {
    const L = this.loco, k = this.k, m = L.mantle, st = L.state.mode;
    // A squeeze threading a slot owns her holds and may turn her any way it must.
    const sq = L.modes.get('squeeze'), squeezing = !!sq?.active && L.desire === sq.desire;
    if (!(dt > 0) || !k.rightOn || squeezing || st === 'off' || st === 'held' || st.startsWith('rigid')) { this._clear(); return; }
    // Switching paths drops the other one's fade and history, so no stale target comes back.
    if (k.rightFix !== this._path) { this._path = k.rightFix; this.fadeT = Infinity; this._hist.length = 0; }
    if (k.rightFix) { this._fix(dt); return; }
    const up = m.up(this._up), ring = m.ring().c, c = m.centroid(this._c), sdf = L.arms.sdf;
    sdf?.unfocus?.();
    const was = this.on;
    // Her body's center, not her crown: on her back propped up on her arms the crown can sit as high as a hang's.
    if (!(c[1] < k.rightHigh + (was ? 0.1 : 0))) { if (was) this._clear(); return; }
    const near = !sdf || sdf.distance(c[0], c[1], c[2], this._n) < k.rightNear;
    const pull = L.modes.get('pull'), dot = supportDot(up, pull?.support ?? UP);
    // Two or more wall holds, her up not into the wall, and nothing under her body: a climb, mantle below her arms or not.
    const lying = !!sdf && sdf.distance(c[0], c[1] - k.rightNear, c[2], this._n) <= 0;
    const hang = !!pull?.steep && pull.walls >= 2 && dot >= -k.rightDot && !lying;
    const sp = this._cPrev ? Math.hypot(c[0] - this._cPrev[0], c[1] - this._cPrev[1], c[2] - this._cPrev[2]) / dt : 0;
    this._cPrev ??= [0, 0, 0];
    this._cPrev[0] = c[0]; this._cPrev[1] = c[1]; this._cPrev[2] = c[2];
    const cling = clinging(pull?.steep, pull?.walls ?? 0, up[1], dot, lying, k);
    this.on = flipped(was, dot, up[1], near, hang, lying, k, cling) && (was || L.time >= this.restUntil);
    // Still and leaning the right way up, or past rightMax, it rests: a latch that never let go would keep every arm unplanted.
    this.still = this.on && up[1] > 0 && sp < k.stanceSpeed ? this.still + dt : 0;
    if (this.on && (this.still > k.rightStill || this.t > k.rightMax)) { this.on = false; this.restUntil = L.time + k.rightRest; this.stats.gaveUp++; }
    if (!this.on) { if (was) this._clear(); return; }
    if (!was) { this.stats.n++; this.t = 0; this.turn = 0; this.best = up[1]; this.bestT = 0; this.sense = 0; this._arcD[0] = this._arcR[0] = NaN; }
    this.t += dt;
    this.stats.time += dt;
    this.stats.longest = Math.max(this.stats.longest, this.t);
    if (this.t < k.rightAfter) { this.phase = 'wait'; return; }
    this.phase = 'right';
    L.flipped = true;
    L.unpinPerch?.();
    // Rolling over is a hard shove, tuned against her bare inertia; the water's slowness would leave her on her back.
    m.wetOff = true;
    for (let a = 0; a < L.n; a++) if (L.role[a] === STATION || L.role[a] === PLANTED) { L._release(a, 'right'); this.stats.released++; }
    L.stanceOn = false;
    const cap = rightPull(this.t, k);
    if (!(cap > 0)) return;
    if (up[1] > this.best + 0.05) { this.best = up[1]; this.bestT = this.t; }
    else if (this.t - this.bestT > k.rightSwap) { this.turn = (this.turn + 1) % ROLL_TURNS.length; this.best = up[1]; this.bestT = this.t; }
    this._push(ring, this._aim(up), cap);
  }

  /* Which way she rolls, and the level way her bases reach, for this tick's up: returns dir, leaves the reach in this._h.
     senseY, her crown ring's up y, turns the reach over: the ring tips ahead of her body, so it stops the shove in time. */
  _aim(up, senseY = up[1]) {
    const k = this.k, side = this.loco.mantle.bodyFrame(this._f).s;
    const dir = turnDir(rollDir(up, side, this.dir, this._arcD), ROLL_TURNS[this.turn], up);
    const sense = rollSense(senseY, this.sense, k);
    if (sense !== this.sense) { this.sense = sense; this._arcR[0] = NaN; }
    turnDir(rollReach(up, side, sense, this._h, this._arcR), ROLL_TURNS[this.turn]);
    return dir;
  }

  _push(ring, dir, cap) {
    const L = this.loco, k = this.k, m = L.mantle, h = this._h, ground = L.arms.phys?.terrain?.field;
    // Toward the floor just past each base, a point that moves with it: fixed points stall the roll once the bases reach them.
    // In the shared solve the far side's bases also push level along the roll: arms no spring drives hang their weight,
    // drag, and contact on her.
    const far = L.arms.coupling ? k.rightFarCoupled : 0;
    for (let a = 0; a < L.n; a++) {
      const p = m.rootWorld(a, this._p);
      this._cap[a] = 0;
      // A hold she keeps through the roll keeps the spring locomotion gave its patch; pulling the base elsewhere loads the hold.
      if (L.arms.episodes?.[a]?.h || L.role[a] === STATION || L.role[a] === PLANTED) continue;
      const near = nearSide(p, ring, dir);
      if (!near && !(far > 0)) continue;
      const fx = p[0] + h[0] * k.rightReach, fz = p[2] + h[2] * k.rightReach;
      m.armMode[a] = 1;
      m.armTarget[a * 3] = fx; m.armTarget[a * 3 + 1] = near ? ground?.sample(fx, fz) ?? 0 : p[1]; m.armTarget[a * 3 + 2] = fz;
      m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
      m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
      m.armCap[a] = near ? cap : cap * far;
      this._cap[a] = m.armCap[a];
      this._tgt[a * 3] = fx; this._tgt[a * 3 + 1] = m.armTarget[a * 3 + 1]; this._tgt[a * 3 + 2] = fz;
    }
  }

  /* Her up from the whole shell's fit to its rest shape, which the crumpling crown ring can't swing. */
  _fitUp(out) {
    const m = this.loco.mantle, R = m.shell.positions;
    if (!this._up0) { this._up0 = ringUp(R, m.roots); this._q[0] = this._q[1] = this._q[2] = 0; this._q[3] = 1; }
    fitRotation(m.positions, R, m.shell.count, this._q, 20);
    return quatApply(this._q, this._up0, out);
  }

  /* The latch judged by world up, with something under her back. It holds off while she rolls back up unaided, lets go of
     the holds on the side she rolls away from one at a time, and eases its pull off when it ends. */
  _fix(dt) {
    const L = this.loco, k = this.k, m = L.mantle, up = this._fitUp(this._up), ring = m.ring().c, c = m.centroid(this._c), sdf = L.arms.sdf;
    sdf?.unfocus?.();
    const was = this.on, phase = this.phase;
    this._hist.push(up[1]);
    const span = Math.max(1, Math.round(k.rightAfter / dt));
    while (this._hist.length > span + 1) this._hist.shift();
    if (!(c[1] < k.rightHigh + (was ? 0.1 : 0))) { if (was) this._end(true); this._fade(dt); return; }
    const near = !sdf || sdf.distance(c[0], c[1], c[2], this._n) < k.rightNear;
    const pull = L.modes.get('pull'), dot = supportDot(up, pull?.support ?? UP);
    // Her back lies on something only with solid right under her body: a wall beside her in open water holds nothing up.
    const lying = !!sdf && sdf.distance(c[0], c[1] - k.rightNear, c[2], this._n) <= 0, back = !sdf || lying;
    const hang = !!pull?.steep && pull.walls >= 2 && dot >= -k.rightDot && !lying;
    const sp = this._cPrev ? Math.hypot(c[0] - this._cPrev[0], c[1] - this._cPrev[1], c[2] - this._cPrev[2]) / dt : 0;
    this._cPrev ??= [0, 0, 0];
    this._cPrev[0] = c[0]; this._cPrev[1] = c[1]; this._cPrev[2] = c[2];
    const cling = clinging(pull?.steep, pull?.walls ?? 0, up[1], dot, lying, k);
    this.on = backLatch(phase, up[1], near, back, hang, k, cling) && (was || L.time >= this.restUntil);
    const over = up[1] >= k.rightDone;
    this.still = this.on && up[1] > 0 && sp < k.stanceSpeed ? this.still + dt : 0;
    if (this.on && (this.still > k.rightStill || this.t > k.rightMax)) { this.on = false; this.restUntil = L.time + k.rightRest; this.stats.gaveUp++; }
    if (!this.on) { if (was) this._end(!over); this._fade(dt); return; }
    this.fadeT = Infinity;
    if (!was) { this.stats.n++; this.t = 0; this.turn = 0; this.best = up[1]; this.bestT = 0; this.sense = 0; this._arcD[0] = this._arcR[0] = NaN; this.letGoT = -Infinity; }
    this.stats.time += dt;
    this.stats.longest = Math.max(this.stats.longest, this.t + dt);
    if (phase !== 'right') {
      // Rolling back over by herself, she is left to it: the wait holds at its end until she stalls or comes up.
      const rising = this._hist.length > span && rollingUp(this._hist[0], up[1], span * dt, k);
      if (rising) this.stats.heldOff = (this.stats.heldOff ?? 0) + dt;
      this.t = rising ? Math.min(this.t + dt, k.rightAfter - 1e-9) : this.t + dt;
      if (this.t < k.rightAfter) { this.phase = 'wait'; return; }
    } else this.t += dt;
    this.phase = 'right';
    L.flipped = true;
    L.unpinPerch?.();
    m.wetOff = true;
    L.stanceOn = false;
    const cap = rightPull(this.t, k);
    if (up[1] > this.best + 0.05) { this.best = up[1]; this.bestT = this.t; }
    else if (this.t - this.bestT > k.rightSwap) { this.turn = (this.turn + 1) % ROLL_TURNS.length; this.best = up[1]; this.bestT = this.t; }
    const dir = this._aim(up, m.up(this._sUp)[1]);
    this._letGo(ring, dir);
    if (cap > 0) this._push(ring, dir, cap);
  }

  /* Holds toward the roll stay, since she rolls over onto them; away from it the farthest lets go each rightLetGo, or all at 0. */
  _letGo(ring, dir) {
    const L = this.loco, m = L.mantle, all = !(this.k.rightLetGo > 0);
    if (!all && L.time - this.letGoT < this.k.rightLetGo) return;
    let worst = -1, lo = Infinity;
    for (let a = 0; a < L.n; a++) {
      if (L.role[a] !== STATION && L.role[a] !== PLANTED) continue;
      const p = m.rootWorld(a, this._p), d = (p[0] - ring[0]) * dir[0] + (p[1] - ring[1]) * dir[1] + (p[2] - ring[2]) * dir[2];
      if (d > 0) continue;
      if (all) { L._release(a, 'right'); this.stats.released++; } else if (d < lo) { lo = d; worst = a; }
    }
    if (worst < 0) return;
    L._release(worst, 'right'); this.stats.released++;
    this.letGoT = L.time;
  }

  /* Up past rightDone her bases simply stop; any other end (a give-up, a cling, the height) eases off. */
  _end(ease) {
    const fading = ease && this.phase === 'right' && this.k.rightFade > 0;
    this._clear();
    if (fading) this.fadeT = 0;
  }

  /* The bases it drove keep pulling toward its last targets, falling to nothing over rightFade, on arms nothing else drives. */
  _fade(dt) {
    if (!(this.fadeT < this.k.rightFade)) return;
    const L = this.loco, m = L.mantle, u = 1 - this.fadeT / this.k.rightFade;
    this.fadeT += dt;
    for (let a = 0; a < L.n; a++) {
      if (!(this._cap[a] > 0) || m.armMode[a] !== 0 || L.arms.episodes?.[a]?.h) continue;
      m.armMode[a] = 1;
      m.armTarget[a * 3] = this._tgt[a * 3]; m.armTarget[a * 3 + 1] = this._tgt[a * 3 + 1]; m.armTarget[a * 3 + 2] = this._tgt[a * 3 + 2];
      m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
      m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
      m.armCap[a] = this._cap[a] * u;
    }
  }

  describe() { return this.phase === 'right' ? `righting (${this.t.toFixed(1)} s)` : ''; }

  destroy() { this._clear(); this.loco.listeners.delete(this._listen); }
}

export function installRight(loco) {
  const right = new Right(loco);
  loco.rightMode = right;
  return right;
}
