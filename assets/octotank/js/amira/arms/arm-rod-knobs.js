import { ROD_KNOBS } from './arm-rod-core.js';

export const ROD_ARM_KNOBS = {
  ...ROD_KNOBS,
  // Pa. COOMM's 10 kPa × the muscle map's 26× stress scale.
  E0: 2.6e5,
  tipStiff: 1,
  bendLimit: true,
  limitTip: 0.8,         // rad at the last joint
  limitSoft: 0.85,       // fraction of the bend limit where the spring activates
  limitTau: 0.5,         // s. Stiffness rises immediately and decays gradually.
  limitGain: 10,         // × (limit − soft limit) of the joint's stiffness, borne at the limit
  limitTwist: 0.33,      // fraction of the limit spring applied to twist
  restFollow: 0.05,      // s
  pumpAt: 'rest',        // 'rest' pumps the rod's rest shape. 'chain' pumps the intent chain before easing.
  rest: 'chain',         // 'chain' uses contact-adjusted bends, 'bends' uses posed bends, and 'targets' uses program targets.
  gather: true,
  gatherFrom: 0.3,       // restW at start of relaxation
  gatherTo: 0.9,         // restW at full relaxation
  relaxTau: 1,           // s
  gatherRide: true,
  rideFade: 0.3,         // s
  hold: 'rod',           // Contact feedback comes from 'rod', 'ghost' for the intent chain, or 'off'.
  stiffRef: 90,          // 1/s² for unit bend scaling in targets mode
  rootShare: 0.033,      // root radius/nominal arm length
  rootGap: 0.002,        // m between adjacent root collision radii
  intentRounds: 1,       // Count the last arm-on-arm rounds. Zero uses all rounds.
  cutFixes: 3,           // pushes per segment in the last contact round
  cutSkin: true,
  clear: true,
  stretchCap: 1.9,       // multiple of rest length. Zero disables the cap.
  clearFixes: 3,
  clearTol: 0.005,       // m beyond endpoint penetration
  clearMargin: 2e-4,     // m
  clearSide: 0.2,        // minimum transverse fraction of the clearance direction
  clearTMin: 0.25,       // Clamp the contact fraction to bound the far endpoint's push.
  foldMin: 0.1,          // fraction of rest length
  girthFloor: 0.8,       // Mirrors the intent arm's stretchMin. Zero removes the floor.
  current: true,
  braceGain: 12,         // multiple of passive stiffness added at full brace
  reachBrace: 0.25,      // fraction of full brace during extension
  wrapPress: true,
  grabTau: 0.25,         // s
  aim: true,
  aimTau: 0.3,           // s
  aimMax: 0.08,          // m
  aimPress: 0.006,       // m inside the nominal toy clearance for a middle grip
  // Core defaults; arm-options.js and bench-build.js turn the loads on.
  toyPush: 'capped',     // 'rod' shares contact momentum by inverse mass. 'capped' uses pushN per toy.
  gripLoad: false,       // Weight reaches the grip nodes one tick late.
  gripMass: true,        // Add inertia at the grip nodes through the solve.
  gripLoadTau: 0.08,     // s
  seals: false,
  toySeals: false,
  sealCompliance: 1e-4,  // m/N
  sealGrace: 0.15,       // s of grace when every sucker in the patch loses contact
  sealLift: 0.04,        // m of intent-chain lift before release
  grabby: true,
  sealBeat: 0.5,         // s, mean at the beatLift threshold
  sealBeatSd: 0.25,
  beatLift: 2,
  sealRest: 0.25,        // s
  popStretch: 1.5,       // root-to-seal distance/arm length
  popRest: 0.6,          // s
  grace: true,
  touchArmN: 0.3,        // N per feeling arm
  adhesionShare: 0.6,    // fraction of the budget for outward pull. The rest is shear.
  touchCompliance: 2e-3, // m/N
  firmCompliance: 2e-3,
  firmMul: 2,            // multiple of the task force
  firmTau: 0.25,         // s
  slipMax: 0.02,         // m
  touchSlipMax: 0.08,    // m
  peel: true,
  peelTime: 0.2,         // s
  peelStagger: 0.02,     // s between seals, tip first
  peelFast: 3,           // ticks
  peelStretch: 1.35,     // unexpected strain threshold for fast peeling
  popHard: 1.6,          // unexpected strain threshold for immediate release
  sealBirth: true,       // Measure unexpected strain from the minimum span since sealing, floored at 1×.
  dragRelax: true,
  relaxWraps: false,     // true: drag relax lengthens a wrap too, and a new wrap keeps its arm's stretch.
  dragRate: 0.5,         // 1/s per segment in the span
  dragMax: 1.5,          // multiple of anatomical length
  dragRecover: 0.3,      // 1/s
  dragSlipMax: 0.06,     // m
  grip: 30,              // 1/s. Zero disables floor grip.
  gripMax: 0.02,         // N per node
  gripGap: 0.002,        // m
  gripCos: 0.7,          // minimum normal/up cosine
  gripSoft: 0.1,         // fraction of bend stiffness on the floor, reducing skating
  gripSoftTau: 0.15,     // s. Filter contact flicker before changing stiffness.
  wrench: false,         // Apply one tick late for rods outside an enabled shared solve.
  wrenchSpread: 'body',  // 'body' distributes across the body. 'patch' uses the arm's mount.
  // Read only by the shared solve.
  coupleTurn: 0.08,      // rad per tick
  coupleExtra: 0,        // extra iterations for a shortened coupled step
  handRamp: 0.15,        // s to transfer full root load. Zero transfers it immediately.
  handOver: 0.02,        // m/s of one-tick speed change below which load transfers immediately
  leaveRamp: true,       // A rod the rest brace held hands its share down over handRamp as the patch spring takes over.
  looseStroke: true,     // Keep coupled stroke feet soft so seal pressure cannot lever the body over.
};
