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
  // Its intent chain keeps every finishing pass, as the twin check's twin does; the twin check closes both rod-to-intent channels.
  arms = new Arms(phys, mantle, armKnobs, { seed, indices: [index], rods, rodKnobs: { ...(twin ? { hold: 'off', aim: false } : {}), toyPush: 'rod', gripLoad: true, seals: true, grabby: params.get('grabby') === '1', grace: params.get('grace') === '1', peel: params.get('peel') !== '0', bendLimit: params.get('bends') === '1', grip: params.get('slide') === '1' ? ROD_ARM_KNOBS.grip : 0, ...(params.get('shiver') === '1' ? {} : { restFollow: 0 }), ...(params.get('clear') === '0' ? { clear: false } : {}), gather: params.get('gather') === '1', intentRounds: 0 }, bodyMass: benchBodyMass(1040) });
  arms.travelling = params.get('slide') === '1';
  bench = new Bench({ arms, mount: mantle, phys, seed, toys, rocks, twin });
  return { mantle, arms, bench };
}
