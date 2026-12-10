#!/usr/bin/env node
/* Builds the signed update: release/DP-Clip-Finder-<version>.zip, update-manifest.json and update-manifest.json.sig.
 *   node scripts/make-release.mjs                  (the private key comes from $CF_SIGNING_KEY, or the file at $CF_SIGNING_KEY_FILE)
 * In GitHub Actions $GITHUB_REPOSITORY is written into the package, so installed copies know where to look. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const APP = path.join(ROOT, "app");
const OUT = path.join(ROOT, "release");
const pj = JSON.parse(fs.readFileSync(path.join(APP, "payload.json"), "utf8"));
const version = pj.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("app/payload.json has a bad version: " + version);

let pem = process.env.CF_SIGNING_KEY || "";
if (!pem && process.env.CF_SIGNING_KEY_FILE) pem = fs.readFileSync(process.env.CF_SIGNING_KEY_FILE, "utf8");
if (!pem) { console.error("No signing key. Set CF_SIGNING_KEY (the text of the .pem) or CF_SIGNING_KEY_FILE (its path)."); process.exit(1); }
const priv = crypto.createPrivateKey(pem);
const pub = crypto.createPublicKey(priv).export({ type: "spki", format: "pem" }).toString();

// the key must be the one built into the app, or installed copies would reject the update
const cfg = JSON.parse(fs.readFileSync(path.join(APP, "update-config.json"), "utf8"));
const known = (cfg.publicKeys || []).map((k) => crypto.createPublicKey(k).export({ type: "spki", format: "der" }).toString("hex"));
if (!known.includes(crypto.createPublicKey(pub).export({ type: "spki", format: "der" }).toString("hex"))) {
  console.error("This signing key does not match any public key in app/update-config.json. Installed apps would refuse the update."); process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const stage = path.join(OUT, "stage", "payload");
fs.cpSync(APP, stage, { recursive: true, filter: (s) => !/(\.DS_Store|node_modules)/.test(s) });
if (process.env.GITHUB_REPOSITORY) { cfg.repo = process.env.GITHUB_REPOSITORY; fs.writeFileSync(path.join(stage, "update-config.json"), JSON.stringify(cfg, null, 2)); }

const asset = `DP-Clip-Finder-${version}.zip`;
execFileSync("zip", ["-qr", "-X", path.join(OUT, asset), "."], { cwd: stage });
fs.rmSync(path.join(OUT, "stage"), { recursive: true, force: true });
const buf = fs.readFileSync(path.join(OUT, asset));

let notes = "";
try { // the notes of this version from CHANGELOG.md: the text under "## [<version>]" (or "## [Unreleased]")
  const cl = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
  const grab = (name) => { const m = new RegExp("## \\[" + name + "\\][^\\n]*\\n([\\s\\S]*?)(?=\\n## \\[|$)").exec(cl); return m ? m[1].trim() : ""; };
  notes = grab(version.replace(/\./g, "\\.")) || grab("Unreleased");
} catch (e) { /* no changelog */ }

const manifest = { schema: 1, product: "dp-clip-finder", version, minShell: pj.minShell || 1, released: new Date().toISOString(), notes,
  payload: { asset, size: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") } };
const text = JSON.stringify(manifest, null, 2);
fs.writeFileSync(path.join(OUT, "update-manifest.json"), text);
fs.writeFileSync(path.join(OUT, "update-manifest.json.sig"), crypto.sign(null, Buffer.from(text, "utf8"), priv).toString("base64"));
fs.writeFileSync(path.join(OUT, "notes.md"), notes || `DP Clip Finder ${version}`);
console.log(`Release ${version} is ready in ${OUT}:\n  ${asset} (${(buf.length / 1e6).toFixed(1)} MB)\n  update-manifest.json\n  update-manifest.json.sig`);
