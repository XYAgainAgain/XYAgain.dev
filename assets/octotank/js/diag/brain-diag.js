import { METERS } from '../amira/brain/brain-tuning-core.js';

/* DOM nodes are built once in mount(); update() only patches their text and bar widths. */

const HISTORY_MAX = 8;
const LOW_METER = 0.35;

const METER_LABELS = {
  fullness: 'Fullness',
  stimulation: 'Stimulation',
  comfort: 'Comfort',
  energy: 'Energy',
  fun: 'Fun',
  expression: 'Expression',
};

const WHY_LABELS = {
  choose: 'chosen (top-three draw)',
  beaten: 'beaten by margin',
  lane: 'priority lane (urgent need or alarm)',
  gone: 'previous target gone',
  floor: 'holding (commitment floor)',
  holds: 'holding (leads rivals)',
  margin: 'holding (challenger building streak)',
  empty: 'no candidates',
};

const CHAIN_ROWS = [
  ['opportunity', 'Opportunity'],
  ['benefits', 'Known benefits'],
  ['pressure', 'Meter pressure'],
  ['tilt', 'Mood tilt'],
  ['score', 'Final score'],
  ['goal', 'Selected goal'],
  ['motive', 'Motive'],
  ['step', 'Physical step'],
  ['outcome', 'Outcome'],
  ['runnersUp', 'Runners-up'],
  ['why', 'Switch reason'],
];

const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const trim = (v, d = 3) => (Number.isFinite(v) ? String(+v.toFixed(d)) : '–');
const signed = (v, d = 2) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}` : '–');
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const whyText = (w) => (w == null ? '–' : WHY_LABELS[w] ?? String(w));

function dur(sec) {
  if (!Number.isFinite(sec)) return 'ongoing';
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

function formatClock(sec, brain) {
  if (!Number.isFinite(sec)) return '–';
  if (brain?.clock?.started && typeof brain.clock.wallAt === 'function') {
    const h = brain.clock.wallAt(sec)?.hour;
    if (Number.isFinite(h)) {
      const s = Math.floor((((h % 24) + 24) % 24) * 3600 + 1e-6);
      return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }
  }
  if (sec > 86400 * 365) {
    const d = new Date(sec * 1000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  }
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function benefitEntries(benefits) {
  if (!benefits || typeof benefits !== 'object') return [];
  const out = [];
  for (const [k, pair] of Object.entries(benefits)) {
    if (Array.isArray(pair) && (Number.isFinite(pair[0]) || Number.isFinite(pair[1]))) out.push([k, pair]);
  }
  return out;
}

const switchKey = (goal) => goal.id ?? `${goal.key ?? ''}|${goal.since ?? ''}`;

function formatStep(goMode, step, goal, act) {
  const parts = [];
  const acting = !!act?.knobs?.on;
  if (acting) parts.push(act.describe());
  // Under the coordinator, the travel choice shows only while one of its trips runs.
  const travel = !acting || !!act.trip || !!goMode?.queued;
  if (travel && goMode?.queued) {
    parts.push(`waiting: ${goMode.queued.why ?? 'looking'}${goMode.queued.h?.purpose ? ` (${goMode.queued.h.purpose})` : ''}`);
  } else if (travel && goMode?.last) {
    const R = goMode.last;
    const cands = Array.isArray(R.candidates) ? R.candidates : [];
    const ways = cands.map((c) => `${c.label ?? c.means} ${c.ok && c.cost != null ? c.cost : c.why ?? 'no'}`).join(' · ');
    const head = `${R.pick ?? 'none'}${R.purpose ? ` (${R.purpose})` : ''}`;
    parts.push(ways ? `${head} [${ways}]` : R.reason ? `${head}: ${R.reason}` : head);
  }
  if (step?.engaged && !acting) parts.push(`engaged: ${step.engaged}`);
  if (Number.isFinite(step?.crawl) && step.crawl > 0.01) parts.push(`crawl ${Math.round(step.crawl * 100)}%`);
  if (step?.displaying) parts.push('displaying');
  if (goal?.tier === 'held' && step?.released === false) parts.push('holding');
  return parts.length ? parts.join(' · ') : 'idle';
}

function formatOutcome(goal, goMode) {
  const parts = [];
  if (goal?.outcome && typeof goal.outcome === 'object') {
    for (const [k, v] of Object.entries(goal.outcome)) {
      if (Number.isFinite(v)) parts.push(`${k} ${trim(v, 2)}`);
    }
  }
  if (Number.isFinite(goal?.stimPaid) && goal.stimPaid > 0.001) parts.push(`stim +${trim(goal.stimPaid, 3)}`);
  if (goal?.failed > 0) parts.push(`failed ${goal.failed}`);
  const o = goMode?.last?.outcome;
  if (o) {
    if (o.arrived) parts.push(`arrived${o.perched ? ' (perched)' : ''}${Number.isFinite(o.t) ? ` in ${o.t.toFixed(1)} s` : ''}`);
    else if (o.failed) parts.push(`travel: ${o.failed}`);
  }
  return parts.length ? parts.join(' · ') : goal ? 'in progress' : '–';
}

function formatMoodlets(brain, nowT) {
  const raw = Array.isArray(brain?.reasons) ? brain.reasons : brain?.pile?.items ? [...brain.pile.items.values()] : [];
  if (!raw.length) return ['none'];
  const sorted = [...raw].sort((a, b) => (b.points ?? 0) - (a.points ?? 0)
    || String(a.reason ?? '').localeCompare(String(b.reason ?? ''))
    || String(a.source ?? '').localeCompare(String(b.source ?? '')));
  return sorted.map((m) => {
    const name = `${m.reason ?? '?'}${m.source ? ` (${m.source})` : ''}`;
    const pts = `${m.family ?? '?'} ${Number.isFinite(m.points) ? trim(m.points, 2) : '?'}`;
    const left = m.condition || !Number.isFinite(m.expires) ? 'ongoing' : Number.isFinite(nowT) ? dur(m.expires - nowT) : '–';
    return `${name} · ${pts} · ${left}`;
  });
}

function switchReason(goal, ex) {
  const bits = [whyText(goal.why ?? ex?.verdict)];
  if (Number.isFinite(goal.score)) bits.push(`score ${goal.score.toFixed(2)}`);
  return bits.join(' · ');
}

/* Every kind she has an opinion of, best first; with keep on, favorites marked, then her collection and where each piece is. */
function formatOpinions(brain, nowT, keep = true) {
  const K = brain?.know;
  if (!K?.kinds) return ['none yet'];
  const kinds = [...K.kinds.values()].filter((k) => k.encounters > 0).sort((a, b) => b.opinion - a.opinion || String(a.id).localeCompare(String(b.id)));
  const lines = kinds.map((k) => `${k.id}  ${signed(k.opinion)} after ${k.encounters}${keep && K.favorite?.(k.id) ? '  favorite' : ''}`);
  if (!lines.length) lines.push('none yet');
  lines.push(`baseline ${num(K.baseline)}`);
  const kept = keep ? [...(K.things?.values() ?? [])].filter((th) => th.kept && !th.gone) : [];
  for (const th of kept) {
    const out = Number.isFinite(th.strayAt) && Number.isFinite(nowT) ? `out ${dur(nowT - th.strayAt)}${th.strayNoticed ? ', noticed' : ''}` : 'at her den';
    lines.push(`kept ${th.id} (${th.kind}): ${out}`);
  }
  return lines;
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

export class BrainDiag {
  constructor(tank) {
    this.tank = tank;
    this.history = [];
    this._seenKey = null;
    this._dom = null;
  }

  /* Records a goal switch without touching the DOM; explain() runs only when the goal changes. */
  track() {
    const host = this.tank?.brain, brain = host?.brain;
    const g = host?.goal ?? brain?.goal ?? null;
    if (!g || switchKey(g) === this._seenKey) return;
    this._noteSwitch(g, typeof brain?.explain === 'function' ? brain.explain() : null, brain, host);
  }

  _noteSwitch(goal, ex, brain, host) {
    const key = switchKey(goal);
    if (key === this._seenKey) return;
    this._seenKey = key;
    const at = Number.isFinite(goal.since) ? goal.since : Number.isFinite(brain?.t) ? brain.t : host?.time;
    this.history.unshift({ time: formatClock(at, brain), goal: goal.motive ?? goal.key ?? goal.kind ?? 'goal', reason: switchReason(goal, ex) });
    if (this.history.length > HISTORY_MAX) this.history.length = HISTORY_MAX;
  }

  snapshot() {
    const host = this.tank?.brain ?? null, brain = host?.brain ?? null;
    const ex = typeof brain?.explain === 'function' ? (brain.explain() ?? {}) : {};
    const goal = ex.goal ?? host?.goal ?? brain?.goal ?? null;
    const ch = ex.chain ?? null, rel = ex.release ?? null;
    const nowT = Number.isFinite(brain?.t) ? brain.t : null;
    if (goal) this._noteSwitch(goal, ex, brain, host);

    const ents = benefitEntries(ch?.benefits);
    let benefits = '–';
    if (ents.length) {
      benefits = ents.map(([k, [u]]) => `${k} +${trim(u, 3)}`).join(', ');
      if (Number.isFinite(ch?.attraction) && ch.attraction > 0) benefits += ` · direct +${num(ch.attraction)}`;
    } else if (Number.isFinite(ch?.attraction) && ch.attraction > 0) {
      benefits = `none (direct attraction +${num(ch.attraction)})`;
    } else if (ch) {
      benefits = 'none';
    }
    const pressure = ents.length ? ents.map(([k, [, p]]) => `${k} ×${num(p)}`).join(', ') : ch ? 'none' : '–';
    const tilt = Number.isFinite(ch?.tilt) ? `×${num(ch.tilt)}${ex.mood?.threat ? ' (threat)' : ''}` : '–';

    const scoreVal = Number.isFinite(ch?.score) ? ch.score : Number.isFinite(goal?.score) ? goal.score : null;
    const mods = [];
    if (Number.isFinite(ch?.want) && ch.want > 0) mods.push(`want +${num(ch.want)}`);
    if (Number.isFinite(ch?.adjust) && Math.abs(ch.adjust - 1) > 0.004) mods.push(`adj ×${num(ch.adjust)}`);
    const score = scoreVal !== null ? `${num(scoreVal)}${mods.length ? ` (${mods.join(', ')})` : ''}` : '–';

    let goalText = 'none';
    if (goal) {
      const age = nowT !== null && Number.isFinite(goal.since) ? Math.max(0, Math.round(nowT - goal.since)) : null;
      const bits = [];
      if (goal.family) bits.push(goal.family);
      if (goal.tier) bits.push(goal.tier);
      if (age !== null) bits.push(dur(age));
      if (goal.nap) bits.push('nap');
      if (goal.phase === 'release') bits.push(`letting go${rel?.next ? ` → ${rel.next}` : ''}${rel?.overdue ? ' overdue' : ''}`);
      goalText = `${goal.key ?? goal.kind ?? 'goal'}${bits.length ? ` (${bits.join(', ')})` : ''}`;
    } else if (rel) {
      goalText = `letting go ${rel.key}${rel.next ? ` → ${rel.next}` : ''}${rel.overdue ? ' (overdue)' : ''}`;
    }

    const goMode = this.tank?.loco?.knobs?.go === false ? null : (this.tank?.loco?.goMode ?? null);
    const ru = Array.isArray(ex.runnersUp) ? ex.runnersUp.slice(0, 2) : [];
    const runnersUp = ru.length ? ru.map((r) => `${r.key ?? '?'} (${num(r.score)})`).join(' · ') : 'none';

    let why = '–';
    if (rel) {
      why = `releasing ${rel.key}${rel.next ? ` → ${rel.next}` : ''}${rel.urgent ? ' · urgent' : ''}${rel.overdue ? ' · overdue' : ''}`;
    } else {
      const curWhy = ex.verdict ?? null, startWhy = goal?.why ?? null;
      if (curWhy && startWhy && curWhy !== startWhy) why = `${whyText(curWhy)} · started: ${whyText(startWhy)}`;
      else if (curWhy || startWhy) why = whyText(curWhy ?? startWhy);
    }

    const srcMeters = host?.meters ?? brain?.meters ?? {};
    const meters = METERS.map((key) => {
      const v = srcMeters[key], ok = Number.isFinite(v);
      return { key, label: METER_LABELS[key] ?? key, value: ok ? clamp01(v) : null, text: ok ? v.toFixed(2) : '–', low: ok && v < LOW_METER };
    });

    const word = ex.word ?? brain?.word?.word ?? '–';
    const md = ex.mood;
    const mood = md && Number.isFinite(md.valence) && Number.isFinite(md.arousal) && Number.isFinite(md.dominance)
      ? `${word} (V ${signed(md.valence)} · A ${num(md.arousal)} · D ${signed(md.dominance)})${md.threat ? ' · threat' : ''}`
      : String(word);
    const rest = String(ex.rest ?? brain?.rest?.state ?? '–');
    const moodlets = formatMoodlets(brain, nowT);
    const opinions = formatOpinions(brain, nowT, host?.knobs?.keep !== false);
    const history = this.history.length ? this.history.map((h) => `${h.time}  ${h.goal} — ${h.reason}`) : ['none yet'];

    return {
      chain: {
        opportunity: ch?.opportunity ?? goal?.key ?? 'none',
        benefits,
        pressure,
        tilt,
        score,
        goal: goalText,
        motive: goal?.motive ?? ex.why ?? '–',
        step: formatStep(goMode, ex.step, goal, host?.act),
        outcome: formatOutcome(goal, goMode),
        runnersUp,
        why,
      },
      meters,
      mood,
      rest,
      moodlets,
      opinions,
      history,
    };
  }

  mount(root) {
    const tag = (name, props = {}, ...kids) => { const e = Object.assign(document.createElement(name), props); e.append(...kids); return e; };
    const fields = {};
    const chainDl = tag('dl', { className: 'brain-dl' });
    for (const [key, label] of CHAIN_ROWS) {
      const dd = tag('dd', { textContent: '–' });
      chainDl.append(tag('dt', { textContent: label }), dd);
      fields[key] = dd;
    }
    const whySec = tag('details', { open: true }, tag('summary', { textContent: 'Why chain' }), chainDl);
    whySec.dataset.section = 'brain-why';

    const meterGrid = tag('div', { className: 'brain-meters' });
    const bars = {};
    for (const key of METERS) {
      const fill = tag('span', { className: 'brain-fill' });
      const val = tag('span', { className: 'brain-meter-val', textContent: '–' });
      meterGrid.append(tag('span', { className: 'brain-meter-name', textContent: METER_LABELS[key] ?? key }), tag('span', { className: 'brain-bar' }, fill), val);
      bars[key] = { fill, val, width: '', low: '' };
    }
    const stateDl = tag('dl', { className: 'brain-dl' });
    const moodEl = tag('dd', { textContent: '–' }), restEl = tag('dd', { textContent: '–' });
    stateDl.append(tag('dt', { textContent: 'Mood' }), moodEl, tag('dt', { textContent: 'Rest' }), restEl);
    const moodletsEl = tag('div', { className: 'brain-lines', textContent: 'none' });
    const stateSec = tag('details', { open: true }, tag('summary', { textContent: 'Meters & mood' }), meterGrid, stateDl, tag('div', { className: 'row-label', textContent: 'Moodlets' }), moodletsEl);
    stateSec.dataset.section = 'brain-meters';

    const opinionsEl = tag('div', { className: 'brain-lines', textContent: 'none yet' });
    const opinionSec = tag('details', { open: true }, tag('summary', { textContent: 'Opinions & collection' }), opinionsEl);
    opinionSec.dataset.section = 'brain-opinions';

    const historyEl = tag('div', { className: 'brain-lines', textContent: 'none yet' });
    const histSec = tag('details', { open: true }, tag('summary', { textContent: 'Recent switches' }), historyEl);
    histSec.dataset.section = 'brain-history';

    root.append(whySec, stateSec, opinionSec, histSec);
    this._dom = { fields, bars, moodEl, restEl, moodletsEl, opinionsEl, historyEl, secs: [whySec, stateSec, opinionSec, histSec] };
    return this;
  }

  update() {
    if (!this._dom) return;
    if (!this._dom.secs.some((d) => d.open)) return this.track();
    const s = this.snapshot(), D = this._dom;
    for (const [key] of CHAIN_ROWS) setText(D.fields[key], s.chain[key]);
    for (const m of s.meters) {
      const b = D.bars[m.key];
      const w = m.value !== null ? `${Math.round(m.value * 100)}%` : '0%';
      const low = m.low ? '1' : '0';
      if (b.width !== w) { b.width = w; b.fill.style.width = w; }
      if (b.low !== low) { b.low = low; b.fill.dataset.low = low; }
      setText(b.val, m.text);
    }
    setText(D.moodEl, s.mood);
    setText(D.restEl, s.rest);
    setText(D.moodletsEl, s.moodlets.join('\n'));
    setText(D.opinionsEl, s.opinions.join('\n'));
    setText(D.historyEl, s.history.join('\n'));
  }

  renderText() {
    const s = this.snapshot();
    const lines = ['Why chain'];
    for (const [key, label] of CHAIN_ROWS) lines.push(`  ${label.padEnd(15)} ${s.chain[key]}`);
    lines.push('Meters & mood');
    for (const m of s.meters) {
      const n = m.value !== null ? Math.round(m.value * 10) : 0;
      lines.push(`  ${m.label.padEnd(12)} [${'#'.repeat(n)}${'-'.repeat(10 - n)}] ${m.text}`);
    }
    lines.push(`  ${'Mood'.padEnd(12)} ${s.mood}`);
    lines.push(`  ${'Rest'.padEnd(12)} ${s.rest}`);
    lines.push('  Moodlets');
    for (const line of s.moodlets) lines.push(`    ${line}`);
    lines.push('Opinions & collection');
    for (const line of s.opinions) lines.push(`  ${line}`);
    lines.push('Recent switches');
    for (const line of s.history) lines.push(`  ${line}`);
    return lines.join('\n');
  }
}
