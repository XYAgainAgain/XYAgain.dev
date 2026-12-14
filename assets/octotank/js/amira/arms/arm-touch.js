import { bodyRadius, facing, focusChain } from './arm-core.js';
import { layoutSuckers, tasteGrip, tasteSalience, isDiscovery, thingOf, severityOf, SEAL_NONE, SEAL_WORK, SEAL_HARD } from './sucker-core.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

/* Each segment's touch: whatever its sucker side lies against within touchGap (the furniture, a loose thing, her
   skin, or another arm) and that thing's taste. */
export function _touches() {
  const arms = this.arms, S = this.S, sk = this.suckerKnobs, C = this.contact, gap = sk.touchGap, fc = sk.faceCos;
  const w = this.knobs.looseContact ? this.allSdf : this.sdf, nrm = this._f3, nb = this._v3, bs = this.knobs.bodySkip;
  const TK = this.touchKind, TP = this.touchP, TN = this.touchN;
  for (let a = 0; a < arms.length; a++) {
    const arm = this.bodies[a], X = arm.X;
    if (arm.valid === false) { TK.fill(0, a * S, a * S + S); continue; }
    focusChain(arm, w, this.knobs.focusPad);
    for (let j = 0; j < S; j++) {
      const g = a * S + j, p = j * 3;
      const dx = X[p + 3] - X[p], dy = X[p + 4] - X[p + 1], dz = X[p + 5] - X[p + 2];
      const mx = X[p] + dx / 2, my = X[p + 1] + dy / 2, mz = X[p + 2] + dz / 2, rm = (arm.rad[j] + arm.rad[j + 1]) / 2;
      let kind = 0, best = fc, entry = null, taste = null, d = 0, prim = -1;
      const pen = w.collide(mx, my, mz, rm + gap, nrm);
      if (pen > 0) {
        const f = facing(arm.SK, j, dx, dy, dz, -nrm[0], -nrm[1], -nrm[2]);
        if (f > best) {
          const hi = prim = w.hit;
          best = f; d = rm + gap - pen;
          if (hi >= this._looseAt) { kind = 2; entry = this.loose[hi - this._looseAt]; } else { kind = 1; entry = this.primEntry[hi] ?? null; }
          taste = entry ? (entry.taste ?? entry.tag) : 'wall';
          TN[g * 3] = nrm[0]; TN[g * 3 + 1] = nrm[1]; TN[g * 3 + 2] = nrm[2];
        }
      }
      // The first few points grow out of her skin; past them, lying on her is touching her.
      if (j + 1 >= bs) {
        const pb = this.body.collide(mx, my, mz, bodyRadius(rm, j + 0.5, bs) + gap, nb);
        if (pb > 0) {
          const f = facing(arm.SK, j, dx, dy, dz, -nb[0], -nb[1], -nb[2]);
          if (f > best) { best = f; kind = 3; entry = null; taste = 'self'; d = rm + gap - pb; prim = -1; TN[g * 3] = nb[0]; TN[g * 3 + 1] = nb[1]; TN[g * 3 + 2] = nb[2]; }
        }
      }
      if (!kind && C.touch[g]) { kind = 3; taste = 'self'; d = 0; TN[g * 3] = 0; TN[g * 3 + 1] = 0; TN[g * 3 + 2] = 0; }
      TK[g] = kind; this.touchEntry[g] = entry; this.touchTaste[g] = taste; this.touchPrim[g] = kind === 3 ? -1 : prim;
      TP[g * 3] = mx - TN[g * 3] * d; TP[g * 3 + 1] = my - TN[g * 3 + 1] * d; TP[g * 3 + 2] = mz - TN[g * 3 + 2] * d;
    }
  }
}

/* Every touch on the sucker side is tasted and reported, idle arms included: `tastes` holds one entry per arm per thing
   it touches this tick (the segment nearest the base, the touched point, tag, taste, thing id, kind, novelty, severity, salience, idle, discovery), and a touch that
   just began also goes into `tasteLog` (the last tasteLogSize, numbered by `tasteSeq`) and `lastTaste`. */
export function _taste(dt) {
  const arms = this.arms, S = this.S, TK = this.touchKind, TP = this.touchP, list = this.tastes, sk = this.suckerKnobs, now = this.time, fam = this.familiar;
  const seen = this._tasteSeen ??= new Set();
  seen.clear();
  let n = 0;
  for (let a = 0; a < arms.length; a++) {
    const arm = arms[a], g = arm.goal, was = this._tasting[a], now2 = this._tastingNow ??= new Map();
    now2.clear();
    for (let j = 0; j < S; j++) {
      const q = a * S + j, kind = TK[q];
      if (!kind) continue;
      const entry = kind === 3 ? 'self' : this.touchEntry[q] ?? this.touchTaste[q];
      if (now2.has(entry)) { list[now2.get(entry)].segs++; continue; }
      const o = list[n] ??= { arm: 0, seg: 0, segs: 0, point: [0, 0, 0], tag: null, taste: null, thing: null, kind: null, novelty: 1, severity: 0, salience: 0, idle: false, discovery: false, fresh: false, seq: 0 };
      // Reaching for it, or holding it, is meaning to touch it; any other program is busy; none at all is idle.
      const meant = !!g && g.kind !== 'lead' && (this.track[a] === entry || this.episodes[a]?.toy === entry);
      const state = meant ? 'reach' : g ? 'busy' : 'idle', named = thingOf(entry);
      o.arm = a; o.seg = j; o.segs = 1; o.point[0] = TP[q * 3]; o.point[1] = TP[q * 3 + 1]; o.point[2] = TP[q * 3 + 2];
      o.tag = kind === 3 ? 'self' : entry?.tag ?? 'wall'; o.taste = this.touchTaste[q]; o.idle = state === 'idle';
      o.thing = named.id; o.kind = named.kind; o.novelty = fam.novelty(entry, now); o.severity = o.taste === 'noxious' ? severityOf(entry, sk) : 0;
      o.salience = tasteSalience(o.taste, state, o.novelty, sk);
      // A loose thing touched on the way to another is a discovery: _maybeStart passes it over while the task runs.
      o.discovery = kind === 2 && isDiscovery(g?.kind, meant || (g?.kind === 'plant' && g.entry === entry), o.taste, sk);
      // A touch that flickers off for less than tasteGap is the same touch, not a new taste.
      const prior = was.get(entry);
      o.fresh = !prior || now - prior.at > sk.tasteGap;
      o.seq = o.fresh ? ++this.tasteSeq : prior.seq;
      now2.set(entry, n);
      if (o.fresh) {
        const e = { ...o, point: o.point.slice(), t: now };
        this.tasteLog.push(e);
        if (this.tasteLog.length > sk.tasteLogSize) this.tasteLog.shift();
        this.lastTaste = e;
      }
      n++;
    }
    for (const [entry, i] of now2) {
      const m = was.get(entry);
      if (m) { m.seq = list[i].seq; m.at = now; } else was.set(entry, { seq: list[i].seq, at: now });
      seen.add(entry);
    }
    for (const [entry, m] of was) if (now - m.at > sk.tasteGap) was.delete(entry);
  }
  list.length = n;
  for (const entry of seen) fam.touch(entry, dt, now);
}

/* Taste sets which patches may seal and how hard; the banks flicker; interest in a loose thing runs its course. */
export function _suckers(dt) {
  const arms = this.arms, S = this.S, sk = this.suckerKnobs, t = this.time, mode = this._mode, scale = this._scale, c = this.counts;
  this._tickNo++;
  this.sealStats.live = 0; this.sealStats.stretch = 1; this.sealStats.anat = 1;
  for (let a = 0; a < arms.length; a++) {
    const arm = arms[a], bank = this.banks[a];
    if (arm.restGen !== this._layoutGen[a]) {
      this.layouts[a] = layoutSuckers(arm.len0, arm.rad0, arm.arc0, arm.index, sk);
      bank.relayout(this.layouts[a]);
      this._layoutGen[a] = arm.restGen;
    }
    const ep = this.episodes[a] ?? this._maybeStart(a);
    if (ep) this._retaste(a, ep);
    // The patch a grip hangs from stays on its toy whatever the probe sees: those suckers are attached, not sliding.
    const held = ep?.h ? this._segAt(arm, ep.arc) : -1;
    if (held >= 0) { this.touchKind[a * S + held] = 2; this.touchEntry[a * S + held] = ep.toy; this.touchTaste[a * S + held] = ep.taste; this.touchPrim[a * S + held] = this._primOf(ep.toy); }
    // So does a planted foot on the furniture, and its neighbors where they touch: they hold still while the body moves.
    const pg = arm.goal?.kind === 'plant' ? arm.goal : null, ps = pg ? pg.seg : -9;
    const st = this.seals[a], grab = !!st && this.rodKnobs.seals && this.rodKnobs.grabby && !this.shadow;
    if (pg && !this.touchKind[a * S + ps]) {
      const q = a * S + ps;
      this.touchKind[q] = 1; this.touchEntry[q] = pg.entry ?? null; this.touchTaste[q] = pg.taste ?? 'floor'; this.touchPrim[q] = this._primOf(pg.entry);
      for (let i = 0; i < 3; i++) { this.touchP[q * 3 + i] = pg.point[i]; this.touchN[q * 3 + i] = pg.normal[i]; }
    }
    for (let j = 0; j < S; j++) {
      const g = a * S + j, kind = this.touchKind[g];
      mode[j] = SEAL_NONE; scale[j] = 1;
      // A patch pinned where it took hold stays attached when the pull lifts the rest of its segment off the surface.
      if (grab && st.kind[j] && !kind && !(this.refr[g] > t)) { mode[j] = SEAL_HARD; scale[j] = st.grip[j] || 1; continue; }
      if (!kind || (this.refr[g] > t && j !== held)) continue;
      if (kind === 3) { c.selfTouch++; if (this.gripSelf) mode[j] = SEAL_WORK; continue; }
      const entry = this.touchEntry[g], mine = kind === 2 && ep?.toy === entry;
      if (kind === 2 && !mine && this._ignored(a, entry)) continue;
      if (j !== held && !(kind === 1 && Math.abs(j - ps) <= 1) && !(grab && st.kind[j]) && this._sliding(this.bodies[a], j, g, kind === 2 ? entry : null, dt)) continue;
      const grip = mine ? ep.rule.grip : tasteGrip(this.touchTaste[g], sk, this.gripSelf);
      if (!(grip > 0)) continue;
      // A firm plant (a station) holds its foot on purpose, and so does a segment whose rod has taken hold there.
      mode[j] = (mine && ep.hard) || (pg?.firm && kind === 1 && Math.abs(j - ps) <= 1) || (grab && st.kind[j]) ? SEAL_HARD : SEAL_WORK;
      scale[j] = grip;
    }
    bank.step(dt, mode, scale);
    for (let j = 0; j < S; j++) if (this.touchKind[a * S + j] === 3) c.selfSealed += bank.segSealed[j];
    if (ep) this._episode(a, ep, dt);
    if (this.rodKnobs.seals || this.seals[a]?.live) this._seals(a, dt);
    this._anchors(a);
  }
}

/* A sucker can't seal on a surface sliding past it: the segment's velocity against the touched point's, averaged
   over slideTau so contact jitter doesn't read as sliding. */
export function _sliding(arm, j, g, toy, dt) {
  const X = arm.X, P = arm.P, p = j * 3, v = this._v3, sk = this.suckerKnobs, W = this.slide;
  let vx = (X[p] + X[p + 3] - P[p] - P[p + 3]) / (2 * dt), vy = (X[p + 1] + X[p + 4] - P[p + 1] - P[p + 4]) / (2 * dt), vz = (X[p + 2] + X[p + 5] - P[p + 2] - P[p + 5]) / (2 * dt);
  if (toy) {
    this.phys.pointVelocity(toy, this.touchP[g * 3], this.touchP[g * 3 + 1], this.touchP[g * 3 + 2], v);
    vx -= v[0]; vy -= v[1]; vz -= v[2];
  }
  if (!Number.isFinite(vx + vy + vz)) return true;
  // A patch that just came into contact starts from its own speed, not from a stale average.
  const f = this.slideAt[g] === this._tickNo - 1 ? 1 - Math.exp(-dt / Math.max(1e-3, sk.slideTau)) : 1;
  W[g * 3] += (vx - W[g * 3]) * f; W[g * 3 + 1] += (vy - W[g * 3 + 1]) * f; W[g * 3 + 2] += (vz - W[g * 3 + 2]) * f;
  this.slideAt[g] = this._tickNo;
  return !(Math.hypot(W[g * 3], W[g * 3 + 1], W[g * 3 + 2]) <= sk.sealSpeed);
}
