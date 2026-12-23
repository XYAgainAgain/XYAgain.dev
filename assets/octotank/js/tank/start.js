import { loadJolt } from './physics.js';
import { buildSim } from './sim.js';
import { SWITCH_INFO } from '../amira/build.js';
import { bodyOptions, mantleOptions } from '../amira/body/body-options.js';
import { adoptShell, sharedShell } from '../amira/body/mantle-core.js';
import { playFixControl } from '../amira/brain/brain-options.js';
import { BENCH_SWITCH_INFO } from '../diag/bench-options.js';
import { joltDebug, showStatus } from '../diag/view-options.js';

// Building her shell takes half a second, and only its shape settings can change it.
const bakedShell = () => fetch(new URL('../../models/amira/shell.json', import.meta.url)).then((r) => (r.ok ? r.text() : null), () => null);

/* Builds the simulation on whichever thread calls this. `rest(share)` runs between the long parts, so a page can draw. */
export async function startSim({ query, seed, epoch, world, buildBench = null, rest = async () => {} }) {
  const params = new URLSearchParams(query), post = new Set(), said = [], shellP = buildBench ? null : bakedShell(), Jolt = await loadJolt({ debug: joltDebug(params) });
  await rest(0.1);
  // The world and her body both need the shell; getting it here splits a long freeze in two.
  if (await shellP) adoptShell(await shellP);
  if (!buildBench) sharedShell(bodyOptions(params).level, mantleOptions(params));
  await rest(0.2);
  const sim = await buildSim({ Jolt, params, seed, epoch, world, post, buildBench, say: (text) => said.push(text), view: [showStatus], built: () => rest(0.3) });
  const extra = sim.ctx.brain ? [['brain-controls', playFixControl(sim.switched)]] : [];
  return { sim, post, said, switchInfo: SWITCH_INFO, benchSwitchInfo: BENCH_SWITCH_INFO, extra };
}
