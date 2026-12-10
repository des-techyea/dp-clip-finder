/* DP Clip Finder — what every part of the page shares: the app's state, calls to the app, formatting. */
(function () {
  "use strict";
  const L = window.Lumo;
  const dp = window.dp;
  const CF = (L.cf = { state: null, job: null, info: null, refStills: {}, videoProgress: {} });

  CF.call = async (name, ...args) => {
    if (!dp) throw new Error("This page runs inside the DP Clip Finder app.");
    try {
      const r = await dp.call(name, ...args);
      if (r && r.unconfirmed) setTimeout(() => L.ui.toast(`Sent to ${r.ae}. It can’t confirm until you turn on Edit › Preferences › Scripting & Expressions › “Allow Scripts to Write Files and Access Network” in After Effects (with a comp open, the clips are laid in it at the playhead).`, { type: "info", title: "Into After Effects", duration: 9000 }), 400);
      return r;
    }
    catch (e) { const m = String((e && e.message) || e).replace(/^Error invoking remote method 'dp': (Error: )?/, ""); throw new Error(m); }
  };
  // the computer it runs on: words and keys differ between a Mac and Windows
  CF.WIN = !!(dp && dp.platform === "win32");
  CF.FM = CF.WIN ? "File Explorer" : "Finder";
  CF.CMD = CF.WIN ? "Ctrl+" : "⌘";
  CF.PC = CF.WIN ? "computer" : "Mac";
  CF.fileUrl = (p) => {
    if (!p) return "";
    const parts = String(p).replace(/\\/g, "/").split("/");
    const enc = parts.map((x, i) => (i === 0 && /^[A-Za-z]:$/.test(x) ? x : encodeURIComponent(x))).join("/");
    return /^[A-Za-z]:\//.test(enc) ? "file:///" + enc : enc.startsWith("//") ? "file:" + enc : "file://" + enc;
  };
  CF.pathOf = (file) => (dp && dp.pathOf ? dp.pathOf(file) : file.path || "");

  CF.tc = (t) => { if (t == null || !isFinite(t)) return "–"; t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; const ss = s.toFixed(2).padStart(5, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`; };
  CF.len = (s) => { if (!s || !isFinite(s)) return "0 s"; if (s < 60) return Math.round(s) + " s"; const m = Math.round(s / 60); if (m < 60) return m + " min"; return `${Math.floor(m / 60)} h ${m % 60} min`; };
  CF.eta = (s) => { if (s == null || !isFinite(s)) return ""; if (s < 60) return `about ${Math.max(1, Math.round(s))} s`; if (s < 3600) return `about ${Math.round(s / 60)} min`; return `about ${(s / 3600).toFixed(1)} h`; };
  CF.dir = (p) => (p ? String(p).replace(/[\\/][^\\/]*$/, "") || "/" : "");
  CF.base = (p) => (p ? String(p).split(/[\\/]/).pop() : "");
  CF.home = (p) => String(p || "").replace(/^\/Users\/[^/]+/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~");
  CF.levelLabel = { sure: "Sure", likely: "Likely", maybe: "Maybe" };
  CF.video = (key) => (CF.state ? CF.state.videos.find((v) => v.key === key) : null);
  CF.ref = (id) => (CF.state ? CF.state.refs.find((r) => r.id === id) : null);
  CF.group = (id) => (CF.state ? CF.state.groups.find((g) => g.id === id) : null);
  CF.SHOWABLE = /\.(png|jpe?g|webp|gif|bmp)$/i;

  /** A still of a reference at t (a clip's frame, or a picture the window can't show itself). */
  CF.refStill = async (ref, t) => {
    const k = ref.id + ":" + Math.round((t || 0) * 1000);
    if (CF.refStills[k]) return CF.refStills[k];
    const p = CF.call("refStill", ref.id, t || 0).then((f) => CF.fileUrl(f)).catch(() => "");
    CF.refStills[k] = p;
    return p;
  };
  CF.refPic = (ref, t) => (ref.kind === "image" && CF.SHOWABLE.test(ref.path) ? Promise.resolve(CF.fileUrl(ref.path)) : ref.kind === "sound" ? Promise.resolve("") : CF.refStill(ref, ref.kind === "clip" ? (t != null ? t : (ref.duration || 0) / 2) : 0));
  /** an <img> that fills in when its source is ready */
  CF.lazyImg = (promise, cls) => { const img = L.ui.h("img", { class: cls || "", alt: "" }); Promise.resolve(promise).then((u) => { if (u) img.src = u; else img.style.visibility = "hidden"; }); return img; };

  // re-render on state changes, at most once a frame
  const renderers = [];
  CF.onState = (fn) => renderers.push(fn);
  let raf = 0;
  CF.render = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; for (const f of renderers) { try { f(CF.state); } catch (e) { L.log.error("render", e); } } }); };
  const jobFns = [];
  CF.onJob = (fn) => jobFns.push(fn);
  CF.setState = (s) => { CF.state = s; CF.job = s.job; CF.render(); };
  CF.setJob = (j) => { CF.job = j; for (const f of jobFns) { try { f(j); } catch (e) { L.log.error("job", e); } } };

  /** runs an app call from a button, with its busy look and an error shown if it fails */
  CF.act = (el, label, fn) => L.ui.action(el, label, fn);
})();
