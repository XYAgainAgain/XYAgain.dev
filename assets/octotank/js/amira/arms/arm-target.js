import { aimStep } from './arm-rod.js';
import { clearOf } from './aim-clear-core.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

/* Slots across a shared toy, ordered by root position */
export function _slots() {
  const T = this.track, arms = this.arms, k = this.knobs, c = this._c;
  this.slot.fill(0);
  for (let a = 0; a < arms.length; a++) {
    const toy = T[a];
    if (!toy || arms[a].goal?.tip) continue;
    let first = true;
    for (let b = 0; b < a; b++) if (T[b] === toy && !arms[b].goal?.tip) first = false;
    if (!first) continue;
    const group = [];
    for (let b = a; b < arms.length; b++) if (T[b] === toy && !arms[b].goal?.tip) group.push(b);
    if (group.length < 2) continue;
    const p = toy.body.GetPosition(), x = p.GetX(), z = p.GetZ();
    // Perpendicular to the toy-to-mantle line, in the floor plane
    this.mantle.centroid(c);
    let ax = -(c[2] - z), az = c[0] - x;
    const al = Math.hypot(ax, az) || 1;
    ax /= al; az /= al;
    group.sort((m, n) => ((arms[m].frame.p[0] - x) * ax + (arms[m].frame.p[2] - z) * az) - ((arms[n].frame.p[0] - x) * ax + (arms[n].frame.p[2] - z) * az));
    let width = 0;
    const B = this.bodies;
    for (const b of group) width += 2 * B[b].rad[arms[b].gripAt] + k.slotGap;
    let at = -width / 2;
    for (const b of group) { const w = 2 * B[b].rad[arms[b].gripAt] + k.slotGap; this.slot[b] = at + w / 2; at += w; }
    for (const b of group) { this.slotDir[b * 2] = ax; this.slotDir[b * 2 + 1] = az; }
  }
}

export function _follow(a, arm) {
  const g = arm.goal;
  if (!g || g.kind === 'lead') this.track[a] = null;
  else if (g.kind === 'fetch') {
    const o = this._o, st = this.fetchStand[a];
    g.target[0] = this._mouth[0] + o[0] * st; g.target[1] = this._mouth[1] + o[1] * st; g.target[2] = this._mouth[2] + o[2] * st;
    // Stowed thing sits out toward the arm's base; no room under the crown on the floor
    const out = this.fetchOut[a], N = this.rootsN, nl = Math.hypot(N[a * 3], N[a * 3 + 2]);
    if (out > 0 && nl > 1e-6) { g.target[0] += (N[a * 3] / nl) * out; g.target[2] += (N[a * 3 + 2] / nl) * out; }
  }
  // Followed while the bend travels, then held: chasing a shoved toy carries it off
  else if (this.track[a]) {
    if (g.kind === 'reach') { this._toyTarget(a, this.track[a], g.target); if (!this.aimOk) this.blocked.unclear(a); }
    const p = this.track[a].body.GetPosition();
    if (g.face) { g.face[0] = p.GetX(); g.face[1] = p.GetY(); g.face[2] = p.GetZ(); }
  }
}

/* Reach aims at the toy's near top; a tip grip aims at its near side */
export function _toyTarget(a, toy, out) {
  const arm = this.arms[a], body = this.bodies[a], p = toy.body.GetPosition(), root = arm.frame.p;
  const x = p.GetX(), y = p.GetY(), z = p.GetZ();
  const sz = toy.size, size = toy.kind === 'sphere' ? sz[0] : toy.kind === 'box' ? Math.min(sz[0], sz[1], sz[2]) : sz[1];
  let dx = root[0] - x, dy = root[1] - y, dz = root[2] - z;
  if (arm.goal?.tip) {
    const l = Math.hypot(dx, dy, dz);
    const off = l > 1e-6 ? (size * this.knobs.toyStandoff + body.rad[arm.n - 1]) / l : 0;
    out[0] = x + dx * off; out[1] = y + dy * off; out[2] = z + dz * off;
    return this._aimed(a, out, arm.n - 1, x, y + size + body.rad[arm.n - 1], z);
  }
  const fl = Math.hypot(dx, dz), ci = arm.gripAt, rk = this.rodKnobs;
  const ux = fl > 1e-6 ? 0.5 * dx / fl : 0, uz = fl > 1e-6 ? 0.5 * dz / fl : 0, ul = Math.hypot(ux, 1, uz);
  const clear = this.knobs.toyClear - (this.rods[a] && !this.shadow && rk.aim ? rk.aimPress : 0);
  const off = (size + body.rad[ci] + clear) / ul, sl = this.slot[a];
  out[0] = x + ux * off + this.slotDir[a * 2] * sl; out[1] = y + off; out[2] = z + uz * off + this.slotDir[a * 2 + 1] * sl;
  return this._aimed(a, out, ci, x, y + size + body.rad[ci] + clear, z);
}

/* Target cleared of furniture, else (x, top, z), then the keep-out; aimOk false if none clears */
export function _aimed(a, out, j, x, top, z) {
  const goal = this.arms[a].goal, fix = this.knobs.playFix;
  let ok = true;
  if (fix && !this.clearAim(a, out, j)) { out[0] = x; out[1] = top; out[2] = z; ok = this.clearAim(a, out, j); }
  // Stops short of the noxious thing after a recoil (arm-reflex.js)
  const t = goal?.keepOut ? this.reflexes.keepOut(a, out) : out;
  if (fix && ok && goal?.keepOut) ok = this.sdf.distance(t[0], t[1], t[2], this._aimN) >= this.bodies[a].rad[j] - 1e-6;
  this.aimOk = ok;
  return t;
}

/* Moves p clear of furniture at segment j's radius, solid on the side of from; false, p untouched, if it can't */
export function clearAim(a, p, j = this.arms[a].gripAt, from = this.arms[a].frame.p) {
  return clearOf(this.sdf, p, this.bodies[a].rad[j], this._aimN ??= [0, 0, 0], from);
}

/* Aims through the driving rod: goal.aim is goal.target plus the rod's hang-off; goal.target stays the program's */
export function _aimRod(a, dt) {
  const k = this.rodKnobs, arm = this.arms[a], rod = this.rods[a], g = arm.goal, fetch = g?.kind === 'fetch';
  if (!g || (g.kind !== 'reach' && g.kind !== 'hold' && !fetch) || !g.target) return;
  // One never set stays unset so the twin check's goals match
  if (!k.aim || !rod.started || arm.valid === false) { if (g.aim) { g.aim = null; g.aimOff = null; } return; }
  const off = g.aimOff ??= [0, 0, 0], A = g.aim ??= [0, 0, 0], T = g.target, i = fetch ? arm.fetchJoints(g.grasp)[2] : arm.gripAt;
  // Weight ramps in with the grip, so travel adds nothing
  const u = g.kind === 'hold' ? 1 : Math.min(1, g.t / Math.max(1e-6, g.duration)), from = arm.knobs.gripFrom;
  const s = Math.max(0, Math.min(1, (u - from) / Math.max(1e-6, 1 - from))), w = s * s * (3 - 2 * s);
  if (dt > 0 && w > 0) aimStep(off, arm.X, rod.X, i * 3, (1 - Math.exp(-dt / Math.max(1e-3, k.aimTau))) * w, k.aimMax);
  A[0] = T[0] + off[0]; A[1] = T[1] + off[1]; A[2] = T[2] + off[2];
}
