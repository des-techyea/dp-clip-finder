'use strict';
// What's looked for, made ready to search: a picture (with plain borders taken off, and the video found inside a
// screenshot of an app or a phone), a clip or a whole edit (cut into its shots, each looked for by itself), or a
// sound (its fingerprint).
const path = require('path');
const ff = require('./ff');
const match = require('./match');
const audio = require('./audio');

const PICS = /\.(png|jpe?g|webp|bmp|tiff?|gif|heic)$/i;
const SOUNDS = /\.(wav|mp3|m4a|aac|flac|ogg|opus|aiff?|caf)$/i;

function kindOf(file, info) {
  if (PICS.test(file) || (info && info.still)) return 'image';
  if (SOUNDS.test(file) || (info && !info.hasVideo && info.hasAudio)) return 'sound';
  return 'clip';
}

/** Plain borders (black bars, a flat background) taken off: the part that has picture in it, as fractions. r: only within it. */
function trim(px, w, h, r) {
  const X0 = r ? Math.round(r.x * w) : 0, Y0 = r ? Math.round(r.y * h) : 0;
  const X1 = r ? Math.round((r.x + r.w) * w) : w, Y1 = r ? Math.round((r.y + r.h) * h) : h;
  const rowStd = (y) => { let s = 0, q = 0; const n = X1 - X0; for (let x = X0; x < X1; x++) { const v = px[y * w + x]; s += v; q += v * v; } const m = s / n; return Math.sqrt(Math.max(0, q / n - m * m)); };
  const colStd = (x, y0, y1) => { let s = 0, q = 0; const n = y1 - y0; for (let y = y0; y < y1; y++) { const v = px[y * w + x]; s += v; q += v * v; } const m = s / n; return Math.sqrt(Math.max(0, q / n - m * m)); };
  let y0 = Y0, y1 = Y1; while (y0 < Y1 - 8 && rowStd(y0) < 4) y0++; while (y1 > y0 + 8 && rowStd(y1 - 1) < 4) y1--;
  let x0 = X0, x1 = X1; while (x0 < X1 - 8 && colStd(x0, y0, y1) < 4) x0++; while (x1 > x0 + 8 && colStd(x1 - 1, y0, y1) < 4) x1--;
  return { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h };
}

/**
 * A video shown inside a bigger picture (a screenshot of a player, an app, a phone): the largest rectangle drawn by
 * long straight edges on all four sides: the best few (none when there's no such rectangle).
 */
function inner(px, w, h) {
  // edges over two pixels (a border that falls between pixels after scaling still counts), runs may have small gaps
  const TH = 14, GAP = 4;
  const hl = []; // horizontal edge runs: {y, a, b}
  for (let y = 1; y < h - 1; y++) {
    let start = -1, lastE = -99;
    for (let x = 0; x <= w; x++) {
      const e = x < w && Math.abs(px[(y + 1) * w + x] - px[(y - 1) * w + x]) > TH;
      if (e) { if (start < 0 || x - lastE > GAP) { if (start >= 0 && lastE - start > w * 0.18) hl.push({ y, a: start, b: lastE + 1 }); start = x; } lastE = x; }
    }
    if (start >= 0 && lastE - start > w * 0.18) hl.push({ y, a: start, b: lastE + 1 });
  }
  const vEdge = (x, ya, yb) => {
    let best = 0;
    for (const xx of [x - 1, x, x + 1]) {
      if (xx < 1 || xx >= w - 1) continue;
      let c = 0; for (let y = ya; y < yb; y++) if (Math.abs(px[y * w + xx + 1] - px[y * w + xx - 1]) > TH) c++;
      best = Math.max(best, c / Math.max(1, yb - ya));
    }
    return best;
  };
  const found = [];
  for (let i = 0; i < hl.length; i++) for (let j = i + 1; j < hl.length; j++) {
    const A = hl[i], B = hl[j];
    if (B.y - A.y < h * 0.15) continue;
    const a = Math.max(A.a, B.a), b = Math.min(A.b, B.b);
    if (b - a < w * 0.18 || Math.abs(A.a - B.a) > w * 0.04 || Math.abs(A.b - B.b) > w * 0.04) continue;
    const area = (b - a) * (B.y - A.y);
    if (area > w * h * 0.9 || area < w * h * 0.08) continue;
    const sides = Math.min(vEdge(Math.max(1, a), A.y, B.y), vEdge(Math.min(w - 2, b), A.y, B.y));
    if (sides < 0.5) continue;
    found.push({ sc: area * sides, x: a, y: A.y, w: b - a, h: B.y - A.y });
  }
  // the best few distinct rectangles (a player's bar above the video makes a second, slightly bigger one)
  found.sort((p, q) => q.sc - p.sc);
  const kept = [];
  for (const f of found) {
    if (kept.some((k) => Math.abs(k.x - f.x) < w * 0.02 && Math.abs(k.y - f.y) < h * 0.02 && Math.abs(k.w - f.w) < w * 0.02 && Math.abs(k.h - f.h) < h * 0.02)) continue;
    kept.push(f); if (kept.length >= 3) break;
  }
  const inset = 2;
  return kept.map((b) => ({ x: (b.x + inset) / w, y: (b.y + inset) / h, w: (b.w - 2 * inset) / w, h: (b.h - 2 * inset) / h }));
}

/** Ways to read one picture: its own region if the user drew one, else the trimmed picture and a video found inside it. */
function picVariants(g, userRegion) {
  const I = match.integral(g.px, g.w, g.h);
  const asp = (r) => (r.w * g.w) / (r.h * g.h);
  if (userRegion) return [{ I, region: userRegion, aspect: asp(userRegion), how: 'your box' }];
  const out = [];
  const t = trim(g.px, g.w, g.h);
  out.push({ I, region: t, aspect: asp(t), how: 'picture' });
  for (const box of inner(g.px, g.w, g.h)) {
    const inn = trim(g.px, g.w, g.h, box);
    if (Math.abs(inn.w - t.w) > 0.06 || Math.abs(inn.h - t.h) > 0.06) out.push({ I, region: inn, aspect: asp(inn), how: 'video inside it' });
  }
  return out;
}

/** The shots of a clip: decoded small at its own frame rate, cut where a frame differs a lot from the one before. */
async function shotsOf(file, info) {
  const fps = Math.min(30, info.fps || 25), W = 64, H = Math.max(16, Math.round((64 * (info.h || 9)) / (info.w || 16) / 2) * 2);
  const r = await ff.run(['-i', file, '-t', '600', '-an', '-vf', `fps=${fps},scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1']);
  const fsz = W * H, n = Math.floor(r.out.length / fsz);
  if (!n) throw new Error(`Couldn’t read the clip ${path.basename(file)}.`);
  const d = new Float32Array(n);
  for (let i = 1; i < n; i++) { let s = 0; for (let k = 0; k < fsz; k++) s += Math.abs(r.out[i * fsz + k] - r.out[(i - 1) * fsz + k]); d[i] = s / fsz; }
  const cuts = [0];
  for (let i = 1; i < n; i++) {
    const lo = Math.max(1, i - 6), hi = Math.min(n - 1, i + 6); const around = [];
    for (let k = lo; k <= hi; k++) if (k !== i) around.push(d[k]);
    around.sort((a, b) => a - b);
    const med = around[around.length >> 1] || 0;
    if (d[i] > Math.max(14, med * 3.2) && i - cuts[cuts.length - 1] >= 3) cuts.push(i);
  }
  const shots = cuts.map((c, k) => ({ a: c / fps, b: (k + 1 < cuts.length ? cuts[k + 1] : n) / fps }));
  // a flat shot (a black frame between cuts, a title card on black) isn't looked for
  return shots.filter((s) => s.b - s.a >= 2 / fps);
}

/**
 * Prepares a reference. Returns {kind, parts:[{label, a, b, at, variants}], sound: Uint32Array|null}.
 * A picture has one part; a clip one per shot.
 */
async function prepare(file, o = {}) {
  const info = await ff.probe(file);
  const kind = kindOf(file, info);
  if (kind === 'sound') {
    const r = await ff.run(['-i', file, '-t', '45', '-vn', '-ac', '1', '-ar', String(audio.RATE), '-f', 's16le', 'pipe:1']);
    return { kind, info, parts: [], sound: audio.fingerprints(r.out) };
  }
  if (kind === 'image') {
    const g = await ff.grayFrame(file, { maxW: 480, info });
    return { kind, info, parts: [{ label: '', at: 0, a: 0, b: 0, variants: picVariants(g, o.region) }], sound: null };
  }
  const shots = await shotsOf(file, info);
  const parts = [];
  let k = 0;
  for (const s of shots.slice(0, 120)) {
    const at = s.a + (s.b - s.a) * 0.5;
    const g = await ff.grayFrame(file, { maxW: 480, info, t: at });
    parts.push({ label: shots.length > 1 ? `Shot ${++k}` : '', a: s.a, b: s.b, at, variants: picVariants(g, o.region) });
  }
  let sound = null;
  if (info.hasAudio && o.bySound !== false) {
    const r = await ff.run(['-i', file, '-t', '45', '-vn', '-ac', '1', '-ar', String(audio.RATE), '-f', 's16le', 'pipe:1']);
    sound = audio.fingerprints(r.out);
  }
  return { kind, info, parts, sound };
}

module.exports = { prepare, kindOf, trim, inner, shotsOf, PICS, SOUNDS };
