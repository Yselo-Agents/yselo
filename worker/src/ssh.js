import { connect } from 'cloudflare:sockets';
import { probeSsh } from '../../core/sshprobe.mjs';
import { InputError } from './scanner.js';

export const SSH_BOARD = [
  ['Git hosting', ['github.com', 'ssh.github.com:443', 'gitlab.com', 'bitbucket.org', 'ssh.dev.azure.com', 'codeberg.org', 'git.sr.ht', 'gitea.com', 'gitee.com', 'hf.co', 'source.developers.google.com:2022', 'git.code.sf.net']],
  ['Open source projects', ['git.launchpad.net', 'salsa.debian.org', 'ssh.gitlab.gnome.org', 'pagure.io']],
];
const BOARD_TARGETS = SSH_BOARD.flatMap(([, t]) => t);
const MAX_AGE = 3600e3;

/** Accepts host, host:port, user@host, git@host:owner/repo.git and ssh:// URLs. Returns `host` or `host:port`. */
export function normalizeSshTarget(input) {
  let s = String(input || '').trim().toLowerCase();
  let port = 22;
  const url = s.match(/^ssh:\/\/(?:[^@/]+@)?([^/:?#]+)(?::(\d+))?/);
  if (url) {
    s = url[1];
    if (url[2]) port = Number(url[2]);
  } else {
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].replace(/^[^@]+@/, '');
    const m = s.match(/^([^:]+):(\d+)$/);
    if (m) [s, port] = [m[1], Number(m[2])];
    else s = s.split(':')[0];
  }
  s = s.replace(/\.$/, '');
  if (!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(s)) throw new InputError('Enter a server such as github.com or git@example.com:2222.');
  if (/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|test|invalid)$/.test(s)) throw new InputError('Enter a public server.');
  if (!(port >= 1 && port <= 65535) || port === 25) throw new InputError('Enter a valid SSH port.');
  return port === 22 ? s : `${s}:${port}`;
}

const split = (target) => {
  const [host, port = '22'] = target.split(':');
  return [host, Number(port)];
};

const open = async (host, port) => {
  const s = connect({ hostname: host, port });
  await s.opened;
  return s;
};

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS ssh (target TEXT PRIMARY KEY, verdict TEXT NOT NULL, chosen TEXT, pq TEXT, kex TEXT, host_keys TEXT, banner TEXT, ms INTEGER, at TEXT NOT NULL, via TEXT)').run();
}

const list = (s) => {
  try {
    return s ? JSON.parse(s) : [];
  } catch {
    return [];
  }
};
const row = (r) => r && { target: r.target, verdict: r.verdict, chosen: r.chosen, pq: list(r.pq), kex: list(r.kex), hostKeys: list(r.host_keys), banner: r.banner, ms: r.ms, via: r.via || 'worker', checkedAt: r.at };

export async function probeAndStoreSsh(db, target) {
  const [host, port] = split(target);
  const at = new Date().toISOString();
  let r;
  try {
    r = await probeSsh(open, host, port);
  } catch (e) {
    const prev = await db.prepare('SELECT * FROM ssh WHERE target = ?').bind(target).first();
    if (prev) return row(prev);
    return { target, verdict: 'failed', chosen: null, pq: [], kex: [], hostKeys: [], banner: null, ms: null, error: /timeout/.test(e.message) ? 'no answer within 6 seconds' : e.message === 'not an SSH server' ? 'the port does not speak SSH' : 'connection failed', checkedAt: at };
  }
  await db
    .prepare('INSERT INTO ssh (target, verdict, chosen, pq, kex, host_keys, banner, ms, at, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(target) DO UPDATE SET verdict = excluded.verdict, chosen = excluded.chosen, pq = excluded.pq, kex = excluded.kex, host_keys = excluded.host_keys, banner = excluded.banner, ms = excluded.ms, at = excluded.at, via = excluded.via')
    .bind(target, r.verdict, r.chosen, JSON.stringify(r.pq), JSON.stringify(r.kex), JSON.stringify(r.hostKeys), r.banner.slice(0, 200), r.ms, at, 'worker')
    .run();
  return { target, verdict: r.verdict, chosen: r.chosen, pq: r.pq, kex: r.kex, hostKeys: r.hostKeys, banner: r.banner.slice(0, 200), ms: r.ms, via: 'worker', checkedAt: at };
}

/** Cached result if under an hour old, otherwise a fresh probe. `allowProbe()` gates fresh probes. */
export async function checkSsh(db, input, { fresh = false, allowProbe = async () => true } = {}) {
  const target = normalizeSshTarget(input);
  await ensure(db);
  const cached = row(await db.prepare('SELECT * FROM ssh WHERE target = ?').bind(target).first());
  if (cached && !fresh && Date.now() - Date.parse(cached.checkedAt) < MAX_AGE) return cached;
  if (cached && !(await allowProbe())) return cached;
  if (!cached && !(await allowProbe())) throw new InputError('Check limit reached for this hour. Try again later.');
  return probeAndStoreSsh(db, target);
}

export async function sshBadgeVerdict(db, input, { allowProbe, waitUntil }) {
  const target = normalizeSshTarget(input);
  await ensure(db);
  const cached = row(await db.prepare('SELECT * FROM ssh WHERE target = ?').bind(target).first());
  if (cached) {
    if (Date.now() - Date.parse(cached.checkedAt) > MAX_AGE) waitUntil(probeAndStoreSsh(db, target).catch(() => {}));
    return cached;
  }
  if (!(await allowProbe())) return null;
  return probeAndStoreSsh(db, target);
}

export async function sshBoardRows(db) {
  await ensure(db);
  const { results } = await db.prepare(`SELECT * FROM ssh WHERE target IN (${BOARD_TARGETS.map(() => '?').join(',')})`).bind(...BOARD_TARGETS).all();
  const by = Object.fromEntries(results.map((r) => [r.target, row(r)]));
  return SSH_BOARD.map(([group, targets]) => [group, targets.map((t) => by[t] || { target: t, verdict: null })]);
}

export async function recentSsh(db, n = 10) {
  await ensure(db);
  const { results } = await db.prepare(`SELECT * FROM ssh WHERE target NOT IN (${BOARD_TARGETS.map(() => '?').join(',')}) ORDER BY at DESC LIMIT ?`).bind(...BOARD_TARGETS, n).all();
  return results.map(row);
}

/** Cron: re-probe the stalest board servers. */
export async function refreshSshBoard(db, n = 8) {
  await ensure(db);
  const { results } = await db.prepare('SELECT target, at FROM ssh').all();
  const seen = Object.fromEntries(results.map((r) => [r.target, r.at]));
  const stale = BOARD_TARGETS.filter((t) => !seen[t] || Date.now() - Date.parse(seen[t]) > MAX_AGE).sort((a, b) => (seen[a] || '').localeCompare(seen[b] || '')).slice(0, n);
  await Promise.all(stale.map((t) => probeAndStoreSsh(db, t).catch(() => {})));
  return stale.length;
}
