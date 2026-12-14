export const joltDebug = (params) => params.get('joltdebug') === '1';
export const wantWebGL = (params, firefox) => params.get('gl') === '1' || (firefox && params.get('gl') !== '0');
export const legacyPaneOn = (params) => params.get('pane') === 'legacy';

export function sandLook(sand, params, legacy) {
  sand.knobs.triplanar = params.get('triplanar') === '0' ? 'off' : params.get('triplanar') === 'walls' ? 'walls' : 'on';
  if (legacy) sand.knobs.roughFloor = 0;
}

export const sandTexture = (params) => ([256, 512, 1024].includes(+params.get('sandtex')) ? +params.get('sandtex') : 1024);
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
