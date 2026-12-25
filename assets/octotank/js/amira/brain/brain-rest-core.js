/* States: 'awake' | 'curled' | 'half' | 'stirring' | 'quiet' | 'active'. */

export const SLEEP_OF = { awake: 'awake', curled: 'curled', half: 'half', stirring: 'half', quiet: 'full', active: 'full' };

export class RestLadder {
  constructor(T) {
    this.R = T.rest;
    this.state = 'awake';
    this.since = 0;
    this.calmSince = 0;
    this.lastWake = -Infinity;   // s, last full wake (brain sets birth time here)
    this.sleepStart = 0;
    this.night = false;
    this.nextActive = Infinity;
    this.extraDream = false;
    this.bumpUntil = -Infinity;
    this.rebound = false;
    this.woken = null;           // { at, strength, knock } on forced wake; brain clears
  }

  get sleep() { return SLEEP_OF[this.state]; }
  get asleep() { return this.state === 'quiet' || this.state === 'active'; }

  _to(state, now) { this.state = state; this.since = now; }

  thresholds(now) {
    const b = now < this.bumpUntil ? this.R.wakeBump : 0;
    return { quiet: this.R.wakeQuiet + b, active: this.R.wakeActive + b };
  }

  /* strength 0–1; knocks ignored during active sleep. */
  disturb(now, strength, knock = false) {
    this.calmSince = now;
    if (!this.asleep || !(strength > 0)) return false;
    const th = this.thresholds(now);
    if (this.state === 'active' ? knock || strength <= th.active : strength <= th.quiet) return false;
    if (this.state === 'quiet') this.extraDream = true;
    this.woken = { at: now, strength, knock };
    this._wake(now, true);
    return true;
  }

  /* A fright skips the slow stir out of half-sleep. */
  rouse(now) { if (!this.asleep && this.state !== 'awake') this._to('awake', now); }

  _wake(now, forced) {
    this._to('awake', now);
    this.lastWake = now;
    this.nextActive = Infinity;
    if (forced) { this.bumpUntil = now + this.R.bumpFor; this.rebound = true; }
  }

  /* ctx: { resting, willing, comfortOk, energy, redLine, hour (Eastern) }. */
  step(now, ctx) {
    const R = this.R, calm = now - this.calmSince;
    switch (this.state) {
      case 'awake':
        if (ctx.resting) this._to('curled', now);
        break;
      case 'curled':
        if (!ctx.resting) this._to('awake', now);
        else if (now - this.since >= R.curlToHalf && calm >= R.curlToHalf) this._to('half', now);
        break;
      case 'half':
        if (!ctx.resting) this._to('stirring', now);
        else if (now - this.since >= R.halfToFull && ctx.willing && ctx.comfortOk && calm >= R.calmFor
          && (now - this.lastWake >= R.awakeBetween || ctx.redLine)) this._sleep(now, ctx.hour);
        break;
      case 'stirring':
        if (ctx.resting) this._to('half', now);
        else if (now - this.since >= R.stir) this._to('awake', now);
        break;
      case 'quiet':
        if (now >= this.nextActive) { this._to('active', now); this.nextActive = now + R.active; }
        break;
      case 'active':
        if (now >= this.nextActive) {
          const longEnough = !this.night || now - this.sleepStart >= R.nightMin;
          if (ctx.energy >= R.wakeEnergy && longEnough) { this._wake(now, false); break; }
          this._to('quiet', now);
          this.nextActive = now + R.cycle - R.active;
        }
        break;
    }
    if (this.rebound && this.asleep) this.rebound = false;
    return this.state;
  }

  _sleep(now, hour) {
    this._to('quiet', now);
    this.sleepStart = now;
    this.night = hour >= this.R.nightFrom && hour < this.R.nightTo;
    this.nextActive = now + (this.extraDream ? 0 : this.R.quiet);
    this.extraDream = false;
  }

  restBoost(now) { return this.rebound && now - this.calmSince >= this.R.calmFor ? this.R.rebound : 1; }
}
