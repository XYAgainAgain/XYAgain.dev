import { EYE } from '../body/mantle-core.js';
import { eyeTurn } from '../attention.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';

/* The brain host's THREE-free half: the clock, what her eyes can see, the arm records as failed tactics, effort, and
   which looks turn her. The host (brain-host.js) feeds the Brain facade with these and reads it back. */

export const HOST_KNOBS = {
  sightEvery: 0.25,     // s between sightings, the brain's sensory tick
  fov: 1.6,             // rad either side of each eye's resting aim, flat; together they leave a blind wedge behind her
  brisk: 0.2,           // m/s a thing moves at to read as brisk movement (1)
  movedBy: 0.05,        // m from where she last looked at or touched a thing that reads as changed; mirrors ATTEND_KNOBS.movedBy
  denReach: 0.25,       // m flat from the den's center that is in her den
  effortSpeed: 0.19,    // m/s of travel that reads as full effort; mirrors speedHurried in locomotion-core.js
  effortTau: 1,         // s her effort reading settles over
  breath: true,         // her breath follows the brain; off, the mantle's breath knobs are left as they are
  breathTau: 1.5,       // s the mantle's breath knobs take to follow the brain
  reachFor: ['inspect', 'play'],   // goal kinds whose target, looked at and in reach, gets one testing touch
  glance: true,         // a look at a familiar, unmoved thing moves the eye alone, never her body
  act: true,            // the coordinator turns her goals into trips and arm work; off, wander picks her trips
  keep: true,           // favorites and collecting: measured handling outcomes, carrying a favorite home, the collection
  keepR: 0.4,           // m flat from the den's center inside which a toy lies at her den; wider than denReach, the bowl itself
  keepOut: 0.5,         // m it must get past to leave the den again
  keepY: 0.15,          // m above the floor a toy at her den may lie
  carryMax: 0.7,        // N in water a toy she carries may weigh; the limit the ball scenario uses
  carrySize: 0.1,       // m, the longest toy she carries; a stow holds it out along her arm, not in her web
  legible: true,        // ?legible=0 turns off simClock, restBreath, startFun, organicRetry, zoom, feel, and the coordinator's LEGIBLE_OFF knobs
  simClock: true,       // on the page, brain time runs with the physics; off, it is the wall clock
  restBreath: true,     // resting, her breath falls to the resting rate whatever her mood, and slower asleep
  sleepBreath: 0.75,    // of the resting rate asleep
  startFun: 0.75,       // fun on a fresh page; the brain's own start (0.5) stays for the census
  zoom: true,           // ?zoom=0: no zoomies, and swims cost her no energy
  feel: true,           // ?feel=0: inspect and play lift on a fingertip grip, with no feeling wrap first
};

// 19:00 EST on 2026-11-02, an Eastern evening in standard time.
export const EVENING_MS = Date.UTC(2026, 10, 3, 0, 0);

/* Epoch ms for the brain at sim time t s: the wall clock on the page, else the fixed evening plus a seeded offset under
   half an hour, so a seeded headless run repeats exactly. */
export function brainClock({ real = false, seed = 1, now = () => Date.now() } = {}) {
  if (real) return () => now();
  const start = EVENING_MS + Math.floor(createRng(deriveSeed(seed, 7101)).next() * 1800) * 1000;
  return (t) => start + t * 1000;
}

/* The page's brain time in epoch ms: sim seconds from the wall clock at load, so her goals get the body time they run
   through on a slow machine; a wall gap past pauseMs between ticks (a hidden tab) passes in full, as time away. */
export class SimClock {
  constructor(now = () => Date.now(), pauseMs = 2000) { this.now = now; this.pauseMs = pauseMs; this.wall = now(); this.ms = this.wall; this.paused = false; }

  tick(dt) {
    const w = this.now(), gap = w - this.wall;
    this.wall = w;
    this.paused = gap > this.pauseMs;
    this.ms += this.paused ? gap : dt * 1000;
    return this.ms;
  }

  get skew() { return this.wall - this.ms; }
}

/* The eyes that see point p, nearest its resting aim first: each covers fov rad either side of it, flat. */
export function eyesOn(yaw, eyes, p, ahead, fov, out = []) {
  out.length = 0;
  const l = Math.abs(eyeTurn(yaw, EYE.left, eyes[EYE.left], p, ahead)), r = Math.abs(eyeTurn(yaw, EYE.right, eyes[EYE.right], p, ahead));
  if (l <= fov) out.push(EYE.left);
  if (r <= fov) { if (out.length && r < l) out.unshift(EYE.right); else out.push(EYE.right); }
  return out;
}

/* Per thing: how briskly it moves between sightings, and whether it has shifted from where she last looked at or
   touched it (the first sighting sets that place). */
export class SightMemory {
  constructor(k = HOST_KNOBS) { this.k = k; this.m = new Map(); this._out = { moving: 0, changed: false }; }

  update(id, p, t) {
    let s = this.m.get(id);
    if (!s) { s = { p: [p[0], p[1], p[2]], at: t, ref: null, speed: 0 }; this.m.set(id, s); }
    const dt = t - s.at;
    if (dt > 0) { s.speed = Math.hypot(p[0] - s.p[0], p[1] - s.p[1], p[2] - s.p[2]) / dt; s.p[0] = p[0]; s.p[1] = p[1]; s.p[2] = p[2]; s.at = t; }
    return s;
  }

  /* One visible sighting: { moving 0–1, changed }, one object rewritten each call. */
  seen(id, p, t) {
    const s = this.update(id, p, t), k = this.k, o = this._out;
    s.ref ??= [p[0], p[1], p[2]];
    o.changed = Math.hypot(p[0] - s.ref[0], p[1] - s.ref[1], p[2] - s.ref[2]) > k.movedBy;
    o.moving = Math.min(1, s.speed / k.brisk);
    return o;
  }

  /* She has looked at or touched it: what changes next is measured from here. */
  noticed(id) {
    const s = this.m.get(id);
    if (!s) return;
    if (s.ref) { s.ref[0] = s.p[0]; s.ref[1] = s.p[1]; s.ref[2] = s.p[2]; } else s.ref = [s.p[0], s.p[1], s.p[2]];
  }

  forget(id) { this.m.delete(id); }
}

/* Body work 0–1 from her travel speed. */
export const effortOf = (speed, k = HOST_KNOBS) => (Number.isFinite(speed) && speed > 0 ? Math.min(1, speed / k.effortSpeed) : 0);

/* An exponential follow over tau s, so one tick can't jump the value. */
export const follow = (v, target, dt, tau) => (tau > 0 ? v + (target - v) * (1 - Math.exp(-dt / tau)) : target);

export const restsIn = (goal, denId) => !!goal && goal.phase === 'go' && goal.kind === 'rest' && goal.target === denId;

/* The newest bowl within reach of the site (bowls newest first, [x, z]), else the site. */
export function denCenter(site, bowls, reach) {
  for (const b of bowls ?? []) if (Math.hypot(b[0] - site[0], b[1] - site[1]) <= reach) return b;
  return site;
}

/* How the body answers the brain's look: 'attend' (eye-led, turning her if need be) for a thing she has never held a
   look on, a changed one, an urgent one, or her goal's target; 'glance' (the eye alone) for the rest, when glances are on. */
export function lookMode({ urgent = false, target = false, looked = false, changed = false } = {}, k = HOST_KNOBS) {
  return !k.glance || urgent || target || !looked || changed ? 'attend' : 'glance';
}

export const RECORD_RING = 64;   // mirrors RECORD_SIZE in arm-records.js

/* The arm records as the brain's own episode record: a blocked reach that moves on after its side-step is one failed
   tactic on the goal whose target that arm was reaching for; one during a reflex is a pause and never counts. */
export class FailTally {
  constructor(n) {
    this.read = new Float64Array(n);   // events each arm had logged at the last scan
    this.seq = new Float64Array(n); this.count = new Float64Array(n);   // the newest event at that scan, which a repeat folds into
    this.goal = 0; this.failed = 0;
    this.arms = new Set();             // arms blocked on this goal's target since the coordinator last took them
    this.was = new Array(n).fill(null); this.wasRecoil = new Array(n).fill(false);
    this._goal = null; this._reaching = null; this._recoiling = null; this._marked = null;
    this._onEvent = (a, e, times) => {
      const g = this._goal;
      if (!g?.target || e.kind !== 'moveOn' || e.text !== 'blocked' || this.wasRecoil[a] || this._recoiling[a]) return;
      if ((this.was[a] ?? this._reaching[a]) === g.target) { this.failed += times; this.arms.add(a); }
      // A point reach the goal's step sent (a swipe) tracks no toy: its arm sits out, and the count stays the toy reaches'.
      else if (this._marked?.[a] === g.target) this.arms.add(a);
    };
  }

  /* Every event new since the last call, with how many times it happened since: fn(arm, event, times). */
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

  /* The goal's failed tactics. goal { id, target } or null; per arm, the thing id it reaches for, its reflex, and (marked,
     optional) the thing its goal's step sent it to. A move-on clears the reach it ends, so the last call's say wins. */
  update(records, goal, reaching, recoiling, marked = null) {
    if ((goal?.id ?? 0) !== this.goal) { this.goal = goal?.id ?? 0; this.failed = 0; this.arms.clear(); }
    this._goal = goal; this._reaching = reaching; this._recoiling = recoiling; this._marked = marked;
    this.scan(records, this._onEvent);
    for (let a = 0; a < this.was.length; a++) { this.was[a] = reaching[a] ?? null; this.wasRecoil[a] = !!recoiling[a]; }
    return this.failed;
  }
}
