import { FIXED_DT, MAX_SUBSTEPS } from '../config.js';
import { tickAlpha } from './render-interp-core.js';

const EPS = 1e-9, SILENT = 10;   // s
const REVIEW = 600;   // ticks between looks at whether the reserve could be smaller

/* The page's clock. It orders ticks from the simulation, uses each one when it is due, and sends every command with the tick it belongs to. */
export class Pacer {
  /* `take(message)` gets every answer in the order it was sent. `most` caps how many ticks run ahead of the one on show. */
  constructor(link, { tick = 0, most = 2, take, failed = () => {} }) {
    this.link = link; this.take = take; this.failed = failed; this.most = most;
    // Each tick ahead delays a click by a tick, so the reserve grows only when a due tick is missing.
    this.ahead = 1; this.late = false; this.low = Infinity; this.reviewAt = tick + REVIEW;
    this.ordered = this.used = tick;
    this.acc = 0; this.dropped = 0;   // s
    this.paused = false; this.dead = false;
    this.inbox = []; this.commands = []; this.asked = []; this.spares = [];
    this.received = tick; this.owed = 0; this.silent = 0; this.broken = null;
    link.hear = (m) => this._hear(m);
  }

  get alpha() { return tickAlpha(this.acc, FIXED_DT); }

  /* Paused, a control applies to the tick on show. Anything else waits for the next tick nobody has ordered. */
  ask(command) {
    if (this.dead) return;
    if (this.paused && command.kind === 'control') this._send({ type: 'edit', commands: [command] });
    else this.commands.push(command);
  }

  look(want) { this._send({ type: 'look', want }); }

  /* Resolves once the latest tick, with every control asked so far, has been drawn, or once the tank has failed. */
  picture() { return new Promise((resolve) => { if (this.dead) { resolve(); return; } this.asked.push(resolve); this._send({ type: 'edit', commands: this._controls(), picture: true }); }); }

  shown() { this.asked.shift()?.(); }

  pause(on) {
    if (on === this.paused || this.dead) return;
    this.paused = on;
    this.link.send({ type: 'pause', on });
    if (!on) { this.acc = 0; this.late = false; return; }
    const now = this._controls();
    if (now.length) this._send({ type: 'edit', commands: now });
  }

  _controls() {
    const now = this.commands.filter((c) => c.kind === 'control');
    this.commands = this.commands.filter((c) => c.kind !== 'control');
    return now;
  }

  /* Moves the clock by `dt` s and uses what is due. `edited`: the tick on show changed. `picture`: call `shown` after drawing. */
  advance(dt) {
    const did = { edited: false, picture: false };
    if (this.owed && (this.silent += dt) > SILENT) this.broken ??= 'no answer';
    if (this.broken && !this.dead) this._fail();
    if (this.dead) return did;
    if (!this.paused) this.acc += dt;
    let ticks = 0;
    while (this.inbox.length) {
      const m = this.inbox[0];
      if (m.type === 'stepped') {
        if (ticks === MAX_SUBSTEPS || (!this.paused && this.acc + EPS < FIXED_DT)) break;
        ticks++; this.used++;
        this.acc = Math.max(0, this.acc - FIXED_DT);
      }
      this.inbox.shift();
      this.take(m);
      if (m.snapshot && this.spares.length <= this.ahead + 1) this.spares.push(m.snapshot.data.buffer);
      if (m.type === 'edited') did.edited = true;
      // Whoever asked wants this picture, not the tick after it.
      if (m.picture) { did.picture = true; break; }
    }
    if (!this.paused) this._reserve(ticks);
    // A pair of late ticks needs two ticks of time to be used together.
    const most = MAX_SUBSTEPS * FIXED_DT;
    if (this.acc > most) { this.dropped += this.acc - most; this.acc = most; }
    if (!this.paused) this._order();
    return did;
  }

  // Firefox's idle GC drops a worker's compiled code every 5 s, and the next two ticks take up to 45 ms, not 6.
  _reserve(ticks) {
    const left = this.received - this.used, late = !left && this.acc + EPS >= FIXED_DT;
    // One step for each stall, however many frames it lasts.
    if (late && !this.late) this.ahead = Math.min(this.most, this.ahead + 1);
    if (late || ticks) this.low = Math.min(this.low, left);
    this.late = late;
    if (this.used < this.reviewAt) return;
    if (this.ahead > 1 && this.low >= this.ahead / 2) this.ahead--;
    this.low = Infinity; this.reviewAt = this.used + REVIEW;
  }

  _order() { while (this.ordered - this.used < this.ahead) this._step(); }

  _step() { this.ordered++; this._send({ type: 'step', commands: this.commands.splice(0) }); }

  _send(m) {
    if (this.dead) return;
    if (m.type !== 'look') m.spare = this.spares.pop();
    this.owed++;
    try { this.link.send(m, m.spare ? [m.spare] : []); } catch (err) { this.broken ??= err.message; }
  }

  _hear(m) {
    if (this.dead) return;
    if (m.type === 'failed') { this.broken ??= m.error; return; }
    if (m.answers) { this.owed--; this.silent = 0; }
    if (m.type === 'stepped') this.received++;
    this.inbox.push(m);
  }

  _fail() {
    this.dead = true;
    this.inbox = []; this.commands = [];
    this.failed(this.broken);
    for (const resolve of this.asked.splice(0)) resolve();
  }
}
