export function benchOptions(params) {
  const benchOn = params.get('bench') === 'arm', twin = benchOn && params.get('twin') === '1';
  return { benchOn, twin };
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
  julia: { row: false, label: 'Julia' },
  rocklight: { row: false, label: 'Rock blocks light' },
  rocklook: { row: false, label: 'Basalt look on the rock' },
  thread: { row: false, label: 'Physics on a separate thread' },
};
