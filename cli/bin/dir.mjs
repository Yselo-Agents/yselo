import fs from 'node:fs';
import path from 'node:path';
import { createAccumulator, scanText, finalize } from '../lib/scan.mjs';
import { isScannable } from '../lib/rules.mjs';

const MAX_FILES = 20000;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'target', 'vendor']);

function* walk(root, rel = '') {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(root, r); }
    else if (e.isFile()) yield r;
  }
}

export function scanDir(root) {
  const acc = createAccumulator();
  let n = 0;
  let truncated = false;
  for (const rel of walk(root)) {
    let size;
    try { size = fs.statSync(path.join(root, rel)).size; } catch { continue; }
    if (!isScannable(rel, size)) continue;
    if (n >= MAX_FILES) { truncated = true; break; }
    n++;
    scanText(acc, rel, fs.readFileSync(path.join(root, rel), 'utf8'));
  }
  return { kind: 'local', target: root, truncated, ...finalize(acc) };
}
