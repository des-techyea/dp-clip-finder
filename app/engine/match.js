'use strict';
// Matching a picture against a scan's pictures: normalised cross-correlation of grey pixels, tried at several sizes
// and every position, because what's looked for is often a part of the frame (a 9:16 edit cut out of a 16:9 film,
// a zoom). Two passes: every picture at half size, then the best few at full size around what was found.

/** Summed-area tables of a grey picture (sum and sum of squares), (w+1)×(h+1). */
function integral(px, w, h) {
  const W = w + 1, S = new Float64Array(W * (h + 1)), Q = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0, rq = 0;
    for (let x = 0; x < w; x++) {
      const v = px[y * w + x]; rs += v; rq += v * v;
      S[(y + 1) * W + x + 1] = S[y * W + x + 1] + rs;
      Q[(y + 1) * W + x + 1] = Q[y * W + x + 1] + rq;
    }
  }
  return { S, Q, w, h };
}
const rect = (T, W, x0, y0, x1, y1) => T[y1 * W + x1] - T[y0 * W + x1] - T[y1 * W + x0] + T[y0 * W + x0];

/** A region of a picture (fractions 0..1) brought to dw×dh by averaging, zero mean and unit length. */
function template(I, region, dw, dh, flip) {
  const W = I.w + 1, out = new Float32Array(dw * dh);
  const rx = region.x * I.w, ry = region.y * I.h, rw = region.w * I.w, rh = region.h * I.h;
  for (let y = 0; y < dh; y++) {
    let y0 = Math.floor(ry + (y * rh) / dh), y1 = Math.floor(ry + ((y + 1) * rh) / dh);
    y0 = Math.max(0, Math.min(I.h - 1, y0)); y1 = Math.max(y0 + 1, Math.min(I.h, y1));
    for (let x = 0; x < dw; x++) {
      let x0 = Math.floor(rx + (x * rw) / dw), x1 = Math.floor(rx + ((x + 1) * rw) / dw);
      x0 = Math.max(0, Math.min(I.w - 1, x0)); x1 = Math.max(x0 + 1, Math.min(I.w, x1));
      out[y * dw + (flip ? dw - 1 - x : x)] = rect(I.S, W, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
    }
  }
  let m = 0; for (let i = 0; i < out.length; i++) m += out[i]; m /= out.length;
  let n = 0; for (let i = 0; i < out.length; i++) { out[i] -= m; n += out[i] * out[i]; }
  const sd = Math.sqrt(n / out.length);
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return { t: out, w: dw, h: dh, sd };
}

/** Best match of template T over frame F (its integral I) for positions in [x0..x1]×[y0..y1]. */
function scanFrame(F, FW, I, T, x0, x1, y0, y1, stepXY) {
  const tw = T.w, th = T.h, t = T.t, n = tw * th, W = FW + 1;
  let best = -2, bx = 0, by = 0;
  const st = stepXY || 1;
  for (let y = y0; y <= y1; y += st) {
    for (let x = x0; x <= x1; x += st) {
      const s = rect(I.S, W, x, y, x + tw, y + th), q = rect(I.Q, W, x, y, x + tw, y + th);
      const v = q - (s * s) / n;
      if (v < n * 9) continue; // a flat window (black, a wall): its sd is under 3 grey levels, it can't be told apart
      let d = 0;
      for (let j = 0; j < th; j++) {
        const fo = (y + j) * FW + x, to = j * tw;
        for (let i = 0; i < tw; i++) d += t[to + i] * F[fo + i];
      }
      const c = d / Math.sqrt(v);
      if (c > best) { best = c; bx = x; by = y; }
    }
  }
  return { score: best, x: bx, y: by };
}

/** The sizes tried: what's looked for covers this much of the frame's height (and its own shape decides the width). */
function shapes(qAspect, fAspect, scales) {
  const top = Math.min(1, fAspect / qAspect); // a query wider than the frame's shape: it spans the full width
  return scales.map((k) => { const hf = top * k, wf = (hf * qAspect) / fAspect; return { k, hf, wf: Math.min(1, wf) }; });
}

/** Downsizes a scan picture to half (for the first pass). */
function half(px, w, h) {
  const hw = w >> 1, hh = h >> 1, out = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    const i = 2 * y * w + 2 * x;
    out[y * hw + x] = (px[i] + px[i + 1] + px[i + w] + px[i + w + 1] + 2) >> 2;
  }
  return { px: out, w: hw, h: hh };
}

const SCALES_A = [1, 0.84, 0.7, 0.58, 0.48];

/**
 * First pass over one scan. q: {I (integral of the query picture), region, aspect}. Returns the best moments,
 * suppressed so two are at least `gap` seconds apart: [{fi, t, score, box:{x,y,w,h} as fractions, flip}].
 */
function passA(scan, q, o = {}) {
  const { tw, th } = scan.hdr;
  const fA = scan.hdr.w && scan.hdr.h ? scan.hdr.w / scan.hdr.h : tw / th;
  const hw = tw >> 1, hh = th >> 1;
  const tpls = [];
  for (const flip of o.mirror ? [false, true] : [false]) {
    for (const sh of shapes(q.aspect, fA, SCALES_A)) {
      const w = Math.max(4, Math.round(sh.wf * hw)), h = Math.max(4, Math.round(sh.hf * hh));
      if (w > hw || h > hh) continue;
      const T = template(q.I, q.region, w, h, flip);
      if (T.sd < 4) continue;
      tpls.push({ T, flip, sh });
    }
  }
  if (!tpls.length) return { flat: true, hits: [] };
  const n = scan.hdr.frames, fsz = tw * th;
  const per = new Float32Array(n), info = new Array(n);
  for (let fi = 0; fi < n; fi++) {
    const f = half(scan.thumbs.subarray(fi * fsz, (fi + 1) * fsz), tw, th);
    const I = integral(f.px, f.w, f.h);
    let best = -2, bi = null;
    for (const p of tpls) {
      const r = scanFrame(f.px, f.w, I, p.T, 0, f.w - p.T.w, 0, f.h - p.T.h, 1);
      if (r.score > best) { best = r.score; bi = { p, x: r.x, y: r.y }; }
    }
    per[fi] = best; info[fi] = bi;
    if (o.tick && (fi & 255) === 0) o.tick(fi / n);
  }
  const order = Array.from(per.keys()).sort((a, b) => per[b] - per[a]);
  const hits = [], gap = o.gap || 1.5;
  for (const fi of order) {
    if (per[fi] < (o.floor || 0.35) || hits.length >= (o.top || 10)) break;
    const t = scan.times[fi];
    if (hits.some((h) => Math.abs(h.t - t) < gap)) continue;
    const b = info[fi];
    hits.push({ fi, t, score: per[fi], flip: b.p.flip, box: { x: b.x / hw, y: b.y / hh, w: b.p.T.w / hw, h: b.p.T.h / hh } });
  }
  return { flat: false, hits };
}

/** Second pass: full-size pictures around a first-pass hit (its neighbours too), finer sizes, positions nearby. */
function passB(scan, q, hit) {
  const { tw, th } = scan.hdr, fsz = tw * th;
  const fA = scan.hdr.w && scan.hdr.h ? scan.hdr.w / scan.hdr.h : tw / th;
  let best = { score: -2 };
  const k0 = hit.box.h / Math.min(1, fA / q.aspect);
  const ks = []; for (let k = k0 - 0.14; k <= k0 + 0.141; k += 0.035) if (k > 0.3 && k <= 1.001) ks.push(Math.min(1, k));
  for (let fi = Math.max(0, hit.fi - 2); fi <= Math.min(scan.hdr.frames - 1, hit.fi + 2); fi++) {
    const F = scan.thumbs.subarray(fi * fsz, (fi + 1) * fsz);
    const I = integral(F, tw, th);
    for (const sh of shapes(q.aspect, fA, ks)) {
      const w = Math.max(6, Math.round(sh.wf * tw)), h = Math.max(6, Math.round(sh.hf * th));
      if (w > tw || h > th) continue;
      const T = template(q.I, q.region, w, h, hit.flip);
      const cx = Math.round((hit.box.x + hit.box.w / 2) * tw - w / 2), cy = Math.round((hit.box.y + hit.box.h / 2) * th - h / 2);
      const r = scanFrame(F, tw, I, T, Math.max(0, cx - 5), Math.min(tw - w, cx + 5), Math.max(0, cy - 5), Math.min(th - h, cy + 5), 1);
      if (r.score > best.score) best = { score: r.score, fi, t: scan.times[fi], flip: hit.flip, box: { x: r.x / tw, y: r.y / th, w: w / tw, h: h / th } };
    }
  }
  return best;
}

/**
 * Third pass, on real frames (grey, ~256 wide) around the moment: frames [{t, px}], fw×fh. Refines size and place a
 * little and picks the exact frame. Returns {score, t, box, second (the best score of a frame elsewhere)}.
 */
function passC(frames, fw, fh, q, near) {
  const fA = fw / fh;
  const top = Math.min(1, fA / q.aspect);
  const mk = (k) => {
    const sh = shapes(q.aspect, fA, [Math.min(1, k)])[0];
    const w = Math.max(8, Math.round(sh.wf * fw)), h = Math.max(8, Math.round(sh.hf * fh));
    return w > fw || h > fh ? null : template(q.I, q.region, w, h, near.flip);
  };
  const ints = frames.map((fr) => integral(fr.px, fw, fh));
  const tryAt = (i, T, cx, cy, rad, st) => scanFrame(frames[i].px, fw, ints[i], T,
    Math.max(0, cx - rad), Math.max(0, Math.min(fw - T.w, cx + rad)), Math.max(0, cy - rad), Math.max(0, Math.min(fh - T.h, cy + rad)), st);
  // 1. size and place, on the frame nearest the moment: sizes ±6 %, a coarse then a fine look around
  let k = near.box.h / top;
  let mid = 0; frames.forEach((f, i) => { if (Math.abs(f.t - near.t) < Math.abs(frames[mid].t - near.t)) mid = i; });
  let cx = Math.round(near.box.x * fw), cy = Math.round(near.box.y * fh);
  let best = { score: -2 };
  for (let kk = k - 0.06; kk <= k + 0.0601; kk += 0.015) {
    if (kk < 0.25) continue;
    const T = mk(kk); if (!T) continue;
    const ccx = Math.round(cx + (near.box.w * fw - T.w) / 2), ccy = Math.round(cy + (near.box.h * fh - T.h) / 2);
    const r = tryAt(mid, T, ccx, ccy, 12, 2);
    if (r.score > best.score) best = { score: r.score, T, x: r.x, y: r.y, k: kk };
  }
  if (!best.T) return { score: -2 };
  // 2. that size and place on every frame (±2 px): the exact frame
  let bf = mid, bs = -2, bx = best.x, by = best.y;
  frames.forEach((f, i) => { const r = tryAt(i, best.T, best.x, best.y, 2, 1); if (r.score > bs) { bs = r.score; bf = i; bx = r.x; by = r.y; } });
  // 3. a last fine look on that frame (sizes ±1.5 %, ±3 px)
  let fin = { score: bs, T: best.T, x: bx, y: by };
  for (const kk of [best.k - 0.015, best.k - 0.0075, best.k + 0.0075, best.k + 0.015]) {
    const T = mk(kk); if (!T) continue;
    const r = tryAt(bf, T, Math.round(bx + (best.T.w - T.w) / 2), Math.round(by + (best.T.h - T.h) / 2), 3, 1);
    if (r.score > fin.score) fin = { score: r.score, T, x: r.x, y: r.y };
  }
  return { score: fin.score, t: frames[bf].t, flip: near.flip, box: { x: fin.x / fw, y: fin.y / fh, w: fin.T.w / fw, h: fin.T.h / fh } };
}

module.exports = { integral, template, scanFrame, shapes, passA, passB, passC, half };
