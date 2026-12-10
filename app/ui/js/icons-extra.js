/* DP Clip Finder — a few more icons in DPtoolkit's style (20×20 grid, 1.5 px strokes, round joins). */
(function () {
  "use strict";
  const base = window.Lumo.icons.icon;
  const P = {
    scissors: '<circle cx="5.5" cy="5.5" r="2.4"/><circle cx="5.5" cy="14.5" r="2.4"/><path d="M7.4 7 16.5 15M7.4 13 16.5 5"/>',
    stop: '<rect x="5" y="5" width="10" height="10" rx="2" class="fill"/>',
    ae: '<rect x="2.8" y="3.5" width="14.4" height="13" rx="3"/><path d="M5.8 13.2 7.9 7l2.1 6.2M6.5 11.3h2.8M11.8 11.2h3.2c0-1.3-.6-2-1.6-2s-1.6.8-1.6 2 .7 2 1.7 2c.5 0 1-.1 1.3-.4"/>',
    target: '<circle cx="10" cy="10" r="6.8"/><circle cx="10" cy="10" r="3.4"/><circle cx="10" cy="10" r="1" class="fill"/>',
    question: '<circle cx="10" cy="10" r="7"/><path d="M7.8 7.9a2.3 2.3 0 0 1 4.4.9c0 1.6-2.2 1.9-2.2 3.4"/><circle cx="10" cy="14.4" r=".9" class="fill"/>',
    crop: '<path d="M5.5 2.5v11a1 1 0 0 0 1 1h11M2.5 5.5h11a1 1 0 0 1 1 1v11"/>',
    rebuild: '<rect x="2.5" y="4" width="4.5" height="12" rx="1.3"/><rect x="8" y="4" width="4" height="12" rx="1.3"/><rect x="13" y="4" width="4.5" height="12" rx="1.3"/><path d="M4.75 8v4M15.25 8v4" class="thin"/>',
    wave: '<path d="M2.5 10h1.5M5.5 7v6M8 4.5v11M10.5 7.5v5M13 5.5v9M15.5 8v4M17.5 10h0"/>',
    scenes: '<rect x="2.5" y="4.5" width="6.5" height="5" rx="1.2"/><rect x="11" y="4.5" width="6.5" height="5" rx="1.2"/><rect x="2.5" y="11.5" width="6.5" height="5" rx="1.2"/><rect x="11" y="11.5" width="6.5" height="5" rx="1.2"/>',
    arrowRight: '<path d="M3.5 10h12.5M11.5 5.5 16 10l-4.5 4.5"/>',
    keyframeL: '<path d="M8 3v14M8 10 14 5v10Z"/>',
    stepBack: '<path d="M6 4.5v11M15 4.5 8.5 10l6.5 5.5Z"/>',
    stepFwd: '<path d="M14 4.5v11M5 4.5 11.5 10 5 15.5Z"/>',
    group: '<path d="M2.5 6.5a2 2 0 0 1 2-2h3l1.6 1.8h6.4a2 2 0 0 1 2 2v6.7a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2Z"/><path d="M6.5 11h7" class="thin"/>',
  };
  function icon(name, size) {
    if (!P[name]) return base(name, size);
    const s = size || 16;
    return `<svg class="ico ico-${name}" width="${s}" height="${s}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;
  }
  window.Lumo.icons = { icon, names: window.Lumo.icons.names.concat(Object.keys(P)) };
})();
