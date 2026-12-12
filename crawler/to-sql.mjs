#!/usr/bin/env node
// node crawler/to-sql.mjs data/snapshot-YYYY-MM-DD.json > data/load.sql
import { readFileSync } from 'node:fs';

const snap = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const scannedAt = snap.generatedAt;

const lines = ['DELETE FROM packages;'];
for (const p of snap.packages) {
  lines.push(
    `INSERT INTO packages (name, rank, version, weekly, npm_dependents, description, repository, score, classical, pq, worst, files, findings, index_deps, index_dependents, scanned_at) VALUES (${[
      p.name, p.rank, p.version, p.weekly, p.dependents, p.description, p.repository, p.score, p.classical, p.pq, p.worst, p.files,
      JSON.stringify(p.findings), JSON.stringify(p.indexDeps), JSON.stringify(p.indexDependents), scannedAt,
    ].map(q).join(', ')});`
  );
}
const scores = snap.packages.map((p) => p.score);
const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
const migrated = scores.filter((s) => s >= 80).length;
lines.push(`INSERT OR REPLACE INTO history (date, name, score) SELECT ${q(snap.date)}, name, score FROM packages;`);
lines.push(`INSERT OR REPLACE INTO snapshots (date, count, median, mean, migrated, generated_at) VALUES (${[snap.date, snap.count, snap.median, Number(mean.toFixed(2)), migrated, snap.generatedAt].map(q).join(', ')});`);
process.stdout.write(lines.join('\n') + '\n');
