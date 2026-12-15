
import { Reflex, REFLEX_KNOBS, StingLatch, LATCH_KNOBS } from './reflex-core.js';
import { tasteRule, severityOf } from './sucker-core.js';
import { makeSdfWorld } from './arm-core.js';
import { claimWins, supportDist } from '../locomotion/loco-carry-core.js';

export const ARM_REFLEX_KNOBS = {
  on: true,
  noGrasp: true,         // False blocks seals only at the touched patch.
  keepModes: ['squeeze', 'pull'],   // Locomotion stroke modes that keep ownership through recoil.
  pauseReach: true,
  headOn: 0.7,           // Absolute normal/segment cosine. At 1, use the original normal.
  avoidMax: 1.5,         // s before release if contact persists
  resumeWithin: 8,       // s before a stashed reach expires
  resumeAmp: 0.6,        // fraction of normal reach amplitude
  resumeSpeed: 0.7,
  resumeTip: true,
  keepOut: 0.08,         // m beyond the hazard
};

/* Mutates out along the ray from c. pad is in m. */
export function pushOut(out, c, q, kind, size, pad, tmp = [0, 0, 0], d = [0, 0, 0]) {
  d[0] = out[0] - c[0]; d[1] = out[1] - c[1]; d[2] = out[2] - c[2];
  const l = Math.hypot(d[0], d[1], d[2]);
  if (l > 1e-9) { d[0] /= l; d[1] /= l; d[2] /= l; } else { d[0] = 0; d[1] = 1; d[2] = 0; }
  const R = supportDist(kind, size, q, d, tmp) + pad;
  if (Number.isFinite(R) && l < R) { out[0] = c[0] + d[0] * R; out[1] = c[1] + d[1] * R; out[2] = c[2] + d[2] * R; }
  return out;
}

export class ArmReflexes {
  constructor(arms) {
    this.arms = arms;
    const n = arms.arms.length;
    // Share one live knob object with every reflex and the panel.
    this.knobs = { ...REFLEX_KNOBS, ...ARM_REFLEX_KNOBS };
    this.rx = Array.from({ length: n }, () => new Reflex(this.knobs));
    this.state = new Array(n).fill('calm');
    this.touches = Array.from({ length: n }, () => []);
    this.mine = new Array(n).fill(null);
    this.stash = new Array(n).fill(null);
    this.entry = new Array(n).fill(null);
    this.live = new Uint8Array(n);
    this.released = new Uint8Array(n);        // An empty goal after reflex release permits resuming the stashed reach.
    this.paused = new Array(n).fill(null);
    this.until = new Float64Array(n);
    this.counts = { recoils: 0, extends: 0, mild: 0, kept: 0, misses: 0, resumes: 0, leaves: 0, releases: 0, latches: 0 };
    this._recoils = new Map();
    this._opts = {};
    this._q = [0, 0, 0, 1]; this._c = [0, 0, 0]; this._t = [0, 0, 0]; this._d = [0, 0, 0];
    this._was = this.knobs.on;
    this.latchKnobs = { ...LATCH_KNOBS };
    this.latch = new StingLatch(this.latchKnobs);
    this.berths = [];
    this._latched = [];
    this._b3 = [0, 0, 0];
  }

  latched(entry) { return this.latch.latched(entry); }

  /* Writes the normal to out on penetration. */
  berth(x, y, z, r, out) {
    let best = 0;
    for (let i = 0; i < this.berths.length; i++) {
      const b = this.berths[i], R = this.latch.berth(b.entry);
      if (!(R > 0)) continue;
      const pen = b.w.collide(x, y, z, r + R, this._b3);
      if (pen > best) { best = pen; out[0] = this._b3[0]; out[1] = this._b3[1]; out[2] = this._b3[2]; }
    }
    return best;
  }

  _sting(a, entry) {
    if (!this.latch.sting(entry, this.arms.time)) return;
    this.counts.latches++;
    this.arms.records.note(a, 'latch', entry);
  }

  _latchTick() {
    const A = this.arms, B = this.berths;
    this.latch.tick(A.time);
    const L = this.latch.list(this._latched);
    for (let i = B.length - 1; i >= 0; i--) if (!L.includes(B[i].entry)) B.splice(i, 1);
    for (const e of L) {
      if (!e?.body || B.some((b) => b.entry === e)) continue;
      const prim = e.kind === 'box' ? { type: 'box', h: e.size } : e.kind === 'sphere' ? { type: 'sphere', r: e.size[0] } : { type: 'capsule', hh: e.size[0], r: e.size[1] };
      B.push({ entry: e, w: makeSdfWorld([prim], { fixed: 0 }) });
    }
  }

  /* Arms.tick poses berths before contact. */
  poseBerths() {
    const c = this._c, q = this._q;
    for (const b of this.berths) {
      const p = b.entry.body.GetPosition(), r = b.entry.body.GetRotation();
      c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
      b.w.move(0, c, q);
    }
  }

  /* Run after tasting and before the suckers act. New goals apply on the next tick. */
  tick(dt) {
    const A = this.arms, k = this.knobs;
    if (!k.on) { if (this._was) this._off(); this._was = false; return; }
    this._was = true;
    this._latchTick();
    const S = A.S, TK = A.touchKind, TE = A.touchEntry, TT = A.touchTaste, TP = A.touchP, TN = A.touchN, sk = A.suckerKnobs;
    for (let a = 0; a < this.rx.length; a++) {
      const list = this.touches[a];
      let c = 0;
      for (let j = 0; j < S; j++) {
        const q = a * S + j;
        if (TK[q] !== 2 || !TE[q] || !this._noxious(TT[q])) continue;
        const o = list[c++] ??= { entry: null, severity: 0, seg: 0, point: [0, 0, 0], normal: [0, 0, 0] };
        o.entry = TE[q]; o.severity = severityOf(TE[q], sk); o.seg = j;
        for (let i = 0; i < 3; i++) { o.point[i] = TP[q * 3 + i]; o.normal[i] = TN[q * 3 + i]; }
      }
      const out = this.rx[a].sense(list, dt, c);
      for (let i = 0; i < out.length; i++) this._act(a, out[i]);
      if (this.live[a] || this.paused[a] || this.mine[a]) this._upkeep(a, dt);
      this.state[a] = this.rx[a].state;
    }
  }

  keepOut(a, out) {
    const A = this.arms, arm = A.arms[a], g = arm.goal, e = g?.keepOut?.entry, b = e?.body;
    if (!b) return out;
    const p = b.GetPosition(), r = b.GetRotation(), c = this._c, q = this._q, B = A.bodies[a];
    c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
    const rad = B.rad[g.tip ? B.n - 1 : arm.gripAt] ?? 0;
    return pushOut(out, c, q, e.kind, e.size, g.keepOut.margin + rad, this._t, this._d);
  }

  _noxious(taste) {
    let r = this._recoils.get(taste);
    if (r === undefined) this._recoils.set(taste, r = !!tasteRule(taste, this.arms.suckerKnobs).recoil);
    return r;
  }

  _act(a, tr) {
    const A = this.arms, t = tr.touch;
    if (t && tr.ignore > 0) A.ignore[a].set(t.entry, Math.max(A.ignore[a].get(t.entry) ?? 0, A.time + tr.ignore));
    if (tr.type === 'recoil') this._recoil(a, t, tr.duration);
    else if (tr.type === 'extend') this._extend(a, tr);
    else if (tr.type === 'mild') this._mild(a, tr);
    else if (tr.type === 'calm') this._calm(a);
    else A.records.note(a, tr.type, this.entry[a] ?? '');
  }

  /* A grip or a held request that asks to flinch can yield to the reflex. */
  _keeper(a) {
    const A = this.arms, g = A.arms[a].goal, owner = A.owner[a];
    if (A.lead) return 'lead';
    const sm = g?.loco?.strokeMode?.[a];
    if (sm && this.knobs.keepModes?.includes(sm.name) && (sm.name === 'pull' ? sm.steep : sm.active !== false)) return sm.name;
    const handling = owner === 'held' && (A.episodes[a]?.h || !!g?.request?.flinch);
    return claimWins(owner, 'reflex') || handling ? null : owner;
  }

  /* Exclude a second sting on a cautious reach to prevent repeated retries. */
  _stashOf(a, g) {
    if ((g.kind !== 'reach' && g.kind !== 'hold') || g.loco || !g.target || g.keepOut) return null;
    const A = this.arms, w = A.blocked?.watch[a], side = w?.phase === 1 && w.goal === g;
    // Stash the original target and hold time during a blocked side-step.
    return { toy: A.track[a], target: (side ? w.orig : g.target).slice(0, 3), face: g.face ? g.face.slice(0, 3) : null, tip: !!g.tip, hold: side ? w.hold0 : g.hold, cFix: g.cFix ?? null, owner: A.owner[a], request: g.request ?? null, t: A.time };
  }

  _recoil(a, touch, duration) {
    const A = this.arms, arm = A.arms[a], rec = A.records;
    this.entry[a] = touch.entry;
    const by = this._keeper(a);
    if (by) { this.counts.kept++; rec.note(a, 'kept', by); return false; }
    const g0 = arm.goal, stash = !g0 || g0 === this.mine[a] ? this.stash[a] : this._stashOf(a, g0);
    // End the grip before setting the recoil because a stowed fetch clears the goal.
    if (A.episodes[a]) A._end(a, true, 'reflex');
    const g = arm.recoil(this._aimed(a, touch), this._optsFor(duration));
    if (!g) { this.counts.misses++; rec.note(a, 'miss', touch.entry); return false; }
    this.stash[a] = stash; this.mine[a] = g; this.live[a] = 1; this.released[a] = 0; this.paused[a] = null;
    A.track[a] = null;
    A.owner[a] = 'reflex';
    this._refr(a, touch.entry, duration);
    this.counts.recoils++;
    rec.note(a, 'recoil', touch.entry);
    this._sting(a, touch.entry);
    return true;
  }

  /* Preserve the sensed touch record. A zero normal selects makeRecoil's sucker-side fallback. */
  _aimed(a, touch) {
    const k = this.knobs, n = touch.normal, X = this.arms.bodies[a].X, o = touch.seg * 3;
    if (!(k.headOn < 1) || !n || !(touch.seg >= 0)) return touch;
    let dx = X[o + 3] - X[o], dy = X[o + 4] - X[o + 1], dz = X[o + 5] - X[o + 2];
    const dl = Math.hypot(dx, dy, dz), nl = Math.hypot(n[0], n[1], n[2]);
    if (!(dl > 1e-9) || !(nl > 1e-9)) return touch;
    dx /= dl; dy /= dl; dz /= dl;
    const c = (n[0] * dx + n[1] * dy + n[2] * dz) / nl;
    if (!(Math.abs(c) > k.headOn)) return touch;
    const a2 = this._aimTouch ??= { ...touch, normal: [0, 0, 0] }, m = a2.normal;
    Object.assign(a2, touch, { normal: m });
    m[0] = n[0] / nl - c * dx; m[1] = n[1] / nl - c * dy; m[2] = n[2] / nl - c * dz;
    if (Math.hypot(m[0], m[1], m[2]) < Math.sqrt(1 - k.headOn * k.headOn) * 0.5) m[0] = m[1] = m[2] = 0;
    return a2;
  }

  _optsFor(duration) {
    const o = Object.assign(this._opts, this.knobs);
    o.duration = duration; o.hold = Infinity;
    return o;
  }

  _extend(a, tr) {
    const A = this.arms, arm = A.arms[a], g = arm.goal, t = tr.touch;
    if (!this.live[a] || g !== this.mine[a] || g?.kind !== 'recoil') return this._recoil(a, t, tr.duration);
    this.counts.extends++;
    const g2 = tr.stronger ? arm.recoil(this._aimed(a, t), this._optsFor(tr.duration)) : null;
    if (g2) { this.mine[a] = g2; this.entry[a] = t.entry; } else g.duration = Math.max(g.duration, g.t + tr.duration);
    this._refr(a, t.entry, tr.duration);
    A.records.note(a, 'extend', t.entry);
    this._sting(a, t.entry);
  }

  _mild(a, tr) {
    const A = this.arms, arm = A.arms[a], g = arm.goal, k = this.knobs;
    this.counts.mild++;
    if (!this.live[a]) this.entry[a] = tr.touch.entry;
    A.records.note(a, 'mild', tr.touch.entry);
    if (this.live[a] || this._keeper(a)) return;
    const until = A.time + tr.hold;
    if (g && (g.kind === 'reach' || g.kind === 'hold')) {
      if (k.pauseReach) { this.until[a] = this.paused[a] === g ? Math.max(this.until[a], until) : until; this.paused[a] = g; }
    } else if (!g) {
      arm.still(); this.mine[a] = arm.goal; A.owner[a] = 'reflex'; this.until[a] = until;
    } else if (g === this.mine[a] && g.kind === 'still') this.until[a] = Math.max(this.until[a], until);
  }

  _calm(a) {
    const A = this.arms, arm = A.arms[a], k = this.knobs, st = this.stash[a], e = this.entry[a];
    A.records.note(a, 'calm', e ?? '');
    if (this.live[a]) {
      const g = arm.goal, own = g ? g === this.mine[a] : this.released[a];
      if (own && !(st && A.time - st.t <= k.resumeWithin && this._resume(a, st, e))) {
        if (g) arm._letGo(false);
        if (A.owner[a] === 'reflex') A.owner[a] = 'idle';
        this.counts.leaves++;
      }
    }
    this.live[a] = 0; this.released[a] = 0; this.stash[a] = null; this.entry[a] = null;
    if (this.mine[a]?.kind === 'recoil') this.mine[a] = null;
  }

  _resume(a, st, e) {
    const A = this.arms, arm = A.arms[a], k = this.knobs, ak = arm.knobs;
    const opts = { amplitude: ak.reachAmplitude * k.resumeAmp, speed: ak.reachSpeed * k.resumeSpeed, hold: st.hold, tip: st.tip || !!k.resumeTip };
    if (st.cFix != null && !opts.tip) opts.contactArc = st.cFix / arm.length;
    if (!st.toy && st.face) opts.face = st.face;
    if (!(st.toy ? A._reachToy(a, st.toy, opts) : A._reach(a, st.target, opts))) return false;
    const g = arm.goal;
    // Tracked toy targets reapply keep-out each tick in _toyTarget.
    if (e?.body) { g.keepOut = { entry: e, margin: k.keepOut }; if (st.toy) A._toyTarget(a, st.toy, g.target); else this.keepOut(a, g.target); }
    if (st.request) g.request = st.request;
    A.owner[a] = st.owner === 'held' || st.owner === 'reflex' ? 'idle' : st.owner;
    this.counts.resumes++;
    A.records.note(a, 'resume', st.toy ?? 'point');
    return true;
  }

  /* Suppress resealing at the touched patch so a new episode cannot replace the recoil. */
  _refr(a, entry, duration) {
    const A = this.arms, S = A.S, R = A.refr, until = A.time + duration;
    for (let j = 0; j < S; j++) { const q = a * S + j; if (A.touchKind[q] === 2 && A.touchEntry[q] === entry && R[q] < until) R[q] = until; }
  }

  _upkeep(a, dt) {
    const A = this.arms, arm = A.arms[a], k = this.knobs, g = arm.goal, rx = this.rx[a], now = A.time;
    const p = this.paused[a];
    // Subtract dt because the arm step advances the clock before reflex upkeep.
    if (p) {
      if (g !== p || !(now < this.until[a])) this.paused[a] = null;
      else if (p.kind === 'reach') p.t = Math.max(0, p.t - dt);
      else if (p.kind === 'hold') p.ht = Math.max(0, p.ht - dt);
    }
    const m = this.mine[a];
    if (m?.kind === 'still') {
      if (g !== m) this.mine[a] = null;
      else if (now >= this.until[a]) { arm._letGo(false); if (A.owner[a] === 'reflex') A.owner[a] = 'idle'; this.mine[a] = null; }
    }
    if (!this.live[a]) return;
    if (g !== m && !(this.released[a] && !g)) { this.live[a] = 0; this.released[a] = 0; this.stash[a] = null; this.mine[a] = null; return; }
    if (m?.kind === 'recoil' && g === m && rx.state === 'avoiding' && rx.time - rx.since >= k.avoidMax) {
      arm._letGo(false);
      this.released[a] = 1;
      if (A.owner[a] === 'reflex') A.owner[a] = 'idle';
      this.counts.releases++;
      A.records.note(a, 'letGo', this.entry[a] ?? '');
    }
    if (k.noGrasp) { const S = A.S, R = A.refr, until = now + dt; for (let q = a * S; q < a * S + S; q++) if (R[q] < until) R[q] = until; }
  }

  _off() {
    const A = this.arms;
    for (let a = 0; a < this.rx.length; a++) {
      const arm = A.arms[a];
      if (this.mine[a] && arm.goal === this.mine[a]) { arm._letGo(false); if (A.owner[a] === 'reflex') A.owner[a] = 'idle'; }
      this.rx[a].reset();
      this.mine[a] = null; this.stash[a] = null; this.entry[a] = null; this.paused[a] = null;
      this.live[a] = 0; this.released[a] = 0;
      this.state[a] = 'calm';
    }
    this.resetLatch();
  }

  resetLatch() { this.latch.reset(); this.berths.length = 0; }
}
