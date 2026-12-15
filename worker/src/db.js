export const BANDS = [
  ['exposed', 'Exposed', 0, 19],
  ['heavy', 'Heavy classical use', 20, 49],
  ['partial', 'Partial', 50, 79],
  ['ready', 'Ready', 80, 100],
];

export async function latestSnapshot(db) {
  return db.prepare('SELECT * FROM snapshots ORDER BY date DESC LIMIT 1').first();
}

export async function snapshotDates(db, limit = 90) {
  const { results } = await db.prepare('SELECT date, median, mean, migrated, count FROM snapshots ORDER BY date DESC LIMIT ?').bind(limit).all();
  return results.reverse();
}

export async function liveStats(db) {
  return db
    .prepare(
      `SELECT COUNT(*) AS count, AVG(score) AS mean,
        SUM(CASE WHEN score >= 80 THEN 1 ELSE 0 END) AS ready,
        SUM(CASE WHEN score < 20 THEN 1 ELSE 0 END) AS exposed,
        SUM(CASE WHEN pq > 0 THEN 1 ELSE 0 END) AS with_pq,
        MAX(scanned_at) AS scanned_at
       FROM packages`
    )
    .first();
}

export async function medianScore(db) {
  const c = await db.prepare('SELECT COUNT(*) AS n FROM packages').first();
  if (!c?.n) return 0;
  const r = await db.prepare('SELECT score FROM packages ORDER BY score LIMIT 1 OFFSET ?').bind(Math.floor(c.n / 2)).first();
  return r?.score ?? 0;
}

/** Field = every indexed package in rank order. For past dates, scores come from history. */
export async function field(db, date = null) {
  if (date) {
    const { results } = await db
      .prepare('SELECT p.name, p.rank, h.score, p.worst FROM history h JOIN packages p ON p.name = h.name WHERE h.date = ? ORDER BY p.rank')
      .bind(date)
      .all();
    if (results.length) return results;
  }
  const { results } = await db.prepare('SELECT name, rank, score, worst FROM packages ORDER BY rank').all();
  return results;
}

export async function getPackage(db, name) {
  const row = await db.prepare('SELECT * FROM packages WHERE name = ?').bind(name).first();
  if (!row) return null;
  return {
    ...row,
    findings: JSON.parse(row.findings),
    index_deps: JSON.parse(row.index_deps),
    index_dependents: JSON.parse(row.index_dependents),
  };
}

export async function packageHistory(db, name) {
  const { results } = await db.prepare('SELECT date, score FROM history WHERE name = ? ORDER BY date DESC LIMIT 90').bind(name).all();
  return results.reverse();
}

const SORTS = {
  rank: 'rank ASC',
  score: 'score ASC, rank ASC',
  '-score': 'score DESC, rank ASC',
  downloads: 'weekly DESC',
  name: 'name ASC',
};

export async function listPackages(db, { page = 1, per = 50, sort = 'rank', band = '', family = '', q = '' } = {}) {
  const where = [];
  const binds = [];
  const b = BANDS.find((x) => x[0] === band);
  if (b) { where.push('score BETWEEN ? AND ?'); binds.push(b[2], b[3]); }
  if (family) { where.push(`EXISTS (SELECT 1 FROM json_each(packages.findings) j WHERE json_extract(j.value, '$.family') = ?)`); binds.push(family); }
  if (q) { where.push('name LIKE ?'); binds.push(`%${q.replace(/[%_]/g, '')}%`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM packages ${w}`).bind(...binds).first())?.n || 0;
  const { results } = await db
    .prepare(`SELECT name, rank, version, weekly, score, worst, classical, pq FROM packages ${w} ORDER BY ${SORTS[sort] || SORTS.rank} LIMIT ? OFFSET ?`)
    .bind(...binds, per, (page - 1) * per)
    .all();
  return { total, rows: results };
}

export async function scoreDeltas(db, names, days = 30) {
  if (!names.length) return {};
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const ph = names.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT name, score, date FROM history WHERE name IN (${ph}) AND date >= ? ORDER BY date ASC`)
    .bind(...names, since)
    .all();
  const first = {};
  for (const r of results) if (!(r.name in first)) first[r.name] = r.score;
  return first;
}

/** Rescans with a new version in the last `days`, newest first. */
export async function recentChanges(db, { days = 7, limit = 200, moved = false } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { results } = await db
    .prepare(`SELECT * FROM changes WHERE at >= ? ${moved ? 'AND (from_score IS NOT to_score OR from_pq IS NOT to_pq)' : ''} ORDER BY at DESC, id DESC LIMIT ?`)
    .bind(since, limit)
    .all();
  return results.map((c) => ({ ...c, added: JSON.parse(c.added), removed: JSON.parse(c.removed) }));
}

export function changeStats(rows) {
  const s = { releases: 0, packages: 0, up: 0, down: 0, pqAdded: 0, ready: 0 };
  const moved = new Set();
  for (const c of rows) {
    if (c.to_version) s.releases++;
    if (c.to_score !== c.from_score || c.added.length || c.removed.length) moved.add(c.name);
    if (c.to_score > c.from_score) s.up++;
    if (c.to_score < c.from_score) s.down++;
    if (c.added.some((r) => r.startsWith('pq-')) || (c.from_pq === 0 && c.to_pq > 0)) s.pqAdded++;
    if (c.from_score < 80 && c.to_score >= 80) s.ready++;
  }
  s.packages = moved.size;
  return s;
}

/** Fix targets: classical-heavy packages weighted by reach (weekly downloads). */
export async function fixTargets(db, limit = 50, offset = 0) {
  const { results } = await db
    .prepare('SELECT name, rank, version, weekly, score, worst, classical, repository FROM packages WHERE score < 80')
    .all();
  for (const r of results) r.impact = r.classical * (1 - r.score / 100) * (1 + Math.log10(1 + r.weekly));
  results.sort((a, b) => b.impact - a.impact);
  return { total: results.length, rows: results.slice(offset, offset + limit) };
}

export async function familyCounts(db) {
  const { results } = await db
    .prepare(
      `SELECT json_extract(j.value, '$.family') AS family, COUNT(DISTINCT packages.name) AS packages, SUM(json_extract(j.value, '$.count')) AS sites
       FROM packages, json_each(packages.findings) j GROUP BY family`
    )
    .all();
  return Object.fromEntries(results.map((r) => [r.family, r]));
}
