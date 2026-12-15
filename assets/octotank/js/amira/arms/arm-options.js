import { rodArms } from './arm-rod.js';

export function physicsOptions(params) {
  return { armsHitToys: params.get('armtoys') === '1' };
}

export function armOptions(params) {
  const armKnobs = params.has('collider') ? { collider: params.get('collider') } : {};
  armKnobs.muscle = params.get('muscle') === '0' ? 0 : 1;
  armKnobs.crowd = params.get('crowd') === '0' ? 0 : 1;
  return armKnobs;
}

export function rodOptions(params, { steady = false } = {}) {
  // See Shared-Solve-On-Notes.md.
  const rods = rodArms(params.get('rods')), couple = params.get('couple') !== '0';
  const rodKnobs = params.get('loads') !== '0' ? { toyPush: 'rod', gripLoad: true, seals: true, wrench: true } : {};
  // Startup-only: applied before first tick builds rest shapes.
  if (params.get('bends') === '0') rodKnobs.bendLimit = false;
  if (params.get('slide') === '0') rodKnobs.grip = 0;
  if (params.get('clear') === '0') rodKnobs.clear = false;
  if (params.get('gather') === '0') rodKnobs.gather = false;
  if (steady && params.get('steady') === '0') { rodKnobs.rootMaxN = 0; rodKnobs.rootMaxNm = 0; }
  return { rods, couple, rodKnobs, rodMode: params.get('rodmode') === 'shadow' ? 'shadow' : 'drive' };
}

export const ARM_SWITCHES = {
  keeptask: (c, p) => { c.arms.suckerKnobs.keepTask = p.get('keeptask') !== '0'; },
  blocked: (c, p) => { c.arms.blocked.knobs.on = p.get('blocked') !== '0'; },
  grabby: (c, p) => { if (p.get('grabby') === '0') c.arms.rodKnobs.grabby = false; },
  grace: (c, p) => { if (p.get('grace') === '0') c.arms.rodKnobs.grace = false; },
  peel: (c, p) => { if (p.get('peel') === '0') c.arms.rodKnobs.peel = false; },
  sealbirth: (c, p) => { if (p.get('sealbirth') === '0') c.arms.rodKnobs.sealBirth = false; },
  latch: (c, p) => { if (p.get('latch') === '0') c.arms.reflexes.latchKnobs.latch = false; },
  shiver: (c, p) => { if (p.get('shiver') === '0') c.arms.rodKnobs.restFollow = 0; },
  handramp: (c, p) => { if (p.get('handramp') === '0') c.arms.rodKnobs.handRamp = 0; },
  leaveramp: (c, p) => { if (p.get('leaveramp') === '0') c.arms.rodKnobs.leaveRamp = false; },
  slide: (c, p) => { if (p.get('slide') === '0' && c.loco) c.loco.knobs.feetCouple = false; },
  smallfix: (c, p) => { if (p.get('smallfix') === '0') c.arms.knobs.smallFix = false; },
  wrapfix: (c, p) => { if (p.get('wrapfix') === '0') { c.arms.knobs.wrapFeedback = true; c.arms.rodKnobs.relaxWraps = true; } },
  gatherride: (c, p) => { if (p.get('gatherride') === '0') c.arms.rodKnobs.gatherRide = false; },
};

export const ARM_SWITCH_INFO = {
  muscle: { group: 'sw-arms', label: 'Muscle-driven arms' },
  crowd: { group: 'sw-arms', label: 'Arms steer off each other' },
  keeptask: { group: 'sw-arms', label: 'A stray touch cannot end an arm\'s task' },
  blocked: { group: 'sw-arms', label: 'A blocked reach side-steps once' },
  couple: { group: 'sw-arms', label: 'Shared solve' },
  loads: { group: 'sw-arms', label: 'Rod loads: toy pushes, grip loads, seals, root wrench' },
  bends: { group: 'sw-arms', label: 'Bend limit', hint: 'Reload to apply the change before the first tick lays the rest shapes.' },
  clear: { group: 'sw-arms', label: 'Segment clearance and stretch cap', hint: 'Reload to apply the change before the first tick lays the rest shapes.' },
  gather: { group: 'sw-arms', label: 'Gathered rest', hint: 'Reload to apply the change before the first tick lays the rest shapes.' },
  gatherride: { group: 'sw-arms', label: 'A gathered arm rides through a gesture' },
  shiver: {
    group: 'sw-arms',
    label: 'Shiver fix: the rest shape follows slowly',
    state: (c) => !!c.arms.rodKnobs.restFollow,
    hint: 'Adjust Rest follow under Arms → Rest Shape and Limits.',
  },
  grabby: { group: 'sw-seals', label: 'Grabby seals', needs: 'loads' },
  grace: { group: 'sw-seals', label: 'Grip follows intent', needs: 'loads' },
  peel: { group: 'sw-seals', label: 'Seals peel', needs: 'grace' },
  sealbirth: { group: 'sw-seals', label: 'Strain counts from a seal\'s birth' },
  latch: { group: 'sw-seals', label: 'Stung-twice latch' },
  leaveramp: { group: 'sw-rest', label: 'Leave ramp' },
  handramp: {
    group: 'sw-rest',
    label: 'Hand-back ramp',
    state: (c) => !!c.arms.rodKnobs.handRamp,
    hint: 'Adjust Hand back over under Arms → Shared Solve.',
  },
  slide: {
    group: 'sw-rest',
    label: 'Floor slide fix',
    state: (c) => !!(c.arms.rodKnobs.grip || c.loco?.knobs.feetCouple),
    hint: 'Off turns off Floor grip and Turns on her feet.',
  },
  smallfix: {
    group: 'sw-move',
    label: 'Small fixes batch',
    hint: 'Off makes a grip back a toy out of rock at any speed, launches Toy thrown inside rock, and counts falls from any wall hold in Climb. The perch key can pick a spot she cannot land on, and her den digs wherever she rests.',
  },
  wrapfix: { group: 'sw-swim', label: 'Wraps keep their curl' },
  steady: { label: 'Steady rod load', row: false },
};
