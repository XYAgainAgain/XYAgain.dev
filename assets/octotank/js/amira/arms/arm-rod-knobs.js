/* The rod core's knobs plus the arm's rest, clearance, seal, grip, and shared-solve settings. */
import { ROD_KNOBS } from './arm-rod-core.js';

export const ROD_ARM_KNOBS = {
  ...ROD_KNOBS,
  // Relaxed tissue, root to tip alike: COOMM's 10 kPa arm times the k = 26 her muscle map scales its stresses by, so tissue
  // and muscle keep COOMM's ratio. Bracing firms it (braceGain); 1e6 with a 2× tip was the authored look's fit.
  E0: 2.6e5,
  tipStiff: 1,
  // The rod's own bend limit: the rest shape walked under it, and a one-sided spring from limitSoft of it outward.
  bendLimit: true,
  limitTip: 0.8,         // rad at the last joint, tighter than the intent's bendTip; the root and the ramp are the intent's
  limitSoft: 0.85,       // share of the limit where the spring starts; below it the wiggle sees nothing
  limitTau: 0.5,         // s that spring's stiffness takes to fade as a joint eases; it rises at once, so a joint at the soft limit can't flip it tick by tick
  limitGain: 10,         // that spring's reach: at the limit it bears this many times (limit − soft limit) of the joint's own stiffness, its slope 3× that
  limitTwist: 0.33,      // share of that spring the joint's twist takes: stiff in bend alone, a joint's twist rate ran 4–30× a free joint's and her time on her back rose
  restFollow: 0.05,      // s the rest shape takes to follow the chain's bends: its contact moves them a little every tick, and a soft rod takes each as a shove
  pumpAt: 'rest',        // the arm pump turns joint 0's finished rest ('rest'), or the intent chain before its easing and limits ('chain': the root swing alone, for comparison, with no curl or quiet on rock)
  rest: 'chain',         // the rest shape: the intent's chain as its contact laid it, its posed bends ('bends', which can
                         // run through her body), or 'targets' (its programs' own, with the rod as their spring)
  // The gathered rest (arm-gather-core.js): resting with nothing to do, the rest shape creeps onto the rod's own bends, so the
  // arm drapes on what it lies on instead of holding the chain's shape against it.
  gather: true,
  gatherFrom: 0.3,       // restW where the rest shape starts letting go of the chain
  gatherTo: 0.9,         // and where it has let go
  relaxTau: 1,           // s the relaxed rest shape takes to creep onto the rod's own bends
  gatherRide: true,      // a gesture adds its bends to the gathered rest instead of taking the arm back to the chain
  rideFade: 0.3,         // s for that ride to hand over when a program takes the arm mid-gesture
  hold: 'rod',           // whose contact bends later rest shapes: 'rod', 'ghost' (the intent chain's own), or 'off'
  stiffRef: 90,          // 1/s² of authored joint stiffness that leaves the rod's bending as is, in targets mode
  rootShare: 0.033,      // the drawn arm's root radius over the full arm's length, the front pair's too
  rootGap: 0.002,        // m a rod's collision radius keeps clear of its neighbors' roots on her crown
  intentRounds: 1,       // finishing passes a driving rod's intent chain runs, the last of the arm-on-arm rounds (0: all)
  cutFixes: 3,           // pushes the last contact round may give one segment still cutting into something
  cutSkin: true,         // and those pushes count a segment's middle sunk in her skin too
  // Segment clearance: the last round checks each whole segment against the divider and the rocks, and caps its stretch.
  clear: true,
  stretchCap: 1.9,       // of a segment's rest length, the longest contact leaves it (0: no cap)
  clearFixes: 3,         // sideways pushes one segment cutting a solid may take before it is undone
  clearTol: 0.005,       // m a segment may cut a solid past its ends and be left to the middle fixes: a graze, or a chord across a round surface
  clearMargin: 2e-4,     // m past clear each push aims
  clearSide: 0.2,        // share of the way-off direction that must lie across the segment for a push to help
  clearTMin: 0.25,       // a cut this near the root end is pushed as if this far along, so the far end never leaps
  foldMin: 0.1,          // of rest length, the shortest a segment folds to when nothing else clears it
  girthFloor: 0.8,       // stretch under which a squeezed segment stops thickening, the authored arm's stretchMin (0: no floor)
  current: true,         // the tank's currents push the rod
  braceGain: 12,         // times the passive bending and axial stiffness a fully braced stretch of arm adds on top
  reachBrace: 0.25,      // share of that bracing a reach takes on its way out (4×, the old 1e6 fit); the rest comes as it grabs
  wrapPress: true,       // a wrap's rest shape is its posed curl, pressed into the rock, not its chain as contact laid it
  grabTau: 0.25,         // s for the arm to firm up once it holds, grips, plants, or fetches, and to let go of it
  aim: true,             // a reach aims through the rod: its target moves until the rod's own grip point lands there
  aimTau: 0.3,           // s the aim's correction takes to catch up with the rod's miss
  aimMax: 0.08,          // m the aim may move off where the program meant
  aimPress: 0.006,       // m closer to a toy than the program's clearance a middle grip aims: aimed true, the rod would hover over it
  // Off in core; main.js turns the loads on for the bench, and the loads and the root wrench for her rod arms unless ?loads=0.
  toyPush: 'capped',     // 'rod': a toy takes the rod's own contact momentum, split by the two inverse masses; 'capped': pushN per toy
  gripLoad: false,       // what a grip holds weighs on the rod's grip nodes, a tick late
  gripMass: true,        // and the held toy's mass rides those nodes, so its inertia is the rod's own, not a late pull that rings
  gripLoadTau: 0.08,     // s that load is smoothed over
  seals: false,          // sealed suckers on the furniture, and a plant's foot, hold their node where it sealed
  toySeals: false,       // and on a loose thing, which a grip mostly holds anyway
  sealCompliance: 1e-4,  // m/N
  sealGrace: 0.15,       // s a segment's seal outlasts its suckers all flickering off at once
  sealLift: 0.04,        // m the intent chain may draw a sealed node's point off its anchor before the arm lets go there
  // Grabby suckers: a patch that takes hold recruits all its suckers, an exploring arm's seal holds a beat, the arm lets go
  // as its program moves on (judged in the arm's own frame, so her body walking off stretches it), and past popStretch it pops.
  grabby: true,
  sealBeat: 0.5,         // s mean, and its spread, an exploring arm's seal holds against beatLift times the draw
  sealBeatSd: 0.25,
  beatLift: 2,
  sealRest: 0.25,        // s a patch rests after letting go before it can take hold again
  popStretch: 1.5,       // of the arm's length from the root to a seal, past which every seal on it pops (with peel, anatomical)
  popRest: 0.6,          // s the popped patches rest
  // Grip follows intent: an arm only feeling its way seals at touch, one doing a job seals firm, sized to that job. One
  // budget per arm, shared over its seals by contact quality, limited inside the rod's solve and kept on its surface.
  grace: true,
  touchArmN: 0.3,        // N one feeling arm's seals bear between them
  adhesionShare: 0.6,    // of a seal's budget, the share that holds it on against a pull off its surface; the rest is shear
  touchCompliance: 2e-3, // m/N
  firmCompliance: 2e-3,
  firmMul: 2,            // a firm arm's budget over the force its task asks for
  firmTau: 0.25,         // s a seal whose arm goes from feeling to working takes to firm up
  slipMax: 0.02,         // m a firm seal may slide along its surface before it lets go
  touchSlipMax: 0.08,    // and a touch seal, which slides as feeling
  // Peel and emergency release (with grace): a seal lets go over a ramp, never in one tick. The arm meaning to let go peels
  // tip first; a pull past adhesion peels that seal; stretched off its holds, skidding, or flinching, it lets go fast.
  peel: true,
  peelTime: 0.2,         // s a seal takes to peel when the arm means to let go, or when pulled off past its adhesion
  peelStagger: 0.02,     // s apart, tip first, the seals of a group letting go together
  peelFast: 3,           // ticks an emergency release takes
  peelStretch: 1.35,     // unexpected strain (arc over the commanded length) from which it paces itself by the stretch rate
  popHard: 1.6,          // unexpected strain at which whatever still holds lets go at once
  sealBirth: true,       // a seal's unexpected strain counts from the least its span reached since it formed, never under 1
  // Drag relax: a firm hold being dragged off, whose job doesn't need the arm short, lengthens the span to it toward
  // dragMax at what its suckers bear, then pops; while it runs, the hold may slide dragSlipMax.
  dragRelax: true,
  relaxWraps: false,     // true: drag relax lengthens a wrap too, and a new wrap keeps the stretch its arm had
  dragRate: 0.5,         // per second, each segment of that span
  dragMax: 1.5,          // anatomical elongation of the span
  dragRecover: 0.3,      // per second back, once nothing drags
  dragSlipMax: 0.06,     // m
  // Grip on the floor while she travels: an unsealed node lying on an upward face loses speed along it, by velocity alone so it
  // can't fling anything. It saturates, so a stroke can still drag an arm. Weight is no use: an arm weighs about 0.04 N in water.
  grip: 30,              // 1/s; 0 turns it off
  gripMax: 0.02,         // N per node
  gripGap: 0.002,        // m over the surface a node still counts as lying on it
  gripCos: 0.7,          // a surface whose normal is this near up is a floor
  gripSoft: 0.1,         // share of its stiffness a joint on the floor keeps: its rest shape rides her, and held to it the arm skates whatever the grip does
  gripSoftTau: 0.15,     // s a joint takes to soften and firm: read tick by tick, contact's flicker would shake it
  wrench: false,         // a rod sitting out a shared-solve tick hands her its root's force and torque, a tick late; never with the solve off, where it grows
  wrenchSpread: 'body',  // over all of her as a rigid body would take it, or 'patch', the arm's own
  // The shared solve (?couple=1) alone reads these.
  coupleTurn: 0.08,      // rad a carry may turn a rod onto her shell's root frame in one tick
  coupleExtra: 0,        // iterations a short coupled step may add (the lone rod's own step keeps its three)
  handRamp: 0.15,        // s a rod handed back to her two-way takes to push her in full; 0 hands its whole root load over at once
  handOver: 0.02,        // m/s: a root load that would change her speed less than this in one tick goes over at once
  leaveRamp: true,       // a rod the rest brace held hands its share down over handRamp as her spring takes its patch, whatever its load
  looseStroke: true,     // coupled, a stroke's seek and plant don't firm the arm: braced, a foot pressed for its seal levers her over
};
