'use strict';
// DP Clip Finder: the starter. It never changes between updates. It runs the newest verified version from the updates folder,
// or the version that came with the app. If a new version can't start twice in a row, it goes back to the one before.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const SHELL = 1; // the starter's own version: a payload that needs a newer one asks for a new download
const base = process.env.DPCF_DATA ? path.resolve(process.env.DPCF_DATA) : app.getPath('userData');
const UP = path.join(base, 'updates'), STATE = path.join(UP, 'state.json'), VERS = path.join(UP, 'versions');
const BUILTIN = process.env.DPCF_PAYLOAD ? path.resolve(process.env.DPCF_PAYLOAD) : path.join(__dirname, 'payload');
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const write = (st) => { try { fs.mkdirSync(UP, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(st)); } catch (e) { /* read-only: updates just don't stick */ } };
const ver = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '')); return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0]; };
const newer = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const good = (dir) => { const pj = readJSON(path.join(dir, 'payload.json'), null); return pj && pj.product === 'dp-clip-finder' && (pj.minShell || 1) <= SHELL && fs.existsSync(path.join(dir, 'main.js')) ? pj : null; };

function choose() {
  const built = good(BUILTIN);
  if (!built) throw new Error('DP Clip Finder is damaged. Please download it again.');
  const st = readJSON(STATE, {});
  st.failed = st.failed || [];
  if (st.pending) { st.previous = st.active || null; st.active = st.pending; st.pending = null; st.tries = 0; }
  if (st.active) {
    const dir = path.join(VERS, st.active), pj = good(dir);
    if (!pj || !newer(st.active, built.version)) { st.active = null; st.tries = 0; } // gone, broken, or the app itself is newer now
    else if ((st.tries || 0) >= 2) { st.failed.push(st.active); st.active = st.previous && st.previous !== st.active ? st.previous : null; st.previous = null; st.tries = 0; if (st.active && !good(path.join(VERS, st.active))) st.active = null; }
    else st.tries = (st.tries || 0) + 1;
  }
  write(st);
  return st.active ? { dir: path.join(VERS, st.active), version: st.active } : { dir: BUILTIN, version: built.version };
}

const pick = choose();
global.__dpcf = { shell: SHELL, version: pick.version, dir: pick.dir, builtin: pick.dir === BUILTIN };
// the running version tells us it started fine (its window loaded): from now on it counts as good
global.__dpcfBootOk = () => { const st = readJSON(STATE, {}); if (st.tries) { st.tries = 0; write(st); } };
require(path.join(pick.dir, 'main.js'));
