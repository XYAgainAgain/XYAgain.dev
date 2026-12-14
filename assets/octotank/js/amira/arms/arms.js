import { LAYERS } from '../../config.js';
import { CLAIM_TIERS, claimWins, settleOwner, whoMovesInWater } from '../locomotion/loco-carry-core.js';
import { moveInputs } from '../locomotion/loco-carry.js';
import { Arm, ARM_KNOBS as CORE_KNOBS, makeSdfWorld, makeArmContact, separateArms, ShellBody, BodyEllipsoid, bodyRadius, facing, mulberry32, focusChain } from './arm-core.js';
import { RodArm, ROD_ARM_KNOBS, armMassShare, splitPush, spreadLoad, rootWrench, aimStep } from './arm-rod.js';
import { reprojectSeal, REPROJECT } from './arm-rod-core.js';
import { RodCoupler } from './rod-coupler-core.js';
import { LOCO_KNOBS } from '../locomotion/locomotion-core.js';
import { CLIMB_KNOBS } from '../locomotion/loco-climb-core.js';
import { makeTrail, makeSpread, makeTuck } from './arm-plant-core.js';
import { makeStream, makeFlat } from './arm-plant-core.js';
import { makeWrap } from './arm-wrap-core.js';
import { makeGesture } from './arm-gesture-core.js';
import { SUCKER_KNOBS, layoutSuckers, SuckerBank, tasteRule, tasteGrip, tasteRecoils, sampleHold, tasteSalience, isDiscovery, TASK_GOALS, Familiarity, thingOf, severityOf, SEAL_NONE, SEAL_WORK, SEAL_HARD, toFrame, spanStretch, worstStretch } from './sucker-core.js';
import { ArmRecords } from './arm-records.js';
import { ArmCrowd } from './arm-crowd.js';
import { ArmReflexes } from './arm-reflex.js';
import { ArmBlocked } from './arm-blocked.js';
import { worstStretches, worstBoth, anatSpans, emergencyTime, rippleOrder, relaxStep, commandedStretch } from './arm-peel-core.js';
import { clearOf } from './aim-clear-core.js';

/* Eight arm programs (arm-core.js) driving a kinematic Jolt capsule per segment. Each tick: root frames, programs and
   contact, arm-on-arm rounds, the suckers (touch, taste, flicker, grips), then the capsules follow the solved chains.
   Everything that touches, tastes, collides, or draws reads `bodies`: a rod arm's rod (arm-rod.js), else the arm. */

export const ARM_KNOBS = {
  ...CORE_KNOBS,
  collider: 'sdf',       // 'sdf' (JS distance over the layout's statics) or 'jolt' (a sphere query per probe)
  mouthDrop: 0.01,       // m below the crown ring's center where a fetch delivers
  toyStandoff: 0.6,      // a tip grip aims this fraction of the toy's size short of its center, so the tip touches it
  capsuleStep: 0.05,     // stretch between the capsule sizes a segment can switch to
  slotGap: 0.004,        // m between arms laid side by side over one toy
  toyClear: 0.004,       // m a middle-of-the-arm contact sits over a toy's surface
  playFix: true,         // a toy reach's target is kept a segment's radius out of the furniture (aim-clear-core.js)
  looseContact: true,    // arms lie over toys instead of passing into them (and flinging them, being kinematic)
  pushN: 2,              // N an arm can push a loose thing with; Jolt's own arm capsules skip toys unless armsHitToys is on
  breakMargin: 1,        // a grip tears once its pull passes this many times what its sealed suckers bear
  breakSmooth: 0.5,      // weight of the newest reading in the grip's force average
  breakGrace: 2,         // ticks after a grip forms before it can tear; any longer and a dragged toy is crushed into the floor
  capTau: 0.2,           // s the sealed force a tear is judged against is averaged over, as seals flicker
  gripSkip: 2,           // segments either side of a grip's that may lie into the toy it holds
  gripTau: 0.1,          // s the proxy smooths the grip point over, so the toy follows the arm and not its contact jitter
  toyBodyClear: 0.008,   // m a held toy's proxy keeps it off her skin, past the skin vertices' 4 mm radius; under 0, off
  keepOutStep: 0.01,     // m a tick a grip's proxy closes on its cleared spot at most, past the grip smoothing's step, so a wedged toy isn't yanked out at m/s
  smallFix: true,        // false (?smallfix=0): the keep-out uncapped, a thrown toy launched where it lands, the climb's fall watched from any wall hold, any perch spot picked, a den dug on rock
  minGrip: 0.05,         // N of sealed force under which a grip has nothing left holding it
  lostGrace: 0.3,        // s an arm's interest survives without touching the thing, or a grip without a seal
  fetchBeat: 0.25,       // s between food sealing on and the fetch starting
  fetchClear: 1,         // a fetch with food stops this many of the food's sizes short of her mouth
  rejectPush: 0.15,      // m/s a rejected thing leaves the tip with
};

const WINDOW = 1800;
export { CLAIM_TIERS };

/* What an arm's suckers mean this tick (Arms.sealIntent): nothing, feeling, or holding on for a job. */
export const INTENT = { none: 0, touch: 1, firm: 2 };
// How a seal under peel is letting go: the arm meaning to (tip first), pulled off past adhesion, fast, or popped.
export const PEEL = { none: 0, let: 1, adhesion: 2, emergency: 3, pop: 4 };
// A seal's normal may differ this much from its surface's raw one at birth (cos 20°, the rod's own re-issue tolerance).
const NORMAL_AGREE = 0.94;
// A firm hold reads as dragged sliding faster than DRAG_SLIDE m/s, or bearing DRAG_LOAD of its larger limit.
const DRAG_SLIDE = 0.01, DRAG_LOAD = 0.8;
const REPROJECT_WHY = ['on', 'edge', 'off', 'lost'];
const SAND_EDGE = { maxCurve: Infinity };
// rad: a baked field's normal turns up to ~4 mrad between a node and its anchor, so less than this reads as unturned.
const FIELD_EDGE = { minTurn: 0.01 };

export class Arms {
  /* indices: each slot's arm number (her own 0–7 when omitted; the bench holds one arm in slot 0); rods: the arm
     numbers that get rod bodies, rodKnobs their knobs over ROD_ARM_KNOBS; rodMode: 'drive' (the rod is the arm) or
     'shadow' (it runs beside the authored arm, touching nothing); bodyMass: her body's kg, which her arms together
     match (else the mantle's own mass, then her rest volume's); couple: driving rods and her body share one solve. */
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
    // Her body and her driving rods in one solve (rod-coupler-core.js): never on the bench, whose mount is no body.
    this.canCouple = this._anyRod && !this.shadow && typeof mantle.rigidState === 'function';
    this.coupling = !!couple && this.canCouple;
    this.coupler = new RodCoupler({ carry: true });
    this.coupled = null;                              // the shared solve's last report, null on a tick none joined
    this.coupledDt = 0;
    this.joined = new Uint8Array(count);              // per slot, stepped in the shared solve this tick
    this.oneWay = new Uint8Array(count);              // and of those, carried by her spring without pushing back
    this.carried = new Uint8Array(count);             // set by her locomotion each tick: an arm whose stroke carries it, as a driven patch would
    this.restBrace = new Uint8Array(count);           // set by her locomotion each tick: a resting arm bracing her, 1 draping on its rod's bends, 2 holding them
    this.handW = new Float64Array(count).fill(1);     // per slot, the share of a joined rod's root push she takes (rodKnobs.handRamp)
    this.handBank = new Float64Array(6 * count);      // per slot, the impulse and turn about the world origin a ramp held back and owes her
    this.travelling = false;                          // set by her locomotion each tick: she has somewhere to go, so her arms grip the floor
    this.underway = false;                            // travelling as her locomotion's tick leaves it, this tick's new or finished desire included (the rest brace reads it)
    this._joinList = [];
    this._joinEntry = this.arms.map(() => ({ rod: null, p: null, q: null, oneWay: false, w: 1 }));
    // The water's velocity at a point, for the rods' drag: set once the tank's currents exist.
    this.ambient = null;
    this.rodMs = new Float32Array(WINDOW);
    this.rodCount = 0;
    this.track = new Array(count).fill(null);
    // Who holds each arm, strongest tier wins; with no program and no grip it falls back to idle each tick unless a mode holds it.
    this.owner = new Array(count).fill('idle');
    this.slot = new Float64Array(count);   // m across a shared toy, so arms going for one thing lie side by side
    this.slotDir = new Float64Array(count * 2);
    // The squeeze test sets this to a world point; every arm aims at it until it is cleared.
    this.lead = null;
    this.contact = makeArmContact(this.arms);
    // Deep in her, past the skin samples' reach, her own fitted body field answers; the ellipsoid if she has none.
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
    this.blocked = new ArmBlocked(this);
    this.tick(0, 0, true);
  }

  /* The most each rod arm's collision radius may be: clear of both neighbors' roots on her crown at rest by rootGap, two
     rods side by side splitting the spacing. Her canon root is thicker than the authored arms beside it. */
  _rootCaps(rods) {
    const count = this.arms.length, caps = new Array(count).fill(Infinity), P = this.mantle.shell?.positions, R = this.mantle.roots, gap = this.rodKnobs.rootGap;
    if (count < 2 || !P) return caps;
    const isRod = (s) => rods.includes(this.arms[s].index);
    for (let s = 0; s < count; s++) {
      if (!isRod(s)) continue;
      for (const nb of [(s + count - 1) % count, (s + 1) % count]) {
        const a = R[s] * 3, b = R[nb] * 3, d = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
        caps[s] = Math.min(caps[s], isRod(nb) ? (d - gap) / 2 : d - this.arms[nb].rad0[0] - gap);
      }
    }
    return caps;
  }

  _initSuckers(seed) {
    const count = this.arms.length, S = this.S = this.arms[0].n - 1, NS = count * S;
    const sk = this.suckerKnobs = { ...SUCKER_KNOBS };
    this.layouts = this.arms.map((arm) => layoutSuckers(arm.len0, arm.rad0, arm.arc0, arm.index, sk));
    this._layoutGen = this.arms.map((arm) => arm.restGen);
    this.banks = this.layouts.map((L, a) => new SuckerBank(L, this.arms[a].index, sk, seed));
    this.epRng = this.arms.map((arm) => mulberry32(((seed * 3266489917) ^ ((arm.index + 1) * 0x27D4EB2F) ^ 0x7A57E) >>> 0));
    this.touchKind = new Uint8Array(NS);   // per segment: 0 nothing, 1 the furniture, 2 a loose thing, 3 herself
    this.touchTaste = new Array(NS).fill(null);
    this.touchEntry = new Array(NS).fill(null);
    this.touchP = new Float64Array(NS * 3); // the touched surface point, and its outward normal
    this.touchN = new Float64Array(NS * 3);
    this.touchPrim = new Int32Array(NS).fill(-1);   // the allSdf primitive touched, or -1: a seal's own surface for life
    this.refr = new Float64Array(NS);       // time until which a patch that just let go can't seal
    this.slide = new Float64Array(NS * 3);  // each touching patch's averaged sliding velocity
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
    this.reaction = new Float64Array(count * 3);   // N her arm feels from what it grips, last step
    this.anchorForce = new Float64Array(count);    // N its suckers sealed on the furniture bear before tearing
    this.anchorList = this.arms.map(() => []);
    this.anchorCount = new Int32Array(count);
    // The brain's override: with it off, no sucker ever seals on her own skin or arms.
    this.gripSelf = false;
    this.counts = { selfTouch: 0, selfSealed: 0, grips: 0, breaks: 0, release: 0, moveOn: 0, reject: 0, lapse: 0, reflex: 0, fetches: 0, pushes: 0, pushMaxN: 0, seals: 0, sealBreaks: 0, sealDrops: 0 };
    this.pushPen = new Float64Array(count * this.loose.length);
    this.pushNP = new Float64Array(count * this.loose.length * 6);
    this.toyImpulse = new Float64Array(count * this.loose.length * 3);   // N·s each arm gave each loose thing this tick
    const N = S + 1;
    // Per rod node, this tick: the loose thing its contact met (+ 1), that contact's normal, and how deep.
    this.rodToy = this.rods.map((r) => (r ? new Int16Array(N) : null));
    this.rodToyN = this.rods.map((r) => (r ? new Float64Array(N * 3) : null));
    this.rodToyPen = this.rods.map((r) => (r ? new Float64Array(N) : null));
    this.rodOther = new Float64Array(count * 3);   // N·s the rest of a rod's contact (furniture, her body, the other arms) gave it
    this.rootLoad = new Float64Array(count * 6);   // N and N·m about its root each rod put into her this tick (zero when none)
    this.seals = this.rods.map((r) => (r ? { rod: null, kind: new Uint8Array(S), at: new Float64Array(S), t0: new Float64Array(S), cap: new Float64Array(S), toy: new Array(S).fill(null), A: new Float64Array(S * 3), lift: new Float64Array(S), plant: null, plantSeg: -1, beat: new Float64Array(S), loc: new Float64Array(S * 3), grip: new Float64Array(S), ...graceSeals(S) } : null));
    // Per arm, under rodKnobs.grace: the intent resolved this tick, the force its task asks for, the budget its seals
    // share, and what they bore through the last step (N). assigned[a] is the recruiter's say, once one hands out tasks.
    this.sealIntent = new Uint8Array(count).fill(INTENT.touch);
    this.sealTask = new Float64Array(count);
    this.sealBudget = new Float64Array(count);
    this.sealApplied = new Float64Array(count);
    this.assigned = new Array(count).fill(null);
    this._pend = new Int32Array(S); this._pendA = new Float64Array(S * 6);
    // Per arm, under peel: any seal letting go or waiting to, drag relax running, and the worst unexpected strain and
    // anatomical elongation of its sealed spans last tick; the ripple's queue for the arm being sealed.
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
    // What every arm tastes: this tick's touches (one per arm per thing), and the touches that just began, for the brain.
    this.tastes = [];
    this.tasteLog = [];
    this.tasteSeq = 0;
    this.lastTaste = null;
    this.familiar = new Familiarity(sk);
    this._tasting = this.arms.map(() => new Map());
    this._f3 = [0, 0, 0]; this._v3 = [0, 0, 0]; this._p3 = [0, 0, 0];
    this._fr = { m: [0, 0, 0], e1: [0, 0, 0], e2: [0, 0, 0], e3: [0, 0, 0] };
  }

  /* Resting arms curl in toward their suckers; awake ones bend every which way. The brain will set this. */
  get resting() { return this._resting; }
  set resting(v) { this._resting = !!v; for (const a of this.arms) a.resting = this._resting; }

  /* The static furniture as signed-distance primitives, read once from the bodies Jolt already holds. The tank's
     walls become half-spaces on their inner faces: an arm segment is longer than a wall is half thick. */
  _buildWorld(exclude = null) {
    const prims = [], mid = [0, 0, 0];
    this.primEntry = [];
    const walls = this.phys.rigid.filter((e) => e.tag === 'wall'), rock = this.phys.rockwork;
    for (const e of walls) for (let a = 0; a < 3; a++) mid[a] += e.pos[a] / walls.length;
    for (const e of this.phys.rigid) {
      if ((e.tag !== 'wall' && e.tag !== 'panel' && e.tag !== 'rock') || e === rock?.entry) continue;
      const q = this.phys.rotationOf(e);
      if (e.tag === 'wall' && e.kind === 'box') {
        const a = e.size.indexOf(Math.min(...e.size)), side = Math.sign(e.pos[a] - mid[a]) || 1;
        const n = [0, 0, 0];
        n[a] = -side;
        prims.push({ type: 'plane', n, d: e.size[a] - side * e.pos[a] });
      } else if (e.kind === 'box') prims.push({ type: 'box', c: e.pos, h: e.size, q });
      else if (e.kind === 'sphere') prims.push({ type: 'sphere', c: e.pos, r: e.size[0] });
      else if (e.kind === 'capsule') prims.push({ type: 'capsule', c: e.pos, hh: e.size[0], r: e.size[1], q });
      else continue;
      this.primEntry.push(e);
    }
    if (this.phys.terrain) {
      prims.push({ type: 'field', distance: (x, y, z, out) => this.phys.terrain.distance(x, y, z, out) });
      this.primEntry.push(this.phys.terrain.entry);
    }
    // After the sand, so every index before it stands as in a world without the rockwork.
    if (rock?.field && rock.entry) {
      const f = rock.field;
      prims.push({ type: 'field', bounded: true, lo: f.lo, hi: f.hi, distance: (x, y, z, out) => f.distance(x, y, z, out) });
      this.primEntry.push(rock.entry);
    }
    // Loose things go in after the furniture, posed from Jolt each tick: an arm lies over a toy rather than through it.
    // `sdf` (the furniture alone) is what health() measures against.
    this.loose = this.phys.rigid.filter((e) => e !== exclude && (e.tag === 'toy' || e.tag === 'food'));
    const lp = this.loose.map((e) => (e.kind === 'box' ? { type: 'box', h: e.size } : e.kind === 'sphere' ? { type: 'sphere', r: e.size[0] } : { type: 'capsule', hh: e.size[0], r: e.size[1] }));
    this.sdf = makeSdfWorld(prims);
    const all = this.allSdf = makeSdfWorld(prims.concat(lp), { fixed: prims.length });
    this._looseAt = prims.length;
    this._primAt = new Map(this.primEntry.map((e, i) => [e, i]));
    // The loose things at rest at the origin: a toy seal's surface as it stood at the pose its anchor was issued at.
    this.looseLocal = makeSdfWorld(lp, { fixed: 0 });
    this._makeSurface();
    const phys = this.phys, knobs = this.knobs, sdf = this.sdf;
    this._berth = false;
    this._berthN = [0, 0, 0];
    this.world = {
      collide: (x, y, z, r, out, pt) => {
        const jolt = knobs.collider === 'jolt', w = knobs.looseContact ? all : sdf;
        this.world.berthHit = false;
        let pen = jolt ? phys.collideStaticSphere(x, y, z, r, out) : w.collide(x, y, z, r, out, pt);
        if (jolt && !(pen > 0)) pen = 0;
        // A thing that has stung her enough wears a berth every arm keeps out of, yielding into it as into any loose
        // thing; it pushes no toy (no toy push is recorded), and her touches and tastes still read the real shape.
        if (this._berth && this.reflexes?.berths.length) {
          const B = this._berthN, pb = this.reflexes.berth(x, y, z, r, B);
          if (pb > pen) { out[0] = B[0]; out[1] = B[1]; out[2] = B[2]; this.world.loose = true; this.world.berthHit = true; return pb; }
        }
        if (!jolt) {
          // The arm yields to a loose thing over a few ticks rather than being thrown out of it in one; a rod pushing by
          // momentum takes the whole push-out, which splitPush then shares with the toy.
          this.world.loose = pen > 0 && w === all && all.hit >= this._looseAt && !(this._rec >= 0 && this.rodToy[this._rec] && this.rodKnobs.toyPush === 'rod');
          // How far the arm meant to go into a loose thing is how hard it pushes it, once the solve is done.
          if (pen > 0 && this._rec >= 0 && w === all && all.hit >= this._looseAt) {
            this._recordPush(all.hit - this._looseAt, pen, out, x, y, z, r);
            // A rod's node remembers its deepest loose hit, so settle can split that push-out from the furniture's.
            const T = this.rodKnobs.toyPush === 'rod' ? this.rodToy[this._rec] : null;
            if (T && pt >= 0 && pt < T.length && pen > this.rodToyPen[this._rec][pt]) {
              T[pt] = all.hit - this._looseAt + 1; this.rodToyPen[this._rec][pt] = pen;
              const N = this.rodToyN[this._rec];
              N[pt * 3] = out[0]; N[pt * 3 + 1] = out[1]; N[pt * 3 + 2] = out[2];
            }
          }
          return pen;
        }
        this.world.loose = false;
        return pen;
      },
      distance: sdf.distance,
      focus: (lo, hi) => { if (knobs.collider !== 'jolt') (knobs.looseContact ? all : sdf).focus(lo, hi); },
      unfocus: () => { all.unfocus(); sdf.unfocus(); },
      // The furniture whose bounded solids a whole segment is checked against (arm-clear-core.js).
      solids: sdf,
    };
  }

  /* A seal's own surface as reprojectSeal reads it: allSdf primitive _surfAt, a toy's under the pose at
     _surfPose[_surfO..+7] rather than where it stands now; the last distance is kept in _surfD. */
  _makeSurface() {
    const loc = [0, 0, 0], nl = [0, 0, 0];
    this._surfAt = -1; this._surfPose = null; this._surfO = 0; this._surfD = NaN;
    this._surface = (x, y, z, out) => {
      const i = this._surfAt, P = this._surfPose, o = this._surfO;
      let d;
      if (!P) d = this.allSdf.distanceTo(i, x, y, z, out);
      else {
        rotate(-P[o + 3], -P[o + 4], -P[o + 5], P[o + 6], x - P[o], y - P[o + 1], z - P[o + 2], loc, 0);
        d = this.looseLocal.distanceTo(i - this._looseAt, loc[0], loc[1], loc[2], nl);
        rotate(P[o + 3], P[o + 4], P[o + 5], P[o + 6], nl[0], nl[1], nl[2], out, 0);
      }
      return (this._surfD = d);
    };
  }

  _poseLoose() {
    const c = this._c, q = this._q;
    for (let i = 0; i < this.loose.length; i++) {
      const b = this.loose[i].body, p = b.GetPosition(), r = b.GetRotation();
      c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ();
      q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
      this.allSdf.move(this._looseAt + i, c, q);
    }
  }

  /* Rebuilds the loose-contact distance list and buffers when food bodies spawn or are eaten. */
  syncLoose(exclude = null) {
    const count = this.arms.length;
    this._buildWorld(exclude);
    const nL = this.loose.length;
    if (this.pushPen.length !== count * nL) {
      this.pushPen = new Float64Array(count * nL);
      this.pushNP = new Float64Array(count * nL * 6);
      this.toyImpulse = new Float64Array(count * nL * 3);
      this._toyCnt = null;
    }
    for (let q = 0; q < count * this.S; q++) {
      if (this.touchKind[q] !== 2) continue;
      const p = this._primOf(this.touchEntry[q]);
      if (p < 0) { this.touchKind[q] = 0; this.touchEntry[q] = null; this.touchTaste[q] = null; this.touchPrim[q] = -1; }
      else this.touchPrim[q] = p;
    }
    for (let a = 0; a < count; a++) {
      const st = this.seals?.[a];
      if (!st) continue;
      for (let j = 0; j < this.S; j++) {
        if (st.kind[j] !== 2) continue;
        st.prim[j] = this._primOf(st.toy[j]);
        if (st.prim[j] >= 0) continue;
        // A departing body cannot take a seal reaction or carry a peel into the next tick.
        this.rods[a]?.rod?.unseal(j + 1);
        st.kind[j] = 0;
        st.toy[j] = null;
        this._peelClear(st, j);
        this.banks[a].releaseSeg(j);
      }
    }
    this._poseLoose();
  }

  _build() {
    this.chains = [];
    for (const arm of this.bodies) {
      const segs = [];
      for (let s = 0; s < arm.n - 1; s++) {
        const r = capsuleRadius(arm, s, 1);
        const e = this.phys.addRigid('capsule', [arm.len0[s] / 2, r], [0, -1, 0], { motion: 'kinematic', layer: LAYERS.ARMS, friction: 0.8 });
        e.tag = 'arm';
        // The render mesh is built once from `size`; `scale` is how far the live capsule has grown from it.
        e.scale = [1, 1];
        e.bin = this._bin(1);
        e.gen = arm.restGen;
        segs.push(e);
      }
      this.chains.push(segs);
    }
  }

  _bin(lam) { return Math.round((lam - this.knobs.stretchMin) / this.knobs.capsuleStep); }

  /* A capsule sized for segment s of slot a's body at stretch bin b, made once and kept (Jolt capsules can't scale
     unevenly); a rod's thicker drawn radius keys apart from an authored arm's. */
  _shape(a, s, b, arm) {
    const key = (((a * 64 + s) * 64 + b) * 1024 + (arm.restGen & 1023)) * 2 + (arm instanceof RodArm ? 1 : 0);
    let sh = this.shapes.get(key);
    if (!sh) {
      const lam = this.knobs.stretchMin + b * this.knobs.capsuleStep;
      const r = capsuleRadius(arm, s, lam);
      sh = new this.phys.Jolt.CapsuleShape(Math.max(1e-4, arm.len0[s] * lam / 2), r, null);
      sh.AddRef();
      this.shapes.set(key, sh);
    }
    return sh;
  }

  /* Root frames for every arm: the mantle's own when it offers one, else outward from the centroid. */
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
        // Tangent from a fixed reference, not the drifting centroid, so the frame cannot spin from tick to tick.
        let tx = n[2], ty = 0, tz = -n[0];
        if (Math.hypot(tx, tz) < 0.2) { tx = 0; ty = -n[2]; tz = n[1]; }
        const tl = Math.hypot(tx, ty, tz) || 1;
        t[0] = tx / tl; t[1] = ty / tl; t[2] = tz / tl;
      }
      for (let i = 0; i < 3; i++) { R[r * 3 + i] = p[i]; N[r * 3 + i] = n[i]; T[r * 3 + i] = t[i]; }
      ox += p[0]; oy += p[1]; oz += p[2];
    }
    // The sucker side faces out of her underside: the ring's own normal, else centroid toward the ring's center.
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
    // With the Stage 4 loads off, nothing of theirs touches the rod: her body runs as it did before them.
    if (this.rodKnobs.gripLoad || this._loadLive) this._gripLoads(dt);
    this.pushPen.fill(0);
    this.toyImpulse.fill(0); this.rodOther.fill(0); this.rootLoad.fill(0);
    if (this.rodKnobs.toyPush === 'rod') for (let a = 0; a < arms.length; a++) if (this.rodToy[a]) { this.rodToy[a].fill(0); this.rodToyPen[a].fill(0); }
    this._frames();
    this._poseLoose();
    // The berths too, so this tick's contact keeps off where a latched thing is, not where it was.
    if (this.reflexes.berths.length) this.reflexes.poseBerths();
    this.body.fit(m.positions, m.shell.faces, m.shell.count, m.origin, this.rootsW, k.bodyScale);
    this._slots();
    if (dt > 0) this.crowd.tick(dt);
    // Her rigid state as Jolt will start its step: nothing below writes her velocities before the shared solve does.
    const ambient = this.rodKnobs.current ? this.ambient : null, list = this._joinList;
    const rigid = this.coupling && this.canCouple && dt > 0 && m.drive !== 'pin' ? m.rigidState() : null;
    const join = !!rigid && rigid.M > 0 && Number.isFinite(rigid.c[0] + rigid.c[1] + rigid.c[2] + rigid.v[0] + rigid.v[1] + rigid.v[2] + rigid.w[0] + rigid.w[1] + rigid.w[2]);
    list.length = 0;
    this.joined.fill(0); this.oneWay.fill(0);
    for (let a = 0; a < arms.length; a++) {
      const arm = arms[a];
      arm.setLead(this.lead);
      this.owner[a] = settleOwner(this.owner[a], arm.busy || !!this.episodes?.[a]?.h);
      const g = arm.goal;
      if (!g || g.kind === 'lead') this.track[a] = null;
      else if (g.kind === 'fetch') {
        const o = this._o, st = this.fetchStand[a];
        g.target[0] = this._mouth[0] + o[0] * st; g.target[1] = this._mouth[1] + o[1] * st; g.target[2] = this._mouth[2] + o[2] * st;
        // A stowed thing sits out from the mouth toward this arm's base, in the web, since flat on the floor her crown
        // has no room under it.
        const out = this.fetchOut[a], N = this.rootsN, nl = Math.hypot(N[a * 3], N[a * 3 + 2]);
        if (out > 0 && nl > 1e-6) { g.target[0] += (N[a * 3] / nl) * out; g.target[2] += (N[a * 3 + 2] / nl) * out; }
      }
      // Followed while the bend travels, then held: an arm that kept chasing a toy it was shoving would carry it off. Its
      // suckers keep turning toward the toy either way.
      else if (this.track[a]) {
        if (g.kind === 'reach') { this._toyTarget(a, this.track[a], g.target); if (!this.aimOk) this.blocked.unclear(a); }
        const p = this.track[a].body.GetPosition();
        if (g.face) { g.face[0] = p.GetX(); g.face[1] = p.GetY(); g.face[2] = p.GetZ(); }
      }
      // A driving rod's intent chain is a ghost: what it pokes into, its rod pushes.
      const rod = this.rods[a];
      if (rod) { rod.gripping = !!this.episodes?.[a]?.h; rod.restBraced = this.restBrace[a]; rod.travelling = this.underway; if (!this.shadow) this._aimRod(a, dt); }
      // Coupled, the intent chain lies on things at its rod's girth: laid at its own thinner one, the rest shape it hands the
      // rod sinks into the floor, and the floor's push on the rod lifts and rolls her.
      if (rod) { arm.contactRad0 = this.coupling ? rod.rad0 : null; rod.coupled = this.coupling; }
      this._rec = rod && !this.shadow ? -1 : a; this._skipHeld(a);
      this._berth = true;
      arm.step(dt, this.world, this.body);
      this._berth = false;
      if (rod) {
        const t1 = performance.now();
        this.holdDelta[a].set(arm.rest);
        // Seals turned off let go before the solve, not after it.
        if (!this.rodKnobs.seals && rod.rod.nSeals) this._dropSeals(a);
        const joins = rod.prepare(dt, ambient, join);
        // A rod laid out afresh holds no load: what was owed for it goes with the old pose.
        if (rod._fresh) this._handClear(a);
        if (joins) {
          // A patch her spring drives carries its arm and, once handed over, takes nothing back: that spring is already her push and hold. So does
          // an arm her stroke carries between holds, or its swing for the next one shoves her into the wall she climbs.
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
      // Her patch springs are inside the solve, so the arms' push and the springs' hold settle together.
      const C = this.coupler, rk = this.rodKnobs;
      C.carryTurn = rk.coupleTurn > 0 ? rk.coupleTurn : Infinity; C.extra = Math.max(0, Math.round(rk.coupleExtra) || 0);
      const wet = m.wetRigid(rigid), t1 = performance.now(), out = C.step(dt, wet, list, ambient, m.springAnchors?.() ?? null);
      // The momentum owed next tick was worked out against this velocity; if it did not land, neither does that. It was
      // figured with the water she drags, and lands on her alone, so it shrinks by the same ratio to give the same speed.
      if (m.addRigidVelocity(out.dv, out.dw, rigid.c)) {
        const sm = rigid.M / wet.M, ss = wet === rigid ? 1 : 1 / (1 + Math.max(0, m.knobs.addedSpin)), dP = this._dP ??= [0, 0, 0], dL = this._dL ??= [0, 0, 0];
        for (let i = 0; i < 3; i++) { dP[i] = out.dP[i] * sm; dL[i] = out.dL[i] * ss; }
        if (this._bank(list, dt, sm, ss, rigid.c)) for (let i = 0; i < 6; i++) (i < 3 ? dP : dL)[i % 3] += this._rel[i];
        m.owe(dP, dL);
      }
      for (let a = 0; a < arms.length; a++) if (this.joined[a]) this.rods[a].commit();
      this.coupled = out; this.coupledDt = dt;
      // Her as the joined rods' contact finds her: moving as the solve left her, taking back what her skin pushes them by.
      const her = this._her ??= { body: this.body, c: [0, 0, 0], v: [0, 0, 0], w: [0, 0, 0], M: 0, Ii: null, P: [0, 0, 0], L: [0, 0, 0] };
      for (let i = 0; i < 3; i++) { her.c[i] = rigid.c[i]; her.v[i] = rigid.v[i] + out.dv[i]; her.w[i] = rigid.w[i] + out.dw[i]; her.P[i] = 0; her.L[i] = 0; }
      her.M = wet.M; her.Ii = wet.Ii;
      rodMs += performance.now() - t1;
    } else this.coupled = null;
    // Rounds of arm-on-arm contact between the bodies, then each one's world contact, which has the last word; a driving
    // rod's intent chain contacts on its own, and a shadow rod meets only the world and her body, shoving nothing.
    const C = this.contact, rounds = Math.max(1, k.finishIters), hold = this.rodKnobs.hold, shadow = this.shadow;
    // A driving rod's intent chain meets no other arm between the rounds, so it runs only the last intentRounds of them.
    const ir = Math.round(this.rodKnobs.intentRounds), intentFrom = rounds - (ir >= 1 ? Math.min(rounds, ir) : rounds);
    C.tick++;
    C.touchGap = this.suckerKnobs.touchGap; C.faceCos = this.suckerKnobs.faceCos;
    for (let it = 0; it < rounds; it++) {
      const last = it === rounds - 1;
      separateArms(this.bodies, k, C, last ? 1 : 0);
      for (let a = 0; a < arms.length; a++) {
        const rod = this.rods[a], drives = rod && !shadow;
        this._rec = drives ? -1 : a; this._skipHeld(a);
        this._berth = true;
        if (!drives || it >= intentFrom) arms[a].finishPass(this.world, this.body, last, !drives || hold === 'ghost');
        this._berth = false;
        if (!rod) continue;
        const t1 = performance.now();
        this._rec = drives ? a : -1; this._berth = drives;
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
      // A one-way rod's momentum never reaches her, so neither does its push off her skin.
      rod.settle(dt, this.joined[a] && !this.oneWay[a] ? this._her : null, this._joinEntry[a].leave ? this.handW[a] : 1);
      if (!shadow && (this.rodKnobs.grip > 0 || rod.rod._gLive)) {
        if (!gripping) { gripping = true; this.sdf.unfocus(); }
        rod.floorGrip(this.sdf, this.travelling);
      }
      // The contact hold comes from the rod: what it lies on bends the program's later rest shapes, never its sag.
      if (hold === 'rod' && !shadow) arms[a]._feedback(rod.contactHold);
      // What the hold, from whichever chain gave it, added to the rest shape this tick.
      const H = this.holdDelta[a], R = arms[a].rest;
      for (let i = 0; i < H.length; i++) H[i] = R[i] - H[i];
      // A joined rod moves her in the shared solve; the explicit wrench is for a rod sitting out a shared tick. Fed back a
      // tick late on every tick, as it would be with the solve off, it grows at her mass.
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

  /* Arms tracking the same toy get places across it in the order their roots sit around it. */
  _slots() {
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
      // Across is perpendicular to the toy-to-her line, flat; each arm's root says which side of that line it is on.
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

  _place(dt, teleport) {
    const q = this._q, J = this.phys.Jolt, bodies = this.phys.bodies, step = this.knobs.capsuleStep;
    for (let a = 0; a < this.arms.length; a++) {
      const arm = this.bodies[a], X = arm.X, segs = this.chains[a];
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        let dx = X[s * 3 + 3] - X[s * 3], dy = X[s * 3 + 4] - X[s * 3 + 1], dz = X[s * 3 + 5] - X[s * 3 + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (l > 1e-9) { dx /= l; dy /= l; dz /= l; } else { dx = 0; dy = 1; dz = 0; }
        const cx = (X[s * 3] + X[s * 3 + 3]) / 2, cy = (X[s * 3 + 1] + X[s * 3 + 4]) / 2, cz = (X[s * 3 + 2] + X[s * 3 + 5]) / 2;
        if (!Number.isFinite(cx + cy + cz)) continue;
        // A new size only once the stretch has moved well past the current bin, so a segment never flickers between two.
        // A rod's segment can be squeezed or pulled past what a program asks for; its capsule stops at a sane size.
        const lam = Math.max(0.5, Math.min(2.5, arm.lam[s])), b = this._bin(lam);
        if (seg.gen !== arm.restGen || (b !== seg.bin && Math.abs(lam - (this.knobs.stretchMin + seg.bin * step)) > 0.6 * step)) {
          const rl = this.knobs.stretchMin + b * step;
          bodies.SetShape(seg.id, this._shape(a, s, b, arm), false, J.EActivation_Activate);
          seg.bin = b; seg.gen = arm.restGen;
          const r0 = seg.size[1], h0 = seg.size[0], r = capsuleRadius(arm, s, rl);
          seg.scale[0] = r / r0; seg.scale[1] = (arm.len0[s] * rl / 2 + r) / (h0 + r0);
        }
        quatFromY(dx, dy, dz, q, 0);
        if (teleport || !(dt > 0)) this.phys.teleport(seg, cx, cy, cz, q[0], q[1], q[2], q[3]);
        else this.phys.moveKinematic(seg, cx, cy, cz, q[0], q[1], q[2], q[3], dt);
      }
    }
  }

  /* Where a reach for a toy aims: its near top, so the middle of the arm lies over it; a tip grip aims at its near
     side, so the tip arrives touching it rather than inside it. */
  _toyTarget(a, toy, out) {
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

  /* A toy target cleared of the furniture, else the point over the toy (x, top, z), then the keep-out; aimOk false when
     neither clears or the keep-out pushes it back into a solid. */
  _aimed(a, out, j, x, top, z) {
    const goal = this.arms[a].goal, fix = this.knobs.playFix;
    let ok = true;
    if (fix && !this.clearAim(a, out, j)) { out[0] = x; out[1] = top; out[2] = z; ok = this.clearAim(a, out, j); }
    // A careful try after a recoil stops short of the noxious thing (arm-reflex.js).
    const t = goal?.keepOut ? this.reflexes.keepOut(a, out) : out;
    if (fix && ok && goal?.keepOut) ok = this.sdf.distance(t[0], t[1], t[2], this._aimN) >= this.bodies[a].rad[j] - 1e-6;
    this.aimOk = ok;
    return t;
  }

  /* p moved to lie segment j's radius (the grip segment's by default) clear of the furniture, leaving a solid on the side
     of `from` (arm a's root by default); false, p untouched, if it can't be. */
  clearAim(a, p, j = this.arms[a].gripAt, from = this.arms[a].frame.p) {
    return clearOf(this.sdf, p, this.bodies[a].rad[j], this._aimN ??= [0, 0, 0], from);
  }

  /* A driving rod's reach or fetch (a stroke's foot too) aims through its rod: the intent chain goes for goal.aim, its target
     moved by how far the rod hangs off it, so a soft arm's sag and lag land where meant; goal.target stays the program's. */
  _aimRod(a, dt) {
    const k = this.rodKnobs, arm = this.arms[a], rod = this.rods[a], g = arm.goal, fetch = g?.kind === 'fetch';
    if (!g || (g.kind !== 'reach' && g.kind !== 'hold' && !fetch) || !g.target) return;
    // Off, an aim already set is cleared with its offset; one never set stays unset, so the twin check's goals still match.
    if (!k.aim || !rod.started || arm.valid === false) { if (g.aim) { g.aim = null; g.aimOff = null; } return; }
    const off = g.aimOff ??= [0, 0, 0], A = g.aim ??= [0, 0, 0], T = g.target, i = fetch ? arm.fetchJoints(g.grasp)[2] : arm.gripAt;
    // Weighed as the grip itself comes in, so a reach's travel (and a grip point left over from the last goal) adds nothing.
    const u = g.kind === 'hold' ? 1 : Math.min(1, g.t / Math.max(1e-6, g.duration)), from = arm.knobs.gripFrom;
    const s = Math.max(0, Math.min(1, (u - from) / Math.max(1e-6, 1 - from))), w = s * s * (3 - 2 * s);
    if (dt > 0 && w > 0) aimStep(off, arm.X, rod.X, i * 3, (1 - Math.exp(-dt / Math.max(1e-3, k.aimTau))) * w, k.aimMax);
    A[0] = T[0] + off[0]; A[1] = T[1] + off[1]; A[2] = T[2] + off[2];
  }

  /* The slot holding arm number `index`, or -1. Methods that take an arm take its number and resolve it here. */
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
    // No arm reaches for a thing that has stung her enough to latch.
    if (!arm || !toy || this.reflexes?.latched(toy)) return false;
    // The goal decides tip or middle, and the target depends on which, so place it once the goal exists.
    const p = toy.body.GetPosition(), face = [p.GetX(), p.GetY(), p.GetZ()];
    this.aimMiss = false;
    if (!arm.reach(this._toyTarget(i, toy, [0, 0, 0]), { face, ...opts })) return false;
    this._toyTarget(i, toy, arm.goal.target);
    // No clear target: the reach just made is undone before it moves.
    if (!this.aimOk) { arm.moveOn(); this.aimMiss = true; return false; }
    this.track[i] = toy;
    return true;
  }

  /* Every free arm reaches for the toy nearest its own root, following it while the bend travels, then holding. */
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

  /* Bring arm i's grasp to her mouth; opts.grasp is where along the arm it holds (default: where it last touched). */
  fetch(i, opts) { return this._fetch(this.slotOf(i), opts); }

  _fetch(i, opts) {
    const arm = this.arms[i];
    if (!arm || !arm.fetch(this._mouth, opts)) return false;
    this.track[i] = null;
    this.fetchStand[i] = 0; this.fetchOut[i] = 0;
    return true;
  }

  /* Every arm holding something after a reach fetches it. */
  fetchHolding(opts) {
    let sent = 0;
    for (let i = 0; i < this.arms.length; i++) if (this.arms[i].goal?.kind === 'hold' && this._fetch(i, opts)) sent++;
    return sent;
  }

  idle() { for (let i = 0; i < this.arms.length; i++) { this.track[i] = null; this.arms[i].idle(); } }

  /* Plant arm i on one of its anchors ({ seg, p, n, taste }): that segment holds still on the surface. */
  plant(n, anchor) {
    const i = this.slotOf(n), arm = this.arms[i];
    if (!arm || !anchor || !arm.plant(anchor.p, anchor.n, anchor.seg)) return false;
    arm.goal.entry = this.touchEntry[i * this.S + anchor.seg] ?? null;
    arm.goal.taste = anchor.taste ?? null;
    this.track[i] = null;
    return true;
  }

  unplant(i) { const arm = this.arms[this.slotOf(i)]; if (arm?.goal?.kind === 'plant') arm.idle(); }

  /* Arm i trails behind a jet moving along unit v, opened by spread radians, its base and tip stiffness as shares of
     stiffBehind (arm-plant-core.js). */
  trail(i, v, spread, stiff, tip) { return this._goal(this.slotOf(i), makeTrail(v, spread, stiff, tip)); }

  /* Arm i spreads out and down, `down` radians below level, as she sinks after a jet; or along unit `aim`, a hop's parachute. */
  spread(i, down, aim) { return this._goal(this.slotOf(i), makeSpread(down, aim)); }

  /* Arm i curls in under her and stays there. */
  tuck(i, curl) { return this._goal(this.slotOf(i), makeTuck(curl)); }

  /* Arm i streams behind a mantle-first jet, or trails back and out in the head-first swim, along the wake in src, which
     its owner refreshes every tick (arm-plant-core.js). */
  stream(i, src) { const g = makeStream(src); return !!g && this._goal(this.slotOf(i), g); }

  flat(i, src) { const g = makeFlat(src); return !!g && this._goal(this.slotOf(i), g); }

  /* Arm i wraps the feature along path { pts, nrm, count } (loco-perch-core.js wrapPath), suckers in. */
  wrap(i, path) {
    const s = this.slotOf(i), arm = this.arms[s], g = arm && makeWrap(arm, path);
    if (!g || !this._goal(s, g)) return false;
    // A wrap starts at its programmed length, without stretch drag relax gave the arm's last hold.
    if (!this.rodKnobs.relaxWraps && arm.relaxGoal) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
    return true;
  }

  /* Arm n does one living gesture, spec as arm-gesture-core.js makeGesture takes it. */
  gesture(n, spec, k) { const s = this.slotOf(n), arm = this.arms[s], g = arm && makeGesture(spec, arm.len0, arm.lim, k); return !!g && this._goal(s, g); }

  _goal(i, g) {
    const arm = this.arms[i];
    if (!arm || (g.kind === 'trail' && !g.v.every(Number.isFinite))) return false;
    arm.goal = g;
    arm.reachB = 0;
    this.track[i] = null;
    return true;
  }

  /* Take arm i at a tier (idle < attend < stroke < reflex < mode < held); false while a stronger one holds it. */
  claim(i, tier) { return this._claim(this.slotOf(i), tier); }

  _claim(i, tier) {
    if (!(i >= 0 && i < this.owner.length) || !claimWins(this.owner[i], tier)) return false;
    this.owner[i] = tier;
    return true;
  }

  unclaim(n, tier) { const i = this.slotOf(n); if (i >= 0 && this.owner[i] === tier) this.owner[i] = 'idle'; }

  /* NaN, contact, length, and bend, measured on the solved chains against the layout's own distance field. */
  health() {
    // The root rides a shell vertex and inherits the mantle's own contact, so it is measured on its own.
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
          // Segment midpoints too, where a capsule could cut a corner the points straddle.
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

  /* The rod arms' own share of each tick (step, contact, settle), over the last WINDOW ticks. */
  rodStats() {
    const n = Math.min(this.rodCount, WINDOW);
    if (!n) return { n: 0, mean: 0, p50: 0, p95: 0, max: 0 };
    const s = Array.from(this.rodMs.subarray(0, n)).sort((a, b) => a - b);
    return { n, mean: s.reduce((a, b) => a + b, 0) / n, p50: s[n >> 1], p95: s[Math.min(n - 1, Math.floor(n * 0.95))], max: s[n - 1] };
  }

  resetStats() { this.msCount = 0; this.rodCount = 0; }

  /* Drops the grips and the capsule shapes this cache holds; the bodies keep their own references until they go, and
     the proxies belong to the physics world. */
  destroy() {
    for (let a = 0; a < this.arms.length; a++) if (this.episodes[a]?.h) { this.phys.removeConstraint(this.episodes[a].h); this.episodes[a].h = null; }
    for (const sh of this.shapes.values()) sh.Release();
    this.shapes.clear();
  }

  /* An arm lies over toys but not over the patch that grips one: pushed out of what follows it, it would chase its own
     toy. The rest of the arm still lies over it, or it sinks in and pops out when the grip ends. */
  _skipHeld(a) {
    const ep = this.episodes?.[a], w = this.allSdf;
    w.skip = ep?.h ? this._looseAt + this.loose.indexOf(ep.toy) : -1;
    if (ep?.h) { const j = this._segAt(this.arms[a], ep.arc); w.skipLo = j - this.knobs.gripSkip; w.skipHi = j + 1 + this.knobs.gripSkip; }
  }

  _recordPush(t, pen, n, x, y, z, r) {
    const k = this._rec * this.loose.length + t;
    if (pen <= this.pushPen[k]) return;
    this.pushPen[k] = pen;
    const o = k * 6, d = r - pen;
    this.pushNP[o] = n[0]; this.pushNP[o + 1] = n[1]; this.pushNP[o + 2] = n[2];
    this.pushNP[o + 3] = x - n[0] * d; this.pushNP[o + 4] = y - n[1] * d; this.pushNP[o + 5] = z - n[2] * d;
  }

  /* Each segment's touch: whatever its sucker side lies against within touchGap (the furniture, a loose thing, her
     skin, or another arm) and that thing's taste. */
  _touches() {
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
  _taste(dt) {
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
  _suckers(dt) {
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
  _sliding(arm, j, g, toy, dt) {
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

  _ignored(a, toy) {
    const m = this.ignore[a], u = m.get(toy);
    if (u === undefined) return false;
    if (u > this.time) return true;
    m.delete(toy);
    return false;
  }

  _maybeStart(a) {
    const S = this.S, sk = this.suckerKnobs, goal = this.arms[a].goal;
    for (let j = 0; j < S; j++) {
      const g = a * S + j;
      if (this.touchKind[g] !== 2 || this.refr[g] > this.time) continue;
      const toy = this.touchEntry[g];
      if (!toy || this._ignored(a, toy)) continue;
      const taste = toy.taste ?? toy.tag;
      // Never an episode on a noxious thing: even gripless, its end would moveOn the reach the reflex means to resume.
      if (tasteRecoils(taste)) continue;
      if (isDiscovery(goal?.kind, this.track[a] === toy || (goal?.kind === 'plant' && goal.entry === toy), taste, sk)) continue;
      return this._start(a, toy);
    }
    return null;
  }

  _start(a, toy) {
    const taste = toy.taste ?? toy.tag, rule = tasteRule(taste, this.suckerKnobs, this);
    const ep = {
      toy, taste, rule, t0: this.time, hold: sampleHold(rule.holdMean, rule.holdSd, this.epRng[a]), hard: rule.hard, commanded: false, meant: this.track[a] === toy,
      h: null, arc: 0, seg: -1, off: [0, 0, 0], load: [0, 0, 0], vel: null, gripT: 0, ticks: 0, fEma: 0, cap: 0, capEma: 0, seen: this.time, weak: 0, fetched: false,
    };
    // Under keepTask, the reached-for thing holds her interest at least until the reach's own hold is over, and a tenth of a second past it.
    const g = this.arms[a].goal;
    if (this.suckerKnobs.keepTask && this.track[a] === toy && (g?.kind === 'reach' || g?.kind === 'hold')) {
      ep.hold = Math.max(ep.hold, (g.kind === 'reach' ? g.duration - g.t + g.hold : g.hold - g.ht) + 0.1);
    }
    this.episodes[a] = ep;
    return ep;
  }

  /* A taste can change under a grip (a debug retag today, rot later): spoiled cancels a fetch, food starts one. */
  _retaste(a, ep) {
    const taste = ep.toy.taste ?? ep.toy.tag;
    if (taste === ep.taste) return;
    const was = ep.rule;
    ep.taste = taste;
    ep.rule = tasteRule(taste, this.suckerKnobs, this);
    ep.hard = ep.rule.hard || ep.commanded;
    if (ep.rule.fetch && !was.fetch) { ep.hold = sampleHold(ep.rule.holdMean, ep.rule.holdSd, this.epRng[a]); ep.t0 = this.time; ep.fetched = false; }
    if (!ep.rule.fetch && ep.fetched) { ep.fetched = false; this.fetchStand[a] = 0; if (this.arms[a].goal?.kind === 'fetch') this.arms[a].moveOn(); }
  }

  _episode(a, ep, dt) {
    const S = this.S, bank = this.banks[a], arm = this.arms[a], t = this.time, k = this.knobs;
    let cap = 0, touching = false, bestJ = -1, bestF = 0;
    for (let j = 0; j < S; j++) {
      const g = a * S + j;
      if (this.touchKind[g] !== 2 || this.touchEntry[g] !== ep.toy) continue;
      touching = true;
      cap += bank.segCeil[j];
      if (bank.segCeil[j] > bestF) { bestF = bank.segCeil[j]; bestJ = j; }
    }
    ep.cap = cap;
    ep.capEma += (cap - ep.capEma) * (1 - Math.exp(-dt / Math.max(1e-3, k.capTau)));
    if (touching) ep.seen = t;
    if (!ep.h) {
      if (t - ep.seen > k.lostGrace) return this._end(a, false, 'lapse');
      // A gesture with its suckers quiet tastes what it brushes but takes no grip.
      const hushed = arm.goal?.kind === 'gesture' && this.assigned?.[a]?.intent === 0;
      if (cap > k.minGrip && ep.rule.grip > 0 && bestJ >= 0 && this._heldBy(ep.toy) < 0 && !hushed) this._grip(a, ep, bestJ);
    } else {
      ep.weak = cap > k.minGrip ? 0 : ep.weak + dt;
      if (ep.weak > k.lostGrace) return this._end(a, true, 'release');
    }
    if (ep.h && ep.rule.reject) {
      ep.arc += this.suckerKnobs.rejectSpeed * dt;
      if (ep.arc >= arm.arc0[S] - arm.len0[S - 1] / 2) return this._reject(a, ep);
    } else if (ep.h && ep.rule.fetch && !ep.fetched && t - ep.gripT > k.fetchBeat) {
      if (this._fetch(a, { grasp: ep.arc / arm.length, hold: ep.hold })) {
        const sz = ep.toy.size;
        this.fetchStand[a] = k.fetchClear * (ep.toy.kind === 'box' ? Math.max(sz[0], sz[1], sz[2]) : ep.toy.kind === 'sphere' ? sz[0] : sz[0] + sz[1]);
        ep.fetched = true;
        this.counts.fetches++;
      }
    }
    // A rejection runs its course to the tip; anything else not held by command lasts its taste's hold. Under keepTask,
    // one outliving it into a task the arm took since waits out a longer reach for it, or yields without moving it on.
    if (!ep.commanded && !(ep.h && ep.rule.reject) && t - ep.t0 > ep.hold) {
      const g = arm.goal, task = this.suckerKnobs.keepTask && TASK_GOALS.has(g?.kind) && !(ep.fetched && g.kind === 'fetch');
      if (task && this.track[a] === ep.toy && (g.kind === 'reach' || g.kind === 'hold')) ep.hold = t - ep.t0 + (g.kind === 'reach' ? g.duration - g.t + g.hold : g.hold - g.ht) + 0.1;
      else this._end(a, true, task ? 'task' : 'moveOn');
    }
  }

  /* A grip: the toy pinned at the touched point to this arm's proxy, which follows that spot on the arm from now on. */
  _grip(a, ep, j) {
    const arm = this.bodies[a], g = a * this.S + j, P = this.touchP, F = segFrame(arm, j, 0.5, this._fr);
    const cx = P[g * 3], cy = P[g * 3 + 1], cz = P[g * 3 + 2];
    if (!F || !Number.isFinite(cx + cy + cz)) return;
    const vx = cx - F.m[0], vy = cy - F.m[1], vz = cz - F.m[2];
    ep.off[0] = vx * F.e1[0] + vy * F.e1[1] + vz * F.e1[2];
    ep.off[1] = vx * F.e2[0] + vy * F.e2[1] + vz * F.e2[2];
    ep.off[2] = vx * F.e3[0] + vy * F.e3[1] + vz * F.e3[2];
    ep.seg = j; ep.arc = arm.arc0[j] + arm.len0[j] / 2;
    const proxy = this.proxies[a];
    this.phys.teleport(proxy, cx, cy, cz, 0, 0, 0, 1);
    this.gripPos[a * 3] = cx; this.gripPos[a * 3 + 1] = cy; this.gripPos[a * 3 + 2] = cz;
    ep.h = this.phys.addPointConstraint(proxy, ep.toy, [cx, cy, cz]);
    this.phys.wake(ep.toy);
    ep.gripT = this.time; ep.ticks = 0; ep.fEma = 0; ep.weak = 0; ep.capEma = Math.max(ep.capEma, ep.cap);
    ep.load.fill(0); ep.vel = null;
    this.owner[a] = 'held';
    this.counts.grips++;
    this.records.note(a, 'grip', ep.toy);
  }

  /* The arm already gripping this toy, or -1. One grip per toy: two rigid proxies on one body fight without limit, so a
     second arm only tastes it (arms after the same thing jostle and one yields). */
  _heldBy(toy) {
    for (let b = 0; b < this.arms.length; b++) if (this.episodes[b]?.h && this.episodes[b].toy === toy) return b;
    return -1;
  }

  _segAt(arm, arc) {
    let j = 0;
    while (j < arm.n - 2 && arc >= arm.arc0[j + 1]) j++;
    return j;
  }

  /* Where arm a's grip sits now: its stored offset, in the arm's frame at the grip's rest arc. */
  _gripPoint(a, ep, out) {
    const arm = this.bodies[a], j = this._segAt(arm, ep.arc);
    const F = segFrame(arm, j, Math.max(0, Math.min(1, (ep.arc - arm.arc0[j]) / arm.len0[j])), this._fr);
    if (!F) return null;
    for (let i = 0; i < 3; i++) out[i] = F.m[i] + ep.off[0] * F.e1[i] + ep.off[1] * F.e2[i] + ep.off[2] * F.e3[i];
    return Number.isFinite(out[0] + out[1] + out[2]) ? out : null;
  }

  /* The force each grip held with through the last step; past what its seals bear, it tears. */
  _readGrips() {
    const k = this.knobs, f = this._p3, R = this.reaction;
    R.fill(0);
    for (let a = 0; a < this.arms.length; a++) {
      const ep = this.episodes[a];
      // A frozen grip's constraint is off; whatever lambda Jolt still reports is not a pull.
      if (!ep?.h || ep.frozen) continue;
      const F = this.phys.constraintForce(ep.h, f);
      ep.fEma += ((Number.isFinite(F) ? F : 0) - ep.fEma) * k.breakSmooth;
      // Jolt's lambda is the impulse on the toy, so her arm feels the opposite.
      R[a * 3] = -f[0]; R[a * 3 + 1] = -f[1]; R[a * 3 + 2] = -f[2];
      // The first ticks carry the toy taking up the arm's speed, not a pull.
      if (++ep.ticks > k.breakGrace && ep.fEma > Math.max(k.minGrip, ep.capEma * k.breakMargin)) {
        // A weakened grip tearing on its way out along the arm is the rejection finishing early.
        if (ep.rule.reject) this._reject(a, ep);
        else { this.counts.breaks++; this._end(a, true, 'break'); }
      }
    }
  }

  _moveProxies(dt) {
    const p = this._p3, G = this.gripPos, f = 1 - Math.exp(-dt / Math.max(1e-3, this.knobs.gripTau));
    for (let a = 0; a < this.arms.length; a++) {
      const ep = this.episodes[a];
      if (!ep?.h || ep.frozen || !this._gripPoint(a, ep, p)) continue;
      const q = this._q3 ??= [0, 0, 0];
      for (let i = 0; i < 3; i++) { q[i] = G[a * 3 + i]; G[a * 3 + i] += (p[i] - G[a * 3 + i]) * f; }
      this._keepOut(a, ep.toy, G, q);
      this.phys.moveKinematic(this.proxies[a], G[a * 3], G[a * 3 + 1], G[a * 3 + 2], 0, 0, 0, 1, dt);
      this.phys.wake(ep.toy);
    }
  }

  /* A rigid proxy would drive what it holds into the furniture, or across her own skin dragging every vertex it rides
     over: where the held toy, carried along with the proxy, would sink into either, the proxy's target backs out. */
  _keepOut(a, toy, G, q) {
    const pp = this.proxies[a].body.GetPosition(), px = pp.GetX(), py = pp.GetY(), pz = pp.GetZ();
    const tp = toy.body.GetPosition(), sz = toy.size, nrm = this._f3, k = this.knobs;
    const r = toy.kind === 'box' ? Math.min(sz[0], sz[1], sz[2]) : toy.kind === 'sphere' ? sz[0] : sz[1];
    const o = a * 3, dx = tp.GetX() - px, dy = tp.GetY() - py, dz = tp.GetZ() - pz;
    const skin = k.toyBodyClear >= 0 && this.body.active, g0 = G[o], g1 = G[o + 1], g2 = G[o + 2];
    const R = (toy.kind === 'box' ? Math.max(sz[0], sz[1], sz[2]) : toy.kind === 'capsule' ? sz[0] + sz[1] : Math.max(sz[0], sz[1] ?? 0)) + k.toyBodyClear;
    // Two rounds, so a toy the furniture pushes back into her skin goes out again wherever there is room between them.
    for (let round = 0; round < 2; round++) {
      if (skin) {
        const pen = this.body.collide(G[o] + dx, G[o + 1] + dy, G[o + 2] + dz, R, nrm);
        if (pen > 0 && Number.isFinite(pen)) { G[o] += nrm[0] * pen; G[o + 1] += nrm[1] * pen; G[o + 2] += nrm[2] * pen; }
      }
      this.sdf.unfocus();
      const pen = this.sdf.collide(G[o] + dx, G[o + 1] + dy, G[o + 2] + dz, r, nrm);
      if (pen > 0 && Number.isFinite(pen)) { G[o] += nrm[0] * pen; G[o + 1] += nrm[1] * pen; G[o + 2] += nrm[2] * pen; }
      if (!skin || !(pen > 0)) break;
    }
    // From where the proxy was (q), toward the cleared target no faster than the grip's own smoothing or keepOutStep: a capped
    // shove alone loses to a smoothing that pulls back into the rock every tick.
    if (k.smallFix && q) {
      const dx2 = G[o] - q[0], dy2 = G[o + 1] - q[1], dz2 = G[o + 2] - q[2], dl = Math.hypot(dx2, dy2, dz2);
      const lim = Math.max(k.keepOutStep, Math.hypot(g0 - q[0], g1 - q[1], g2 - q[2]));
      if (dl > lim) { const f = lim / dl; G[o] = q[0] + dx2 * f; G[o + 1] = q[1] + dy2 * f; G[o + 2] = q[2] + dz2 * f; }
    }
  }

  /* Out along the arm and off the tip, with a little shove. */
  _reject(a, ep) {
    const arm = this.bodies[a], X = arm.X, n = arm.n, toy = ep.toy;
    const dx = X[n * 3 - 3] - X[n * 3 - 6], dy = X[n * 3 - 2] - X[n * 3 - 5], dz = X[n * 3 - 1] - X[n * 3 - 4];
    const l = Math.hypot(dx, dy, dz), inv = this.phys.inverseMass(toy);
    this._end(a, true, 'reject');
    if (l > 1e-9 && inv > 0) {
      const J = this.knobs.rejectPush / inv / l, p = toy.body.GetPosition();
      this.phys.impulseAt(toy, dx * J, dy * J, dz * J, p.GetX(), p.GetY(), p.GetZ());
    }
  }

  /* Interest over: the grip goes, the patch on it stays unsealed for a beat, and the arm leaves it alone a while. */
  _end(a, ignore, why) {
    const ep = this.episodes[a];
    if (!ep) return;
    if (ep.h) { this.phys.removeConstraint(ep.h); ep.h = null; this.phys.stopKinematic(this.proxies[a]); }
    ep.frozen = false;
    this.episodes[a] = null;
    if (this.owner[a] === 'held') this.owner[a] = 'idle';
    const sk = this.suckerKnobs, S = this.S;
    if (ignore) this.ignore[a].set(ep.toy, this.time + sk.ignoreTime);
    for (let j = 0; j < S; j++) if (this.touchEntry[a * S + j] === ep.toy) this.refr[a * S + j] = this.time + sk.refractory;
    if (ep.fetched) this.fetchStand[a] = 0;
    this.fetchOut[a] = 0;
    if ((why === 'moveOn' || why === 'reject') && this.arms[a].goal?.kind !== 'lead') this.arms[a].moveOn();
    else if (ep.stowed && this.arms[a].goal?.kind === 'fetch') this.arms[a].idle();
    if (why in this.counts) this.counts[why]++;
    this.records.note(a, why, ep.toy);
  }

  _anchors(a) {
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

  /* Capped pushes on loose things: each arm (but a rod pushing by momentum) drives the touched point toward where it
     meant to be, never harder than pushN, so a light toy is nudged along and a heavy one stops the arm. */
  _pushToys(dt) {
    const nL = this.loose.length, P = this.pushPen, NP = this.pushNP, v = this._v3, cap = this.knobs.pushN * dt, c = this.counts, TI = this.toyImpulse;
    const byRod = this.rodKnobs.toyPush === 'rod' && !this.shadow;
    for (let a = 0; a < this.arms.length; a++) {
      if (byRod && this.rods[a]) continue;
      const ep = this.episodes[a];
      for (let t = 0; t < nL; t++) {
        const k = a * nL + t, pen = P[k];
        if (!(pen > 0)) continue;
        const toy = this.loose[t];
        // An arm doesn't shove what it reached for or holds; a toy it merely touched while exploring it can push, or the
        // toy stays wedged under it.
        if ((ep?.h && ep.toy === toy) || this.track[a] === toy) continue;
        const inv = this.phys.inverseMass(toy);
        if (!(inv > 0)) continue;
        const o = k * 6, nx = NP[o], ny = NP[o + 1], nz = NP[o + 2], px = NP[o + 3], py = NP[o + 4], pz = NP[o + 5];
        this.phys.pointVelocity(toy, px, py, pz, v);
        // The speed the arm wanted into the toy, less what the toy already has away from the arm.
        const want = pen / dt + (v[0] * nx + v[1] * ny + v[2] * nz);
        if (!(want > 0)) continue;
        const J = Math.min(want / inv, cap);
        this.phys.impulseAt(toy, -nx * J, -ny * J, -nz * J, px, py, pz);
        TI[k * 3] -= nx * J; TI[k * 3 + 1] -= ny * J; TI[k * 3 + 2] -= nz * J;
        c.pushes++;
        if (J / dt > c.pushMaxN) c.pushMaxN = J / dt;
      }
    }
  }

  /* A driving rod's grip load: what its toy pulled on the proxy last step, smoothed over gripLoadTau and clamped where
     the grip would tear anyway, onto the grip segment's two nodes. Arms owns rod.ext, so it starts from zero every tick. */
  _gripLoads(dt) {
    const k = this.knobs, rk = this.rodKnobs, R = this.reaction, f = dt > 0 ? 1 - Math.exp(-dt / Math.max(1e-3, rk.gripLoadTau)) : 0;
    for (let a = 0; a < this.arms.length; a++) {
      const body = this.rods[a];
      if (!body?.rod || this.shadow) continue;
      body.rod.ext.fill(0); body.rod.clearMass();
      const ep = this.episodes[a];
      if (!rk.gripLoad || !ep?.h || ep.frozen) continue;
      const L = ep.load, inv = rk.gripMass ? this.phys.inverseMass(ep.toy) : 0, kg = inv > 0 ? 1 / inv : 0, t = this._v3;
      t[0] = R[a * 3]; t[1] = R[a * 3 + 1]; t[2] = R[a * 3 + 2];
      // With the toy's mass on the grip nodes the rod carries its inertia itself, so the pull it feels is the readback
      // less m·a: the toy's weight, buoyancy, drag, and whatever else holds it (the floor), never its inertia twice.
      if (kg > 0 && dt > 0) {
        const v = ep.toy.body.GetLinearVelocity(), vx = v.GetX(), vy = v.GetY(), vz = v.GetZ(), V = ep.vel ??= [vx, vy, vz];
        t[0] += kg * (vx - V[0]) / dt; t[1] += kg * (vy - V[1]) / dt; t[2] += kg * (vz - V[2]) / dt;
        V[0] = vx; V[1] = vy; V[2] = vz;
      }
      for (let c = 0; c < 3; c++) L[c] += (t[c] - L[c]) * f;
      const m = Math.hypot(L[0], L[1], L[2]), cap = Math.max(k.minGrip, ep.capEma * k.breakMargin), s = m > cap ? cap / m : 1;
      if (!Number.isFinite(m)) { L.fill(0); continue; }
      const j = this._segAt(body, ep.arc), v = this._p3, fr = Math.max(0, Math.min(1, (ep.arc - body.arc0[j]) / body.len0[j]));
      v[0] = L[0] * s; v[1] = L[1] * s; v[2] = L[2] * s;
      spreadLoad(body.rod.ext, j, fr, v);
      if (kg > 0) { body.rod.addMass(j, (1 - fr) * kg); body.rod.addMass(j + 1, fr * kg); }
    }
    this._loadLive = rk.gripLoad;
  }

  /* A driving rod's contact on loose things, before settle keeps it as velocity: each tagged node's push-out along its
     toy's normal is split by the node's and the toy's inverse masses (splitPush), the toy taking −j·n where it touched. */
  _rodPush(a, dt) {
    const body = this.rods[a], rod = body.rod, X = body.X, x = rod.x, n = body.n, T = this.rodToy[a], TN = this.rodToyN[a], M = rod.Mp;
    const nL = this.loose.length, ep = this.episodes[a], TI = this.toyImpulse, O = this.rodOther, c = this.counts, s = this._v3;
    const on = this.rodKnobs.toyPush === 'rod', placed = body._placed;
    const cnt = this._toyCnt ??= new Uint16Array(nL);
    cnt.fill(0);
    if (on && !placed) for (let i = 1; i < n; i++) if (T[i]) cnt[T[i] - 1]++;
    for (let i = 1; i < n; i++) {
      const o = 3 * i, t = T[i] - 1;
      let ox = X[o] - x[o], oy = X[o + 1] - x[o + 1], oz = X[o + 2] - x[o + 2];
      if (placed) continue;
      if (on && t >= 0 && !(ep?.h && ep.toy === this.loose[t])) {
        const toy = this.loose[t], inv = this.phys.inverseMass(toy), nx = TN[o], ny = TN[o + 1], nz = TN[o + 2], d = ox * nx + oy * ny + oz * nz;
        const r = body.rad[i], cx = X[o] - nx * r, cy = X[o + 1] - ny * r, cz = X[o + 2] - nz * r, v = this.phys.pointVelocity(toy, cx, cy, cz, this._p3);
        // What the toy's own speed away will clear in the coming step is not pushed again; a thing touched by several
        // nodes at once shares its mass among them, or each would push it as if alone.
        const close = d + Math.min(0, v[0] * nx + v[1] * ny + v[2] * nz) * dt;
        const j = inv > 0 && d > 0 ? splitPush(rod.Wp, i, nx, ny, nz, close, dt, inv * cnt[t], s) : 0;
        if (d > 0 && inv > 0) { X[o] -= d * nx; X[o + 1] -= d * ny; X[o + 2] -= d * nz; ox -= d * nx; oy -= d * ny; oz -= d * nz; }
        if (j > 0) {
          this.phys.impulseAt(toy, -nx * j, -ny * j, -nz * j, cx, cy, cz);
          const q = (a * nL + t) * 3;
          TI[q] -= nx * j; TI[q + 1] -= ny * j; TI[q + 2] -= nz * j;
          // Joined, the node takes its share as speed here: settle's coupled push-out only stops closing speed, which gives a
          // still node nothing and a fast one too much. x moving with X leaves settle nothing of this push to stop again.
          if (body._joined) for (let u = 0; u < 3; u++) { x[o + u] += s[u]; rod.v[o + u] += s[u] / dt; }
          X[o] += s[0]; X[o + 1] += s[1]; X[o + 2] += s[2];
          c.pushes++;
          if (j / dt > c.pushMaxN) c.pushMaxN = j / dt;
        }
      }
      const w = 9 * i;
      O[a * 3] += (M[w] * ox + M[w + 1] * oy + M[w + 2] * oz) / dt;
      O[a * 3 + 1] += (M[w + 3] * ox + M[w + 4] * oy + M[w + 5] * oz) / dt;
      O[a * 3 + 2] += (M[w + 6] * ox + M[w + 7] * oy + M[w + 8] * oz) / dt;
    }
  }

  /* A driving rod's root wrench into her body, taken by her next tick, less a planted end's hold while her patch spring
     pulls her to it: the spring on now, or a plant letting go this tick, whose seal still held through this step. */
  _rootWrench(a) {
    const body = this.rods[a], m = this.mantle, L = this.rootLoad, F = this._wF ??= [0, 0, 0], T = this._wT ??= [0, 0, 0];
    if (body._placed || body.intent.valid === false || typeof m.addWrench !== 'function') return false;
    const hold = m.armMode?.[a] === 1 || this.seals[a]?.plantSeg >= 0;
    if (!rootWrench(body.rod, hold, F, T) || !m.addWrench(a, F, T, this.rodKnobs.wrenchSpread === 'body')) return false;
    for (let c = 0; c < 3; c++) { L[a * 6 + c] = F[c]; L[a * 6 + 3 + c] = T[c]; }
    return true;
  }

  /* Slot a's share of its rod's root push this tick, ramped toward 1 two-way and 0 one-way: a rod riding her holds a load
     her spring bore, and handed over in one tick it all lands on her at once. F: its root force last tick (N), M: hers (kg). */
  _hand(a, one, dt, F, M, ramp) {
    const k = this.rodKnobs, w = this.handW[a], T = k.handRamp;
    // A rod the brace held passes its share to the spring taking its patch over handRamp, owing nothing back; any other one-way rod lets go at once.
    if (one) return (this.handW[a] = k.leaveRamp && ramp && T > 0 && w > 0 ? Math.max(0, w - dt / T) : 0);
    // Only a load big enough to jolt her ramps; the rest goes over at once.
    const light = w === 0 && Math.hypot(F[0], F[1], F[2]) * dt < k.handOver * M;
    return (this.handW[a] = T > 0 && w < 1 && !light ? Math.min(1, w + dt / T) : 1);
  }

  /* Banks what each ramping rod held back this tick, in her momentum's units (sm, ss: the solve's ratios), and pays it
     out over handRamp into _rel (impulse, then turn about her center c): her momentum over a ramp is the whole rod's. False when none is owed. */
  _bank(list, dt, sm, ss, c) {
    const B = this.handBank, T = this.rodKnobs.handRamp, f = T > 0 ? Math.min(1, dt / T) : 1, rel = this._rel ??= [0, 0, 0, 0, 0, 0];
    for (const e of list) {
      if (!(e.w > 0 && e.w < 1) || e.oneWay || e.leave || !e.hP) continue;
      const o = 6 * this._joinEntry.indexOf(e);
      if (o < 0) continue;
      if (e.rod.failed) { this._handClear(o / 6); continue; }
      const P = e.hP, L = e.hL, px = P[0] * sm, py = P[1] * sm, pz = P[2] * sm;
      // The turn is kept about the world origin: a push paid out after she moved acts about where she is then.
      B[o] += px; B[o + 1] += py; B[o + 2] += pz;
      B[o + 3] += L[0] * ss + c[1] * pz - c[2] * py; B[o + 4] += L[1] * ss + c[2] * px - c[0] * pz; B[o + 5] += L[2] * ss + c[0] * py - c[1] * px;
    }
    let any = false;
    rel.fill(0);
    for (let o = 0; o < B.length; o += 6) {
      if (!(B[o] || B[o + 1] || B[o + 2] || B[o + 3] || B[o + 4] || B[o + 5])) continue;
      any = true;
      for (let i = 0; i < 6; i++) { const x = B[o + i] * f; rel[i] += x; B[o + i] = Math.abs(B[o + i] - x) < 1e-12 ? 0 : B[o + i] - x; }
    }
    rel[3] -= c[1] * rel[2] - c[2] * rel[1]; rel[4] -= c[2] * rel[0] - c[0] * rel[2]; rel[5] -= c[0] * rel[1] - c[1] * rel[0];
    return any;
  }

  _handClear(a) {
    this.handW[a] = 1;
    this.handBank.fill(0, 6 * a, 6 * a + 6);
  }

  /* The brace's held shape lives in a chain-driven rest, and it bears her only through the shared solve. */
  braceable(a) { return !!this.rods[a] && this.coupling && this.rodKnobs.rest === 'chain'; }

  /* Drops every ramp and what it owed her, as an explicit move of her body (Tip her) does to her owed momentum. */
  handReset() {
    for (let a = 0; a < this.handW.length; a++) this.handW[a] = this.rodKnobs.leaveRamp && this._joinEntry[a].leave ? 0 : 1;
    this.handBank.fill(0);
  }

  /* Whether slot a's grip weighs on her through its rod's root, so a carry mustn't pull her patch with it too:
     a rod in the shared solve whose patch hangs free, or the explicit wrench, which runs only while the solve is on. */
  gripAtRoot(a) {
    if (!this.rods[a] || this.shadow || !this.rodKnobs.gripLoad) return false;
    if (this.joined[a]) return !(this.mantle.drive === 'force' && this.mantle.armMode[a] !== 0);
    return !!this.rodKnobs.wrench && !!this.coupling;
  }

  /* keepPlant leaves the released plant on record, so the same plant can't seal its foot again until the goal changes. */
  _dropSeals(a, keepPlant = false) {
    const st = this.seals[a];
    if (!st) return;
    st.kind.fill(0); st.toy.fill(null); st.plantSeg = -1; st.int?.fill(0); st.riseT?.fill(-1);
    if (!keepPlant) st.plant = null;
    if (this.rods[a].rod?.nSeals) this.rods[a].rod.unsealAll();
    if (this.peelLive?.[a] || this.relaxing?.[a]) this._peelOff(a);
  }

  /* A driving rod's seals follow its suckers: a sealed segment (furniture, or a toy behind toySeals) holds its far node until
     its suckers are off for sealGrace, its touch changes, the draw passes sealLift, or it tears; a plant's foot holds at the
     plant's point. Grabby holds an exploring seal a beat and pops every seal past popStretch, judged in the arm's root frame
     so her walking off stretches it; grace limits each seal on its own surface, sharing one budget sized to _intent. */
  _seals(a, dt) {
    const st = this.seals[a];
    if (!st) return;
    const body = this.rods[a], rod = body.rod, rk = this.rodKnobs, k = this.knobs, sk = this.suckerKnobs, S = this.S, t = this.time, bank = this.banks[a];
    const A = st.A, X = body.X, I = body.intent.X, f3 = this._f3, q = this._q, c = this._c, grab = !!rk.grabby, Fr = body.intent.frame, G = body.intent.G;
    if (st.rod !== rod) { st.rod = rod; st.kind.fill(0); st.toy.fill(null); st.plant = null; st.plantSeg = -1; }
    st.live = rk.seals;
    if (this.shadow || !rk.seals || body._placed || body.intent.valid === false) { this._dropSeals(a); rod.sealBroke.fill(0); return; }
    // A toy seal let go of here already acted on the rod through this step, so the toy still takes its reaction.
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
      // A torn foot stays torn until the plant ends: st.plant is kept so the same plant cannot seal it again.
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
    // Under grace, a seal that let go on its own mechanics: the patch rests sealRest and its suckers let go with it.
    const rest = (j) => { this.refr[a * S + j] = t + rk.sealRest; bank.releaseSeg(j); };
    // Asked to let go after the toy hold already ran this tick, a toy seal still takes the step's reaction and follows its toy.
    const ask = (j, why, wait) => { this._ask(a, j, why, wait); if (st.kind[j] === 2) this._toyHold(a, j, dt); };
    // What the rod let go of on its own: a seal past its ceiling with sealBreak on, or every seal when the rod reset.
    for (let j = 0; j < S; j++) {
      if (!rod.sealBroke[j + 1]) continue;
      rod.sealBroke[j + 1] = 0;
      if (st.kind[j]) { rod.sealForce(j + 1, f3); tear(j, Math.hypot(f3[0], f3[1], f3[2]), Math.max(k.minGrip, st.cap[j]), 'rod'); }
    }
    const grace = !!rk.grace && !!this.sealIntent, intent = grace ? this._intent(a) : INTENT.touch, peel = grace && !!rk.peel;
    // Without grace, a gesture whose suckers are quiet, or an idle arm assigned release, seals nothing and lets go of what it held, as its intent does under grace.
    const asg = this.assigned?.[a], gk = body.intent.goal?.kind, hushed = !grace && asg?.intent === 0 && (gk === 'gesture' || (!gk && !!asg.release));
    this._peelN = 0;
    // Drag relax can run with no seal peeling, so either one left on is cleared.
    if (!peel && (this.peelLive?.[a] || this.relaxing?.[a])) this._peelOff(a);
    if (peel) this._letGo(a, dt, intent);
    else if (grace) {
      // What the step just taken did to each seal: a finished peel (the rod already let go), a pull off past adhesion, a
      // slide past its limit, an anchor its own surface no longer carries, or an arm that now means less. Each ends now.
      let applied = 0;
      for (let j = 0; j < S; j++) {
        const i = j + 1;
        // A foot let go of this way stays off for the rest of its plant, as a torn one does; the patch rests, its suckers
        // off too, or the bank would seal it again this tick and advertise it to locomotion as an anchor.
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
        // A foot ends with its plant, below.
        else if (st.int[j] > intent && st.kind[j] !== 4) drop(j, 'intent');
      }
      this.sealApplied[a] = applied;
    }
    // Stuck and drawn out past popStretch of its own length (her body walking off, a toy dragging it), every seal pops.
    if (grab && rod.nSeals && !peel) {
      // With sealBirth it pops on strain since each seal's birth, or on one seal past both its intent span and its anatomical length.
      const W = rk.sealBirth ? worstStretches(X, I, body.intent.len0, st.kind, S, this._ws ??= [1, 1, -1], st.s0) : null;
      const worst = W ? Math.max(W[0], worstBoth(X, I, body.intent.len0, st.kind, S)) : worstStretch(X, I, st.kind, S), ss = this.sealStats;
      if (worst > ss.stretch) ss.stretch = worst;
      if (worst > ss.stretchMax) ss.stretchMax = worst;
      if (worst >= rk.popStretch) {
        for (let j = 0; j < S; j++) {
          if (!st.kind[j]) continue;
          // A popped foot stays off for the rest of its plant, as a torn one does.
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
    // Under peel the anatomical span bars a seal; without peel the intent span does, and with sealBirth only once the anatomical span is past too.
    const long = (i) => (peel ? An[i] : spanStretch(X, I, i)) >= rk.popStretch && !(!peel && An && An[i] < rk.popStretch);
    // A plant skips the refractory but not the stretch: a foot sealed on a span already past popStretch only pops.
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
      // A haul's plant rides its toy (the carry moves its point each tick), so its foot's anchor follows; a still one stays.
      const P = pg.point, W = st.plantAt, j = st.plantSeg;
      if ((P[0] !== W[0] || P[1] !== W[1] || P[2] !== W[2]) && Number.isFinite(P[0] + P[1] + P[2])) {
        for (let i = 0; i < 3; i++) { A[j * 3 + i] = P[i] + pg.normal[i] * body.rad[j + 1]; W[i] = P[i]; }
        // Moved by its carry, the foot's surface is the toy's, not where it formed.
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
          // Grabby, a seal outlasts its suckers' flicker until its beat is up.
          const why = hushed ? 'intent' : (kind && kind !== st.kind[j]) || (kind === 2 && entry !== st.toy[j]) ? 'touch' : this.refr[g] > t ? 'rest'
            : !want && t - st.at[j] > rk.sealGrace && !(grab && t - st.t0[j] < st.beat[j]) ? 'grace' : null;
          if (why && peel) { ask(j, why, 0); continue; }
          if (why) drop(j, why);
          else if (want) st.at[j] = t;
        }
        // Grabby, a patch drawn out past popStretch already can't take hold: it would only pop on the spot. Under grace an arm
        // recoiling seals nothing, and a seal forms only on a surface it can name.
        if (!st.kind[j] && want && !(grab && long(i)) && (!grace || (intent > INTENT.none && this._sealBirth(a, j, st, body, kind, entry)))) {
          st.kind[j] = kind; st.toy[j] = kind === 2 ? entry : null; st.at[j] = st.t0[j] = t; st.grip[j] = this._scale[j] || 1; st.cap[j] = grab ? bank.segHard[j] * st.grip[j] : bank.segCeil[j];
          if (!grace && kind === 2) {
            // Kept in the toy's frame, so the anchor rides the toy.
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
        // The pose this anchor goes out at, which next tick's read-back and reprojection must use.
        if (grace) { const P = st.pose, w = j * 7; P[w] = c[0]; P[w + 1] = c[1]; P[w + 2] = c[2]; P[w + 3] = q[0]; P[w + 4] = q[1]; P[w + 5] = q[2]; P[w + 6] = q[3]; }
      }
      // The program drawing that point away is the arm letting go there, as an octopus releases a sucker to move on.
      if (grab) {
        // Judged on the program's own pose in the arm's frame, so her body moving or contact bending the arm never reads as
        // moving on; inside its beat a seal holds against beatLift times the draw, dragging a little before it lets go.
        // Drag relax lengthening the arm carries a firm hold's point along it on purpose, no program moving on until it changes.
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
        // The toy bears the opposite of what its seal put on the rod.
        if (st.kind[j] === 2) this.phys.impulseAt(st.toy[j], -f3[0] * dt, -f3[1] * dt, -f3[2] * dt, ax, ay, az);
      }
      if (grace) {
        // Issued once every seal on the arm is known, since they share one budget.
        const P6 = this._pendA, w = np * 6, N = st.N, l = j * 3;
        P6[w] = ax; P6[w + 1] = ay; P6[w + 2] = az;
        if (st.kind[j] === 2) rotate(q[0], q[1], q[2], q[3], N[l], N[l + 1], N[l + 2], P6, w + 3);
        else { P6[w + 3] = N[l]; P6[w + 4] = N[l + 1]; P6[w + 5] = N[l + 2]; }
        this._pend[np++] = j;
        continue;
      }
      if (!rod.sealed[i]) st.s0[j] = spanStretch(X, I, i);
      // A seal limited while grace was on lets its limits go when grace is switched off, or the sliding anchor yo-yos.
      if (rod.sLim?.[i]) rod.seal(i, ax, ay, az, { compliance: rk.sealCompliance, maxForce: ceil, shear: Infinity, adhesion: Infinity });
      else rod.seal(i, ax, ay, az, { compliance: rk.sealCompliance, maxForce: ceil });
      this.sealStats.live++;
    }
    if (!grace) return;
    if (peel) this._ripple(a);
    // One budget per arm: touchArmN while it feels, firmMul times its task's force while it works, shared over its seals
    // by contact quality (sealed suckers times how squarely the patch faces its surface), never past a patch's hard ceiling.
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
      // A seal already holding when its arm takes up a job firms up over firmTau; one formed for the job starts firm.
      if (!fresh && st.int[j] < intent) st.riseT[j] = t;
      st.int[j] = intent;
      if (st.riseT[j] >= 0) {
        const u = rk.firmTau > 0 ? (t - st.riseT[j]) / rk.firmTau : 1, from = Math.min(part * Bt, hard);
        if (u >= 1) st.riseT[j] = -1; else cap = from + (cap - from) * u;
      }
      const cc = firm ? rk.firmCompliance : rk.touchCompliance, sh = Math.max(1e-6, (1 - share) * cap), ad = Math.max(1e-6, share * cap);
      nrm[0] = P6[w + 3]; nrm[1] = P6[w + 4]; nrm[2] = P6[w + 5];
      // A new seal whose node sits farther off its surface than its adhesion could draw in would only let go at once.
      const off = (X[o] - P6[w]) * nrm[0] + (X[o + 1] - P6[w + 1]) * nrm[1] + (X[o + 2] - P6[w + 2]) * nrm[2];
      const ok = !(fresh && off > ad * cc) && rod.seal(i, P6[w], P6[w + 1], P6[w + 2], { compliance: cc, maxForce: Math.max(k.minGrip, st.cap[j]), shear: sh, adhesion: ad, normal: nrm });
      if (ok) { if (fresh) st.s0[j] = spanStretch(X, I, i); st.shear[j] = sh; st.adh[j] = ad; this.sealStats.live++; continue; }
      if (!fresh) { if (st.kind[j] === 4) st.plantSeg = -1; drop(j, 'lost'); rest(j); continue; }
      st.kind[j] = 0; st.toy[j] = null; this.counts.seals--;
      if (st.plantSeg === j) { st.plant = null; st.plantSeg = -1; }
    }
  }

  /* Under peel, after the step: what the arm means to let go of joins a tip-first ripple, a pull past adhesion peels alone,
     a stretch, skid, or recoil lets all go fast, popHard ends the rest at once, and past popStretch (anatomical) all pop. */
  _letGo(a, dt, intent) {
    const st = this.seals[a], body = this.rods[a], rod = body.rod, arm = body.intent, rk = this.rodKnobs, S = this.S, t = this.time;
    const f3 = this._f3, g = arm.goal, flinch = g?.kind === 'recoil', F2 = INTENT.firm, N = st.N, floor = LOCO_KNOBS.floorCos;
    // Drag relax may lengthen an arm whose job doesn't need it short: not a grip, a fetch, a wrap, a hold on what it reached
    // for, a station's foot (firm), which is her pivot through a turn, or a resting anchor (an assignment marked hold).
    const relax = !!rk.dragRelax && !this.episodes[a]?.h && g?.kind !== 'fetch' && !(g?.kind === 'wrap' && !rk.relaxWraps) && !(g?.kind === 'hold' && this.track[a]) && !(g?.kind === 'plant' && g.firm) && !this.assigned?.[a]?.hold;
    let applied = 0, skid = false, jd = -1;
    for (let j = 0; j < S; j++) {
      const i = j + 1;
      if (rod.sealPeeled[i]) { rod.sealPeeled[i] = 0; this._peelEnd(a, j, dt); continue; }
      if (!st.kind[j] || !rod.sealed[i]) continue;
      rod.sealForce(i, f3);
      const F = Math.hypot(f3[0], f3[1], f3[2]);
      applied += F;
      // A ramp the rod still runs that this arm lost track of (peel switched off and on mid-peel) is adopted, never re-issued.
      if (!st.pKind[j] && rod.sealPeeling(i)) {
        st.pKind[j] = PEEL.let; st.pWhy[j] = 'peel'; st.pRest[j] = rk.sealRest; st.pF0[j] = st.pLast[j] = F; st.pStep[j] = 0; st.pT0[j] = t;
        st.pDur[j] = rod.sPeelK[i] / rod.sPeelRate[i]; st.pAt[j] = NaN; st.req[j] = 0; this.peelLive[a] = 1;
      }
      if (st.pKind[j]) {
        const d = Math.abs(F - st.pLast[j]);
        if (d > st.pStep[j]) st.pStep[j] = d;
        st.pLast[j] = F;
        this._readBack(st, body, j);
        continue;
      }
      // The core flags a pull past adhesion on its predicted node, sticky; read once a tick, it peels that seal alone.
      const over = rod.sealOver[i];
      rod.sealOver[i] = 0;
      const why = over ? 'over' : this._sealHeld(a, j, st, body);
      if (why) {
        this._readBack(st, body, j);
        if (why === 'slip' && st.int[j] === F2) skid = true;
        else this._peelStart(a, j, rk.peelTime, over ? PEEL.adhesion : PEEL.let, why, rk.sealRest);
        continue;
      }
      if (st.pAt[j] === st.pAt[j] || st.req[j]) continue;
      if (st.int[j] > intent && st.kind[j] !== 4) { if (!flinch) this._ask(a, j, 'intent', 0); continue; }
      // A firm hold on the floor being dragged off: sliding this tick, or bearing nearly all it can.
      const slid = rod.sealSlip(i) - st.slip0[j];
      st.slip0[j] = rod.sealSlip(i);
      if (relax && st.int[j] === F2 && (st.kind[j] === 1 || (st.kind[j] === 4 && st.prim[j] >= 0)) && N[j * 3 + 1] > floor
        && (slid > DRAG_SLIDE * dt || F >= DRAG_LOAD * Math.max(st.shear[j], st.adh[j]))) jd = j;
    }
    this.sealApplied[a] = applied;
    const W = worstStretches(body.X, arm.X, arm.len0, st.kind, S, this._ws ??= [1, 1, -1], rk.sealBirth ? st.s0 : null), ss = this.sealStats;
    const strain = rod.nSeals ? W[0] : 0, rate = strain > 0 && this.sealStrain[a] > 0 ? (strain - this.sealStrain[a]) / dt : 0;
    this.sealStrain[a] = strain; this.sealAnat[a] = rod.nSeals ? W[1] : 1;
    if (rod.nSeals) {
      if (strain > ss.stretch) ss.stretch = strain;
      if (strain > ss.stretchMax) ss.stretchMax = strain;
      if (W[1] > ss.anat) ss.anat = W[1];
    }
    if (rod.nSeals && strain >= rk.popHard) {
      // Overstretched past anything a peel could save: what is left ends now, counted on its own.
      for (let j = 0; j < S; j++) {
        if (!st.kind[j] || !rod.sealed[j + 1]) continue;
        if (st.kind[j] === 4) st.plantSeg = -1;
        this._drop(a, j, 'popHard', dt);
        this.refr[a * S + j] = t + rk.popRest;
        this.banks[a].releaseSeg(j);
      }
      ss.popHard++;
      ss.lastPop = { arm: a, t, stretch: strain, hard: true };
    } else if (rod.nSeals) {
      let time = skid || flinch ? Math.max(1, rk.peelFast) * dt : Infinity;
      if (strain >= rk.peelStretch) time = Math.min(time, emergencyTime(strain, rate, dt, rk));
      if (time < Infinity) {
        const why = skid ? 'slip' : flinch ? 'recoil' : 'stretch';
        for (let j = 0; j < S; j++) {
          const i = j + 1;
          if (!st.kind[j] || !rod.sealed[i]) continue;
          // A peel already under way is only ever hurried, never slowed or restarted.
          if (!st.pKind[j] || rod.sPeelK[i] / rod.sPeelRate[i] > time + 1e-9) this._peelStart(a, j, time, PEEL.emergency, why, rk.sealRest);
        }
      } else if (rk.grabby && W[1] >= rk.popStretch) {
        let any = false;
        for (let j = 0; j < S; j++) if (st.kind[j] && rod.sealed[j + 1] && this._ask(a, j, 'pop', rk.popRest)) any = true;
        if (any) { ss.pops++; ss.lastPop = { arm: a, t, stretch: W[1] }; }
      }
    }
    if (rk.dragRelax) {
      const rise = jd >= 0 && commandedStretch(arm.lam, arm.len0, jd + 1) < rk.dragMax;
      arm.relaxOn = relaxStep(arm.relaxGoal, arm.lamMax, jd, rise, dt, rk);
    } else if (arm.relaxOn) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
    // The program relax started under: only while it runs is a hold's point carried along the arm no program moving on.
    this._relaxGoal[a] = !arm.relaxOn ? null : this.relaxing[a] ? this._relaxGoal[a] : g;
    this.relaxing[a] = arm.relaxOn ? 1 : 0;
  }

  /* Seal j of arm a starts letting go over `time` s, both limits first brought down to what it bears now, so the ramp
     falls from its load rather than from a capacity it wasn't using. A peel under way is only hurried. */
  _peelStart(a, j, time, kind, why, rest) {
    const st = this.seals[a], rod = this.rods[a].rod, i = j + 1, t = this.time, f = this._f3p ??= [0, 0, 0], n = this._n3p ??= [0, 0, 0];
    if (!rod.sealed[i]) return false;
    if (!st.pKind[j]) {
      rod.sealForce(i, f); rod.sealNormal(i, n);
      const F = Math.hypot(f[0], f[1], f[2]), fn = f[0] * n[0] + f[1] * n[1] + f[2] * n[2];
      const ft = Math.hypot(f[0] - fn * n[0], f[1] - fn * n[1], f[2] - fn * n[2]), lo = 1e-4;
      const sh = Math.max(lo, Math.min(rod.sShear[i], ft)), ad = Math.max(lo, Math.min(rod.sAdh[i], -fn));
      rod.sealAnchor(i, f);
      rod.seal(i, f[0], f[1], f[2], { compliance: rod.sC[i], maxForce: rod.sMax[i], shear: sh, adhesion: ad });
      st.shear[j] = sh; st.adh[j] = ad;
      st.pF0[j] = st.pLast[j] = F; st.pStep[j] = 0; st.pT0[j] = t; st.pDur[j] = time;
    } else st.pDur[j] = Math.min(st.pDur[j], time);
    st.pKind[j] = kind; st.pWhy[j] = why; st.pRest[j] = rest;
    st.pAt[j] = NaN; st.req[j] = 0;
    rod.peel(i, time);
    rod.sealOver[i] = 0;
    // A foot let go of stays off as a plant, as a torn one does. Its suckers let go first, so nothing counts it as an anchor
    // while the rod's spring fades; its rest runs from now, as from an instant end, or a station would outlive anchorGrace.
    if (st.kind[j] === 4) st.plantSeg = -1;
    this.refr[a * this.S + j] = Math.max(st.pT0[j] + rest, t + time);
    this.banks[a].releaseSeg(j);
    this.peelLive[a] = 1;
    return true;
  }

  /* Arm a's releases asked for intent and not yet begun are withdrawn; _letGo asks again for any its intent still owes. */
  unaskIntent(a) {
    const st = this.seals[a];
    if (!st?.pAt) return;
    for (let j = 0; j < this.S; j++) if (!st.pKind[j] && st.pAt[j] === st.pAt[j] && st.pWhy[j] === 'intent') st.pAt[j] = NaN;
  }

  /* Queues seal j of arm a to let go with this tick's ripple; false if it already is. */
  _ask(a, j, why, rest) {
    const st = this.seals[a];
    if (st.pKind[j] || st.req[j] || st.pAt[j] === st.pAt[j]) return false;
    st.req[j] = 1; st.pWhy[j] = why; st.pRest[j] = rest;
    this._peelQ[this._peelN++] = j;
    this.peelLive[a] = 1;
    return true;
  }

  /* This tick's queue goes out tip first, peelStagger apart: the first now, the rest at their turn. */
  _ripple(a) {
    const n = this._peelN;
    this._peelN = 0;
    if (!n) return;
    const st = this.seals[a], rk = this.rodKnobs, Q = this._peelQ, at = this._peelAt, t = this.time;
    rippleOrder(Q, n, t, rk.peelStagger, at);
    for (let r = 0; r < n; r++) {
      const j = Q[r];
      if (!st.req[j]) continue;
      st.req[j] = 0;
      if (!st.kind[j]) continue;
      if (at[r] <= t) this._peelStart(a, j, rk.peelTime, st.pWhy[j] === 'pop' ? PEEL.pop : PEEL.let, st.pWhy[j], st.pRest[j]);
      else st.pAt[j] = at[r];
    }
  }

  /* A peel the rod finished: logged with its reason, at the force of its last held step (what it bore as it let go). */
  _peelEnd(a, j, dt) {
    const st = this.seals[a], rod = this.rods[a].rod, t = this.time, kind = st.pKind[j];
    if (st.kind[j] === 4) st.plantSeg = -1;
    if (st.kind[j]) {
      this._react(a, j, dt);
      this.counts.sealDrops++;
      const F = kind ? st.pLast[j] : Math.hypot(...rod.sealForce(j + 1, this._f3));
      this._sealEnd(a, j, kind ? st.pWhy[j] : 'peel', F, kind ? { kind, time: st.pDur[j], F0: st.pF0[j], step: Math.max(st.pStep[j], st.pLast[j]), ticks: Math.round((t - st.pT0[j]) / dt) } : null);
      st.kind[j] = 0; st.toy[j] = null;
      // Never sealed again the tick it let go; otherwise its rest, counted from when it began to let go.
      this.refr[a * this.S + j] = kind ? Math.max(st.pT0[j] + st.pRest[j], t + 1e-6) : t + this.rodKnobs.sealRest;
      this.banks[a].releaseSeg(j);
    }
    this._peelClear(st, j);
  }

  _peelClear(st, j) { st.pAt[j] = NaN; st.req[j] = 0; st.pKind[j] = 0; st.pDur[j] = 0; }

  /* Peel switched off, or the arm's seals dropped wholesale: no queued start survives, and drag relax lets go (the arm's
     own recovery rate eases its length back). */
  _peelOff(a) {
    const st = this.seals[a], arm = this.rods[a]?.intent;
    if (st?.pAt) { st.pAt.fill(NaN); st.req.fill(0); st.pKind.fill(0); st.pDur.fill(0); }
    if (arm?.relaxOn) { arm.relaxGoal.fill(0); arm.relaxOn = false; }
    this.relaxing[a] = 0; this.peelLive[a] = 0; this._relaxGoal[a] = null;
  }

  /* Seal j's effective anchor and normal from the rod into st.A and st.N, in its toy's frame for a toy. */
  _readBack(st, body, j) {
    const rod = body.rod, i = j + 1, l = j * 3, s = this._sb ??= [0, 0, 0], m = this._sn ??= [0, 0, 0];
    rod.sealAnchor(i, s); rod.sealNormal(i, m);
    for (let c = 0; c < 3; c++) { st.A[l + c] = s[c]; st.N[l + c] = m[c]; }
    if (st.kind[j] === 2) this._toToy(st.pose, j * 7, st.A, null, st.N, l);
  }

  /* A toy seal ending here already acted on the rod through this step, so the toy still takes its reaction. */
  _react(a, j, dt) {
    const st = this.seals[a], rod = this.rods[a].rod, f3 = this._f3, q = this._q, c = this._c, A = st.A, toy = st.toy[j];
    if (st.kind[j] !== 2 || !toy) return;
    rod.sealForce(j + 1, f3);
    if (!(f3[0] || f3[1] || f3[2])) return;
    const w = this._f3b ??= [0, 0, 0], p = toy.body.GetPosition(), r = toy.body.GetRotation();
    c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
    rotate(q[0], q[1], q[2], q[3], A[j * 3], A[j * 3 + 1], A[j * 3 + 2], w, 0);
    this.phys.impulseAt(toy, -f3[0] * dt, -f3[1] * dt, -f3[2] * dt, w[0] + c[0], w[1] + c[1], w[2] + c[2]);
  }

  /* Ends seal j of arm a this tick, its force read before unseal zeroes it. */
  _drop(a, j, why, dt) {
    const st = this.seals[a], rod = this.rods[a].rod;
    if (st.kind[j]) {
      this._react(a, j, dt);
      const f = rod.sealForce(j + 1, this._f3r ??= [0, 0, 0]), F = Math.hypot(f[0], f[1], f[2]);
      rod.unseal(j + 1); this.counts.sealDrops++; this._sealEnd(a, j, why, F);
    }
    st.kind[j] = 0; st.toy[j] = null;
    this._peelClear(st, j);
  }

  /* A toy seal letting go still rides its toy: anchor and normal carried by the pose, the toy taking the reaction, its
     limits left to the peel. */
  _toyHold(a, j, dt) {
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

  /* What arm a's suckers mean this tick, once every claim on it has settled: nothing while it recoils, firm while it holds
     something or stands on a foot, touch while it only feels; a recruiter's assignment speaks after a reflex and a grip. */
  _intent(a) {
    const k = this.knobs, arm = this.arms[a], g = arm.goal, ep = this.episodes[a], own = this.assigned[a];
    let intent = INTENT.touch, task = 0;
    if (g?.kind === 'recoil') intent = INTENT.none;
    // A grip's job is the pull its tear rule judges (fEma), not the tear threshold, which is what its suckers could bear.
    else if (ep?.h) { intent = INTENT.firm; task = Math.max(k.minGrip, ep.fEma); }
    else if (own) { intent = own.intent; task = own.task ?? 0; }
    else if (g?.kind === 'plant') { intent = INTENT.firm; task = this._footTask(a, g); }
    // A fetch, or a hold on the toy it reached for, before its grip takes hold.
    else if (g?.kind === 'fetch' || (g?.kind === 'hold' && !g.loco && this.track[a])) { intent = INTENT.firm; task = k.minGrip; }
    this.sealIntent[a] = intent; this.sealTask[a] = task;
    return intent;
  }

  /* The force a foot's job asks for: the cap locomotion gives its spring, and on a wall at least its share of the climb's
     hand-over-hand rule; capCalm while no cap is set yet (the tick a mode plants it, or the bench). */
  _footTask(a, g) {
    const m = this.mantle, cap = m.armMode?.[a] === 1 ? m.armCap?.[a] : NaN;
    let f = cap > 0 && Number.isFinite(cap) ? cap : LOCO_KNOBS.capCalm;
    if (g.normal && !(g.normal[1] > LOCO_KNOBS.floorCos)) {
      const C = CLIMB_KNOBS, wN = typeof m.weightInWater === 'function' ? m.weightInWater(true) : C.weightN;
      f = Math.max(f, C.holdSafety * wN / C.minWallHolds);
    }
    return f;
  }

  /* The allSdf primitive a collider entry is (furniture, the sand, or a loose thing), or -1. */
  _primOf(entry) {
    if (!entry) return -1;
    const i = this._primAt.get(entry);
    if (i !== undefined) return i;
    const l = this.loose.indexOf(entry);
    return l >= 0 ? this._looseAt + l : -1;
  }

  /* A new seal on segment j, under grace: its node laid onto the surface it touched (that primitive's own raw distance, so
     the first reprojection agrees), at the node's radius; on a toy, everything kept in the toy's frame. False if no surface. */
  _sealBirth(a, j, st, body, kind, entry) {
    const i = j + 1, o = i * 3, X = body.X, p = this.touchPrim[a * this.S + j], n = this._nb ??= [0, 0, 0];
    if (p < 0 || (kind === 2) !== (p >= this._looseAt)) return false;
    const P = st.pose, w = j * 7;
    if (kind === 2) {
      const b = entry.body, bp = b.GetPosition(), bq = b.GetRotation();
      P[w] = bp.GetX(); P[w + 1] = bp.GetY(); P[w + 2] = bp.GetZ(); P[w + 3] = bq.GetX(); P[w + 4] = bq.GetY(); P[w + 5] = bq.GetZ(); P[w + 6] = bq.GetW();
    }
    this._surfAt = p; this._surfPose = kind === 2 ? P : null; this._surfO = w;
    const d = this._surface(X[o], X[o + 1], X[o + 2], n), nl = Math.hypot(n[0], n[1], n[2]), r = body.rad[i], sh = d - r;
    // A node more than its radius off that surface (a segment touching near its other end) has nothing there to seal on.
    if (!Number.isFinite(d) || !(nl > 1e-9) || !Number.isFinite(nl) || Math.abs(sh) > r) return false;
    for (let c = 0; c < 3; c++) n[c] /= nl;
    const A = st.A, N = st.N, C = st.P, l = j * 3;
    for (let c = 0; c < 3; c++) { A[l + c] = X[o + c] - n[c] * sh; C[l + c] = X[o + c] - n[c] * d; N[l + c] = n[c]; }
    if (kind === 2) this._toToy(P, w, A, C, N, l);
    st.prim[j] = p; st.int[j] = this.sealIntent[a]; st.riseT[j] = -1; st.pre[j] = NaN; st.slip0[j] = 0;
    return true;
  }

  /* A plant's foot under grace: the plant's point and normal, unless its surface's raw normal there disagrees past the
     re-issue tolerance; a foot on a loose thing (a haul's) is the carry's to move and is never reprojected. */
  _plantBirth(a, j, st, pg, r) {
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

  /* After the step, one held seal: why it ends (over its adhesion, slid past its limit, its surface lost under it), or
     null with its effective anchor laid back on that surface and read into st.A and st.N (a toy's at the pose the step used). */
  _sealHeld(a, j, st, body) {
    const rod = body.rod, rk = this.rodKnobs, i = j + 1, toy = st.kind[j] === 2, p = st.prim[j], w = j * 7, l = j * 3;
    if (rod.sealOver[i]) return 'over';
    if (rod.sealSlip(i) > (st.int[j] === INTENT.firm ? (this.relaxing?.[a] ? rk.dragSlipMax : rk.slipMax) : rk.touchSlipMax)) return 'slip';
    if (p >= 0) {
      this._surfAt = p; this._surfPose = toy ? st.pose : null; this._surfO = w; this._surfD = NaN;
      // The sand is a bed of facets that her weight and her digging tilt under a still anchor: there only a sudden turn is an edge.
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
  _toToy(P, w, A, C, N, l) {
    const qx = -P[w + 3], qy = -P[w + 4], qz = -P[w + 5], qw = P[w + 6];
    rotate(qx, qy, qz, qw, A[l] - P[w], A[l + 1] - P[w + 1], A[l + 2] - P[w + 2], A, l);
    if (C) rotate(qx, qy, qz, qw, C[l] - P[w], C[l + 1] - P[w + 1], C[l + 2] - P[w + 2], C, l);
    rotate(qx, qy, qz, qw, N[l], N[l + 1], N[l + 2], N, l);
  }

  /* The beat streams from their seeds and no seal history, at boot and at a scenario's clean slate. */
  _freshSeals() {
    const seed = this._sealSeed;
    // Its own stream per arm, so the beats a grabby seal holds for shift nothing else.
    this.sealRng = this.arms.map((arm) => mulberry32(((seed * 2654435761) ^ ((arm.index + 1) * 0x9E3779B1) ^ 0x5EA15) >>> 0));
    // Every seal's end, newest last (sealLogSize of them), its reason tallied in sealEnds; sealStats is the readout's.
    this.sealLog = [];
    this.sealEnds = {};
    this.sealStats = { live: 0, stretch: 0, stretchMax: 0, anat: 1, pops: 0, popHard: 0, lastPop: null };
  }

  /* A scenario starts clean (Locomotion.reset): nothing latched, the beats drawn afresh, no seal history. Free life keeps it all. */
  resetHistory() { this.reflexes.resetLatch(); this._freshSeals(); }

  /* One seal's end, for the readout and the checks: arm, segment, kind, how long it held, why it let go, and the N it
     bore in its last step (force). Nothing she does reads it. */
  _sealEnd(a, j, why, force = 0, peel = null) {
    const st = this.seals[a], log = this.sealLog, rec = { t: this.time, a, j, kind: st.kind[j], life: this.time - st.t0[j], beat: st.beat[j], end: why, force, intent: st.int?.[j] ?? 0 };
    if (peel) rec.peel = peel;
    log.push(rec);
    if (log.length > this.sealLogSize) log.shift();
    this.sealEnds[why] = (this.sealEnds[why] ?? 0) + 1;
  }

  /* The panel's G: a hard grip on whatever the arms are touching or holding or, once any grip is hard by command,
     let go of everything. Returns what it did. */
  toggleGrip() {
    if (this.episodes.some((e) => e?.commanded)) return this.releaseAll();
    let n = 0;
    for (const ep of this.episodes) if (ep && ep.rule.grip > 0) { ep.commanded = true; ep.hard = true; n++; }
    return n ? 'hard' : 'none';
  }

  /* Arm i lets go of the toy it holds or tastes, peels its seals if any is on a toy, and leaves that toy alone a while.
     True if it had one. */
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

  /* Arm n's episode on toy, begun if it has none, lasts until something lets it go, so a wrap keeps tasting and sealing.
     False while the arm is on another thing or leaves this one alone. */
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

  /* Arm a lets go of every seal: a fast tip-first peel under peel, at once otherwise. Any grip episode is left alone. */
  releaseSeals(a) {
    const rk = this.rodKnobs, peel = !!rk.grace && !!rk.peel && rk.seals && !this.shadow;
    const st = this.seals[a], rod = this.rods[a]?.rod;
    if (!peel || !st || !rod) { this._dropSeals(a, true); return; }
    // The plant stays on record, so its foot can't seal again until the goal changes.
    st.plantSeg = -1; this._peelN = 0;
    for (let j = 0; j < this.S; j++) if (st.kind[j] && rod.sealed[j + 1]) this._ask(a, j, 'release', 0);
    this._ripple(a);
  }

  /* Whether a pull on arm i's grip reels the thing in ('object') or hauls her to it ('body'), why, and the inputs: her
     anchors or a wedge when either holds, in-water weight for a lift, the friction toll for a drag (loco-carry-core.js). */
  whoMoves(n) {
    const i = this.slotOf(n);
    if (i < 0) return null;
    const inputs = moveInputs(this, i);
    return inputs ? { ...whoMovesInWater(inputs), ...inputs } : null;
  }

  /* A small thing gripped by arm i rides in her web beside the crown ring until let go: a fetch that never times out,
     `stand` m below her mouth and `out` m toward the arm's base, hard by command so neither boredom nor flicker ends it. */
  stow(n, { stand = 0, out = 0, duration } = {}) {
    const i = this.slotOf(n), ep = this.episodes[i], arm = this.arms[i];
    if (!ep?.h || ep.frozen || !this._claim(i, 'held')) return false;
    // The fetch's hold falls back to its knob for anything not finite, so the endless hold is set after.
    if (!this._fetch(i, { grasp: ep.arc / arm.length, hold: 1e9, duration })) return false;
    arm.goal.hold = Infinity;
    this.fetchStand[i] = Math.max(0, stand);
    this.fetchOut[i] = Math.max(0, out);
    ep.commanded = ep.hard = ep.fetched = ep.stowed = true;
    return true;
  }

  /* Stop arm i's grip driving its toy (on), or drive it again from world point p (off): the constraint goes off and the
     proxy rests, so a haul moves the toy only through the impulse it is given. */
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

  /* Arm i's sealed contacts on the furniture: segment, surface point, outward normal, the newtons they bear before
     tearing (force) and hold with routinely (hold), and taste. */
  anchors(n) { const i = this.slotOf(n); return i >= 0 ? this.anchorList[i].slice(0, this.anchorCount[i]) : []; }

  /* Per arm: the share of touching suckers sealed, what it holds (by taste) or is tasting, and how hard. */
  suckerReport() {
    return this.banks.map((b, a) => {
      const ep = this.episodes[a], R = this.reaction;
      return {
        share: b.touching ? b.sealedCount / b.touching : 0, sealed: b.sealedCount, touching: b.touching,
        holds: ep?.h ? ep.taste : null, tastes: ep && !ep.h ? ep.taste : null, hard: !!ep?.hard, reaction: Math.hypot(R[a * 3], R[a * 3 + 1], R[a * 3 + 2]),
      };
    });
  }

  /* World position of sucker i on arm a, on the sucker side of the solved chain, its row a little to one side. */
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

/* Each segment's seal state under rodKnobs.grace beside st.A: contact point, normal (on a toy all in its frame), primitive,
   the toy pose its anchor last went out at, intent, firming start (-1 none), offset before reprojection, and its limits. */
export function graceSeals(S) {
  return {
    P: new Float64Array(S * 3), N: new Float64Array(S * 3), prim: new Int32Array(S).fill(-1), pose: new Float64Array(S * 7),
    int: new Uint8Array(S), riseT: new Float64Array(S).fill(-1), pre: new Float64Array(S).fill(NaN), shear: new Float64Array(S), adh: new Float64Array(S), s0: new Float64Array(S),
    ...peelSeals(S),
  };
}

/* Each segment's peel state under rodKnobs.peel: a queued start (NaN none), queued this tick, its PEEL, why, rest, and time;
   for the record its start force, largest step, last force, and start; and last tick's slip, which drag relax reads. */
export function peelSeals(S) {
  return {
    pAt: new Float64Array(S).fill(NaN), req: new Uint8Array(S), pKind: new Uint8Array(S), pWhy: new Array(S).fill(null), pRest: new Float64Array(S),
    pDur: new Float64Array(S), pF0: new Float64Array(S), pStep: new Float64Array(S), pLast: new Float64Array(S), pT0: new Float64Array(S), slip0: new Float64Array(S),
  };
}

/* The frame of arm segment j at fraction f along it: point m, direction e1, sucker side squared off it e2, and e3. */
function segFrame(arm, j, f, out) {
  const X = arm.X, p = j * 3, SK = arm.SK, { m, e1, e2, e3 } = out;
  let dx = X[p + 3] - X[p], dy = X[p + 4] - X[p + 1], dz = X[p + 5] - X[p + 2];
  const l = Math.hypot(dx, dy, dz);
  if (!(l > 1e-9)) return null;
  dx /= l; dy /= l; dz /= l;
  m[0] = X[p] + (X[p + 3] - X[p]) * f; m[1] = X[p + 1] + (X[p + 4] - X[p + 1]) * f; m[2] = X[p + 2] + (X[p + 5] - X[p + 2]) * f;
  e1[0] = dx; e1[1] = dy; e1[2] = dz;
  let sx = SK[p], sy = SK[p + 1], sz = SK[p + 2];
  const c = sx * dx + sy * dy + sz * dz;
  sx -= c * dx; sy -= c * dy; sz -= c * dz;
  let sl = Math.hypot(sx, sy, sz);
  if (sl < 1e-6) {
    sx = Math.abs(dy) < 0.9 ? 0 : 1; sy = Math.abs(dy) < 0.9 ? 1 : 0; sz = 0;
    const k = sx * dx + sy * dy;
    sx -= k * dx; sy -= k * dy; sz -= k * dz;
    sl = Math.hypot(sx, sy, sz);
  }
  e2[0] = sx / sl; e2[1] = sy / sl; e2[2] = sz / sl;
  e3[0] = dy * e2[2] - dz * e2[1]; e3[1] = dz * e2[0] - dx * e2[2]; e3[2] = dx * e2[1] - dy * e2[0];
  return out;
}

/* Segment s's capsule radius at stretch lam, thinning as it lengthens; a rod's drawn radii thin first and then meet its
   cap, as its live collision radius does. */
function capsuleRadius(arm, s, lam) {
  const q = Math.sqrt(lam), D = arm.drawRad0;
  return D ? (Math.min(D[s] / q, arm.cap) + Math.min(D[s + 1] / q, arm.cap)) / 2 : (arm.rad0[s] + arm.rad0[s + 1]) / 2 / q;
}

/* Vector v turned by the unit quaternion (x, y, z, w), into out at o. */
function rotate(x, y, z, w, vx, vy, vz, out, o) {
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[o] = vx + w * tx + y * tz - z * ty; out[o + 1] = vy + w * ty + z * tx - x * tz; out[o + 2] = vz + w * tz + x * ty - y * tx;
}

/* Quaternion rotating +Y onto the unit vector d, written into out[o..o+3]. */
export function quatFromY(dx, dy, dz, out, o = 3) {
  // cross(Y, d) = (dz, 0, -dx); w = 1 + dot(Y, d)
  let x = dz, y = 0, z = -dx, w = 1 + dy;
  if (w < 1e-6) { x = 1; y = 0; z = 0; w = 0; }   // d is -Y: a half turn about X
  const l = Math.hypot(x, y, z, w);
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
  return out;
}
