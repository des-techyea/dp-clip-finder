/* DP Clip Finder — the Find tab: 1 what you're looking for, 2 where it should look, 3 what was found, and the bar
   with Find my clips (Pause and Stop while it works). */
(function () {
  "use strict";
  const L = window.Lumo, CF = L.cf;
  const { h, ico, button, toast, confirm, prompt, menu, clear } = L.ui;
  const call = CF.call;

  let view, s1, s2, s3, bar, refsEl, groupsEl, videosEl, foundEl, foundTitle, showAll = false;
  const players = new Map();   // find id → its open player (kept across re-renders)

  function stepSection(n, title, sub, o = {}) {
    const num = h("span", { class: "stepnum" }, String(n));
    const head = h("div", { class: "section-head" }, h("div", { class: "section-title" }, num, h("div", null, h("div", null, title), sub ? h("div", { class: "sub" }, sub) : null)), o.actions ? h("div", { class: "section-actions" }, o.actions) : null);
    const body = h("div", { class: "section-body" });
    const el = h("section", { class: "section step", id: o.id }, head, body);
    el.body = body; el.num = num; el.titleEl = head.querySelector(".section-title > div > div");
    el.done = (d) => { num.classList.toggle("done", !!d); clear(num).appendChild(d ? ico("check", 13) : document.createTextNode(String(n))); };
    return el;
  }

  /* ------------------------------------------------------------ drops */
  function dropTarget(el, onFiles) {
    let n = 0;
    el.addEventListener("dragenter", (e) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); n++; el.classList.add("drop-on"); });
    el.addEventListener("dragleave", () => { if (--n <= 0) { n = 0; el.classList.remove("drop-on"); } });
    el.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
    el.addEventListener("drop", (e) => {
      e.preventDefault(); e.stopPropagation(); n = 0; el.classList.remove("drop-on");
      const paths = Array.from(e.dataTransfer.files).map(CF.pathOf).filter(Boolean);
      if (paths.length) CF.act(null, "Adding", () => onFiles(paths));
    });
  }

  /* ------------------------------------------------------------ 1. what you're looking for */
  function buildS1() {
    s1 = stepSection(1, "What are you looking for?", "Screenshots or short clips. A whole edit works too: every shot in it is looked for. Or a sound: a line someone says.", {
      id: "step-refs",
      actions: [button({ label: "Clear all", kind: "ghost", class: "btn-sm", onClick: async () => { if (await confirm("Clear step 1?", "Everything you put in is taken out, with its finds. Saved clips stay.", { ok: "Clear" })) await call("clearRefs"); } })],
    });
    refsEl = h("div", { class: "refs" });
    const choose = button({ label: "Choose files…", icon: "plus", onClick: async () => { const n = await call("pickRefs"); if (n) toast(`${n} added.`, { type: "success", duration: 1800 }); } });
    const drop = h("div", { class: "droprow" }, ico("image", 18), h("div", { class: "grow" }, "Drop screenshots, short clips or a sound here, or paste a screenshot with ", h("kbd", null, CF.CMD + "V")), choose);
    s1.body.append(refsEl, drop);
    dropTarget(s1, async (paths) => { const n = await call("addRefs", paths); if (n) toast(`${n} added to step 1.`, { type: "success", duration: 1800 }); });
    return s1;
  }
  function renderS1(st) {
    clear(refsEl);
    refsEl.style.display = st.refs.length ? "" : "none";
    for (const r of st.refs) {
      const kindTag = h("span", { class: "tag kind kind-" + r.kind }, r.kind === "image" ? "Picture" : r.kind === "clip" ? (r.parts && r.parts.length > 1 ? `Edit · ${r.parts.length} shots` : "Clip") : "Sound");
      const thumb = h("div", { class: "thumb" }, r.kind === "sound" ? ico("wave", 28) : CF.lazyImg(CF.refPic(r)), kindTag);
      if (r.region) thumb.appendChild(h("div", { class: "region", style: { left: r.region.x * 100 + "%", top: r.region.y * 100 + "%", width: r.region.w * 100 + "%", height: r.region.h * 100 + "%" } }));
      const tools = h("div", { class: "tools" },
        r.kind !== "sound" ? button({ icon: "crop", class: "btn-sm", tip: r.region ? "Change the part to look for" : "Look for only a part of it (draw a box)", onClick: () => L.cf.regionDialog(r) }) : null,
        button({ icon: "close", class: "btn-sm", tip: "Take it out", onClick: () => call("removeRef", r.id) }));
      refsEl.appendChild(h("div", { class: "ref", tip: r.path }, thumb, h("div", { class: "meta" }, h("span", { class: "name" }, r.name)), tools));
    }
    s1.done(st.refs.length > 0);
  }

  /* ------------------------------------------------------------ 2. where it looks */
  function buildS2() {
    s2 = stepSection(2, "Where should it look?", "Scenepacks, films, episodes, or a whole folder of them. Each is read once, then answers in seconds for ever.", { id: "step-videos" });
    groupsEl = h("div", { class: "groups" });
    videosEl = h("div");
    const into = h("div", { class: "row" });
    s2.addRow = into;
    s2.body.append(
      h("div", { class: "krow", id: "row-look" }, h("div", { class: "k" }, "Look in"), groupsEl),
      h("div", { class: "krow", id: "row-videos" }, h("div", { class: "k" }, "Your videos"), videosEl),
      h("div", { class: "krow", id: "row-add" }, h("div", { class: "k" }, "Add videos"), h("div", { class: "row wrap" },
        button({ label: "Choose videos…", icon: "film", onClick: () => addTo("pickVideos") }),
        button({ label: "Choose a folder…", icon: "folder", onClick: () => addTo("pickFolder") }),
        h("span", { class: "grow" }), into)),
      h("div", { class: "krow", id: "row-scans" }, h("div", { class: "k" }, ico("scan", 14), "Scans"), h("div", null,
        h("div", { class: "row wrap" },
          h("div", { class: "hint grow", style: { minWidth: "240px" } }, "A scan is what was read of a video. Share yours, or add someone else’s: their videos are looked in at once, with no reading. You only need the video itself to save a clip from it."),
          button({ label: "Add a scan file…", icon: "upload", class: "btn-sm", onClick: async () => { const r = await call("importScans"); if (r) toast(`${r.count} video${r.count === 1 ? "" : "s"} added to “${r.group}”, ready to look in.`, { type: "success" }); } }),
          button({ label: "Share my scans…", icon: "download", class: "btn-sm", onClick: () => shareScans() })))));
    dropTarget(s2, async (paths) => { const r = await call("addVideos", paths, intoGroup()); tellAdded(r); });
    return s2;
  }
  let intoSel = null;
  function intoGroup() { return intoSel && intoSel.value; }
  async function addTo(how) { const r = await call(how, intoGroup()); if (r) tellAdded(r); }
  function tellAdded(r) {
    if (!r) return;
    const bits = [];
    if (r.added) bits.push(`${r.added} video${r.added === 1 ? "" : "s"} added`);
    if (r.known) bits.push(`${r.known} already in another group`);
    toast((bits.join(", ") || "Nothing new") + ". Press Find my clips: new videos are read first.", { type: r.added ? "success" : "info" });
  }
  async function shareScans() {
    const st = CF.state; const gid = st.look[0];
    const r = await call("exportScans", gid);
    if (r) toast(`${r.count} scan${r.count === 1 ? "" : "s"} saved. Send the file; the other person adds it in Scans.`, { type: "success" });
  }
  function groupMenu(g, anchor) {
    menu(anchor, [
      { label: "Rename…", icon: "rename", fn: async () => { const n = await prompt("Rename group", { value: g.name, ok: "Rename" }); if (n) await call("renameGroup", g.id, n); } },
      { label: "Share its scans…", icon: "download", fn: async () => { const r = await call("exportScans", g.id); if (r) toast(`${r.count} scans saved.`, { type: "success" }); } },
      { divider: true },
      { label: "Remove group…", icon: "trash", danger: true, fn: async () => { if (await confirm(`Remove “${g.name}”?`, `Its videos leave this list (the files and their scans stay on your ${CF.PC}).`, { danger: true, ok: "Remove" })) await call("removeGroup", g.id); } },
    ]);
  }
  function renderS2(st) {
    clear(groupsEl);
    for (const g of st.groups) {
      const on = st.look.includes(g.id);
      const more = h("span", { class: "gmore", tip: "Rename, share, remove", role: "button" }, ico("more", 13));
      const chip = h("button", { class: "gchip" + (on ? " on" : ""), type: "button" }, h("span", null, g.name), h("span", { class: "cnt" }, `${g.count} video${g.count === 1 ? "" : "s"}${g.unread ? ` · ${g.unread} to read` : ""}`), more);
      chip.addEventListener("click", (e) => {
        if (e.target.closest(".gmore")) { e.stopPropagation(); groupMenu(g, more); return; }
        const look = on ? st.look.filter((x) => x !== g.id) : (e.metaKey || e.ctrlKey || e.shiftKey ? st.look.concat(g.id) : [g.id]);
        CF.act(null, "Look in", () => call("setLook", look.length ? look : [g.id]));
      });
      chip.addEventListener("contextmenu", (e) => { e.preventDefault(); groupMenu(g, { x: e.clientX, y: e.clientY }); });
      groupsEl.appendChild(chip);
    }
    groupsEl.appendChild(button({ label: "New group", icon: "plus", kind: "ghost", class: "btn-sm", tip: `${CF.CMD}click or ⇧-click groups to look in several at once`, onClick: async () => { const n = await prompt("New group", { placeholder: "e.g. a scenepack, a film, a series", ok: "Make it" }); if (n) await call("addGroup", n); } }));
    // they go into
    clear(s2.addRow);
    intoSel = h("select", { class: "select" }, st.groups.map((g) => h("option", { value: g.id, selected: g.id === st.look[0] }, g.name)));
    s2.addRow.append(h("span", { class: "hint" }, "They go into"), h("div", { class: "select-wrap" }, intoSel, ico("chevronDown", 12)));
    // the videos
    clear(videosEl);
    const vids = st.videos.filter((v) => st.look.includes(v.group));
    const secs = vids.reduce((s, v) => s + (v.duration || 0), 0);
    const read = vids.filter((v) => v.status === "read").length, toRead = vids.filter((v) => v.status !== "read" && !v.missing);
    const toReadSec = toRead.reduce((s, v) => s + (v.duration || 0), 0);
    videosEl.appendChild(h("div", { class: "bigcount" }, h("b", null, String(vids.length)), h("span", { class: "muted" }, `video${vids.length === 1 ? "" : "s"} · ${CF.len(secs)} of video`)));
    if (!vids.length) { videosEl.appendChild(h("div", { class: "hint", style: { marginTop: "6px" } }, "None yet. Choose videos or a folder below, or drop them on this box.")); s2.done(false); return; }
    const bar = L.ui.progress({ compact: true });
    bar.set(vids.length ? read / vids.length : 0, `${read} read${toRead.length ? ` · ${toRead.length} still to read, ${CF.eta(toReadSec / 45)}` : " · all ready"}`, " ");
    videosEl.appendChild(h("div", { style: { marginTop: "8px" } }, bar));
    const list = h("div", { class: "vlist" });
    const order = vids.slice().sort((a, b) => (a.status === "reading" ? -1 : b.status === "reading" ? 1 : 0) || (a.status !== "read") - (b.status !== "read") || a.name.localeCompare(b.name));
    const shown = showAll ? order : order.slice(0, 6);
    for (const v of shown) list.appendChild(videoRow(v, st));
    videosEl.appendChild(list);
    if (order.length > 6) videosEl.appendChild(button({ label: showAll ? "Show fewer" : `Show all ${order.length}`, kind: "ghost", class: "btn-sm morebtn", onClick: () => { showAll = !showAll; CF.render(); } }));
    s2.done(read > 0 && !toRead.length);
  }
  function videoRow(v, st) {
    const status = v.missing && !v.scanOnly ? h("span", { class: "tag missing" }, "Not found") : v.scanOnly ? h("span", { class: "tag scan", tip: "Its scan is here; the video itself isn’t. Finds show; to save a clip, Locate the video." }, "Scan only")
      : v.status === "read" ? h("span", { class: "tag read" }, ico("check", 10), "Read") : v.status === "reading" ? h("span", { class: "tag reading" }, "Reading it") : v.status === "error" ? h("span", { class: "tag error", tip: v.error }, "Couldn’t read") : h("span", { class: "tag unread" }, "To read");
    const meta = [CF.len(v.duration), v.w ? `${v.w} × ${v.h}` : "", v.size ? L.ui.formatBytes(v.size) : "", v.path ? CF.home(CF.dir(v.path)) : `not on this ${CF.PC}`].filter(Boolean).join(" · ");
    const more = button({ icon: "more", kind: "ghost", class: "btn-sm", tip: "More", onClick: (e, b) => menu(b, [
      v.path && !v.missing ? { label: "Show in " + CF.FM, icon: "reveal", fn: () => call("reveal", v.path) } : { label: "Locate…", icon: "search", fn: async () => { if (await call("locate", v.key)) toast("Found it.", { type: "success" }); } },
      { header: "Move to" }, ...st.groups.filter((g) => g.id !== v.group).map((g) => ({ label: g.name, icon: "group", fn: () => call("moveVideo", v.key, g.id) })),
      { divider: true },
      { label: "Take out of the list", icon: "close", danger: true, fn: () => call("removeVideo", v.key) },
    ]) });
    const row = h("div", { class: "vrow" + (v.status === "reading" ? " reading" : ""), dataset: { key: v.key } },
      h("div", { class: "vn" }, h("span", { class: "n" }, v.name), status),
      h("div", { class: "vm" }, meta),
      h("div", { class: "vr" }, (v.missing && !v.scanOnly) || v.scanOnly ? button({ label: "Locate…", class: "btn-sm", onClick: async () => { if (await call("locate", v.key)) toast("Found it.", { type: "success" }); } }) : null, more));
    if (v.status === "reading") {
      const p = CF.videoProgress[v.key] || { progress: v.progress || 0 };
      const fill = h("div", { class: "progress-fill", style: { width: (p.progress * 100).toFixed(1) + "%" } });
      row.appendChild(h("div", { class: "vp" }, h("span", { class: "vp-l" }, `Reading it for the first time… ${Math.round(p.progress * 100)}%`), h("div", { class: "progress-track" }, fill), h("span", { class: "vp-r" }, p.eta != null ? CF.eta(p.eta) + " left" : "")));
    }
    return row;
  }
  function updateVideoProgress(d) {
    CF.videoProgress[d.key] = d;
    const row = videosEl && videosEl.querySelector(`.vrow[data-key="${d.key}"]`);
    if (!row) return;
    const fill = row.querySelector(".progress-fill"), l = row.querySelector(".vp-l"), r = row.querySelector(".vp-r");
    if (fill) fill.style.width = (d.progress * 100).toFixed(1) + "%";
    if (l) l.textContent = `Reading it for the first time… ${Math.round(d.progress * 100)}%`;
    if (r) r.textContent = d.eta != null ? CF.eta(d.eta) + " left" : "";
  }

  /* ------------------------------------------------------------ 3. what was found */
  function buildS3() {
    s3 = stepSection(3, "What was found", null, {
      id: "step-found",
      actions: [
        button({ label: "All into After Effects", icon: "ae", class: "btn-sm", tip: "Saves what isn’t saved yet and puts every Sure and Likely find into the After Effects project you have open", onClick: () => allIntoAE() }),
        button({ label: "Look again from the start", icon: "refresh", kind: "ghost", class: "btn-sm", onClick: async () => { if (await confirm("Look again from the start?", "Every find is forgotten and everything in step 1 is looked for again. Saved clips stay where they are.", { ok: "Look again" })) { players.clear(); await call("forgetFinds"); await runFind(); } } }),
      ],
    });
    foundTitle = s3.titleEl;
    foundEl = h("div");
    s3.body.appendChild(foundEl);
    return s3;
  }
  async function allIntoAE() {
    const st = CF.state; const ids = [];
    for (const r of st.refs) for (const f of st.finds[r.id] || []) if (f.best && (f.best.level === "sure" || f.best.level === "likely") && !f.best.scanOnly) ids.push(f.id);
    if (!ids.length) throw new Error("Nothing Sure or Likely found yet.");
    const r = await call("intoAE", ids);
    toast(r.placed ? `${r.imported} clips in ${r.ae}, laid from the playhead in “${r.comp}”.` : `${r.imported} clips imported into ${r.ae} (folder “DP Clip Finder”). Open a comp first to have them laid in it.`, { type: "success", title: "Into After Effects" });
  }
  function renderS3(st) {
    clear(foundEl);
    let nSaved = 0, nFound = 0;
    const refs = st.refs.filter((r) => (st.finds[r.id] || []).length || Object.keys(r.done || {}).length);
    for (const r of st.refs) for (const f of st.finds[r.id] || []) { if (f.best) nFound++; if (f.saved) nSaved++; }
    foundTitle.textContent = "What was found" + (nFound ? ` · ${nFound} clip${nFound === 1 ? "" : "s"}${nSaved ? `, ${nSaved} saved` : ""}` : "");
    s3.done(nFound > 0);
    if (!refs.length) {
      foundEl.appendChild(L.ui.empty("search", "Nothing looked for yet", "Put in what you’re looking for and where it should look, then press Find my clips. The finds show up here as they come."));
      return;
    }
    for (const r of refs) foundEl.appendChild(refBlock(r, st));
  }
  function refBlock(r, st) {
    const finds = (st.finds[r.id] || []).slice().sort((a, b) => (a.part - b.part) || (a.sound ? 1 : -1));
    const found = finds.filter((f) => f.best).length;
    const parts = r.parts ? r.parts.length : 1;
    const sub = r.kind === "clip" && parts > 1 ? `${parts} shots · ${found} found` : found ? "found" : "not found in these videos";
    const head = h("div", { class: "refhead" },
      r.kind === "sound" ? h("div", { class: "rh-ico" }, ico("wave", 20)) : CF.lazyImg(CF.refPic(r)),
      h("div", { class: "grow" }, h("div", { class: "rh-name" }, r.name), h("div", { class: "rh-sub" }, sub)),
      r.kind === "clip" && found ? button({ label: "Rebuild in After Effects", icon: "rebuild", class: "btn-sm", tip: "A new comp the size of your edit with every found shot laid on your edit’s own cuts, showing the same part of the frame", onClick: async () => { const x = await call("rebuild", r.id); toast(`“${x.comp}” made in ${x.ae} with ${x.shots} shot${x.shots === 1 ? "" : "s"}.`, { type: "success", title: "Rebuilt" }); } }) : null);
    const block = h("div", { class: "refblock" }, head);
    if (!finds.length) block.appendChild(h("div", { class: "findcard none" }, h("div", { class: "found-empty" }, "Not in these videos. Try drawing a box around just the video part of it, or add more videos.")));
    for (const f of finds) block.appendChild(findCard(r, f, st));
    return block;
  }
  function findCard(r, f, st) {
    if (!f.best) return h("div", { class: "findcard none" }, h("div", { class: "found-empty" }, `${f.label ? f.label + ": " : ""}not found${f.rejected && f.rejected.length ? " (you took the wrong ones away)" : ""}.`));
    const b = f.best, v = CF.video(b.key) || { name: "?" };
    const yours = h("div", { class: "pic" }, r.kind === "sound" || f.sound ? h("div", { class: "sound" }, ico("wave", 30), "the sound") : CF.lazyImg(CF.refPic(r, f.at)), h("span", { class: "lbl" }, "yours"));
    const theirs = h("div", { class: "pic" }, f.frame ? h("img", { src: CF.fileUrl(f.frame), alt: "" }) : h("div", { class: "sound" }, ico("film", 26), v.missing || v.scanOnly ? "video not here" : "…"), h("span", { class: "lbl" }, "in the video"));
    if (f.frame && b.box && !f.sound) theirs.appendChild(h("div", { class: "hit", style: { left: b.box.x * 100 + "%", top: b.box.y * 100 + "%", width: b.box.w * 100 + "%", height: b.box.h * 100 + "%" } }));
    const compare = h("div", { class: "compare" }, yours, h("span", { class: "arrow" }, ico("arrowRight", 18)), theirs);
    const lvl = h("span", { class: "lvl " + b.level, tip: b.level === "sure" ? "The two agree point for point." : "Check it: play it or look at the two side by side." }, b.level === "sure" ? ico("check", 12) : null, CF.levelLabel[b.level]);
    const top = h("div", { class: "fc-top" }, h("span", { class: "fc-time" }, CF.tc(f.sound ? b.t : b.t)), lvl, f.label ? h("span", { class: "fc-label" }, f.label) : null, b.flip ? h("span", { class: "tag" }, "mirrored") : null, b.how === "video inside it" ? h("span", { class: "tag", tip: "It found the video inside your screenshot" }, "video in a screenshot") : null);
    const hasVideo = !v.missing && !v.scanOnly && !b.scanOnly;
    const playing = players.has(f.id);
    const acts = h("div", { class: "fc-actions" },
      button({ label: "Show it", icon: "reveal", kind: "primary", tip: `Shows the saved clip in ${CF.FM} (saves it first if it isn’t yet)`, disabled: !hasVideo, onClick: async () => { const s = f.saved || await call("save", f.id, { again: false }); await call("reveal", s.file); } }),
      button({ label: "Trim", icon: "scissors", disabled: !hasVideo, tip: "Cut it to the exact frames you want, then save", onClick: () => L.cf.trimDialog(f) }),
      button({ label: playing ? "Close" : "Play it", icon: playing ? "stop" : "play", disabled: !hasVideo, onClick: async () => { if (players.has(f.id)) { players.delete(f.id); CF.render(); return; } await openPlayer(f); } }),
      button({ label: "Into After Effects", icon: "ae", disabled: !hasVideo, onClick: async () => { const x = await call("intoAE", [f.id]); toast(x.placed ? `In “${x.comp}” at the playhead.` : `Imported into ${x.ae} (folder “DP Clip Finder”).`, { type: "success", title: "Into After Effects" }); } }),
      button({ label: f.saved ? "Save again" : "Save it", icon: f.saved ? "refresh" : "save", disabled: !hasVideo, tip: f.saved ? "Saves it again with the settings now (Settings › Saving)" : "Saves the clip", onClick: async () => { const s = await call("save", f.id, {}); toast(CF.base(s.file), { type: "success", title: "Saved", action: { label: "Show", fn: () => call("reveal", s.file) } }); } }),
      button({ label: "Not it", icon: "close", kind: "ghost", class: "notit", tip: "Takes a wrong one away; the next best takes its place", onClick: () => { players.delete(f.id); return call("reject", f.id); } }));
    const status = f.saved ? h("div", { class: "fc-status ok", tip: f.saved.file }, `✓ Saved (${f.saved.dur.toFixed(1)} s): ${CF.base(f.saved.file)}`)
      : !hasVideo ? h("div", { class: "fc-status warn" }, `The video “${v.name}” isn’t on this ${CF.PC}. `, h("a", { href: "#", onClick: (e) => { e.preventDefault(); CF.act(null, "Locate", async () => { if (await call("locate", b.key)) toast("Found it: now it can be saved.", { type: "success" }); }); } }, "Locate it…"))
        : h("div", { class: "fc-status" }, "Not saved yet");
    const others = f.others && f.others.length ? h("div", { class: "fc-others" }, "Other places it could be:", f.others.map((o, i) => h("button", { class: "chip", type: "button", tip: `${(CF.video(o.key) || {}).name || "?"} · ${CF.levelLabel[o.level] || ""} — press to make this the find`, onClick: () => CF.act(null, "Choose", () => { players.delete(f.id); return call("choose", f.id, i); }) }, CF.tc(o.t) + (o.key !== b.key ? " · " + ((CF.video(o.key) || {}).name || "").slice(0, 18) : "")))) : null;
    const side = h("div", { class: "fc-side" }, top, h("div", { class: "fc-video", tip: v.path || v.name }, v.name), acts, status, others);
    if (playing) side.appendChild(players.get(f.id));
    return h("div", { class: "findcard lvl-" + b.level, dataset: { fid: f.id } }, compare, side);
  }
  async function openPlayer(f) {
    const p = await call("preview", f.id);
    const vid = h("video", { src: CF.fileUrl(p.file), controls: true, playsinline: true });
    const at = Math.max(0, (p.clip.start || p.moment) - p.start);
    vid.addEventListener("loadedmetadata", () => { vid.currentTime = at; vid.play().catch(() => {}); });
    // plays the clip's part, then stops at its end
    vid.addEventListener("timeupdate", () => { if (vid.currentTime > p.clip.end - p.start && !vid.paused && !vid._free) { vid.pause(); } });
    vid.addEventListener("seeked", () => { vid._free = vid.currentTime > p.clip.end - p.start || vid.currentTime < at - 0.05; });
    players.set(f.id, h("div", { class: "fc-player" }, vid));
    CF.render();
  }

  /* ------------------------------------------------------------ the bar */
  function buildBar() {
    bar = h("div", { class: "findbar", id: "findbar" });
    return bar;
  }
  async function runFind() {
    const r = await call("find");
    if (!r) return;
    if (r.stopped) toast("Stopped. What was read and found so far is kept.", { type: "info" });
    else {
      toast(r.found ? `${r.found} found. They’re in step 3.` : "Done. Nothing new found.", { type: r.found ? "success" : "info", title: "Find my clips" });
      const first = view.querySelector(".findcard:not(.none)") || s3;
      if (r.found && first) first.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
  function renderBar(st, job) {
    clear(bar);
    bar.classList.toggle("going", !!job);
    if (!job) {
      const vids = st.videos.filter((v) => st.look.includes(v.group));
      const toRead = vids.filter((v) => v.status !== "read" && !v.missing);
      const why = !st.refs.length ? "Put in what you’re looking for (step 1)." : !vids.length ? "Add the videos it should look in (step 2)." : toRead.length ? `${toRead.length} new video${toRead.length === 1 ? "" : "s"} will be read first (${CF.eta(toRead.reduce((s, v) => s + (v.duration || 0), 0) / 45)}), then everything in step 1 is looked for.` : `Looks for everything in step 1 in ${vids.length} video${vids.length === 1 ? "" : "s"}.`;
      const btn = button({ label: "Find my clips", icon: "search", kind: "primary", class: "btn-find", onClick: () => runFind() });
      if (!st.refs.length || !vids.length) btn.disabled = true;
      bar.append(h("span", { class: "stepnum", style: { width: "28px", height: "28px" } }, "3"), h("div", { class: "fb-text" }, h("div", { class: "fb-title" }, "Find my clips"), h("div", { class: "fb-sub" }, why)), btn);
      return;
    }
    const title = job.phase === "reading" ? `Reading “${job.video || ""}”…` : `Looking for “${job.ref || ""}”${job.part ? " · " + job.part : ""}…`;
    const sub = job.paused ? `Paused. Your ${CF.PC} is free for something else; press Go on to carry on.` : job.stopping ? "Stopping…" : job.phase === "reading" ? `${(job.count || 1) - (job.index || 0)} video${(job.count || 1) - (job.index || 0) === 1 ? "" : "s"} still to read${job.eta != null ? ", " + CF.eta(job.eta) : ""}. The finds show up below as they come.` : `${(job.refIndex || 0) + 1} of ${job.refCount || 1}. The finds show up below as they come.`;
    const fill = h("div", { class: "progress-fill", style: { width: ((job.fraction || 0) * 100).toFixed(1) + "%" } });
    bar.append(
      h("span", { class: "stepnum done", style: { width: "28px", height: "28px" } }, "3"),
      h("div", { class: "fb-text" }, h("div", { class: "fb-title", tip: title }, title), h("div", { class: "fb-sub" }, sub), h("div", { class: "progress-track" }, fill)),
      button({ label: job.paused ? "Go on" : "Pause", icon: job.paused ? "play" : "pause", class: "btn-lg", onClick: () => call(job.paused ? "resume" : "pause") }),
      button({ label: "Stop", icon: "stop", class: "btn-lg btn-stop", onClick: () => call("stop") }));
  }

  /* ------------------------------------------------------------ the tab */
  function build(v) {
    view = v;
    const wrap = h("div", { class: "page" }, buildS1(), buildS2(), buildS3(), buildBar());
    view.appendChild(wrap);
    CF.onState((st) => { renderS1(st); renderS2(st); renderS3(st); renderBar(st, CF.job); });
    CF.onJob((j) => { if (CF.state) renderBar(CF.state, j); });
    document.addEventListener("paste", (e) => {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      const files = Array.from((e.clipboardData && e.clipboardData.files) || []);
      const paths = files.map(CF.pathOf).filter(Boolean);
      if (paths.length) { e.preventDefault(); CF.act(null, "Paste", async () => { const n = await call("addRefs", paths); if (n) toast(`${n} added to step 1.`, { type: "success", duration: 1800 }); }); return; }
      const img = files.find((f) => /^image\//.test(f.type)) || Array.from((e.clipboardData && e.clipboardData.items) || []).filter((i) => /^image\//.test(i.type)).map((i) => i.getAsFile())[0];
      if (!img) return;
      e.preventDefault();
      CF.act(null, "Paste", async () => {
        const buf = new Uint8Array(await img.arrayBuffer());
        await call("pasteImage", buf, (img.type.split("/")[1] || "png").replace("jpeg", "jpg"));
        toast("Screenshot added to step 1.", { type: "success", duration: 1800 });
        if (L.cf.showTab) L.cf.showTab("find");
      });
    });
  }
  L.cf.find = { build, updateVideoProgress, runFind };
})();
