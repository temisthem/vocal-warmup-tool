'use strict';

/* =====================================================================
   Vocal Warmup Tool — plain JS, no build step.
   ===================================================================== */

/* ---------- Music data ---------- */
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const MIN_NOTE = 36; // C2
const MAX_NOTE = 96; // C7
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'ti'];
/** Scale degree (1 = tonic, 8 = octave, ...) → semitones above the tonic. */
const semis = (d) => 12 * Math.floor((d - 1) / 7) + MAJOR[(d - 1) % 7];
const solfege = (d) => SOLFEGE[(d - 1) % 7];

const MAX_DEGREE = 15;
const MAX_NOTES = 40;
const MAX_NAME = 30;
const BPM_MIN = 40, BPM_MAX = 200, BPM_DEFAULT = 100;

const VOICES = [
  { id: 'soprano',   name: 'Soprano',       low: 60, high: 84 }, // C4–C6
  { id: 'mezzo',     name: 'Mezzo-soprano', low: 57, high: 81 }, // A3–A5
  { id: 'contralto', name: 'Contralto',     low: 53, high: 77 }, // F3–F5
  { id: 'tenor',     name: 'Tenor',         low: 48, high: 72 }, // C3–C5
  { id: 'baritone',  name: 'Baritone',      low: 45, high: 69 }, // A2–A4
  { id: 'bass',      name: 'Bass',          low: 40, high: 64 }, // E2–E4
];

const PRESETS = [
  { id: 'pentascale',      name: 'Pentascale',      notes: [1, 2, 3, 4, 5, 4, 3, 2, 1] },
  { id: 'arpeggio',        name: 'Arpeggio',        notes: [1, 3, 5, 8, 5, 3, 1] },
  { id: 'broken-arpeggio', name: 'Broken arpeggio', notes: [1, 5, 3, 8, 5, 3, 1] },
  { id: 'rossini',         name: 'Rossini scale',   notes: [1, 3, 5, 8, 10, 12, 11, 9, 7, 5, 4, 2, 1] },
];

/* ---------- Cookie storage ---------- */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365 * 2; // two years
const COOKIE_LIMIT = 3800; // stay safely under the ~4KB per-cookie limit

const Store = {
  raw(name) {
    const hit = document.cookie.split('; ').find((c) => c.startsWith(name + '='));
    return hit ? hit.slice(name.length + 1) : null;
  },
  get(name, fallback) {
    const raw = this.raw(name);
    if (raw == null) return fallback;
    try { return JSON.parse(decodeURIComponent(raw)); } catch { return fallback; }
  },
  /** Returns false if the value is too large or the browser refused it. */
  set(name, value) {
    const enc = encodeURIComponent(JSON.stringify(value));
    if (enc.length > COOKIE_LIMIT) return false;
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${enc}; max-age=${COOKIE_MAX_AGE}; path=/; SameSite=Lax${secure}`;
    return this.raw(name) === enc;
  },
};

function loadCustom() {
  const raw = Store.get('vwt_custom', []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r) => Array.isArray(r) && r.length >= 3)
    .map((r) => ({
      id: String(r[0]),
      name: String(r[1]).slice(0, MAX_NAME) || 'My exercise',
      notes: String(r[2]).split('-').map(Number)
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_DEGREE).slice(0, MAX_NOTES),
      custom: true,
    }))
    .filter((e) => e.notes.length > 0);
}
const saveCustom = (list) => Store.set('vwt_custom', list.map((e) => [e.id, e.name, e.notes.join('-')]));

function loadPrefs() {
  const p = Object.assign({ bpm: BPM_DEFAULT, reps: 1, descend: true, chord: true }, Store.get('vwt_prefs', {}));
  p.bpm = clamp(Math.round(Number(p.bpm)) || BPM_DEFAULT, BPM_MIN, BPM_MAX);
  p.reps = clamp(Math.round(Number(p.reps)) || 1, 1, 3);
  p.descend = p.descend !== false;
  p.chord = p.chord !== false;
  return p;
}

/* ---------- App state ---------- */
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const state = {
  voiceId: Store.get('vwt_voice', null),
  custom: loadCustom(),
  prefs: loadPrefs(),
  view: null,
  draft: { name: '', notes: [] },
};
const voice = () => VOICES.find((v) => v.id === state.voiceId) || null;
const allExercises = () => PRESETS.concat(state.custom);
const findExercise = (id) => allExercises().find((e) => e.id === id);
const savePrefs = () => Store.set('vwt_prefs', state.prefs);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const degreesText = (notes) => notes.join(' · ');

/* ---------- Exercise plan ---------- */

/**
 * Join repetitions without doubling the seam note:
 * 1-5-3-8-5-3-1 ×2 → 1-5-3-8-5-3-1-5-3-8-5-3-1
 * Returns the combined degrees plus, for each note, its position in the
 * original pattern and which repetition it belongs to.
 */
function repeatPattern(notes, reps) {
  const degrees = [], pos = [], rep = [];
  for (let r = 0; r < reps; r++) {
    const skipFirst = r > 0 && notes[0] === degrees[degrees.length - 1];
    notes.forEach((d, i) => {
      if (skipFirst && i === 0) return;
      degrees.push(d); pos.push(i); rep.push(r);
    });
  }
  return { degrees, pos, rep };
}

/**
 * Builds the full list of timed events. Each event lasts `beats` beats.
 * The root climbs a semitone per round from the low note until the top
 * note of the pattern reaches the high note, then optionally comes back down.
 */
function buildPlan(notes, { low, high, reps, descend, chord }) {
  const seq = repeatPattern(notes, reps);
  const offs = notes.map(semis);
  const minS = Math.min(...offs), maxS = Math.max(...offs);
  const rStart = low - minS;
  let rEnd = high - maxS;
  const fits = rEnd >= rStart;
  if (!fits) rEnd = rStart;

  const roots = [];
  for (let r = rStart; r <= rEnd; r++) roots.push(r);
  if (descend) for (let r = rEnd - 1; r >= rStart; r--) roots.push(r);

  const events = [];
  roots.forEach((root, k) => {
    if (chord) events.push({ kind: 'chord', midis: [root, root + 4, root + 7], beats: 2, key: k, root });
    else if (k > 0) events.push({ kind: 'rest', midis: [], beats: 1, key: k, root });
    seq.degrees.forEach((d, j) => {
      events.push({
        kind: 'note', midis: [root + semis(d)], degree: d,
        beats: j === seq.degrees.length - 1 ? 2 : 1,
        key: k, root, pos: seq.pos[j], rep: seq.rep[j],
      });
    });
  });
  const totalBeats = events.reduce((s, e) => s + e.beats, 0);
  return { events, roots, fits, totalBeats, span: maxS - minS, top: rEnd + maxS };
}

/* ---------- Audio ---------- */

/*
 * Piano: Salamander Grand Piano recordings (Alexander Holm, CC BY 3.0),
 * one every three semitones from C2 to C7. Fetched at page load so they're
 * ready by the first press of play; decoded once the AudioContext exists.
 */
// Each recording is levelled to the same peak, then scaled by the note's velocity.
const PIANO_GAIN = 7.5;
const PIANO_PEAK = 0.22;
const PIANO_SAMPLES = (() => {
  const list = [];
  for (let o = 2; o <= 6; o++) {
    for (const [n, pc] of [['C', 0], ['Ds', 3], ['Fs', 6], ['A', 9]]) list.push({ file: `${n}${o}.mp3`, midi: 12 * (o + 1) + pc });
  }
  list.push({ file: 'C7.mp3', midi: 96 });
  return list;
})();
const pianoFetch = Promise.all(PIANO_SAMPLES.map((s) =>
  fetch(`samples/piano/${s.file}`)
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
    .then((data) => ({ midi: s.midi, data }))
)).catch(() => null);
class Player {
  constructor() {
    this.ctx = null;
    this.state = 'stopped'; // 'playing' | 'paused' | 'stopped'
    this.bpm = BPM_DEFAULT;
    this.onstate = null;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    this.out = this.ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(comp).connect(this.ctx.destination);
    // Warm, soft-piano-like harmonic recipe.
    const real = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const imag = new Float32Array([0, 1, 0.5, 0.28, 0.14, 0.08, 0.04, 0.025, 0.012]);
    this.wave = this.ctx.createPeriodicWave(real, imag);
  }

  /** Decode the piano recordings once. Leaves `this.piano` null if they're unavailable. */
  async loadPiano() {
    if (this.piano !== undefined) return;
    const raw = await Promise.race([pianoFetch, new Promise((r) => setTimeout(() => r('timeout'), 4000))]);
    if (raw === 'timeout') return; // still downloading: use the synth now, try again next play
    if (!raw) { this.piano = null; return; }
    try {
      this.piano = await Promise.all(raw.map(async (s) => {
        const buffer = await this.ctx.decodeAudioData(s.data.slice(0));
        let peak = 0;
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const d = buffer.getChannelData(c);
          for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
        }
        return { midi: s.midi, buffer, level: PIANO_PEAK / (peak || 1) };
      }));
    } catch {
      this.piano = null;
    }
  }

  tone(midi, t, dur, vel) {
    if (this.piano) return this.pianoTone(midi, t, dur, vel);
    this.synthTone(midi, t, dur, vel);
  }

  /** Nearest recorded note, pitch-shifted (at most 1.5 semitones) to the target. */
  pianoTone(midi, t, dur, vel) {
    const ctx = this.ctx;
    let s = this.piano[0];
    for (const p of this.piano) if (Math.abs(p.midi - midi) < Math.abs(s.midi - midi)) s = p;
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    src.playbackRate.value = Math.pow(2, (midi - s.midi) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vel * PIANO_GAIN * s.level, t);
    g.gain.setTargetAtTime(0, t + dur, 0.09); // damper
    src.connect(g).connect(this.bus);
    src.start(t);
    src.stop(t + dur + 0.8);
    src.onended = () => g.disconnect();
  }

  synthTone(midi, t, dur, vel) {
    const ctx = this.ctx;
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(this.wave);
    osc.frequency.value = f;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 0.4;
    filt.frequency.setValueAtTime(Math.min(f * 9, 12000), t);
    filt.frequency.setTargetAtTime(Math.min(f * 3, 6000), t, 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.012);
    g.gain.setTargetAtTime(vel * 0.45, t + 0.012, 0.35);
    g.gain.setTargetAtTime(0.0001, t + dur, 0.08);
    osc.connect(filt).connect(g).connect(this.bus);
    osc.start(t);
    osc.stop(t + dur + 0.7);
    osc.onended = () => g.disconnect();
  }

  async play(events, handlers) {
    if (this.loading) return;
    this.init();
    this.halt();
    this.loading = true;
    try {
      if (this.ctx.state !== 'running') await this.ctx.resume();
      await this.loadPiano();
    } finally {
      this.loading = false;
    }
    this.events = events;
    this.handlers = handlers || {};
    this.i = 0;
    this.queue = [];
    this.endTime = null;
    this.bus = this.ctx.createGain();
    this.bus.connect(this.out);
    this.nextTime = this.ctx.currentTime + 0.1;
    this.setState('playing');
    this.schedule();
    this.timer = setInterval(() => this.schedule(), 25);
    const loop = () => { this.tick(); if (this.state !== 'stopped') this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  schedule() {
    if (this.state !== 'playing') return;
    this.tick(); // keeps UI/end-detection alive even when rAF is paused (hidden tab)
    if (this.state !== 'playing') return;
    const spb = 60 / this.bpm;
    // Background tabs throttle timers to ~1/s, so schedule further ahead there.
    const lookahead = document.hidden ? 1.6 : 0.15;
    while (this.i < this.events.length && this.nextTime < this.ctx.currentTime + lookahead) {
      const ev = this.events[this.i];
      const dur = ev.beats * spb;
      const isChord = ev.kind === 'chord';
      for (const m of ev.midis) this.tone(m, this.nextTime, dur * (isChord ? 0.85 : 0.94), isChord ? 0.13 : 0.3);
      this.queue.push({ time: this.nextTime, ev });
      this.nextTime += dur;
      this.i++;
    }
    if (this.i >= this.events.length && this.endTime == null) this.endTime = this.nextTime;
  }

  /** UI sync runs off the audio clock, so pausing (ctx.suspend) freezes it too. */
  tick() {
    const now = this.ctx.currentTime;
    while (this.queue.length && this.queue[0].time <= now) {
      const { ev } = this.queue.shift();
      this.handlers.onEvent && this.handlers.onEvent(ev);
    }
    if (this.endTime != null && now >= this.endTime) {
      this.halt();
      this.setState('stopped');
      this.handlers.onEnd && this.handlers.onEnd();
    }
  }

  pause() {
    if (this.state !== 'playing') return;
    this.setState('paused');
    this.ctx.suspend();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.ctx.resume();
    this.setState('playing');
  }

  stop() {
    if (this.state === 'stopped') return;
    this.halt();
    this.setState('stopped');
    this.handlers && this.handlers.onStop && this.handlers.onStop();
  }

  halt() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    this.queue = [];
    this.endTime = null;
    if (this.bus) {
      const bus = this.bus;
      this.bus = null;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      setTimeout(() => bus.disconnect(), 300);
    }
  }

  setState(s) {
    this.state = s;
    this.onstate && this.onstate(s);
  }
}
const player = new Player();

/* ---------- Small UI helpers ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const viewEl = $('#view');

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function confirmDelete(name) {
  const dlg = $('#dialog');
  $('#dialog-title').textContent = `Delete “${name}”?`;
  $('#dialog-body').textContent = 'This can’t be undone.';
  return new Promise((resolve) => {
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
    $('[value="cancel"]', dlg).focus();
  });
}

const ICONS = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4.2" height="14" rx="1.6" fill="currentColor"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.6" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3.5" fill="currentColor"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/** Points for a melodic contour in a 0–100 box. */
function contourPoints(notes, pad = 0) {
  const offs = notes.map(semis);
  const min = Math.min(...offs), max = Math.max(...offs);
  const n = notes.length;
  return notes.map((d, i) => ({
    d,
    x: n === 1 ? 50 : pad + (i * (100 - 2 * pad)) / (n - 1),
    y: max === min ? 50 : 100 - pad - ((offs[i] - min) / (max - min)) * (100 - 2 * pad),
  }));
}

function sparkSVG(notes) {
  const pts = contourPoints(notes);
  const line = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const dots = pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="1" fill="#7B58B3" stroke="#7B58B3" stroke-width="7" vector-effect="non-scaling-stroke" stroke-linecap="round"/>`).join('');
  return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${line}" fill="none" stroke="#C7AEEB" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>${dots}</svg>`;
}

function contourHTML(notes) {
  if (!notes.length) return '<div class="contour" aria-hidden="true"></div>';
  const pts = contourPoints(notes);
  return `<div class="contour${notes.length > 16 ? ' dense' : ''}" aria-hidden="true" style="--n:${notes.length}">
    <div class="plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}"/></svg>
      ${pts.map((p, i) => `<span class="bubble" data-pos="${i}" style="left:${p.x}%;top:${p.y}%">${p.d}</span>`).join('')}
    </div>
  </div>`;
}

function highlightBubble(pos) {
  viewEl.querySelectorAll('.bubble.active').forEach((b) => b.classList.remove('active'));
  if (pos != null) {
    const b = viewEl.querySelector(`.bubble[data-pos="${pos}"]`);
    if (b) b.classList.add('active');
  }
}

function formatDuration(sec) {
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function updateVoiceChip() {
  const chip = $('#voice-chip');
  const v = voice();
  if (!v) { chip.hidden = true; return; }
  chip.hidden = false;
  chip.innerHTML = `${esc(v.name)} <span class="chip-range">${noteName(v.low)}–${noteName(v.high)}</span>`;
  chip.setAttribute('aria-label', `Voice type: ${v.name}, ${noteName(v.low)} to ${noteName(v.high)}. Change voice type`);
}

/* =====================================================================
   Views
   ===================================================================== */

/* ---------- Voice picker ---------- */

/** Where a range sits on the C2–C6 span, drawn as a small bar under each voice. */
function rangeBar(low, high) {
  const lo = 36, hi = 84;
  const l = ((low - lo) / (hi - lo)) * 100, w = ((high - low) / (hi - lo)) * 100;
  return `<span class="range-bar" aria-hidden="true"><span style="left:${l}%;width:${w}%"></span></span>`;
}
function renderVoice() {
  const current = voice();
  state.view = { type: 'voice' };
  viewEl.innerHTML = `
    ${current ? `<a class="back" href="#/">${ICONS.back} Exercises</a>` : ''}
    <section class="welcome">
      <h1>${current ? 'Voice type' : 'What do you sing?'}</h1>
      <p>This sets your starting range. You can change any note later.</p>
      <div class="voice-grid" role="group" aria-label="Voice types">
        ${VOICES.map((v) => `
          <button class="voice-card" data-voice="${v.id}" aria-pressed="${current && current.id === v.id}">
            <span class="name">${v.name}</span>
            <span class="range">${noteName(v.low)}–${noteName(v.high)}</span>
            ${rangeBar(v.low, v.high)}
          </button>`).join('')}
      </div>
      <p class="hint">Not sure? Pick where you’re comfortable.</p>
    </section>`;
}

function chooseVoice(id) {
  state.voiceId = id;
  if (!Store.set('vwt_voice', id)) toast('Couldn’t save. Your voice type resets when you close this tab.');
  updateVoiceChip();
  if (location.hash === '#/') route();
  else location.hash = '#/';
}

/* ---------- Home ---------- */
function renderHome() {
  const v = voice();
  state.view = { type: 'home' };
  const card = (e) => `
    <li>
      <a class="ex-card" href="#/ex/${encodeURIComponent(e.id)}">
        <div class="spark">${sparkSVG(e.notes)}</div>
        <h3>${esc(e.name)}${e.custom ? '<span class="tag">Custom</span>' : ''}</h3>
        <p class="degrees">${degreesText(e.notes)}</p>
      </a>
      ${e.custom ? `<button class="icon-btn" data-delete="${esc(e.id)}" aria-label="Delete ${esc(e.name)}">${ICONS.trash}</button>` : ''}
    </li>`;
  viewEl.innerHTML = `
    <header class="page-head">
      <h1>Exercises</h1>
      <p>Set to your ${esc(v.name.toLowerCase())} range, ${noteName(v.low)}–${noteName(v.high)}.</p>
    </header>
    <ul class="ex-grid">
      ${PRESETS.map(card).join('')}
      ${state.custom.map(card).join('')}
    </ul>
    <div class="new-row"><a class="btn btn-primary" href="#/create"><span aria-hidden="true">+</span> New exercise</a></div>`;
}

async function deleteExercise(id) {
  const ex = state.custom.find((e) => e.id === id);
  if (!ex) return false;
  if (!(await confirmDelete(ex.name))) return false;
  state.custom = state.custom.filter((e) => e.id !== id);
  saveCustom(state.custom);
  toast(`Deleted “${ex.name}”`);
  return true;
}

/* ---------- Exercise ---------- */
function renderExercise(ex) {
  const v = voice();
  const r = state.range && state.range.voice === v.id ? state.range : v;
  state.view = { type: 'exercise', ex, low: r.low, high: r.high };
  const p = state.prefs;
  viewEl.innerHTML = `
    <a class="back" href="#/">${ICONS.back} Exercises</a>
    <div class="ex-layout">
      <section class="card stage" aria-labelledby="ex-title">
        <h1 id="ex-title">${esc(ex.name)}</h1>
        <p class="degrees">${degreesText(ex.notes)}</p>
        ${contourHTML(ex.notes)}
        <div class="now">
          <div class="key" id="now-key"></div>
          <div class="sub" id="now-sub">&nbsp;</div>
        </div>
        <p class="warn" id="warn" hidden></p>
        <p class="sr-only" id="sr-status" role="status"></p>
        <div class="transport">
          <button class="play-btn" id="play" aria-label="Play" aria-keyshortcuts="Space">${ICONS.play}</button>
          <button class="stop-btn" id="stop" aria-label="Stop" disabled>${ICONS.stop}</button>
        </div>
        <p class="summary" id="summary"></p>
      </section>

      <section class="card settings" aria-label="Exercise settings">
        <div class="setting">
          <div class="label"><h2>Range</h2></div>
          <div class="range-row">
            ${stepperHTML('low', 'Lowest')}
            ${stepperHTML('high', 'Highest')}
          </div>
          <button class="btn btn-ghost reset-link" id="reset-range">Reset to ${noteName(v.low)}–${noteName(v.high)}</button>
        </div>

        <div class="setting">
          <div class="label"><h2 id="tempo-h">Tempo</h2><span class="value" id="bpm-val">${p.bpm} BPM</span></div>
          <div class="tempo-row">
            <button class="step-btn" data-bpm="-5" aria-label="Slower">−</button>
            <input type="range" id="bpm" min="${BPM_MIN}" max="${BPM_MAX}" step="1" value="${p.bpm}" aria-labelledby="tempo-h">
            <button class="step-btn" data-bpm="5" aria-label="Faster">+</button>
          </div>
        </div>

        <div class="setting">
          <div class="label"><h2 id="reps-h">Repeats</h2></div>
          <div class="segmented" role="radiogroup" aria-labelledby="reps-h">
            ${[1, 2, 3].map((n) => `<button role="radio" data-reps="${n}" aria-checked="${p.reps === n}" tabindex="${p.reps === n ? 0 : -1}">${n}×</button>`).join('')}
          </div>
        </div>

        <div class="setting">
          <label class="toggle">
            <span class="t-text">Come back down</span>
            <input type="checkbox" id="descend" ${p.descend ? 'checked' : ''}>
            <span class="switch" aria-hidden="true"></span>
          </label>
          <label class="toggle">
            <span class="t-text">Chord before each key</span>
            <input type="checkbox" id="chord" ${p.chord ? 'checked' : ''}>
            <span class="switch" aria-hidden="true"></span>
          </label>
        </div>

        ${ex.custom ? `<div class="danger-zone"><button class="btn btn-danger" id="delete-ex">${ICONS.trash} Delete</button></div>` : ''}
      </section>
    </div>
    <div class="mini-transport" id="mini" role="group" aria-label="Playback controls">
      <button class="mini-btn" id="mini-play" aria-label="Play">${ICONS.play}</button>
      <span class="mini-text" id="mini-text">${esc(ex.name)}</span>
      <button class="mini-btn stop" id="mini-stop" aria-label="Stop" disabled>${ICONS.stop}</button>
    </div>`;
  updateExercise();
  syncTransport();
  watchTransport();
}

/** Show the floating mini player once the main transport has scrolled out of view. */
function watchTransport() {
  const tr = $('.transport'), mini = $('#mini');
  if (!tr || !mini) return;
  const r = tr.getBoundingClientRect();
  mini.classList.toggle('show', r.bottom < 0 || r.top > window.innerHeight);
}
window.addEventListener('scroll', watchTransport, { passive: true });
window.addEventListener('resize', watchTransport);

function stepperHTML(which, cap) {
  return `<div class="stepper-wrap">
    <p class="cap" id="${which}-cap">${cap}</p>
    <div class="stepper" role="group" aria-labelledby="${which}-cap">
      <button class="step-btn" data-step="${which}" data-dir="-1" aria-label="${cap} note down a semitone">−</button>
      <output id="${which}-val" aria-live="polite" aria-label="${cap} note"></output>
      <button class="step-btn" data-step="${which}" data-dir="1" aria-label="${cap} note up a semitone">+</button>
    </div>
  </div>`;
}

function currentPlan() {
  const v = state.view;
  return buildPlan(v.ex.notes, { low: v.low, high: v.high, ...state.prefs });
}

function updateExercise() {
  const v = state.view;
  state.range = { voice: state.voiceId, low: v.low, high: v.high };
  const p = state.prefs;
  $('#low-val').textContent = noteName(v.low);
  $('#high-val').textContent = noteName(v.high);
  $('[data-step="low"][data-dir="-1"]').disabled = v.low <= MIN_NOTE;
  $('[data-step="low"][data-dir="1"]').disabled = v.low >= v.high;
  $('[data-step="high"][data-dir="-1"]').disabled = v.high <= v.low;
  $('[data-step="high"][data-dir="1"]').disabled = v.high >= MAX_NOTE;
  const vo = voice();
  $('#reset-range').hidden = v.low === vo.low && v.high === vo.high;

  const slider = $('#bpm');
  slider.value = p.bpm;
  slider.style.setProperty('--fill', `${((p.bpm - BPM_MIN) / (BPM_MAX - BPM_MIN)) * 100}%`);
  $('#bpm-val').textContent = `${p.bpm} BPM`;
  $('[data-bpm="-5"]').disabled = p.bpm <= BPM_MIN;
  $('[data-bpm="5"]').disabled = p.bpm >= BPM_MAX;

  viewEl.querySelectorAll('[data-reps]').forEach((b) => {
    const on = Number(b.dataset.reps) === p.reps;
    b.setAttribute('aria-checked', on);
    b.tabIndex = on ? 0 : -1;
  });

  const plan = currentPlan();
  const keys = plan.roots.length;
  const startKey = noteName(plan.roots[0]);
  const topKey = noteName(Math.max(...plan.roots));
  const path = !plan.fits || keys === 1
    ? `Stays in ${startKey}`
    : `${startKey} up to ${topKey}${p.descend ? ' and back' : ''}`;
  $('#summary').textContent = `${path} · ${keys} key${keys === 1 ? '' : 's'} · about ${formatDuration(plan.totalBeats * 60 / p.bpm)}`;
  if (player.state === 'stopped' && !v.done) $('#now-key').textContent = `Starts in ${startKey}`;

  const warn = $('#warn');
  if (!plan.fits) {
    warn.hidden = false;
    warn.textContent = `This needs ${plan.span} semitones; your range has ${v.high - v.low}. It’ll play once from ${noteName(v.low)}. Widen the range to climb.`;
  } else warn.hidden = true;
}

/** Settings that change the plan stop playback so nothing goes out of sync. */
function planChanged() {
  if (player.state !== 'stopped') {
    player.stop();
    toast('Stopped. Settings changed.');
  }
  if (state.view.done) {
    state.view.done = false;
    $('#now-sub').innerHTML = '&nbsp;';
  }
  updateExercise();
}

function syncTransport() {
  const playBtn = $('#play');
  if (!playBtn) return;
  const playing = player.state === 'playing';
  const label = playing ? 'Pause' : player.state === 'paused' ? 'Resume' : 'Play';
  for (const b of [playBtn, $('#mini-play')]) {
    b.innerHTML = playing ? ICONS.pause : ICONS.play;
    b.setAttribute('aria-label', label);
  }
  $('#stop').disabled = $('#mini-stop').disabled = player.state === 'stopped';
}

function exerciseHandlers(plan) {
  const reps = state.prefs.reps;
  let lastKey = -1;
  return {
    onEvent(ev) {
      const key = noteName(ev.root);
      const round = `Key ${ev.key + 1} of ${plan.roots.length}`;
      state.view.done = false;
      if (ev.key !== lastKey) {
        lastKey = ev.key;
        $('#sr-status').textContent = `${key}, ${round.toLowerCase()}`;
      }
      $('#mini-text').textContent = `${key} · ${ev.key + 1}/${plan.roots.length}`;
      if (ev.kind === 'chord') {
        highlightBubble(null);
        $('#now-key').textContent = key;
        $('#now-sub').textContent = `${round} · chord`;
      } else if (ev.kind === 'note') {
        highlightBubble(ev.pos);
        $('#now-key').textContent = key;
        $('#now-sub').textContent = `${round}${reps > 1 ? ` · rep ${ev.rep + 1} of ${reps}` : ''} · ${noteName(ev.midis[0])} (${solfege(ev.degree)})`;
      } else {
        highlightBubble(null);
      }
    },
    onEnd() {
      highlightBubble(null);
      const lo = noteName(plan.roots[0]), hi = noteName(Math.max(...plan.roots));
      const n = plan.roots.length;
      state.view.done = true;
      $('#mini-text').textContent = 'Done';
      $('#now-key').textContent = 'Done.';
      $('#now-sub').textContent = n === 1 ? `1 key, ${lo}.` : `${n} keys, ${lo} to ${hi}.`;
    },
    onStop() {
      highlightBubble(null);
      $('#mini-text').textContent = state.view.ex.name;
      $('#now-sub').innerHTML = '&nbsp;';
      updateExercise();
    },
  };
}

async function togglePlay() {
  try {
    if (player.state === 'playing') player.pause();
    else if (player.state === 'paused') player.resume();
    else {
      const plan = currentPlan();
      player.bpm = state.prefs.bpm;
      await player.play(plan.events, exerciseHandlers(plan));
    }
  } catch (err) {
    console.error(err);
    toast('Couldn’t play sound in this browser.');
  }
}

/* ---------- Create ---------- */
function renderCreate() {
  state.view = { type: 'create' };
  const d = state.draft;
  viewEl.innerHTML = `
    <a class="back" href="#/">${ICONS.back} Exercises</a>
    <div class="create-layout">
      <section class="card">
        <h1 class="card-title">New exercise</h1>
        <div class="field">
          <label for="ex-name">Name</label>
          <input type="text" id="ex-name" maxlength="${MAX_NAME}" placeholder="Lip trill fifths" value="${esc(d.name)}" autocomplete="off">
        </div>
        <div class="seq" id="seq" aria-live="polite" aria-label="Pattern"></div>
        <p class="count" id="count"></p>
        <div class="pad-head"><h2>Notes</h2><p class="muted">1 = tonic, 8 = octave</p></div>
        <div class="numpad" role="group" aria-label="Scale degree number pad">
          ${Array.from({ length: MAX_DEGREE }, (_, i) => i + 1).map((n) => `
            <button data-num="${n}" class="${n >= 8 ? 'octave' : ''}" aria-label="Add ${n} (${solfege(n)})">
              <span class="num">${n}</span><span class="sol" aria-hidden="true">${solfege(n)}</span>
            </button>`).join('')}
        </div>
        <div class="pad-actions">
          <button class="btn" id="undo">Undo</button>
          <button class="btn" id="clear">Clear</button>
        </div>
      </section>
      <section class="card">
        <h2 class="card-sub">Shape</h2>
        <div id="create-contour"></div>
        <p class="count" id="save-hint">Needs 2+ notes.</p>
        <div class="save-row">
          <button class="btn" id="preview">${ICONS.play.replace('viewBox', 'width="18" height="18" viewBox')} <span>Preview</span></button>
          <button class="btn btn-primary" id="save">Save</button>
        </div>
      </section>
    </div>`;
  updateCreate();
}

function updateCreate() {
  const d = state.draft;
  $('#seq').innerHTML = d.notes.length
    ? d.notes.map((n) => `<span class="chip">${n}</span>`).join('')
    : '<span class="empty">No notes yet</span>';
  $('#count').textContent = `${d.notes.length} / ${MAX_NOTES} notes`;
  $('#create-contour').innerHTML = d.notes.length >= 2
    ? contourHTML(d.notes)
    : '<div class="contour contour-empty" aria-hidden="true"></div>';
  viewEl.querySelectorAll('[data-num]').forEach((b) => { b.disabled = d.notes.length >= MAX_NOTES; });
  $('#undo').disabled = $('#clear').disabled = d.notes.length === 0;
  $('#preview').disabled = $('#save').disabled = d.notes.length < 2;
  $('#save-hint').hidden = d.notes.length >= 2;
  syncPreview();
}

function syncPreview() {
  const btn = $('#preview');
  if (!btn) return;
  const on = player.state !== 'stopped';
  btn.innerHTML = `${(on ? ICONS.stop : ICONS.play).replace('viewBox', 'width="18" height="18" viewBox')} <span>${on ? 'Stop' : 'Preview'}</span>`;
}

function previewDraft() {
  if (player.state !== 'stopped') { player.stop(); return; }
  const notes = state.draft.notes;
  const v = voice();
  const root = clamp(v.low + 3, MIN_NOTE, MAX_NOTE);
  const plan = buildPlan(notes, { low: root, high: root, reps: 1, descend: false, chord: true });
  player.bpm = state.prefs.bpm;
  player.play(plan.events, {
    onEvent: (ev) => highlightBubble(ev.kind === 'note' ? ev.pos : null),
    onEnd: () => highlightBubble(null),
    onStop: () => highlightBubble(null),
  }).catch(() => toast('Couldn’t play sound in this browser.'));
}

function saveDraft() {
  const d = state.draft;
  if (d.notes.length < 2) { toast('Needs 2+ notes.'); return; }
  const name = d.name.trim() || `Exercise ${state.custom.length + 1}`;
  const ex = { id: 'c' + Date.now().toString(36), name: name.slice(0, MAX_NAME), notes: d.notes.slice(), custom: true };
  const next = state.custom.concat(ex);
  if (!saveCustom(next)) {
    toast('Couldn’t save. Storage is full or blocked. Delete an exercise and try again.');
    return;
  }
  state.custom = next;
  state.draft = { name: '', notes: [] };
  toast(`Saved “${ex.name}”`);
  location.hash = `#/ex/${ex.id}`;
}

/* =====================================================================
   Routing & events
   ===================================================================== */
function route() {
  player.stop();
  const hash = location.hash.slice(1) || '/';
  if (!voice() || hash === '/voice') renderVoice();
  else if (hash.startsWith('/ex/')) {
    const ex = findExercise(decodeURIComponent(hash.slice(4)));
    if (ex) renderExercise(ex);
    else { location.replace('#/'); return; }
  } else if (hash === '/create') renderCreate();
  else renderHome();
  updateVoiceChip();
  window.scrollTo(0, 0);
  if (route.ran) viewEl.focus({ preventScroll: true });
  route.ran = true;
}

player.onstate = () => {
  if (!state.view) return;
  if (state.view.type === 'exercise') syncTransport();
  if (state.view.type === 'create') syncPreview();
};

viewEl.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const view = state.view;

  if (t.dataset.voice) return chooseVoice(t.dataset.voice);

  if (t.dataset.delete) {
    if (await deleteExercise(t.dataset.delete)) renderHome();
    return;
  }

  if (view.type === 'exercise') {
    if (t.id === 'play' || t.id === 'mini-play') return togglePlay();
    if (t.id === 'stop' || t.id === 'mini-stop') return player.stop();
    if (t.dataset.step) {
      const dir = Number(t.dataset.dir);
      if (t.dataset.step === 'low') view.low = clamp(view.low + dir, MIN_NOTE, view.high);
      else view.high = clamp(view.high + dir, view.low, MAX_NOTE);
      return planChanged();
    }
    if (t.id === 'reset-range') {
      const v = voice();
      view.low = v.low; view.high = v.high;
      planChanged();
      $('#play').focus();
      return;
    }
    if (t.dataset.bpm) {
      state.prefs.bpm = clamp(state.prefs.bpm + Number(t.dataset.bpm), BPM_MIN, BPM_MAX);
      player.bpm = state.prefs.bpm;
      savePrefs();
      return updateExercise();
    }
    if (t.dataset.reps) {
      state.prefs.reps = Number(t.dataset.reps);
      savePrefs();
      return planChanged();
    }
    if (t.id === 'delete-ex') {
      if (await deleteExercise(view.ex.id)) location.hash = '#/';
      return;
    }
  }

  if (view.type === 'create') {
    const d = state.draft;
    if (t.dataset.num) {
      if (player.state !== 'stopped') player.stop();
      if (d.notes.length < MAX_NOTES) d.notes.push(Number(t.dataset.num));
      return updateCreate();
    }
    if (t.id === 'undo') { player.stop(); d.notes.pop(); updateCreate(); if (!d.notes.length) $('[data-num="1"]').focus(); return; }
    if (t.id === 'clear') { player.stop(); d.notes = []; updateCreate(); $('[data-num="1"]').focus(); return; }
    if (t.id === 'preview') return previewDraft();
    if (t.id === 'save') return saveDraft();
  }
});

viewEl.addEventListener('input', (e) => {
  const view = state.view;
  if (!view) return;
  if (e.target.id === 'bpm') {
    state.prefs.bpm = Number(e.target.value);
    player.bpm = state.prefs.bpm;
    updateExercise();
  }
  if (e.target.id === 'ex-name') state.draft.name = e.target.value;
});

viewEl.addEventListener('change', (e) => {
  if (e.target.id === 'bpm') savePrefs();
  if (e.target.id === 'descend' || e.target.id === 'chord') {
    state.prefs[e.target.id] = e.target.checked;
    savePrefs();
    planChanged();
  }
});

viewEl.addEventListener('keydown', (e) => {
  // Arrow keys move between repetition options (radio-group pattern).
  const r = e.target.closest('[data-reps]');
  if (r && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    e.preventDefault();
    const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    state.prefs.reps = clamp(state.prefs.reps + dir, 1, 3);
    savePrefs();
    planChanged();
    $(`[data-reps="${state.prefs.reps}"]`).focus();
  }
  if (e.target.id === 'ex-name' && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
});

// Space bar = play/pause on the exercise screen (unless typing or on a control).
document.addEventListener('keydown', (e) => {
  if (e.key !== ' ' || !state.view || state.view.type !== 'exercise') return;
  if (e.target.closest('button, input, a, select, textarea, [role="radio"]')) return;
  e.preventDefault();
  togglePlay();
});

window.addEventListener('hashchange', route);
route();
