'use strict';
// Into After Effects: the After Effects that's open (or else the newest installed) is asked to run a small script
// (a Mac: over AppleScript; Windows: AfterFX.exe -r): clips imported into a "DP Clip Finder" folder and, with a comp open, laid at the playhead;
// or a whole edit rebuilt from its found shots on the edit's own cuts. The first time, macOS asks whether DP Clip
// Finder may control After Effects: say OK.
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32';
const sh = (cmd, args, o = {}) => new Promise((res) => cp.execFile(cmd, args, Object.assign({ timeout: 120000, maxBuffer: 4e6, windowsHide: true }, o), (err, out, errOut) => res({ err, out: String(out || ''), errOut: String(errOut || '') })));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findAE() {
  if (WIN) {
    const roots = [process.env.ProgramFiles || 'C:\\Program Files', process.env['ProgramW6432'], 'C:\\Program Files'].filter(Boolean);
    let best = null;
    for (const r of [...new Set(roots)]) {
      const adobe = path.join(r, 'Adobe');
      let ls = []; try { ls = fs.readdirSync(adobe); } catch (e) { continue; }
      for (const d of ls) {
        const m = /^Adobe After Effects(?: (?:CC )?(\d{4}))?(?: \(Beta\))?$/i.exec(d);
        if (!m) continue;
        const exe = path.join(adobe, d, 'Support Files', 'AfterFX.exe');
        if (fs.existsSync(exe) && (!best || (+m[1] || 0) > best.year)) best = { name: d, path: exe, year: +m[1] || 0 };
      }
    }
    if (!best) throw new Error('After Effects isn’t installed on this computer (looked in Program Files\\Adobe).');
    return best;
  }
  if (process.platform !== 'darwin') throw new Error('Sending clips into After Effects works on a Mac or on Windows.');
  const ps = await sh('/bin/ps', ['-axo', 'comm']);
  const running = ps.out.split('\n').map((l) => /(\/[^\n]*?\/(Adobe After Effects[^/]*)\.app)\/Contents\/MacOS\//.exec(l)).find(Boolean);
  if (running) return { name: running[2], path: running[1], running: true };
  let best = null;
  for (const dir of ['/Applications', path.join(os.homedir(), 'Applications')]) {
    let ls = []; try { ls = fs.readdirSync(dir); } catch (e) { continue; }
    for (const d of ls) {
      const m = /^Adobe After Effects(?: (?:CC )?(\d{4}))?(?: \(Beta\))?$/.exec(d);
      if (!m) continue;
      const app = path.join(dir, d, d + '.app');
      if (fs.existsSync(app) && (!best || (+m[1] || 0) > best.year)) best = { name: d, path: app, year: +m[1] || 0, running: false };
    }
  }
  if (!best) throw new Error('After Effects isn’t installed on this Mac (looked in Applications).');
  return best;
}

const jsStr = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';

/**
 * Runs ExtendScript in After Effects. The script's answer comes back two ways: as the script's value (a Mac reads it
 * from AppleScript) and in a small file (needs After Effects' "Allow Scripts to Write Files and Access Network").
 * On Windows only the file can answer; without it, the script still runs and that's said.
 */
async function runJsx(body) {
  const ae = await findAE();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpcf-ae-'));
  const jsx = path.join(dir, 'run.jsx'), answer = path.join(dir, 'answer.txt');
  fs.writeFileSync(jsx, `(function(){\nfunction __done(t){try{var f=new File(${jsStr(answer)});f.encoding="UTF-8";f.open("w");f.write(t);f.close();}catch(x){}return t;}\ntry{\n${body}\n}catch(e){return __done("ERR|"+e.toString()+" (line "+e.line+")");}\n})();\n`, 'utf8');
  let said = '', r = null;
  if (WIN) {
    // AfterFX.exe -r hands the script to the After Effects that's open (or opens it); it answers by the file
    cp.spawn(ae.path, ['-r', jsx], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
    for (let i = 0; i < 240 && !said; i++) { await sleep(500); try { said = fs.readFileSync(answer, 'utf8'); } catch (e) { /* not yet */ } }
    if (!said) { setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* later */ } }, 600000); return { ae: ae.name, said: '', unconfirmed: true }; }
  } else {
    const script = `tell application ${JSON.stringify(ae.name)}\nactivate\nDoScript ${JSON.stringify('$.evalFile(new File(' + jsStr(jsx) + '))')}\nend tell`;
    r = await sh('/usr/bin/osascript', ['-e', script]);
    try { said = fs.readFileSync(answer, 'utf8'); } catch (e) { said = r.out.trim(); }
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* tmp */ }
  if (!said) {
    const e = (r && (r.errOut || (r.err && r.err.message))) || '';
    if (/-1743|not allowed|Not authorized/i.test(e)) throw new Error('macOS didn’t allow DP Clip Finder to control After Effects. Turn it on in System Settings › Privacy & Security › Automation › DP Clip Finder › After Effects, then try again.');
    if (/-600|isn’t running|not running/i.test(e)) throw new Error(`${ae.name} didn’t answer. Open it, then try again.`);
    throw new Error('After Effects didn’t answer' + (e ? ': ' + e.trim().split('\n').pop() : '. Is a dialog open in it?'));
  }
  if (said.startsWith('ERR|')) throw new Error('After Effects: ' + said.slice(4));
  return { ae: ae.name, said };
}

const FOLDER = `function folderOf(name){var p=app.project;for(var i=1;i<=p.numItems;i++){var it=p.item(i);if(it instanceof FolderItem&&it.name==name)return it;}return p.items.addFolder(name);}
function imp(f,folder){var io=new ImportOptions(new File(f));var it=app.project.importFile(io);it.parentFolder=folder;return it;}`;

/** Imports files; with a comp open, lays them one after the other from the playhead. */
async function importClips(files) {
  const list = '[' + files.map(jsStr).join(',') + ']';
  const r = await runJsx(`${FOLDER}
if(!app.project)app.newProject();
app.beginUndoGroup("DP Clip Finder: import clips");
var files=${list};var folder=folderOf("DP Clip Finder");var comp=app.project.activeItem;var placed=0;var t=(comp instanceof CompItem)?comp.time:0;
for(var i=0;i<files.length;i++){var it=imp(files[i],folder);if(comp instanceof CompItem){var L=comp.layers.add(it);L.startTime=t;t+=it.duration;placed++;}}
app.endUndoGroup();
return __done("OK|"+files.length+"|"+placed+"|"+((comp instanceof CompItem)?comp.name:""));`);
  if (r.unconfirmed) return { ae: r.ae, imported: files.length, placed: 0, comp: '', unconfirmed: true };
  const [, n, placed, comp] = r.said.split('|');
  return { ae: r.ae, imported: +n, placed: +placed, comp };
}

/**
 * Rebuilds an edit: a new comp the size of the edit, the edit itself at the bottom (a guide layer, to compare), and
 * every found shot laid on the edit's own cut, showing the same part of the frame. shots: [{file, clipStart (source
 * time the saved clip starts at), srcAt (source time at the shot's start), a, b (edit times), box, flip, w, h}].
 */
async function rebuild(edit, shots) {
  const data = JSON.stringify({ edit, shots }).replace(/[\u2028\u2029]/g, ' ');
  const r = await runJsx(`${FOLDER}
if(!app.project)app.newProject();
app.beginUndoGroup("DP Clip Finder: rebuild edit");
var D=eval("("+${jsStr(data)}+")");var E=D.edit;var folder=folderOf("DP Clip Finder");
var comp=app.project.items.addComp(E.name+" rebuilt",E.w,E.h,1,E.duration,E.fps);comp.parentFolder=folder;
var ref=comp.layers.add(imp(E.file,folder));ref.guideLayer=true;ref.name="Your edit (guide)";ref.enabled=false;
for(var i=0;i<D.shots.length;i++){var s=D.shots[i];var it=imp(s.file,folder);var L=comp.layers.add(it);
 L.startTime=s.a-(s.srcAt-s.clipStart);L.inPoint=s.a;L.outPoint=s.b;
 var k=(E.w/(s.box.w*s.w)+E.h/(s.box.h*s.h))/2;var cx=(s.box.x+s.box.w/2)*s.w,cy=(s.box.y+s.box.h/2)*s.h;
 L.property("Transform").property("Scale").setValue([(s.flip?-100:100)*k,100*k]);
 L.property("Transform").property("Position").setValue([E.w/2-(cx-s.w/2)*k*(s.flip?-1:1),E.h/2-(cy-s.h/2)*k]);}
comp.openInViewer();app.endUndoGroup();return __done("OK|"+comp.name+"|"+D.shots.length);`);
  if (r.unconfirmed) return { ae: r.ae, comp: edit.name + ' rebuilt', shots: shots.length, unconfirmed: true };
  const [, comp, n] = r.said.split('|');
  return { ae: r.ae, comp, shots: +n };
}

module.exports = { findAE, importClips, rebuild };
