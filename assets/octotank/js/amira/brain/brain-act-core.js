import { claimWins } from '../locomotion/loco-carry-core.js';
import { wrap, FRONT_ARMS } from '../attention.js';

/* The coordinator's THREE-free half: a goal's trip as one loco.go call and what its ending means to the brain, which
   arms a step takes, the patrol's visit grid, the aimless option's texture, and the blocked-step ladder. */

export const ACT_KNOBS = {
  on: true,
  nearR: 0.42,          // m from her center at which a trip to a thing ends and her arms take over; reachAndGrip stops at 0.45
  reachR: 0.7,          // m from an arm's root past which it is not sent; her arms are 0.65 m
  lookWait: 1.5,        // s her eye gets to come onto the thing before the testing touch goes anyway
  touchWait: 6,         // s a reach has to touch its thing before the step counts as blocked
  armWait: 2,           // s a step waits for a free arm before that counts as a failed tactic
  testHold: 1.5,        // s the testing touch rests on the thing
  handleHold: 9,        // s one handling reach holds on; the core explores a kind after 6 s of contact
  handleMin: 3,         // s of contact before an explored thing can be let go
  handleMax: 16,        // s of contact after which the inspection ends explored or not
  bouts: 3,             // handling reaches an inspection makes at most
  featureAt: 2.5,       // s of handling before she notes its shape
  letGoWait: 2,         // s her arms get to come off a thing before the step closes anyway
  sideStep: 0.3,        // m past the thing on its far side, the other-side tactic's spot
  pushBy: 0.03,         // m a thing moves under her touch to count as pushed
  boutGap: 1,           // s without touching a thing that ends a push bout on it
  playMin: 45,          // s of play at least; matches the core's play floor
  playSpread: 60,
  playBout: [3, 6],     // s each play reach holds on
  playRest: [1, 3],     // s between play reaches
  patrolLegs: [2, 4],   // spots a patrol visits
  patrolDwell: [2, 5],  // s at each
  patrolNear: 0.4,      // m from her a patrol spot lies, at least
  patrolFar: 1.3,
  cell: 0.25,           // m on a side, the patrol's visit grid
  aimlessFor: [20, 60], // s an aimless spell lasts before she chooses again
  textureFor: [4, 10],  // s one strand of aimless texture lasts
  nearHop: [0.2, 0.5],  // m of an aimless shuffle to a nearby spot
  touchOut: 0.35,       // m out from her center a nearby surface touch aims
  mouthR: 0.1,          // m from her mouth at which a fetched snail is eaten; her fetches settle 8–9 cm out
  mouthWait: 8,         // s a plucked snail gets to reach her mouth before it goes back
  snackBelow: 0.85,     // fullness under which a snail an arm grips is eaten on the spot
  afterCommand: 12,     // s she stays where a click sent her before her own goals move her again
  tripMax: 30,          // s a trip may run before what it goes to counts as out of reach
  resight: 1,           // s a trip to where she last saw a thing runs before sight of it again turns her to it
  floorY: 0.15,         // m; a thing last seen centered lower lay on the floor, so a trip to it goes to the floor under it
  retries: 5,           // trips a goal may lose to interruptions before it ends as blocked
  retryWait: 1,         // s between them
  wakeLag: 1.5,         // s she takes coming out of rest before a command sets off
  commandWake: 0.6,     // disturbance a command wakes her from sleep with; above the dream's 0.35
  restOut: 3,           // s outside her den, on a rest goal, before she goes back
  settleWait: 8,        // s in her den with no dig begun before she moves to open sand in it
  shelterFor: 60,       // s a shelter goal holds at the den
  lineW: 0.25,          // m of score per radian an arm lies off her eye's line to the thing
  backBias: 0.15,       // m of score a back pair arm pays
  anchorW: 0.12,        // m of score an arm pays for bearing her on the floor
  tipY: 0.4,            // her up axis's height under which a step lets go: about 66° from upright
  tipDrop: 0.25,        // fall in that height since the step went out at which it lets go
  moveFull: 0.1,        // m a thing moves under one bout for that bout to count fully as varied handling
  catchBy: 0.05,        // m a thing travels between two bouts for the second to count as catching it
  homeMax: 90,          // s a carry home may run; a loaded crawl makes 3–7 cm/s
  setR: 0.28,           // m from the den's center inside which a carried thing is set down
  pastBy: 0.18,         // m past the den's center, away from the thing, she goes on to when it trails outside setR
  settleFor: 1.5,       // s a set-down thing gets to come to rest before she judges where it lies
  survive: 60,          // s a placed thing must stay put for the arrangement to count (Section 11)
  stayR: 0.1,           // m it may move in that time
  landWait: 30,         // s a thing carried through a switch stays held for her landing; loco.go's jetWait
  turnTo: false,        // a target off her looking eye by turnMin turns her body (a commanded turn) before her arms go
  turnMin: 0.5,         // rad
  turnFrom: 0.3,        // m flat from her center; nearer, the thing lies among her arms and a turn swings them off a testing touch
  gapTurnFrom: 0,       // m, the same between play beats, where a turn that swings her arms through the toy is play too
  turnMax: 4,           // s a commanded turn may run before her arms go anyway
  turnDwell: 1.2,       // s the command stands once she faces it, so its stations let go as it clears (stationLinger 1)
  turnStep: 0.4,        // rad one command turns her at most, since a station dragged further pops; the rest waits for fresh ones
  turnSteps: 4,         // commands one look or gap may spend turning her
  turnSettle: 2.5,      // s her arms wait at most after it for its stations to let go; locomotion's stationLinger is 1
  beats: true,          // play as a beat every few seconds (lift, pull, tap, or swipe), her arms taking turns
  beatGap: [0.4, 1.2],  // s between beats
  beatMax: 5,           // s one beat may run
  swipePast: 0.12,      // m past the toy's far side a swipe goes to
  swipeTurn: 0.6,       // rad off the line from the arm's root through the toy, so the arm crosses it aslant
  liftBy: 0.15,         // m a lift raises a light toy before letting it fall
  pullBy: 0.15,         // m a pull draws the toy toward her
  moveSpeed: 0.5,       // m/s, the reach that lifts or pulls a gripped toy
  peelWait: 1,          // s the next move after a beat waits at most for its arm's seals to peel off the toy
  pullMax: 1,           // N in water a toy may weigh to be pulled
  gripWait: 2.5,        // s a lift or pull waits for its grip before it ends as a tap
  shiftEvery: [2, 4],   // beats between her moving round to another side of the toy
  shiftR: 0.32,         // m from the toy she moves round to
  pivot: 0,             // rad she pivots over the toy when no floor round it is open; 0.7 fails about a third more tactics
  careful: true,        // inspections slow and one-armed, opening with testing taps
  gentle: true,         // an inspection holds the thing up to her left eye and sets it down; nothing lifts a toy in an aimless spell
  eyeOut: 0.07,         // m out from her left eye's center, away from her body, where she holds a thing to look at it
  eyeHold: 2.5,         // s she holds it there before she turns it
  eyeTwist: 0.03,       // m she moves it across her eye's view to turn it
  stageMax: 5,          // s one reach of the eye hold or the set-down runs before the next goes anyway
  toyClear: 0,          // m an aimless touch keeps from every toy; 0 lets it touch them, though it never lifts one
  frustrate: true,      // play she can't land builds frustration: one move to reach the toy, then the goal ends
  frustStep: 0.34,      // per beat that missed the toy; 1 is the limit
  frustTouch: 0.12,     // per lift or pull that held it without moving it moveBy, as a wedged toy does
  frustTap: 0.75,       // the share left after a tap or swipe that touched it, moved or not
  frustEase: 0.5,       // the share left after a beat that moved it
  moveBy: 0.03,         // m a beat must move the toy to count as landing
  moveR: 0.32,          // m from the toy the one move goes to, on open floor round it
  playFix: true,        // no arm sent again on a goal it failed blocked on; eye-hold and lift points kept out of solids
  taps: 2,              // testing taps before the handling
  tapHold: 1,           // s each rests on the thing
  slow: 0.2,            // m/s, an inspection's reach
  brisk: 0.5,           // m/s, a play beat's reach, and every reach while she is grumpy; arm-core's bendSpeedMax
  marks: true,          // a snack stills her other arm work and turns her eyes to it; a grumpy spell makes her reaches brisk
  snackPause: 1.5,      // s her arm work waits after a snack
  zoomNear: 0.7,        // m from her a zoom leg's spot lies, at least; a floor trip under swimFloorMin never swims
  zoomRest: [0.4, 1.4], // s she lingers where a leg lands before the next
  zoomMisses: 3,        // legs in a row refused (breath, no way) that end a spell
  feel: true,           // a lift waits on a wrap around the thing (arm-feel-core.js); off, a fingertip grip lifts it
};

// ?legible=0
export const LEGIBLE_OFF = { turnTo: false, beats: false, careful: false, marks: false, gentle: false, frustrate: false, feel: false };

// [kind, weight for a toy she could carry, for one she couldn't]. Arm sweeps barely move a toy, so a grip does most of it.
export const BEATS = [['lift', 3, 0], ['pull', 1, 2], ['tap', 2, 2], ['swipe', 1, 1]];

/* The next beat by weight, never the last one twice running, and no pull on a toy too heavy to drag. */
export function pickBeat(rng, last = null, liftable = true, heavy = false) {
  const list = BEATS.map(([n, a, b]) => [n, liftable ? a : b]).filter(([n, w]) => w > 0 && n !== last && !(heavy && n === 'pull')), total = list.reduce((s, [, w]) => s + w, 0);
  let u = rng.next() * total;
  for (const [n, w] of list) { u -= w; if (u <= 0) return n; }
  return list[list.length - 1][0];
}

/* Where a swipe goes: past the toy (radius r) by `past`, along the line from the arm's root through it turned `turn` rad
   to `side` ±1, at height y. */
export function swipePoint(root, p, r, past, y, side = 1, turn = ACT_KNOBS.swipeTurn) {
  let dx = p[0] - root[0], dz = p[2] - root[2];
  const l = Math.hypot(dx, dz);
  if (!(l > 1e-6)) { dx = 1; dz = 0; } else { dx /= l; dz /= l; }
  const c = Math.cos(turn * side), s = Math.sin(turn * side), d = r + past;
  return [p[0] + (c * dx - s * dz) * d, y, p[2] + (s * dx + c * dz) * d];
}

// The goal kinds as the purposes loco.go prices; urgency comes from the goal (Section 10: 0.30, 0.55, 0.85).
export const PURPOSE = { inspect: 'approach', play: 'approach', keep: 'approach', company: 'approach', arrange: 'approach', improve: 'approach',
  eat: 'fetch', rest: 'approach', shelter: 'retreat', patrol: 'patrol', zoom: 'approach', aimless: 'approach' };
// A zoom leg is the swim or hop itself, never a crawl.
const WAYS = { zoom: ['swim', 'hop'] };

export function goCall(goal, k = ACT_KNOBS, urgency = null) {
  const call = { purpose: PURPOSE[goal?.kind] ?? 'approach', urgency: Number.isFinite(urgency) ? urgency : Number.isFinite(goal?.urgency) ? goal.urgency : 0.3, source: 'brain' };
  if (WAYS[goal?.kind]) call.ways = WAYS[goal.kind];
  return call;
}

// A trip ending for these reasons is the place or thing out of her reach; anything else interrupted it.
const UNREACHABLE = new Set(['no way there', 'no target', 'no top', 'perching off', 'stall']);
const ARRIVED = new Set(['within reach', 'home']);

/* How a go call came out, from its refusal string, its handle, or the desire a retreat returns: 'going', 'arrived',
   'unreachable', 'gone' (the thing left), or 'yield' (interrupted: go again later). */
export function goOutcome(h) {
  if (typeof h === 'string') return UNREACHABLE.has(h) ? 'unreachable' : 'yield';
  if (!h) return 'yield';
  if (h.pending ?? (!h.arrived && h.failed == null)) return 'going';
  if (h.arrived || ARRIVED.has(h.failed)) return 'arrived';
  if (h.failed === 'lost target') return 'gone';
  return UNREACHABLE.has(h.failed) ? 'unreachable' : 'yield';
}

/* Best first by root distance, bearing off her eye's line, back-pair cost, and the cost of an arm bearing her. An arm
   held by a stronger claim than `tier`, recoiling, or busy elsewhere is never taken. */
export function rankArms(cands, p, eye, crown, tier, k = ACT_KNOBS, T) {
  const line = Math.atan2(p[2] - eye[2], p[0] - eye[0]), out = [];
  for (const c of cands) {
    if (!c.calm || !c.free || !claimWins(c.owner ?? 'idle', tier, T)) continue;
    const d = Math.hypot(c.root[0] - p[0], c.root[1] - p[1], c.root[2] - p[2]);
    if (!(d <= k.reachR)) continue;
    const off = Math.abs(wrap(Math.atan2(c.root[2] - crown[2], c.root[0] - crown[0]) - line));
    out.push({ i: c.i, score: d + k.lineW * off + (FRONT_ARMS.includes(c.i) ? 0 : k.backBias) + (c.anchored ? k.anchorW : 0) });
  }
  return out.sort((a, b) => a.score - b.score || a.i - b.i);
}

/* The blocked-step ladder for a step's failures so far (Section 10): reach again from where she is, then a materially
   different tactic (the far side), then put down and brace with two arms; a third failure ends the episode. */
export function tactic(failed) { return failed <= 0 ? 'reach' : failed === 1 ? 'side' : failed === 2 ? 'brace' : 'end'; }

/* On the floor, `step` m beyond the thing along the line from her. */
export function farSide(crown, p, step) {
  const dx = p[0] - crown[0], dz = p[2] - crown[2], l = Math.hypot(dx, dz);
  if (!(l > 1e-6)) return [p[0] + step, 0, p[2]];
  return [p[0] + (dx / l) * step, 0, p[2] + (dz / l) * step];
}

/* A coarse grid of when she last stood in each cell, flat, for the patrol's choice of where she hasn't been. */
export class VisitGrid {
  constructor(cell = ACT_KNOBS.cell) { this.cell = cell; this.m = new Map(); }

  key(x, z) { return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`; }

  visit(x, z, t) { if (Number.isFinite(x + z)) this.m.set(this.key(x, z), t); }

  /* Seconds since she was in the cell holding (x, z); Infinity for one never visited. */
  age(x, z, t) { const v = this.m.get(this.key(x, z)); return v === undefined ? Infinity : t - v; }

  /* The candidate ([x, y, z]) whose cell she left longest ago, the first on a tie; null with none. */
  pick(cands, t) {
    let best = null, age = -1;
    for (const p of cands) { const a = this.age(p[0], p[2], t); if (a > age) { age = a; best = p; } }
    return best;
  }
}

/* n floor spots at random bearings between near and far from c, from rng (next() in [0, 1)). */
export function ringSpots(c, rng, near, far, n = 12) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const th = rng.next() * 2 * Math.PI, r = near + (far - near) * rng.next();
    out.push([c[0] + r * Math.cos(th), 0, c[2] + r * Math.sin(th)]);
  }
  return out;
}

/* n spots on the tank's floor (w × d, centered), uniform, from rng. */
export function floorSpots(rng, tank, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push([(rng.next() - 0.5) * tank.w, 0, (rng.next() - 0.5) * tank.d]);
  return out;
}

// The aimless option's strands (Section 9: gaze, curl, change perch, a nearby surface, free arms wandering), by weight.
export const TEXTURES = [['still', 2], ['near', 2], ['touch', 2], ['self', 2], ['curl', 1]];

export function pickTexture(rng, last = null) {
  const list = TEXTURES.filter(([n]) => n !== last), total = list.reduce((s, [, w]) => s + w, 0);
  let u = rng.next() * total;
  for (const [n, w] of list) { u -= w; if (u <= 0) return n; }
  return list[list.length - 1][0];
}

export const span = (rng, [lo, hi]) => lo + (hi - lo) * rng.next();

/* An inspection's outcome for the brain: varied by how much of the thing it showed (it moved, its shape), completed
   when the handling ran its course. */
export function inspectOutcome({ moved = false, feature = false, handled = 0 }, k = ACT_KNOBS) {
  return { varied: Math.min(1, 0.3 + (moved ? 0.25 : 0) + (feature ? 0.15 : 0)), completed: handled >= k.handleMin ? 1 : 0 };
}

/* Varied by how far she moved the toy around, up to 0.4 m. */
export function playOutcome(moved) { return { varied: Math.min(0.9, 0.3 + 1.5 * Math.max(0, moved)) }; }

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/* Her handling, bout by bout, as Section 12's parts: `move` is the mean of each touching bout's net shift of the thing
   over moveFull; arms counts the different arms that touched it; failed tactics past the first are obstruction. */
export function handling({ nets = [], arms = 0, failed = 0 } = {}, k = ACT_KNOBS) {
  let move = 0;
  for (const n of nets) move += clamp01(n / k.moveFull);
  return { move: nets.length ? move / nets.length : 0, spread: clamp01((arms - 1) / 3), obstruction: clamp01((failed - 1) / 2) };
}

/* A play spell: varied by how the toy answered her and how many arms played; completed by two catches, a toy she
   batted away and touched again. */
export function playedOutcome(h, k = ACT_KNOBS) {
  const p = handling(h, k);
  return { varied: 0.7 * p.move + 0.3 * p.spread, completed: clamp01((h.catches ?? 0) / 2), obstruction: p.obstruction };
}

/* A finished inspection: its shape noted and how far the thing moved under her, completed by a full handling. */
export function inspectedOutcome(h, k = ACT_KNOBS) {
  const p = handling(h, k);
  return { varied: 0.3 + 0.25 * p.move + (h.feature ? 0.15 : 0), completed: (h.handled ?? 0) >= k.handleMin ? 1 : 0, obstruction: p.obstruction };
}

/* On the floor pastBy beyond the den's center from where the carried thing lies, so going there draws it in. */
export function pastSpot(den, thing, k = ACT_KNOBS) {
  const dx = den[0] - thing[0], dz = den[2] - thing[2], l = Math.hypot(dx, dz);
  return l > 1e-6 ? [den[0] + (dx / l) * k.pastBy, 0, den[2] + (dz / l) * k.pastBy] : [den[0] + k.pastBy, 0, den[2]];
}
