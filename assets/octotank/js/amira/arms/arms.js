import { CLAIM_TIERS, claimWins, settleOwner, whoMovesInWater } from '../locomotion/loco-carry-core.js';
import { moveInputs } from '../locomotion/loco-carry.js';
import { Arm, ARM_KNOBS as CORE_KNOBS, makeArmContact, separateArms, ShellBody, BodyEllipsoid, bodyRadius, mulberry32 } from './arm-core.js';
import { RodArm, ROD_ARM_KNOBS, armMassShare } from './arm-rod.js';
import { RodCoupler } from './rod-coupler-core.js';
import { makeTrail, makeSpread, makeTuck } from './arm-plant-core.js';
import { makeStream, makeFlat } from './arm-plant-core.js';
import { makeWrap } from './arm-wrap-core.js';
import { makeGesture } from './arm-gesture-core.js';
import { SUCKER_KNOBS, layoutSuckers, SuckerBank, tasteRecoils, Familiarity } from './sucker-core.js';
import { ArmRecords } from './arm-records.js';
import { ArmCrowd } from './arm-crowd.js';
import { ArmReflexes } from './arm-reflex.js';
import { StashBerths } from './arm-stash.js';
import { ArmBlocked } from './arm-blocked.js';
import { _buildWorld, _makeSurface, _poseLoose, syncLoose, _skipHeld, _primOf } from './arm-world.js';
import { _build, _bin, _shape, _place, segFrame } from './arm-capsules.js';
import { _slots, _follow, _toyTarget, _aimed, clearAim, _aimRod } from './arm-target.js';
import { _touches, _taste, _suckers, _sliding } from './arm-touch.js';
import { _ignored, _maybeStart, _start, _retaste, _episode, _grip, _heldBy, _segAt, _gripPoint, _readGrips, _moveProxies, _keepOut, _reject, _end } from './arm-grip.js';
import { _anchors, _dropSeals, _seals, _readBack, _react, _drop, _toyHold, _intent, _footTask, _sealBirth, _plantBirth, _sealHeld, _toToy, _freshSeals, _sealEnd, INTENT } from './arm-seals.js';
import { _letGo, _peelStart, _ask, _ripple, _peelEnd, _peelClear, _peelOff, releaseSeals } from './arm-peel.js';
import { _recordPush, _pushToys, _gripLoads, _rodPush, _rootWrench } from './arm-loads.js';
import { _rootCaps, _hand, _bank, _handClear, braceable, handReset, gripAtRoot } from './arm-handoff.js';
export { quatFromY } from './arm-capsules.js';
export { INTENT, PEEL } from './arm-seals.js';

/* Eight arm programs (arm-core.js) driving a kinematic Jolt capsule per segment; touch, taste, collision, and drawing read `bodies`: a rod arm's rod (arm-rod.js), else the arm */

export const ARM_KNOBS = {
  ...CORE_KNOBS,
  collider: 'sdf',       // 'sdf' (JS distance over the statics) or 'jolt' (a sphere query per probe)
  mouthDrop: 0.01,       // m below the crown ring's center where a fetch delivers
  toyStandoff: 0.6,      // fraction of the toy's size a tip grip aims short of its center
  capsuleStep: 0.05,     // stretch between the capsule sizes a segment can switch to
  slotGap: 0.004,        // m between arms laid side by side over one toy
  toyClear: 0.004,       // m a middle-of-the-arm contact sits over a toy's surface
  playFix: true,         // toy reach targets stay a segment radius out of the furniture (aim-clear-core.js)
  looseContact: true,    // arms lie over toys, not through them (kinematic capsules would fling them)
  pushN: 2,              // N an arm pushes a loose thing with; Jolt's arm capsules skip toys unless armsHitToys
  breakMargin: 1,        // × sealed-sucker force, the pull at which a grip tears
  breakSmooth: 0.5,
  breakGrace: 2,         // ticks before a new grip can tear; longer crushes a dragged toy into the floor
  capTau: 0.2,           // s averaging the sealed force a tear is judged against
  gripSkip: 2,           // segments either side of a grip's that may lie into its toy
  gripTau: 0.1,          // s the proxy smooths the grip point over, against contact jitter
  toyBodyClear: 0.008,   // m a held toy's proxy stays off the skin, past the vertices' 4 mm radius; under 0, off
  keepOutStep: 0.01,     // max m per tick the proxy closes on its cleared spot, so a wedged toy isn't yanked out
  smallFix: true,        // false (?smallfix=0): keep-out uncapped, thrown toy launched where it lands, climb fall watched from any wall hold, any perch spot, den dug on rock
  minGrip: 0.05,         // N of sealed force below which a grip is lost
  lostGrace: 0.3,        // s an arm's interest survives without touching the thing, or a grip without a seal
  fetchBeat: 0.25,       // s between food sealing on and the fetch starting
  fetchClear: 1,         // food sizes short of the mouth where a fetch stops
  rejectPush: 0.15,      // m/s a rejected thing leaves the tip with
};

const WINDOW = 1800;
export { CLAIM_TIERS };

export class Arms {
  /* indices: each slot's arm number (0–7 when omitted; the bench holds one arm in slot 0); rods: arm numbers that get rod bodies, rodKnobs their knobs over ROD_ARM_KNOBS;
     rodMode: 'drive' (the rod is the arm) or 'shadow' (beside the authored arm, touching nothing); bodyMass: kg the arms together match (else the mantle's, then the rest volume's); couple: driving rods and the body share one solve. */
  constructor(phys, mantle, knobs = {}, { seed = 1, indices = null, rods = [], rodKnobs = {}, rodMode = 'drive', bodyMass = null, couple = false } = {}) {
    this.phys = phys;
    this.mantle = mantle;
    this.knobs = { ...ARM_KNOBS, ...knobs };
    const count = mantle.roots.length;
    if (indices && indices.length !== count) throw new Error(`arms: ${count} roots need ${count} arm numbers, got ${indices.length}`);
    this.arms = Array.from({ length: count }, (_, s) => new Arm(indices ? indices[s] : s, this.knobs, seed));
    this._slotOf = indices ? new Map(indices.map((i, s) => [i, s])) : null;
    this.rodKnobs = { ...ROD_ARM_KNOBS, ...rodKnobs };
    const armsMass = bodyMass ?? (mantle.knobs?.mass > 0 ? mantle.knobs.mass : mantle.restVolume > 0 ? mantle.restVolume * this.rodKnobs.density : null);
    if (rods.length && !(armsMass > 0)) console.warn('arms: no body mass to share among the rod arms; each weighs its own drawn volume');
    this.armsMass = armsMass > 0 ? armsMass : null;
    const caps = this._rootCaps(rods);
    this.rods = this.arms.map((arm, s) => (rods.includes(arm.index) ? new RodArm(arm, this.rodKnobs, armsMass > 0 ? armsMass * armMassShare(arm.index, this.knobs, this.rodKnobs) : null, { cap: caps[s] }) : null));
    this.shadow = rodMode === 'shadow';
    this.bodies = this.arms.map((arm, s) => (this.shadow ? arm : this.rods[s] ?? arm));
    this.holdDelta = this.rods.map((rod, s) => (rod ? new Float64Array(this.arms[s].rest.length) : null));
    this._anyRod = this.rods.some(Boolean);
    // Body and driving rods share one solve (rod-coupler-core.js); never on the bench, whose mount is no body
    this.canCouple = this._anyRod && !this.shadow && typeof mantle.rigidState === 'function';
    this.coupling = !!couple && this.canCouple;
    this.coupler = new RodCoupler({ carry: true });
    this.coupled = null;                              // last shared-solve report; null when none joined
    this.coupledDt = 0;
    this.joined = new Uint8Array(count);
    this.oneWay = new Uint8Array(count);              // of those, carried by the spring without pushing back
    this.carried = new Uint8Array(count);             // locomotion sets each tick: a stroke carries the arm, as a driven patch would
    this.restBrace = new Uint8Array(count);           // locomotion sets each tick: resting arm bracing, 1 draping on its rod's bends, 2 holding them
    this.handW = new Float64Array(count).fill(1);     // per slot, share of a joined rod's root push taken (rodKnobs.handRamp)
    this.handBank = new Float64Array(6 * count);      // per slot, impulse and turn about the world origin a ramp held back and owes
    this.travelling = false;                          // locomotion sets each tick: travelling, so arms grip the floor
    this.underway = false;                            // travelling after locomotion's tick, new or finished desire included (the rest brace reads it)
    this._joinList = [];
    this._joinEntry = this.arms.map(() => ({ rod: null, p: null, q: null, oneWay: false, w: 1 }));
    // Water velocity at a point, for rod drag; set once the currents exist
    this.ambient = null;
    this.rodMs = new Float32Array(WINDOW);
    this.rodCount = 0;
    this.track = new Array(count).fill(null);
    // Who holds each arm, strongest tier wins; with no program and no grip it falls back to idle unless a mode holds it
    this.owner = new Array(count).fill('idle');
    this.slot = new Float64Array(count);   // m across a shared toy
    this.slotDir = new Float64Array(count * 2);
    // The squeeze test sets a world point every arm aims at until cleared
    this.lead = null;
    this.contact = makeArmContact(this.arms);
    // Past the skin samples' reach the fitted body field answers; the ellipsoid if none
    const fit = mantle.fieldFit;
    const core = fit ? { fit: () => fit.prepare(mantle.positions, mantle.shell.count, mantle.origin), distance: (x, y, z) => fit.distance(x, y, z), normal: (out) => fit.normal(out) } : new BodyEllipsoid();
    this.body = new ShellBody(mantle.shell.count, mantle.rest.reduce((a, b) => a + b, 0) / mantle.rest.length, core);
    this.rootsW = new Float64Array(count * 3);
    this.rootsN = new Float64Array(count * 3);
    this.rootsT = new Float64Array(count * 3);
    this.views = Array.from({ length: count }, (_, r) => [this.rootsW, this.rootsN, this.rootsT].map((A) => A.subarray(r * 3, r * 3 + 3)));
    this._rf = { p: [0, 0, 0], n: [0, 0, 0], t: [0, 0, 0] };
    this._c = [0, 0, 0]; this._o = [0, 0, 0]; this._q = [0, 0, 0, 1]; this._mouth = [0, 0, 0];
    this.shapes = new Map();
    this.msBuf = new Float32Array(WINDOW);
    this.msCount = 0;
    this.ms = 0;
    this._resting = false;
    this.time = 0;
    this._buildWorld();
    this._build();
    this._initSuckers(seed);
    this.records = new ArmRecords(this);
    this.crowd = new ArmCrowd(this);
    this.reflexes = new ArmReflexes(this);
    this.stash = new StashBerths(this);
    this.blocked = new ArmBlocked(this);
    this.tick(0, 0, true);
  }

  _rootCaps(rods) { return _rootCaps.call(this, rods); }

  _initSuckers(seed) {
    const count = this.arms.length, S = this.S = this.arms[0].n - 1, NS = count * S;
    const sk = this.suckerKnobs = { ...SUCKER_KNOBS };
    this.layouts = this.arms.map((arm) => layoutSuckers(arm.len0, arm.rad0, arm.arc0, arm.index, sk));
    this._layoutGen = this.arms.map((arm) => arm.restGen);
    this.banks = this.layouts.map((L, a) => new SuckerBank(L, this.arms[a].index, sk, seed));
    this.epRng = this.arms.map((arm) => mulberry32(((seed * 3266489917) ^ ((arm.index + 1) * 0x27D4EB2F) ^ 0x7A57E) >>> 0));
    this.touchKind = new Uint8Array(NS);   // per segment: 0 nothing, 1 furniture, 2 loose thing, 3 self
    this.touchTaste = new Array(NS).fill(null);
    this.touchEntry = new Array(NS).fill(null);
    this.touchP = new Float64Array(NS * 3);
    this.touchN = new Float64Array(NS * 3);
    this.touchPrim = new Int32Array(NS).fill(-1);   // allSdf primitive touched, or -1; a seal's surface for life
    this.refr = new Float64Array(NS);       // time until which a patch that let go can't seal
    this.slide = new Float64Array(NS * 3);
    this.slideAt = new Int32Array(NS).fill(-2);
    this._tickNo = 0;
    this._mode = new Uint8Array(S);
    this._scale = new Float64Array(S);
    this.episodes = new Array(count).fill(null);
    this.ignore = this.arms.map(() => new Map());
    this.proxies = this.arms.map(() => this.phys.addProxy([0, -0.5, 0]));
    this.fetchStand = new Float64Array(count);
    this.fetchOut = new Float64Array(count);
    this.gripPos = new Float64Array(count * 3);
    this.reaction = new Float64Array(count * 3);   // N the arm feels from what it grips, last step
    this.anchorForce = new Float64Array(count);    // N its suckers sealed on the furniture bear before tearing
    this.anchorList = this.arms.map(() => []);
    this.anchorCount = new Int32Array(count);
    // The brain's override: off, no sucker seals on the body or arms
    this.gripSelf = false;
    this.counts = { selfTouch: 0, selfSealed: 0, grips: 0, breaks: 0, release: 0, moveOn: 0, reject: 0, lapse: 0, reflex: 0, fetches: 0, pushes: 0, pushMaxN: 0, seals: 0, sealBreaks: 0, sealDrops: 0 };
    this.pushPen = new Float64Array(count * this.loose.length);
    this.pushNP = new Float64Array(count * this.loose.length * 6);
    this.toyImpulse = new Float64Array(count * this.loose.length * 3);   // N·s each arm gave each loose thing this tick
    const N = S + 1;
    // Per rod node this tick: the loose thing met (+ 1), its contact normal, and depth
    this.rodToy = this.rods.map((r) => (r ? new Int16Array(N) : null));
    this.rodToyN = this.rods.map((r) => (r ? new Float64Array(N * 3) : null));
    this.rodToyPen = this.rods.map((r) => (r ? new Float64Array(N) : null));
    this.rodOther = new Float64Array(count * 3);   // N·s the rest of a rod's contact (furniture, body, other arms) gave it
    this.rootLoad = new Float64Array(count * 6);   // N and N·m about its root each rod put into the body this tick
    this.seals = this.rods.map((r) => (r ? { rod: null, kind: new Uint8Array(S), at: new Float64Array(S), t0: new Float64Array(S), cap: new Float64Array(S), toy: new Array(S).fill(null), A: new Float64Array(S * 3), lift: new Float64Array(S), plant: null, plantSeg: -1, beat: new Float64Array(S), loc: new Float64Array(S * 3), grip: new Float64Array(S), ...graceSeals(S) } : null));
    // Per arm, under rodKnobs.grace: intent, task force, shared seal budget, what the seals bore last step (N); assigned[a] is the recruiter's say
    this.sealIntent = new Uint8Array(count).fill(INTENT.touch);
    this.sealTask = new Float64Array(count);
    this.sealBudget = new Float64Array(count);
    this.sealApplied = new Float64Array(count);
    this.assigned = new Array(count).fill(null);
    this._pend = new Int32Array(S); this._pendA = new Float64Array(S * 6);
    // Per arm, under peel: seal letting go or waiting, drag relax running, last tick's worst unexpected strain and anatomical elongation, the ripple's queue
    this.peelLive = new Uint8Array(count);
    this.relaxing = new Uint8Array(count);
    this._relaxGoal = new Array(count).fill(null);
    this.sealStrain = new Float64Array(count);
    this.sealAnat = new Float64Array(count).fill(1);
    this._peelQ = new Int32Array(S); this._peelAt = new Float64Array(S); this._peelN = 0; this._anat = new Float64Array(S + 1);
    this._sealSeed = seed;
    this.sealLogSize = 512;
    this._freshSeals();
    this.lastSealBreak = null;
    this._rec = -1;
    this.tastes = [];
    this.tasteLog = [];
    this.tasteSeq = 0;
    this.lastTaste = null;
    this.familiar = new Familiarity(sk);
    this._tasting = this.arms.map(() => new Map());
    this._f3 = [0, 0, 0]; this._v3 = [0, 0, 0]; this._p3 = [0, 0, 0];
    this._fr = { m: [0, 0, 0], e1: [0, 0, 0], e2: [0, 0, 0], e3: [0, 0, 0] };
  }

  get resting() { return this._resting; }
  set resting(v) { this._resting = !!v; for (const a of this.arms) a.resting = this._resting; }

  _buildWorld(exclude = null) { return _buildWorld.call(this, exclude); }
  _makeSurface() { return _makeSurface.call(this); }
  _poseLoose() { return _poseLoose.call(this); }
  syncLoose(exclude = null) { return syncLoose.call(this, exclude); }

  _build() { return _build.call(this); }
  _bin(lam) { return _bin.call(this, lam); }
  _shape(a, s, b, arm) { return _shape.call(this, a, s, b, arm); }

  _frames() {
    const m = this.mantle, c = m.centroid(this._c), R = this.rootsW, N = this.rootsN, T = this.rootsT, rf = this._rf, o = this._o;
    const count = this.arms.length, own = typeof m.rootFrame === 'function';
    let ox = 0, oy = 0, oz = 0;
    for (let r = 0; r < count; r++) {
      const p = rf.p, n = rf.n, t = rf.t;
      if (own) m.rootFrame(r, rf);
      else {
        m.rootWorld(r, p);
        n[0] = p[0] - c[0]; n[1] = p[1] - c[1]; n[2] = p[2] - c[2];
        const nl = Math.hypot(n[0], n[1], n[2]);
        if (nl > 1e-9) { n[0] /= nl; n[1] /= nl; n[2] /= nl; } else { n[0] = 0; n[1] = -1; n[2] = 0; }
        // Tangent from a fixed reference, not the drifting centroid, so frames don't spin tick to tick
        let tx = n[2], ty = 0, tz = -n[0];
        if (Math.hypot(tx, tz) < 0.2) { tx = 0; ty = -n[2]; tz = n[1]; }
        const tl = Math.hypot(tx, ty, tz) || 1;
        t[0] = tx / tl; t[1] = ty / tl; t[2] = tz / tl;
      }
      for (let i = 0; i < 3; i++) { R[r * 3 + i] = p[i]; N[r * 3 + i] = n[i]; T[r * 3 + i] = t[i]; }
      ox += p[0]; oy += p[1]; oz += p[2];
    }
    const ring = typeof m.ring === 'function' ? m.ring() : null;
    if (ring) { o[0] = ring.down[0]; o[1] = ring.down[1]; o[2] = ring.down[2]; }
    else { o[0] = ox / count - c[0]; o[1] = oy / count - c[1]; o[2] = oz / count - c[2]; }
    const ol = Math.hypot(o[0], o[1], o[2]);
    if (ol > 1e-6) { o[0] /= ol; o[1] /= ol; o[2] /= ol; } else { o[0] = 0; o[1] = -1; o[2] = 0; }
    const M = this._mouth, k = this.knobs;
    M[0] = ox / count + o[0] * k.mouthDrop; M[1] = oy / count + o[1] * k.mouthDrop; M[2] = oz / count + o[2] * k.mouthDrop;
    const V = this.views;
    for (let r = 0; r < count; r++) this.arms[r].setFrame(V[r][0], V[r][1], V[r][2], o);
  }

  tick(dt, time, teleport = false) {
    const t0 = performance.now();
    const k = this.knobs, m = this.mantle, arms = this.arms;
    let rodMs = 0;
    if (dt > 0) { this.time += dt; this._readGrips(); }
    if (this.rodKnobs.gripLoad || this._loadLive) this._gripLoads(dt);
    this.pushPen.fill(0);
    this.toyImpulse.fill(0); this.rodOther.fill(0); this.rootLoad.fill(0);
    if (this.rodKnobs.toyPush === 'rod') for (let a = 0; a < arms.length; a++) if (this.rodToy[a]) { this.rodToy[a].fill(0); this.rodToyPen[a].fill(0); }
    this._frames();
    this._poseLoose();
    // Berths too, so this tick's contact keeps off where the latched or kept thing is now
    if (this.reflexes.berths.length) this.reflexes.poseBerths();
    if (this.stash.list.length) this.stash.pose();
    this.body.fit(m.positions, m.shell.faces, m.shell.count, m.origin, this.rootsW, k.bodyScale);
    this._slots();
    if (dt > 0) this.crowd.tick(dt);
    // Rigid state as Jolt starts its step: nothing below writes velocities before the shared solve
    const ambient = this.rodKnobs.current ? this.ambient : null, list = this._joinList;
    const rigid = this.coupling && this.canCouple && dt > 0 && m.drive !== 'pin' ? m.rigidState() : null;
    const join = !!rigid && rigid.M > 0 && Number.isFinite(rigid.c[0] + rigid.c[1] + rigid.c[2] + rigid.v[0] + rigid.v[1] + rigid.v[2] + rigid.w[0] + rigid.w[1] + rigid.w[2]);
    list.length = 0;
    this.joined.fill(0); this.oneWay.fill(0);
    for (let a = 0; a < arms.length; a++) {
      const arm = arms[a];
      arm.setLead(this.lead);
      this.owner[a] = settleOwner(this.owner[a], arm.busy || !!this.episodes?.[a]?.h);
      this._follow(a, arm);
      // A driving rod's intent chain is a ghost: what it pokes into, its rod pushes.
      const rod = this.rods[a];
      if (rod) { rod.gripping = !!this.episodes?.[a]?.h; rod.restBraced = this.restBrace[a]; rod.travelling = this.underway; if (!this.shadow) this._aimRod(a, dt); }
      // Coupled, the intent chain lies on things at its rod's girth; at its thinner own the handed rest shape sinks into the floor, and the floor's push lifts and rolls the body
      if (rod) { arm.contactRad0 = this.coupling ? rod.rad0 : null; rod.coupled = this.coupling; }
      this._rec = rod && !this.shadow ? -1 : a; this._skipHeld(a);
      this._berth = true; this._berthArm = a;
      arm.step(dt, this.world, this.body);
      this._berth = false;
      if (rod) {
        const t1 = performance.now();
        this.holdDelta[a].set(arm.rest);
        // Seals turned off let go before the solve
        if (!this.rodKnobs.seals && rod.rod.nSeals) this._dropSeals(a);
        const joins = rod.prepare(dt, ambient, join);
        // A rod laid out afresh holds no load; what was owed goes with the old pose
        if (rod._fresh) this._handClear(a);
        if (joins) {
          // A patch the spring drives carries its arm and, once handed over, takes nothing back (the spring is already the push and hold); so does an arm a stroke carries between holds, or its swing shoves the body into the wall
          const e = this._joinEntry[a], one = m.drive === 'force' && (m.armMode[a] !== 0 || this.carried[a] === 1);
          const w = this._hand(a, one, dt, rod.rod.rootForce, rigid.M, m.armMode[a] !== 0 && !rod._fresh && !this.underway && (rod.braceW > 0 || !!e.leave));
          e.rod = rod.rod; e.p = arm.frame.p; e.q = rod._q; e.oneWay = w <= 0; e.w = w; e.leave = one && w > 0;
          list.push(e);
          this.joined[a] = 1; this.oneWay[a] = w <= 0 ? 1 : 0;
        } else rod.commit();
        rodMs += performance.now() - t1;
      }
    }
    this.carried.fill(0); this.restBrace.fill(0);
    if (list.length) {
      const C = this.coupler, rk = this.rodKnobs;
      C.carryTurn = rk.coupleTurn > 0 ? rk.coupleTurn : Infinity; C.extra = Math.max(0, Math.round(rk.coupleExtra) || 0);
      const wet = m.wetRigid(rigid), t1 = performance.now(), out = C.step(dt, wet, list, ambient, m.springAnchors?.() ?? null);
      // The momentum owed next tick was worked out against this velocity, so it shrinks by the same ratio when that doesn't land (it lands on the body alone, with the water drag figured in)
      if (m.addRigidVelocity(out.dv, out.dw, rigid.c)) {
        const sm = rigid.M / wet.M, ss = wet === rigid ? 1 : 1 / (1 + Math.max(0, m.knobs.addedSpin)), dP = this._dP ??= [0, 0, 0], dL = this._dL ??= [0, 0, 0];
        for (let i = 0; i < 3; i++) { dP[i] = out.dP[i] * sm; dL[i] = out.dL[i] * ss; }
        if (this._bank(list, dt, sm, ss, rigid.c)) for (let i = 0; i < 6; i++) (i < 3 ? dP : dL)[i % 3] += this._rel[i];
        m.owe(dP, dL);
      }
      for (let a = 0; a < arms.length; a++) if (this.joined[a]) this.rods[a].commit();
      this.coupled = out; this.coupledDt = dt;
      // The body as the joined rods' contact finds it: as the solve left it, plus what the skin pushes them by
      const her = this._her ??= { body: this.body, c: [0, 0, 0], v: [0, 0, 0], w: [0, 0, 0], M: 0, Ii: null, P: [0, 0, 0], L: [0, 0, 0] };
      for (let i = 0; i < 3; i++) { her.c[i] = rigid.c[i]; her.v[i] = rigid.v[i] + out.dv[i]; her.w[i] = rigid.w[i] + out.dw[i]; her.P[i] = 0; her.L[i] = 0; }
      her.M = wet.M; her.Ii = wet.Ii;
      rodMs += performance.now() - t1;
    } else this.coupled = null;
    // Arm-on-arm rounds, then each body's world contact (last word); an intent chain contacts alone, a shadow rod meets only the world and body
    const C = this.contact, rounds = Math.max(1, k.finishIters), hold = this.rodKnobs.hold, shadow = this.shadow;
    // An intent chain meets no other arm between rounds, so it runs only the last intentRounds
    const ir = Math.round(this.rodKnobs.intentRounds), intentFrom = rounds - (ir >= 1 ? Math.min(rounds, ir) : rounds);
    C.tick++;
    C.touchGap = this.suckerKnobs.touchGap; C.faceCos = this.suckerKnobs.faceCos;
    for (let it = 0; it < rounds; it++) {
      const last = it === rounds - 1;
      separateArms(this.bodies, k, C, last ? 1 : 0);
      for (let a = 0; a < arms.length; a++) {
        const rod = this.rods[a], drives = rod && !shadow;
        this._rec = drives ? -1 : a; this._skipHeld(a);
        this._berth = true; this._berthArm = a;
        if (!drives || it >= intentFrom) arms[a].finishPass(this.world, this.body, last, !drives || hold === 'ghost');
        this._berth = false;
        if (!rod) continue;
        const t1 = performance.now();
        this._rec = drives ? a : -1; this._berth = drives; this._berthArm = a;
        rod.contact(this.world, this.body, last);
        this._berth = false;
        rodMs += performance.now() - t1;
      }
    }
    this._rec = -1;
    let gripping = false;
    for (let a = 0; a < arms.length; a++) {
      const rod = this.rods[a];
      if (!rod) continue;
      const t1 = performance.now();
      if (!shadow && dt > 0 && this.rodKnobs.toyPush === 'rod') this._rodPush(a, dt);
      // A one-way rod's momentum never reaches the body, nor its push off the skin
      rod.settle(dt, this.joined[a] && !this.oneWay[a] ? this._her : null, this._joinEntry[a].leave ? this.handW[a] : 1);
      if (!shadow && (this.rodKnobs.grip > 0 || rod.rod._gLive)) {
        if (!gripping) { gripping = true; this.sdf.unfocus(); }
        rod.floorGrip(this.sdf, this.travelling);
      }
      // The contact hold comes from the rod: it bends the program's later rest shapes, never its sag
      if (hold === 'rod' && !shadow) arms[a]._feedback(rod.contactHold);
      const H = this.holdDelta[a], R = arms[a].rest;
      for (let i = 0; i < H.length; i++) H[i] = R[i] - H[i];
      // A joined rod moves the body in the shared solve; the explicit wrench is for a rod sitting a tick out, fed back a tick late as with the solve off, so it grows at the body's mass
      if (this.rodKnobs.wrench && this.coupling && !shadow && dt > 0 && !this.joined[a]) this._rootWrench(a);
      rodMs += performance.now() - t1;
    }
    const her = this.coupled ? this._her : null;
    if (her && (her.P[0] || her.P[1] || her.P[2] || her.L[0] || her.L[1] || her.L[2])) {
      const I = her.Ii, L = her.L, dv = this._hv ??= [0, 0, 0], dw = this._hw ??= [0, 0, 0];
      for (let i = 0; i < 3; i++) { dv[i] = her.P[i] / her.M; dw[i] = I[3 * i] * L[0] + I[3 * i + 1] * L[1] + I[3 * i + 2] * L[2]; }
      m.addRigidVelocity(dv, dw, her.c);
    }
    if (this._anyRod && !teleport) this.rodMs[this.rodCount++ % WINDOW] = rodMs;
    this.allSdf.skip = -1;
    if (dt > 0) { this._touches(); this._taste(dt); this.reflexes.tick(dt); this._suckers(dt); this.blocked.tick(dt); }
    this._place(dt, teleport);
    if (dt > 0) { this._moveProxies(dt); this._pushToys(dt); this.records.tick(dt); }
    this.ms = performance.now() - t0;
    if (!teleport) this.msBuf[this.msCount++ % WINDOW] = this.ms;
  }

  _slots() { return _slots.call(this); }
  _follow(a, arm) { return _follow.call(this, a, arm); }
  _place(dt, teleport) { return _place.call(this, dt, teleport); }
  _toyTarget(a, toy, out) { return _toyTarget.call(this, a, toy, out); }
  _aimed(a, out, j, x, top, z) { return _aimed.call(this, a, out, j, x, top, z); }
  clearAim(a, p, j = this.arms[a].gripAt, from = this.arms[a].frame.p) { return clearAim.call(this, a, p, j, from); }
  _aimRod(a, dt) { return _aimRod.call(this, a, dt); }

  /* The slot holding arm number `index`, or -1; methods taking an arm resolve its number here */
  slotOf(index) { return this._slotOf ? (this._slotOf.get(index) ?? -1) : index; }

  reach(i, target, opts) { return this._reach(this.slotOf(i), target, opts); }

  _reach(i, target, opts) {
    const arm = this.arms[i];
    if (!arm || !arm.reach(target, opts)) return false;
    this.track[i] = null;
    return true;
  }

  reachAll(target, opts) { for (let i = 0; i < this.arms.length; i++) this._reach(i, target, opts); }

  reachToy(i, toy, opts) { return this._reachToy(this.slotOf(i), toy, opts); }

  _reachToy(i, toy, opts) {
    const arm = this.arms[i];
    // No arm reaches for a latched thing
    if (!arm || !toy || this.reflexes?.latched(toy)) return false;
    // The goal decides tip or middle, which sets the target, so place it after
    const p = toy.body.GetPosition(), face = [p.GetX(), p.GetY(), p.GetZ()];
    this.aimMiss = false;
    if (!arm.reach(this._toyTarget(i, toy, [0, 0, 0]), { face, ...opts })) return false;
    this._toyTarget(i, toy, arm.goal.target);
    // No clear target: the reach just made is undone before it moves.
    if (!this.aimOk) { arm.moveOn(); this.aimMiss = true; return false; }
    this.track[i] = toy;
    return true;
  }

  reachNearestToys(toys, opts) {
    let sent = 0;
    for (let i = 0; i < this.arms.length; i++) {
      const arm = this.arms[i];
      if (arm.busy || !toys.length) continue;
      let best = null, bd = Infinity;
      for (const t of toys) {
        const p = t.body.GetPosition();
        const d = Math.hypot(p.GetX() - arm.frame.p[0], p.GetY() - arm.frame.p[1], p.GetZ() - arm.frame.p[2]);
        if (d < bd) { bd = d; best = t; }
      }
      if (best && this._reachToy(i, best, opts)) sent++;
    }
    return sent;
  }

  /* Brings arm i's grasp to the mouth; opts.grasp is where along the arm it holds (default: last touched) */
  fetch(i, opts) { return this._fetch(this.slotOf(i), opts); }

  _fetch(i, opts) {
    const arm = this.arms[i];
    if (!arm || !arm.fetch(this._mouth, opts)) return false;
    this.track[i] = null;
    this.fetchStand[i] = 0; this.fetchOut[i] = 0;
    return true;
  }

  fetchHolding(opts) {
    let sent = 0;
    for (let i = 0; i < this.arms.length; i++) if (this.arms[i].goal?.kind === 'hold' && this._fetch(i, opts)) sent++;
    return sent;
  }

  idle() { for (let i = 0; i < this.arms.length; i++) { this.track[i] = null; this.arms[i].idle(); } }

  /* Plants arm i on an anchor ({ seg, p, n, taste }): that segment holds still */
  plant(n, anchor) {
    const i = this.slotOf(n), arm = this.arms[i];
    if (!arm || !anchor || !arm.plant(anchor.p, anchor.n, anchor.seg)) return false;
    arm.goal.entry = this.touchEntry[i * this.S + anchor.seg] ?? null;
    arm.goal.taste = anchor.taste ?? null;
    this.track[i] = null;
    return true;
  }

  unplant(i) { const arm = this.arms[this.slotOf(i)]; if (arm?.goal?.kind === 'plant') arm.idle(); }

  /* Arm i trails behind a jet along unit v, opened by `spread` rad, base and tip stiffness as shares of stiffBehind (arm-plant-core.js) */
  trail(i, v, spread, stiff, tip) { return this._goal(this.slotOf(i), makeTrail(v, spread, stiff, tip)); }

  /* Arm i spreads out and down, `down` rad below level, or along unit `aim` (a hop's parachute) */
  spread(i, down, aim) { return this._goal(this.slotOf(i), makeSpread(down, aim)); }

  tuck(i, curl) { return this._goal(this.slotOf(i), makeTuck(curl)); }

  /* Arm i streams behind a mantle-first jet, or trails back and out head-first, along the wake in src, which its owner refreshes every tick (arm-plant-core.js) */
  stream(i, src) { const g = makeStream(src); return !!g && this._goal(this.slotOf(i), g); }

  flat(i, src) { const g = makeFlat(src); return !!g && this._goal(this.slotOf(i), g); }

  wrap(i, path) {
    const s = this.slotOf(i), arm = this.arms[s], g = arm && makeWrap(arm, path);
    if (!g || !this._goal(s, g)) return false;
    // A wrap starts at its programmed length, without stretch from drag relax
    if (!this.rodKnobs.relaxWraps && arm.relaxGoal) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
    return true;
  }

  /* Gesture spec as arm-gesture-core.js makeGesture takes it */
  gesture(n, spec, k) { const s = this.slotOf(n), arm = this.arms[s], g = arm && makeGesture(spec, arm.len0, arm.lim, k); return !!g && this._goal(s, g); }

  _goal(i, g) {
    const arm = this.arms[i];
    if (!arm || (g.kind === 'trail' && !g.v.every(Number.isFinite))) return false;
    arm.goal = g;
    arm.reachB = 0;
    this.track[i] = null;
    return true;
  }

  /* Takes arm i at a tier (idle < attend < stroke < reflex < mode < held); false while a stronger one holds it */
  claim(i, tier) { return this._claim(this.slotOf(i), tier); }

  _claim(i, tier) {
    if (!(i >= 0 && i < this.owner.length) || !claimWins(this.owner[i], tier)) return false;
    this.owner[i] = tier;
    return true;
  }

  unclaim(n, tier) { const i = this.slotOf(n); if (i >= 0 && this.owner[i] === tier) this.owner[i] = 'idle'; }

  health() {
    // The root rides a shell vertex and inherits the mantle's contact, so it is measured separately
    const out = {
      nan: 0, penetration: 0, rootPenetration: 0, centerPenetration: 0, bodyPenetration: 0, bodyMidPenetration: 0, lenErr: 0, bend: 0, bendOver: -Infinity,
      stretchMax: 0, stretchMin: Infinity, twistMax: 0, armPenetration: separateArms(this.bodies, this.knobs, this.contact, 2), crossings: this.contact.crossings, ms: this.stats(),
    };
    const nrm = [0, 0, 0], sdf = this.sdf, k = this.knobs;
    sdf.unfocus();
    for (const arm of this.bodies) {
      const h = arm.health(), X = arm.X;
      out.nan += h.nan; out.lenErr = Math.max(out.lenErr, h.lenErr); out.bend = Math.max(out.bend, h.bend); out.bendOver = Math.max(out.bendOver, h.bendOver);
      out.stretchMax = Math.max(out.stretchMax, h.stretchMax); out.stretchMin = Math.min(out.stretchMin, h.stretchMin); out.twistMax = Math.max(out.twistMax, h.twistMax);
      for (let i = 0; i < arm.n; i++) {
        const x = X[i * 3], y = X[i * 3 + 1], z = X[i * 3 + 2], r = arm.rad[i];
        const pen = sdf.collide(x, y, z, r, nrm);
        if (i === 0) out.rootPenetration = Math.max(out.rootPenetration, pen);
        else out.penetration = Math.max(out.penetration, pen);
        out.centerPenetration = Math.max(out.centerPenetration, -sdf.distance(x, y, z, nrm));
        if (i > 0) out.bodyPenetration = Math.max(out.bodyPenetration, this.body.collide(x, y, z, bodyRadius(r, i, k.bodySkip), nrm));
        if (i + 1 < arm.n) {
          // Midpoints too: a capsule could cut a corner the points straddle
          const mx = (x + X[i * 3 + 3]) / 2, my = (y + X[i * 3 + 4]) / 2, mz = (z + X[i * 3 + 5]) / 2;
          const mr = (r + arm.rad[i + 1]) / 2, mid = sdf.collide(mx, my, mz, mr, nrm);
          if (i === 0) out.rootPenetration = Math.max(out.rootPenetration, mid);
          else out.penetration = Math.max(out.penetration, mid);
          out.bodyMidPenetration = Math.max(out.bodyMidPenetration, this.body.collide(mx, my, mz, bodyRadius(mr, i + 0.5, k.bodySkip), nrm));
        }
      }
    }
    return out;
  }

  stats() {
    const n = Math.min(this.msCount, WINDOW);
    if (!n) return { n: 0, mean: 0, p95: 0, max: 0 };
    const s = Array.from(this.msBuf.subarray(0, n)).sort((a, b) => a - b);
    return { n, mean: s.reduce((a, b) => a + b, 0) / n, p95: s[Math.min(n - 1, Math.floor(n * 0.95))], max: s[n - 1] };
  }

  /* Rod arms' share of each tick (step, contact, settle) over the last WINDOW ticks */
  rodStats() {
    const n = Math.min(this.rodCount, WINDOW);
    if (!n) return { n: 0, mean: 0, p50: 0, p95: 0, max: 0 };
    const s = Array.from(this.rodMs.subarray(0, n)).sort((a, b) => a - b);
    return { n, mean: s.reduce((a, b) => a + b, 0) / n, p50: s[n >> 1], p95: s[Math.min(n - 1, Math.floor(n * 0.95))], max: s[n - 1] };
  }

  resetStats() { this.msCount = 0; this.rodCount = 0; }

  /* Drops the cache's grips and capsule shapes; bodies keep their references until they go, and proxies belong to the physics world */
  destroy() {
    for (let a = 0; a < this.arms.length; a++) if (this.episodes[a]?.h) { this.phys.removeConstraint(this.episodes[a].h); this.episodes[a].h = null; }
    for (const sh of this.shapes.values()) sh.Release();
    this.shapes.clear();
  }

  _skipHeld(a) { return _skipHeld.call(this, a); }

  _recordPush(t, pen, n, x, y, z, r) { return _recordPush.call(this, t, pen, n, x, y, z, r); }
  _touches() { return _touches.call(this); }
  _taste(dt) { return _taste.call(this, dt); }
  _suckers(dt) { return _suckers.call(this, dt); }
  _sliding(arm, j, g, toy, dt) { return _sliding.call(this, arm, j, g, toy, dt); }
  _ignored(a, toy) { return _ignored.call(this, a, toy); }
  _maybeStart(a) { return _maybeStart.call(this, a); }
  _start(a, toy) { return _start.call(this, a, toy); }
  _retaste(a, ep) { return _retaste.call(this, a, ep); }
  _episode(a, ep, dt) { return _episode.call(this, a, ep, dt); }
  _grip(a, ep, j) { return _grip.call(this, a, ep, j); }
  _heldBy(toy) { return _heldBy.call(this, toy); }
  _segAt(arm, arc) { return _segAt.call(this, arm, arc); }
  _gripPoint(a, ep, out) { return _gripPoint.call(this, a, ep, out); }
  _readGrips() { return _readGrips.call(this); }
  _moveProxies(dt) { return _moveProxies.call(this, dt); }
  _keepOut(a, toy, G, q) { return _keepOut.call(this, a, toy, G, q); }
  _reject(a, ep) { return _reject.call(this, a, ep); }
  _end(a, ignore, why) { return _end.call(this, a, ignore, why); }
  _anchors(a) { return _anchors.call(this, a); }
  _pushToys(dt) { return _pushToys.call(this, dt); }
  _gripLoads(dt) { return _gripLoads.call(this, dt); }
  _rodPush(a, dt) { return _rodPush.call(this, a, dt); }
  _rootWrench(a) { return _rootWrench.call(this, a); }
  _hand(a, one, dt, F, M, ramp) { return _hand.call(this, a, one, dt, F, M, ramp); }
  _bank(list, dt, sm, ss, c) { return _bank.call(this, list, dt, sm, ss, c); }
  _handClear(a) { return _handClear.call(this, a); }
  braceable(a) { return braceable.call(this, a); }
  handReset() { return handReset.call(this); }
  gripAtRoot(a) { return gripAtRoot.call(this, a); }
  _dropSeals(a, keepPlant = false) { return _dropSeals.call(this, a, keepPlant); }
  _seals(a, dt) { return _seals.call(this, a, dt); }
  _letGo(a, dt, intent) { return _letGo.call(this, a, dt, intent); }
  _peelStart(a, j, time, kind, why, rest) { return _peelStart.call(this, a, j, time, kind, why, rest); }

  /* Withdraws arm a's intent-asked releases not yet begun; _letGo asks again for any still owed */
  unaskIntent(a) {
    const st = this.seals[a];
    if (!st?.pAt) return;
    for (let j = 0; j < this.S; j++) if (!st.pKind[j] && st.pAt[j] === st.pAt[j] && st.pWhy[j] === 'intent') st.pAt[j] = NaN;
  }

  _ask(a, j, why, rest) { return _ask.call(this, a, j, why, rest); }
  _ripple(a) { return _ripple.call(this, a); }
  _peelEnd(a, j, dt) { return _peelEnd.call(this, a, j, dt); }
  _peelClear(st, j) { return _peelClear.call(this, st, j); }
  _peelOff(a) { return _peelOff.call(this, a); }
  _readBack(st, body, j) { return _readBack.call(this, st, body, j); }
  _react(a, j, dt) { return _react.call(this, a, j, dt); }
  _drop(a, j, why, dt) { return _drop.call(this, a, j, why, dt); }
  _toyHold(a, j, dt) { return _toyHold.call(this, a, j, dt); }
  _intent(a) { return _intent.call(this, a); }
  _footTask(a, g) { return _footTask.call(this, a, g); }

  _primOf(entry) { return _primOf.call(this, entry); }

  _sealBirth(a, j, st, body, kind, entry) { return _sealBirth.call(this, a, j, st, body, kind, entry); }
  _plantBirth(a, j, st, pg, r) { return _plantBirth.call(this, a, j, st, pg, r); }
  _sealHeld(a, j, st, body) { return _sealHeld.call(this, a, j, st, body); }
  _toToy(P, w, A, C, N, l) { return _toToy.call(this, P, w, A, C, N, l); }
  _freshSeals() { return _freshSeals.call(this); }

  /* Clean slate for a scenario (Locomotion.reset): nothing latched, beats redrawn, no seal history; free life keeps it all */
  resetHistory() { this.reflexes.resetLatch(); this._freshSeals(); }

  _sealEnd(a, j, why, force = 0, peel = null) { return _sealEnd.call(this, a, j, why, force, peel); }

  /* The panel's G: hard-grip whatever the arms touch or hold; once any grip is hard by command, let go of everything. Returns what it did */
  toggleGrip() {
    if (this.episodes.some((e) => e?.commanded)) return this.releaseAll();
    let n = 0;
    for (const ep of this.episodes) if (ep && ep.rule.grip > 0) { ep.commanded = true; ep.hard = true; n++; }
    return n ? 'hard' : 'none';
  }

  /* Arm i lets go of the toy it holds or tastes, peels its seals if any is on a toy, and leaves that toy alone a while. True if it had one */
  dropToy(n, why = 'drop') {
    const a = this.slotOf(n), st = this.seals?.[a];
    if (a < 0 || !this.episodes[a]) return false;
    this._end(a, true, why);
    if (st?.toy.some((t, j) => t && st.kind[j])) this.releaseSeals(a);
    return true;
  }

  /* Arm n's live grip outlasts its taste's hold until something lets it go. True if it had one. */
  keepGrip(n) {
    const ep = this.episodes[this.slotOf(n)];
    if (!ep?.h) return false;
    ep.commanded = true;
    return true;
  }

  /* Arm n's episode on toy, begun if none, lasts until let go, so a wrap keeps tasting and sealing; false while the arm is on another thing or ignores this one */
  feel(n, toy) {
    const a = this.slotOf(n);
    if (a < 0 || !toy || tasteRecoils(toy.taste ?? toy.tag) || this._ignored(a, toy) || (this.episodes[a] && this.episodes[a].toy !== toy)) return false;
    (this.episodes[a] ?? this._start(a, toy)).commanded = true;
    return true;
  }

  releaseAll() {
    for (let a = 0; a < this.arms.length; a++) {
      this._end(a, true, 'release');
      this.releaseSeals(a);
    }
    return 'released';
  }

  releaseSeals(a) { return releaseSeals.call(this, a); }

  /* Whether a pull on arm i's grip reels the thing in ('object') or hauls the body to it ('body'), why, and the inputs: anchors or a wedge, in-water weight for a lift, friction toll for a drag (loco-carry-core.js) */
  whoMoves(n) {
    const i = this.slotOf(n);
    if (i < 0) return null;
    const inputs = moveInputs(this, i);
    return inputs ? { ...whoMovesInWater(inputs), ...inputs } : null;
  }

  /* Arm i's gripped small thing rides in the web beside the crown ring until let go: an endless fetch `stand` m below the mouth and `out` m toward the arm's base, hard by command so boredom and flicker don't end it */
  stow(n, { stand = 0, out = 0, duration } = {}) {
    const i = this.slotOf(n), ep = this.episodes[i], arm = this.arms[i];
    if (!ep?.h || ep.frozen || !this._claim(i, 'held')) return false;
    // The fetch's hold falls back to its knob for non-finite values, so the endless hold is set after
    if (!this._fetch(i, { grasp: ep.arc / arm.length, hold: 1e9, duration })) return false;
    arm.goal.hold = Infinity;
    this.fetchStand[i] = Math.max(0, stand);
    this.fetchOut[i] = Math.max(0, out);
    ep.commanded = ep.hard = ep.fetched = ep.stowed = true;
    return true;
  }

  /* Stops arm i's grip driving its toy (on), or drives it again from world point p (off): the constraint goes off and the proxy rests, so a haul moves the toy only by the impulse it's given */
  freeze(n, on, p = null) {
    const i = this.slotOf(n), ep = this.episodes[i], proxy = this.proxies[i];
    if (!ep?.h) return false;
    if (on) {
      if (ep.frozen) return true;
      ep.h.c.SetEnabled(false);
      this.phys.stopKinematic(proxy);
      ep.frozen = true; ep.fEma = 0;
      this.reaction[i * 3] = this.reaction[i * 3 + 1] = this.reaction[i * 3 + 2] = 0;
      return true;
    }
    if (!ep.frozen) return true;
    if (p && Number.isFinite(p[0] + p[1] + p[2])) {
      this.phys.teleport(proxy, p[0], p[1], p[2], 0, 0, 0, 1);
      this.gripPos[i * 3] = p[0]; this.gripPos[i * 3 + 1] = p[1]; this.gripPos[i * 3 + 2] = p[2];
    }
    ep.h.c.SetEnabled(true);
    ep.frozen = false; ep.fEma = 0; ep.ticks = 0; ep.load.fill(0); ep.vel = null;
    this.phys.wake(ep.toy);
    return true;
  }

  /* Arm i's sealed furniture contacts: segment, point, normal, N borne before tearing (force) and held with routinely (hold), taste */
  anchors(n) { const i = this.slotOf(n); return i >= 0 ? this.anchorList[i].slice(0, this.anchorCount[i]) : []; }

  /* Per arm: share of touching suckers sealed, what it holds (by taste) or tastes, and how hard */
  suckerReport() {
    return this.banks.map((b, a) => {
      const ep = this.episodes[a], R = this.reaction;
      return {
        share: b.touching ? b.sealedCount / b.touching : 0, sealed: b.sealedCount, touching: b.touching,
        holds: ep?.h ? ep.taste : null, tastes: ep && !ep.h ? ep.taste : null, hard: !!ep?.hard, reaction: Math.hypot(R[a * 3], R[a * 3 + 1], R[a * 3 + 2]),
      };
    });
  }

  suckerPoint(a, i, out) {
    const arm = this.bodies[a], L = this.layouts[a], j = L.seg[i];
    const f = Math.max(0, Math.min(1, (L.arc[i] - arm.arc0[j]) / arm.len0[j])), F = segFrame(arm, j, f, this._fr);
    if (!F) return null;
    // On the skin as drawn: a rod's collision radius is capped near the root.
    const R = arm.drawRad ?? arm.rad, r = R[j] + (R[j + 1] - R[j]) * f, side = L.row[i] ? 0.4 : -0.4;
    for (let c = 0; c < 3; c++) out[c] = F.m[c] + F.e2[c] * r * 0.9 + F.e3[c] * r * side;
    return out;
  }
}

/* Per-segment seal state under rodKnobs.grace beside st.A: contact point, normal (a toy's in its frame), primitive, toy pose at the anchor's issue, intent, firming start (-1 none), offset before reprojection, limits */
export function graceSeals(S) {
  return {
    P: new Float64Array(S * 3), N: new Float64Array(S * 3), prim: new Int32Array(S).fill(-1), pose: new Float64Array(S * 7),
    int: new Uint8Array(S), riseT: new Float64Array(S).fill(-1), pre: new Float64Array(S).fill(NaN), shear: new Float64Array(S), adh: new Float64Array(S), s0: new Float64Array(S),
    ...peelSeals(S),
  };
}

/* Per-segment peel state under rodKnobs.peel: queued start (NaN none), queued this tick, PEEL, why, rest, time; record of start force, largest step, last force, start; last tick's slip, which drag relax reads */
export function peelSeals(S) {
  return {
    pAt: new Float64Array(S).fill(NaN), req: new Uint8Array(S), pKind: new Uint8Array(S), pWhy: new Array(S).fill(null), pRest: new Float64Array(S),
    pDur: new Float64Array(S), pF0: new Float64Array(S), pStep: new Float64Array(S), pLast: new Float64Array(S), pT0: new Float64Array(S), slip0: new Float64Array(S),
  };
}
