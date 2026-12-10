'use strict';
// Licence: a key is activated once on this computer with the DP licence server (lumo-licenses). The server ties the key to
// this computer, so it works on one computer at a time, and answers with a signed token that is checked offline here.
// The app re-checks with the server now and then; if it can't be reached it keeps working until the token's offline period ends.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const http = require('http');
const cp = require('child_process');

const PRODUCT = 'clipfinder';
const API = 'https://lumo-licenses.destanmalenstein.workers.dev';
const PUBLIC_PEM = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAZfRmw3TbSAhEJyhYlBVONbov4h2wxsM+DZFq2MbZMsA=\n-----END PUBLIC KEY-----\n';
const KEY_RE = /^CF-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const DEFINITIVE = [400, 403, 404, 409];

function normalizeKey(input) {
  const s = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 18 || !s.startsWith('CF')) return null;
  const b = s.slice(2);
  const key = 'CF-' + b.slice(0, 4) + '-' + b.slice(4, 8) + '-' + b.slice(8, 12) + '-' + b.slice(12, 16);
  return KEY_RE.test(key) ? key : null;
}
const keyHint = (key) => 'CF-····-····-····-' + key.slice(-4);
const b64 = (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Buffer.from(s, 'base64'); };

class Licence {
  // opts: { dir, version, dev } (dev only in tests: lets a test point at its own server and public key)
  constructor(dir, opts = {}) {
    this.dir = dir; this.file = path.join(dir, 'activation.json'); this.version = opts.version || '1.0.0';
    this.api = (opts.dev && process.env.DPCF_LICENSE_API) || API;
    this.pub = crypto.createPublicKey((opts.dev && process.env.DPCF_LICENSE_PUB) || PUBLIC_PEM);
    this.clock = () => Date.now(); this.refreshing = null; this.dev = !!opts.dev; this._dev = null;
  }
  // ---- this computer
  hardwareId() {
    if (this._hw) return this._hw;
    if (this.dev && process.env.DPCF_DEVICE) return (this._hw = process.env.DPCF_DEVICE);
    let id = '';
    try {
      if (process.platform === 'darwin') { const o = cp.execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 }); const m = /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{36})"/.exec(o); if (m) id = m[1]; }
      else if (process.platform === 'win32') { const o = cp.execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', timeout: 5000, windowsHide: true }); const m = /MachineGuid\s+REG_SZ\s+([0-9A-Fa-f-]{20,})/.exec(o); if (m) id = m[1]; }
      else { id = fs.readFileSync('/etc/machine-id', 'utf8').trim(); }
    } catch (e) { /* falls back below */ }
    if (!id) { // last resort: a random id kept next to the activation
      const f = path.join(this.dir, 'device-id');
      try { id = fs.readFileSync(f, 'utf8').trim(); } catch (e) { /* new */ }
      if (!id) { id = crypto.randomUUID(); fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(f, id); }
    }
    return (this._hw = id);
  }
  device() { return this._dev || (this._dev = crypto.createHash('sha256').update('dpcf-device-v1|' + this.hardwareId()).digest('hex')); }
  deviceName() { return String(os.hostname() || 'Computer').replace(/\.local$/i, '').slice(0, 64); }
  // ---- stored token
  read() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return null; } }
  write(rec) { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(rec)); try { fs.chmodSync(this.file, 0o600); } catch (e) { /* windows */ } }
  remove() { try { fs.unlinkSync(this.file); } catch (e) { /* none */ } }
  verifyToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    try {
      if (!crypto.verify(null, Buffer.from(parts[0], 'utf8'), this.pub, b64(parts[1]))) return null;
      const p = JSON.parse(b64(parts[0]).toString('utf8'));
      return p && p.typ === 'lumo-activation' && p.v === 1 && p.prod === PRODUCT && typeof p.exp === 'number' ? p : null;
    } catch (e) { return null; }
  }
  /** What this computer may do right now, without the network: none | invalid | wrong_device | clock | expired | active */
  evaluate() {
    if (this.dev && process.env.DPCF_NO_LICENCE === '1') return { state: 'active', rec: { keyHint: 'dev' }, p: { exp: 4e9 }, offlineUntil: 4e12 };
    const rec = this.read();
    if (!rec || !rec.token) return { state: 'none' };
    const p = this.verifyToken(rec.token);
    if (!p) return { state: 'invalid', rec };
    if (p.dev !== this.device()) return { state: 'wrong_device', rec };
    const now = this.clock() / 1000, slack = p.trial ? 120 : 86400;
    if (now < (rec.maxSeen || 0) / 1000 - slack || now < p.iat - slack) return { state: 'clock', rec, p };
    if (now > p.exp) return { state: 'expired', rec, p };
    if (!rec.maxSeen || this.clock() - rec.maxSeen > (p.trial ? 30e3 : 3600e3)) { rec.maxSeen = this.clock(); try { this.write(rec); } catch (e) { /* read-only */ } }
    return { state: 'active', rec, p, needsRefresh: now >= p.ref, offlineUntil: p.exp * 1000, trial: !!p.trial };
  }
  valid() { return this.evaluate().state === 'active'; }
  NOTICES = {
    expired: 'DP Clip Finder couldn’t reach the licence server for a while. Connect to the internet and press Try again. Your key isn’t needed.',
    clock: 'This computer’s date and time look wrong, so the licence can’t be checked offline. Fix the clock or connect to the internet, then press Try again.',
    wrong_device: 'This activation belongs to a different computer. Enter your key to activate this one.',
    invalid: 'The saved activation isn’t valid any more. Enter your key to activate again.',
  };
  /** For the page */
  status(extra) {
    const st = this.evaluate();
    const out = { ok: st.state === 'active', state: st.state, notice: this.NOTICES[st.state] || '', canRetry: st.state === 'expired' || st.state === 'clock' };
    if (st.state === 'active') Object.assign(out, { keyHint: st.rec.keyHint || '', activatedAt: st.rec.activatedAt, lastCheck: st.rec.lastCheck, offlineUntil: st.offlineUntil, trial: st.trial, trialEndsAt: st.trial ? st.p.exp * 1000 : null });
    return Object.assign(out, extra || {});
  }
  // ---- the server
  post(route, body) {
    return new Promise((resolve, reject) => {
      let u; try { u = new URL(this.api + route); } catch (e) { return reject(new Error('The licence server address is invalid.')); }
      const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
      if (u.protocol !== 'https:' && !(this.dev && local)) return reject(new Error('The licence server must use HTTPS.'));
      const data = Buffer.from(JSON.stringify(body));
      const fail = (e) => reject(Object.assign(new Error('Couldn’t reach the licence server. Check your internet connection and try again.'), { network: true, cause: e && e.message }));
      const req = (u.protocol === 'https:' ? https : http).request({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, method: 'POST', timeout: 15000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'User-Agent': 'DPClipFinder/' + this.version } }, (res) => {
        let buf = ''; res.on('data', (d) => { if (buf.length < 50000) buf += d; });
        res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (e) { /* not json */ } resolve({ status: res.statusCode, data: j || {} }); });
        res.on('error', fail);
      });
      req.on('timeout', () => req.destroy(new Error('timed out'))); req.on('error', fail); req.end(data);
    });
  }
  async activate(rawKey) {
    const key = normalizeKey(rawKey);
    if (!key) {
      const s = String(rawKey || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (s.startsWith('DP')) throw new Error('That’s a DPtoolkit key. DP Clip Finder keys start with CF- (CF-XXXX-XXXX-XXXX-XXXX).');
      throw new Error('That isn’t a complete DP Clip Finder key. Keys look like CF-XXXX-XXXX-XXXX-XXXX.');
    }
    const r = await this.post('/v1/activate', { key, product: PRODUCT, device: this.device(), deviceName: this.deviceName(), appVersion: this.version });
    if (r.status === 200 && r.data.token) {
      const p = this.verifyToken(r.data.token);
      if (!p || p.dev !== this.device()) throw new Error('The licence server’s answer couldn’t be verified. Please update DP Clip Finder.');
      this.write({ version: 1, token: r.data.token, keyHint: keyHint(key), activatedAt: this.clock(), lastCheck: this.clock(), maxSeen: this.clock() });
      return this.status();
    }
    throw Object.assign(new Error(r.data.message || ('The licence server answered with an error (' + r.status + '). Please try again later.')), { code: r.data.error || 'server_error' });
  }
  /** Online check. Never throws: on network trouble the saved activation keeps working until it runs out. */
  refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const rec = this.read(); if (!rec || !rec.token) return this.status();
      let r;
      try { r = await this.post('/v1/validate', { token: rec.token, device: this.device(), appVersion: this.version }); }
      catch (e) { rec.lastAttempt = this.clock(); try { this.write(rec); } catch (x) { /* read-only */ } return this.status({ offline: true }); }
      if (r.status === 200 && r.data.token && this.verifyToken(r.data.token)) { Object.assign(rec, { token: r.data.token, lastCheck: this.clock(), maxSeen: this.clock() }); this.write(rec); return this.status(); }
      if (DEFINITIVE.includes(r.status)) { this.remove(); return Object.assign(this.status(), { ended: r.data.error || 'deactivated', notice: r.data.message || 'This computer is no longer activated.' }); }
      rec.lastAttempt = this.clock(); try { this.write(rec); } catch (x) { /* read-only */ }
      return this.status({ offline: true });
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  async deactivate() {
    const rec = this.read();
    if (!rec || !rec.token) { this.remove(); return true; }
    const r = await this.post('/v1/deactivate', { token: rec.token, device: this.device() });
    if (r.status === 200 || DEFINITIVE.includes(r.status)) { this.remove(); return true; }
    throw new Error(r.data.message || 'Couldn’t deactivate right now. Please try again later.');
  }
}
module.exports = { Licence, normalizeKey };
