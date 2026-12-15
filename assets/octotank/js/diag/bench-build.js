import { Arms } from '../amira/arms/arms.js';
import { ROD_ARM_KNOBS } from '../amira/arms/arm-rod.js';
import { Mount, Bench, BENCH_KNOBS, benchBodyMass } from './bench.js';

export function benchOptions(params) {
  const benchOn = params.get('bench') === 'arm', twin = benchOn && params.get('twin') === '1';
  return { benchOn, twin };
}

export function buildBench({ params, phys, armKnobs, seed, toys, rocks, twin }) {
  let mantle, arms, bench;
  mantle = new Mount({ ...BENCH_KNOBS });
  const index = mantle.k.index, rods = params.get('rod') === '0' ? [] : [index];
  // Twin comparisons keep all intent finish passes and disable rod feedback.
  arms = new Arms(phys, mantle, armKnobs, { seed, indices: [index], rods, rodKnobs: { ...(twin ? { hold: 'off', aim: false } : {}), toyPush: 'rod', gripLoad: true, seals: true, grabby: params.get('grabby') === '1', grace: params.get('grace') === '1', peel: params.get('peel') !== '0', bendLimit: params.get('bends') === '1', grip: params.get('slide') === '1' ? ROD_ARM_KNOBS.grip : 0, ...(params.get('shiver') === '1' ? {} : { restFollow: 0 }), ...(params.get('clear') === '0' ? { clear: false } : {}), gather: params.get('gather') === '1', intentRounds: 0 }, bodyMass: benchBodyMass(1040) });
  arms.travelling = params.get('slide') === '1';
  bench = new Bench({ arms, mount: mantle, phys, seed, toys, rocks, twin });
  return { mantle, arms, bench };
}

export const BENCH_SWITCH_INFO = {
  rod: { group: 'sw-bench', label: 'The bench arm is a rod' },
  twin: { group: 'sw-bench', label: 'Twin check', on: '1' },
  grabby: { group: 'sw-bench', label: 'Grabby seals', on: '1' },
  grace: { group: 'sw-bench', label: 'Grip follows intent', on: '1' },
  peel: { group: 'sw-bench', label: 'Seals peel', needs: 'grace' },
  bends: { group: 'sw-bench', label: 'Bend limit', on: '1' },
  slide: { group: 'sw-bench', label: 'Floor slide fix', on: '1', state: (c) => !!c.arms.rodKnobs.grip },
  shiver: { group: 'sw-bench', label: 'Shiver fix: the rest shape follows slowly', on: '1', state: (c) => !!c.arms.rodKnobs.restFollow },
  clear: { group: 'sw-bench', label: 'Segment clearance and stretch cap' },
  gather: { group: 'sw-bench', label: 'Gathered rest', on: '1' },
  world: { row: false, label: 'World' },
  rock: { row: false, label: 'Rock collider' },
  toyden: { row: false, label: 'Toys start in her den' },
  snails: { row: false, label: 'Snails' },
  snailmove: { row: false, label: 'Snail body motion' },
  snaillook: { row: false, label: 'Snail look' },
};
