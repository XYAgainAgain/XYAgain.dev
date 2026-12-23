import { section } from './sections.js';

export const WRENCH_WINDOW = 1800;


export function rodStat(arm, rod, out) {
  const A = arm.X, B = rod.X, n = arm.n, v = rod.rod.v, t = (n - 1) * 3;
  let sum = 0, max = 0, vm = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(B[i * 3] - A[i * 3], B[i * 3 + 1] - A[i * 3 + 1], B[i * 3 + 2] - A[i * 3 + 2]);
    sum += d * d; if (d > max) max = d;
  }
  for (let i = 0; i < v.length; i += 3) vm = Math.max(vm, Math.hypot(v[i], v[i + 1], v[i + 2]));
  out.tipLag = Math.hypot(B[t] - A[t], B[t + 1] - A[t + 1], B[t + 2] - A[t + 2]);
  out.shapeRms = Math.sqrt(sum / n); out.shapeMax = max;
  out.rootN = Math.hypot(...rod.rod.rootForce); out.rootNm = Math.hypot(...rod.rod.rootTorque);
  out.kinetic = rod.kinetic();
  out.speedMax = vm;
  return out;
}

export function coupledLine(A) {
  const c = A.coupled;
  if (!A.coupling) return 'Into her shared solve off: each rod steps alone';
  if (!c) return 'Into her shared solve on, no rod joined this tick';
  let n = 0, one = 0;
  for (let a = 0; a < A.joined.length; a++) { n += A.joined[a]; one += A.oneWay[a]; }
  const dt = A.coupledDt > 0 ? A.coupledDt : 1, mN = (v) => (Math.hypot(v[0], v[1], v[2]) / dt * 1000);
  return `Into her ${n} rods, ${one} one-way   push ${mN(c.impulseP).toFixed(0)} mN   twist ${mN(c.impulseL).toFixed(1)} mN·m   S ${c.S}, ${c.iters} iters   gap ${(c.gap * 1000).toFixed(2)} mm, ${(c.gapTurn * 180 / Math.PI).toFixed(2)}°${c.failed ? `   FAILED ${c.failed}` : ''}${c.refused ? '   REFUSED' : ''}`;
}

export function clearLine(A) {
  const k = A.rodKnobs, t = { capped: 0, pushed: 0, reverted: 0, folded: 0 };
  let worst = 0;
  for (const r of A.rods) {
    if (!r) continue;
    for (const key in t) t[key] += r.clearStats[key];
    for (let j = 0; j < r.n - 1; j++) {
      const X = r.X, l = Math.hypot(X[3 * j + 3] - X[3 * j], X[3 * j + 4] - X[3 * j + 1], X[3 * j + 5] - X[3 * j + 2]) / r.len0[j];
      if (l > worst) worst = l;
    }
  }
  if (!k.clear) return `Clear    off   worst stretch ${worst.toFixed(2)}×`;
  return `Clear    caps ${t.capped}   pushes ${t.pushed}   undone ${t.reverted}   folds ${t.folded}   worst stretch ${worst.toFixed(2)}×${k.stretchCap > 0 ? ` of ${k.stretchCap}×` : ''}`;
}

export function gatherLine(A) {
  const k = A.rodKnobs;
  if (!k.gather) return 'Gather   off';
  const w = [];
  A.rods.forEach((r) => { if (r) w.push(Math.round((r.gatherW ?? 0) * 100)); });
  return `Gather   ${w.join(' ')} %   relaxes in ${k.relaxTau} s`;
}

export function worstOf(stats, f) {
  let best = -1;
  for (let i = 0; i < stats.length; i++) if (best < 0 || f(stats[i]) > f(stats[best])) best = i;
  return best;
}

export class RodDiag {
  constructor(arms, { view = null, limp = 0.15, holdLocked = false } = {}) {
    this.arms = arms;
    this.slots = arms.rods.map((r, s) => (r ? s : -1)).filter((s) => s >= 0);
    this.stats = this.slots.map(() => ({ tipLag: 0, shapeRms: 0, shapeMax: 0, rootN: 0, rootNm: 0, kinetic: 0, speedMax: 0 }));
    // Wrench sign follows `rootForce`: load from the arm onto the mount.
    this.wrench = this.slots.map(() => ({ rod: null, id: null, n: 0, k: 0, P: null, P2: null, last: new Float64Array(12) }));
    this.limpStiff = limp;
    this.limp = false;
    this.pick = 0;
    this._controls(view, holdLocked);
  }

  /* Sample after the arm tick at fixed `dt` for the bench. */
  tick(dt) {
    if (!(dt > 0)) return;
    for (let i = 0; i < this.slots.length; i++) {
      const arm = this.arms.arms[this.slots[i]], rod = this.arms.rods[this.slots[i]];
      rodStat(arm, rod, this.stats[i]);
      this._wrench(this.wrench[i], arm, rod, dt);
    }
  }

  /* Uses rod node masses and external loads. Omits drag and added mass. */
  _wrench(W, arm, rod, dt) {
    const X = arm.X, r = rod.rod, m = r.mN, e = r.ext, k = this.arms.rodKnobs, gy = k.weightFactor * k.gravity, L = W.last;
    const ready = W.k >= 2 && rod.started;
    let fx = e[0], fy = e[1] + m[0] * gy, fz = e[2], tx = 0, ty = 0, tz = 0;
    if (ready) {
      const P = W.P, Q = W.P2, i2 = 1 / (dt * dt);
      for (let i = 1; i < arm.n; i++) {
        const o = i * 3;
        const gx = e[o] - m[i] * (X[o] - 2 * P[o] + Q[o]) * i2;
        const gyy = e[o + 1] + m[i] * gy - m[i] * (X[o + 1] - 2 * P[o + 1] + Q[o + 1]) * i2;
        const gz = e[o + 2] - m[i] * (X[o + 2] - 2 * P[o + 2] + Q[o + 2]) * i2;
        const rx = X[o] - X[0], ry = X[o + 1] - X[1], rz = X[o + 2] - X[2];
        fx += gx; fy += gyy; fz += gz;
        tx += ry * gz - rz * gyy; ty += rz * gx - rx * gz; tz += rx * gyy - ry * gx;
      }
    }
    (W.P2 ??= new Float64Array(X.length)).set(W.P ?? X);
    (W.P ??= new Float64Array(X.length)).set(X);
    W.k = rod.started ? W.k + 1 : 0;
    if (!ready) return;
    W.rod ??= new Float32Array(WRENCH_WINDOW * 6);
    W.id ??= new Float32Array(WRENCH_WINDOW * 6);
    const F = r.rootForce, T = r.rootTorque, o = (W.n++ % WRENCH_WINDOW) * 6;
    L[0] = F[0]; L[1] = F[1]; L[2] = F[2]; L[3] = T[0]; L[4] = T[1]; L[5] = T[2];
    L[6] = fx; L[7] = fy; L[8] = fz; L[9] = tx; L[10] = ty; L[11] = tz;
    for (let c = 0; c < 6; c++) { W.rod[o + c] = L[c]; W.id[o + c] = L[6 + c]; }
  }

  setLimp(v) {
    this.limp = !!v;
    for (const s of this.slots) this.arms.rods[s].stiff = this.limp ? this.limpStiff : 1;
  }

  reset() { for (const s of this.slots) this.arms.rods[s].reset(); }

  get picked() { return this.slots.length ? this.arms.rods[this.slots[this.pick % this.slots.length]].index : -1; }

  describe(rootLabel = 'Root', tail = '') {
    const A = this.arms, k = A.rodKnobs, rs = A.rodStats(), cm = (v) => (v * 100).toFixed(1), many = this.slots.length > 1, st = this.stats;
    // Tank rod stats are sampled at readout cadence.
    this.slots.forEach((s, i) => rodStat(A.arms[s], A.rods[s], st[i]));
    const lines = [`Rod      ${many ? `${this.slots.length} arms, ` : ''}${A.shadow ? 'shadow' : 'drive'}   E ${k.E0.toExponential(1)} Pa × ${k.tipStiff} at the tip, braced +${k.braceGain}×   rest ${k.rest}   hold ${A.shadow ? 'its arm' : k.hold}${this.limp ? '   LIMP' : ''}`];
    if (many) {
      const arm = (i) => A.rods[this.slots[i]].index, sh = worstOf(st, (x) => x.shapeRms), sp = worstOf(st, (x) => x.speedMax), pu = worstOf(st, (x) => x.rootN);
      lines.push(`Tip lag  ${this.slots.map((s, i) => `${A.rods[s].index} ${cm(st[i].tipLag)}`).join('  ')} cm`);
      lines.push(`Worst    shape rms ${cm(st[sh].shapeRms)} cm (arm ${arm(sh)})   fastest ${st[sp].speedMax.toFixed(2)} m/s (arm ${arm(sp)})   pull ${(st[pu].rootN * 1000).toFixed(0)} mN (arm ${arm(pu)})   motion ${(st.reduce((s, x) => s + x.kinetic, 0) * 1000).toFixed(2)} mJ in all`);
    }
    if (A.canCouple) lines.push(coupledLine(A));
    for (const i of many ? [this.pick % this.slots.length] : this.slots.keys()) {
      const s = this.slots[i], x = st[i], rod = A.rods[s], tag = many || rootLabel === 'Root' ? `arm ${rod.index}  ` : '';
      lines.push(`Lag      ${tag}tip ${cm(x.tipLag)} cm   shape rms ${cm(x.shapeRms)} cm, max ${cm(x.shapeMax)} cm   fastest ${x.speedMax.toFixed(2)} m/s${rod.mass ? `   ${Math.round(rod.mass * 1000)} g` : ''}`);
      lines.push(`${rootLabel.padEnd(9)}${tag}pull ${(x.rootN * 1000).toFixed(0)} mN   twist ${(x.rootNm * 1000).toFixed(1)} mN·m   motion ${(x.kinetic * 1000).toFixed(2)} mJ`);
      const W = A.rootLoad.subarray(s * 6, s * 6 + 6);
      if (k.wrench && !A.shadow) lines.push(`Into her ${tag}pull ${(Math.hypot(W[0], W[1], W[2]) * 1000).toFixed(0)} mN   twist ${(Math.hypot(W[3], W[4], W[5]) * 1000).toFixed(1)} mN·m`);
      const L = this.wrench[i].last, idN = Math.hypot(L[6], L[7], L[8]), gap = Math.hypot(L[0] - L[6], L[1] - L[7], L[2] - L[8]);
      if (this.wrench[i].n) lines.push(`ID       ${tag}pull ${(idN * 1000).toFixed(0)} mN   twist ${(Math.hypot(L[9], L[10], L[11]) * 1000).toFixed(1)} mN·m   gap ${idN > 1e-6 ? Math.round(gap / idN * 100) : 0}%`);
    }
    lines.push(clearLine(A));
    lines.push(gatherLine(A));
    lines.push(`Cost     rod${many ? 's' : ''} ${rs.p50.toFixed(3)} ms p50, ${rs.p95.toFixed(3)} p95${tail}`);
    return lines;
  }

  _controls(view, holdLocked) {
    const A = this.arms, k = A.rodKnobs, on = this.slots.length > 0;
    section('rod-debug').add({ key: '5', name: 'Limp', label: () => (this.limp ? 'Limp: on' : 'Limp: off'), run: () => this.setLimp(!this.limp), disabled: !on });
    if (view) section('show').add({ key: 'o', name: 'Ghost', label: () => (view()?.ghost ? 'Ghost: shown' : 'Ghost: hidden'), run: () => { const v = view(); if (v) v.ghost = !v.ghost; }, disabled: !on });
    if (this.slots.length > 1) section('rod').add({ key: 'y', name: 'Rod in detail', label: () => `Detail: arm ${this.picked}`, run: () => { this.pick = (this.pick + 1) % this.slots.length; } });
    section('rod-debug').add({ key: 'k', name: 'Rest source', label: () => `Rest: ${k.rest}`, run: () => { k.rest = k.rest === 'bends' ? 'chain' : k.rest === 'chain' ? 'targets' : 'bends'; }, disabled: !on });
    section('rod-debug').add({ key: 'p', name: 'Contact hold', label: () => `Hold: ${A.shadow ? 'its arm' : k.hold}`, run: () => { k.hold = k.hold === 'rod' ? 'ghost' : k.hold === 'ghost' ? 'off' : 'rod'; }, disabled: !on || holdLocked || A.shadow });
    section('aim').add({ key: 'u', name: 'Current', row: 'sw-arms', rowLabel: 'Water current on the rods', on: () => !!k.current, label: () => (k.current ? 'Current: on' : 'Current: off'), run: () => { k.current = !k.current; }, disabled: !on });
    section('aim').add({ key: '9', name: 'Aim through the rod', row: 'sw-arms', rowLabel: 'Reaches aim through the rod', on: () => !!k.aim, label: () => 'Aim through the rod: ' + (k.aim ? 'on' : 'off'), run: () => { k.aim = !k.aim; }, disabled: !on || holdLocked || A.shadow });
    section('rod').add({ key: 'x', name: 'Reset the rod', label: () => (this.slots.length > 1 ? 'Reset the rods' : 'Reset the rod'), run: () => this.reset(), disabled: !on });
    section('shared').add({ key: '8', name: 'Shared solve', switch: 'couple', on: () => !!A.coupling, label: () => (A.coupling ? 'Shared solve: on' : 'Shared solve: off'), run: () => { A.coupling = !A.coupling; if (!A.coupling) A.handReset(); }, disabled: !A.canCouple });
    if (A.canCouple) this._coupledControls();
    if (!on) return;
    const sci = (v) => v.toExponential(1).replace('e+', 'e');
    const range = (group, label, values, get, set, fmt) => group.add({ type: 'range', name: label, values, get, set, label: () => `${label} ${fmt(get())}` });
    const rod = section('rod');
    range(rod, 'Tissue', [3e4, 1e5, 2e5, 2.6e5, 5e5, 1e6, 2e6, 5e6], () => k.E0, (v) => { k.E0 = v; }, (v) => `${sci(v)} Pa`);
    range(rod, 'Tip ×', [0.1, 0.25, 0.5, 1, 2, 4], () => k.tipStiff, (v) => { k.tipStiff = v; }, (v) => `${v}`);
    range(rod, 'Bracing', [0, 1, 2, 4, 6, 8, 12, 16], () => k.braceGain, (v) => { k.braceGain = v; }, (v) => `+${v}×`);
    range(rod, 'Reach brace', [0, 0.1, 0.25, 0.4, 0.6, 0.8, 1], () => k.reachBrace, (v) => { k.reachBrace = v; }, (v) => `${Math.round(v * 100)}%`);
    range(rod, 'Firm-up', [0.05, 0.1, 0.25, 0.5, 1], () => k.grabTau, (v) => { k.grabTau = v; }, (v) => `${v} s`);
    const aim = section('aim');
    range(aim, 'Aim reach', [0, 0.02, 0.04, 0.08, 0.12], () => k.aimMax, (v) => { k.aimMax = v; }, (v) => `${Math.round(v * 100)} cm`);
    range(aim, 'Aim pace', [0.1, 0.2, 0.3, 0.5, 1], () => k.aimTau, (v) => { k.aimTau = v; }, (v) => `${v} s`);
    range(aim, 'Aim press', [0, 0.002, 0.004, 0.006, 0.01], () => k.aimPress, (v) => { k.aimPress = v; }, (v) => `${(v * 1000).toFixed(0)} mm`);
    range(rod, 'Weight', [0, 0.02, 0.04, 0.08, 0.15, 0.3], () => k.weightFactor, (v) => { k.weightFactor = v; }, (v) => `${Math.round(v * 100)}% g`);
    range(rod, 'Added mass', [0, 0.5, 1], () => k.addedMass, (v) => { k.addedMass = v; }, (v) => `${v}`);
    range(rod, 'Substeps', [1, 2, 3, 4], () => k.substeps, (v) => { k.substeps = v; }, (v) => `${v}`);
    this._graceControls(range);
  }

  _graceControls(range) {
    const k = this.arms.rodKnobs, mm = (v) => `${(v * 1000).toFixed(1)} mm/N`, cm = (v) => `${(v * 100).toFixed(1)} cm`;
    const grip = section('grip');
    grip.add({ name: 'Grip follows intent', switch: 'grace', on: () => !!k.grace, label: () => `Grace: ${k.grace ? 'on' : 'off'}${k.seals ? '' : ' (loads off)'}`, run: () => { k.grace = !k.grace; } });
    range(grip, 'Touch budget', [0.1, 0.2, 0.3, 0.5, 1, 2], () => k.touchArmN, (v) => { k.touchArmN = v; }, (v) => `${v} N an arm`);
    range(grip, 'Adhesion share', [0.3, 0.4, 0.5, 0.6, 0.7, 0.8], () => k.adhesionShare, (v) => { k.adhesionShare = v; }, (v) => `${Math.round(v * 100)}%`);
    range(grip, 'Touch give', [5e-4, 1e-3, 2e-3, 5e-3, 1e-2], () => k.touchCompliance, (v) => { k.touchCompliance = v; }, mm);
    range(grip, 'Firm give', [2.5e-4, 5e-4, 1e-3, 2e-3, 5e-3], () => k.firmCompliance, (v) => { k.firmCompliance = v; }, mm);
    range(grip, 'Firm ×', [1, 1.5, 2, 3, 4], () => k.firmMul, (v) => { k.firmMul = v; }, (v) => `${v}× the task`);
    range(grip, 'Firm-up time', [0, 0.1, 0.25, 0.5, 1], () => k.firmTau, (v) => { k.firmTau = v; }, (v) => `${v} s`);
    range(grip, 'Firm slip', [0.005, 0.01, 0.02, 0.04, 0.08], () => k.slipMax, (v) => { k.slipMax = v; }, cm);
    range(grip, 'Touch slip', [0.02, 0.04, 0.08, 0.15, 0.3], () => k.touchSlipMax, (v) => { k.touchSlipMax = v; }, cm);
    const peel = section('peel');
    peel.add({ name: 'Peel', switch: 'peel', on: () => !!k.peel, label: () => `Peel: ${k.peel ? 'on' : 'off'}${k.grace ? '' : ' (with grace)'}`, run: () => { k.peel = !k.peel; } });
    range(peel, 'Peel time', [0.05, 0.1, 0.2, 0.3, 0.5], () => k.peelTime, (v) => { k.peelTime = v; }, (v) => `${v} s`);
    range(peel, 'Peel stagger', [0, 0.01, 0.02, 0.04, 0.08], () => k.peelStagger, (v) => { k.peelStagger = v; }, (v) => `${Math.round(v * 1000)} ms tip first`);
    range(peel, 'Fast peel', [1, 2, 3, 5, 8], () => k.peelFast, (v) => { k.peelFast = v; }, (v) => `${v} ticks`);
    range(peel, 'Paced from', [1.2, 1.3, 1.35, 1.4, 1.5], () => k.peelStretch, (v) => { k.peelStretch = v; }, (v) => `×${v} strain`);
    range(peel, 'Hard pop', [1.5, 1.55, 1.6, 1.7, 1.8], () => k.popHard, (v) => { k.popHard = v; }, (v) => `×${v} strain`);
    peel.add({ name: 'Strain from birth', switch: 'sealbirth', on: () => !!k.sealBirth, label: () => (k.sealBirth ? 'Strain from a seal\'s birth: on' : 'Strain from a seal\'s birth: off'), run: () => { k.sealBirth = !k.sealBirth; } });
    peel.add({ name: 'Drag relax', row: 'sw-seals', rowLabel: 'Drag relax', on: () => !!k.dragRelax, label: () => `Drag relax: ${k.dragRelax ? 'on' : 'off'}`, run: () => { k.dragRelax = !k.dragRelax; } });
    range(peel, 'Drag rate', [0.25, 0.5, 1, 2], () => k.dragRate, (v) => { k.dragRate = v; }, (v) => `${v} a second`);
    range(peel, 'Drag to', [1.3, 1.4, 1.5, 1.6], () => k.dragMax, (v) => { k.dragMax = v; }, (v) => `×${v}`);
    range(peel, 'Drag recover', [0.1, 0.2, 0.3, 0.5, 1], () => k.dragRecover, (v) => { k.dragRecover = v; }, (v) => `${v} a second`);
    range(peel, 'Drag slip', [0.02, 0.04, 0.06, 0.08, 0.1], () => k.dragSlipMax, (v) => { k.dragSlipMax = v; }, cm);
    const restShape = section('rod-rest');
    range(restShape, 'Rest follow', [0, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2], () => k.restFollow, (v) => { k.restFollow = v; }, (v) => (v > 0 ? `${v} s` : 'tick by tick'));
    restShape.add({ name: 'Segment clearance', switch: 'clear', on: () => !!k.clear, label: () => `Segment clearance: ${k.clear ? 'on' : 'off'}`, run: () => { k.clear = !k.clear; } });
    range(restShape, 'Stretch cap', [0, 1.5, 1.7, 1.9, 2.2, 2.5], () => k.stretchCap, (v) => { k.stretchCap = v; }, (v) => (v > 0 ? `×${v}` : 'off'));
    range(restShape, 'Cut left alone', [0.002, 0.003, 0.005, 0.008, 0.012], () => k.clearTol, (v) => { k.clearTol = v; }, (v) => `${(v * 1000).toFixed(0)} mm`);
    restShape.add({ name: 'Gathered rest', switch: 'gather', on: () => !!k.gather, label: () => `Gathered rest: ${k.gather ? 'on' : 'off'}`, run: () => { k.gather = !k.gather; } });
    range(restShape, 'Relaxes in', [0.3, 0.6, 1, 2, 4], () => k.relaxTau, (v) => { k.relaxTau = v; }, (v) => `${v} s`);
    range(restShape, 'Lets go from', [0, 0.15, 0.3, 0.5], () => k.gatherFrom, (v) => { k.gatherFrom = v; }, (v) => `${Math.round(v * 100)}% rested`);
    range(restShape, 'Let go by', [0.6, 0.75, 0.9, 1], () => k.gatherTo, (v) => { k.gatherTo = v; }, (v) => `${Math.round(v * 100)}% rested`);
    restShape.add({ name: 'Bend limit', switch: 'bends', on: () => !!k.bendLimit, label: () => `Bend limit: ${k.bendLimit ? 'on' : 'off'}`, run: () => { k.bendLimit = !k.bendLimit; } });
    range(restShape, 'Limit at the tip', [0.6, 0.7, 0.8, 0.9, 1.1], () => k.limitTip, (v) => { k.limitTip = v; }, (v) => `${Math.round(v * 180 / Math.PI)}°`);
    range(restShape, 'Limit spring from', [0.7, 0.8, 0.85, 0.9, 0.95], () => k.limitSoft, (v) => { k.limitSoft = v; }, (v) => `${Math.round(v * 100)}%`);
    range(restShape, 'Limit fade', [0, 0.1, 0.2, 0.3, 0.5], () => k.limitTau, (v) => { k.limitTau = v; }, (v) => `${v} s`);
    range(restShape, 'Limit on twist', [0, 0.15, 0.33, 0.5, 1], () => k.limitTwist, (v) => { k.limitTwist = v; }, (v) => `${Math.round(v * 100)}%`);
    range(restShape, 'Limit spring', [0, 3, 5, 10, 20, 40], () => k.limitGain, (v) => { k.limitGain = v; }, (v) => `${v}×`);
    const floor = section('floor');
    range(floor, 'Floor grip', [0, 10, 30, 60, 120], () => k.grip, (v) => { k.grip = v; }, (v) => (v > 0 ? `${v} a second` : 'off'));
    range(floor, 'Grip bears', [0.005, 0.01, 0.02, 0.05, 0.1], () => k.gripMax, (v) => { k.gripMax = v; }, (v) => `${Math.round(v * 1000)} mN a node`);
    range(floor, 'Joints on the floor', [0.03, 0.1, 0.3, 1], () => k.gripSoft, (v) => { k.gripSoft = v; }, (v) => `${Math.round(v * 100)}% stiff`);
  }

  _coupledControls() {
    const k = this.arms.rodKnobs, shared = section('shared');
    shared.add({ type: 'range', name: 'Carry turn', values: [0, 0.04, 0.08, 0.15, 0.3], get: () => k.coupleTurn, set: (v) => { k.coupleTurn = v; }, label: () => `Carry turn ${k.coupleTurn > 0 ? `${(k.coupleTurn * 180 / Math.PI).toFixed(1)}° a tick` : 'unbounded'}` });
    shared.add({ type: 'range', name: 'Hand back over', values: [0, 0.05, 0.1, 0.15, 0.25, 0.4], get: () => k.handRamp, set: (v) => { k.handRamp = v; }, label: () => `Hand back over ${k.handRamp > 0 ? `${k.handRamp} s` : 'one tick'}` });
    shared.add({ name: 'Leave ramp', switch: 'leaveramp', on: () => !!k.leaveRamp, label: () => (k.leaveRamp ? 'Leave ramp: on' : 'Leave ramp: off'), run: () => { k.leaveRamp = !k.leaveRamp; } });
    shared.add({ type: 'range', name: 'Ramp loads over', values: [0, 0.01, 0.02, 0.03, 0.05], get: () => k.handOver, set: (v) => { k.handOver = v; }, label: () => `Ramp loads over ${k.handOver > 0 ? `${Math.round(k.handOver * 100)} cm/s a tick` : 'any'}` });
    shared.add({ type: 'range', name: 'Shared extra iterations', values: [0, 1, 2, 3], get: () => k.coupleExtra, set: (v) => { k.coupleExtra = v; }, label: () => `Shared extra iterations ${k.coupleExtra}` });
    shared.add({ name: 'Stroke bracing', row: 'sw-arms', rowLabel: 'Strokes are braced', on: () => !k.looseStroke, label: () => 'Stroke bracing: ' + (k.looseStroke ? 'off' : 'on'), run: () => { k.looseStroke = !k.looseStroke; } });
  }
}
