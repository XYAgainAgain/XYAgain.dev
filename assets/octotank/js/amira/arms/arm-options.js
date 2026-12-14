import { rodArms } from './arm-rod.js';

export function physicsOptions(params) {
  return { armsHitToys: params.get('armtoys') === '1' };
}

export function armOptions(params) {
  const armKnobs = params.has('collider') ? { collider: params.get('collider') } : {};
  // Her arms run on their muscles; ?muscle=0 runs them on the authored targets alone, as before the muscle map.
  armKnobs.muscle = params.get('muscle') === '0' ? 0 : 1;
  // Her arms steer off each other before they touch, which thins the tangles but still lets two meet; ?crowd=0 turns it off.
  armKnobs.crowd = params.get('crowd') === '0' ? 0 : 1;
  return armKnobs;
}

export function rodOptions(params, { steady = false } = {}) {
  // Her body answers her arms: they share one solve, the arms her locomotion moves riding her (Shared-Solve-On-Notes.md).
  // The panel's Shared solve switch turns it off live.
  const rods = rodArms(params.get('rods')), couple = params.get('couple') !== '0';
  // Her rod arms push toys, bear their grips, and seal unless ?loads=0; a rod sitting out one shared tick passes
  // them on through the explicit root wrench, off with the solve, since fed back every tick it grows at her mass.
  const rodKnobs = params.get('loads') !== '0' ? { toyPush: 'rod', gripLoad: true, seals: true, wrench: true } : {};
  // Before the build, whose first tick lays the rods' rest shapes.
  if (params.get('bends') === '0') rodKnobs.bendLimit = false;
  if (params.get('slide') === '0') rodKnobs.grip = 0;
  if (params.get('clear') === '0') rodKnobs.clear = false;
  if (params.get('gather') === '0') rodKnobs.gather = false;
  if (steady && params.get('steady') === '0') { rodKnobs.rootMaxN = 0; rodKnobs.rootMaxNm = 0; }
  return { rods, couple, rodKnobs, rodMode: params.get('rodmode') === 'shadow' ? 'shadow' : 'drive' };
}

export const ARM_SWITCHES = {
  // An incidental touch can't end an arm's task, and a held reach that something blocks side-steps once, then moves on;
  // ?keeptask=0 and ?blocked=0 show her without either.
  keeptask: (c, p) => { c.arms.suckerKnobs.keepTask = p.get('keeptask') !== '0'; },
  blocked: (c, p) => { c.arms.blocked.knobs.on = p.get('blocked') !== '0'; },
  // Grabby, intent-sized, and peeling seals (all with her loads on), the latch a thing that has stung her enough trips;
  // ?grabby=0, ?grace=0, ?peel=0, and ?latch=0 show her without each.
  grabby: (c, p) => { if (p.get('grabby') === '0') c.arms.rodKnobs.grabby = false; },
  grace: (c, p) => { if (p.get('grace') === '0') c.arms.rodKnobs.grace = false; },
  peel: (c, p) => { if (p.get('peel') === '0') c.arms.rodKnobs.peel = false; },
  sealbirth: (c, p) => { if (p.get('sealbirth') === '0') c.arms.rodKnobs.sealBirth = false; },
  latch: (c, p) => { if (p.get('latch') === '0') c.arms.reflexes.latchKnobs.latch = false; },
  shiver: (c, p) => { if (p.get('shiver') === '0') c.arms.rodKnobs.restFollow = 0; },
  // An arm handed back to her two-way passes on its root load over a ramp; ?handramp=0 hands it all over in one tick.
  handramp: (c, p) => { if (p.get('handramp') === '0') c.arms.rodKnobs.handRamp = 0; },
  leaveramp: (c, p) => { if (p.get('leaveramp') === '0') c.arms.rodKnobs.leaveRamp = false; },
  slide: (c, p) => { if (p.get('slide') === '0' && c.loco) c.loco.knobs.feetCouple = false; },
  smallfix: (c, p) => { if (p.get('smallfix') === '0') c.arms.knobs.smallFix = false; },
  wrapfix: (c, p) => { if (p.get('wrapfix') === '0') { c.arms.knobs.wrapFeedback = true; c.arms.rodKnobs.relaxWraps = true; } },
  gatherride: (c, p) => { if (p.get('gatherride') === '0') c.arms.rodKnobs.gatherRide = false; },
};
