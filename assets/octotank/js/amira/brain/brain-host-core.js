import { EYE } from '../body/mantle-core.js';
import { eyeTurn } from '../attention.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';

/* THREE-free helpers for brain-host.js: clock, sight, fail tally, and effort. */

export const HOST_KNOBS = {
  sightEvery: 0.25,     // s
  fov: 1.6,             // rad per eye from resting aim (flat)
  juliaReach: 0.8,      // m
  juliaLeave: 1,        // m
  brisk: 0.2,           // m/s for moving = 1
  movedBy: 0.05,        // m; mirrors ATTEND_KNOBS.movedBy
  denReach: 0.25,       // m, flat radius
  effortSpeed: 0.19,    // m/s; mirrors speedHurried in locomotion-core.js
  effortTau: 1,         // s
  breath: true,
  breathTau: 1.5,       // s
  reachFor: ['inspect', 'play'],
  glance: true,
  act: true,
  keep: true,
  keepR: 0.4,           // m, flat den-item entry radius
  keepOut: 0.5,         // m, hysteresis exit radius
  keepY: 0.15,          // m, max y for den-item
  carryMax: 0.7,        // N in water
  carrySize: 0.1,       // m, max carry extent
  legible: true,
  restBreath: true,
  sleepBreath: 0.75,    // fraction of resting breathRate asleep
  startFun: 0.75,       // initial fun on page; brain core starts at 0.5
  zoom: true,
  feel: true,
};

// 2026-11-02 19:00 EST
export const EVENING_MS = Date.UTC(2026, 10, 3, 0, 0);

export function eveningEpoch(seed = 1) {
  return EVENING_MS + Math.floor(createRng(deriveSeed(seed, 7101)).next() * 1800) * 1000;
}

export class SimClock {
  constructor(epoch) {
    this.epoch = this.ms = epoch;
    this.ticks = 0;
  }

  tick() {
    this.ms = this.epoch + ++this.ticks * 1000 / 60;
    return this.ms;
  }

  away(epoch) {
    this.epoch = this.ms = Math.max(epoch, this.ms);
    this.ticks = 0;
  }
}

/* Eye indices seeing p within fov (rad, flat), nearest resting aim first. */
export function eyesOn(yaw, eyes, p, ahead, fov, out = []) {
  out.length = 0;
  const l = Math.abs(eyeTurn(yaw, EYE.left, eyes[EYE.left], p, ahead)), r = Math.abs(eyeTurn(yaw, EYE.right, eyes[EYE.right], p, ahead));
  if (l <= fov) out.push(EYE.left);
  if (r <= fov) { if (out.length && r < l) out.unshift(EYE.right); else out.push(EYE.right); }
  return out;
}

export class SightMemory {
  constructor(k = HOST_KNOBS) { this.k = k; this.m = new Map(); this._out = { moving: 0, changed: false }; }

  update(id, p, t) {
    let s = this.m.get(id);
    if (!s) { s = { p: [p[0], p[1], p[2]], at: t, ref: null, speed: 0 }; this.m.set(id, s); }
    const dt = t - s.at;
    if (dt > 0) { s.speed = Math.hypot(p[0] - s.p[0], p[1] - s.p[1], p[2] - s.p[2]) / dt; s.p[0] = p[0]; s.p[1] = p[1]; s.p[2] = p[2]; s.at = t; }
    return s;
  }

  /* { moving: 0–1, changed }; reuses one object across calls. */
  seen(id, p, t) {
    const s = this.update(id, p, t), k = this.k, o = this._out;
    s.ref ??= [p[0], p[1], p[2]];
    o.changed = Math.hypot(p[0] - s.ref[0], p[1] - s.ref[1], p[2] - s.ref[2]) > k.movedBy;
    o.moving = Math.min(1, s.speed / k.brisk);
    return o;
  }

  noticed(id) {
    const s = this.m.get(id);
    if (!s) return;
    if (s.ref) { s.ref[0] = s.p[0]; s.ref[1] = s.p[1]; s.ref[2] = s.p[2]; } else s.ref = [s.p[0], s.p[1], s.p[2]];
  }

  forget(id) { this.m.delete(id); }
}

/* 0–1 */
export const effortOf = (speed, k = HOST_KNOBS) => (Number.isFinite(speed) && speed > 0 ? Math.min(1, speed / k.effortSpeed) : 0);

export const follow = (v, target, dt, tau) => (tau > 0 ? v + (target - v) * (1 - Math.exp(-dt / tau)) : target);

export const restsIn = (goal, denId) => !!goal && goal.phase === 'go' && goal.kind === 'rest' && goal.target === denId;

/* Newest bowl [x, z] within reach of site, else site. */
export function denCenter(site, bowls, reach) {
  for (const b of bowls ?? []) if (Math.hypot(b[0] - site[0], b[1] - site[1]) <= reach) return b;
  return site;
}

export function lookMode({ urgent = false, target = false, looked = false, changed = false } = {}, k = HOST_KNOBS) {
  return !k.glance || urgent || target || !looked || changed ? 'attend' : 'glance';
}

export const RECORD_RING = 64;   // mirrors RECORD_SIZE in arm-records.js

/* Tallies blocked move-ons as goal tactic failures, ignoring reflex recoils. */
export class FailTally {
  constructor(n) {
    this.read = new Float64Array(n);
    this.seq = new Float64Array(n); this.count = new Float64Array(n);
    this.goal = 0; this.failed = 0;
    this.arms = new Set();
    this.was = new Array(n).fill(null); this.wasRecoil = new Array(n).fill(false);
    this._goal = null; this._reaching = null; this._recoiling = null; this._marked = null;
    this._onEvent = (a, e, times) => {
      const g = this._goal;
      if (!g?.target || e.kind !== 'moveOn' || e.text !== 'blocked' || this.wasRecoil[a] || this._recoiling[a]) return;
      if ((this.was[a] ?? this._reaching[a]) === g.target) { this.failed += times; this.arms.add(a); }
      // Point reaches (swipes) sit out without incrementing failed.
      else if (this._marked?.[a] === g.target) this.arms.add(a);
    };
  }

  // Calls fn(arm, event, times) with the new occurrence count, including repeats folded into an existing entry.
  scan(records, fn) {
    const S = RECORD_RING;
    for (let a = 0; a < this.read.length; a++) {
      const R = records.ring[a], w = records.written[a], from = this.read[a];
      if (!R) continue;
      if (from > 0 && w - from < S) {
        const e = R[(from - 1) % S];
        if (e.seq === this.seq[a] && e.count > this.count[a]) fn(a, e, e.count - this.count[a]);
      }
      for (let i = Math.max(from, w - S); i < w; i++) fn(a, R[i % S], R[i % S].count);
      this.read[a] = w;
      if (w > 0) { const e = R[(w - 1) % S]; this.seq[a] = e.seq; this.count[a] = e.count; }
    }
  }

  /* Returns failed count; caches previous reaching/recoiling since moveOn clears active reaches. */
  update(records, goal, reaching, recoiling, marked = null) {
    if ((goal?.id ?? 0) !== this.goal) { this.goal = goal?.id ?? 0; this.failed = 0; this.arms.clear(); }
    this._goal = goal; this._reaching = reaching; this._recoiling = recoiling; this._marked = marked;
    this.scan(records, this._onEvent);
    for (let a = 0; a < this.was.length; a++) { this.was[a] = reaching[a] ?? null; this.wasRecoil[a] = !!recoiling[a]; }
    return this.failed;
  }
}
