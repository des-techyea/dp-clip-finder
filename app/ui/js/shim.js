/* DP Clip Finder — the bits of DPtoolkit's environment its UI kit needs (Lumo.store, .bus, .log), for a window of its
   own instead of an After Effects panel. Preferences of the look are kept in this window's local storage. */
(function () {
  "use strict";
  const L = (window.Lumo = window.Lumo || {});
  L.version = "1.0.0";
  L.isMac = /Mac/.test(navigator.platform);

  const ring = [];
  const log = (lvl, ...a) => { const line = `${new Date().toISOString()} [${lvl}] ${a.map((x) => (x && x.message) || (typeof x === "object" ? JSON.stringify(x) : String(x))).join(" ")}`; ring.push(line); if (ring.length > 400) ring.shift(); (console[lvl] || console.log)(line); };
  L.log = { info: (...a) => log("info", ...a), warn: (...a) => log("warn", ...a), error: (...a) => log("error", ...a), recent: () => ring.slice() };

  const handlers = {};
  L.bus = {
    on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return () => L.bus.off(ev, fn); },
    off(ev, fn) { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit(ev, data) { (handlers[ev] || []).slice().forEach((f) => { try { f(data); } catch (e) { L.log.error("event", ev, e); } }); },
  };

  const DEFAULTS = {
    theme: "dark", accent: "#FF7A45", uiScale: 1, animations: true, compact: false, glass: true, effects: "auto", effectsAutoLite: false,
    lastTab: "find", toured: false,
    holiday: { enabled: false, snow: true, snowman: true, prevAccent: null, introduced: false },
    ui: { collapsed: {} },
  };
  function merge(base, over) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    if (!over || typeof over !== "object") return out;
    for (const k of Object.keys(over)) {
      if (base && typeof base[k] === "object" && base[k] && !Array.isArray(base[k]) && over[k] && typeof over[k] === "object" && !Array.isArray(over[k])) out[k] = merge(base[k], over[k]);
      else out[k] = over[k];
    }
    return out;
  }
  const KEY = "dpcf.prefs";
  let prefs = DEFAULTS;
  try { prefs = merge(DEFAULTS, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { prefs = merge(DEFAULTS, {}); }
  let t = null;
  const store = {
    get(key) { return key.split(".").reduce((o, k) => (o == null ? o : o[k]), prefs); },
    set(key, value) {
      const parts = key.split("."), last = parts.pop();
      let o = prefs;
      for (const p of parts) { o[p] = o[p] && typeof o[p] === "object" ? o[p] : {}; o = o[p]; }
      o[last] = value;
      clearTimeout(t); t = setTimeout(store.flush, 200);
      L.bus.emit("pref:" + parts.concat(last).join("."), value);
      L.bus.emit("prefs", { key, value });
    },
    flush() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* full */ } },
    reset() { prefs = merge(DEFAULTS, {}); store.flush(); L.bus.emit("prefs", { key: "*" }); },
    defaults: DEFAULTS,
  };
  window.addEventListener("beforeunload", () => store.flush());
  L.store = store;
})();
