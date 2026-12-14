import { REST_KNOBS, depthStep, pickFeelers, pickAnchors } from './loco-rest-core.js';
import { ROLE, LOCO_KNOBS } from './locomotion-core.js';
import { QUIET } from './locomotion.js';
import { section } from '../../diag/panel.js';

/* Her rest: arms curl in, one or two anchor, one feels. A locomotion listener, so its word on the suckers lands after
   locomotion's each tick; the perch keeps its own drape and curl. */

const FIRM = 2, TOUCH = 1, CURL = 1, ANCHOR = 2, FEELER = 3;
// Her up's y under this is no rest.
const UPRIGHT = 0.5;
const BRACE_FEEL = 2;
// Marked release so arms.js honors it with grace off too, where an idle arm's intent goes unread.
const LEAVE = Object.freeze({ intent: 0, release: true });

export class Rest {
  constructor(loco) {
    this.loco = loco;
    this.knobs = { ...REST_KNOBS };
    this.where = null;          // 'den', 'ground', or null
    this.depth = 0;
    this.role = new Uint8Array(loco.n);
    this.mine = new Array(loco.n).fill(null);   // what this module wrote into arms.assigned
    this._set = new Uint8Array(loco.n);         // arms whose restTo or restCurl this module wrote
    this._feel = new Set(); this._anch = new Set();
    this._lead = new Float64Array(loco.n);
    this.leaving = new Uint8Array(loco.n); this._leaveOn = false; this._leaveK = true;
    this.kept = new Array(loco.n).fill(null);   // each anchor's firm assignment as the trip queued, held to the launch with leave off
    this._rf = {}; this._up = [0, 1, 0];
    this._listen = (dt) => this._tick(dt);
    this._listen.reset = () => { if (this._leaveOn) this._void(); this._clear(); this.depth = 0; this._leaveOn = false; };
    loco.listeners.add(this._listen);
  }

  /* A trip queued in loco.go ends rest: its look leads the launch by lookLead. A commanded turn ends it too, since the turn takes her free arms. */
  _where() {
    const L = this.loco, A = L.arms, jet = L.jetMode;
    if (L.desire || L.goMode?.queued || Number.isFinite(L.pose.command) || L.perchMode?.active || L.flipped || (jet && jet.phase !== 'off') || !(L.mantle.up(this._up)[1] > UPRIGHT)) return null;
    if (A.resting) return 'den';
    if (L.hold || !L._live) return null;
    return this.where === 'ground' || L.settleT >= L.knobs.stanceSettle ? 'ground' : null;
  }

  /* An arm nothing else has: no program but a living gesture, no grip, no task or break, idle to the gait. */
  _free(a) {
    const L = this.loco, A = L.arms, g = A.arms[a].goal, gest = !!g && L.living?.live?.get(a)?.goal === g;
    if (A.episodes?.[a]?.h || L.task?.[a] != null || L.breakArm === a || A.arms[a].valid === false) return false;
    if (g ? !gest : (A.owner?.[a] ?? 'idle') !== 'idle') return false;
    const r = L.role[a];
    return r === ROLE.idle || r === ROLE.cool || (gest && r === ROLE.busy);
  }

  _tick(dt) {
    const L = this.loco, A = L.arms, k = this.knobs;
    if (!(dt > 0)) return;
    if (!k.on || !A?.arms) { if (this._leaveOn) this._void(); this._clear(); this._leaveOn = false; return; }
    const where = this._where();
    if (!where && this.where && L.goMode?.queued && !L.desire) {
      for (let a = 0; a < L.n; a++) { this.leaving[a] = this.role[a] ? 1 : 0; this.kept[a] = this.mine[a]?.intent === FIRM ? this.mine[a] : null; }
      this._leaveOn = true;
    }
    this.where = where;
    // The latch ends at the launch; ended any other way, or by turning leave off, the releases it asked for and not yet begun are void.
    if (this._leaveOn && (L.desire || where || !L.goMode?.queued)) { if (!L.desire) this._void(); this._leaveOn = false; }
    else if (this._leaveOn && this._leaveK && !k.leave) this._void();
    this._leaveK = k.leave;
    if (!where) {
      this.depth = 0;
      // With leave off a kept anchor keeps its drape and curl to the launch, or her waking pose pulls its seals off.
      const hold = this._leaveOn && !k.leave;
      for (let a = 0; a < L.n; a++) if (hold && this.kept[a] && this._free(a)) this._keep(a); else this._release(a);
      this._feel = new Set(); this._anch = new Set();
      if (this._leaveOn) for (let a = 0; a < L.n; a++) if (this.leaving[a] && this._free(a)) this._assign(a, k.leave ? LEAVE : this.kept[a]);
      return;
    }
    this.depth = where === 'den' ? 1 : depthStep(this.depth, dt, k);
    this._roles();
    for (let a = 0; a < L.n; a++) this._apply(a, where);
  }

  /* Feelers first (the brace's while it braces her), then anchors by contact that bears her weight, every other free arm curled. */
  _roles() {
    const L = this.loco, A = L.arms, k = this.knobs, n = L.n, R = this.role, free = [];
    for (let a = 0; a < n; a++) if (this._free(a)) free.push(a);
    let feel;
    // _braceT is this tick's time only while the brace ran this tick; a den's hold leaves it stale.
    if (L._braceT === L.time && L.braceRole) feel = new Set(free.filter((a) => L.braceRole[a] === BRACE_FEEL));
    else {
      const hx = Math.cos(L.pose.yaw), hz = Math.sin(L.pose.yaw);
      for (const a of free) { const rf = L.mantle.rootFrame(a, this._rf), nl = Math.hypot(rf.n[0], rf.n[2]); this._lead[a] = nl > 1e-6 ? (rf.n[0] * hx + rf.n[2] * hz) / nl : -1; }
      feel = pickFeelers(free, this._lead, this._feel, Math.round(k.feelers), k.feelKeep);
    }
    // A segment bears her weight only on a support whose normal is near up, a floor as arms.js drag relax judges one.
    const S = A.S, TK = A.touchKind, TN = A.touchN, floor = LOCO_KNOBS.floorCos, cands = [];
    for (const a of free) {
      if (feel.has(a)) continue;
      let segs = 0;
      for (let j = 0, g = a * S; j < S; j++, g++) if (TK?.[g] === 1 && A.touchTaste?.[g] !== 'self' && TN?.[g * 3 + 1] > floor) segs++;
      cands.push({ arm: a, segs });
    }
    const anch = pickAnchors(cands, this._anch, Math.max(0, Math.round(k.anchors)), k.anchorSegs);
    this._feel = feel; this._anch = anch;
    R.fill(0);
    for (const a of free) R[a] = feel.has(a) ? FEELER : anch.has(a) ? ANCHOR : CURL;
  }

  _apply(a, where) {
    const L = this.loco, A = L.arms, k = this.knobs, arm = A.arms[a], r = this.role[a];
    if (!r) { this._release(a); return; }
    // An anchor lies relaxed on what it holds, and its assignment's hold keeps arms.js drag relax off it, as a station's foot.
    arm.restTo = r === FEELER ? (where === 'den' ? k.feelRest : 0) : r === ANCHOR ? 1 : this.depth;
    arm.restCurl = r === FEELER ? 0 : k.curl;
    arm.restCurlBase = k.curlBase;
    this._set[a] = 1;
    let want = null;
    const lying = arm.restW >= k.anchorFrom || A.restBrace?.[a] === 2;
    if (r === ANCHOR && lying && !L.hold) want = this.mine[a]?.intent === FIRM ? this.mine[a] : { intent: FIRM, task: 0, hold: true };
    else if (where === 'den' && (r === FEELER || (k.denTouch && !L.hold))) want = this.mine[a]?.intent === TOUCH ? this.mine[a] : { intent: TOUCH };
    if (want?.intent === FIRM) want.task = (k.anchorTask * L.mantle.weightInWater(true)) / Math.max(1, this._anch.size);
    this._assign(a, want);
  }

  /* Only its own words: anything else written into assigned (a fixture's, the perch's) stands. */
  _assign(a, o) {
    const A = this.loco.arms;
    if (!A.assigned) return;
    const cur = A.assigned[a];
    if (o) { if (cur === null || cur === QUIET || cur === this.mine[a]) A.assigned[a] = this.mine[a] = o; }
    else if (this.mine[a]) { if (cur === this.mine[a]) A.assigned[a] = null; this.mine[a] = null; }
  }

  _release(a) {
    if (this._set[a]) {
      const arm = this.loco.arms.arms[a];
      arm.restTo = NaN;
      if (!this.loco.perchMode?.active) arm.restCurl = 0;
      this._set[a] = 0;
    }
    this._assign(a, null);
    this.role[a] = 0;
  }

  _keep(a) {
    const arm = this.loco.arms.arms[a], k = this.knobs;
    arm.restTo = 1; arm.restCurl = k.curl; arm.restCurlBase = k.curlBase;
    this._set[a] = 1; this.role[a] = 0;
  }

  _void() {
    const A = this.loco.arms;
    for (let a = 0; a < this.loco.n; a++) if (this.leaving[a]) A?.unaskIntent?.(a);
  }

  _clear() {
    for (let a = 0; a < this.loco.n; a++) this._release(a);
    this._feel = new Set(); this._anch = new Set();
    this.where = null;
  }

  describe() {
    if (!this.knobs.on) return 'off';
    if (!this.where) return !this._leaveOn ? 'awake' : this.knobs.leave ? 'letting go' : 'anchors holding';
    const R = [...this.role], pick = (x) => R.map((r, a) => (r === x ? a : -1)).filter((a) => a >= 0).join(',') || '-';
    return `${this.where} ${this.depth.toFixed(2)}: anchors ${pick(ANCHOR)}, feeler ${pick(FEELER)}, curled ${pick(CURL)}`;
  }
}

/* On a Locomotion: loco.rest and the panel's Rest line and dials. */
export function installRest(loco) {
  const rest = new Rest(loco), k = rest.knobs, loc = section('loco');
  loco.rest = rest;
  loc.add({ name: 'Rest', label: () => (k.on ? `Rest: ${rest.describe()}` : 'Rest: off'), run: () => { k.on = !k.on; } });
  loc.add({ type: 'range', name: 'Rest depth', values: [0, 0.3, 0.6, 1], get: () => k.part, set: (v) => { k.part = v; }, label: () => `Rest depth at ease ${k.part}` });
  loc.add({ type: 'range', name: 'Rest curl', values: [0, 0.5, 1, 2], get: () => k.curl, set: (v) => { k.curl = v; }, label: () => (k.curl ? `Rest curl ${k.curl}× the resting curl` : 'Rest curl: off') });
  loc.add({ type: 'range', name: 'Rest anchors', values: [0, 1, 2, 3], get: () => k.anchors, set: (v) => { k.anchors = v; }, label: () => `Rest anchors ${k.anchors}` });
  loc.add({ name: 'Rest lets go', label: () => (k.leave ? 'Rest lets go before a trip: on' : 'Rest lets go before a trip: off'), run: () => { k.leave = !k.leave; } });
  return rest;
}
