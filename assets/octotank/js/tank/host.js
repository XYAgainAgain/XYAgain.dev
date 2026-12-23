import { describe, Packer } from './snapshot-core.js';
import { Desk } from '../diag/desk.js';
import { isRunning, runScenario } from '../diag/scenarios.js';
import { clickDispatch } from '../amira/locomotion/loco-click.js';

/* The simulation's end of the link. Everything in and out is plain data, so it runs the same on either thread.
   Each message needs a separate task: a scenario waiting on a tick has to act before the next one runs. */
export class Host {
  /* `emit(message, transfer)` answers the page. */
  constructor({ sim, post, said = [], switchInfo, benchSwitchInfo, extra }, emit) {
    const { ctx } = sim;
    this.sim = sim; this.ctx = ctx; this.emit = emit;
    this.said = said; this.done = []; this.dead = false;
    this.desk = new Desk(sim, { switchInfo, benchSwitchInfo, extra, say: sim.switched.say });
    this.packer = new Packer(sim);
    post.add(() => this.desk.track());
    Object.assign(ctx.commands.work, {
      click: (c) => this._click(c),
      // 2.5 m/s stays below the arm reset threshold of 5 cm/tick.
      drag: ({ point }) => ctx.bench.mount.glide(...point, 2.5),
      control: (c) => { c.value = this.desk.work(c); },
      scenario: (c) => this._scenario(c),
    });
    ctx.commands.done = (command) => this.done.push(command);
  }

  opening() { return { tank: describe(this.sim), desk: this.desk.opening() }; }

  receive(m) {
    if (this.dead) return;
    const { commands, phys } = this.ctx;
    try {
      for (const c of m.commands ?? []) commands.send(c);
      if (m.type === 'step') { phys.fixedStep(this.sim.preTick); this._answer('stepped', m); }
      else if (m.type === 'edit') this._answer('edited', m);
      else if (m.type === 'pause') commands.pause(m.on);
      else if (m.type === 'look') this.emit({ type: 'seen', answers: true, seen: this.desk.look(m.want), changes: this.desk.changes(), said: this.said.splice(0) });
    } catch (err) {
      this.dead = true;
      console.error('Tank: the simulation failed', err);
      this.emit({ type: 'failed', error: err.message });
    }
  }

  // A tick's picture, the commands it ran, and what they changed and said go together, so the page never shows one without the others.
  _answer(type, { spare, picture = false }) {
    const { message, transfer } = this.packer.pack(spare), done = this.done.splice(0);
    this.emit({ type, answers: true, picture, snapshot: message, done, said: this.said.splice(0), changes: done.length ? this.desk.changes() : null }, transfer);
  }

  // A scenario or a switch may have run since the click was aimed.
  _click({ point, shift }) {
    const { bench, loco } = this.ctx, { say } = this.sim.switched;
    if (isRunning() || (!bench && !loco?.knobs.enabled)) return;
    if (bench) { bench.reachTo(point); say(`reaching to ${point.map((v) => v.toFixed(2)).join(', ')}`); }
    else say(clickDispatch(loco, point, { shift }).msg);
  }

  _scenario({ name, options, token }) {
    const end = (out) => this.emit({ type: 'finished', token, ...out, changes: this.desk.changes() });
    runScenario(name, this.ctx, options).then((result) => end({ result }), (err) => end({ error: err.message }));
  }
}
