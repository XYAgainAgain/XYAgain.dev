import { drainControls } from './sections.js';
import { simControls } from './sim-controls.js';
import { Readouts } from './readouts.js';
import { RodDiag } from './rod-diag.js';
import { SuckerDiag } from './sucker-diag.js';
import { BrainReadout } from './brain-readout.js';
import { list, isRunning } from './scenarios.js';
import './lip-scenario.js';

const same = (a, b) => a.label === b.label && a.on === b.on && a.at === b.at && a.status === b.status;
const read = (a) => ({ label: a.label(), on: a.on ? !!a.on() : null, at: (a.type === 'range' ? a.get() : a.value?.()) ?? null, status: a.status?.() ?? null });

/* The simulation's controls, scenarios, and text as plain data, for a panel on either thread. Ids are indexes into `actions`. */
export class Desk {
  constructor({ ctx, switched }, { switchInfo = {}, benchSwitchInfo = {}, extra = [], say = () => {} } = {}) {
    const { arms, loco, brain, bench } = ctx;
    this.ctx = ctx;
    this.switched = switched;
    const queued = [...drainControls(), ...extra];
    if (!bench && arms._anyRod) ctx.rods = new RodDiag(arms);
    if (!bench) ctx.suckers = new SuckerDiag(arms, { loco });
    this.brain = brain ? new BrainReadout(ctx) : null;
    this.readouts = new Readouts(ctx);
    this.info = { switchInfo, benchSwitchInfo };
    this.actions = [...simControls(ctx, say), ...queued, ...drainControls()].map(([section, a]) => { a.name ??= a.label(); a.section = section; return a; });
    this.sent = this.actions.map(read);
    this.sentRows = this._rows();
    this.sentRunning = isRunning();
    this.sentDrive = ctx.mantle.drive;
  }

  // Reload-only switch rows show what the simulation settled on too.
  _rows() {
    const out = {};
    for (const info of Object.values(this.info)) {
      for (const [key, i] of Object.entries(info)) if (i.state) { try { out[key] = !!i.state(this.switched); } catch { /* not in this world */ } }
    }
    return out;
  }

  opening() {
    const { ctx } = this, { bench, mantle } = ctx;
    const plain = (info) => Object.fromEntries(Object.entries(info).map(([key, { state, ...rest }]) => [key, rest]));
    return {
      about: { world: ctx.world, verts: mantle.shell.count, bench: bench ? bench.index : null, scenarios: !!(ctx.loco || bench), brain: !!this.brain, rods: !!ctx.rods },
      switchInfo: plain(this.info.switchInfo), benchSwitchInfo: plain(this.info.benchSwitchInfo),
      controls: this.actions.map((a) => ({
        section: a.section, name: a.name, key: a.key, type: a.type, values: a.values, switch: a.switch, row: a.row, rowLabel: a.rowLabel, hint: a.hint,
        disabled: !!a.disabled, can: { on: !!a.on, value: !!a.value, pick: !!a.pick, status: !!a.status },
      })),
      states: this.sent, rows: this.sentRows, running: this.sentRunning, drive: this.sentDrive,
      scenarios: list().map(({ name, label, key, bench: onBench, world, run }) => ({ name, label, key, bench: !!onBench, world, run: !!run })),
    };
  }

  /* Call once per tick. */
  track() { this.readouts.track(); }

  /* Works one control and returns the value the log keeps. */
  work({ control, verb, value }) {
    const a = this.actions[control];
    if (verb === 'set') a.set(value);
    else if (verb === 'pick') a.pick(value);
    else if (verb !== 'turn' || !!a.on() !== value) a.run();
    return value ?? a.value?.() ?? a.on?.() ?? a.label();
  }

  /* What changed since the last call, or null. */
  changes() {
    const states = [], { drive } = this.ctx.mantle, running = isRunning(), rows = this._rows();
    this.actions.forEach((a, id) => {
      const now = read(a);
      if (!same(now, this.sent[id])) { this.sent[id] = now; states.push([id, now]); }
    });
    const moved = Object.keys(rows).some((k) => rows[k] !== this.sentRows[k]);
    if (!states.length && !moved && running === this.sentRunning && drive === this.sentDrive) return null;
    this.sentRows = rows; this.sentRunning = running; this.sentDrive = drive;
    return { states, rows, running, drive };
  }

  /* The readout lines and Brain snapshot that the panel asks for. */
  look({ lines = [], brain = false, dropped = 0 }) {
    if (!brain) this.brain?.track();
    return { lines: this.readouts.lines(lines, { dropped }), brain: brain && this.brain ? this.brain.snapshot() : null };
  }
}
