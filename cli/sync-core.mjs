// Copies the shared scanner core into lib/ so the published package has no dependencies.
import fs from 'node:fs';

const from = new URL('../core/', import.meta.url);
const to = new URL('./lib/', import.meta.url);
fs.mkdirSync(to, { recursive: true });
for (const f of ['rules.mjs', 'scan.mjs', 'tar.mjs', 'prdiff.mjs']) fs.copyFileSync(new URL(f, from), new URL(f, to));
