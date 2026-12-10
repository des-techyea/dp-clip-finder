'use strict';
// Saving: a found moment as its own clip (ProRes 422 HQ by default, as After Effects likes it), a small preview to
// play and trim in the app, a still of the found frame, the cuts around a moment ("the whole shot"), and the
// Scenepack maker (a long video cut at every change of shot, each shot saved by itself, in one pass).
const fs = require('fs');
const path = require('path');
const ff = require('./ff');

const FORMATS = {
  prores422hq: { label: 'ProRes 422 HQ', ext: '.mov', v: ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le'], a: ['-c:a', 'pcm_s16le'] },
  prores422: { label: 'ProRes 422', ext: '.mov', v: ['-c:v', 'prores_ks', '-profile:v', '2', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le'], a: ['-c:a', 'pcm_s16le'] },
  prores4444: { label: 'ProRes 4444', ext: '.mov', v: ['-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le'], a: ['-c:a', 'pcm_s16le'] },
  h264: { label: 'H.264 (small files)', ext: '.mp4', v: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', '-pix_fmt', 'yuv420p'], a: ['-c:a', 'aac', '-b:a', '320k'], mp4: true },
  copy: { label: 'Same as the video (fastest, starts on a keyframe)', ext: null, v: ['-c:v', 'copy'], a: ['-c:a', 'copy'] },
};

const safe = (s) => String(s).replace(/[\/\\:*?"<>|#&'%{}$!`@=+^~]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'clip';
function tc(t) { // 62.25 → "1m02.25s"
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}m${s.toFixed(2).padStart(5, '0')}s`;
}
function unique(file) {
  if (!fs.existsSync(file)) return file;
  const ext = path.extname(file), base = file.slice(0, -ext.length);
  for (let i = 2; ; i++) { const f = `${base} ${i}${ext}`; if (!fs.existsSync(f)) return f; }
}

/** progress from ffmpeg's -progress output (out_time_us) */
const progressArgs = ['-progress', 'pipe:2', '-stats_period', '0.25'];
const onProgress = (total, cb) => (line) => { const m = /^out_time_us=(\d+)/.exec(line); if (m && cb && total > 0) cb(Math.min(1, +m[1] / 1e6 / total)); };

/** Saves src from start for dur seconds. Resolves the file written. */
async function saveClip(src, start, dur, outFile, fmtKey, o = {}) {
  const fmt = FORMATS[fmtKey] || FORMATS.prores422hq;
  const ext = fmt.ext || (path.extname(src) || '.mov');
  const out = unique(outFile + ext); // outFile comes without an extension (names can have dots in them)
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const args = [...(fmtKey === 'copy' ? [] : ff.hw()), '-ss', Math.max(0, start).toFixed(3), '-i', src, '-t', dur.toFixed(3),
    '-map', '0:v:0', '-map', '0:a:0?', ...fmt.v, ...fmt.a, ...(fmt.mp4 || ext === '.mp4' ? ['-movflags', '+faststart'] : []),
    '-map_metadata', '-1', ...progressArgs, '-y', out];
  const r = await ff.run(args, { onErr: onProgress(dur, o.onProgress), track: o.track });
  if (r.code !== 0 || !fs.existsSync(out) || fs.statSync(out).size < 1000) {
    try { fs.unlinkSync(out); } catch (e) { /* none */ }
    throw new Error('Saving the clip failed: ' + (r.err.trim().split('\n').filter((l) => !/=/.test(l)).pop() || 'ffmpeg stopped'));
  }
  return out;
}

/** A small H.264 copy to play and trim in the app (Chromium can't play ProRes). */
async function preview(src, start, dur, outFile) {
  if (fs.existsSync(outFile)) return outFile;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = outFile + '.part.mp4';
  const r = await ff.run([...ff.hw(), '-ss', Math.max(0, start).toFixed(3), '-i', src, '-t', dur.toFixed(3), '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', 'scale=-2:min(540\\,ih),format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '12', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-y', tmp]);
  if (r.code !== 0 || !fs.existsSync(tmp)) throw new Error('Couldn’t make the preview.');
  fs.renameSync(tmp, outFile);
  return outFile;
}

/** A still of the frame at t. */
async function still(src, t, outFile, w = 640) {
  if (fs.existsSync(outFile)) return outFile;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const r = await ff.run(['-ss', Math.max(0, t).toFixed(3), '-i', src, '-frames:v', '1', '-vf', `scale=${w}:-2`, '-q:v', '4', '-y', outFile]);
  if (r.code !== 0 || !fs.existsSync(outFile)) throw new Error('Couldn’t make a picture of the frame.');
  return outFile;
}

/** Cuts (changes of shot) in [a, b] of a video, as times. */
async function cutsIn(src, a, b, threshold = 10) {
  const r = await ff.run([...ff.hw(), '-ss', Math.max(0, a).toFixed(3), '-i', src, '-t', (b - a).toFixed(3), '-an', '-vf', `scale=320:-2,scdet=threshold=${threshold}:sc_pass=1,metadata=print`, '-f', 'null', '-']);
  const out = []; const re = /lavfi\.scd\.time=([\d.]+)/g; let m;
  while ((m = re.exec(r.err))) out.push(Math.max(0, a) + +m[1]);
  return out;
}

/** The whole shot around t: [start, end) between the cuts before and after it (at most 30 s each way). */
async function shotAround(src, t, duration) {
  const a = Math.max(0, t - 30), b = Math.min(duration || t + 30, t + 30);
  const cuts = await cutsIn(src, a, b);
  let s = a, e = b;
  for (const c of cuts) { if (c <= t + 0.02 && c > s) s = c; if (c > t + 0.02 && c < e) e = c; }
  return { start: s, end: e };
}

/**
 * Scenepack maker: finds every cut of a video (o.onProgress(f, phase)), then saves every shot as its own clip in
 * outDir in one pass. o.minLen merges shots shorter than it into the next. Resolves {dir, files, cuts}.
 */
async function scenepack(src, info, outDir, o = {}) {
  const total = info.duration || 1;
  const r = await ff.run([...ff.hw(), '-i', src, '-an', '-vf', `scale=320:-2,scdet=threshold=${o.threshold || 10}:sc_pass=1,metadata=print`, ...progressArgs, '-f', 'null', '-'],
    { onErr: onProgress(total, (f) => o.onProgress && o.onProgress(f * 0.35, 'cuts')), track: o.track });
  if (o.stopped && o.stopped()) throw Object.assign(new Error('Stopped.'), { stopped: true });
  const raw = []; const re = /lavfi\.scd\.time=([\d.]+)/g; let m;
  while ((m = re.exec(r.err))) raw.push(+m[1]);
  const minLen = o.minLen || 0.4;
  const cuts = [];
  let last = 0;
  for (const c of raw) { if (c - last >= minLen && total - c >= minLen) { cuts.push(c); last = c; } }
  fs.mkdirSync(outDir, { recursive: true });
  const fmt = FORMATS[o.format] || FORMATS.prores422hq;
  const ext = fmt.ext || path.extname(src) || '.mov';
  const base = safe(path.basename(src, path.extname(src)));
  const pattern = path.join(outDir, `${base} %04d${ext}`);
  const list = cuts.map((c) => c.toFixed(4)).join(',');
  const args = [...(o.format === 'copy' ? [] : ff.hw()), '-i', src, '-map', '0:v:0', '-map', '0:a:0?', ...fmt.v, ...fmt.a];
  if (/libx264/.test(fmt.v.join(' ')) && cuts.length) args.push('-force_key_frames', list);
  args.push('-f', 'segment', '-reset_timestamps', '1', '-segment_format', ext.slice(1) === 'mp4' ? 'mp4' : 'mov');
  if (cuts.length) args.push('-segment_times', list);
  args.push(...progressArgs, '-y', pattern);
  const r2 = await ff.run(args, { onErr: onProgress(total, (f) => o.onProgress && o.onProgress(0.35 + f * 0.65, 'saving')), track: o.track });
  if (o.stopped && o.stopped()) throw Object.assign(new Error('Stopped.'), { stopped: true });
  if (r2.code !== 0) throw new Error('Saving the shots failed: ' + (r2.err.trim().split('\n').filter((l) => !/=/.test(l)).pop() || 'ffmpeg stopped'));
  const files = fs.readdirSync(outDir).filter((f) => f.startsWith(base + ' ') && f.endsWith(ext)).sort().map((f) => path.join(outDir, f));
  return { dir: outDir, files, cuts };
}

module.exports = { FORMATS, saveClip, preview, still, cutsIn, shotAround, scenepack, safe, tc, unique };
