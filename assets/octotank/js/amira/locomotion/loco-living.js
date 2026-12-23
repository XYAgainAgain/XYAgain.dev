import { GESTURE_KNOBS, GestureClock, kindsFor, armWeight, cutGesture } from '../arms/arm-gesture-core.js';
import { ROLE } from './locomotion-core.js';
import { slipping } from './loco-perch-core.js';
import { section } from '../../diag/sections.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';

// Run after locomotion so gesture seal requests apply last.

const KINDS = ['curl', 'reach', 'resettle', 'wave'];
const FIRM = 2;
// m
const ROOM = 0.06, ORAL_BIAS = 0.01;
const UPRIGHT = 0.5;

export class Living {
  constructor(loco, { seed = 1 } = {}) {
    this.loco = loco;
    this.knobs = { ...GESTURE_KNOBS, kinds: { ...GESTURE_KNOBS.kinds } };
    this.rng = createRng(deriveSeed(seed, 7411));
    this.clock = new GestureClock(() => this.rng.next(), this.knobs, loco.n);
    this.place = null;
    this.live = new Map();
    this.counts = { starts: 0, ends: 0, cut: 0, taken: 0, stopped: 0, kinds: { curl: 0, reach: 0, resettle: 0, wave: 0 }, byArm: new Array(loco.n).fill(0), places: { rest: 0, perch: 0 } };
    this.log = [];
    this._n = [0, 0, 0]; this._p = [0, 0, 0]; this._look = [0, 0, 0]; this._up = [0, 1, 0];
    this.touchAt = null;
    this._listen = (dt) => this._tick(dt);
    this._listen.reset = () => {
      this._stopAll('reset'); this.clock.forget(); this.touchAt?.fill(-Infinity);
      this._drape(false); this._calmV = 0;
      for (const arm of loco.arms?.arms ?? []) arm.calmReset?.();
    };
    loco.listeners.add(this._listen);
  }

  _where() {
    const L = this.loco, perch = L.perchMode, jet = L.jetMode;
    if (L.desire || L.flipped || L.hold || !L._live || (jet && jet.phase !== 'off') || !(L.mantle.up(this._up)[1] > UPRIGHT)) return null;
    if (perch?.active) { const kept = this._feetKept(perch); return perch.state === 'perched' && kept && !slipping(perch.watch, perch.down, perch.knobs) ? 'perch' : null; }
    this._feet = undefined;
    if (this.place === 'rest' || L.settleT >= L.knobs.stanceSettle) return 'rest';
    return null;
  }

  _tick(dt) {
    const L = this.loco, A = L.arms, k = this.knobs;
    if (!(dt > 0)) return;
    if (!k.on || !A?.touchKind || typeof A.gesture !== 'function') { if (this.live.size || this.place) this._stopAll('off'); this._calm(0); this._drape(false); return; }
    this._touches();
    const where = this._where();
    if (where !== this.place) {
      if (this.place) this._stopAll('left ' + this.place);
      if (where) this.clock.arm(L.time, where === 'perch' ? k.gapPerch : k.gap);
      this.place = where;
    }
    this._calm(where === 'rest' ? k.calm : 0);
    this._drape(where === 'rest' && k.drape);
    this._watch();
    if (!where) return;
    if (!this.clock.ready(L.time)) return;
    const c = this.clock.pick(L.time, this._candidates());
    if (c) this._start(c.arm, c.kind, where);
  }

  _calm(v) {
    const A = this.loco.arms;
    if (v === (this._calmV ?? 0) || !A?.arms) return;
    this._calmV = v;
    for (const arm of A.arms) arm.calm = v;
  }

  _drape(on) {
    if (!on && !this._draping) return;
    const L = this.loco, A = L.arms, D = this.draped ??= new Uint8Array(L.n);
    let n = 0;
    for (let a = 0; a < L.n; a++) {
      const arm = A.arms[a], want = on && ((A.owner?.[a] ?? 'idle') === 'idle' || this.live.has(a));
      if (want && !D[a]) { D[a] = 1; (arm.restAsks ??= new Set()).add('living'); }
      else if (!want && D[a]) { D[a] = 0; arm.restAsks?.delete('living'); }
      n += D[a];
    }
    this._draping = n > 0;
  }

  /* Report a lost foot before the perch's next top-up so it can reclaim draped arms. */
  _feetKept(perch) {
    const L = this.loco;
    let n = 0;
    for (let a = 0; a < L.n; a++) if (perch.feet[a] && L.role[a] === ROLE.station) n++;
    const kept = !(n < (this._feet ?? n));
    this._feet = n;
    return kept;
  }

  _touches() {
    const L = this.loco, A = L.arms, S = A.S, t = L.time, T = this.touchAt ??= new Float64Array(L.n * S).fill(-Infinity);
    for (let a = 0; a < L.n; a++) {
      const sealed = A.rods?.[a]?.rod?.sealed;
      for (let j = 0; j < S; j++) if (A.touchKind[a * S + j] || sealed?.[j + 1]) T[a * S + j] = t;
    }
  }

  _candidates() {
    const L = this.loco, A = L.arms, S = A.S, out = [], perch = L.perchMode, f = L.pose?.focus?.point, look = this._look;
    let hasLook = false;
    if (f) { const c = L.c, dx = f[0] - c[0], dy = f[1] - c[1], dz = f[2] - c[2], l = Math.hypot(dx, dy, dz); if (l > 1e-6) { look[0] = dx / l; look[1] = dy / l; look[2] = dz / l; hasLook = true; } }
    const T = this._T ??= new Uint8Array(S), Sd = this._Sd ??= new Uint8Array(S);
    for (let a = 0; a < L.n; a++) {
      const arm = A.arms[a], rod = A.rods?.[a]?.rod;
      if (arm.goal || (A.owner?.[a] ?? 'idle') !== 'idle' || A.episodes?.[a] || L.role[a] !== ROLE.idle || A.assigned?.[a]?.intent === FIRM || A.sealIntent?.[a] === FIRM) continue;
      if (perch?.active && (perch.feet[a] || perch.anchors.some((x) => x.arm === a))) continue;
      if (L.task?.[a] != null || L.breakArm === a || arm.valid === false) continue;
      this._marks(a, T, Sd);
      const surface = this._surface(arm, hasLook ? look : null);
      const kinds = kindsFor({ touched: T, sealed: Sd, S, surface: !!surface }, this.knobs);
      if (!kinds.length) continue;
      out.push({ arm: a, weight: armWeight(a, arm.frame.d, hasLook ? look : null, this.knobs), kinds, surface });
    }
    this._cands = out;
    return out;
  }

  /* Side 0 faces the suckers. ±1 are quarter turns in the root frame. */
  _roomiest(arm, j, sides) {
    const A = this.loco.arms, S = arm.n - 1, X = arm.X, D = arm.D, K = arm.SKp, m = Math.min(S, Math.round((j + S) / 2)) * 3, o = Math.min(S - 1, j) * 3, g = this._n;
    if (!A.sdf || !Number.isFinite(X[m] + K[o] + D[o])) return sides[0] * Math.PI / 2;
    A.sdf.unfocus?.();
    let best = sides[0], bd = -Infinity;
    for (const q of sides) {
      // D × SK gives a quarter turn toward root-frame v.
      const lx = D[o + 1] * K[o + 2] - D[o + 2] * K[o + 1], ly = D[o + 2] * K[o] - D[o] * K[o + 2], lz = D[o] * K[o + 1] - D[o + 1] * K[o];
      const wx = q === 0 ? K[o] : q * lx, wy = q === 0 ? K[o + 1] : q * ly, wz = q === 0 ? K[o + 2] : q * lz;
      const d = A.sdf.distance(X[m] + wx * ROOM, X[m + 1] + wy * ROOM, X[m + 2] + wz * ROOM, g) + (q === 0 ? ORAL_BIAS : 0);
      if (d > bd) { bd = d; best = q; }
    }
    return best * Math.PI / 2;
  }

  /* Write recent touches or active seals to T, and active seals to Sd. */
  _marks(a, T, Sd) {
    const L = this.loco, A = L.arms, S = A.S, at = this.touchAt, rod = A.rods?.[a]?.rod, since = L.time - this.knobs.clearFor;
    for (let j = 0; j < S; j++) { Sd[j] = rod?.sealed?.[j + 1] ? 1 : 0; T[j] = Sd[j] || at[a * S + j] > since ? 1 : 0; }
  }

  _surface(arm, look) {
    const A = this.loco.arms, F = arm.frame, k = this.knobs, d = this._p, g = this._n;
    if (!A.sdf) return null;
    d[0] = F.d[0] + (look ? look[0] : 0); d[1] = F.d[1] - 0.5 + (look ? look[1] : 0); d[2] = F.d[2] + (look ? look[2] : 0);
    const l = Math.hypot(d[0], d[1], d[2]);
    if (!(l > 1e-6)) return null;
    d[0] /= l; d[1] /= l; d[2] /= l;
    A.sdf.unfocus?.();
    for (let s = 0.1; s <= k.reachRange; ) {
      const x = F.p[0] + d[0] * s, y = F.p[1] + d[1] * s, z = F.p[2] + d[2] * s, h = A.sdf.distance(x, y, z, g);
      if (!Number.isFinite(h)) return null;
      if (h < 0.01) return [x + g[0] * (0.01 - h), y + g[1] * (0.01 - h), z + g[2] * (0.01 - h)];
      s += Math.max(0.005, h);
    }
    return null;
  }

  _start(a, kind, where) {
    const L = this.loco, A = L.arms, arm = A.arms[a], k = this.knobs, r = () => this.rng.next(), S = A.S;
    const cand = this._cands.find((c) => c.arm === a);
    if (!A.claim(a, 'attend')) return false;
    let ok = false, from = 0;
    const range = (x) => x[0] + (x[1] - x[0]) * r();
    if (kind === 'reach') {
      const F = arm.frame, P = cand.surface, d = this._p, sh = this._sh ??= new Float64Array(S * 2);
      d[0] = P[0] - F.p[0]; d[1] = P[1] - F.p[1]; d[2] = P[2] - F.p[2];
      const l = Math.hypot(d[0], d[1], d[2]);
      sh.fill(0);
      if (l > 1e-6) arm._aim(d[0] / l, d[1] / l, d[2] / l, k.reachAim, sh);
      ok = A.gesture(a, { type: 'reach', from: 0, dir: [F.cu, F.cv], shape: sh, rise: range(k.reachRise), hold: range(k.reachHold), fall: range(k.reachFall) }, k);
    } else {
      const F = arm.frame, T = this._T, Sd = this._Sd;
      this._marks(a, T, Sd);
      let last = -1;
      for (let j = S - 1; j >= 0; j--) if ((kind === 'resettle' ? Sd[j] : T[j])) { last = j; break; }
      from = last + 1;
      const j0 = kind === 'curl' ? Math.max(from, Math.ceil(k.curlFrom * S)) : Math.max(from, Math.round(S / 2));
      const turn = this._roomiest(arm, j0, kind === 'curl' ? [0, 1, -1] : [1, -1]);
      const dir = [F.cu * Math.cos(turn) - F.cv * Math.sin(turn), F.cu * Math.sin(turn) + F.cv * Math.cos(turn)];
      const spec = kind === 'curl' ? { type: 'curl', from, dir, rise: range(k.curlRise), hold: range(k.curlHold), fall: range(k.curlFall) }
        : kind === 'wave' ? { type: 'wave', from, dir, run: range(k.waveTime) }
          : { type: 'resettle', from, dir: [F.cu, F.cv], side: turn > 0 ? 1 : -1, step: range(k.resettleStep) };
      ok = A.gesture(a, spec, k);
    }
    if (!ok) { A.unclaim(a, 'attend'); return false; }
    const g = arm.goal, rec = { goal: g, kind, t0: L.time, from, hush: null, where };
    if (A.assigned && (A.assigned[a] === null || A.assigned[a]?.intent === 0)) {
      // Quiet suckers let seals peel before the gesture moves.
      rec.hush = { intent: 0 };
      A.assigned[a] = rec.hush;
    }
    this.live.set(a, rec);
    this.clock.started(a, L.time, where === 'perch' ? k.gapPerch : k.gap);
    this.counts.starts++; this.counts.kinds[kind]++; this.counts.byArm[a]++; this.counts.places[where]++;
    if (this.log.length < 2000) this.log.push({ a, kind, t: +L.time.toFixed(3), where, from, dur: g.dur != null ? +g.dur.toFixed(2) : null });
    return true;
  }

  _watch() {
    const L = this.loco, A = L.arms, S = A.S;
    for (const [a, rec] of this.live) {
      const arm = A.arms[a], g = rec.goal;
      if (arm.goal !== g) { this._end(a, rec, arm.goal ? 'taken' : 'done'); continue; }
      if (A.episodes?.[a]?.h && g.kind === 'gesture' && g.cut < 0) { cutGesture(g, g.k); rec.why = 'grip'; this.counts.cut++; continue; }
      // Enable sensing late in the rise and quiet the suckers before withdrawal.
      const feel = rec.kind === 'reach' && g.cut < 0 && g.t >= g.k.reachFeel * g.rise * g.stretch && g.t < (g.rise + g.hold) * g.stretch;
      if (rec.hush && feel && A.assigned[a] === rec.hush) A.assigned[a] = null;
      else if (rec.hush && !feel && A.assigned[a] === null) A.assigned[a] = rec.hush;
      if (g.kind !== 'gesture' || g.cut >= 0 || g.type === 'resettle' || g.type === 'reach') continue;
      // Cut on rock, sand, or toy contact. Ignore skin contact.
      const lo = g.type === 'curl' ? Math.max(g.from, Math.ceil(g.k.curlFrom * S)) : g.from;
      let hit = false;
      for (let j = lo; j < S && !hit; j++) { const t = A.touchKind[a * S + j]; if (t === 1 || t === 2) hit = true; }
      rec.hitT = hit && g.w >= g.k.cutFrom ? (rec.hitT ?? 0) + L._dt : 0;
      if (rec.hitT >= g.k.cutAfter) { cutGesture(g, g.k); rec.why = 'touch'; this.counts.cut++; }
    }
  }

  _stop(a, rec, why) {
    const arm = this.loco.arms.arms[a];
    if (arm.goal === rec.goal) { arm._lastKind = 'gesture'; arm.goal = null; }
    this.counts.stopped++;
    this._end(a, rec, why);
  }

  _end(a, rec, why) {
    const L = this.loco, A = L.arms;
    if (rec.hush && A.assigned?.[a] === rec.hush) A.assigned[a] = null;
    this.live.delete(a);
    this.clock.ended(a, L.time);
    this.counts.ends++;
    if (why === 'taken') this.counts.taken++;
    const e = this.log.findLast?.((x) => x.a === a && x.end === undefined);
    if (e) { e.end = why; e.endT = +(L.time - e.t).toFixed(2); if (rec.why) e.cut = rec.why; }
  }

  _stopAll(why) {
    for (const [a, rec] of [...this.live]) this._stop(a, rec, why);
    this.clock.clear();
    this.place = null;
  }

  describe() {
    if (!this.knobs.on) return 'off';
    const now = [...this.live].map(([a, r]) => `arm ${a} ${r.kind}`).join(', ');
    return `${this.place ?? 'busy'}${now ? `: ${now}` : ''}`;
  }
}

export function installLiving(loco, opts) {
  const living = new Living(loco, opts), k = living.knobs, loc = section('parked');
  loco.living = living;
  loc.add({
    name: 'Living motion',
    switch: 'gesture',
    on: () => !!k.on,
    label: () => `Living motion: ${k.on ? 'on' : 'off'}`,
    hint: 'Lets her make small gestures at rest or on a perch.',
    status: () => k.on ? living.describe() : 'off',
    run: () => { k.on = !k.on; },
  });
  loc.add({ type: 'range', name: 'A gesture every', values: [4, 8, 15, 30], get: () => k.gap, set: (v) => { k.gap = v; k.gapPerch = Math.max(2, v * 1.25); }, label: () => `A gesture every ${k.gap} s (${k.gapPerch} s on a perch)` });
  loc.add({ type: 'range', name: 'Calm at rest', values: [0, 0.5, 1], get: () => k.calm, set: (v) => { k.calm = v; }, label: () => `Calm at rest: ${k.calm ? `${k.calm}` : 'off'}` });
  loc.add({
    name: 'Drape at rest',
    switch: 'restdrape',
    on: () => !!k.drape,
    label: () => `Drape at rest: ${k.drape ? 'on' : 'off'}`,
    run: () => { k.drape = !k.drape; },
  });
  loc.add({ type: 'range', name: 'Gestures at once', values: [1, 2], get: () => k.max, set: (v) => { k.max = v; }, label: () => `Gestures at once: ${k.max}` });
  loc.add({ type: 'range', name: 'Tip curl depth', values: [0.5, 1, 1.5], get: () => k.curlTurns, set: (v) => { k.curlTurns = v; }, label: () => `Tip curl depth ${k.curlTurns} turns` });
  loc.add({ type: 'range', name: 'Gesture pace', values: [0.03, 0.06, 0.1], get: () => k.speed, set: (v) => { k.speed = v; }, label: () => `Gesture pace ${Math.round(k.speed * 100)} cm/s at the tip` });
  for (const kind of KINDS) loc.add({ name: `Gesture ${kind}`, label: () => `Gesture ${kind}: ${k.kinds[kind] > 0 ? 'on' : 'off'}`, run: () => { k.kinds[kind] = k.kinds[kind] > 0 ? 0 : 1; } });
  return living;
}
