'use strict';
// DP Clip Finder: a Mac app (Electron) in DPtoolkit's look. Put in a screenshot, a short clip, a whole edit or a
// sound; point it at your long videos; get the clip back with its time, saved as a video After Effects opens.
// Everything happens on this Mac: videos are read with the ffmpeg inside the app and never sent anywhere.
const { app, BrowserWindow, dialog, shell, Menu, ipcMain, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { Finder } = require('./engine/finder');
const ff = require('./engine/ff');
const { Licence } = require('./engine/licence');
const { Updater } = require('./engine/updater');
const PAYLOAD = JSON.parse(fs.readFileSync(path.join(__dirname, 'payload.json'), 'utf8'));
const VERSION = PAYLOAD.version;

const NAME = 'DP Clip Finder';
const MAC = process.platform === 'darwin';
app.setName(NAME);
if (process.env.DPCF_DATA) app.setPath('userData', path.resolve(process.env.DPCF_DATA));
const DATA = path.join(app.getPath('userData'), 'data');

let win = null, finder = null, licence = null, updater = null;
const send = (ev, data) => { if (win && !win.isDestroyed()) try { win.webContents.send('dp', ev, data); } catch (e) { /* closing */ } };

const FILTERS = {
  refs: [{ name: 'Pictures, clips and sounds', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff', 'gif', 'heic', 'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'aif', 'aiff'] }, { name: 'Everything', extensions: ['*'] }],
  videos: [{ name: 'Videos', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'ts', 'm2ts', 'mts', 'wmv', 'mpg', 'mxf'] }, { name: 'Everything', extensions: ['*'] }],
  scans: [{ name: 'DP Clip Finder scans', extensions: ['dpscans'] }, { name: 'Everything', extensions: ['*'] }],
};
async function pick(kind, title, many = true) {
  const props = kind === 'folder' ? ['openDirectory', 'createDirectory'] : ['openFile'].concat(many ? ['multiSelections'] : []);
  if (kind === 'videosOrFolders') props.push('openDirectory');
  const r = await dialog.showOpenDialog(win, { title, properties: props, filters: FILTERS[kind === 'videosOrFolders' ? 'videos' : kind] });
  return r.canceled ? [] : r.filePaths;
}

// Everything the page may ask for. Each answers a value or throws an Error whose message the page shows.
const api = {
  // the page asks this first: if the saved activation is due a check with the server, that happens now (a few seconds at most)
  licence: async () => {
    const st = licence.evaluate();
    if (st.state === 'active' && !st.needsRefresh) return licence.status();
    if (['none', 'invalid', 'wrong_device'].includes(st.state)) return licence.status();
    const r = await Promise.race([licence.refresh(), new Promise((res) => setTimeout(() => res(null), 8000))]);
    return r || licence.status();
  },
  activate: (key) => licence.activate(key),
  deactivate: async () => { await licence.deactivate(); setTimeout(() => { if (win && !win.isDestroyed()) win.reload(); }, 300); return true; },
  state: () => finder.state(),
  info: () => ({ version: VERSION, ffmpeg: ff.ffmpegPath(), data: DATA, mac: MAC, arch: process.arch }),
  setPrefs: (p) => finder.setPrefs(p),
  // updates (always allowed, even before a key is entered: an update may be the fix)
  updateState: () => updater.publicState(),
  updateCheck: (manual) => updater.check({ manual: !!manual }).then(() => updater.publicState()),
  updateInstall: () => updater.install().then(() => updater.publicState()),
  updateSet: (p) => { const o = {}; if (p && typeof p.repo === 'string') { const r = p.repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, ''); if (r && !/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Error('That isn’t a GitHub repository. It looks like name/repository.'); o.repo = r; } if (p && typeof p.auto === 'boolean') o.auto = p.auto; updater.setPrefs(o); updater.schedule(); updater.set({}); return updater.publicState(); },
  updateRestart: () => { setTimeout(() => { app.relaunch(); app.quit(); }, 150); return true; },
  // step 1
  pickRefs: async () => { const f = await pick('refs', 'What are you looking for?'); return f.length ? finder.addRefs(f) : 0; },
  addRefs: (paths) => finder.addRefs(paths),
  pasteImage: (bytes, ext) => finder.addPasted(Buffer.from(bytes), ext),
  removeRef: (id) => finder.removeRef(id),
  clearRefs: () => finder.clearRefs(),
  setRegion: (id, r) => finder.setRegion(id, r),
  refStill: async (id, t) => {
    const ref = finder.db.refs.find((r) => r.id === id); if (!ref) return null;
    const out = path.join(finder.cacheDir, `ref-${id}-${Math.round((t || 0) * 1000)}.jpg`);
    return require('./engine/saver').still(ref.path, t || 0, out, 480);
  },
  // step 2
  addGroup: (name) => finder.addGroup(name),
  renameGroup: (id, name) => finder.renameGroup(id, name),
  removeGroup: (id) => finder.removeGroup(id),
  setLook: (ids) => finder.setLook(ids),
  pickVideos: async (gid) => { const f = await pick('videos', 'Videos to look in'); return f.length ? finder.addVideos(f, gid) : null; },
  pickFolder: async (gid) => { const f = await pick('folder', 'A folder of videos'); return f.length ? finder.addVideos(f, gid) : null; },
  addVideos: (paths, gid) => finder.addVideos(paths, gid),
  removeVideo: (key) => finder.removeVideo(key),
  moveVideo: (key, gid) => finder.moveVideo(key, gid),
  locate: async (key) => { const f = await pick('videos', 'Where is this video?', false); if (f.length) await finder.locate(key, f[0]); return f.length > 0; },
  // step 3
  find: () => finder.find(),
  pause: () => finder.pause(),
  resume: () => finder.resume(),
  stop: () => finder.stop(),
  forgetFinds: () => finder.forgetFinds(),
  save: (fid, o) => finder.save(fid, Object.assign({ again: true }, o || {})),
  reject: (fid) => finder.reject(fid),
  choose: (fid, i) => finder.choose(fid, i),
  preview: (fid) => finder.previewOf(fid),
  intoAE: (fids) => finder.intoAE(fids),
  filesIntoAE: (files) => finder.filesIntoAE(files),
  rebuild: (rid) => finder.rebuild(rid),
  // scans
  exportScans: async (gid) => {
    const g = finder.db.groups.find((x) => x.id === gid);
    const r = await dialog.showSaveDialog(win, { title: 'Share scans', defaultPath: path.join(app.getPath('desktop'), `${(g ? g.name : 'Scans').replace(/[\/:]/g, ' ')}.dpscans`), filters: FILTERS.scans });
    if (r.canceled || !r.filePath) return null;
    const out = finder.exportScans(gid, r.filePath); shell.showItemInFolder(out.file); return out;
  },
  importScans: async () => { const f = await pick('scans', 'Add a scan file', false); return f.length ? finder.importScans(f[0]) : null; },
  // scenepack
  pickScenepackVideo: async () => { const f = await pick('videos', 'Pick a long video to cut into shots', false); return f[0] || null; },
  scenepack: (file) => { finder.scenepack(file).catch((e) => send('toast', { type: 'error', title: 'Scenepack', msg: e.message })); return true; },
  stopScenepack: () => finder.stopScenepack(),
  closeScenepack: () => finder.closeScenepack(),
  pickSaveFolder: async (which) => {
    const f = await pick('folder', 'Where saved clips go', false); if (!f.length) return null;
    if (which === 'scenepack') finder.setPrefs({ scenepack: { folder: f[0] } }); else finder.setPrefs({ folder: f[0] });
    return f[0];
  },
  // the Mac
  reveal: (f) => { if (f && fs.existsSync(f)) shell.showItemInFolder(f); else throw new Error('That file isn’t there any more.'); },
  openPath: async (f) => { if (!f || !fs.existsSync(f)) throw new Error('That isn’t there any more.'); fs.mkdirSync(f, { recursive: true }); const e = await shell.openPath(f); if (e) throw new Error(e); },
  openSaveFolder: async () => { const d = finder.saveFolder(); fs.mkdirSync(d, { recursive: true }); await shell.openPath(d); },
  openData: () => shell.openPath(DATA),
  trash: async (f) => { await shell.trashItem(f); finder.db.saved = finder.db.saved.filter((s) => s.file !== f); finder.changed(); },
  dataSize: () => {
    let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else n += fs.statSync(p).size; } };
    try { walk(DATA); } catch (e) { /* none */ } return n;
  },
  clearCache: () => { for (const f of fs.readdirSync(finder.cacheDir)) try { fs.unlinkSync(path.join(finder.cacheDir, f)); } catch (e) { /* busy */ } for (const l of Object.values(finder.db.finds)) for (const f of l) f.frame = null; finder.changed(); },
  openLink: (u) => { if (/^https:\/\//.test(u)) shell.openExternal(u); },
};

const OPEN = new Set(['licence', 'activate', 'deactivate', 'info', 'openLink', 'updateState', 'updateCheck', 'updateInstall', 'updateSet', 'updateRestart']);
ipcMain.handle('dp', async (e, name, args) => {
  if (!win || e.sender !== win.webContents) throw new Error('Not this window.');
  const fn = api[name];
  if (!fn) throw new Error('Unknown action: ' + name);
  if (!OPEN.has(name) && !licence.valid()) throw new Error('Put in your key first (DP Clip Finder is locked without one).');
  try { return await fn(...(args || [])); }
  catch (err) { throw new Error(err && err.message ? err.message : String(err)); }
});

function menu() {
  if (!MAC) { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
}

function start() {
  licence = new Licence(path.join(DATA, 'licence'), { version: VERSION, dev: !app.isPackaged });
  updater = new Updater({ dir: path.join(app.getPath('userData'), 'updates'), payloadDir: __dirname, version: VERSION, shell: (global.__dpcf && global.__dpcf.shell) || 1, dev: !app.isPackaged, onState: (st) => send('update', st) });
  updater.schedule();
  // every half hour: re-check with the server when it's due; if the key was reset or revoked, the window goes back to the key screen
  setInterval(async () => { const st = licence.evaluate(); if (st.state === 'active' && !st.needsRefresh) return; await licence.refresh(); if (!licence.valid() && win && !win.isDestroyed()) win.reload(); }, 30 * 60 * 1000).unref();
  finder = new Finder({ data: DATA, movies: app.getPath('videos') });
  for (const ev of ['state', 'job', 'toast', 'video', 'scenepack']) finder.on(ev, (d) => send(ev, d));
  win = new BrowserWindow({
    width: 1320, height: 900, minWidth: 820, minHeight: 600, title: NAME, backgroundColor: '#0b0c0e', show: false,
    titleBarStyle: MAC ? 'hiddenInset' : 'default', trafficLightPosition: { x: 14, y: 16 },
    icon: MAC ? undefined : nativeImage.createFromPath(path.join(__dirname, 'ui', 'icon.png')),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.webContents.once('did-finish-load', () => { try { if (global.__dpcfBootOk) global.__dpcfBootOk(); } catch (e) { /* not started by the starter */ } });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    // the Dock icon is set from the app itself, so a new logo arrives with an update
    if (MAC && app.dock) { try { app.dock.setIcon(nativeImage.createFromPath(path.join(__dirname, 'ui', 'dock.png'))); } catch (e) { /* keep the built-in icon */ } }
    menu(); start();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { try { finder && finder.close(); } catch (e) { /* closing anyway */ } });
}
