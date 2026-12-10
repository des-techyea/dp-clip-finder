'use strict';
// A small, careful zip reader (stored and deflated files only): used for update packages.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function unzip(file, dest, opts = {}) {
  const maxTotal = opts.maxTotal || 400e6, maxFiles = opts.maxFiles || 5000;
  const buf = fs.readFileSync(file);
  let e = buf.length - 22;
  const lo = Math.max(0, buf.length - 22 - 65535);
  while (e >= lo && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < lo) throw new Error('That isn’t a zip file.');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  if (n > maxFiles) throw new Error('The package has too many files.');
  const root = path.resolve(dest);
  fs.mkdirSync(root, { recursive: true });
  let total = 0; const out = [];
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip file is damaged.');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/');
    p += 46 + nl + el + cl;
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error('The package is too big.');
    const target = path.resolve(root, name);
    if (path.isAbsolute(name) || target !== root && !target.startsWith(root + path.sep)) throw new Error('The package contains an unsafe path.');
    if (name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
    if (name.startsWith('__MACOSX/') || path.basename(name) === '.DS_Store') continue;
    if (buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('The zip file is damaged.');
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    const raw = buf.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw; else if (method === 8) data = zlib.inflateRawSync(raw); else throw new Error('Unsupported zip compression.');
    if (data.length !== usize) throw new Error('The zip file is damaged.');
    total += data.length; if (total > maxTotal) throw new Error('The package is too big.');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    out.push(name);
  }
  return out;
}
module.exports = { unzip };
