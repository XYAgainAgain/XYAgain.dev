import { TANK } from '../../config.js';
import { ROLE, lerp } from './locomotion-core.js';
import {
  CLIMB_KNOBS, surfaceMode, ellMin, pullRate, holdAhead, pullRelease, releaseSafe, supportNormal, wallHolds, arrivedWall,
  pullUsefulness, reachPoint, wallAt, wallReachPoint, domeShare, stationSpare, liveHolds, spanRelease,
} from './loco-climb-core.js';
import { until, register } from '../../diag/scenarios.js';


const { idle: IDLE, seek: SEEK, planted: PLANTED, station: STATION } = ROLE;
const VOLUNTARY = new Set(['short', 'behind', 'long', 'full']);
const UP = [0, 1, 0];

export class Pull {
  constructor(loco) {
    const n = loco.n;
    this.name = 'pull';
    this.loco = loco;
    for (const key in CLIMB_KNOBS) loco.knobs[key] ??= CLIMB_KNOBS[key];
    this.k = loco.knobs;
    this.seekP = new Float64Array(n * 3);
    this.hangP = new Float64Array(n * 3);
    this.hangSet = new Uint8Array(n);
    this.made = new Uint8Array(n);
    this.madeT = new Float64Array(n);           // roleT when last seen as Pull station; drop signals station restart
    this.wallReachAt = new Float64Array(n);
    this.freedT = new Float64Array(n).fill(-Infinity);   // time station last released to pull
    this.spanT = new Float64Array(n).fill(-Infinity);    // time station last released at stationSpan
    this.spanSeg = new Int16Array(n).fill(-9);
    this._held = new Uint8Array(n);
    this._pull = new Uint8Array(n);
    this._lh = [0, 0, 0];
    this._pullerAt = -1; this._pullerA = -1;
    this._pinned = false;
    this.holding = new Uint8Array(n);
    this.support = [0, 1, 0];
    this.up = [0, 1, 0];
    this.steep = false;
    this.standing = true;
    this.walls = 0;
    this.pullOn = false;
    this.stallUntil = -Infinity;
    this.dome = 1;
    this._domeBase = loco.mantle.knobs.righting;
    this._domeSet = this._domeBase;
    this._at = -1;
    this._rf = { p: [0, 0, 0], n: [0, 0, 0], t: [0, 0, 0] };
    this._n = [0, 1, 0]; this._nb = [0, 1, 0]; this._p = [0, 0, 0]; this._a = [0, 0, 0];
    this._wallP = [0, 0, 0]; this._wallN = [0, 0, 1]; this._appr = [0, 0, 0]; this._apprOn = false;
    this.stats = { wallT: 0, wallPullT: 0, refused: 0, unsafeLost: 0, reanchored: 0, toppedUp: 0, wallReaches: 0, releases: { short: 0, behind: 0, long: 0, full: 0, lost: 0 } };
    this._listen = (dt) => this._tick(dt);
    // Keep hang after 'scenario over' until next scenario reset.
    this._listen.reset = (why) => { if (why !== 'scenario over') this.reset(); };
    loco.listeners.add(this._listen);
  }

  reset() {
    const L = this.loco, A = L.arms;
    for (let a = 0; a < L.n; a++) {
      if (this.made[a] && L.role[a] === STATION) L._release(a, 'reset');
      if (this.wallReachAt[a] > 0 && L.role[a] === IDLE) { if (A.arms[a].goal?.loco === L) A.arms[a].idle(); A.unclaim?.(a, 'stroke'); }
    }
    this.made.fill(0); this.hangSet.fill(0); this.wallReachAt.fill(0); this.freedT.fill(-Infinity); this.spanT.fill(-Infinity); this.spanSeg.fill(-9);
    this._pinned = false; this.stallUntil = -Infinity; this._at = -1; this._pullerAt = -1; this.dome = 1;
    L.mantle.knobs.righting = this._domeSet = this._domeBase;
  }

  /* Cached per tick across controller hooks. */
  _refresh() {
    const L = this.loco, k = this.k;
    if (this._at === L.time) return;
    this._at = L.time;
    for (let a = 0; a < L.n; a++) this.holding[a] = L.role[a] === PLANTED || L.role[a] === STATION ? 1 : 0;
    L.mantle.up(this.up);
    const nrm = this._n, dist = L.arms.sdf?.distance, s = dist ? dist(L.c[0], L.c[1], L.c[2], nrm) : NaN;
    if (Number.isFinite(s)) supportNormal(L.anchorN, this.holding, nrm, this.support);
    else supportNormal(L.anchorN, this.holding, this.up, this.support);
    // Probe straight down so nearby rock faces don't hide floor support.
    const below = dist ? dist(L.c[0], L.c[1] - k.standH, L.c[2], this._nb) : NaN;
    this.standing = Number.isFinite(below) && below <= 0;
    this.walls = wallHolds(L.anchorN, this.holding, k);
    // Opposed wall normals can cancel and look floor-like, so count wall holds directly.
    this.steep = !this.standing && this.holding.some(Boolean) && (!(this.support[1] > k.floorCos) || this.walls >= k.minWallHolds);
    const d = L.desire;
    // Standing: use UP instead of nearby rock support normal.
    this.pullOn = !!d && (this.steep || L.time < this.stallUntil || surfaceMode(this.standing ? UP : this.support, L.d3, k) === 'pull');
  }

  _speed() { const d = this.loco.desire, k = this.k; return d ? lerp(k.speedCalm, k.speedHurried, d.urgency) : 0; }

  choose(loco, a, n, mode) {
    this._refresh();
    if (!this.pullOn) return mode;
    if (this.steep) return this;
    return this.usefulness(loco, a, n) > mode.usefulness(loco, a, n) ? this : mode;
  }

  usefulness(loco, a) {
    this._refresh();
    if (!this.pullOn) return 0;
    const rf = loco.mantle.rootFrame(a, this._rf);
    return pullUsefulness(rf.n, this.up, loco.d3);
  }

  route(loco, d, T) {
    this._apprOn = false;
    const dist = loco.arms.sdf?.distance;
    if (d.kind !== 'place' || !(d.point[1] > 0.05) || !dist || !wallAt(d.point, dist, this._wallP, this._wallN, this.k)) return;
    for (let i = 0; i < 3; i++) T[i] = this._appr[i] = this._wallP[i] + this._wallN[i] * this.k.wallStandoff;
    this._apprOn = true;
  }

  seek(loco, a, root, n, out) {
    const dist = loco.arms.sdf?.distance, nrm = this._n, T = loco.travel, w = this._appr;
    const up = this._apprOn && T[0] === w[0] && T[1] === w[1] && T[2] === w[2];
    if (!dist || !((up && wallReachPoint(loco.c, T, this._wallP, this._wallN, dist, out, nrm, this.k)) || reachPoint(loco.c, loco.d3, dist, out, nrm, this.k))) return null;
    this.seekP[a * 3] = out[0]; this.seekP[a * 3 + 1] = out[1]; this.seekP[a * 3 + 2] = out[2];
    return { face: [out[0] - nrm[0] * 0.05, out[1] - nrm[1] * 0.05, out[2] - nrm[2] * 0.05] };
  }

  accept(loco, a, o) {
    const s = this.seekP, p = loco.mantle.rootWorld(a, this._p);
    if (Math.hypot(o.p[0] - s[a * 3], o.p[1] - s[a * 3 + 1], o.p[2] - s[a * 3 + 2]) > this.k.holdTol) return false;
    return Math.hypot(o.p[0] - p[0], o.p[1] - p[1], o.p[2] - p[2]) > ellMin(loco.arms.arms[a].len0, o.seg, this.k) + this.k.leadMax;
  }

  rate(loco, a, u) { return pullRate(this._speed(), loco.d3, u); }

  max(loco, a) {
    const arm = loco.arms.arms[a];
    let s = 0;
    for (let j = 0; j <= loco.anchorSeg[a] && j < arm.len0.length; j++) s += arm.len0[j] * arm.lamMax[j];
    return loco.knobs.extend * s;
  }

  release(loco, a, chord) {
    this._refresh();
    const k = this.k, arm = loco.arms.arms[a], min = ellMin(arm.len0, loco.anchorSeg[a], k);
    loco.ell[a] = Math.min(Math.max(loco.ell[a], min, chord - k.leadMax), loco.max[a]);
    const A = this._a, p = loco.mantle.rootWorld(a, this._p);
    for (let i = 0; i < 3; i++) A[i] = loco.anchorP[a * 3 + i];
    const why = pullRelease({ ell: loco.ell[a], min: min + 1e-9, max: loco.max[a] - 1e-9, ahead: holdAhead(A, p, loco.d3), lostT: loco.lostT[a], grace: k.anchorGrace, t: loco.roleT[a], tMax: k.strokeMax }, k);
    if (!why) return null;
    const safe = releaseSafe(loco.holdF, this.holding, a, this.steep, k);
    if (VOLUNTARY.has(why) && !safe) { this.stats.refused++; return null; }
    if (!safe && this._reanchor(loco, a, true)) { loco._set(a, STATION); this.made[a] = 1; this.madeT[a] = loco.roleT[a]; this.stats.reanchored++; return null; }
    if (!safe) this.stats.unsafeLost++;
    this.stats.releases[why]++;
    // Update counts immediately for subsequent arms in this tick.
    if (this.holding[a] && !(loco.anchorN[a * 3 + 1] > k.floorCos)) this.walls--;
    this.holding[a] = 0;
    return why;
  }

  travel(loco, sp) {
    this._refresh();
    if (!this.pullOn) return undefined;
    const v = loco.v, d = loco.d3;
    return v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
  }

  arrived(loco, d, T) {
    if (d.kind !== 'place' || !(d.point[1] > 0.05)) return undefined;
    const dist = loco.arms.sdf?.distance, n = this._n;
    if (!dist || !Number.isFinite(dist(T[0], T[1], T[2], n))) return undefined;
    return arrivedWall(loco.c, T, n, d.arriveR, this.k.wallStandMax) && (this.walls >= this.k.minWallHolds || !this.steep);
  }

  finish(loco) {
    this._refresh();
    for (let a = 0; a < loco.n; a++) {
      if (loco.role[a] !== PLANTED) continue;
      if (!this.steep && loco.anchorN[a * 3 + 1] > this.k.floorCos) continue;
      // Only mark Pull-owned holds as climbHold.
      if (loco.strokeMode[a] === this && loco.arms.arms[a].goal?.loco === loco) loco.arms.arms[a].goal.climbHold = true;
      loco._set(a, STATION);
      this.made[a] = 1; this.madeT[a] = loco.roleT[a];
    }
    this._settle();
  }

  /* Syncs station lengths to current chord; only >= 0 settles one hold without ratcheting others. */
  _settle(only = -1) {
    const L = this.loco, p = this._p;
    for (let a = 0; a < L.n; a++) {
      if (L.role[a] !== STATION || (only >= 0 && a !== only)) continue;
      L.ell[a] = L.chord[a];
      L.mantle.rootWorld(a, p);
      this.hangP[a * 3] = p[0]; this.hangP[a * 3 + 1] = p[1]; this.hangP[a * 3 + 2] = p[2];
      this.hangSet[a] = 1;
    }
  }

  holdStation(loco, a) {
    this._refresh();
    if (!this.steep) return false;
    // Defer station release/ell control while squeeze is threading.
    const k = this.k, sq = loco.modes.get('squeeze'), own = !(sq?.active && loco.desire === sq.desire);
    let pulls = 0, reaching = false;
    for (let b = 0; b < loco.n; b++) {
      if (loco.role[b] === PLANTED && this.holding[b] && !(loco.anchorN[b * 3 + 1] > k.floorCos)) pulls++;
      if (loco.role[b] === SEEK && loco.strokeMode[b] === this) reaching = true;
    }
    // Match chord while hauling so stations don't resist pull.
    if (own && pulls > 0 && loco.desire) loco.ell[a] = loco.chord[a];
    if (!loco.desire || loco.roleT[a] <= 0.3 || !releaseSafe(loco.holdF, this.holding, a, true, k)) return true;
    const free = own && !pulls && !reaching && loco.phase >= 1 && this.walls > k.minWallHolds && a === this._puller(loco);
    if (own && !free && !stationSpare(this.walls, pulls, k)) return true;
    if (free) this.freedT[a] = loco.time;
    this.holding[a] = 0;
    if (!(loco.anchorN[a * 3 + 1] > k.floorCos)) this.walls--;
    return false;
  }

  spent(loco, a) {
    const k = this.k, A = loco.arms;
    if (!(k.stationSpan > 0) || !this.made[a] || !A.rodKnobs?.seals || !(A.sealAnat?.[a] >= k.stationSpan)) return false;
    const g = A.arms[a].goal;
    if (this._threading(loco) || g?.loco !== loco || g.kind !== 'plant' || !g.climbHold) return false;
    this._refresh();
    const H = this._held, P = this._pull;
    for (let b = 0; b < loco.n; b++) {
      const r = loco.role[b], gb = A.arms[b].goal;
      H[b] = (r === PLANTED || r === STATION) && gb?.loco === loco && gb.kind === 'plant' ? 1 : 0;
      P[b] = r === PLANTED && loco.strokeMode[b] === this ? 1 : 0;
    }
    const h = liveHolds(a, H, loco.anchorSeg, A.anchorList ?? [], A.anchorCount ?? [], P, k, this._lh);
    if (!spanRelease(k.stationRelease, h, this.steep, k)) {
      if (k.stationHold && !g.lamCap) {
        g.lamCap = A.arms[a].lam.slice(0, g.seg + 1);
        g.capLive ??= () => !this._threading(loco) && loco.role[a] === STATION && g.loco === loco;
      }
      return false;
    }
    this.spanT[a] = loco.time; this.spanSeg[a] = loco.anchorSeg[a];
    if (this.holding[a] && !(loco.anchorN[a * 3 + 1] > k.floorCos)) this.walls--;
    this.holding[a] = 0;
    return true;
  }

  _puller(loco) {
    if (this._pullerAt === loco.time) return this._pullerA;
    let best = -1, use = 0;
    for (let b = 0; b < loco.n; b++) {
      if (loco.role[b] !== STATION || loco.roleT[b] <= 0.3 || loco.anchorN[b * 3 + 1] > this.k.floorCos) continue;
      const u = pullUsefulness(loco.mantle.rootFrame(b, this._rf).n, this.up, loco.d3);
      if (u > use) { use = u; best = b; }
    }
    this._pullerAt = loco.time;
    return (this._pullerA = best);
  }

  _wallAnchor(a, skip = -9) {
    const A = this.loco.arms, list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
    for (let i = 0; i < cnt; i++) if (!(list[i].n[1] > this.k.floorCos) && Math.abs(list[i].seg - skip) > 1) return list[i];
    return null;
  }

  _threading(loco) { const sq = loco.modes.get('squeeze'); return !!sq?.active && loco.desire === sq.desire; }

  _reanchor(loco, a, own = !!loco.arms.arms[a].goal?.climbHold) {
    const o = this._wallAnchor(a, loco.anchorSeg[a]);
    if (!o || !loco._plant(a, o)) return false;
    if (own) loco.arms.arms[a].goal.climbHold = true;
    loco.ell[a] = loco.chord[a];
    return true;
  }

  _topUp() {
    const L = this.loco, k = this.k;
    if (!this.steep) return;
    const want = k.minWallHolds + k.spareHolds;
    let short = this.walls < k.minWallHolds;
    for (let a = 0; a < L.n && this.walls < want; a++) {
      const g = L.arms.arms[a].goal;
      // Wait out reach/cooldown before re-holding freed puller.
      if (L.role[a] !== IDLE || (g && g.loco !== L) || L.time < this.freedT[a] + k.seekMax + k.seekCool || !L.freeFor(a, 'hold')) continue;
      // A station released at stationSpan needs both a different patch and eased stretch before holding again.
      const spent = L.time < this.spanT[a] + k.seekMax + k.seekCool;
      if (spent && L.arms.sealAnat?.[a] >= k.stationSpan) continue;
      const o = this._wallAnchor(a, spent ? this.spanSeg[a] : -9);
      if (o && L.plantStation(a, o)) { L.arms.arms[a].goal.climbHold = true; this.walls++; this.holding[a] = 1; this.made[a] = 1; this.madeT[a] = L.roleT[a]; this.stats.toppedUp++; L.grant(a, 'hold', 'top up'); if (this._pinned) this._settle(a); }
      else if (short && !g && this._reachWall(a)) short = false;
    }
  }

  _reachWall(a) {
    const L = this.loco, A = L.arms, dist = A.sdf?.distance, nrm = this._n, p = this._p, k = this.k;
    for (let b = 0; b < L.n; b++) if (A.arms[b].goal?.loco === L && A.arms[b].goal.kind !== 'plant' && L.role[b] === IDLE) return false;
    if (!dist || L.time < this.wallReachAt[a]) return false;
    const rf = L.mantle.rootFrame(a, this._rf);
    for (let i = 0; i < 3; i++) p[i] = rf.p[i] + rf.n[i] * k.wallReach;
    const s = dist(p[0], p[1], p[2], nrm);
    if (!Number.isFinite(s) || s > k.snapMax || nrm[1] > k.floorCos) return false;
    for (let i = 0; i < 3; i++) p[i] -= nrm[i] * s;
    if (A.claim && !A.claim(a, 'stroke')) return false;
    if (!A.reach(a, p, { face: [p[0] - nrm[0] * 0.05, p[1] - nrm[1] * 0.05, p[2] - nrm[2] * 0.05], hold: k.seekMax })) { A.unclaim?.(a, 'stroke'); return false; }
    A.arms[a].goal.loco = L;
    L.grant(a, 'hold', 'wall reach');
    this.wallReachAt[a] = L.time + k.seekMax + k.seekCool;
    this.stats.wallReaches++;
    return true;
  }

  cap(loco, a, cap) {
    if (loco.role[a] !== STATION || !this.steep) return undefined;
    return Math.max(cap, this.k.capCalm);
  }

  onStall(loco) { this.stallUntil = loco.time + this.k.pullStallT; }

  _tick(dt) {
    const L = this.loco, m = L.mantle, st = L.state.mode;
    // Track external righting overrides.
    if (m.knobs.righting !== this._domeSet) this._domeBase = m.knobs.righting;
    const live = !(st === 'off' || st === 'held' || st.startsWith('rigid'));
    this._at = -1;
    // Righting runs after Pull and can release and remake a station before Pull sees it again.
    for (let a = 0; a < L.n; a++) { if (L.role[a] !== STATION || L.roleT[a] < this.madeT[a]) this.made[a] = 0; this.madeT[a] = L.roleT[a]; }
    if (live) this._refresh();
    this.dome = live ? domeShare(this.walls, this.k) : 1;
    m.knobs.righting = this._domeSet = this._domeBase * this.dome;
    if (!live) return;
    for (let a = 0; a < L.n; a++) {
      if (this.wallReachAt[a] > 0 && L.role[a] === IDLE && !L.arms.arms[a].goal) { L.arms.unclaim?.(a, 'stroke'); this.wallReachAt[a] = 0; }
    }
    this._topUp();
    // Pin root targets while hanging idle; mantle reads after this listener.
    let pulling = false;
    for (let a = 0; a < L.n; a++) if (L.role[a] === PLANTED) pulling = true;
    const pin = this.steep && !pulling;
    if (!pin) { this.hangSet.fill(0); this._pinned = false; }
    else {
      if (!this._pinned) { this._settle(); this._pinned = true; }
      for (let a = 0; a < L.n; a++) {
        if (L.role[a] !== STATION) this.hangSet[a] = 0;
        if (!this.hangSet[a] || m.armMode[a] !== 1) continue;
        for (let i = 0; i < 3; i++) { m.armTarget[a * 3 + i] = this.hangP[a * 3 + i]; m.armAxis[a * 3 + i] = 0; }
      }
    }
    for (let a = 0; a < L.n; a++) {
      if (this.steep && L.role[a] === STATION && !(L.anchorN[a * 3 + 1] > this.k.floorCos) && L.lostT[a] > this.k.anchorGrace / 2 && this._reanchor(L, a)) this.stats.reanchored++;
    }
    const S = this.stats;
    for (let a = 0; a < L.n; a++) {
      if (L.role[a] !== PLANTED || L.anchorN[a * 3 + 1] > this.k.floorCos) continue;
      S.wallT += dt;
      if (L.rate[a] < 0) S.wallPullT += dt;
    }
  }

  destroy() {
    this.loco.listeners.delete(this._listen);
    this.loco.mantle.knobs.righting = this._domeBase;
  }
}

export function installClimb(loco) {
  const pull = new Pull(loco);
  loco.registerMode('pull', pull);
  register('climb', { label: 'Climb', key: '3', run: climb });
  return pull;
}

const r3 = (v) => +(+v).toFixed(3);

function glassNormal(p) {
  const faces = [[TANK.w / 2 - p[0], [-1, 0, 0]], [p[0] + TANK.w / 2, [1, 0, 0]], [TANK.d / 2 - p[2], [0, 0, -1]], [p[2] + TANK.d / 2, [0, 0, 1]], [TANK.h - p[1], [0, -1, 0]]];
  return faces.reduce((b, f) => (f[0] < b[0] ? f : b))[1];
}

export async function climb(ctx, { variant = null, to = null, urgency = 0.5, limit = 60, hold = 5, arriveR = 0.07 } = {}) {
  const { loco, mantle } = ctx, pull = loco.modes.get('pull');
  if (!loco.canPlant) return { passed: false, failed: 'no plant support in the arms yet' };
  if (!pull) return { passed: false, failed: 'no pull mode registered' };
  const spot = to ?? (variant === 'lid' ? [-0.5, 0.9, 0.2] : [-0.5, 0.7, TANK.d / 2 - 0.01]);
  const S = pull.stats, s0 = JSON.parse(JSON.stringify(S));
  const w = { y0: loco.c[1], yMax: -Infinity, left: false, drop: 0, track: [], domeMin: 1, forcePeak: 0, wallsMax: 0, lidHoldT: 0, acc: 0 };
  const gN = glassNormal(spot), glass = !!ctx.arms?.knobs?.smallFix;
  // Farthest wall along gN so divider faces don't match.
  const pane = (ctx.walls ?? []).reduce((b, e) => (e.pos && (!b || -(e.pos[0] * gN[0] + e.pos[1] * gN[1] + e.pos[2] * gN[2]) > -(b.pos[0] * gN[0] + b.pos[1] * gN[1] + b.pos[2] * gN[2])) ? e : b), null);
  const onGlass = () => {
    for (let a = 0; a < loco.n; a++) {
      if (!pull.holding[a] || (pane && loco.anchorEntry?.[a] !== pane)) continue;
      if (loco.anchorN[a * 3] * gN[0] + loco.anchorN[a * 3 + 1] * gN[1] + loco.anchorN[a * 3 + 2] * gN[2] > 0.9) return true;
    }
    return false;
  };
  const watch = (dt) => {
    const c = loco.c;
    if (!w.left && pull.walls >= 1 && !pull.standing && (!glass || onGlass())) w.left = true;
    if (w.left) { w.yMax = Math.max(w.yMax, c[1]); w.drop = Math.max(w.drop, w.yMax - c[1]); }
    w.domeMin = Math.min(w.domeMin, pull.dome);
    w.wallsMax = Math.max(w.wallsMax, pull.walls);
    let lid = 0;
    for (let a = 0; a < loco.n; a++) {
      if (!pull.holding[a]) continue;
      w.forcePeak = Math.max(w.forcePeak, mantle.armForce[a]);
      if (loco.anchorN[a * 3 + 1] < -0.7) lid++;
    }
    if (lid >= 2) w.lidHoldT += dt;
    w.acc += dt;
    if (w.acc >= 0.5) {
      w.acc = 0;
      w.track.push({ t: r3(loco.time), c: c.map(r3), walls: pull.walls, holds: pull.holding.reduce((x, y) => x + y, 0), dome: r3(pull.dome), roles: loco.state.roles.join(',') });
    }
  };
  loco.listeners.add(watch);
  try {
    const d = loco.want(spot, { urgency, arriveR, source: 'scenario' });
    if (!d) return { passed: false, failed: 'refused' };
    let over = false;
    const timer = until(loco, () => over, limit).then(() => ({ arrived: false, failed: 'timeout' }));
    const res = await Promise.race([d.done, timer]);
    over = true;
    if (loco.desire === d) loco.stop('timeout');
    const c = loco.c, dist3 = Math.hypot(c[0] - spot[0], c[1] - spot[1], c[2] - spot[2]);
    const wallT = S.wallT - s0.wallT, pullT = S.wallPullT - s0.wallPullT;
    const h = { start: [...c], t: 0, minWalls: Infinity, enough: 0, ticks: 0, peakSpeed: 0, last: [...c], acc: 0 };
    if (res.arrived) {
      await until(loco, () => {
        h.t += 1 / 60; h.acc += 1 / 60;
        h.minWalls = Math.min(h.minWalls, pull.walls);
        h.ticks++; if (pull.walls >= loco.knobs.minWallHolds) h.enough++;
        if (h.acc >= 1) {
          h.peakSpeed = Math.max(h.peakSpeed, Math.hypot(c[0] - h.last[0], c[1] - h.last[1], c[2] - h.last[2]) / h.acc);
          h.last = [...c]; h.acc = 0;
        }
        return false;
      }, hold);
    }
    const drift = res.arrived ? Math.hypot(c[0] - h.start[0], c[1] - h.start[1], c[2] - h.start[2]) / hold : null;
    const releases = Object.fromEntries(Object.entries(S.releases).map(([key, v]) => [key, v - s0.releases[key]]));
    const out = {
      variant, spot, urgency, arrived: !!res.arrived, failed: res.failed ?? null, t: r3(res.t ?? limit), dist3: r3(dist3),
      hang: res.arrived ? { drift: r3(drift), peakSpeed: r3(h.peakSpeed), minWallHolds: h.minWalls, enoughShare: r3(h.enough / Math.max(1, h.ticks)) } : null,
      wallT: r3(wallT), pullShare: r3(wallT > 0 ? pullT / wallT : 0), fallDrop: r3(w.drop), climbed: r3((w.yMax > -Infinity ? w.yMax : c[1]) - w.y0),
      refused: S.refused - s0.refused, unsafeLost: S.unsafeLost - s0.unsafeLost, reanchored: S.reanchored - s0.reanchored, toppedUp: S.toppedUp - s0.toppedUp, wallReaches: S.wallReaches - s0.wallReaches, releases,
      domeMin: r3(w.domeMin), forcePeak: r3(w.forcePeak), wallsMax: w.wallsMax, lidHoldT: r3(w.lidHoldT), track: w.track,
    };
    if (variant === 'lid') { out.passed = null; return out; }
    out.passed = out.arrived && out.t <= limit && dist3 <= 0.1 && drift !== null && drift < 0.01 && h.minWalls >= 1 && out.hang.enoughShare >= 0.95
      && out.pullShare >= 0.7 && out.fallDrop <= 0.1;
    return out;
  } finally { loco.listeners.delete(watch); }
}
