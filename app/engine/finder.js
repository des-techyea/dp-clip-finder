'use strict';
// DP Clip Finder's finder: what's looked for, where it looks (groups of videos), reading videos once, searching,
// the finds, saving them, scans to share, and After Effects. Everything is kept in the app's own folder
// (~/Library/Application Support/DP Clip Finder). Events: 'state' (the whole picture, for the page), 'job'
// (what's being done now), 'toast' (a message for the page).
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ff = require('./ff');
const scanIO = require('./scan');
const query = require('./query');
const S = require('./search');
const saver = require('./saver');
const ae = require('./ae');
const audio = require('./audio');

const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|ts|m2ts|mts|wmv|flv|mpg|mpeg|3gp|mxf)$/i;
const REF_EXT = /\.(png|jpe?g|webp|bmp|tiff?|gif|heic|mp4|mov|m4v|mkv|webm|avi|ts|wav|mp3|m4a|aac|flac|ogg|opus|aiff?|caf)$/i;
const id = () => crypto.randomBytes(5).toString('hex');
const PACK_MAGIC = 'DPCSPACK1\n';

const DEFAULT_PREFS = {
  format: 'prores422hq', range: 'moment', pad: 2, auto: true, autoLevel: 'sure', folder: '',
  mirror: false, bySound: true, scenepack: { format: 'prores422hq', minLen: 0.4, threshold: 10, folder: '' },
};

class Finder extends EventEmitter {
  constructor(o) {
    super();
    this.dir = o.data;
    this.scansDir = path.join(this.dir, 'scans');
    this.cacheDir = path.join(this.dir, 'cache');
    this.refsDir = path.join(this.dir, 'pasted');
    for (const d of [this.dir, this.scansDir, this.cacheDir, this.refsDir]) fs.mkdirSync(d, { recursive: true });
    this.file = path.join(this.dir, 'library.json');
    this.moviesDir = o.movies || path.join(os.homedir(), 'Movies');
    this.db = this.loadDb();
    this.pool = new S.Pool(o.workers);
    this.job = null;        // what's running: {kind, phase, ...}
    this.ctl = {};          // pause/stop of the ffmpeg reading now
    this.sp = null;         // the scenepack job
    this.prepared = new Map();
    this.tellSoon = null;
  }

  /* ------------------------------------------------------------ keeping */
  loadDb() {
    let d = {};
    try { d = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { /* first start */ }
    d.groups = d.groups && d.groups.length ? d.groups : [{ id: id(), name: 'My videos' }];
    d.videos = d.videos || {};
    d.refs = d.refs || [];
    d.finds = d.finds || {};
    d.saved = d.saved || [];
    d.look = (d.look || []).filter((g) => d.groups.some((x) => x.id === g));
    if (!d.look.length) d.look = [d.groups[0].id];
    d.prefs = Object.assign({}, DEFAULT_PREFS, d.prefs || {}, { scenepack: Object.assign({}, DEFAULT_PREFS.scenepack, (d.prefs || {}).scenepack || {}) });
    // a reading cut off when the app closed is read again
    for (const v of Object.values(d.videos)) if (v.status === 'reading') v.status = 'unread';
    return d;
  }
  persist() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => { try { const t = this.file + '.part'; fs.writeFileSync(t, JSON.stringify(this.db)); fs.renameSync(t, this.file); } catch (e) { this.emit('toast', { type: 'error', title: 'Couldn’t save your lists', msg: e.message }); } }, 200);
  }
  changed() { this.persist(); clearTimeout(this.tellSoon); this.tellSoon = setTimeout(() => this.emit('state', this.state()), 60); }
  saveFolder() { return this.db.prefs.folder || path.join(this.moviesDir, 'DP Clip Finder'); }
  state() {
    const d = this.db;
    return {
      groups: d.groups.map((g) => {
        const vs = Object.values(d.videos).filter((v) => v.group === g.id);
        return { id: g.id, name: g.name, count: vs.length, unread: vs.filter((v) => v.status !== 'read').length, seconds: vs.reduce((s, v) => s + (v.duration || 0), 0) };
      }),
      look: d.look,
      videos: Object.values(d.videos).map((v) => Object.assign({}, v, { missing: !v.path || !fs.existsSync(v.path) })),
      refs: d.refs,
      finds: d.finds,
      saved: d.saved.filter((s) => fs.existsSync(s.file)),
      prefs: d.prefs,
      saveFolder: this.saveFolder(),
      job: this.job,
      scenepack: this.sp && this.sp.public,
      formats: Object.fromEntries(Object.entries(saver.FORMATS).map(([k, v]) => [k, v.label])),
    };
  }
  setPrefs(p) {
    if (p.scenepack) p = Object.assign({}, p, { scenepack: Object.assign({}, this.db.prefs.scenepack, p.scenepack) });
    Object.assign(this.db.prefs, p); this.changed();
  }

  /* ------------------------------------------------------------ where it looks */
  addGroup(name) { const g = { id: id(), name: String(name || 'New group').slice(0, 60) }; this.db.groups.push(g); this.db.look = [g.id]; this.changed(); return g; }
  renameGroup(gid, name) { const g = this.db.groups.find((x) => x.id === gid); if (g && name) { g.name = String(name).slice(0, 60); this.changed(); } }
  removeGroup(gid) {
    if (this.db.groups.length < 2) throw new Error('There has to be one group. Rename this one instead.');
    for (const v of Object.values(this.db.videos)) if (v.group === gid) delete this.db.videos[v.key];
    this.db.groups = this.db.groups.filter((g) => g.id !== gid);
    this.db.look = this.db.look.filter((g) => g !== gid); if (!this.db.look.length) this.db.look = [this.db.groups[0].id];
    this.changed();
  }
  setLook(ids) { const ok = ids.filter((g) => this.db.groups.some((x) => x.id === g)); if (ok.length) { this.db.look = ok; this.changed(); } }

  /** Adds videos (and every video inside folders) to a group. Returns how many were new. */
  async addVideos(paths, gid) {
    gid = gid && this.db.groups.some((g) => g.id === gid) ? gid : this.db.look[0];
    const files = [];
    const walk = (p, depth) => {
      let st; try { st = fs.statSync(p); } catch (e) { return; }
      if (st.isDirectory()) { if (depth > 6) return; let ls = []; try { ls = fs.readdirSync(p); } catch (e) { return; } for (const n of ls.sort()) if (!n.startsWith('.')) walk(path.join(p, n), depth + 1); }
      else if (VIDEO_EXT.test(p)) files.push(p);
    };
    paths.forEach((p) => walk(p, 0));
    if (!files.length) throw new Error('No videos there (it takes .mp4, .mov, .m4v, .mkv, .webm, .avi and more).');
    let added = 0, known = 0, bad = [];
    for (const f of files) {
      try {
        const key = ff.keyOf(f);
        const had = this.db.videos[key];
        if (had) { had.path = f; had.name = path.basename(f); if (had.group !== gid && !had.scanOnly) known++; had.scanOnly = false; continue; }
        const info = await ff.probe(f);
        if (!info.hasVideo) { bad.push(path.basename(f)); continue; }
        const scanned = fs.existsSync(this.scanFile(key));
        this.db.videos[key] = { key, path: f, name: path.basename(f), size: fs.statSync(f).size, duration: info.duration, w: info.w, h: info.h, fps: info.fps, hasAudio: info.hasAudio, group: gid, status: scanned ? 'read' : 'unread', added: Date.now() };
        added++;
        this.changed();
      } catch (e) { bad.push(path.basename(f)); }
    }
    this.changed();
    if (bad.length) this.emit('toast', { type: 'warning', title: `${bad.length} file${bad.length > 1 ? 's' : ''} couldn’t be read`, msg: bad.slice(0, 4).join(', ') + (bad.length > 4 ? '…' : '') });
    return { added, known, total: files.length };
  }
  removeVideo(key) { delete this.db.videos[key]; this.changed(); }
  moveVideo(key, gid) { const v = this.db.videos[key]; if (v && this.db.groups.some((g) => g.id === gid)) { v.group = gid; this.changed(); } }
  async locate(key, file) {
    if (ff.keyOf(file) !== key) throw new Error('That’s a different video (or a different copy of it). Pick the same file.');
    const v = this.db.videos[key]; v.path = file; v.name = path.basename(file); v.scanOnly = false; this.changed();
  }
  scanFile(key) { return path.join(this.scansDir, key + '.dpscan'); }

  /* ------------------------------------------------------------ what's looked for */
  async addRefs(paths) {
    let n = 0; const bad = [];
    for (const p of paths) {
      try {
        if (!REF_EXT.test(p)) { bad.push(path.basename(p)); continue; }
        const info = await ff.probe(p);
        const kind = query.kindOf(p, info);
        if (this.db.refs.some((r) => r.path === p)) continue;
        this.db.refs.push({ id: id(), path: p, name: path.basename(p), kind, duration: info.duration, w: info.w, h: info.h, added: Date.now(), done: {} });
        n++;
      } catch (e) { bad.push(path.basename(p)); }
    }
    this.changed();
    if (bad.length) this.emit('toast', { type: 'warning', title: 'Not added', msg: `${bad.join(', ')}: not a picture, clip or sound it can read.` });
    return n;
  }
  async addPasted(buf, ext) {
    const f = path.join(this.refsDir, `Pasted ${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.${ext || 'png'}`);
    fs.writeFileSync(f, buf);
    return this.addRefs([f]);
  }
  removeRef(rid) { this.db.refs = this.db.refs.filter((r) => r.id !== rid); delete this.db.finds[rid]; this.prepared.delete(rid); this.changed(); }
  setRegion(rid, region) { const r = this.db.refs.find((x) => x.id === rid); if (!r) return; r.region = region || null; r.done = {}; delete this.db.finds[rid]; this.prepared.delete(rid); this.changed(); }
  clearRefs() { this.db.refs = []; this.db.finds = {}; this.prepared.clear(); this.changed(); }
  /** Look again from the start: every find forgotten, every reference looked for again. */
  forgetFinds() { for (const r of this.db.refs) r.done = {}; this.db.finds = {}; this.changed(); }

  /* ------------------------------------------------------------ find my clips */
  lookVideos() { return Object.values(this.db.videos).filter((v) => this.db.look.includes(v.group)); }
  pause() { if (!this.job || this.job.paused) return; this.job.paused = true; if (this.ctl.pause) this.ctl.pause(); this.tellJob(); }
  resume() { if (!this.job || !this.job.paused) return; this.job.paused = false; if (this.ctl.resume) this.ctl.resume(); const w = this.waiters || []; this.waiters = []; w.forEach((f) => f()); this.tellJob(); }
  stop() { if (!this.job) return; this.job.stopping = true; if (this.ctl.stop) this.ctl.stop(); this.resume(); this.tellJob(); }
  async gate() { if (this.job && this.job.stopping) throw Object.assign(new Error('Stopped.'), { stopped: true }); while (this.job && this.job.paused) await new Promise((r) => (this.waiters = (this.waiters || []).concat(r))); if (this.job && this.job.stopping) throw Object.assign(new Error('Stopped.'), { stopped: true }); }
  tellJob() { this.emit('job', this.job); }

  /** One press: reads the videos not read yet, then looks for everything in step 1 in all of them. */
  async find() {
    if (this.job) return;
    const vids = this.lookVideos();
    if (!this.db.refs.length) throw new Error('Put in what you’re looking for first (step 1).');
    if (!vids.length) throw new Error('Add the videos it should look in first (step 2).');
    this.job = { kind: 'find', phase: 'reading', paused: false, stopping: false, started: Date.now() };
    this.tellJob();
    let foundAny = 0;
    try {
      // 1. reading
      const unread = vids.filter((v) => v.status !== 'read' && v.path && fs.existsSync(v.path));
      const totalSec = unread.reduce((s, v) => s + (v.duration || 60), 0);
      let doneSec = 0; const t0 = Date.now();
      for (let i = 0; i < unread.length; i++) {
        await this.gate();
        const v = unread[i];
        v.status = 'reading'; v.progress = 0; this.changed();
        Object.assign(this.job, { phase: 'reading', video: v.name, key: v.key, index: i, count: unread.length, fraction: totalSec ? doneSec / totalSec : 0 });
        this.tellJob();
        try {
          const info = await ff.probe(v.path);
          const sc = await scanIO.read(v.path, info, v.key, {
            control: this.ctl,
            onProgress: (f, sec) => {
              v.progress = f;
              const done = doneSec + sec, speed = done / Math.max(0.5, (Date.now() - t0) / 1000);
              this.job.fraction = totalSec ? done / totalSec : 0;
              this.job.eta = speed > 0 ? (totalSec - done) / speed : null;
              this.job.vEta = speed > 0 ? ((v.duration || 0) - sec) / speed : null;
              this.tellJob(); this.emit('video', { key: v.key, progress: f, eta: this.job.vEta });
            },
          });
          scanIO.save(this.scanFile(v.key), sc);
          Object.assign(v, { status: 'read', progress: 1, duration: sc.hdr.duration || v.duration, error: null });
        } catch (e) {
          if (e.stopped) { v.status = 'unread'; v.progress = 0; this.changed(); throw e; }
          Object.assign(v, { status: 'error', error: e.message });
        }
        doneSec += v.duration || 60;
        this.changed();
      }
      this.ctl = {};
      // 2. looking
      const ready = this.lookVideos().filter((v) => v.status === 'read' && fs.existsSync(this.scanFile(v.key)));
      const refs = this.db.refs.slice();
      for (let ri = 0; ri < refs.length; ri++) {
        await this.gate();
        const ref = refs[ri];
        const todo = ready.filter((v) => !(ref.done || {})[v.key]);
        if (!todo.length) continue;
        Object.assign(this.job, { phase: 'looking', ref: ref.name, refIndex: ri, refCount: refs.length, fraction: ri / refs.length, eta: null });
        this.tellJob();
        foundAny += await this.searchRef(ref, todo);
        ref.done = Object.assign(ref.done || {}, Object.fromEntries(todo.map((v) => [v.key, 1])));
        this.changed();
      }
      this.job = null; this.tellJob(); this.changed();
      return { found: foundAny };
    } catch (e) {
      this.ctl = {};
      const stopped = e.stopped;
      this.job = null; this.tellJob(); this.changed();
      if (stopped) return { stopped: true, found: foundAny };
      throw e;
    }
  }

  async prepare(ref) {
    const k = ref.id + (ref.region ? JSON.stringify(ref.region) : '') + this.db.prefs.bySound;
    if (this.prepared.has(k)) return this.prepared.get(k);
    const p = await query.prepare(ref.path, { region: ref.region, bySound: this.db.prefs.bySound });
    this.prepared.set(k, p);
    return p;
  }

  /** Searches one reference in some videos; finds are merged into what was found before. Returns the number found. */
  async searchRef(ref, vids) {
    const p = await this.prepare(ref);
    if (p.kind === 'image' || p.kind === 'clip') {
      if (!ref.parts || ref.parts.length !== p.parts.length) ref.parts = p.parts.map((x) => ({ label: x.label, a: x.a, b: x.b, at: x.at }));
    }
    const finds = this.db.finds[ref.id] = this.db.finds[ref.id] || [];
    let n = 0;
    const parts = p.kind === 'sound' ? [] : p.parts;
    for (let pi = 0; pi < parts.length; pi++) {
      await this.gate();
      const part = parts[pi];
      this.job.part = part.label; this.job.fraction = (this.job.refIndex + pi / Math.max(1, parts.length)) / this.job.refCount; this.tellJob();
      const variants = S.flat(part.variants);
      const cands = [];
      await Promise.all(vids.map(async (v) => {
        const r = await this.pool.call({ type: 'pic', file: this.scanFile(v.key), key: v.key, variants, mirror: this.db.prefs.mirror });
        r.hits.forEach((h) => cands.push(Object.assign(h, { key: v.key })));
      }));
      cands.sort((a, b) => b.score - a.score);
      // the best few checked frame by frame on the video itself
      const checked = [];
      for (const c of cands.slice(0, 5)) {
        if (c.score < 0.5) break;
        await this.gate();
        const v = this.db.videos[c.key];
        let r = null;
        if (v.path && fs.existsSync(v.path)) {
          try { r = await S.refine(v.path, v, part.variants, c); } catch (e) { r = null; }
          if (r) { const lvl = S.levels(r.score); if (lvl) checked.push({ key: c.key, t: r.t, score: r.score, level: lvl, box: r.box, flip: r.flip, how: part.variants[c.variant].how }); }
        } else {
          const lvl = S.levelsScan(c.score);
          if (lvl) checked.push({ key: c.key, t: c.t, score: c.score, level: lvl, box: c.box, flip: c.flip, how: part.variants[c.variant].how, scanOnly: true });
        }
      }
      checked.sort((a, b) => b.score - a.score);
      const prev = finds.find((f) => f.part === pi && !f.sound);
      const all = (prev ? [prev.best, ...prev.others].filter(Boolean) : []).concat(checked);
      all.sort((a, b) => b.score - a.score);
      const uniq = []; for (const c of all) if (!uniq.some((u) => u.key === c.key && Math.abs(u.t - c.t) < 1)) uniq.push(c);
      if (!uniq.length) continue;
      const rejected = prev ? prev.rejected || [] : [];
      const usable = uniq.filter((c) => !rejected.some((r) => r.key === c.key && Math.abs(r.t - c.t) < 1));
      const f = prev || { id: id(), ref: ref.id, part: pi, label: part.label, a: part.a, b: part.b, at: part.at, saved: null, rejected: [] };
      const newBest = usable[0] || null;
      const bestChanged = !prev || !prev.best || !newBest || prev.best.key !== newBest.key || Math.abs(prev.best.t - newBest.t) > 0.05;
      f.best = newBest; f.others = usable.slice(1, 6);
      if (bestChanged) { f.saved = null; f.frame = null; }
      if (!prev) finds.push(f);
      if (f.best) {
        n++;
        this.changed();
        await this.frameOf(f).catch(() => {});
        if (bestChanged && this.db.prefs.auto && this.levelOk(f.best.level) && !f.best.scanOnly) await this.save(f.id).catch((e) => this.emit('toast', { type: 'error', title: 'Saving failed', msg: e.message }));
      }
      this.changed();
    }
    // by its sound: a sound, or a clip whose pictures found nothing
    if (p.sound && (p.kind === 'sound' || !finds.some((f) => f.best && !f.sound))) {
      await this.gate();
      const hits = [];
      await Promise.all(vids.filter((v) => v.hasAudio).map(async (v) => {
        const r = await this.pool.call({ type: 'sound', file: this.scanFile(v.key), key: v.key, q: p.sound });
        r.hits.forEach((h) => { const lvl = audio.soundLevel(h.ber); if (lvl) hits.push({ key: v.key, t: Math.max(0, h.at), score: 1 - h.ber, ber: h.ber, level: lvl, how: 'sound' }); });
      }));
      const prev = finds.find((f) => f.sound);
      const all = (prev ? [prev.best, ...prev.others].filter(Boolean) : []).concat(hits).sort((a, b) => b.score - a.score);
      const uniq = []; for (const c of all) if (!uniq.some((u) => u.key === c.key && Math.abs(u.t - c.t) < 1)) uniq.push(c);
      if (uniq.length) {
        const qd = Math.min(45, (p.info && p.info.duration) || 3);
        const f = prev || { id: id(), ref: ref.id, part: -1, sound: true, label: p.kind === 'sound' ? '' : 'By its sound', a: 0, b: qd, at: qd / 2, saved: null, rejected: [] };
        const changedBest = !prev || !prev.best || prev.best.key !== uniq[0].key || Math.abs(prev.best.t - uniq[0].t) > 0.05;
        f.best = uniq[0]; f.others = uniq.slice(1, 6);
        if (changedBest) { f.saved = null; f.frame = null; }
        if (!prev) finds.push(f);
        n++;
        this.changed();
        await this.frameOf(f).catch(() => {});
        if (changedBest && this.db.prefs.auto && this.levelOk(f.best.level)) await this.save(f.id).catch((e) => this.emit('toast', { type: 'error', title: 'Saving failed', msg: e.message }));
        this.changed();
      }
    }
    return n;
  }
  levelOk(l) { const order = ['sure', 'likely', 'maybe']; return order.indexOf(l) <= order.indexOf(this.db.prefs.autoLevel || 'sure'); }

  findById(fid) { for (const list of Object.values(this.db.finds)) { const f = list.find((x) => x.id === fid); if (f) return f; } return null; }
  /** Source time at the start of what the find covers, and its length (a picture: the moment; a shot: the shot). */
  span(f) {
    const b = f.best; if (!b) return null;
    const into = f.sound ? 0 : (f.at || 0) - (f.a || 0);
    const len = f.sound ? (f.b - f.a) : Math.max(0, (f.b || 0) - (f.a || 0));
    return { start: b.t - into, len };
  }
  async frameOf(f) {
    const b = f.best, v = this.db.videos[b.key];
    if (!v || !v.path || !fs.existsSync(v.path)) return null;
    const at = f.sound ? b.t + (f.b - f.a) / 2 : b.t;
    const out = path.join(this.cacheDir, `${b.key}-${Math.round(at * 1000)}.jpg`);
    f.frame = await saver.still(v.path, at, out);
    this.changed();
    return f.frame;
  }
  /** What a find's clip covers, after the saving settings (the moment ± pad, or the whole shot). */
  async range(f, o = {}) {
    const v = this.db.videos[f.best.key], sp = this.span(f), P = this.db.prefs;
    if (o.start != null) return { start: o.start, end: o.end };
    if (P.range === 'shot' && !f.sound) {
      const at = f.best.t;
      const s = await saver.shotAround(v.path, at, v.duration);
      return { start: Math.min(s.start, sp.start), end: Math.max(s.end, sp.start + sp.len) };
    }
    const pad = +P.pad || 0;
    return { start: Math.max(0, sp.start - pad), end: Math.min(v.duration || 1e9, sp.start + sp.len + pad + (sp.len ? 0 : 0.04)) };
  }
  async save(fid, o = {}) {
    const f = this.findById(fid);
    if (!f || !f.best) throw new Error('That find is gone.');
    const v = this.db.videos[f.best.key];
    if (!v || !v.path || !fs.existsSync(v.path)) throw Object.assign(new Error(`The video “${v ? v.name : '?'}” isn’t on this computer (or it moved). Press Locate to show where it is.`), { code: 'MISSING' });
    const r = await this.range(f, o);
    const ref = this.db.refs.find((x) => x.id === f.ref);
    const name = `${saver.safe(path.basename(ref ? ref.name : 'clip', path.extname(ref ? ref.name : '')))}${f.label ? ' ' + f.label : ''} - ${saver.safe(path.basename(v.name, path.extname(v.name)))} ${saver.tc(f.best.t)}`;
    const fmt = o.format || this.db.prefs.format;
    if (f.saved && f.saved.file && fs.existsSync(f.saved.file) && !o.again && o.start == null && f.saved.format === fmt) return f.saved;
    this.emit('toast', { type: 'info', title: 'Saving', msg: name, quiet: true });
    const file = await saver.saveClip(v.path, r.start, r.end - r.start, path.join(this.saveFolder(), name), fmt);
    f.saved = { file, start: r.start, dur: r.end - r.start, format: fmt, at: Date.now() };
    this.db.saved.unshift({ file, ref: ref ? ref.name : '', video: v.name, key: v.key, t: f.best.t, start: r.start, dur: r.end - r.start, format: fmt, at: Date.now(), find: f.id });
    this.changed();
    return f.saved;
  }
  /** Not it: this one goes, the next best takes its place. */
  reject(fid) {
    const f = this.findById(fid); if (!f || !f.best) return;
    f.rejected = (f.rejected || []).concat([{ key: f.best.key, t: f.best.t }]);
    f.best = f.others.shift() || null; f.saved = null; f.frame = null;
    if (f.best) this.frameOf(f).catch(() => {});
    this.changed();
  }
  /** One of the other places becomes the find. */
  choose(fid, i) {
    const f = this.findById(fid); if (!f || !f.others[i]) return;
    const o = f.others.splice(i, 1)[0];
    if (f.best) f.others.unshift(f.best);
    f.best = o; f.saved = null; f.frame = null;
    this.frameOf(f).catch(() => {});
    this.changed();
  }
  async previewOf(fid, o = {}) {
    const f = this.findById(fid); if (!f || !f.best) throw new Error('That find is gone.');
    const v = this.db.videos[f.best.key];
    if (!v || !v.path || !fs.existsSync(v.path)) throw new Error(`The video “${v ? v.name : '?'}” isn’t on this computer.`);
    const sp = this.span(f);
    // a preview reaches further than the clip, so trimming can widen it: 6 s each side
    const reach = o.reach != null ? o.reach : 6;
    const start = Math.max(0, sp.start - reach), end = Math.min(v.duration || 1e9, sp.start + sp.len + reach + 0.04);
    const out = path.join(this.cacheDir, `${f.best.key}-${Math.round(start * 1000)}-${Math.round(end * 1000)}.mp4`);
    await saver.preview(v.path, start, end - start, out);
    const r = await this.range(f).catch(() => ({ start: sp.start, end: sp.start + sp.len }));
    const cur = f.saved ? { start: f.saved.start, end: f.saved.start + f.saved.dur } : r;
    return { file: out, start, end, moment: f.best.t, clip: cur, fps: v.fps || 25 };
  }

  /* ------------------------------------------------------------ After Effects */
  async intoAE(fids) {
    const files = [];
    for (const fid of fids) { const s = await this.save(fid); files.push(s.file); }
    if (!files.length) throw new Error('Nothing found to put in yet.');
    return ae.importClips(files);
  }
  async filesIntoAE(files) { return ae.importClips(files.filter((f) => fs.existsSync(f))); }
  async rebuild(rid) {
    const ref = this.db.refs.find((r) => r.id === rid);
    if (!ref || ref.kind !== 'clip') throw new Error('Rebuilding works for a clip or an edit.');
    const finds = (this.db.finds[rid] || []).filter((f) => f.best && !f.sound && this.levelOk2(f.best.level));
    if (!finds.length) throw new Error('None of its shots were found yet.');
    const info = await ff.probe(ref.path);
    const shots = [];
    for (const f of finds) {
      const s = await this.save(f.id);
      const v = this.db.videos[f.best.key];
      shots.push({ file: s.file, clipStart: s.start, srcAt: f.best.t - (f.at - f.a), a: f.a, b: f.b, box: f.best.box, flip: !!f.best.flip, w: v.w, h: v.h });
    }
    return ae.rebuild({ file: ref.path, name: path.basename(ref.name, path.extname(ref.name)), w: info.w, h: info.h, fps: info.fps, duration: Math.max(0.1, info.duration) }, shots);
  }
  levelOk2(l) { return l === 'sure' || l === 'likely'; }

  /* ------------------------------------------------------------ scans to share */
  exportScans(gid, outFile) {
    const vids = Object.values(this.db.videos).filter((v) => (!gid || v.group === gid) && v.status === 'read' && fs.existsSync(this.scanFile(v.key)));
    if (!vids.length) throw new Error('No read videos in that group yet: press Find my clips first, it reads them.');
    const g = this.db.groups.find((x) => x.id === gid);
    const blobs = vids.map((v) => fs.readFileSync(this.scanFile(v.key)));
    const head = Buffer.from(JSON.stringify({ name: g ? g.name : 'Scans', made: Date.now(), items: vids.map((v, i) => ({ key: v.key, name: v.name, size: v.size, duration: v.duration, w: v.w, h: v.h, fps: v.fps, hasAudio: v.hasAudio, len: blobs[i].length })) }));
    const len = Buffer.alloc(4); len.writeUInt32LE(head.length);
    fs.writeFileSync(outFile, Buffer.concat([Buffer.from(PACK_MAGIC), len, head, ...blobs]));
    return { count: vids.length, file: outFile };
  }
  importScans(file) {
    const buf = fs.readFileSync(file);
    if (buf.subarray(0, PACK_MAGIC.length).toString() !== PACK_MAGIC) throw new Error('That isn’t a DP Clip Finder scans file (.dpscans).');
    let at = PACK_MAGIC.length; const hl = buf.readUInt32LE(at); at += 4;
    const head = JSON.parse(buf.subarray(at, at + hl).toString()); at += hl;
    let g = this.db.groups.find((x) => x.name === head.name);
    if (!g) { g = { id: id(), name: head.name || 'Scans' }; this.db.groups.push(g); }
    let n = 0;
    for (const it of head.items) {
      const blob = buf.subarray(at, at + it.len); at += it.len;
      if (!/^[0-9a-f]{24}$/.test(it.key)) continue;
      scanIO.decode(blob); // checks it
      if (!fs.existsSync(this.scanFile(it.key))) fs.writeFileSync(this.scanFile(it.key), blob);
      if (!this.db.videos[it.key]) { this.db.videos[it.key] = { key: it.key, path: null, name: it.name, size: it.size, duration: it.duration, w: it.w, h: it.h, fps: it.fps, hasAudio: it.hasAudio, group: g.id, status: 'read', scanOnly: true, added: Date.now() }; n++; }
    }
    if (!this.db.look.includes(g.id)) this.db.look.push(g.id);
    this.changed();
    return { group: g.name, count: n, total: head.items.length };
  }

  /* ------------------------------------------------------------ scenepack maker */
  async scenepack(file) {
    if (this.sp && this.sp.public.going) throw new Error('A scenepack is being made already.');
    const info = await ff.probe(file);
    const P = this.db.prefs.scenepack;
    const base = saver.safe(path.basename(file, path.extname(file)));
    const outDir = saver.unique(path.join(P.folder || path.join(this.moviesDir, 'DP Clip Finder'), base + ' scenepack'));
    let child = null, stopped = false;
    this.sp = { public: { going: true, file, name: path.basename(file), duration: info.duration, fraction: 0, phase: 'cuts', dir: outDir } };
    this.sp.stop = () => { stopped = true; try { child && child.kill('SIGKILL'); } catch (e) { /* gone */ } };
    this.changed();
    try {
      const r = await saver.scenepack(file, info, outDir, {
        format: P.format, minLen: +P.minLen || 0.4, threshold: +P.threshold || 10,
        onProgress: (f, phase) => { Object.assign(this.sp.public, { fraction: f, phase }); this.emit('scenepack', this.sp.public); },
        track: (c) => { child = c; }, stopped: () => stopped,
      });
      Object.assign(this.sp.public, { going: false, done: true, fraction: 1, count: r.files.length, files: r.files });
      this.changed();
      return r;
    } catch (e) {
      Object.assign(this.sp.public, { going: false, error: e.stopped ? null : e.message, stopped: !!e.stopped });
      this.changed();
      if (!e.stopped) throw e;
      return { stopped: true };
    }
  }
  stopScenepack() { if (this.sp && this.sp.stop) this.sp.stop(); }
  closeScenepack() { if (this.sp && !this.sp.public.going) { this.sp = null; this.changed(); } }

  close() { this.stop(); this.stopScenepack(); this.pool.stop(); clearTimeout(this.saveT); try { fs.writeFileSync(this.file, JSON.stringify(this.db)); } catch (e) { /* closing */ } }
}

module.exports = { Finder, VIDEO_EXT, REF_EXT };
