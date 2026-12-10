#!/usr/bin/env node
/* Makes a NEW signing key pair (only needed if the key is lost or leaked).
 *   node scripts/keygen.mjs   -> writes ~/clipfinder-signing-key.pem and adds the public half to app/update-config.json */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.join(os.homedir(), "clipfinder-signing-key.pem");
if (fs.existsSync(out)) { console.error(out + " already exists. Not overwriting."); process.exit(1); }
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
fs.writeFileSync(out, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
const f = path.join(ROOT, "app", "update-config.json");
const cfg = JSON.parse(fs.readFileSync(f, "utf8"));
cfg.publicKeys = [...(cfg.publicKeys || []), publicKey.export({ type: "spki", format: "pem" }).toString()];
fs.writeFileSync(f, JSON.stringify(cfg, null, 2) + "\n");
console.log("Private key: " + out + "\nPublic key added to app/update-config.json.\nShip ONE release signed with the old key that contains the new public key, then you can remove the old one.");
