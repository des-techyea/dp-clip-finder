'use strict';
// Updates from GitHub Releases, signed. Same idea as DPtoolkit:
//   check   : GET /repos/<repo>/releases/latest -> update-manifest.json + .sig -> verify the signature with the public key built in
//   install : download the package -> check size and SHA-256 from the signed manifest -> unpack into updates/versions/<v>
//             -> mark it "pending": the starter (main.js outside the payload) runs it from the next start.
//   rollback: if a new version can't start twice in a row, the starter goes back to the previous one by itself.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { unzip } = require('./unzip');

const parseV = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim()); return m ? [+m[1], +m[2], +m[3]] : null; };
const cmp = (a, b) => { const x = parseV(a), y = parseV(b); if (!x || !y) return 0; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* gone */ } };
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const sha256File = (f) => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });

class Updater {
  // opts: { dir (…/updates), payloadDir, version, shell, dev, onState(state) }
  constructor(opts) {
    this.dir = opts.dir; this.payloadDir = opts.payloadDir; this.version = opts.version; this.shell = opts.shell || 1; this.dev = !!opts.dev;
    this.onState = opts.onState || (() => {});
    this.cfg = readJSON(path.join(this.payloadDir, 'update-config.json'), {});
    this.api = ((this.dev && process.env.DPCF_GITHUB_API) || this.cfg.githubApi || 'https://api.github.com').replace(/\/+$/, '');
    const pubs = (this.dev && process.env.DPCF_UPDATE_PUB) ? [process.env.DPCF_UPDATE_PUB] : (this.cfg.publicKeys || []);
    this.keys = pubs.filter(Boolean).map((k) => { try { return crypto.createPublicKey(k); } catch (e) { return null; } }).filter(Boolean);
    this.prefsFile = path.join(this.dir, 'prefs.json'); this.stateFile = path.join(this.dir, 'state.json'); this.versions = path.join(this.dir, 'versions'); this.staging = path.join(this.dir, 'staging');
    this.state = { status: 'idle', info: null, error: null, progress: 0, label: '' };
    this.timer = null; this.current = null;
  }
  set(patch) { Object.assign(this.state, patch); this.onState(this.publicState()); }
  publicState() { const s = this.state; return { status: s.status, error: s.error, progress: s.progress, label: s.label, current: this.version, repo: this.repo() || '', auto: this.prefs().auto !== false, lastCheck: this.prefs().lastCheck || 0, info: s.info ? { version: s.info.version, notes: s.info.notes, released: s.info.released, url: s.info.url, current: this.version } : null }; }
  prefs() { return readJSON(this.prefsFile, {}); }
  setPrefs(p) { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.prefsFile, JSON.stringify(Object.assign(this.prefs(), p))); }
  repo() {
    const r = String(this.prefs().repo || this.cfg.repo || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
    return /^[\w.-]+\/[\w.-]+$/.test(r) ? r : null;
  }
  verify(text, sigB64) {
    if (!this.keys.length) throw new Error('This build has no update signing key.');
    const sig = Buffer.from(String(sigB64).trim(), 'base64');
    return this.keys.some((k) => { try { return crypto.verify(null, Buffer.from(text, 'utf8'), k, sig); } catch (e) { return false; } });
  }
  // ---- http
  get(url, o = {}, hops = 0) {
    return new Promise((resolve, reject) => {
      let u; try { u = new URL(url); } catch (e) { return reject(new Error('Bad address.')); }
      const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
      if (u.protocol !== 'https:' && !(this.dev && local && u.protocol === 'http:')) return reject(new Error('Updates must come over HTTPS.'));
      const req = (u.protocol === 'https:' ? https : http).get({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, timeout: o.timeout || 20000,
        headers: Object.assign({ 'User-Agent': 'DPClipFinder/' + this.version, Accept: 'application/vnd.github+json' }, o.headers || {}) }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume(); if (hops > 6) return reject(new Error('Too many redirects.'));
          return resolve(this.get(new URL(res.headers.location, url).toString(), o, hops + 1));
        }
        if (res.statusCode !== 200) { res.resume(); return reject(Object.assign(new Error('HTTP ' + res.statusCode), { status: res.statusCode })); }
        if (o.onHeaders) o.onHeaders(res.headers);
        const total = +res.headers['content-length'] || 0; let got = 0;
        if (o.toFile) {
          fs.mkdirSync(path.dirname(o.toFile), { recursive: true });
          const out = fs.createWriteStream(o.toFile);
          res.on('data', (d) => { got += d.length; if (o.maxBytes && got > o.maxBytes) { req.destroy(new Error('The download is bigger than announced.')); return; } if (o.onProgress) o.onProgress({ received: got, total }); });
          res.pipe(out); out.on('finish', () => resolve(o.toFile)); out.on('error', reject);
        } else {
          const chunks = []; res.on('data', (d) => { got += d.length; if (got > 2e6) { req.destroy(new Error('Answer too big.')); return; } chunks.push(d); });
          res.on('end', () => resolve(Buffer.concat(chunks)));
        }
        res.on('error', reject);
      });
      this.current = req;
      req.on('timeout', () => req.destroy(new Error('timed out'))); req.on('error', reject);
    });
  }
  async json(url) { return JSON.parse((await this.get(url)).toString('utf8')); }
  // ---- check
  async check(opts = {}) {
    const r = this.repo();
    if (!r) { this.set({ status: 'unconfigured', error: null }); if (opts.manual) throw new Error('No update source is set. Add your GitHub repository in Settings › Updates.'); return null; }
    if (['downloading', 'verifying', 'staging'].includes(this.state.status)) return this.state.info;
    if (this.busy) return this.state.info; this.busy = true;
    const quiet = !!opts.quiet && !opts.manual;      // background look: no flicker, no error banners
    if (!quiet) this.set({ status: 'checking', error: null });
    try {
      let rel;
      try {
        // a conditional request: GitHub answers 304 (and doesn't count it against the rate limit) when nothing changed
        const hdr = {}; if (quiet && this.etag && this.etagRepo === r && ['available', 'ready', 'uptodate'].includes(this.state.status)) hdr['If-None-Match'] = this.etag;
        let newTag = null;
        rel = JSON.parse((await this.get(`${this.api}/repos/${r}/releases/latest`, { headers: hdr, onHeaders: (h) => { newTag = h.etag || null; } })).toString('utf8'));
        this.etag = newTag; this.etagRepo = r;
      }
      catch (e) {
        if (e.status === 304) { this.setPrefs({ lastCheck: Date.now() }); return this.state.info; }
        if (quiet) return this.state.info;
        if (e.status === 404) throw new Error(`No published release found in ${r} yet.`);
        if (e.status === 403) throw new Error('GitHub rate limit reached. DP Clip Finder will try again later.');
        throw new Error('Couldn’t reach GitHub: ' + e.message);
      }
      const assets = rel.assets || [];
      const man = assets.find((a) => a.name === 'update-manifest.json'), sig = assets.find((a) => a.name === 'update-manifest.json.sig');
      if (!man || !sig) throw new Error(`Release ${rel.tag_name} has no signed update manifest.`);
      const text = (await this.get(man.browser_download_url)).toString('utf8');
      const sigText = (await this.get(sig.browser_download_url)).toString('utf8');
      if (!this.verify(text, sigText)) throw new Error('The update’s signature is not valid. It was ignored for your safety.');
      const m = JSON.parse(text);
      if (!m || m.schema !== 1 || m.product !== 'dp-clip-finder' || !parseV(m.version)) throw new Error('Invalid update manifest.');
      if (!m.payload || !/^[a-f0-9]{64}$/.test(m.payload.sha256) || !(m.payload.size > 0) || !m.payload.asset) throw new Error('Invalid update manifest: payload missing.');
      const tag = String(rel.tag_name || '').replace(/^v/, ''); if (tag && cmp(tag, m.version) !== 0) throw new Error('Release tag and signed manifest disagree; update ignored.');
      const a = assets.find((x) => x.name === m.payload.asset); if (!a) throw new Error(`Release asset ${m.payload.asset} is missing.`);
      const info = { version: m.version, notes: m.notes || rel.body || '', released: m.released || rel.published_at, url: rel.html_url, manifest: m, payloadUrl: a.browser_download_url, minShell: m.minShell || 1 };
      this.setPrefs({ lastCheck: Date.now() });
      const st = readJSON(this.stateFile, {});
      if (cmp(m.version, this.version) <= 0) { this.set({ status: 'uptodate', info: null }); return null; }
      if (info.minShell > this.shell) { this.set({ status: 'needs_download', info }); return null; }
      if (st.pending === m.version) { this.set({ status: 'ready', info }); return info; }
      if ((st.failed || []).includes(m.version) && !opts.manual) { this.set({ status: 'uptodate', info: null }); return null; }
      this.set({ status: 'available', info });
      return info;
    } catch (e) {
      if (!quiet) this.set({ status: 'error', error: e.message });
      if (opts.manual) throw e;
      return null;
    } finally { this.busy = false; }
  }
  // ---- install
  async install() {
    const info = this.state.info;
    if (!info) throw new Error('No update to install.');
    const m = info.manifest;
    try {
      this.set({ status: 'downloading', progress: 0, error: null, label: 'Downloading update…' });
      fs.mkdirSync(this.staging, { recursive: true });
      const zip = path.join(this.staging, m.payload.asset + '.part');
      await this.get(info.payloadUrl, { toFile: zip, timeout: 60000, maxBytes: m.payload.size + 1024, onProgress: (p) => this.set({ status: 'downloading', progress: p.total ? p.received / p.total : p.received / m.payload.size }) });
      this.set({ status: 'verifying', label: 'Verifying…' });
      const size = fs.statSync(zip).size;
      if (size !== m.payload.size) { rm(zip); throw new Error(`Download size mismatch (${size} ≠ ${m.payload.size}).`); }
      if ((await sha256File(zip)) !== m.payload.sha256) { rm(zip); throw new Error('Checksum mismatch. The download was discarded.'); }
      this.set({ status: 'staging', label: 'Preparing the new version…' });
      const stg = path.join(this.versions, m.version + '.staging'); rm(stg);
      unzip(zip, stg); rm(zip);
      let root = stg;
      if (!fs.existsSync(path.join(root, 'payload.json'))) { const sub = fs.readdirSync(root).map((n) => path.join(root, n)).find((p) => fs.existsSync(path.join(p, 'payload.json'))); if (sub) root = sub; }
      const pj = readJSON(path.join(root, 'payload.json'), null);
      if (!pj || pj.version !== m.version || pj.product !== 'dp-clip-finder') { rm(stg); throw new Error('The downloaded package is not the expected version.'); }
      for (const f of ['main.js', 'preload.js', path.join('ui', 'index.html')]) if (!fs.existsSync(path.join(root, f))) { rm(stg); throw new Error('The downloaded package is incomplete (' + f + ').'); }
      const dest = path.join(this.versions, m.version); rm(dest);
      fs.renameSync(root, dest); if (root !== stg) rm(stg);
      const st = readJSON(this.stateFile, {}); st.pending = m.version; fs.writeFileSync(this.stateFile, JSON.stringify(st));
      this.cleanup(m.version);
      this.set({ status: 'ready', progress: 1, label: 'Update ready' });
      return true;
    } catch (e) { this.set({ status: 'error', error: e.message }); throw e; }
  }
  cancel() { if (this.current) try { this.current.destroy(); } catch (e) { /* done */ } }
  cleanup(also) {
    const st = readJSON(this.stateFile, {});
    const keep = new Set([st.active, st.previous, st.pending, also, this.version].filter(Boolean));
    let list = []; try { list = fs.readdirSync(this.versions); } catch (e) { return; }
    for (const v of list) if (!keep.has(v)) rm(path.join(this.versions, v));
  }
  schedule() {
    clearInterval(this.timer);
    if (this.prefs().auto === false) return;
    setTimeout(() => this.check({ quiet: true }).catch(() => {}), 3000).unref();
    // every 30 seconds, quietly; when a newer release has been published the banner appears by itself
    this.timer = setInterval(() => { if (this.prefs().auto !== false) this.check({ quiet: true }).catch(() => {}); }, 30 * 1000); this.timer.unref();
  }
}
module.exports = { Updater, cmp, parseV };
