/* The page's copy of the desk: stand-in controls that ask the simulation, then show its answer. */
export class DeskView {
  /* `ask(command)` sends one command to the simulation, and `look(want)` asks for the panel's text. */
  constructor(opening, { ask, look }) {
    Object.assign(this, opening);
    this.ask = ask;
    this.send = look;
    this.looking = null;
    this.actions = opening.controls.map((c, id) => this._standIn(c, id));
    this.runs = new Map(); this.over = null;
    this.token = 0;
  }

  _standIn(c, id) {
    const S = this.states, now = () => S[id], a = {
      ...c, id, waiting: 0, label: () => now().label,
      send: (verb, value) => { if (this.over) return; a.waiting++; this.ask({ kind: 'control', control: id, name: c.switch ?? c.name, verb, value, merge: c.type === 'range' ? `control ${id}` : null }); },
    };
    if (c.can.on) a.on = () => now().on;
    if (c.can.status) a.status = () => now().status;
    if (c.type === 'range') a.get = () => now().at;
    if (c.can.value) a.value = () => now().at;
    if (c.can.pick) a.pick = (v) => a.send('pick', v);
    return a;
  }

  /* Returns the stand-in that an applied command answers, or null. */
  settle({ kind, control, merged = 0 }) {
    const a = kind === 'control' ? this.actions[control] : null;
    if (a) a.waiting = Math.max(0, a.waiting - 1 - merged);
    return a;
  }

  /* One look is out at a time; the latest wish goes next. */
  look(want) {
    if (this.over) return;
    if (this.looking) { this.looking.next = want; return; }
    this.looking = { next: null };
    this.send(want);
  }

  /* True from the moment a scenario is asked for until it ends. */
  get busy() { return !!this.running || this.runs.size > 0; }

  /* Resolves with the scenario's result once the simulation has run it. */
  scenario(name, options = {}) {
    return new Promise((resolve, reject) => {
      if (this.over) throw new Error(this.over);
      // Options that can't be copied fail here, before a tick is ordered with them.
      structuredClone(options);
      const token = ++this.token;
      this.runs.set(token, { resolve, reject });
      this.ask({ kind: 'scenario', name, options, token });
    });
  }

  finished({ token, result, error }) {
    const run = this.runs.get(token);
    this.runs.delete(token);
    if (error) run?.reject(new Error(error)); else run?.resolve(result);
  }

  /* Takes any answer from the simulation and passes the panel its part. */
  hear(m, panel) {
    if (m.changes) this.update(m.changes);
    for (const command of m.done ?? []) { const a = this.settle(command); if (a) panel.acted(a); }
    if (m.type === 'seen') {
      const { next } = this.looking;
      this.looking = null;
      if (next) this.look(next);
      panel.answered(m.seen);
    }
    else if (m.type === 'finished') this.finished(m);
  }

  /* The simulation has stopped answering, so nothing waits on it any longer. */
  abandon(why) {
    this.over = why; this.looking = null; this.running = null;
    for (const a of this.actions) a.waiting = 0;
    for (const token of [...this.runs.keys()]) this.finished({ token, error: why });
  }

  update(changes) {
    if (!changes) return;
    for (const [id, state] of changes.states) this.states[id] = state;
    this.rows = changes.rows; this.running = changes.running; this.drive = changes.drive;
  }
}
