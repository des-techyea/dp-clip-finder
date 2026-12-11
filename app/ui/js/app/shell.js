/* DP Clip Finder — the window: DPtoolkit's top bar (brand, tabs, settings), the views, the status bar, the theme,
   and the app's events. */
(function () {
  "use strict";
  const L = window.Lumo, CF = L.cf, S = L.store;
  const { h, ico, button, toast, clear } = L.ui;
  const TABS = [
    { id: "find", label: "Find", icon: "search" },
    { id: "scenepack", label: "Scenepack", icon: "scenes" },
    { id: "saved", label: "Saved", icon: "folder" },
  ];

  /* ------------------------------------------------------------ theme (as DPtoolkit) */
  function hexToRgb(hex) { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return [255, 122, 69]; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function applyTheme() {
    const b = document.body;
    b.classList.toggle("light", S.get("theme") === "light");
    b.classList.toggle("compact", !!S.get("compact"));
    b.classList.toggle("no-anim", !S.get("animations"));
    b.classList.toggle("glass", !!S.get("glass"));
    if (L.motion) L.motion.apply();
    const [r, g, bl] = hexToRgb(S.get("accent"));
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
    const root = document.documentElement.style;
    root.setProperty("--accent", `rgb(${r}, ${g}, ${bl})`);
    root.setProperty("--accent-rgb", `${r}, ${g}, ${bl}`);
    root.setProperty("--accent-fg", lum > 0.55 ? "#141414" : "#ffffff");
    document.getElementById("app").style.zoom = Math.max(0.8, Math.min(1.4, +S.get("uiScale") || 1));
  }

  /* ------------------------------------------------------------ layout */
  let current = null, ind, live, statusOp, statusSel, statusDot, verBtn, updateSlot, updateCard = null;
  const views = {}, tabBtns = {};
  function moveIndicator() {
    const b = tabBtns[current]; if (!b || !ind) return;
    ind.style.width = b.offsetWidth + "px";
    ind.style.transform = `translateX(${b.offsetLeft - 2}px)`;
  }
  function show(id) {
    if (!views[id]) id = "find";
    current = id;
    for (const t of TABS) { views[t.id].classList.toggle("on", t.id === id); tabBtns[t.id].classList.toggle("on", t.id === id); tabBtns[t.id].setAttribute("aria-selected", String(t.id === id)); }
    moveIndicator();
    S.set("lastTab", id);
    if (CF.closeSettings) CF.closeSettings();
  }
  CF.showTab = show;
  L.currentTab = () => current;

  function build() {
    const app = document.getElementById("app");
    ind = h("div", { class: "tab-ind" });
    const tabs = h("nav", { class: "tabs", role: "tablist" }, ind);
    for (const t of TABS) {
      const b = h("button", { class: "tab", role: "tab", type: "button", "aria-label": t.label }, ico(t.icon, 15), h("span", { class: "lbl" }, t.label));
      b.addEventListener("click", () => show(t.id));
      tabs.appendChild(b); tabBtns[t.id] = b;
    }
    live = h("div", { class: "live" }, h("span", { class: "sb-dot" }), h("span", { class: "live-t" }, "Ready"));
    const top = h("header", { class: "topbar" },
      h("div", { class: "brand", tip: "DP Clip Finder" }, h("img", { class: "brand-img", src: "icon.png", alt: "" })),
      h("div", { class: "brand-name" }, "DP ", h("b", null, "Clip Finder")),
      tabs, h("div", { class: "spacer" }), live,
      button({ icon: "question", kind: "ghost", tip: "Tour", onClick: () => CF.tour.start() }),
      button({ icon: "settings", kind: "ghost", tip: "Settings", onClick: () => CF.openSettings() }));
    const main = h("main", { class: "main" });
    for (const t of TABS) { views[t.id] = h("div", { class: "view", id: "view-" + t.id, role: "tabpanel" }); main.appendChild(views[t.id]); }
    main.appendChild(CF.buildSettings());
    statusDot = h("span", { class: "sb-dot ok" });
    statusSel = h("span", null, "…");
    statusOp = h("span", { class: "sb-op" }, "Ready");
    const foot = h("footer", { class: "statusbar" }, h("span", { class: "sb-sel" }, statusDot, statusSel), statusOp, (verBtn = h("button", { class: "sb-ver", type: "button", tip: "Updates", onClick: () => CF.openSettings("updates") }, "v" + L.version)));
    updateSlot = h("div", { class: "update-slot" });
    app.append(top, updateSlot, main, foot); // (DPtoolkit's grid has a row for its update banner)
    CF.find.build(views.find);
    CF.buildScenepack(views.scenepack);
    CF.buildSaved(views.saved);
    window.addEventListener("resize", moveIndicator);
    // the whole window takes drops: a file dropped outside the boxes goes to step 1
    document.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
    document.addEventListener("drop", (e) => {
      e.preventDefault();
      const paths = Array.from(e.dataTransfer.files).map(CF.pathOf).filter(Boolean);
      if (!paths.length) return;
      show("find");
      CF.act(null, "Adding", async () => { const n = await CF.call("addRefs", paths); if (n) toast(`${n} added to step 1. Long videos to look in go on step 2.`, { type: "success" }); });
    });
  }

  function status(st, job) {
    const vids = st.videos.filter((v) => st.look.includes(v.group));
    const read = vids.filter((v) => v.status === "read").length;
    statusSel.textContent = `${vids.length} video${vids.length === 1 ? "" : "s"} · ${read} read · ${st.refs.length} looked for`;
    const busy = !!job || !!(st.scenepack && st.scenepack.going);
    const text = job ? (job.paused ? "Paused" : job.phase === "reading" ? `Reading ${job.video || ""}… ${Math.round((job.fraction || 0) * 100)}%` : `Looking for ${job.ref || ""}…`) : st.scenepack && st.scenepack.going ? `Scenepack: ${Math.round((st.scenepack.fraction || 0) * 100)}%` : "Ready";
    statusOp.textContent = text;
    statusOp.classList.toggle("busy", busy && !(job && job.paused));
    live.classList.toggle("busy", busy);
    live.querySelector(".live-t").textContent = job ? (job.paused ? "Paused" : job.phase === "reading" ? "Reading…" : "Looking…") : busy ? "Making a scenepack…" : "Ready";
    document.title = busy ? `${text} – DP Clip Finder` : "DP Clip Finder";
  }

  /* ------------------------------------------------------------ update banner (under the tabs, on every tab; as DPtoolkit's) */
  function md(src) {
    const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const inline = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    let html = "", list = false;
    for (const l of String(src || "").split(/\r?\n/)) {
      const hm = l.match(/^#{1,4}\s+(.*)/), lm = l.match(/^\s*[-*]\s+(.*)/);
      if (lm) { if (!list) { html += "<ul>"; list = true; } html += "<li>" + inline(lm[1]) + "</li>"; continue; }
      if (list) { html += "</ul>"; list = false; }
      if (hm) html += "<h3>" + inline(hm[1]) + "</h3>"; else if (l.trim()) html += "<p>" + inline(l) + "</p>";
    }
    return html + (list ? "</ul>" : "");
  }
  CF.md = md;
  function showUpdateCard(info, mode) {
    if (!verBtn || !updateSlot) return;
    if (updateCard && updateCard.isConnected && updateCard.dataset.version === String(info.version) && updateCard.dataset.mode === String(mode || "")) return;
    if (updateCard) updateCard.remove();
    const title = h("div", { class: "ub-title" }, mode === "ready" ? "Update ready" : "New update");
    const ver = h("span", { class: "ub-ver" }, "DP Clip Finder " + info.version);
    const sub = h("div", { class: "ub-sub" }, `You have ${info.current || L.version}. `);
    const notesBox = h("div", { class: "ub-notes md", html: md(info.notes || "No release notes.") });
    notesBox.hidden = true;
    const toggle = h("button", { class: "ub-link", type: "button" }, "What’s new");
    toggle.addEventListener("click", () => { notesBox.hidden = !notesBox.hidden; toggle.textContent = notesBox.hidden ? "What’s new" : "Hide"; });
    if (info.notes) sub.appendChild(toggle);
    const prog = L.ui.progress({ label: "Downloading update…" });
    prog.style.display = "none";
    const restart = () => {
      title.textContent = "Restarting DP Clip Finder…";
      sub.textContent = "Your videos, scans and saved clips are not affected.";
      L.ui.clear(actions);
      CF.call("updateRestart");
    };
    const later = button({ icon: "close", kind: "ghost", class: "btn-sm ub-close", tip: "Remind me tomorrow", onClick: () => {
      S.set("updSnoozeV", String(info.version)); S.set("updSnoozeUntil", Date.now() + 24 * 3600 * 1000);
      card.remove(); updateCard = null; toast("We’ll remind you tomorrow.", { type: "info", duration: 2200 });
    } });
    const now = button({ icon: mode === "ready" ? "refresh" : "download", label: mode === "ready" ? "Restart now" : "Update now", kind: "primary", class: "btn-sm ub-now", onClick: async () => {
      if (mode === "ready") { restart(); return; }
      now.disabled = true; later.disabled = true;
      title.textContent = "Updating…"; prog.style.display = ""; prog.set(0, "Downloading update…");
      const off = L.bus.on("update:state", (st) => { if (st.status === "downloading") prog.set(st.progress, "Downloading update…"); else if (st.status === "verifying" || st.status === "staging") prog.set(null, st.label); });
      try { await CF.call("updateInstall"); prog.set(1, "Installed"); restart(); }
      catch (e) {
        prog.style.display = "none"; title.textContent = "Update failed"; sub.textContent = (e && e.message ? e.message : String(e)) + " ";
        now.disabled = false; later.disabled = false; now.querySelector(".lbl").textContent = "Try again"; throw e;
      } finally { off(); }
    } });
    const actions = h("div", { class: "ub-actions" }, now, later);
    const card = h("div", { class: "update-banner", role: "status" },
      h("div", { class: "ub-row" }, h("div", { class: "ub-ico" }, ico("update", 16)), h("div", { class: "ub-text" }, h("div", { class: "ub-head" }, title, ver), sub), actions), prog, notesBox);
    card.dataset.version = String(info.version); card.dataset.mode = String(mode || "");
    updateSlot.appendChild(card); updateCard = card;
    requestAnimationFrame(() => moveIndicator());
  }
  CF.showUpdateCard = showUpdateCard;
  function onUpdate(st) {
    CF.upd = st; L.bus.emit("update:state", st);
    if (verBtn) { const has = st.info && ["available", "ready"].includes(st.status); verBtn.classList.toggle("has-update", !!has); verBtn.textContent = has ? `v${L.version} → ${st.info.version}` : "v" + L.version; }
    if (st.info && st.status === "ready") showUpdateCard(st.info, "ready");
    else if (st.info && st.status === "available") {
      const snoozed = S.get("updSnoozeV") === String(st.info.version) && Date.now() < (+S.get("updSnoozeUntil") || 0);
      if (!snoozed) showUpdateCard(st.info);
    }
  }

  /* ------------------------------------------------------------ errors never fail silently */
  let lastErr = 0;
  const benign = (m) => /ResizeObserver loop/.test(String(m || ""));
  window.addEventListener("error", (e) => { if (benign(e.message) || Date.now() - lastErr < 3000) return; lastErr = Date.now(); toast(String(e.message).slice(0, 300), { type: "error", title: "Something went wrong" }); });
  window.addEventListener("unhandledrejection", (e) => { const r = e.reason; if (benign(r && r.message) || Date.now() - lastErr < 3000) return; lastErr = Date.now(); toast(r && r.message ? r.message : String(r), { type: "error", title: "Something went wrong" }); });

  /* ------------------------------------------------------------ licence key gate */
  function formatKey(v) {
    let t = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    let pre = "CF";
    if (t.slice(0, 2) === "DP") { pre = "DP"; t = t.slice(2); } else if (t.slice(0, 2) === "CF") t = t.slice(2); else if (t === "C" || t === "D") return t;
    t = t.slice(0, 16);
    return pre + "-" + (t.match(/.{1,4}/g) || []).join("-");
  }
  function gate(first) {
    return new Promise((resolve) => {
      const input = h("input", { class: "input mono", type: "text", placeholder: "CF-XXXX-XXXX-XXXX-XXXX", maxlength: "30", spellcheck: "false", autocomplete: "off", autocapitalize: "characters" });
      const msg = h("div", { class: "lk-msg" }, first && first.notice ? first.notice : "");
      const done = (r) => { wrap.remove(); toast(r.trial ? "Trial started." : "Unlocked. Thanks!", { type: "success" }); resolve(r); };
      const go = button({ label: "Unlock", kind: "primary", busyLabel: "Unlocking", onClick: async () => {
        const v = input.value.trim(); if (!v) { msg.textContent = "Paste your key first."; return; }
        msg.classList.remove("ok"); msg.textContent = "Checking your key…";
        try { done(await CF.call("activate", v)); }
        catch (e) { msg.classList.remove("ok"); msg.textContent = e.message; input.classList.add("invalid"); }
      } });
      const retry = first && first.canRetry ? button({ label: "Try again", kind: "ghost", busyLabel: "Checking", onClick: async () => {
        msg.textContent = "Checking…"; const r = await CF.call("licence");
        if (r.ok) { done(r); } else msg.textContent = r.notice || "Still can’t check the licence. Check your internet connection.";
      } }) : null;
      input.addEventListener("input", () => { const f = formatKey(input.value); if (f !== input.value) input.value = f; input.classList.remove("invalid"); if (!first || !first.notice) msg.textContent = ""; });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") go.click(); });
      const wrap = h("div", { class: "lk-wrap" }, h("div", { class: "lk-card" },
        h("div", { class: "lk-logo" }, h("img", { src: "icon.png", alt: "" })),
        h("h1", null, "DP ", h("b", null, "Clip Finder")),
        h("p", null, "Paste your key to unlock the app. This needs the internet once. A key works on one " + CF.PC + " at a time."),
        input, msg, h("div", { class: "lk-row" }, go, retry)));
      document.body.appendChild(wrap);
      setTimeout(() => input.focus(), 50);
    });
  }

  /* ------------------------------------------------------------ start */
  async function start() {
    try { const i = await window.dp.call("info"); if (i && i.version) L.version = i.version; } catch (e) { /* keeps the default */ }
    if (window.dp && window.dp.platform === "darwin") document.body.classList.add("mac");
    L.ui.mount();
    applyTheme();
    if (window.dp) { let lic = null; try { lic = await CF.call("licence"); } catch (e) { lic = { ok: false, notice: e.message }; } if (!lic.ok) await gate(lic); else if (lic.trial && lic.trialEndsAt) setTimeout(() => toast("This is a trial. It ends " + new Date(lic.trialEndsAt).toLocaleString() + ".", { type: "info" }), 2500); }
    L.bus.on("prefs", (p) => { if (["theme", "accent", "compact", "animations", "uiScale", "glass", "*"].includes(p.key)) { applyTheme(); setTimeout(moveIndicator, 50); } });
    build();
    show(S.get("lastTab") || "find");
    CF.onState((st) => status(st, CF.job));
    CF.onJob((j) => { if (CF.state) status(CF.state, j); });
    if (window.dp) {
      window.dp.on((ev, d) => {
        if (ev === "state") CF.setState(d);
        else if (ev === "job") CF.setJob(d);
        else if (ev === "video") CF.find.updateVideoProgress(d);
        else if (ev === "update") onUpdate(d);
        else if (ev === "toast") { if (!d.quiet) toast(d.msg, { type: d.type, title: d.title }); }
      });
      try { CF.call("updateState").then(onUpdate).catch(() => {}); } catch (e) { /* no updates info */ }
      try { CF.setState(await CF.call("state")); } catch (e) { toast(e.message, { type: "error", title: "Couldn’t start" }); }
    }
    try { L.holiday.init(); } catch (e) { L.log.error("holiday theme", e); }
    setTimeout(moveIndicator, 100);
    if (!S.get("toured")) setTimeout(() => CF.tour.start(), 900);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
