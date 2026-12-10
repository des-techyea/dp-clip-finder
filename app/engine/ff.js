'use strict';
// DP Clip Finder: ffmpeg helpers (the bundled ffmpeg, or one on the PATH while developing).
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAC = process.platform === 'darwin';
const WIN = process.platform === 'win32';
const EXE = WIN ? 'ffmpeg.exe' : 'ffmpeg';
let FFMPEG = null;
function ffmpegPath() {
  if (FFMPEG) return FFMPEG;
  const c = [process.env.DPCF_FFMPEG,
    process.resourcesPath && path.join(process.resourcesPath, 'bin', EXE),
    path.join(__dirname, '..', 'bin', EXE),
    '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].filter(Boolean);
  FFMPEG = c.find((f) => { try { return fs.statSync(f).isFile(); } catch (e) { return false; } }) || 'ffmpeg';
  return FFMPEG;
}
function setFfmpeg(p) { FFMPEG = p || null; }
// hardware decoding (Apple chips: VideoToolbox; Windows: the graphics card, whichever it has); ffmpeg falls back by itself
const hw = () => (process.env.DPCF_NO_HW === '1' ? [] : MAC ? ['-hwaccel', 'videotoolbox'] : WIN ? ['-hwaccel', 'auto'] : []);

/** Runs ffmpeg; resolves {code, out(Buffer), err(string)}. o.onErr(line) gets stderr lines; o.signal aborts. */
function run(args, o = {}) {
  return new Promise((resolve, reject) => {
    const ch = cp.spawn(ffmpegPath(), ['-hide_banner', '-nostdin', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out = []; let err = ''; let partial = '';
    ch.stdout.on('data', (d) => { if (o.onData) o.onData(d); else out.push(d); });
    ch.stderr.on('data', (d) => {
      const s = d.toString(); err += s; if (err.length > 2e6) err = err.slice(-1e6);
      if (o.onErr) { partial += s; const lines = partial.split(/\r|\n/); partial = lines.pop(); lines.forEach((l) => l && o.onErr(l)); }
    });
    ch.on('error', reject);
    ch.on('close', (code) => resolve({ code, out: Buffer.concat(out), err }));
    if (o.track) o.track(ch);
  });
}

/** What a file is: duration, size of the picture (as shown, so a phone video's rotation counts), frame rate, sound. */
async function probe(file) {
  const r = await run(['-i', file]);
  const e = r.err;
  const dm = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(e);
  const vm = /Stream #\d+:\d+[^\n]*?: Video: ([^\n]+)/.exec(e);
  const am = /Stream #\d+:\d+[^\n]*?: Audio: /.test(e);
  if (!vm && !am) {
    const why = /No such file|Permission denied|Invalid data found|does not contain any stream/.exec(e);
    throw Object.assign(new Error(why ? `Can’t read ${path.basename(file)}: ${why[0].toLowerCase()}.` : `Can’t read ${path.basename(file)}: it isn’t a video, picture or sound ffmpeg knows.`), { code: 'UNREADABLE' });
  }
  let w = 0, h = 0, fps = 0, codec = '';
  if (vm) {
    const line = vm[1];
    codec = line.split(/[ ,(]/)[0];
    const sm = /, (\d{2,5})x(\d{2,5})/.exec(line); if (sm) { w = +sm[1]; h = +sm[2]; }
    const fm = /, ([\d.]+) fps/.exec(line) || /, ([\d.]+) tbr/.exec(line); if (fm) fps = +fm[1];
    const rot = /rotation of (-?[\d.]+)/.exec(e) || /rotate\s*:\s*(-?\d+)/.exec(e);
    if (rot && Math.abs(Math.round(+rot[1])) % 180 === 90) { const t = w; w = h; h = t; }
  }
  const duration = dm ? (+dm[1]) * 3600 + (+dm[2]) * 60 + (+dm[3]) : 0;
  const still = !!vm && (/^(png|mjpeg|webp|bmp|tiff|gif|jpeg)$/.test(codec) && (duration <= 0.05 || /image2|png_pipe|jpeg_pipe|webp_pipe|bmp_pipe/.test(e)));
  return { duration, w, h, fps: fps || 25, codec, hasVideo: !!vm, hasAudio: am, still };
}

/** A content key: the same video gives the same key after a move or a rename. */
function keyOf(file) {
  const st = fs.statSync(file);
  const fd = fs.openSync(file, 'r');
  try {
    const hsh = crypto.createHash('sha1');
    hsh.update(String(st.size));
    const n = 65536, buf = Buffer.alloc(n);
    for (const at of [0, Math.floor(st.size / 2), Math.max(0, st.size - n)]) {
      const got = fs.readSync(fd, buf, 0, n, at);
      hsh.update(buf.subarray(0, got));
    }
    return hsh.digest('hex').slice(0, 24);
  } finally { fs.closeSync(fd); }
}

/** One picture (or a video's frame at t) as grey pixels, at most maxW wide. */
async function grayFrame(file, o = {}) {
  const maxW = o.maxW || 320;
  const p = o.info || await probe(file);
  let w = p.w || maxW, h = p.h || maxW;
  const k = Math.min(1, maxW / w);
  const ow = Math.max(8, Math.round(w * k / 2) * 2), oh = Math.max(8, Math.round(h * k / 2) * 2);
  const args = [];
  if (o.t != null && !p.still) args.push('-ss', String(Math.max(0, o.t)));
  args.push('-i', file, '-frames:v', '1', '-vf', `scale=${ow}:${oh}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1');
  const r = await run(args);
  if (r.out.length < ow * oh) throw new Error(`Couldn’t read a picture from ${path.basename(file)}.`);
  return { w: ow, h: oh, px: new Uint8Array(r.out.buffer, r.out.byteOffset, ow * oh) };
}

module.exports = { ffmpegPath, setFfmpeg, hw, run, probe, keyOf, grayFrame, MAC, WIN };
