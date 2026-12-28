import type { Vec3 } from '../../shared/math.ts';

/** Every sound is synthesised, so there are no audio files to load or license. */
export class Sound {
  private ctx = new AudioContext();
  private out = this.ctx.createGain();
  private noise: AudioBuffer;
  private spin: { gain: GainNode; osc: OscillatorNode } | null = null;
  private active = 0;

  constructor() {
    const comp = this.ctx.createDynamicsCompressor();
    this.out.connect(comp).connect(this.ctx.destination);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  resume(): void { void this.ctx.resume(); }
  volume(v: number): void { this.out.gain.value = v * 0.8; }

  listener(p: Vec3, f: Vec3): void {
    const l = this.ctx.listener;
    if (!l.positionX) return;
    l.positionX.value = p.x; l.positionY.value = p.y; l.positionZ.value = p.z;
    l.forwardX.value = f.x; l.forwardY.value = f.y; l.forwardZ.value = f.z;
    l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
  }

  private dest(at?: Vec3): AudioNode {
    if (!at) return this.out;
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 180;
    p.rolloffFactor = 1.3;
    p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z;
    p.connect(this.out);
    return p;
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
      case 'w0': case 'w4': this.burst(d, 0.9, 0.28, 5200, 260); this.tone(d, 0.7, 0.16, 170, 45); this.burst(d, 0.16, 0.05, 2600, 1800, 'bandpass', 0.3); break;
      case 'w1': this.burst(d, 0.5, 0.12, 6500, 700); this.tone(d, 0.35, 0.07, 330, 90, 'square'); break;
      case 'w3': this.burst(d, 0.8, 0.5, 1500, 170); this.tone(d, 0.7, 0.28, 210, 42); break;
      case 'w6': this.burst(d, 0.42, 0.09, 4200, 500); this.tone(d, 0.35, 0.06, 150, 60, 'square'); break;
      case 'w8': this.burst(d, 1, 0.55, 8000, 200); this.tone(d, 0.8, 0.2, 260, 40); this.burst(d, 0.2, 0.07, 3000, 1500, 'bandpass', 0.7); break;
      case 'w9': this.burst(d, 0.35, 0.09, 5600, 900); this.tone(d, 0.25, 0.05, 400, 120, 'square'); break;
      case 'w2': case 'w5': case 'w7': case 'w10': this.burst(d, 0.3, 0.18, 500, 2400, 'bandpass'); break;
      case 'boom': this.burst(d, 1.3, 0.9, 1900, 60); this.tone(d, 1.2, 0.5, 120, 26); break;
      case 'reload': this.burst(d, 0.14, 0.04, 3000, 2000, 'bandpass'); this.burst(d, 0.18, 0.05, 1800, 1200, 'bandpass', 0.12); break;
      case 'jump': this.burst(d, 0.1, 0.1, 700, 300); break;
      case 'jump2': this.burst(d, 0.25, 0.18, 600, 2600, 'bandpass'); break;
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
