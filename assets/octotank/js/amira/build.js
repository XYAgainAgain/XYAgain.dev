import { Mantle } from './body/mantle.js';
import { Arms } from './arms/arms.js';
import { Pose } from './body/pose.js';
import { Attention } from './attention.js';
import { Locomotion } from './locomotion/locomotion.js';
import { Wander } from './locomotion/loco-wander.js';
import { Carry } from './locomotion/loco-carry.js';
import { installRight } from './locomotion/loco-right.js';
import { installClimb } from './locomotion/loco-climb.js';
import { installSqueeze } from './locomotion/loco-squeeze.js';
import { installJet } from './locomotion/loco-jet.js';
import { installFew } from './locomotion/loco-few.js';
import { Den } from './locomotion/loco-den.js';
import { BrainHost } from './brain/brain-host.js';
import { BODY_SWITCHES, BODY_SWITCH_INFO } from './body/body-options.js';
import { rodOptions, ARM_SWITCHES, ARM_SWITCH_INFO } from './arms/arm-options.js';
import { locoOptions, denKnobs, LOCO_SWITCHES, LOCO_SWITCH_INFO } from './locomotion/loco-options.js';
import { namePerches, SWIM_SWITCHES, SWIM_SWITCH_INFO } from './locomotion/swim-options.js';
import { brainOn, brainKnobs, attentionKnobs, BRAIN_SWITCHES, BRAIN_SWITCH_INFO } from './brain/brain-options.js';
import { WORLD_SWITCHES, WORLD_SWITCH_INFO } from '../tank/world-options.js';
import { VIEW_SWITCH_INFO } from '../diag/view-options.js';

export function buildAmira({ phys, W, params, seed, level, drive, mantleKnobs, armKnobs, steady = true }) {
  const { sand, start, toys } = W;
  const mantle = new Mantle(phys, { n: level, origin: start, drive, knobs: mantleKnobs });
  const { rods, couple, rodKnobs, rodMode } = rodOptions(params, { steady });
  const arms = new Arms(phys, mantle, armKnobs, { seed, rods, rodKnobs, rodMode, couple });
  const { locoOn, knobs } = locoOptions(params);
  const pose = new Pose(mantle, start, {}, { seed, rigid: !locoOn });
  pose.tick(0);
  const attention = new Attention(pose, arms, toys, { seed, knobs: attentionKnobs(params) });
  const loco = new Locomotion({ mantle, arms, pose, attention, toys }, { seed, knobs });
  loco.wander = new Wander(loco, { toys, attention, seed, ...W.wander });
  const carry = new Carry({ mantle, arms, loco });
  installClimb(loco);
  installSqueeze(loco, { apertures: W.apertures });
  const jet = installJet(loco, { seed });
  installFew(loco, { carry });
  installRight(loco);
  const den = sand ? new Den({ loco, mantle, arms, sand, jet }, { knobs: denKnobs(params) }) : null;
  // Records read loco roles; Arms stays decoupled.
  arms.records.setLoco(loco);
  return { mantle, arms, pose, attention, loco, carry, jet, den };
}

export function buildBrain({ arms, attention, pose, mantle, loco, den, jet, W }, { seed, params, epoch }) {
  return brainOn(params) ? new BrainHost({ arms, attention, pose, mantle, loco, den, jet, toys: W.toys, rock: W.rockwork?.field ?? null, light: W.light, layout: W.layout, site: W.start }, { seed, epoch, knobs: brainKnobs(params) }) : null;
}

const startup = (view) => ['keeptask', 'blocked', 'glide', 'grabby', 'grace', 'peel', 'sealbirth', 'latch', 'firm', 'recruit', 'shiver', 'handramp', 'leaveramp',
  'twitch', 'slide', 'stance', 'gripbrace', 'restride', 'restbrace', 'stanceyield', 'rest', 'restleave', 'travel', 'hop', 'tunnel', 'rightfix',
  'swim', namePerches, ...view, 'fastroute', 'pulse', 'swimarms', 'armpump', 'pulselift', 'holdstation', 'hover', 'armvary', 'pumpcurl', 'proxvary',
  'swimease', 'smallfix', 'land', 'tightpace', 'gesture', 'restcalm', 'restdrape', 'hybrid', 'swimtouch', 'assist', 'onetrip', 'pushoff', 'pushden',
  'perch', 'perchleave', 'wrapfix', 'perchfoot', 'perchclose', 'gatherride', 'climbspan', 'climbhold', 'climbrelease', 'calm'];

export function startBrain(c, parts, { seed, params, epoch, bench, view = [] }) {
  applySwitches(c, params, startup(view));
  c.brain = bench ? null : buildBrain({ ...c, ...parts }, { seed, params, epoch });
  applySwitches(c, params, ['go', 'playfix']);
  return c.brain;
}

export const SWITCHES = { ...BODY_SWITCHES, ...ARM_SWITCHES, ...LOCO_SWITCHES, ...SWIM_SWITCHES, ...BRAIN_SWITCHES, ...WORLD_SWITCHES };

export const SWITCH_INFO = {
  ...BODY_SWITCH_INFO, ...ARM_SWITCH_INFO, ...LOCO_SWITCH_INFO, ...SWIM_SWITCH_INFO, ...BRAIN_SWITCH_INFO, ...WORLD_SWITCH_INFO, ...VIEW_SWITCH_INFO,
};

export function applySwitches(c, params, order) {
  for (const s of order) (typeof s === 'function' ? s : SWITCHES[s])(c, params);
}
