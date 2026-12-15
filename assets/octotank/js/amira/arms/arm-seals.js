import { facing, mulberry32 } from './arm-core.js';
import { reprojectSeal, REPROJECT } from './arm-rod-core.js';
import { LOCO_KNOBS } from '../locomotion/locomotion-core.js';
import { CLIMB_KNOBS } from '../locomotion/loco-climb-core.js';
import { sampleHold, toFrame, spanStretch, worstStretch } from './sucker-core.js';
import { worstStretches, worstBoth, anatSpans } from './arm-peel-core.js';
import { rotate } from './arm-world.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

export const INTENT = { none: 0, touch: 1, firm: 2 };
// Ways a peeling seal lets go: meant (tip first), pulled off past adhesion, fast, popped
export const PEEL = { none: 0, let: 1, adhesion: 2, emergency: 3, pop: 4 };
// cos 20°, the rod's re-issue tolerance
const NORMAL_AGREE = 0.94;
const REPROJECT_WHY = ['on', 'edge', 'off', 'lost'];
const SAND_EDGE = { maxCurve: Infinity };
// rad; baked-field normals turn up to ~4 mrad between node and anchor
const FIELD_EDGE = { minTurn: 0.01 };

export function _anchors(a) {
  const list = this.anchorList[a], bank = this.banks[a], S = this.S, TP = this.touchP, TN = this.touchN;
  let n = 0, sum = 0;
  for (let j = 0; j < S; j++) {
    const g = a * S + j;
    if (this.touchKind[g] !== 1 || !bank.segSealed[j]) continue;
    const o = list[n] ??= { seg: 0, p: [0, 0, 0], n: [0, 0, 0], force: 0, hold: 0, taste: null };
    o.seg = j; o.force = bank.segCeil[j]; o.hold = bank.segForce[j]; o.taste = this.touchTaste[g];
    const rod = this.rods[a]?.rod;
    o.load = rod?.sealed[j + 1] ? Math.hypot(...rod.sealForce(j + 1, this._f3)) : 0;
    for (let i = 0; i < 3; i++) { o.p[i] = TP[g * 3 + i]; o.n[i] = TN[g * 3 + i]; }
    n++; sum += o.force;
  }
  this.anchorCount[a] = n;
  this.anchorForce[a] = sum;
}

/* keepPlant keeps the released plant on record: it can't seal its foot again until the goal changes */
export function _dropSeals(a, keepPlant = false) {
  const st = this.seals[a];
  if (!st) return;
  st.kind.fill(0); st.toy.fill(null); st.plantSeg = -1; st.int?.fill(0); st.riseT?.fill(-1);
  if (!keepPlant) st.plant = null;
  if (this.rods[a].rod?.nSeals) this.rods[a].rod.unsealAll();
  if (this.peelLive?.[a] || this.relaxing?.[a]) this._peelOff(a);
}

export function _seals(a, dt) {
  const st = this.seals[a];
  if (!st) return;
  const body = this.rods[a], rod = body.rod, rk = this.rodKnobs, k = this.knobs, sk = this.suckerKnobs, S = this.S, t = this.time, bank = this.banks[a];
  const A = st.A, X = body.X, I = body.intent.X, f3 = this._f3, q = this._q, c = this._c, grab = !!rk.grabby, Fr = body.intent.frame, G = body.intent.G;
  if (st.rod !== rod) { st.rod = rod; st.kind.fill(0); st.toy.fill(null); st.plant = null; st.plantSeg = -1; }
  st.live = rk.seals;
  if (this.shadow || !rk.seals || body._placed || body.intent.valid === false) { this._dropSeals(a); rod.sealBroke.fill(0); return; }
  const react = (j) => {
    if (st.kind[j] !== 2 || !st.toy[j]) return;
    rod.sealForce(j + 1, f3);
    if (!(f3[0] || f3[1] || f3[2])) return;
    const w = this._f3b ??= [0, 0, 0];
    pose(st.toy[j]);
    rotate(q[0], q[1], q[2], q[3], A[j * 3], A[j * 3 + 1], A[j * 3 + 2], w, 0);
    this.phys.impulseAt(st.toy[j], -f3[0] * dt, -f3[1] * dt, -f3[2] * dt, w[0] + c[0], w[1] + c[1], w[2] + c[2]);
  };
  const tear = (j, load, ceil, by) => {
    this.lastSealBreak = { arm: a, seg: j, load, ceil, t, by };
    react(j);
    if (st.kind[j]) rod.unseal(j + 1);
    if (st.kind[j] === 4) st.plantSeg = -1;
    if (st.kind[j]) this._sealEnd(a, j, `tear-${by}`, load);
    st.kind[j] = 0; st.toy[j] = null;
    if (this.peelLive?.[a]) this._peelClear(st, j);
    this.refr[a * S + j] = t + sk.refractory;
    bank.releaseSeg(j);
    this.counts.sealBreaks++;
  };
  // Its force is read before unseal, which zeroes it.
  const drop = (j, why) => {
    if (st.kind[j]) { react(j); const f = rod.sealForce(j + 1, this._f3r ??= [0, 0, 0]); rod.unseal(j + 1); this.counts.sealDrops++; this._sealEnd(a, j, why, Math.hypot(f[0], f[1], f[2])); }
    st.kind[j] = 0; st.toy[j] = null;
    if (this.peelLive?.[a]) this._peelClear(st, j);
  };
  const pose = (toy) => {
    const b = toy.body, p = b.GetPosition(), r = b.GetRotation();
    c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
  };
  // Under grace, a seal that let go on its own: the patch rests sealRest, suckers let go too
  const rest = (j) => { this.refr[a * S + j] = t + rk.sealRest; bank.releaseSeg(j); };
  // The toy hold already ran this tick, so a toy seal asked to let go takes the step's reaction here.
  const ask = (j, why, wait) => { this._ask(a, j, why, wait); if (st.kind[j] === 2) this._toyHold(a, j, dt); };
  for (let j = 0; j < S; j++) {
    if (!rod.sealBroke[j + 1]) continue;
    rod.sealBroke[j + 1] = 0;
    if (st.kind[j]) { rod.sealForce(j + 1, f3); tear(j, Math.hypot(f3[0], f3[1], f3[2]), Math.max(k.minGrip, st.cap[j]), 'rod'); }
  }
  const grace = !!rk.grace && !!this.sealIntent, intent = grace ? this._intent(a) : INTENT.touch, peel = grace && !!rk.peel;
  // Without grace, a quiet gesture or an idle arm assigned release seals nothing and lets go, as intent does under grace
  const asg = this.assigned?.[a], gk = body.intent.goal?.kind, hushed = !grace && asg?.intent === 0 && (gk === 'gesture' || (!gk && !!asg.release));
  this._peelN = 0;
  if (!peel && (this.peelLive?.[a] || this.relaxing?.[a])) this._peelOff(a);
  if (peel) this._letGo(a, dt, intent);
  else if (grace) {
    let applied = 0;
    for (let j = 0; j < S; j++) {
      const i = j + 1;
      // Suckers off too, or the bank would seal it again this tick and advertise it to locomotion as an anchor
      if (rod.sealPeeled[i]) {
        rod.sealPeeled[i] = 0;
        if (st.kind[j] === 4) st.plantSeg = -1;
        if (st.kind[j]) { react(j); rod.sealForce(i, f3); this.counts.sealDrops++; this._sealEnd(a, j, 'peel', Math.hypot(f3[0], f3[1], f3[2])); st.kind[j] = 0; st.toy[j] = null; rest(j); }
        continue;
      }
      if (!st.kind[j] || !rod.sealed[i]) continue;
      rod.sealForce(i, f3);
      applied += Math.hypot(f3[0], f3[1], f3[2]);
      const why = this._sealHeld(a, j, st, body);
      if (why) { if (st.kind[j] === 4) st.plantSeg = -1; drop(j, why); rest(j); }
      else if (st.int[j] > intent && st.kind[j] !== 4) drop(j, 'intent');
    }
    this.sealApplied[a] = applied;
  }
  // Stuck and drawn out past popStretch of its length, every seal pops
  if (grab && rod.nSeals && !peel) {
    const W = rk.sealBirth ? worstStretches(X, I, body.intent.len0, st.kind, S, this._ws ??= [1, 1, -1], st.s0) : null;
    const worst = W ? Math.max(W[0], worstBoth(X, I, body.intent.len0, st.kind, S)) : worstStretch(X, I, st.kind, S), ss = this.sealStats;
    if (worst > ss.stretch) ss.stretch = worst;
    if (worst > ss.stretchMax) ss.stretchMax = worst;
    if (worst >= rk.popStretch) {
      for (let j = 0; j < S; j++) {
        if (!st.kind[j]) continue;
        if (st.kind[j] === 4) st.plantSeg = -1;
        drop(j, 'pop');
        this.refr[a * S + j] = t + rk.popRest;
        bank.releaseSeg(j);
      }
      ss.pops++;
      ss.lastPop = { arm: a, t, stretch: worst };
    }
  }
  const ep = this.episodes[a], held = ep?.h ? this._segAt(body, ep.arc) : -99, pg = body.intent.goal?.kind === 'plant' ? body.intent.goal : null;
  if (st.plant && st.plant !== pg) { if (st.plantSeg >= 0) { if (peel) this._ask(a, st.plantSeg, 'plant', 0); else drop(st.plantSeg, 'plant'); } st.plant = null; st.plantSeg = -1; }
  const pj = pg ? Math.max(0, Math.min(S - 1, pg.seg)) : -1, An = peel || (grab && rk.sealBirth) ? anatSpans(X, body.intent.len0, S + 1, this._anat ??= new Float64Array(S + 1)) : null;
  // Under peel the anatomical span bars a seal; otherwise the intent span, with sealBirth only past the anatomical span too
  const long = (i) => (peel ? An[i] : spanStretch(X, I, i)) >= rk.popStretch && !(!peel && An && An[i] < rk.popStretch);
  // A plant skips the refractory, not the stretch: past popStretch it only pops
  if (pg && !st.plant && pg.point?.every(Number.isFinite) && !(grab && long(pj + 1))) {
    const j = pj, r = body.rad[j + 1];
    drop(j, 'plant');
    for (let i = 0; i < 3; i++) A[j * 3 + i] = pg.point[i] + pg.normal[i] * r;
    if (grace) this._plantBirth(a, j, st, pg, r);
    const W = st.plantAt ??= [0, 0, 0];
    W[0] = pg.point[0]; W[1] = pg.point[1]; W[2] = pg.point[2];
    st.kind[j] = 4; st.plant = pg; st.plantSeg = j; st.t0[j] = t; st.cap[j] = bank.segCeil[j]; st.grip[j] = 1;
    this.counts.seals++;
  } else if (pg && st.plantSeg >= 0 && st.plant === pg) {
    const P = pg.point, W = st.plantAt, j = st.plantSeg;
    if ((P[0] !== W[0] || P[1] !== W[1] || P[2] !== W[2]) && Number.isFinite(P[0] + P[1] + P[2])) {
      for (let i = 0; i < 3; i++) { A[j * 3 + i] = P[i] + pg.normal[i] * body.rad[j + 1]; W[i] = P[i]; }
      if (grace) { st.prim[j] = -1; for (let i = 0; i < 3; i++) { st.P[j * 3 + i] = P[i]; st.N[j * 3 + i] = pg.normal[i]; } }
    }
  }
  let np = 0;
  const fc = 1 - Math.exp(-dt / Math.max(1e-3, k.capTau));
  for (let j = 0; j < S; j++) {
    const g = a * S + j, i = j + 1, o = i * 3, kind = this.touchKind[g], entry = this.touchEntry[g], plant = st.kind[j] === 4;
    if (peel && st.kind[j] && (st.pKind[j] || st.req[j] || st.pAt[j] === st.pAt[j])) {
      if (!st.pKind[j] && !st.req[j] && st.pAt[j] <= t) this._peelStart(a, j, rk.peelTime, st.pWhy[j] === 'pop' ? PEEL.pop : PEEL.let, st.pWhy[j], st.pRest[j]);
      if (st.kind[j] === 2) this._toyHold(a, j, dt);
      continue;
    }
    if (!plant) {
      if (Math.abs(j - held) <= k.gripSkip) { if (peel && st.kind[j]) ask(j, 'grip', 0); else drop(j, 'grip'); continue; }
      const want = !hushed && bank.segSealed[j] > 0 && !(this.refr[g] > t) && (kind === 1 || (kind === 2 && rk.toySeals && !!entry && !this._ignored(a, entry)) || (grab && !kind && st.kind[j] > 0));
      if (st.kind[j]) {
        const why = hushed ? 'intent' : (kind && kind !== st.kind[j]) || (kind === 2 && entry !== st.toy[j]) ? 'touch' : this.refr[g] > t ? 'rest'
          : !want && t - st.at[j] > rk.sealGrace && !(grab && t - st.t0[j] < st.beat[j]) ? 'grace' : null;
        if (why && peel) { ask(j, why, 0); continue; }
        if (why) drop(j, why);
        else if (want) st.at[j] = t;
      }
      // Grabby: a patch already past popStretch would pop on the spot; under grace a recoiling arm seals nothing, and a seal needs a nameable surface
      if (!st.kind[j] && want && !(grab && long(i)) && (!grace || (intent > INTENT.none && this._sealBirth(a, j, st, body, kind, entry)))) {
        st.kind[j] = kind; st.toy[j] = kind === 2 ? entry : null; st.at[j] = st.t0[j] = t; st.grip[j] = this._scale[j] || 1; st.cap[j] = grab ? bank.segHard[j] * st.grip[j] : bank.segCeil[j];
        if (!grace && kind === 2) {
          pose(entry);
          const vx = X[o] - c[0], vy = X[o + 1] - c[1], vz = X[o + 2] - c[2];
          rotate(-q[0], -q[1], -q[2], q[3], vx, vy, vz, A, j * 3);
        } else if (!grace) { A[j * 3] = X[o]; A[j * 3 + 1] = X[o + 1]; A[j * 3 + 2] = X[o + 2]; }
        st.lift[j] = -1;
        if (grab) {
          const g0 = body.intent.goal;
          st.beat[j] = !g0 || g0.kind === 'still' ? sampleHold(rk.sealBeat, rk.sealBeatSd, this.sealRng[a]) : 0;
          toFrame(Fr, G[o], G[o + 1], G[o + 2], st.loc, j * 3);
        }
        this.counts.seals++;
      }
      if (!st.kind[j]) continue;
    }
    st.cap[j] += (bank.segCeil[j] - st.cap[j]) * fc;
    const ceil = Math.max(k.minGrip, st.cap[j]);
    let ax = A[j * 3], ay = A[j * 3 + 1], az = A[j * 3 + 2];
    if (st.kind[j] === 2) {
      pose(st.toy[j]);
      rotate(q[0], q[1], q[2], q[3], ax, ay, az, f3, 0);
      ax = f3[0] + c[0]; ay = f3[1] + c[1]; az = f3[2] + c[2];
      // Pose this anchor goes out at; next tick's read-back and reprojection must use it
      if (grace) { const P = st.pose, w = j * 7; P[w] = c[0]; P[w + 1] = c[1]; P[w + 2] = c[2]; P[w + 3] = q[0]; P[w + 4] = q[1]; P[w + 5] = q[2]; P[w + 6] = q[3]; }
    }
    if (grab) {
      // Judged on the program's pose in the arm's frame, so body motion or contact bending never reads as moving on; inside its beat a seal holds against beatLift times the draw
      // Drag relax lengthening the arm carries a firm hold's point along on purpose
      if (!plant && !(peel && this.relaxing[a] && st.int[j] === INTENT.firm && body.intent.goal === this._relaxGoal[a])) {
        const L = toFrame(Fr, G[o], G[o + 1], G[o + 2], this._f3c ??= [0, 0, 0]), l = j * 3, lift = rk.sealLift * (t - st.t0[j] < st.beat[j] ? rk.beatLift : 1);
        if (Math.hypot(L[0] - st.loc[l], L[1] - st.loc[l + 1], L[2] - st.loc[l + 2]) > lift) { if (peel) ask(j, 'lift', rk.sealRest); else { drop(j, 'lift'); this.refr[g] = t + rk.sealRest; } continue; }
      }
    } else {
      // Measured from the gap at sealing, since the intent chain rides off the rod by its sag.
      const gap = Math.hypot(I[o] - ax, I[o + 1] - ay, I[o + 2] - az);
      if (st.lift[j] < 0) st.lift[j] = gap;
      if (!plant && gap - st.lift[j] > rk.sealLift) { drop(j, 'lift'); this.refr[g] = t + sk.refractory; continue; }
    }
    if (rod.sealed[i]) {
      rod.sealForce(i, f3);
      const F = Math.hypot(f3[0], f3[1], f3[2]);
      if (!rod.knobs.sealBreak && t - st.t0[j] > k.breakGrace * dt && F > ceil * k.breakMargin) { tear(j, F, ceil, 'margin'); continue; }
      if (st.kind[j] === 2) this.phys.impulseAt(st.toy[j], -f3[0] * dt, -f3[1] * dt, -f3[2] * dt, ax, ay, az);
    }
    if (grace) {
      const P6 = this._pendA, w = np * 6, N = st.N, l = j * 3;
      P6[w] = ax; P6[w + 1] = ay; P6[w + 2] = az;
      if (st.kind[j] === 2) rotate(q[0], q[1], q[2], q[3], N[l], N[l + 1], N[l + 2], P6, w + 3);
      else { P6[w + 3] = N[l]; P6[w + 4] = N[l + 1]; P6[w + 5] = N[l + 2]; }
      this._pend[np++] = j;
      continue;
    }
    if (!rod.sealed[i]) st.s0[j] = spanStretch(X, I, i);
    // Limits drop when grace goes off, or the sliding anchor yo-yos
    if (rod.sLim?.[i]) rod.seal(i, ax, ay, az, { compliance: rk.sealCompliance, maxForce: ceil, shear: Infinity, adhesion: Infinity });
    else rod.seal(i, ax, ay, az, { compliance: rk.sealCompliance, maxForce: ceil });
    this.sealStats.live++;
  }
  if (!grace) return;
  if (peel) this._ripple(a);
  // One budget per arm: touchArmN while feeling, firmMul times the task's force while working, shared over seals by contact quality (sealed suckers × how squarely the patch faces), capped at a patch's hard ceiling
  const firm = intent === INTENT.firm, Bt = Math.max(0, rk.touchArmN), B = firm ? Math.max(Bt, rk.firmMul * this.sealTask[a]) : intent === INTENT.none ? 0 : Bt;
  this.sealBudget[a] = B;
  const P6 = this._pendA, J = this._pend, Q = this._pendQ ??= new Float64Array(S), share = Math.max(0, Math.min(1, rk.adhesionShare));
  let sum = 0;
  for (let m = 0; m < np; m++) {
    const j = J[m], p = j * 3, w = m * 6;
    const f = facing(body.SK, j, X[p + 3] - X[p], X[p + 4] - X[p + 1], X[p + 5] - X[p + 2], -P6[w + 3], -P6[w + 4], -P6[w + 5]);
    sum += Q[m] = Math.max(1, bank.segSealed[j]) * Math.max(0.05, f);
  }
  const nrm = this._nIss ??= [0, 0, 0];
  for (let m = 0; m < np; m++) {
    const j = J[m], i = j + 1, o = i * 3, w = m * 6, part = Q[m] / sum, hard = bank.segHard[j] * (st.grip[j] || 1), fresh = !rod.sealed[i];
    let cap = Math.min(part * B, hard);
    if (!fresh && st.int[j] < intent) st.riseT[j] = t;
    st.int[j] = intent;
    if (st.riseT[j] >= 0) {
      const u = rk.firmTau > 0 ? (t - st.riseT[j]) / rk.firmTau : 1, from = Math.min(part * Bt, hard);
      if (u >= 1) st.riseT[j] = -1; else cap = from + (cap - from) * u;
    }
    const cc = firm ? rk.firmCompliance : rk.touchCompliance, sh = Math.max(1e-6, (1 - share) * cap), ad = Math.max(1e-6, share * cap);
    nrm[0] = P6[w + 3]; nrm[1] = P6[w + 4]; nrm[2] = P6[w + 5];
    // A new seal farther off its surface than adhesion could draw in would let go at once
    const off = (X[o] - P6[w]) * nrm[0] + (X[o + 1] - P6[w + 1]) * nrm[1] + (X[o + 2] - P6[w + 2]) * nrm[2];
    const ok = !(fresh && off > ad * cc) && rod.seal(i, P6[w], P6[w + 1], P6[w + 2], { compliance: cc, maxForce: Math.max(k.minGrip, st.cap[j]), shear: sh, adhesion: ad, normal: nrm });
    if (ok) { if (fresh) st.s0[j] = spanStretch(X, I, i); st.shear[j] = sh; st.adh[j] = ad; this.sealStats.live++; continue; }
    if (!fresh) { if (st.kind[j] === 4) st.plantSeg = -1; drop(j, 'lost'); rest(j); continue; }
    st.kind[j] = 0; st.toy[j] = null; this.counts.seals--;
    if (st.plantSeg === j) { st.plant = null; st.plantSeg = -1; }
  }
}

export function _readBack(st, body, j) {
  const rod = body.rod, i = j + 1, l = j * 3, s = this._sb ??= [0, 0, 0], m = this._sn ??= [0, 0, 0];
  rod.sealAnchor(i, s); rod.sealNormal(i, m);
  for (let c = 0; c < 3; c++) { st.A[l + c] = s[c]; st.N[l + c] = m[c]; }
  if (st.kind[j] === 2) this._toToy(st.pose, j * 7, st.A, null, st.N, l);
}

/* A toy seal ending here already acted on the rod through this step, so the toy still takes its reaction. */
export function _react(a, j, dt) {
  const st = this.seals[a], rod = this.rods[a].rod, f3 = this._f3, q = this._q, c = this._c, A = st.A, toy = st.toy[j];
  if (st.kind[j] !== 2 || !toy) return;
  rod.sealForce(j + 1, f3);
  if (!(f3[0] || f3[1] || f3[2])) return;
  const w = this._f3b ??= [0, 0, 0], p = toy.body.GetPosition(), r = toy.body.GetRotation();
  c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
  rotate(q[0], q[1], q[2], q[3], A[j * 3], A[j * 3 + 1], A[j * 3 + 2], w, 0);
  this.phys.impulseAt(toy, -f3[0] * dt, -f3[1] * dt, -f3[2] * dt, w[0] + c[0], w[1] + c[1], w[2] + c[2]);
}

export function _drop(a, j, why, dt) {
  const st = this.seals[a], rod = this.rods[a].rod;
  if (st.kind[j]) {
    this._react(a, j, dt);
    const f = rod.sealForce(j + 1, this._f3r ??= [0, 0, 0]), F = Math.hypot(f[0], f[1], f[2]);
    rod.unseal(j + 1); this.counts.sealDrops++; this._sealEnd(a, j, why, F);
  }
  st.kind[j] = 0; st.toy[j] = null;
  this._peelClear(st, j);
}

/* A letting-go toy seal still rides its toy: pose-carried anchor and normal, reaction on the toy, limits left to the peel */
export function _toyHold(a, j, dt) {
  const st = this.seals[a], rod = this.rods[a].rod, i = j + 1, toy = st.toy[j], q = this._q, c = this._c, f3 = this._f3, l = j * 3;
  if (!toy || !rod.sealed[i]) return;
  const w = this._f3b ??= [0, 0, 0], nr = this._nIss ??= [0, 0, 0], p = toy.body.GetPosition(), r = toy.body.GetRotation();
  c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
  const P = st.pose, o = j * 7;
  P[o] = c[0]; P[o + 1] = c[1]; P[o + 2] = c[2]; P[o + 3] = q[0]; P[o + 4] = q[1]; P[o + 5] = q[2]; P[o + 6] = q[3];
  rotate(q[0], q[1], q[2], q[3], st.A[l], st.A[l + 1], st.A[l + 2], w, 0);
  const ax = w[0] + c[0], ay = w[1] + c[1], az = w[2] + c[2];
  rotate(q[0], q[1], q[2], q[3], st.N[l], st.N[l + 1], st.N[l + 2], nr, 0);
  rod.sealForce(i, f3);
  this.phys.impulseAt(toy, -f3[0] * dt, -f3[1] * dt, -f3[2] * dt, ax, ay, az);
  rod.seal(i, ax, ay, az, { compliance: rod.sC[i], maxForce: rod.sMax[i], normal: nr });
}

/* Arm a's sucker intent once claims settle: nothing recoiling, firm holding or standing, touch feeling; a recruiter's assignment speaks after a reflex and a grip */
export function _intent(a) {
  const k = this.knobs, arm = this.arms[a], g = arm.goal, ep = this.episodes[a], own = this.assigned[a];
  let intent = INTENT.touch, task = 0;
  if (g?.kind === 'recoil') intent = INTENT.none;
  // A grip's job is the pull its tear rule judges (fEma), not the tear threshold
  else if (ep?.h) { intent = INTENT.firm; task = Math.max(k.minGrip, ep.fEma); }
  else if (own) { intent = own.intent; task = own.task ?? 0; }
  else if (g?.kind === 'plant') { intent = INTENT.firm; task = this._footTask(a, g); }
  else if (g?.kind === 'fetch' || (g?.kind === 'hold' && !g.loco && this.track[a])) { intent = INTENT.firm; task = k.minGrip; }
  this.sealIntent[a] = intent; this.sealTask[a] = task;
  return intent;
}

/* Force a foot's job asks for: locomotion's spring cap, on a wall at least its share of the hand-over-hand rule; capCalm while no cap is set (the planting tick, or the bench) */
export function _footTask(a, g) {
  const m = this.mantle, cap = m.armMode?.[a] === 1 ? m.armCap?.[a] : NaN;
  let f = cap > 0 && Number.isFinite(cap) ? cap : LOCO_KNOBS.capCalm;
  if (g.normal && !(g.normal[1] > LOCO_KNOBS.floorCos)) {
    const C = CLIMB_KNOBS, wN = typeof m.weightInWater === 'function' ? m.weightInWater(true) : C.weightN;
    f = Math.max(f, C.holdSafety * wN / C.minWallHolds);
  }
  return f;
}

/* New seal on segment j under grace: node laid onto the touched surface by that primitive's raw distance (so the first reprojection agrees), at the node's radius; toy frame for a toy; false if no surface */
export function _sealBirth(a, j, st, body, kind, entry) {
  const i = j + 1, o = i * 3, X = body.X, p = this.touchPrim[a * this.S + j], n = this._nb ??= [0, 0, 0];
  if (p < 0 || (kind === 2) !== (p >= this._looseAt)) return false;
  const P = st.pose, w = j * 7;
  if (kind === 2) {
    const b = entry.body, bp = b.GetPosition(), bq = b.GetRotation();
    P[w] = bp.GetX(); P[w + 1] = bp.GetY(); P[w + 2] = bp.GetZ(); P[w + 3] = bq.GetX(); P[w + 4] = bq.GetY(); P[w + 5] = bq.GetZ(); P[w + 6] = bq.GetW();
  }
  this._surfAt = p; this._surfPose = kind === 2 ? P : null; this._surfO = w;
  const d = this._surface(X[o], X[o + 1], X[o + 2], n), nl = Math.hypot(n[0], n[1], n[2]), r = body.rad[i], sh = d - r;
  if (!Number.isFinite(d) || !(nl > 1e-9) || !Number.isFinite(nl) || Math.abs(sh) > r) return false;
  for (let c = 0; c < 3; c++) n[c] /= nl;
  const A = st.A, N = st.N, C = st.P, l = j * 3;
  for (let c = 0; c < 3; c++) { A[l + c] = X[o + c] - n[c] * sh; C[l + c] = X[o + c] - n[c] * d; N[l + c] = n[c]; }
  if (kind === 2) this._toToy(P, w, A, C, N, l);
  st.prim[j] = p; st.int[j] = this.sealIntent[a]; st.riseT[j] = -1; st.pre[j] = NaN; st.slip0[j] = 0;
  return true;
}

/* Plant foot under grace: the plant's point and normal unless the surface's raw normal disagrees past the re-issue tolerance; a loose thing's foot (a haul's) is the carry's to move, never reprojected */
export function _plantBirth(a, j, st, pg, r) {
  const p = this._primOf(pg.entry), A = st.A, N = st.N, C = st.P, l = j * 3, n = this._nb ??= [0, 0, 0], m = this._mb ??= [0, 0, 0];
  const gl = Math.hypot(pg.normal[0], pg.normal[1], pg.normal[2]) || 1;
  for (let c = 0; c < 3; c++) n[c] = pg.normal[c] / gl;
  const fixed = p >= 0 && p < this._looseAt;
  if (fixed) {
    this._surfAt = p; this._surfPose = null;
    const d = this._surface(pg.point[0], pg.point[1], pg.point[2], m), ml = Math.hypot(m[0], m[1], m[2]);
    if (Number.isFinite(d) && ml > 1e-9 && (m[0] * n[0] + m[1] * n[1] + m[2] * n[2]) / ml < NORMAL_AGREE) for (let c = 0; c < 3; c++) n[c] = m[c] / ml;
  }
  for (let c = 0; c < 3; c++) { C[l + c] = pg.point[c]; N[l + c] = n[c]; A[l + c] = pg.point[c] + n[c] * r; }
  st.prim[j] = fixed ? p : -1; st.int[j] = this.sealIntent[a]; st.riseT[j] = -1; st.pre[j] = NaN; st.slip0[j] = 0;
}

/* One held seal after the step: why it ends (over adhesion, slid past its limit, surface lost), or null with its anchor laid back on the surface into st.A and st.N (a toy's at the step's pose) */
export function _sealHeld(a, j, st, body) {
  const rod = body.rod, rk = this.rodKnobs, i = j + 1, toy = st.kind[j] === 2, p = st.prim[j], w = j * 7, l = j * 3;
  if (rod.sealOver[i]) return 'over';
  if (rod.sealSlip(i) > (st.int[j] === INTENT.firm ? (this.relaxing?.[a] ? rk.dragSlipMax : rk.slipMax) : rk.touchSlipMax)) return 'slip';
  if (p >= 0) {
    this._surfAt = p; this._surfPose = toy ? st.pose : null; this._surfO = w; this._surfD = NaN;
    // Sand facets tilt under a still anchor from weight and digging: only a sudden turn is an edge
    const r = body.rad[i], P = this.allSdf.prims[p];
    const code = reprojectSeal(rod, i, this._surface, r, this.primEntry[p]?.tag === 'sand' ? SAND_EDGE : P.type === 'field' && P.solid ? FIELD_EDGE : undefined);
    st.pre[j] = Math.abs(this._surfD - r);
    if (code !== REPROJECT.on) return REPROJECT_WHY[code];
  }
  const A = st.A, N = st.N, s = this._sb ??= [0, 0, 0], m = this._sn ??= [0, 0, 0];
  rod.sealAnchor(i, s); rod.sealNormal(i, m);
  for (let c = 0; c < 3; c++) { A[l + c] = s[c]; N[l + c] = m[c]; }
  if (toy) this._toToy(st.pose, w, A, null, N, l);
  return null;
}

/* World anchor, contact point, and normal at l into the frame of the toy posed at P[w..w+7]. */
export function _toToy(P, w, A, C, N, l) {
  const qx = -P[w + 3], qy = -P[w + 4], qz = -P[w + 5], qw = P[w + 6];
  rotate(qx, qy, qz, qw, A[l] - P[w], A[l + 1] - P[w + 1], A[l + 2] - P[w + 2], A, l);
  if (C) rotate(qx, qy, qz, qw, C[l] - P[w], C[l + 1] - P[w + 1], C[l + 2] - P[w + 2], C, l);
  rotate(qx, qy, qz, qw, N[l], N[l + 1], N[l + 2], N, l);
}

/* Resets beat streams to their seeds and clears seal history (boot, scenario clean slate) */
export function _freshSeals() {
  const seed = this._sealSeed;
  this.sealRng = this.arms.map((arm) => mulberry32(((seed * 2654435761) ^ ((arm.index + 1) * 0x9E3779B1) ^ 0x5EA15) >>> 0));
  // Seal ends, newest last (sealLogSize), reasons tallied in sealEnds
  this.sealLog = [];
  this.sealEnds = {};
  this.sealStats = { live: 0, stretch: 0, stretchMax: 0, anat: 1, pops: 0, popHard: 0, lastPop: null };
}

/* One seal's end for the readout and checks: arm, segment, kind, hold time, reason, N borne in the last step; read by nothing else */
export function _sealEnd(a, j, why, force = 0, peel = null) {
  const st = this.seals[a], log = this.sealLog, rec = { t: this.time, a, j, kind: st.kind[j], life: this.time - st.t0[j], beat: st.beat[j], end: why, force, intent: st.int?.[j] ?? 0 };
  if (peel) rec.peel = peel;
  log.push(rec);
  if (log.length > this.sealLogSize) log.shift();
  this.sealEnds[why] = (this.sealEnds[why] ?? 0) + 1;
}
