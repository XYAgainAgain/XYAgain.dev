import { lerp } from './locomotion-core.js';
import { swimSpeed } from './loco-jet-core.js';
import { CONTACT_KNOBS, assistNeed, gapAhead, strokeWork, mantlePaid } from './contact-core.js';
import { TRAVEL_KNOBS } from './loco-travel-core.js';
import { PLANTED } from './loco-recruit.js';

/* Whether the crawl may pulse this tick: the shortfall a squeeze may cover (m/s), 0 for none, or null when it mustn't (off, held, righting,
   perching, threading a slot, another's breath hold, out of breath, calm and mantle-first, or steep with no haul). Sets the course and target speed. */
export function _assistNeed() {
  const k = this.knobs, E = this.pulseEngine, m = this.mantle, d = this.desire, as = this.assist;
  if (!E || !d || !(k.assist > 0) || !k.hybrid || !k.pulse || this.hold || !this._live || this.flipped || this.perching || this.arms.lead || this.modes.get('squeeze')?.active) return null;
  if (m.breathHold && m.breathHold !== E.hold) return null;
  const tr = this.wander?.travel, calm = !tr || tr.spell() === 'calm';
  if (E.debt.jetting || !(E.debt.debt < (tr?.knobs ?? TRAVEL_KNOBS).breathLimit)) return null;
  const pull = this.modes.get('pull'), steep = !!pull?.pullOn, D = steep ? this.d3 : this.dFlat, dir = as.dir;
  dir[0] = D[0]; dir[1] = D[1]; dir[2] = D[2];
  if (calm) {
    // Calm spells never jet mantle-first: a squeeze pushes her along her mantle axis that way.
    const ax = k.assistCalm > 0 ? m.mantleAxis(as.axis) : null;
    if (!ax || ax[0] * dir[0] + ax[1] * dir[1] + ax[2] * dir[2] >= k.assistMantle) return null;
  }
  const S = this.swimMode, cap = S ? (calm ? S.knobs.speedCalm : S.speedAt(tr.energy.value)) : swimSpeed(d.urgency, k);
  as.vT = Math.min(lerp(k.speedCalm, k.speedHurried, d.urgency), cap);
  // On a steep travel her pulls carry her and the climb holds her between them (a hang pins its stations): a squeeze joins a haul
  // and stops the tick it ends, mid-squeeze or not.
  if (steep && !(k.assistHaul && this._hauling(pull))) { as.why = null; return null; }
  // A gap is a floor crawl's: a steep course reaches open water whenever it rises toward a wall.
  const dist = this.arms.sdf?.distance, gap = !steep && !!dist && gapAhead(this.c, dir, dist, k.assistAhead, (this.contact?.knobs ?? CONTACT_KNOBS).snap, as.n3);
  const need = assistNeed(this.stall.ema, as.vT, this.phase, gap, steep, k);
  as.why = !(need > 0) ? null : this.phase >= 1 ? 'stall' : gap ? 'gap' : 'climb';
  return need;
}

export function _hauling(pull) {
  for (let a = 0; a < this.n; a++) if (this.role[a] === PLANTED && this.strokeMode[a] === pull) return true;
  return false;
}

/* The mantle covers what the arms don't: after assistWait of shortfall, a spell of squeezes along her travel, each sized as it
   begins; the spell ends once a squeeze plans nothing, at once when it mustn't run. Her heading and dome are the crawl's. */
export function _assistTick(dt) {
  const as = this.assist, E = this.pulseEngine;
  if (!E || !(this.knobs.assist > 0)) return this._assistEnd('off');
  const need = this._assistNeed(), tipped = as.read && as.moved !== this.mantle.moved;
  this._massVel(dt);
  // A Tip is no motion of hers: a spell under way ends with it.
  if (tipped) this._assistEnd('moved');
  if (!as.on) {
    as.wait = need > 0 ? as.wait + dt : 0;
    if (!(as.wait >= this.knobs.assistWait)) return;
    E.startAssist();
    as.on = true; as.wait = 0;
    const S = as.stats;
    S.spells++; S.firstT ??= this.time;
    as.sqE = 0; as.armE = 0; as.paid = 0;
  }
  if (need === null) return this._assistEnd('gate');
  const k = this.knobs, m = this.mantle, S = as.stats, dir = as.dir, v = as.v;
  E.need = need; E.capV = as.vT;
  E.readPosture(dir, v, Math.hypot(v[0], v[1], v[2]), m.mantleAxis(as.axis));
  const n0 = E.clock.squeezes, a = E.assist(dt, this.time, v, as.vT, dir);
  S.ticks++; if (as.why) S.why[as.why] += dt;
  if (E.clock.squeezes !== n0 && E.clock.dv > 0) { S.squeezes++; S.dv += E.clock.dv; S.firstSqT ??= this.time; }
  if (a > 0) {
    const n = m.shell.count, A = as.acc ??= new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { A[i * 3] = dir[0] * a; A[i * 3 + 1] = dir[1] * a; A[i * 3 + 2] = dir[2] * a; }
    m.addAccel(A, { neutral: false });
    S.pushT += dt;
  }
  // Breath pays for the mantle's share of the meters she makes along her travel, at the swim's price; the planted strokes pay the rest.
  const on = as.on8, f = 1 - Math.exp(-dt);
  for (let i = 0; i < this.n; i++) on[i] = this.role[i] === PLANTED ? 1 : 0;
  as.sqE += (a - as.sqE) * f; as.armE += ((m.armForces ? strokeWork(m.armForces, on, dir, m.knobs.mass) : 0) - as.armE) * f;
  as.paid = as.sqE > 0 ? mantlePaid(as.sqE, as.armE) : 0;
  E.debt.add(Math.max(0, v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]) * dt * as.paid, k.swimDebt);
  if (!(need > 0) && !(E.clock.dv > 0)) this._assistEnd('done');
}

/* Her mass centroid's velocity into assist.v, as the jet reads hers: her crown swings with every stroke. A tick she didn't live
   through (a hold, a rigid spell) or a Tip starts it over. */
export function _massVel(dt) {
  const as = this.assist, m = this.mantle, P = m.positions, w = m.vertexMass, o = m.origin, c = as.c;
  let M = 0, x = 0, y = 0, z = 0;
  for (let i = 0, n = m.shell.count; i < n; i++) { M += w[i]; x += w[i] * P[i * 3]; y += w[i] * P[i * 3 + 1]; z += w[i] * P[i * 3 + 2]; }
  x = x / M + o[0]; y = y / M + o[1]; z = z / M + o[2];
  const fresh = as.read && as.moved === m.moved && Math.abs(this.time - dt - as.tick) < 1e-6;
  as.v[0] = fresh ? (x - c[0]) / dt : 0; as.v[1] = fresh ? (y - c[1]) / dt : 0; as.v[2] = fresh ? (z - c[2]) / dt : 0;
  c[0] = x; c[1] = y; c[2] = z;
  as.read = true; as.moved = m.moved; as.tick = this.time;
}

export function _assistEnd(why) {
  const as = this.assist;
  if (!as?.on) { if (as) as.wait = 0; return; }
  as.on = false; as.wait = 0; as.why = null;
  as.stats.ends[why] = (as.stats.ends[why] ?? 0) + 1;
  this.pulseEngine?.endAssist();
}
