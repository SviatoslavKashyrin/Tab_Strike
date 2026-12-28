import type { WeaponDef } from '../../shared/defs.ts';
import type { Vec3 } from '../../shared/math.ts';
import cuts from './assets/guns.json';

/** Real recordings, cut and packed by tools/pack-sounds.mjs. Fetched with the page, decoded when the first match starts. */
const file = fetch(new URL('./assets/guns.mp3', import.meta.url).href).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
type Cut = keyof typeof cuts;

/** One recording inside a weapon's sound: which, how loud, how fast it plays (lower is deeper), when, and an optional low-pass. */
interface Layer { cut: Cut; g: number; rate?: number; wait?: number; low?: number }
const GUNS: Record<number, Layer[]> = {
  0: [{ cut: 'daly', g: 1, rate: 0.94 }, { cut: 'cock', g: 0.22, wait: 0.3 }], // Charles Daly, 12 gauge
  1: [{ cut: 'ppq', g: 0.75 }], // Walther PPQ, 9 mm
  3: [{ cut: 'mosin', g: 0.6, rate: 0.5, low: 1500 }, { cut: 'nova', g: 0.45, rate: 0.6, low: 2600 }], // no launcher was recorded: slowed-down rifle and shotgun
  4: [{ cut: 'nova', g: 1 }, { cut: 'cock', g: 0.25, rate: 0.95, wait: 0.28 }], // Benelli Nova, 12 gauge
  8: [{ cut: 'tikka', g: 1.05 }, { cut: 'cock', g: 0.16, rate: 1.2, wait: 0.6 }], // Tikka T3, .30-06
  9: [{ cut: 'ppsh', g: 0.65 }], // PPSh
  11: [{ cut: 'bersa', g: 0.85, rate: 0.95 }], // Bersa, .380
  13: [{ cut: 'sw642', g: 0.95, rate: 0.82 }], // Smith & Wesson, slowed for a bigger frame
  14: [{ cut: 'sw642', g: 0.65, rate: 1.12 }], // Smith & Wesson 642, .38 Special
  15: [{ cut: 'm1911', g: 0.95, rate: 0.93 }], // Colt 1911, .45
  18: [{ cut: 'ak47', g: 0.75 }], // AK-47
  28: [{ cut: 'nova', g: 0.7, rate: 0.55, low: 1100 }], // a dull thump
  38: [{ cut: 'mosin', g: 1.15, rate: 0.9 }, { cut: 'far', g: 0.45, rate: 0.85, wait: 0.03 }, { cut: 'cock', g: 0.18, rate: 1.05, wait: 0.75 }], // Mosin-Nagant, 7.62x54
};
const BY_KIND = { pistol: 1, auto: 18, shotgun: 4, sniper: 8, proj: 3 } as const;

/** Shots, reloads and explosions are recordings; small interface sounds are synthesised. */
export class Sound {
  private ctx = new AudioContext();
  private out = this.ctx.createGain();
  private noise: AudioBuffer;
  private spin: { gain: GainNode; osc: OscillatorNode } | null = null;
  private active = 0;
  private tape: AudioBuffer | null = null;
  /** Where each cut really starts: decoders shift MP3 by a few hundredths of a second. */
  private starts = new Map<Cut, [number, number][]>();
  private last = -1;

  constructor() {
    const comp = this.ctx.createDynamicsCompressor();
    this.out.connect(comp).connect(this.ctx.destination);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    void this.load().catch(() => { /* the game stays playable without shots */ });
  }
  private async load(): Promise<void> {
    const b = await file;
    if (!b) return;
    const tape = await this.ctx.decodeAudioData(b.slice(0)), x = tape.getChannelData(0), sr = tape.sampleRate;
    for (const [name, list] of Object.entries(cuts)) this.starts.set(name as Cut, list.map(([at, dur]) => {
      let i = Math.max(0, Math.floor((at - 0.03) * sr));
      const end = Math.min(x.length, i + 0.16 * sr);
      while (i < end && Math.abs(x[i]) < 0.12) i++;
      return [i < end ? Math.max(0, i / sr - 0.003) : at, dur];
    }));
    this.tape = tape;
  }
  private cut(d: AudioNode, l: Layer): void {
    if (!this.tape) return;
    const list = this.starts.get(l.cut)!;
    let n = Math.floor(Math.random() * list.length);
    if (n === this.last && list.length > 1) n = (n + 1) % list.length; // never the same take twice in a row
    this.last = n;
    const [at, dur] = list[n], s = this.ctx.createBufferSource(), g = this.ctx.createGain(), rate = (l.rate ?? 1) * (0.98 + Math.random() * 0.04);
    s.buffer = this.tape;
    s.playbackRate.value = rate;
    g.gain.value = l.g;
    if (l.low) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = l.low;
      s.connect(f).connect(g);
    } else s.connect(g);
    g.connect(d);
    this.track(s);
    s.start(this.ctx.currentTime + (l.wait ?? 0), at, dur);
  }

  /** A shot or a swing. Distant shots lose their crack, as they do in the open. */
  shot(w: WeaponDef, at?: Vec3): void {
    if (this.ctx.state !== 'running' || this.active > 70) return;
    if (w.kind === 'melee') { this.burst(this.dest(at), 0.3, 0.18, 500, 2400, 'bandpass'); return; }
    const d = this.dest(at, true);
    for (const l of GUNS[w.id] ?? GUNS[BY_KIND[w.cat ?? 'auto']]) if (!at || !l.wait || l.wait < 0.1) this.cut(d, l);
  }
  reload(w: WeaponDef): void {
    if (this.ctx.state !== 'running') return;
    this.cut(this.out, w.single ? { cut: 'cock', g: 0.3, rate: 1.25 } : { cut: w.cat === 'pistol' || w.id === 11 ? 'pistolReload' : 'rifleReload', g: 0.4 });
  }

  resume(): void { void this.ctx.resume(); }
  volume(v: number): void { this.out.gain.value = v * 0.8; }

  listener(p: Vec3, f: Vec3): void {
    this.ear = p;
    const l = this.ctx.listener;
    if (!l.positionX) return;
    l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
    l.forwardX.value = f.x; l.forwardY.value = f.y; l.forwardZ.value = f.z;
    l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
  }

  private ear: Vec3 = { x: 0, y: 0, z: 0 };
  private dest(at?: Vec3, shot = false): AudioNode {
    if (!at) return this.out;
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = shot ? 320 : 180; // gunfire carries further than steps and hits
    p.rolloffFactor = shot ? 1 : 1.3;
    p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z;
    p.connect(this.out);
    if (!shot) return p;
    const f = this.ctx.createBiquadFilter(), far = Math.hypot(at.x - this.ear.x, at.y - this.ear.y, at.z - this.ear.z);
    f.type = 'lowpass';
    f.frequency.value = Math.max(1400, 18000 * Math.exp(-far / 900));
    f.connect(p);
    return f;
  }

  private env(g: number, dur: number, d: AudioNode, delay = 0): { node: GainNode; t: number } {
    const t = this.ctx.currentTime + delay, node = this.ctx.createGain();
    node.gain.setValueAtTime(0, t);
    node.gain.linearRampToValueAtTime(g, t + 0.002);
    node.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    node.connect(d);
    return { node, t };
  }
  private burst(d: AudioNode, g: number, dur: number, f0: number, f1: number, type: BiquadFilterType = 'lowpass', delay = 0): void {
    const e = this.env(g, dur, d, delay), s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter();
    s.buffer = this.noise;
    f.type = type;
    f.frequency.setValueAtTime(f0, e.t);
    f.frequency.exponentialRampToValueAtTime(f1, e.t + dur);
    s.connect(f).connect(e.node);
    this.track(s);
    s.start(e.t, Math.random() * 0.5, dur + 0.05);
  }
  private tone(d: AudioNode, g: number, dur: number, f0: number, f1: number, type: OscillatorType = 'sine', delay = 0): void {
    const e = this.env(g, dur, d, delay), o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, e.t);
    o.frequency.exponentialRampToValueAtTime(f1, e.t + dur);
    o.connect(e.node);
    this.track(o);
    o.start(e.t);
    o.stop(e.t + dur + 0.02);
  }
  private track(n: AudioScheduledSourceNode): void { this.active++; n.onended = () => { this.active--; }; }

  play(name: string, at?: Vec3): void {
    if (this.ctx.state !== 'running' || this.active > 70) return;
    const d = this.dest(at);
    switch (name) {
      case 'boom':
        this.cut(d, { cut: 'far', g: 0.85, rate: 0.42 });
        this.cut(d, { cut: 'nova', g: 0.7, rate: 0.38, low: 1800 });
        this.burst(d, 0.5, 0.9, 1200, 60);
        this.tone(d, 0.6, 0.5, 90, 26);
        break;
      case 'jump': this.burst(d, 0.1, 0.1, 700, 300); break;
      case 'land': this.burst(d, 0.2, 0.1, 420, 120); break;
      case 'step': this.burst(d, 0.09, 0.06, 900 + Math.random() * 400, 250); break;
      case 'hit': this.tone(d, 0.35, 0.08, 1250, 900, 'triangle'); break;
      case 'crit': this.tone(d, 0.4, 0.3, 1700, 1650, 'triangle'); this.tone(d, 0.3, 0.35, 2550, 2500, 'sine', 0.03); break;
      case 'kill': this.tone(d, 0.35, 0.12, 880, 860, 'triangle'); this.tone(d, 0.35, 0.25, 1320, 1300, 'triangle', 0.09); break;
      case 'level': this.tone(d, 0.22, 0.09, 700, 720, 'triangle'); this.tone(d, 0.22, 0.14, 1050, 1060, 'triangle', 0.07); break;
      case 'hurt': this.burst(d, 0.4, 0.12, 900, 200); break;
      case 'pickup': this.tone(d, 0.25, 0.1, 620, 640, 'triangle'); this.tone(d, 0.25, 0.16, 930, 940, 'triangle', 0.08); break;
      case 'dry': this.burst(d, 0.12, 0.03, 2400, 2000, 'bandpass'); break;
      case 'zoom': this.burst(d, 0.08, 0.05, 3000, 1500, 'bandpass'); break;
      case 'good': [523, 659, 784, 1047].forEach((f, i) => this.tone(d, 0.28, 0.4, f, f, 'triangle', i * 0.12)); break;
      case 'bad': [440, 370, 311].forEach((f, i) => this.tone(d, 0.28, 0.45, f, f * 0.98, 'triangle', i * 0.17)); break;
      case 'unlock': this.tone(d, 0.3, 0.5, 660, 660, 'triangle'); this.tone(d, 0.3, 0.6, 990, 990, 'triangle', 0.15); break;
    }
  }

  /** Continuous barrel whine of the local minigun. */
  whine(k: number): void {
    if (k <= 0 && !this.spin) return;
    if (!this.spin) {
      const gain = this.ctx.createGain(), osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      gain.gain.value = 0;
      osc.connect(gain).connect(this.out);
      osc.start();
      this.spin = { gain, osc };
    }
    this.spin.gain.gain.setTargetAtTime(k * 0.05, this.ctx.currentTime, 0.03);
    this.spin.osc.frequency.setTargetAtTime(50 + k * 130, this.ctx.currentTime, 0.03);
  }
}
