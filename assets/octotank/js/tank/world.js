import { buildTank, buildPanel, buildRocks, apertures, LAYOUT_KNOBS } from './layout.js';
import { loadRockwork, shippedRockwork } from './rockwork-core.js';
import { decodeRockLight, hashBytes } from './rock-light-core.js';
import { TankSand } from './sand.js';
import { buildToys, buildToysOn } from '../enrichment/toys.js';
import { Water } from '../water/buoyancy.js';
import { WATER_KNOBS } from '../water/buoyancy-core.js';
import { sharedShell, SHAPE_KNOBS } from '../amira/body/mantle-core.js';
import { Julia } from '../julia/julia.js';
import { fitZone } from '../amira/locomotion/loco-passage-core.js';
import { WORLDS, worldName, ROCK_COLLIDERS, rockCollider, toyOptions, sandOptions, layoutOptions, tunnelsOn, toysInDen, waterOn, wantJulia } from './world-options.js';

export { WORLDS, worldName, ROCK_COLLIDERS, rockCollider };

export const ROCK_CHUNKS = { size: 0, height: 0, pad: 3, bevel: 0.003 };
// m; open front sand clear of den
const TOY_SAND = { x: [-0.4, 0.95], z: [0.08, 0.47], top: 0.3 };

async function fetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.pathname ?? url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function loadLight(bytes, fieldP) {
  try {
    const light = await decodeRockLight(await bytes), field = await fieldP;
    if (light.rockHash !== hashBytes(new Uint8Array(field.codes.buffer))) throw new Error('rock-light.bin was baked from other rockwork');
    return light;
  } catch (err) {
    console.warn('Tank: no baked rock light, so she cannot tell light from dark.', err);
    return null;
  }
}

// `assets` = { rockwork: bytes, layout: object, light: bytes } skips fetch.
export async function loadLayout(assets = null, wantLight = false) {
  const fieldP = assets?.rockwork ? loadRockwork(assets.rockwork) : shippedRockwork();
  const bytes = !wantLight ? null : assets ? assets.light : fetchBytes(new URL('../../layout/rock-light.bin', import.meta.url));
  const lightP = bytes ? loadLight(bytes, fieldP) : null, field = await fieldP;
  const layout = assets?.layout ?? JSON.parse(new TextDecoder().decode(await fetchBytes(new URL('../../layout/tank-layout.json', import.meta.url))));
  return { field, layout, light: await lightP };
}

function shellExtent(level, mantleKnobs) {
  const shape = {};
  for (const key in SHAPE_KNOBS) shape[key] = mantleKnobs[key] ?? SHAPE_KNOBS[key];
  const P = sharedShell(level, shape).positions;
  let lowY = 0, reach = 0;
  for (let i = 0; i < P.length; i += 3) { lowY = Math.min(lowY, P[i + 1]); reach = Math.max(reach, Math.hypot(P[i], P[i + 1], P[i + 2])); }
  return { P, lowY, reach };
}

// Spawn at den center (1 cm over sand) or nearest clear radial offset.
function denSpawn(field, den, sand, ext) {
  const n = [0, 0, 0], floor = (x, z) => sand ? sand.field.sample(x, z) : 0;
  const clearance = (x, z) => {
    const y = floor(x, z) - ext.lowY + 0.01;
    let worst = Infinity;
    for (let i = 0; i < ext.P.length; i += 3) worst = Math.min(worst, field.distance(x + ext.P[i], y + ext.P[i + 1], z + ext.P[i + 2], n));
    return { p: [x, y, z], worst };
  };
  let best = clearance(den.center[0], den.center[2]);
  const b = den.bounds;
  for (let r = 0.02; best.worst < 0.01 && r <= 0.2; r += 0.02) {
    for (let a = 0; a < 12; a++) {
      const x = den.center[0] + r * Math.cos(a * Math.PI / 6), z = den.center[2] + r * Math.sin(a * Math.PI / 6);
      if (x < b.x[0] || x > b.x[1] || z < b.z[0] || z > b.z[1]) continue;
      const c = clearance(x, z);
      if (c.worst > best.worst) best = c;
    }
  }
  return best.p;
}

// Each enclosed bore in a squeeze zone contributes one route.
function fitPassages(world, field, layout) {
  const t = layout.tank ?? {}, size = t.size ?? [2, 1, 1], tank = { w: size[0], h: size[1], d: size[2] };
  for (const z of layout.zones ?? []) {
    if (!z.roles?.includes('squeeze')) continue;
    const { passages, notes } = fitZone((x, y, zz, out) => field.distance(x, y, zz, out), z, { tank, floor: t.substrate ?? 0.05 });
    world.passages.push(...passages);
    world.passageNotes.push(`${z.name}: ${passages.length} passage${passages.length === 1 ? '' : 's'}${notes.length ? `; ${notes.join('; ')}` : ''}`);
  }
}

export async function buildWorld(phys, { name = 'rockwork', params = new URLSearchParams(), seed = 1, level = 10, mantleKnobs = {}, assets = null, light: wantLight = false } = {}) {
  const walls = buildTank(phys);
  const { floaters, count } = toyOptions(params);
  const newSand = () => { const sandKnobs = sandOptions(params); return sandKnobs ? new TankSand(phys, sandKnobs) : null; };
  const world = { name, walls, panel: [], rocks: [], layoutKnobs: null, apertures: [], passages: [], passageNotes: [], wander: { rocks: [], panelX: null, panelT: null }, layout: null, rockwork: null, light: null };
  let waterKnobs = { floaters };
  if (name === 'divider') {
    const layoutKnobs = world.layoutKnobs = { ...LAYOUT_KNOBS };
    layoutOptions(params, layoutKnobs);
    world.panel = buildPanel(phys, layoutKnobs);
    world.rocks = buildRocks(phys);
    world.sand = newSand();
    world.start = [layoutKnobs.panelX - 0.42, layoutKnobs.gapY + 0.08, 0];
    const keepOut = [[-0.55, 0.05, -0.12, 0.09], [0.5, 0.05, 0.1, 0.1], [world.start[0], world.start[1], world.start[2], 0.1]];
    world.toys = buildToys(phys, seed, count, { keepOut, panelX: layoutKnobs.panelX, panelT: layoutKnobs.panelT, floaters });
    world.apertures = apertures(layoutKnobs);
    world.wander = { rocks: world.rocks, panelX: layoutKnobs.panelX, panelT: layoutKnobs.panelT };
  } else {
    const { field, layout, light } = await loadLayout(assets, wantLight);
    const entry = rockCollider(params) === 'chunks' ? phys.addMeshes(field.chunks(ROCK_CHUNKS), { friction: 0.7, field }) : phys.addMesh(field.mesh(), { friction: 0.7 });
    entry.tag = 'rock'; entry.taste = 'rock';
    world.layout = layout; world.light = light;
    if (tunnelsOn(params)) fitPassages(world, field, layout);
    world.rockwork = phys.rockwork = { entry, field, passages: world.passages, notes: world.passageNotes };
    for (const note of world.passageNotes) console.info(`Tank: squeeze zone ${note}`);
    world.sand = newSand();
    const den = layout.pieces.find((p) => p.name === 'Den hollow');
    if (!den) throw new Error('tank-layout.json: no "Den hollow" piece');
    const ext = shellExtent(level, mantleKnobs);
    world.start = denSpawn(field, den, world.sand, ext);
    const b = den.bounds, inDen = toysInDen(params);
    const band = inDen ? { x: [b.x[0], b.x[0] + (b.x[1] - b.x[0]) / 3], z: b.z, top: b.y[1] } : TOY_SAND;
    const keepOut = [[...world.start, ext.reach]];
    world.toys = buildToysOn(phys, seed, count, { field, band, den: inDen ? b : { x: band.x, y: [0, band.top], z: band.z }, keepOut, floor: (x, z) => (world.sand ? world.sand.field.sample(x, z) : 0), floaters });
    waterKnobs = { floaters, surfaceY: layout.tank?.water ?? WATER_KNOBS.surfaceY };
    if (wantJulia(params)) {
      const middle = (name) => layout.pieces.find((p) => p.name === name)?.center ?? null;
      world.julia = new Julia(phys, { rock: field, seed, waterline: waterKnobs.surfaceY, den: middle('Den mouth'), hide: middle('Hide') });
    }
  }
  world.water = phys.water = new Water(phys, world.toys, { enabled: waterOn(params), knobs: waterKnobs });
  return world;
}
