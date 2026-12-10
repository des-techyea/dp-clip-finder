'use strict';
// Searching: the scans are spread over worker threads (one per few processor cores), each answering with its best
// moments; the best of those are then checked on the real video, frame by frame, for the exact frame and the
// confidence (Sure, Likely, Maybe).
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const ff = require('./ff');
const match = require('./match');

class Pool {
  constructor(n) {
    this.n = n || Math.max(1, Math.min(8, os.cpus().length - 2));
    this.workers = []; this.idle = []; this.queue = []; this.calls = new Map(); this.seq = 0;
  }
  start() {
    if (this.workers.length) return;
    for (let i = 0; i < this.n; i++) {
      const w = new Worker(path.join(__dirname, 'worker.js'));
      w.on('message', (m) => { const c = this.calls.get(m.id); this.calls.delete(m.id); this.idle.push(w); this.pump(); if (c) (m.ok ? c.res(m) : c.rej(new Error(m.error))); });
      w.on('error', (e) => { for (const [id, c] of this.calls) if (c.w === w) { this.calls.delete(id); c.rej(e); } });
      this.workers.push(w); this.idle.push(w);
    }
  }
  call(msg) {
    this.start();
    return new Promise((res, rej) => { this.queue.push({ msg, res, rej }); this.pump(); });
  }
  pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.shift(), job = this.queue.shift(), id = ++this.seq;
      this.calls.set(id, { res: job.res, rej: job.rej, w });
      w.postMessage(Object.assign({ id }, job.msg));
    }
  }
  stop() { this.workers.forEach((w) => w.terminate()); this.workers = []; this.idle = []; this.queue = []; }
}

const flat = (variants) => variants.map((v) => ({ S: v.I.S, Q: v.I.Q, w: v.I.w, h: v.I.h, region: v.region, aspect: v.aspect }));

/** Real frames around t (±span s), grey, about 256 wide, each with its exact time. */
async function framesAround(file, info, t, span) {
  const fw = 256, fh = Math.max(16, Math.round((fw * (info.h || 9)) / (info.w || 16) / 2) * 2);
  const at = Math.max(0, t - span);
  const r = await ff.run([...ff.hw(), '-ss', at.toFixed(3), '-i', file, '-t', (2 * span).toFixed(3), '-an', '-vf', `scale=${fw}:${fh}:flags=area,format=gray,showinfo`, '-f', 'rawvideo', 'pipe:1']);
  const pts = []; const re = /pts_time:\s*(-?[\d.]+)/g; let m;
  while ((m = re.exec(r.err))) pts.push(+m[1]);
  const fsz = fw * fh, n = Math.floor(r.out.length / fsz), frames = [];
  for (let i = 0; i < n; i++) frames.push({ t: at + (pts[i] != null ? pts[i] : i / (info.fps || 25)), px: new Uint8Array(r.out.buffer, r.out.byteOffset + i * fsz, fsz) });
  return { frames, fw, fh };
}

/** The exact frame on the video itself. */
async function refine(file, info, variants, cand) {
  const q = variants[cand.variant];
  const { frames, fw, fh } = await framesAround(file, info, cand.t, 0.7);
  if (!frames.length) return null;
  const c = match.passC(frames, fw, fh, q, cand);
  return c.score > -1 ? c : null;
}

const levels = (s) => (s >= 0.8 ? 'sure' : s >= 0.66 ? 'likely' : s >= 0.52 ? 'maybe' : null);
// scans alone (no video here to check on) are smaller pictures: a bit stricter
const levelsScan = (s) => (s >= 0.86 ? 'likely' : s >= 0.72 ? 'maybe' : null);

module.exports = { Pool, flat, refine, framesAround, levels, levelsScan };
