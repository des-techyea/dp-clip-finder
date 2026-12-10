'use strict';
// Reading a video once: four small grey pictures a second (about 2300 pixels each, the video's own shape) and the
// fingerprint of its sound, kept as a .dpscan file named after the video's content key, so a moved or renamed video
// is never read again. A scan answers searches on its own; the video itself is only needed to save a clip.
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ff = require('./ff');
const audio = require('./audio');

const FPS = 4;            // pictures per second kept
const BUDGET = 2304;      // pixels per picture (64 × 36 for 16:9)
const MAGIC = 'DPCS1\n';

function thumbSize(w, h) {
  const a = w && h ? w / h : 16 / 9;
  let tw = Math.max(16, Math.round(Math.sqrt(BUDGET * a)));
  let th = Math.max(16, Math.round(BUDGET / tw));
  return { tw, th };
}

/** Reads a video. o.onProgress(fraction, seconds read); o.control gets {pause, resume, stop}. Resolves a scan. */
function read(file, info, key, o = {}) {
  return new Promise((resolve, reject) => {
    const { tw, th } = thumbSize(info.w, info.h);
    const fsz = tw * th;
    const vargs = ['-hide_banner', '-nostdin', '-loglevel', 'error', ...ff.hw(), '-i', file,
      '-map', '0:v:0', '-vf', `fps=${FPS},scale=${tw}:${th}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'];
    const aargs = ['-map', '0:a:0', '-ac', '1', '-ar', String(audio.RATE), '-f', 's16le'];
    // one decode for both on a Mac (a 4th pipe); Windows has no such pipe, so the sound is read by a second ffmpeg
    const split = (ff.WIN || process.env.DPCF_SPLIT_AUDIO === '1') && info.hasAudio;
    const args = vargs.slice();
    if (info.hasAudio && !split) args.push(...aargs, 'pipe:3');
    const ch = cp.spawn(ff.ffmpegPath(), args, { stdio: split || !info.hasAudio ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true });
    const ach = split ? cp.spawn(ff.ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-vn', ...aargs, 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }) : null;
    const audioOut = info.hasAudio ? (split ? ach.stdout : ch.stdio[3]) : null;
    let stopped = false, paused = false;
    const kill = (c) => { try { if (c) c.kill('SIGKILL'); } catch (e) { /* gone */ } };
    // pausing = not reading: ffmpeg waits on its full pipe and uses no processor meanwhile
    if (o.control) Object.assign(o.control, {
      pause() { if (!paused) { paused = true; ch.stdout.pause(); if (audioOut) audioOut.pause(); } },
      resume() { if (paused) { paused = false; ch.stdout.resume(); if (audioOut) audioOut.resume(); } },
      stop() { stopped = true; kill(ch); kill(ach); },
    });
    // frames: keep one when it differs from the last kept one (a still shot costs one picture) or every 2 s
    const times = [], frames = [];
    let pending = Buffer.alloc(0), n = 0, last = null, lastT = -9;
    const expect = Math.max(1, info.duration * FPS);
    let lastTell = 0;
    ch.stdout.on('data', (d) => {
      pending = pending.length ? Buffer.concat([pending, d]) : d;
      while (pending.length >= fsz) {
        const f = new Uint8Array(pending.subarray(0, fsz));
        pending = pending.subarray(fsz);
        const t = n / FPS; n++;
        let diff = 999;
        if (last) { let s = 0; for (let i = 0; i < fsz; i += 3) s += Math.abs(f[i] - last[i]); diff = s / (fsz / 3); }
        if (diff > 1.2 || t - lastT >= 2) { times.push(t); frames.push(f); last = f; lastT = t; }
      }
      const now = Date.now();
      if (o.onProgress && now - lastTell > 250) { lastTell = now; o.onProgress(Math.min(0.999, n / expect), n / FPS); }
    });
    const fp = audio.makeFingerprinter();
    let audioDone = !split;
    const audioEnded = new Promise((res) => { if (!split) return res(); ach.on('close', () => { audioDone = true; res(); }); ach.on('error', () => res()); });
    if (audioOut) audioOut.on('data', (d) => fp.push(d));
    let err = '';
    ch.stderr.on('data', (d) => { err += d; if (err.length > 1e5) err = err.slice(-5e4); });
    ch.on('error', reject);
    ch.on('close', async (code) => {
      if (!audioDone) await audioEnded;
      if (stopped) return reject(Object.assign(new Error('Stopped.'), { stopped: true }));
      if (!frames.length) return reject(new Error(`Couldn’t read ${path.basename(file)}${err ? ': ' + err.trim().split('\n').pop() : ''}.`));
      const thumbs = new Uint8Array(frames.length * fsz);
      frames.forEach((f, i) => thumbs.set(f, i * fsz));
      resolve({
        hdr: { v: 1, key, name: path.basename(file), size: fs.statSync(file).size, duration: info.duration || n / FPS, w: info.w, h: info.h, fps: info.fps, tw, th, frames: frames.length, read: n, hasAudio: !!info.hasAudio, audioStep: audio.STEP, created: Date.now(), code },
        times: Float32Array.from(times), thumbs, audio: info.hasAudio ? fp.done() : new Uint32Array(0),
      });
    });
  });
}

function encode(scan) {
  const h = Buffer.from(JSON.stringify(Object.assign({}, scan.hdr, { audioLen: scan.audio.length })));
  const len = Buffer.alloc(4); len.writeUInt32LE(h.length);
  const raw = Buffer.concat([Buffer.from(MAGIC), len, h,
    Buffer.from(scan.times.buffer, scan.times.byteOffset, scan.times.byteLength),
    Buffer.from(scan.thumbs.buffer, scan.thumbs.byteOffset, scan.thumbs.byteLength),
    Buffer.from(scan.audio.buffer, scan.audio.byteOffset, scan.audio.byteLength)]);
  return zlib.gzipSync(raw, { level: 3 });
}
function decode(buf) {
  const raw = zlib.gunzipSync(buf);
  if (raw.subarray(0, MAGIC.length).toString() !== MAGIC) throw new Error('This isn’t a DP Clip Finder scan.');
  let at = MAGIC.length;
  const hl = raw.readUInt32LE(at); at += 4;
  const hdr = JSON.parse(raw.subarray(at, at + hl).toString()); at += hl;
  const copy = (bytes) => { const b = new Uint8Array(bytes); b.set(raw.subarray(at, at + bytes)); at += bytes; return b.buffer; };
  const times = new Float32Array(copy(hdr.frames * 4));
  const thumbs = new Uint8Array(copy(hdr.frames * hdr.tw * hdr.th));
  const au = new Uint32Array(copy((hdr.audioLen || 0) * 4));
  return { hdr, times, thumbs, audio: au };
}
const save = (file, scan) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.part'; fs.writeFileSync(tmp, encode(scan)); fs.renameSync(tmp, file); };
const load = (file) => decode(fs.readFileSync(file));

module.exports = { read, save, load, encode, decode, thumbSize, FPS };
