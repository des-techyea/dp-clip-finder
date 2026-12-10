'use strict';
// A search worker: holds scans in memory (the most recently used, up to a memory budget) and runs the first two
// passes of a search on one scan at a time.
const { parentPort } = require('worker_threads');
const scanIO = require('./scan');
const match = require('./match');
const audio = require('./audio');

const cache = new Map(); let held = 0; const BUDGET = 700 * 1024 * 1024;
function get(file, key) {
  if (cache.has(key)) { const s = cache.get(key); cache.delete(key); cache.set(key, s); return s; }
  const s = scanIO.load(file);
  const size = s.thumbs.byteLength + s.times.byteLength + s.audio.byteLength;
  cache.set(key, s); held += size; s._size = size;
  while (held > BUDGET && cache.size > 1) { const [k, v] = cache.entries().next().value; cache.delete(k); held -= v._size; }
  return s;
}

parentPort.on('message', (m) => {
  try {
    if (m.type === 'forget') { const s = cache.get(m.key); if (s) { held -= s._size; cache.delete(m.key); } parentPort.postMessage({ id: m.id, ok: true }); return; }
    const scan = get(m.file, m.key);
    if (m.type === 'sound') {
      const hits = scan.audio.length ? audio.searchAll(m.q, scan.audio, { top: 4, maxBer: 0.33 }) : [];
      parentPort.postMessage({ id: m.id, ok: true, hits });
      return;
    }
    // pictures: every way of reading the picture, first pass, then the second on the best hits
    const out = [];
    m.variants.forEach((v, vi) => {
      const q = { I: { S: v.S, Q: v.Q, w: v.w, h: v.h }, region: v.region, aspect: v.aspect };
      const a = match.passA(scan, q, { mirror: m.mirror, top: 8, floor: 0.3 });
      for (const hit of a.hits) {
        const b = match.passB(scan, q, hit);
        if (b.score > -1) out.push(Object.assign(b, { scoreA: hit.score, variant: vi }));
      }
    });
    out.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const c of out) { if (kept.some((k) => Math.abs(k.t - c.t) < 1.5)) continue; kept.push(c); if (kept.length >= 6) break; }
    parentPort.postMessage({ id: m.id, ok: true, hits: kept, frames: scan.hdr.frames });
  } catch (e) {
    parentPort.postMessage({ id: m.id, ok: false, error: e.message });
  }
});
