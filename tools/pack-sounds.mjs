// Cuts single shots out of real recordings and packs them into one small MP3 plus a table of where each one starts.
// Sources, both CC0:
//   Free Firearm Sound Library, https://opengameart.org/content/the-free-firearm-sound-library
//   Gun reload sounds, https://opengameart.org/content/gun-reload-sounds
// Usage: npm i --no-save @breezystack/lamejs
//        node tools/pack-sounds.mjs <folder with the unpacked library> <folder with the reload sounds>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The encoder may live outside the project: LAME_FROM names a folder with its own node_modules.
const { Mp3Encoder } = await import(pathToFileURL(join(process.env.LAME_FROM ?? '.', 'node_modules/@breezystack/lamejs/dist/lamejs.js')).href);
const RATE = 44100, out = join(import.meta.dirname, '../client/src/assets');

// name: [file, seconds to keep, how many shots]. "Near" microphones, except the revolver's and the explosion's extra tail.
const CUTS = {
  ppq: ['X_39P', 0.9, 3], bersa: ['F_47P', 0.9, 2], m1911: ['A_42P', 1, 2], sw642: ['V_27P', 0.9, 2], ppsh: ['P_30P', 0.7, 4], ak47: ['C_28P', 0.9, 4],
  nova: ['O_21P', 1.2, 2], daly: ['H_21P', 1.2, 2], tikka: ['W_29P', 1.6, 2], mosin: ['M_21P', 1.8, 3], far: ['M_26P', 2, 1],
  pistolReload: ['gunreload1', 1.6, 0], rifleReload: ['assaultriflereload1_0', 1.6, 0], cock: ['shotguncock_0', 0.5, 0],
};

const files = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(d, e.name)) : /\.wav$/i.test(e.name) ? [join(d, e.name)] : []));
const found = new Map(process.argv.slice(2).flatMap(files).map(f => [basename(f, '.wav'), f]));

/** First channel of a PCM file. */
function read(f) {
  const b = readFileSync(f);
  let o = 12, ch = 1, rate = RATE, by = 2, data;
  while (o + 8 <= b.length) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4);
    if (id === 'fmt ') { ch = b.readUInt16LE(o + 10); rate = b.readUInt32LE(o + 12); by = b.readUInt16LE(o + 22) / 8; }
    if (id === 'data') data = b.subarray(o + 8, o + 8 + n);
    o += 8 + n + (n & 1);
  }
  const x = new Float32Array(Math.floor(data.length / by / ch));
  for (let i = 0; i < x.length; i++) x[i] = data.readIntLE(i * ch * by, by) / 2 ** (by * 8 - 1);
  return { x, rate };
}
/** Starts of the shots: jumps in level after a quiet second. */
function shots(x, rate) {
  const h = Math.round(rate * 0.002), e = [];
  for (let i = 0; i + h < x.length; i += h) { let m = 0; for (let k = 0; k < h; k++) m = Math.max(m, Math.abs(x[i + k])); e.push(m); }
  const top = Math.max(...e), on = [];
  e.forEach((v, i) => { if (v > top * 0.3 && (!on.length || (i - on.at(-1)) * h > rate)) on.push(i); });
  // Step back to where the shot rises out of the background.
  return on.map(i => { while (i > 0 && e[i - 1] > top * 0.05) i--; return i * h; });
}
/** Windowed-sinc resampling, so nothing above hearing folds back as noise. */
function resample(x, rate, from, seconds) {
  const step = rate / RATE, cut = Math.min(1, 1 / step) * 0.95, W = 24, y = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < y.length; i++) {
    const t = from + i * step, c = Math.floor(t);
    let s = 0;
    for (let k = c - W + 1; k <= c + W; k++) {
      const d = t - k, a = Math.PI * d * cut;
      if (k >= 0 && k < x.length) s += x[k] * (a ? Math.sin(a) / a : 1) * cut * (0.5 + 0.5 * Math.cos((Math.PI * d) / (W + 1)));
    }
    y[i] = s;
  }
  return y;
}

/** Take out wind and handling rumble, which would otherwise eat the loudness of the crack. */
function highpass(y, hz) {
  const a = 1 / (1 + (2 * Math.PI * hz) / RATE);
  for (let pass = 0; pass < 2; pass++) for (let i = 1, px = y[0], py = 0; i < y.length; i++) { const v = y[i]; py = a * (py + v - px); px = v; y[i] = py; }
  y[0] = 0;
  return y;
}

const GAP = 0.15, parts = [new Float32Array(GAP * RATE)], table = {};
let at = GAP;
for (const [name, [file, seconds, count]] of Object.entries(CUTS)) {
  const { x, rate } = read(found.get(file)), starts = count ? shots(x, rate).slice(0, count) : [0];
  table[name] = [];
  for (const s of starts) {
    const y = highpass(resample(x, rate, s - rate * 0.002, Math.min(seconds, (x.length - s) / rate)), 110);
    // Same loudness for every shot, measured over its first tenth of a second; a soft limit tames the crack.
    const n = Math.min(y.length, RATE * 0.1), rms = Math.sqrt(y.subarray(0, n).reduce((a, v) => a + v * v, 0) / n), peak = y.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    const gain = count ? 0.32 / rms : 0.7 / peak;
    for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * gain) * 0.95 * Math.min(1, ((y.length - i) / y.length) * 2.5) ** 1.5;
    table[name].push([Number(at.toFixed(4)), Number((y.length / RATE).toFixed(4))]);
    parts.push(y, new Float32Array(Math.round(GAP * RATE)));
    at += y.length / RATE + Math.round(GAP * RATE) / RATE;
  }
  console.log(name.padEnd(13), basename(file), table[name].length);
}
const pcm = Int16Array.from(parts.flatMap(p => [...p]), v => Math.max(-32767, Math.min(32767, v * 32767)));
const enc = new Mp3Encoder(1, RATE, 112), mp3 = [];
for (let i = 0; i < pcm.length; i += 1152) mp3.push(Buffer.from(enc.encodeBuffer(pcm.subarray(i, i + 1152))));
mp3.push(Buffer.from(enc.flush()));
writeFileSync(join(out, 'guns.mp3'), Buffer.concat(mp3));
writeFileSync(join(out, 'guns.json'), JSON.stringify(table));
console.log(`${at.toFixed(1)} s, ${(Buffer.concat(mp3).length / 1024).toFixed(0)} KB`);
