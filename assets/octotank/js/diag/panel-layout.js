/* Group tuples are [section id, display title, open by default]. */

const ARMS = { id: 'arms', title: 'Arms', readout: ['arms', 'events', 'muscles', 'rods', 'sucker-lines', 'suckers', 'tasted'], groups: [
  ['rod', 'Rods', false], ['aim', 'Reach and Aim', false], ['shared', 'Shared Solve', false], ['grip', 'Grip and Seals', false],
  ['peel', 'Peel and Drag', false], ['rod-rest', 'Rest Shape and Limits', false], ['floor', 'Floor Grip', false],
  ['suckers', 'Suckers and Latch', false], ['rod-debug', 'Rod Debug', false],
] };
const TANK = { id: 'tank', title: 'Tank', readout: ['water', 'snails', 'physics', 'script'], groups: [
  ['julia', 'Julia', true], ['sand', 'Sand', false], ['rock-look', 'Rock Look', false], ['rock-light', 'Rock Light', false], ['lights', 'Lights', false], ['shadows', 'Contact Shadows', false], ['water-look', 'Water and Glass', false],
] };
const VIEW = { id: 'view', title: 'View', readout: ['render', 'physics', 'script'], groups: [
  ['show', 'Show and Hide', true], ['camera', 'Camera', false],
] };
const SHARED_SWITCHES = [['sw-world', 'World', false], ['sw-view', 'View and Drawing', false], ['sw-setup', 'Setup', false]];

export const TANK_TABS = [
  { id: 'amira', title: 'Amira', readout: ['body', 'heading', 'attend', 'gait', 'assign', 'go', 'snails'], groups: [
    ['sim', 'Sim', true], ['poke', 'Poke Her', true], ['scenarios', 'Scenarios', true], ['checks', 'Checks', false],
  ] },
  { id: 'brain', title: 'Brain', readout: ['brain'], groups: [
    ['brain-why', 'Why Chain', true], ['brain-meters', 'Meters & Mood', true], ['brain-opinions', 'Opinions & Collection', false],
    ['brain-history', 'Recent Switches', false], ['brain-controls', 'Controls', false],
  ] },
  { id: 'switches', title: 'Switches', readout: [], switches: true, groups: [
    ['sw-brain', 'Brain', false], ['sw-move', 'Getting Around', false], ['sw-rest', 'Rest and Stance', false],
    ['sw-swim', 'Swim, Jet, and Perch', false], ['sw-arms', 'Arms', false], ['sw-seals', 'Seals and Suckers', false],
    ['sw-body', 'Body', false], ['sw-parked', 'Parked', false], ...SHARED_SWITCHES,
  ] },
  { id: 'move', title: 'Movement', readout: ['gait', 'assign', 'go'], groups: [
    ['body', 'Body and Water Drag', false], ['righting', 'Righting', false], ['recruit', 'Recruiting and Breaks', false],
    ['strokes', 'Strokes and Feet', false], ['stance', 'Stance', false], ['rest', 'Rest', false], ['den', 'Den', false],
    ['travel', 'Travel Chooser', false], ['hop', 'Hop', false], ['jet', 'Jet and Pulse', false], ['swim', 'Swim', false],
    ['swim-arms', 'Swim Arms', false], ['perch', 'Perch', false], ['push', 'Push-off', false], ['parked', 'Parked', false],
  ] },
  ARMS, TANK, VIEW,
];

export const BENCH_TABS = [
  { id: 'bench', title: 'Bench', readout: ['render', 'bench-physics', 'bench', 'muscles', 'arm', 'bench-events', 'bench-suckers'], groups: [
    ['sim', 'Sim', true], ['mount', 'Mount', true], ['poke', 'Poke the Arm', false], ['scenarios', 'Scenarios', true], ['checks', 'Checks', false],
  ] },
  { id: 'switches', title: 'Switches', readout: [], switches: true, groups: [['sw-bench', 'Bench', false], ...SHARED_SWITCHES] },
  ARMS, TANK, VIEW,
];
