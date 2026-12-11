/* DP Clip Finder — the Scenepack and Saved tabs, Settings, the Trim and box dialogs, and the tour. */
(function () {
  "use strict";
  const L = window.Lumo, CF = L.cf, S = L.store;
  const { h, ico, button, toast, dialog, confirm, menu, clear, toggle, segmented, slider, section } = L.ui;
  const call = CF.call;

  const row = (label, desc, control, o = {}) => h("div", { class: "set-row" + (o.stack ? " stack" : "") }, h("div", { class: "set-text" }, h("div", { class: "set-label" }, label), desc ? h("div", { class: "set-desc" }, desc) : null), control);
  const sel = (options, value, onChange) => { const s = h("select", { class: "select" }, options.map((o) => h("option", { value: o.value, selected: String(o.value) === String(value) }, o.label))); s.addEventListener("change", () => onChange(s.value)); return h("div", { class: "select-wrap" }, s, ico("chevronDown", 12)); };
  const pathRow = (p, onChange, onReset) => h("div", { class: "path-row" }, ico("folder", 14), h("span", { class: "p", tip: p }, "‎" + CF.home(p) + "‎"),
    button({ label: "Change", kind: "ghost", class: "btn-sm", onClick: onChange }), onReset ? button({ label: "Default", kind: "ghost", class: "btn-sm", onClick: onReset }) : null,
    button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Open", onClick: () => call("openPath", p) }));
  const fmtOptions = (st) => Object.entries(st.formats).map(([value, label]) => ({ value, label }));

  /* ------------------------------------------------------------ Scenepack maker */
  function buildScenepack(view) {
    const wrap = h("div", { class: "page" });
    const body = h("div");
    const sec = section("Scenepack maker", { icon: "scenes" }, h("div", { class: "lead" }, "Pick a long video: a film, an episode, a vlog, a stream. It finds ", h("b", null, "every cut"), " in it, then saves ", h("b", null, "each shot as its own clip"), ", ready to drag into After Effects. One pass over the video, so a film takes minutes, not hours."), body);
    const opts = h("div");
    const opsSec = section("How the shots are saved", { icon: "settings" }, opts);
    wrap.append(sec, opsSec);
    view.appendChild(wrap);
    let lastKey = "";
    CF.onState((st) => {
      const sp = st.scenepack, P = st.prefs.scenepack;
      const key = JSON.stringify([sp && sp.going, sp && sp.done, sp && sp.error, sp && sp.stopped, st.videos.length]);
      if (key !== lastKey) { lastKey = key; renderMain(st); }
      clear(opts).append(
        row("Format", "ProRes 422 HQ is what After Effects plays best. H.264 makes small files.", sel(fmtOptions(st), P.format, (v) => call("setPrefs", { scenepack: { format: v } }))),
        row("Shortest shot", "Shots shorter than this are joined to the next one (flashes, quick cuts).", slider({ min: 0.1, max: 3, step: 0.1, value: +P.minLen, format: (v) => (+v).toFixed(1) + " s", onChange: (v) => call("setPrefs", { scenepack: { minLen: v } }) }), { stack: true }),
        row("Cut sensitivity", "Lower finds more cuts (soft cuts and fades too); higher only hard cuts.", slider({ min: 4, max: 30, step: 1, value: +P.threshold, format: (v) => String(v), onChange: (v) => call("setPrefs", { scenepack: { threshold: v } }) }), { stack: true }),
        row("Saved in", "A folder named after the video is made inside it.", pathRow(P.folder || CF.home(st.saveFolder), () => call("pickSaveFolder", "scenepack"), P.folder ? () => call("setPrefs", { scenepack: { folder: "" } }) : null), { stack: true }));
    });
    function renderMain(st) {
      const sp = st.scenepack;
      clear(body);
      if (sp && sp.going) {
        const p = L.ui.progress();
        p.set(sp.fraction || 0, sp.phase === "cuts" ? `Looking for every cut in it… (${CF.len(sp.duration)} of video)` : "Saving every shot…");
        body.append(h("div", { class: "row", style: { marginTop: "12px" } }, h("b", { class: "grow" }, sp.name), button({ label: "Stop", icon: "stop", class: "btn-stop", onClick: () => call("stopScenepack") })), h("div", { style: { marginTop: "10px" }, id: "sp-progress" }, p));
        body._p = p;
        return;
      }
      if (sp && sp.done) {
        body.append(h("div", { class: "note", style: { marginTop: "12px" } }, ico("check", 14), h("div", { class: "grow" }, h("b", null, `${sp.count} shots saved`), ` from ${sp.name}, in “${CF.base(sp.dir)}”.`)),
          h("div", { class: "row wrap", style: { marginTop: "10px" } },
            button({ label: "Show them", icon: "reveal", kind: "primary", onClick: () => call("openPath", sp.dir) }),
            button({ label: "All into After Effects", icon: "ae", onClick: async () => { const r = await call("filesIntoAE", sp.files); toast(`${r.imported} shots imported into ${r.ae}.`, { type: "success" }); } }),
            button({ label: "Make another", icon: "plus", kind: "ghost", onClick: () => call("closeScenepack") })));
        return;
      }
      if (sp && sp.error) body.append(h("div", { class: "note warn", style: { marginTop: "12px" } }, ico("warning", 14), sp.error));
      const choose = button({ label: "Choose a video…", icon: "film", kind: "primary", onClick: async () => { const f = await call("pickScenepackVideo"); if (f) await call("scenepack", f); } });
      const mine = st.videos.filter((v) => v.path && !v.missing);
      const pickMine = mine.length ? sel([{ value: "", label: "or one of your videos…" }].concat(mine.map((v) => ({ value: v.path, label: v.name }))), "", (p) => { if (p) CF.act(null, "Scenepack", () => call("scenepack", p)); }) : null;
      const drop = h("div", { class: "droprow", style: { marginTop: "12px" } }, ico("film", 18), h("div", { class: "grow" }, "Drop a video here, or"), choose, pickMine);
      drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drop-on"); });
      drop.addEventListener("dragleave", () => drop.classList.remove("drop-on"));
      drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("drop-on"); const f = e.dataTransfer.files[0]; const p = f && CF.pathOf(f); if (p) CF.act(null, "Scenepack", () => call("scenepack", p)); });
      body.append(drop);
    }
    window.dp && window.dp.on((ev, d) => { if (ev === "scenepack" && body._p && d.going) body._p.set(d.fraction || 0, d.phase === "cuts" ? `Looking for every cut in it… (${CF.len(d.duration)} of video)` : "Saving every shot…"); });
  }

  /* ------------------------------------------------------------ Saved clips */
  function buildSaved(view) {
    const wrap = h("div", { class: "page" });
    const list = h("div");
    const sec = section("Saved clips", { icon: "folder", actions: [
      button({ label: "Open the folder", icon: "reveal", class: "btn-sm", onClick: () => call("openSaveFolder") }),
      button({ label: "All into After Effects", icon: "ae", class: "btn-sm", onClick: async () => { const files = (CF.state.saved || []).map((s) => s.file); if (!files.length) throw new Error("Nothing saved yet."); const r = await call("filesIntoAE", files); toast(`${r.imported} clips imported into ${r.ae}.`, { type: "success" }); } }),
    ] }, list);
    wrap.appendChild(sec);
    view.appendChild(wrap);
    CF.onState((st) => {
      clear(list);
      if (!st.saved.length) { list.appendChild(L.ui.empty("folder", "No clips saved yet", "Finds are saved by themselves (Settings › Saving), or press Save it on a find.")); return; }
      list.appendChild(h("div", { class: "hint", style: { marginBottom: "8px" } }, `${st.saved.length} clip${st.saved.length === 1 ? "" : "s"} in ${CF.home(st.saveFolder)}`));
      for (const s of st.saved) {
        let frame = null;
        for (const l of Object.values(st.finds)) { const f = l.find((x) => x.id === s.find); if (f && f.frame) frame = f.frame; }
        list.appendChild(h("div", { class: "saved-row" },
          h("div", { class: "sthumb", style: frame ? { backgroundImage: `url("${CF.fileUrl(frame)}")` } : null }, frame ? null : ico("film", 16)),
          h("div", { style: { minWidth: 0 } }, h("div", { class: "sname", tip: s.file }, CF.base(s.file)), h("div", { class: "smeta" }, `${s.video} at ${CF.tc(s.t)} · ${s.dur.toFixed(1)} s · ${st.formats[s.format] || s.format}`)),
          h("div", { class: "sacts" },
            button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in " + CF.FM, onClick: () => call("reveal", s.file) }),
            button({ icon: "ae", kind: "ghost", class: "btn-sm", tip: "Into After Effects", onClick: async () => { const r = await call("filesIntoAE", [s.file]); toast(r.placed ? `In “${r.comp}”.` : `Imported into ${r.ae}.`, { type: "success" }); } }),
            button({ icon: "trash", kind: "ghost", class: "btn-sm", tip: "Move to the Trash", onClick: async () => { if (await confirm("Move to the Trash?", CF.base(s.file), { danger: true, ok: "Move to Trash" })) await call("trash", s.file); } }))));
      }
    });
  }

  /* ------------------------------------------------------------ Settings */
  let panel = null, body = null, navEl = null, secs = {};
  const ACCENTS = ["#FF7A45", "#FFB547", "#B8F25B", "#3DDCB0", "#4CC2FF", "#7C8CFF", "#C084FC", "#FF5C8A"];
  const sw = (key) => toggle(S.get(key), (v) => S.set(key, v));
  function buildSettings() {
    body = h("div", { class: "settings-body" });
    navEl = h("div", { class: "settings-nav chips" });
    panel = h("div", { class: "settings", role: "dialog", "aria-label": "Settings" },
      h("div", { class: "settings-head" }, button({ icon: "chevronLeft", kind: "ghost", tip: "Back", onClick: closeSettings }), h("div", { class: "title" }, "Settings"), h("span", { class: "muted mono", style: { fontSize: "10.5px" } }, "DP Clip Finder " + L.version)),
      navEl, h("div", { class: "settings-scroll", style: { flex: "1", overflowY: "auto" } }, h("div", { class: "page", style: { paddingBottom: "40px" } }, body)));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && panel.classList.contains("open") && !document.querySelector(".dialog-back,.menu")) closeSettings(); });
    return panel;
  }
  function saving(st) {
    const P = st.prefs;
    const range = segmented([{ label: "The moment and a bit each side", value: "moment" }, { label: "The whole shot", value: "shot" }], P.range, (v) => call("setPrefs", { range: v }));
    return section("Saving", { icon: "save" },
      row("Format", "ProRes 422 HQ is what After Effects plays best and keeps every bit of the picture.", sel(fmtOptions(st), P.format, (v) => call("setPrefs", { format: v }))),
      row("A saved clip covers", "The whole shot: from the cut before the moment to the cut after it.", range, { stack: true }),
      row("Seconds each side", "How much before and after the moment (or the shot of your edit) is kept.", slider({ min: 0, max: 10, step: 0.5, value: +P.pad, format: (v) => (+v).toFixed(1) + " s", onChange: (v) => call("setPrefs", { pad: v }) }), { stack: true }),
      row("Save finds by themselves", "As soon as they’re found, without pressing Save it.", toggle(!!P.auto, (v) => call("setPrefs", { auto: v }))),
      row("Which finds", null, sel([{ value: "sure", label: "Sure ones" }, { value: "likely", label: "Sure and Likely" }, { value: "maybe", label: "All of them" }], P.autoLevel, (v) => call("setPrefs", { autoLevel: v }))),
      row("Saved in", null, pathRow(st.saveFolder, () => call("pickSaveFolder", "clips"), P.folder ? () => call("setPrefs", { folder: "" }) : null), { stack: true }));
  }
  function finding(st) {
    const P = st.prefs;
    return section("Finding", { icon: "search" },
      row("Also by its sound", "A clip is looked for by its sound too when its pictures aren’t found (it has to be the video’s own sound, not music put over it).", toggle(!!P.bySound, (v) => call("setPrefs", { bySound: v }))),
      row("Mirrored too", "Also finds shots that were flipped in the edit. Searching takes about twice as long.", toggle(!!P.mirror, (v) => call("setPrefs", { mirror: v }))),
      row("Space used", "Scans of your videos (about 1 MB per 15 minutes of video), stills and previews.", h("span", { class: "mono muted", id: "data-size" }, "…")),
      row("Previews and stills", "Made again when needed.", button({ label: "Clear", kind: "ghost", class: "btn-sm", onClick: async () => { await call("clearCache"); toast("Cleared.", { type: "success", duration: 1500 }); sizeNow(); } })),
      row("Data folder", "Your lists and the scans of your videos.", button({ icon: "reveal", kind: "ghost", class: "btn-sm", tip: "Show in " + CF.FM, onClick: () => call("openData") })));
  }
  function appearance() {
    const theme = segmented([{ label: "Dark", icon: "moon", value: "dark" }, { label: "Light", icon: "sun", value: "light" }], S.get("theme"), (v) => S.set("theme", v));
    const sw_ = h("div", { class: "swatches" });
    const paint = () => sw_.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("on", b.dataset.c.toLowerCase() === String(S.get("accent")).toLowerCase()));
    for (const c of ACCENTS) { const b = h("button", { class: "swatch", type: "button", dataset: { c }, tip: c, style: { background: c } }); b.addEventListener("click", () => { S.set("accent", c); paint(); }); sw_.appendChild(b); }
    const custom = h("input", { type: "color", value: S.get("accent") });
    custom.addEventListener("input", () => { S.set("accent", custom.value); paint(); });
    sw_.appendChild(h("label", { class: "swatch-custom", tip: "Custom colour" }, ico("plus", 12), custom));
    paint();
    const xmas = toggle(S.get("holiday.enabled"), (v) => { L.holiday.setEnabled(v); paint(); custom.value = S.get("accent"); });
    L.bus.on("pref:holiday.enabled", (v) => xmas.set(v));
    return section("Appearance", { icon: "sun" },
      row("Theme", null, theme),
      row("Accent colour", null, sw_, { stack: true }),
      row("Interface size", null, slider({ min: 80, max: 130, step: 5, value: Math.round(S.get("uiScale") * 100), format: (v) => v + "%", onChange: (v) => S.set("uiScale", v / 100) }), { stack: true }),
      row("Liquid Glass", "Translucent glass surfaces with soft highlights. Turn off for the classic solid look.", sw("glass")),
      row("Animations", "Transitions and hover effects", sw("animations")),
      row("Christmas theme \u{1F384}", "Festive colours, twinkling lights and a little hat. Turning it off brings back your previous colours.", xmas),
      row("Snowfall ❄️", "Gentle snow while the Christmas theme is on", sw("holiday.snow")),
      row("Snowman ☃️", "A little snowman in the corner while the Christmas theme is on.", sw("holiday.snowman")));
  }
  function updates() {
    const kv = h("div", { class: "kv" });
    const status = h("div", { class: "hint", style: { margin: "2px 0 6px" } });
    const repoIn = h("input", { class: "input mono", type: "text", placeholder: "yourname/clip-finder", spellcheck: "false", autocomplete: "off", style: { minWidth: "230px" } });
    const autoSw = toggle(true, (v) => call("updateSet", { auto: v }));
    const paint = (st) => {
      if (!st) return;
      clear(kv);
      kv.append(h("span", { class: "k" }, "Version"), h("span", { class: "v" }, st.current), h("span", { class: "k" }, "Last checked"), h("span", { class: "v" }, st.lastCheck ? new Date(st.lastCheck).toLocaleString() : "never"));
      if (st.info && ["available", "ready"].includes(st.status)) kv.append(h("span", { class: "k" }, "New version"), h("span", { class: "v" }, st.info.version));
      const msg = { unconfigured: "No update source yet. Add your GitHub repository below, once.", checking: "Checking…", uptodate: "DP Clip Finder is up to date.", available: "An update is available. The banner at the top has the Update now button.", ready: "The update is ready. Restart to finish it.", downloading: "Downloading…", verifying: "Verifying…", staging: "Preparing…", needs_download: "This update needs a new download of the app (the app itself changed). Get the new download from where you got this one.", error: st.error || "Couldn’t check for updates.", idle: "" }[st.status] || "";
      status.textContent = msg; status.style.color = st.status === "error" ? "var(--err)" : "";
      if (document.activeElement !== repoIn) repoIn.value = st.repo || "";
      autoSw.set(st.auto);
    };
    L.bus.on("update:state", paint);
    if (CF.upd) paint(CF.upd); else call("updateState").then(paint).catch(() => {});
    return section("Updates", { icon: "update" },
      kv,
      row("Check for updates", null, h("div", { class: "row" }, button({ icon: "refresh", label: "Check now", class: "btn-sm", onClick: async () => {
        const st = await call("updateCheck", true);
        if (st.status === "uptodate") toast(`DP Clip Finder ${st.current} is the latest version.`, { type: "success" });
        else if (st.info && st.status === "available") { closeSettings(); CF.showUpdateCard(Object.assign({}, st.info, { current: st.current })); }
        else if (st.info && st.status === "ready") { closeSettings(); CF.showUpdateCard(Object.assign({}, st.info, { current: st.current }), "ready"); }
      } })), {}),
      status,
      row("Automatic update checks", "When the app starts and every 30 seconds while it’s open.", autoSw),
      row("Update source", "The GitHub repository the updates are published in (name/repository). Needed once.", h("div", { class: "row" }, repoIn, button({ label: "Save", class: "btn-sm", onClick: async () => { const st = await call("updateSet", { repo: repoIn.value }); toast(st.repo ? "Update source saved." : "Update source cleared.", { type: "success" }); if (st.repo) call("updateCheck", false); } })), { stack: true }));
  }
  function about() {
    const kv = h("div", { class: "kv" });
    call("info").then((i) => { kv.append(h("span", { class: "k" }, "Version"), h("span", { class: "v" }, i.version), h("span", { class: "k" }, "ffmpeg"), h("span", { class: "v", tip: i.ffmpeg }, i.ffmpeg), h("span", { class: "k" }, "Data"), h("span", { class: "v", tip: i.data }, CF.home(i.data))); }).catch(() => {});
    return section("About", { icon: "info" },
      h("div", { class: "lead", style: { marginBottom: "10px" } }, "DP Clip Finder runs on this " + CF.PC + " alone: your videos are never sent anywhere. The internet is only used to check your key. It reads each video once with the ffmpeg inside the app, keeps a small scan of it, and answers from that in seconds."),
      kv,
      h("div", { class: "row wrap", style: { marginTop: "12px" } }, button({ label: "Take the tour again", icon: "question", class: "btn-sm", onClick: () => { closeSettings(); L.cf.tour.start(); } }),
        button({ label: "Move my key to another " + CF.PC, icon: "key", class: "btn-sm", onClick: async () => { if (!confirm("Deactivate DP Clip Finder on this " + CF.PC + "? Your key is then free to use on another one, and the app asks for it again here.")) return; await call("deactivate"); } })));
  }
  function sizeNow() { call("dataSize").then((n) => { const e = document.getElementById("data-size"); if (e) e.textContent = L.ui.formatBytes(n); }).catch(() => {}); }
  function renderSettings() {
    const st = CF.state; if (!st) return;
    const keep = body.parentElement.scrollTop;
    clear(body); clear(navEl);
    secs = { saving: saving(st), finding: finding(st), appearance: appearance(), updates: updates(), about: about() };
    const labels = { saving: "Saving", finding: "Finding", appearance: "Appearance", updates: "Updates", about: "About" };
    for (const k of Object.keys(secs)) {
      secs[k].id = "set-" + k; body.appendChild(secs[k]);
      const c = h("button", { class: "chip", type: "button" }, labels[k]);
      c.addEventListener("click", () => { body.parentElement.scrollTop = secs[k].offsetTop - 8; });
      navEl.appendChild(c);
    }
    navEl.firstChild.classList.add("on");
    body.parentElement.onscroll = () => { let cur = "saving"; for (const k of Object.keys(secs)) if (secs[k].offsetTop - body.parentElement.scrollTop < 80) cur = k; navEl.querySelectorAll(".chip").forEach((c, i) => c.classList.toggle("on", Object.keys(secs)[i] === cur)); };
    body.parentElement.scrollTop = keep;
    sizeNow();
  }
  let lastPrefs = "";
  CF.onState((st) => { const k = JSON.stringify([st.prefs, st.saveFolder]); if (panel && panel.classList.contains("open") && k !== lastPrefs) { lastPrefs = k; renderSettings(); } });
  function openSettings(where) { lastPrefs = JSON.stringify([CF.state.prefs, CF.state.saveFolder]); renderSettings(); panel.classList.add("open"); if (where && secs[where]) setTimeout(() => { body.parentElement.scrollTop = secs[where].offsetTop - 8; }, 60); }
  function closeSettings() { if (panel) panel.classList.remove("open"); }

  /* ------------------------------------------------------------ Trim */
  async function trimDialog(f) {
    const p = await call("preview", f.id);
    const span = p.end - p.start;
    let a = Math.max(p.start, p.clip.start), b = Math.min(p.end, p.clip.end);
    const vid = h("video", { src: CF.fileUrl(p.file), controls: false, playsinline: true });
    const range = h("div", { class: "tl-range" }), ha = h("div", { class: "tl-h", tip: "Start" }), hb = h("div", { class: "tl-h", tip: "End" });
    const head = h("div", { class: "tl-head" }), moment = h("div", { class: "tl-moment", tip: "The found moment" });
    const tl = h("div", { class: "tl" }, range, moment, head, ha, hb);
    const out = h("span", { class: "mono grow" });
    const fx = (t) => ((t - p.start) / span) * 100 + "%";
    const paint = () => {
      range.style.left = fx(a); range.style.width = ((b - a) / span) * 100 + "%";
      ha.style.left = fx(a); hb.style.left = fx(b); moment.style.left = fx(p.moment);
      out.textContent = `${CF.tc(a)} → ${CF.tc(b)}  ·  ${(b - a).toFixed(2)} s`;
    };
    const now = () => p.start + vid.currentTime;
    vid.addEventListener("timeupdate", () => { head.style.left = fx(now()); if (vid._range && now() >= b) { vid.pause(); vid._range = false; } });
    vid.addEventListener("loadedmetadata", () => { vid.currentTime = a - p.start; });
    const frame = 1 / (p.fps || 25);
    const seek = (t) => { vid.pause(); vid.currentTime = Math.max(0, Math.min(span, t - p.start)); head.style.left = fx(t); };
    let drag = null;
    const tAt = (x) => { const r = tl.getBoundingClientRect(); return p.start + Math.max(0, Math.min(1, (x - r.left) / r.width)) * span; };
    tl.addEventListener("pointerdown", (e) => {
      const t = tAt(e.clientX);
      drag = e.target === ha ? "a" : e.target === hb ? "b" : "head";
      tl.setPointerCapture(e.pointerId);
      if (drag === "head") seek(t);
    });
    tl.addEventListener("pointermove", (e) => {
      if (!drag) return; const t = tAt(e.clientX);
      if (drag === "a") { a = Math.min(t, b - frame); seek(a); } else if (drag === "b") { b = Math.max(t, a + frame); seek(b); } else seek(t);
      paint();
    });
    tl.addEventListener("pointerup", () => { drag = null; });
    const controls = h("div", { class: "trim-row" },
      button({ icon: "stepBack", class: "btn-sm", tip: "One frame back (←)", onClick: () => seek(now() - frame) }),
      button({ icon: "play", class: "btn-sm", tip: "Play from the start to the end (Space)", onClick: () => { vid.currentTime = a - p.start; vid._range = true; vid.play(); } }),
      button({ icon: "stepFwd", class: "btn-sm", tip: "One frame on (→)", onClick: () => seek(now() + frame) }),
      button({ label: "Start here", icon: "trimStart", class: "btn-sm", tip: "I", onClick: () => { a = Math.min(now(), b - frame); paint(); } }),
      button({ label: "End here", icon: "trimEnd", class: "btn-sm", tip: "O", onClick: () => { b = Math.max(now(), a + frame); paint(); } }),
      out);
    const keys = (e) => {
      if (e.target && e.target.tagName === "INPUT") return;
      if (e.key === "ArrowLeft") { e.preventDefault(); seek(now() - frame); }
      if (e.key === "ArrowRight") { e.preventDefault(); seek(now() + frame); }
      if (e.key === "i" || e.key === "I") { a = Math.min(now(), b - frame); paint(); }
      if (e.key === "o" || e.key === "O") { b = Math.max(now(), a + frame); paint(); }
      if (e.key === " ") { e.preventDefault(); if (vid.paused) { vid._range = false; vid.play(); } else vid.pause(); }
    };
    document.addEventListener("keydown", keys, true);
    paint();
    const ok = await dialog({ title: "Trim", icon: "scissors", class: "wide trim", body: h("div", null, vid, tl, controls, h("div", { class: "hint", style: { marginTop: "8px" } }, "Drag the white handles, or play and press I and O. The green line is the found moment. The preview reaches 6 s beyond the clip each way.")),
      actions: [{ label: "Cancel", value: false }, { label: "Save this part", primary: true, value: true }] });
    document.removeEventListener("keydown", keys, true);
    vid.pause(); vid.removeAttribute("src"); vid.load();
    if (!ok) return;
    await CF.act(null, "Saving", async () => { const s = await call("save", f.id, { start: a, end: b }); toast(CF.base(s.file), { type: "success", title: `Saved (${s.dur.toFixed(2)} s)`, action: { label: "Show", fn: () => call("reveal", s.file) } }); });
  }

  /* ------------------------------------------------------------ a box: only part of a picture */
  async function regionDialog(r) {
    const src = await CF.refPic(r);
    const img = h("img", { src, alt: "" });
    const box = h("div", { class: "region-box" });
    const wrap = h("div", { class: "region-wrap" }, img, box);
    let reg = r.region ? Object.assign({}, r.region) : null;
    const show = () => {
      if (!reg) { box.style.display = "none"; return; }
      const ir = img.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      // the picture is drawn "contain": its box inside the wrapper
      const nat = img.naturalWidth / img.naturalHeight, boxA = ir.width / ir.height;
      const pw = nat > boxA ? ir.width : ir.height * nat, ph = nat > boxA ? ir.width / nat : ir.height;
      const ox = ir.left - wr.left + (ir.width - pw) / 2, oy = ir.top - wr.top + (ir.height - ph) / 2;
      Object.assign(box.style, { display: "block", left: ox + reg.x * pw + "px", top: oy + reg.y * ph + "px", width: reg.w * pw + "px", height: reg.h * ph + "px" });
      wrap._geo = { ox, oy, pw, ph };
    };
    img.addEventListener("load", show);
    let start = null;
    const frac = (e) => { const g = wrap._geo || (show(), wrap._geo); const wr = wrap.getBoundingClientRect(); if (!g) return null; return { x: Math.max(0, Math.min(1, (e.clientX - wr.left - g.ox) / g.pw)), y: Math.max(0, Math.min(1, (e.clientY - wr.top - g.oy) / g.ph)) }; };
    wrap.addEventListener("pointerdown", (e) => { if (!wrap._geo) { reg = { x: 0, y: 0, w: 1, h: 1 }; show(); } start = frac(e); wrap.setPointerCapture(e.pointerId); });
    wrap.addEventListener("pointermove", (e) => { if (!start) return; const p = frac(e); reg = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) }; show(); });
    wrap.addEventListener("pointerup", () => { start = null; if (reg && (reg.w < 0.03 || reg.h < 0.03)) { reg = null; show(); } });
    const v = await dialog({ title: "Look for only a part of it", icon: "crop", class: "wide", body: h("div", null, h("div", { class: "hint", style: { marginBottom: "10px" } }, "Draw a box around the video in your screenshot (or the part you want). Everything outside it is left out. Usually it finds the video by itself; this is for when it doesn’t."), wrap),
      actions: [{ label: "Cancel", value: "cancel" }, { label: "Use the whole picture", value: "none" }, { label: "Use this box", primary: true, value: "box" }] });
    if (v === "cancel" || v == null) return;
    await CF.act(null, "Box", () => call("setRegion", r.id, v === "box" && reg ? reg : null));
    toast(v === "box" && reg ? "Got it. Press Find my clips to look again." : "The whole picture is used.", { type: "success", duration: 2500 });
  }

  /* ------------------------------------------------------------ tour */
  const STEPS = [
    { sel: "#step-refs", tab: "find", t: "1 · What are you looking for?", x: "Put in <b>screenshots</b>, <b>short clips</b> or a <b>sound</b> (a line someone says): drop them on this box, press <b>Choose files…</b>, or paste a screenshot with <b>" + CF.CMD + "V</b>.<br><br>A <b>whole edit</b> works too: every shot in it is looked for by itself, and <b>Rebuild in After Effects</b> lays the found clips on your edit’s own cuts." },
    { sel: "#step-videos", tab: "find", t: "2 · Where should it look?", x: "Add the <b>long videos</b> it might be in: scenepacks, films, episodes. Pick files, or a <b>whole folder</b>.<br><br>Each video is <b>read once</b> (about a minute for an hour of video on a fast computer). After that it answers in seconds, for ever, even when you move or rename it." },
    { sel: "#row-look", tab: "find", t: "Groups", x: "Keep your videos in <b>groups</b> (one per scenepack or film) and choose which it looks in. " + CF.CMD + "click to look in several. The ··· on a group renames it or shares its scans." },
    { sel: "#row-scans", tab: "find", t: "Scans", x: "What was read of a video is its <b>scan</b>. <b>Share my scans</b> saves them as one file; a friend who adds it looks in your videos at once, with no reading. They only need the video itself to save a clip." },
    { sel: "#findbar", tab: "find", t: "3 · Find my clips", x: "One press: new videos are read, then everything in step 1 is looked for. <b>Pause</b> frees your " + CF.PC + " for something else; <b>Stop</b> stops. Nothing is lost either way." },
    { sel: "#step-found", tab: "find", t: "What it found", x: "Each find shows <b>your picture beside the video’s</b>, with the time. <b>✓ Sure</b> means the two agree point for point; <b>Likely</b> and <b>Maybe</b> are for you to check: <b>Play it</b>.<br><br><b>Trim</b> cuts it to the exact frames, <b>Into After Effects</b> puts it in the project you have open, <b>Not it</b> takes a wrong one away." },
    { sel: ".tab[aria-label='Scenepack']", t: "Scenepack maker", x: "Make your own scenepack: pick a film or an episode and it’s cut at every change of shot, each shot saved as its own clip." },
    { sel: ".tab[aria-label='Saved']", t: "Saved clips", x: "Everything saved, in one list: show it in " + CF.FM + ", put it into After Effects, or throw it away." },
    { sel: "button[aria-label='Settings']", t: "Settings", x: "How clips are saved (ProRes 422 HQ, the moment ± 2 s or the whole shot, where), and the look: the same themes, colours and glass as DPtoolkit." },
  ];
  let tourAt = -1, ring = null, card = null, blocker = null;
  function tourShow(i) {
    tourAt = i;
    const s = STEPS[i];
    if (s.tab && L.cf.showTab) L.cf.showTab(s.tab);
    const el = document.querySelector(s.sel);
    if (!el) { if (i + 1 < STEPS.length) return tourShow(i + 1); return tourEnd(); }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setTimeout(() => {
      const r = el.getBoundingClientRect(), pad = 6;
      Object.assign(ring.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + 2 * pad + "px", height: r.height + 2 * pad + "px" });
      clear(card).append(h("div", { class: "tt" }, s.t), h("div", { class: "tx", html: s.x }),
        h("div", { class: "tour-dots" }, STEPS.map((_, k) => h("span", { class: k === i ? "on" : "" }))),
        h("div", { class: "tour-foot" }, h("button", { class: "btn btn-ghost btn-sm skip", type: "button", onClick: tourEnd }, "Skip the tour"),
          i ? h("button", { class: "btn btn-sm", type: "button", onClick: () => tourShow(i - 1) }, "‹ Back") : null,
          h("button", { class: "btn btn-primary btn-sm", type: "button", onClick: () => (i + 1 < STEPS.length ? tourShow(i + 1) : tourEnd()) }, i + 1 < STEPS.length ? "Next ›" : "Done")));
      const cw = 330, ch = card.offsetHeight || 220, W = window.innerWidth, H = window.innerHeight;
      let left = r.right + 16, top = r.top;
      if (left + cw > W - 12) { left = Math.min(W - cw - 12, Math.max(12, r.left + r.width / 2 - cw / 2)); top = r.bottom + 14; if (top + ch > H - 12) top = r.top - ch - 14; }
      top = Math.max(12, Math.min(H - ch - 12, top));
      Object.assign(card.style, { left: left + "px", top: top + "px" });
    }, 320);
  }
  function tourStart() {
    tourEnd();
    blocker = h("div", { class: "tour-block" }); ring = h("div", { class: "tour-ring" }); card = h("div", { class: "tour-card", role: "dialog", "aria-label": "Tour" });
    document.body.append(blocker, ring, card);
    document.addEventListener("keydown", tourKeys, true);
    tourShow(0);
  }
  function tourKeys(e) { if (e.key === "Escape") { e.stopPropagation(); tourEnd(); } if (e.key === "ArrowRight") tourShow(Math.min(STEPS.length - 1, tourAt + 1)); if (e.key === "ArrowLeft") tourShow(Math.max(0, tourAt - 1)); }
  function tourEnd() { [blocker, ring, card].forEach((x) => x && x.remove()); blocker = ring = card = null; tourAt = -1; document.removeEventListener("keydown", tourKeys, true); S.set("toured", true); }

  Object.assign(L.cf, { buildScenepack, buildSaved, buildSettings, openSettings, closeSettings, trimDialog, regionDialog, tour: { start: tourStart, end: tourEnd } });
})();
