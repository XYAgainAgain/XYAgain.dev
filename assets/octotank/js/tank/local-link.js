import { startSim } from './start.js';
import { Host } from './host.js';
import { simTank } from '../diag/debug.js';

// MessageChannel tasks skip setTimeout's 4 ms floor.
function tasks() {
  const { port1, port2 } = new MessageChannel(), queue = [];
  port1.onmessage = () => queue.shift()();
  return (run) => { queue.push(run); port2.postMessage(null); };
}

/* The simulation on this thread, spoken to only in copied messages, as a worker would be. */
export class LocalLink {
  /* `started` is what startSim returns, and `later(run)` runs a function in a later task. */
  constructor(started, later = tasks()) {
    this.later = later;
    this.hear = null;
    this.host = new Host(started, (m, transfer = []) => this.hear?.(structuredClone(m, { transfer })));
    this.opening = structuredClone(this.host.opening());
  }

  send(m, transfer = []) {
    const copy = structuredClone(m, { transfer });
    this.later(() => this.host.receive(copy));
  }
}

/* `tank` holds the console's handles on the simulation, which only a shared thread can offer. */
export async function openLocal({ bench, twin, ...start }) {
  const buildBench = bench ? (await import('../diag/bench-build.js')).buildBench : null;
  const started = await startSim({ ...start, buildBench: buildBench && ((parts) => buildBench({ ...parts, twin })) }), link = new LocalLink(started);
  return Object.assign(link, { tank: simTank(started.sim), rock: started.sim.W.rockwork?.field ?? null, bench: started.sim.ctx.bench ?? null });
}
