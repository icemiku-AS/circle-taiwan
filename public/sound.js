// Sound effects made with Web Audio at play time: no audio files, no library. One switch turns sound and phone vibration
// on or off together, remembered on this device. Browsers only let a page make sound after the player has touched it,
// so the audio context is created and resumed on the first tap or key press.

import { localStore } from './storage.js';

export const SOUND_KEY = 'circle-sound';

// Each sound is a list of notes: [start s, frequency Hz, length s, peak gain, wave, end frequency for a pitch drop].
const NOTES = {
  // Stamps: a rubber-stamp thump; good tiers ring a short bell after it, a miss thumps lower.
  'stamp': [[0, 150, .16, .55, 'sine', 55]],
  'stamp-miss': [[0, 120, .2, .5, 'sine', 42]],
  'stamp-quiet': [[0, 140, .12, .28, 'sine', 60]],
  'stamp-great': [[0, 150, .16, .55, 'sine', 55], [.12, 1046.5, .5, .1, 'triangle'], [.22, 1568, .6, .09, 'triangle']],
  'stamp-perfect': [
    [0, 150, .16, .55, 'sine', 55],
    [.12, 1046.5, .5, .1, 'triangle'],
    [.21, 1318.5, .5, .09, 'triangle'],
    [.3, 1568, .7, .09, 'triangle']
  ],
  // Multiplayer countdown and the last seconds of a timed answer.
  'tick': [[0, 880, .05, .1, 'square']],
  'go': [[0, 1318.5, .18, .12, 'triangle']],
  'hurry': [[0, 1175, .06, .07, 'square']],
  // The game's results page.
  'finish': [
    [0, 523.25, .4, .1, 'triangle'],
    [.09, 659.25, .4, .1, 'triangle'],
    [.18, 784, .45, .1, 'triangle'],
    [.27, 1046.5, .7, .1, 'triangle']
  ]
};
// Stamps also get a short burst of filtered noise, the slap of rubber on paper.
const THUMPS = new Set(['stamp', 'stamp-miss', 'stamp-quiet', 'stamp-great', 'stamp-perfect']);

export const SOUNDS = Object.freeze(Object.keys(NOTES));

export function stampSound(tier) {
  return {
    perfect: 'stamp-perfect',
    great: 'stamp-great',
    miss: 'stamp-miss',
    skip: 'stamp-quiet',
    none: 'stamp-quiet',
    void: 'stamp-quiet'
  }[tier] ||
    'stamp';
}

export function soundEnabled(storage = localStore()) {
  try { return storage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
}

export class Sound {
  constructor({
    storage = localStore(),
    AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext
  } = {}) {
    this.storage = storage;
    this.Context = AudioContext;
    this.context = null;
    this.noise = null;
    this.on = soundEnabled(storage);
  }

  set(on) {
    this.on = Boolean(on);
    try {
      this.storage.setItem(SOUND_KEY, this.on ? 'on' : 'off');
    } catch { /* Not remembered when storage is blocked. */ }
    if (this.on) return this.unlock();
    this.context?.suspend?.().catch(() => {});
    return Promise.resolve(false);
  }

  // Called from a tap or key press. Does nothing while sound is off, so a muted player never starts an audio context.
  // Resolves true once the context runs.
  unlock() {
    if (!this.on || !this.Context) return Promise.resolve(false);
    try {
      if (!this.context) {
        this.context = new this.Context();
        this.master = this.context.createGain();
        this.master.gain.value = .7;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'running') return Promise.resolve(true);
      return Promise.resolve(this.context.resume?.()).then(() => this.context?.state === 'running', () => false);
    } catch {
      this.Context = null;
      this.context = null;
      return Promise.resolve(false);
    }
  }

  play(name) {
    const notes = NOTES[name], c = this.context;
    if (!this.on || !notes || !c || c.state !== 'running') return false;
    try {
      const at = c.currentTime + .01;
      for (const [start, frequency, length, peak, wave, end] of notes) {
        this.note(at + start, frequency, length, peak, wave, end);
      }
      if (THUMPS.has(name)) this.thump(at);
      return true;
    } catch { return false; }
  }

  note(at, frequency, length, peak, wave, end) {
    const c = this.context, osc = c.createOscillator(), gain = c.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(frequency, at);
    if (end) osc.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + .006);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(at);
    osc.stop(at + length + .02);
  }

  thump(at) {
    const c = this.context;
    if (!this.noise) {
      const length = Math.round(c.sampleRate * .06);
      this.noise = c.createBuffer(1, length, c.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    const source = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    source.buffer = this.noise;
    filter.type = 'lowpass';
    filter.frequency.value = 1400;
    gain.gain.value = .32;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(at);
  }
}
