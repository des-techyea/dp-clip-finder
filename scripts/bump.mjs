#!/usr/bin/env node
/* node scripts/bump.mjs patch|minor|major   (or an exact version like 1.4.0)
 * Raises the version in app/payload.json. */
import fs from "node:fs";
import path from "node:path";
const f = path.join(path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."), "app", "payload.json");
const pj = JSON.parse(fs.readFileSync(f, "utf8"));
const arg = process.argv[2] || "patch";
let [a, b, c] = pj.version.split(".").map(Number);
if (/^\d+\.\d+\.\d+$/.test(arg)) pj.version = arg;
else { if (arg === "major") { a++; b = 0; c = 0; } else if (arg === "minor") { b++; c = 0; } else c++; pj.version = [a, b, c].join("."); }
fs.writeFileSync(f, JSON.stringify(pj, null, 2) + "\n");
// the notes under "## [Unreleased]" now belong to this version
const cf = path.join(path.dirname(path.dirname(f)), "CHANGELOG.md");
try {
  let cl = fs.readFileSync(cf, "utf8");
  const day = new Date().toISOString().slice(0, 10);
  if (cl.includes("## [Unreleased]")) { cl = cl.replace("## [Unreleased]", "## [Unreleased]\n\n## [" + pj.version + "] - " + day); fs.writeFileSync(cf, cl); }
} catch (e) { /* no changelog */ }
console.log("Version is now " + pj.version + ". Next: git commit -am \"Release v" + pj.version + "\" && git tag v" + pj.version + " && git push --follow-tags");
