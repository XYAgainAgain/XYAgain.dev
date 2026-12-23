export const joltDebug = (params) => params.get('joltdebug') === '1';
export const wantWebGL = (params, faster) => params.get('gl') === '1' || (faster && params.get('gl') !== '0');
export const legacyPaneOn = (params) => params.get('pane') === 'legacy';

export function sandLook(sand, params, legacy) {
  sand.knobs.triplanar = params.get('triplanar') === '0' ? 'off' : params.get('triplanar') === 'walls' ? 'walls' : 'on';
  if (legacy) sand.knobs.roughFloor = 0;
}

export const sandTexture = (params) => ([256, 512, 1024].includes(+params.get('sandtex')) ? +params.get('sandtex') : 1024);
export const threadOn = (params) => params.get('thread') !== '0';
export const rockLightOn = (params) => params.get('rocklight') !== '0';
export const rockLookOn = (params) => params.get('rocklook') !== '0';
export const contactOn = (params) => params.get('contact') !== '0';
export const renderOff = (params) => params.get('render') === '0';
export const interpOn = (params) => params.get('interp') !== '0' && params.get('render') !== '0';
export const spanBlendOn = (params) => params.get('spanblend') !== '0';
export const actBlendOn = (params) => params.get('actblend') !== '0';
export const armGirth = (params) => (Number(params.get('girth')) > 0 ? { girth: +params.get('girth') } : {});
export const capsulesShown = (params) => params.get('capsules') === '1';
export const snailMove = (params) => params.get('snailmove') !== '0';
export const waterView = (params) => params.get('waterview') !== '0';

export function legibleEyes(bodyParts, params) {
  if (bodyParts && params.get('legible') === '0') bodyParts.knobs.noticeOpen = 0;
}

export function showStatus(c) {
  if (c.loco?.swimMode) c.loco.swimMode.say = c.say;
}

export const VIEW_SWITCH_INFO = {
  rocklight: { group: 'sw-view', label: 'Rock blocks light', hint: 'Off lets the lamp reach through the rock.' },
  rocklook: { group: 'sw-view', label: 'Basalt look on the rock' },
  contact: { group: 'sw-view', label: 'Contact shadow pass', hint: 'Off skips building the contact shadow pass.' },
  interp: { group: 'sw-view', label: 'Draw between ticks' },
  spanblend: { group: 'sw-view', label: 'Blend a two-tick frame', needs: 'interp' },
  actblend: { group: 'sw-view', label: 'A panel action keeps the blend' },
  waterview: { group: 'sw-view', label: 'Water look built at startup', hint: 'Off skips wave warm-up. The V key hides the water during a run.' },
  capsules: { group: 'sw-view', label: 'Arm capsules shown', on: '1' },
  triplanar: { group: 'sw-view', label: 'Sand mapping', pick: [['', 'On', 'on'], ['walls', 'Walls'], ['0', 'Off']] },
  pane: { group: 'sw-view', label: 'Look', pick: [['', 'Current', 'current'], ['legacy', 'Legacy']] },
  sandtex: { group: 'sw-view', label: 'Sand texture size', pick: [['', '1024', '1024'], ['512', '512'], ['256', '256']] },
  thread: { group: 'sw-setup', label: 'Physics on a separate thread' },
  gl: { group: 'sw-view', label: 'Renderer', pick: [['', 'Auto'], ['0', 'WebGPU'], ['1', 'WebGL2']] },
  girth: { group: 'sw-view', label: 'Arm girth', shown: true },
  bench: { group: 'sw-setup', label: 'Page', pick: [['', 'Her tank'], ['arm', 'Arm bench']] },
  rods: { group: 'sw-setup', label: 'Rod arms', pick: [['', 'All eight', 'all'], ['none', 'None']] },
  rodmode: { group: 'sw-setup', label: 'Rod mode', pick: [['', 'Drive', 'drive'], ['shadow', 'Shadow']] },
  collider: { group: 'sw-setup', label: 'Arm collider', pick: [['', 'Default'], ['jolt', 'Jolt']] },
  verts: { group: 'sw-setup', label: 'Mantle vertices', pick: [['', '500', '500'], ['300', '300'], ['150', '150']] },
  drive: { group: 'sw-setup', label: 'Drive', pick: [['', 'Force', 'force'], ['pin', 'Pin'], ['free', 'Free']] },
  joltdebug: { group: 'sw-setup', label: 'Jolt debug build', on: '1' },
  rod: { group: 'sw-setup', label: 'The bench arm is a rod', hint: 'Applies to the arm bench.' },
  twin: { group: 'sw-setup', label: 'Twin check', on: '1', hint: 'Applies to the arm bench.' },
  render: { label: 'Draw the tank', row: false },
};
