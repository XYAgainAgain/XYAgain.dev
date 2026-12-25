import { METER_LABELS, CHAIN_ROWS } from './brain-labels.js';

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

export class BrainView {
  constructor() { this._dom = null; }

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
    for (const key of Object.keys(METER_LABELS)) {
      const fill = tag('span', { className: 'brain-fill' });
      const val = tag('span', { className: 'brain-meter-val', textContent: '–' });
      meterGrid.append(tag('span', { className: 'brain-meter-name', textContent: METER_LABELS[key] }), tag('span', { className: 'brain-bar' }, fill), val);
      bars[key] = { fill, val, width: '', low: '' };
    }
    const stateDl = tag('dl', { className: 'brain-dl' });
    const moodEl = tag('dd', { textContent: '–' }), restEl = tag('dd', { textContent: '–' }), lightEl = tag('dd', { textContent: '–' });
    stateDl.append(tag('dt', { textContent: 'Mood' }), moodEl, tag('dt', { textContent: 'Rest' }), restEl, tag('dt', { textContent: 'Light' }), lightEl);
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
    this._dom = { fields, bars, moodEl, restEl, lightEl, moodletsEl, opinionsEl, historyEl, secs: [whySec, stateSec, opinionSec, histSec] };
    return this;
  }

  get open() { return !!this._dom?.secs.some((d) => d.open); }

  show(s) {
    const D = this._dom;
    if (!D || !s) return;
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
    setText(D.lightEl, s.light);
    setText(D.moodletsEl, s.moodlets.join('\n'));
    setText(D.opinionsEl, s.opinions.join('\n'));
    setText(D.historyEl, s.history.join('\n'));
  }
}
