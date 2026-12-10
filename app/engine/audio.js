'use strict';
// Sound fingerprints: 8 kHz mono, a 1024-sample window every 256 samples (32 ms). 33 bands from 250 Hz to 3.4 kHz
// give 32 bits per step: whether the energy difference between neighbouring bands rose or fell since the step
// before (Haitsma & Kalker). A line someone says is found by sliding its bits along a video's bits.
const RATE = 8000, N = 1024, HOP = 256, BANDS = 33;
const STEP = HOP / RATE; // seconds per fingerprint step

const win = new Float32Array(N);
for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
const edges = [];
for (let b = 0; b <= BANDS; b++) {
  const f = 250 * Math.pow(3400 / 250, b / BANDS);
  edges.push(Math.max(1, Math.round((f / RATE) * N)));
}
// radix-2 FFT, in place
const rev = new Uint16Array(N);
for (let i = 0, j = 0; i < N; i++) { rev[i] = j; let bit = N >> 1; while (j & bit) { j ^= bit; bit >>= 1; } j |= bit; }
const cosT = new Float32Array(N / 2), sinT = new Float32Array(N / 2);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos((2 * Math.PI * i) / N); sinT[i] = -Math.sin((2 * Math.PI * i) / N); }
function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cosT[k] - im[b] * sinT[k], ti = re[b] * sinT[k] + im[b] * cosT[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}

/** Streams 16-bit 8 kHz mono samples in; collects one 32-bit word per step. */
function makeFingerprinter() {
  const buf = new Float32Array(N); let fill = 0;
  const re = new Float32Array(N), im = new Float32Array(N);
  let prev = null; const words = []; let leftover = null; let energy = 0;
  function step() {
    for (let i = 0; i < N; i++) { re[i] = buf[i] * win[i]; im[i] = 0; }
    fft(re, im);
    const e = new Float32Array(BANDS);
    let tot = 0;
    for (let b = 0; b < BANDS; b++) { let s = 0; for (let k = edges[b]; k < edges[b + 1]; k++) s += re[k] * re[k] + im[k] * im[k]; e[b] = s; tot += s; }
    energy = tot;
    let w = 0;
    if (prev) for (let b = 0; b < 32; b++) { const d = (e[b] - e[b + 1]) - (prev[b] - prev[b + 1]); if (d > 0) w |= (1 << b); }
    prev = e;
    words.push(tot < 1e-3 ? 0 : (w >>> 0)); // silence: all zero bits, and marked silent below
  }
  return {
    push(chunk) { // Buffer of s16le
      let b = chunk;
      if (leftover) { b = Buffer.concat([leftover, chunk]); leftover = null; }
      const n = b.length >> 1;
      if (b.length & 1) leftover = b.subarray(b.length - 1);
      for (let i = 0; i < n; i++) {
        buf[fill++] = b.readInt16LE(i * 2) / 32768;
        if (fill === N) { step(); buf.copyWithin(0, HOP); fill = N - HOP; }
      }
    },
    done() { return Uint32Array.from(words); }
  };
}

function pop(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }

/** Best places a query's bits fit in a video's bits: [{at (seconds), ber}] (bit error rate: 0 = identical, 0.5 = noise). */
function search(q, v, o = {}) {
  const n = q.length, m = v.length, out = [];
  if (n < 16 || m < n) return out;
  // skip silent steps of the query (zero words) so silence doesn't match silence
  const use = []; for (let i = 0; i < n; i++) if (q[i] !== 0) use.push(i);
  if (use.length < 16) return out;
  const bits = use.length * 32, lim = o.maxBer || 0.36;
  const scores = new Float32Array(m - n + 1);
  for (let s = 0; s <= m - n; s++) {
    let d = 0;
    for (let k = 0; k < use.length; k++) { const i = use[k]; d += pop((q[i] ^ v[s + i]) >>> 0); }
    scores[s] = d / bits;
  }
  // best minima, at least 2 s apart
  const order = Array.from(scores.keys()).filter((s) => scores[s] < lim).sort((a, b) => scores[a] - scores[b]);
  for (const s of order) {
    if (out.some((x) => Math.abs(x.step - s) < 2 / STEP)) continue;
    out.push({ step: s, at: s * STEP, ber: scores[s] });
    if (out.length >= (o.top || 5)) break;
  }
  return out;
}

/** A query's fingerprints at four offsets within one step: whichever lines up best with the video's steps wins. */
function fingerprints(s16) {
  const out = [];
  for (const off of [0, 64, 128, 192]) { const fp = makeFingerprinter(); fp.push(s16.subarray(off * 2)); out.push(fp.done()); }
  return out;
}
function searchAll(qs, v, o = {}) {
  const all = [];
  qs.forEach((q, k) => search(q, v, o).forEach((h) => all.push(Object.assign(h, { at: h.at - (k * 64) / RATE }))));
  all.sort((a, b) => a.ber - b.ber);
  const out = [];
  for (const h of all) { if (out.some((x) => Math.abs(x.at - h.at) < 2)) continue; out.push(h); if (out.length >= (o.top || 5)) break; }
  return out;
}
const soundLevel = (ber) => (ber <= 0.15 ? 'sure' : ber <= 0.21 ? 'likely' : ber <= 0.26 ? 'maybe' : null);

module.exports = { RATE, STEP, makeFingerprinter, search, fingerprints, searchAll, soundLevel };
