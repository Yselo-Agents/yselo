import { readTarGz, stripTopDir } from '../../core/tar.mjs';
import { createAccumulator, scanText, finalize, scanTarball } from '../../core/scan.mjs';
import { isScannable } from '../../core/rules.mjs';
import { advise } from '../../core/advise.mjs';

const decoder = new TextDecoder();
const REPO_RE = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/(?:tree|blob)\/([^?#]+?))?\/?(?:[?#].*)?$/;
const SHORT_RE = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;

export class InputError extends Error {}

export function parseRepo(input) {
  const s = String(input || '').trim();
  let m = s.match(REPO_RE);
  if (m) return { owner: m[1], repo: m[2], ref: m[3] ? m[3].split('/')[0] : 'HEAD' };
  m = s.match(SHORT_RE);
  if (m) return { owner: m[1], repo: m[2], ref: 'HEAD' };
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) throw new InputError('That is a contract address. Yselo scans source code: paste a GitHub repository such as github.com/panva/jose.');
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) throw new InputError('That looks like a Solana address. Yselo scans source code: paste a GitHub repository such as github.com/panva/jose.');
  throw new InputError('Paste a public GitHub repository, for example github.com/panva/jose.');
}

const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12);

async function indexLookup(db, names) {
  const unique = [...new Set(names)].slice(0, 400);
  const out = [];
  for (let i = 0; i < unique.length; i += 90) {
    const chunk = unique.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT name, version, score, worst, weekly, rank FROM packages WHERE name IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .all();
    out.push(...results);
  }
  return out.sort((a, b) => a.score - b.score);
}

async function cached(db, kind, target) {
  const since = new Date(Date.now() - 3600e3).toISOString();
  return db.prepare('SELECT id FROM scans WHERE kind = ? AND target = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1').bind(kind, target, since).first();
}

async function save(db, kind, target, result) {
  const id = newId();
  await db
    .prepare('INSERT INTO scans (id, kind, target, created_at, score, result) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, kind, target, result.scannedAt, result.score, JSON.stringify(result))
    .run();
  return id;
}

export async function scanRepo(db, input) {
  const { owner, repo, ref } = parseRepo(input);
  const target = `${owner}/${repo}${ref !== 'HEAD' ? `@${ref}` : ''}`.toLowerCase();
  const hit = await cached(db, 'repo', target);
  if (hit) return hit.id;

  const t0 = Date.now();
  const res = await fetch(`https://codeload.github.com/${owner}/${repo}/tar.gz/${encodeURIComponent(ref)}`, {
    headers: { 'user-agent': 'yselo-scanner/1.0 (+https://yselo.com)' },
  });
  if (res.status === 404) throw new InputError(`github.com/${owner}/${repo} was not found or is private.`);
  if (!res.ok) throw new Error(`GitHub returned ${res.status}`);

  const acc = createAccumulator();
  let manifest = null;
  let truncated = false;
  let n = 0;
  try {
    for await (const e of readTarGz(res.body, {
      maxBytes: 80 * 1024 * 1024,
      want: (p, size) => {
        const rel = stripTopDir(p);
        if (rel === 'package.json') return true;
        if (n >= 3000) { truncated = true; return false; }
        return isScannable(rel, size, 800_000);
      },
    })) {
      const rel = stripTopDir(e.path);
      const text = decoder.decode(e.data);
      if (rel === 'package.json') {
        try { manifest = JSON.parse(text); } catch {}
        continue;
      }
      n++;
      scanText(acc, rel, text);
    }
  } catch (err) {
    if (!/too large/.test(err.message)) throw err;
    truncated = true;
  }

  const r = finalize(acc);
  const depNames = manifest ? Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies }) : [];
  const deps = await indexLookup(db, depNames);
  const result = {
    kind: 'repo',
    target: `${owner}/${repo}`,
    ref,
    url: `https://github.com/${owner}/${repo}`,
    ...r,
    truncated,
    declaredDeps: depNames.length,
    deps,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
  };
  return save(db, 'repo', target, result);
}

const addVer = (map, name, version) => {
  if (!name || !/^\d+\.\d+\.\d+/.test(String(version || ''))) return;
  if (!map.has(name)) map.set(name, []);
  map.get(name).push(String(version));
};

export function parseLockfile(text, filename = '') {
  const versions = new Map();
  const t = text.trim();
  if (t.startsWith('{')) {
    const j = JSON.parse(t);
    if (j.packages) {
      for (const [k, v] of Object.entries(j.packages)) {
        const i = k.lastIndexOf('node_modules/');
        if (i !== -1) addVer(versions, k.slice(i + 13), v?.version);
      }
    }
    if (j.dependencies) {
      const walk = (deps) => {
        for (const [n, v] of Object.entries(deps || {})) {
          addVer(versions, n, typeof v?.version === 'string' ? v.version.split(' ')[0] : '');
          if (v?.dependencies) walk(v.dependencies);
        }
      };
      walk(j.dependencies);
    }
    return { format: 'package-lock.json', names: [...versions.keys()], versions: Object.fromEntries(versions) };
  }
  if (/lockfileVersion:/.test(t) || /pnpm/i.test(filename)) {
    for (const m of t.matchAll(/^ {2}['"]?((?:@[^/\s'"]+\/)?[^@\s'"/:]+)@(\d[^('":\s]*)/gm)) addVer(versions, m[1], m[2]);
    for (const m of t.matchAll(/^ {2}\/((?:@[^/\s'"]+\/)?[^/\s'"]+)\/(\d[^:\s]*)/gm)) addVer(versions, m[1], m[2]);
    return { format: 'pnpm-lock.yaml', names: [...versions.keys()], versions: Object.fromEntries(versions) };
  }
  let block = null;
  for (const line of t.split('\n')) {
    if (/^\S.*:$/.test(line)) {
      block = [...line.matchAll(/((?:@[^\s"',/]+\/)?[^\s"',@]+)@/g)].map((m) => m[1]);
      continue;
    }
    const ver = line.match(/^\s+version:?\s+"?(\d+\.\d+\.\d+[^"\s]*)"?/);
    if (ver && block) {
      for (const n of block) addVer(versions, n, ver[1]);
      block = null;
    }
  }
  return { format: 'yarn.lock', names: [...versions.keys()], versions: Object.fromEntries(versions) };
}

const ACTION_RANK = { bump: 0, patch: 1, unscanned: 2, current: 3 };

async function scoreMoves(db, names) {
  const out = [];
  for (let i = 0; i < names.length; i += 90) {
    const chunk = names.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT name, from_version, to_version, from_score, to_score, at FROM changes WHERE to_version IS NOT NULL AND name IN (${chunk.map(() => '?').join(',')}) ORDER BY at DESC`)
      .bind(...chunk)
      .all();
    out.push(...results);
  }
  return out;
}

export async function scanLockfile(db, text, filename) {
  if (text.length > 15 * 1024 * 1024) throw new InputError('Lockfile is larger than 15 MB.');
  let parsed;
  try { parsed = parseLockfile(text, filename); } catch { throw new InputError('Could not read that file. Upload package-lock.json, pnpm-lock.yaml or yarn.lock.'); }
  if (!parsed.names.length) throw new InputError('No packages found. Upload package-lock.json, pnpm-lock.yaml or yarn.lock.');
  const deps = await indexLookup(db, parsed.names);
  const moves = await scoreMoves(db, deps.map((d) => d.name));
  for (const d of deps) {
    const installed = parsed.versions[d.name] || [];
    const move = moves.find((m) => m.name === d.name && installed.includes(m.from_version) && m.to_version === d.version);
    const a = advise(d.name, installed, d.version, d.score, move);
    d.installed = [...new Set(installed)];
    d.action = a?.action || null;
    d.advice = a?.text || null;
  }
  deps.sort((a, b) => (ACTION_RANK[a.action] ?? 9) - (ACTION_RANK[b.action] ?? 9) || a.score - b.score);
  const weights = deps.map((d) => d.score);
  const score = weights.length ? Math.round(weights.reduce((a, b) => a + b, 0) / weights.length) : null;
  const result = {
    kind: 'lockfile',
    target: filename || parsed.format,
    format: parsed.format,
    packages: parsed.names.length,
    score,
    deps,
    scannedAt: new Date().toISOString(),
  };
  return save(db, 'lockfile', `${parsed.format}:${parsed.names.length}:${Date.now()}`, result);
}

export async function getScan(db, id) {
  const row = await db.prepare('SELECT * FROM scans WHERE id = ?').bind(id).first();
  return row ? JSON.parse(row.result) : null;
}

export async function recentScans(db, limit = 8) {
  const { results } = await db
    .prepare("SELECT id, target, score, created_at FROM scans WHERE kind = 'repo' ORDER BY created_at DESC LIMIT ?")
    .bind(limit)
    .all();
  return results;
}

/** Cron: rescan packages whose published version moved. */
async function recordChange(db, p, version, r, at) {
  const before = new Set(JSON.parse(p.findings || '[]').map((f) => f.rule));
  const after = new Set(r.findings.map((f) => f.rule));
  await db
    .prepare('INSERT INTO changes (at, name, from_version, to_version, from_score, to_score, from_pq, to_pq, added, removed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(at, p.name, p.version, version, p.score, r.score, p.pq, r.pq, JSON.stringify([...after].filter((x) => !before.has(x))), JSON.stringify([...before].filter((x) => !after.has(x))))
    .run();
}

export async function refreshPackages(db, batch = 20) {
  const { results } = await db.prepare('SELECT name, version, score, pq, findings FROM packages ORDER BY scanned_at ASC LIMIT ?').bind(batch).all();
  const now = new Date().toISOString();
  for (const p of results) {
    try {
      const meta = await (await fetch(`https://registry.npmjs.org/${p.name.replace('/', '%2f')}/latest`)).json();
      if (!meta?.version || meta.version === p.version || !meta.dist?.tarball) {
        await db.prepare('UPDATE packages SET scanned_at = ? WHERE name = ?').bind(now, p.name).run();
        continue;
      }
      if ((meta.dist.unpackedSize || 0) > 40 * 1024 * 1024) {
        await db.prepare('UPDATE packages SET scanned_at = ? WHERE name = ?').bind(now, p.name).run();
        continue;
      }
      const res = await fetch(meta.dist.tarball);
      const r = await scanTarball(res.body, { maxBytes: 120 * 1024 * 1024 });
      if (r.score === null) {
        await db.prepare('UPDATE packages SET version = ?, scanned_at = ? WHERE name = ?').bind(meta.version, now, p.name).run();
        continue;
      }
      await db
        .prepare('UPDATE packages SET version = ?, score = ?, classical = ?, pq = ?, worst = ?, files = ?, findings = ?, scanned_at = ? WHERE name = ?')
        .bind(meta.version, r.score, r.classical, r.pq, r.worst, r.files, JSON.stringify(r.findings), now, p.name)
        .run();
      await recordChange(db, p, meta.version, r, now);
    } catch {
      await db.prepare('UPDATE packages SET scanned_at = ? WHERE name = ?').bind(now, p.name).run();
    }
  }
}

/** Cron: freeze today's scores into history and write the snapshot row. */
export async function rollupDay(db) {
  const date = new Date().toISOString().slice(0, 10);
  await db.prepare('INSERT OR REPLACE INTO history (date, name, score) SELECT ?, name, score FROM packages').bind(date).run();
  const s = await db
    .prepare('SELECT COUNT(*) AS count, AVG(score) AS mean, SUM(CASE WHEN score >= 80 THEN 1 ELSE 0 END) AS migrated FROM packages')
    .first();
  const mid = await db.prepare('SELECT score FROM packages ORDER BY score LIMIT 1 OFFSET ?').bind(Math.floor((s.count || 1) / 2)).first();
  await db
    .prepare('INSERT OR REPLACE INTO snapshots (date, count, median, mean, migrated, generated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(date, s.count, mid?.score ?? 0, s.mean ?? 0, s.migrated ?? 0, new Date().toISOString())
    .run();
}
