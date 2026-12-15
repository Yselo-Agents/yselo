import { connect } from 'cloudflare:sockets';
import { probeHost } from '../../core/tlsprobe.mjs';
import { InputError } from './scanner.js';

export const BOARD = [
  ['Exchanges', ['binance.com', 'coinbase.com', 'kraken.com', 'okx.com', 'bybit.com', 'robinhood.com', 'bitget.com', 'kucoin.com', 'gemini.com', 'crypto.com']],
  ['Wallets and onchain apps', ['metamask.io', 'phantom.com', 'ledger.com', 'trezor.io', 'uniswap.org', 'etherscan.io', 'opensea.io', 'ponsfamily.com']],
  ['Chains and RPC', ['rpc.mainnet.chain.robinhood.com', 'mainnet.base.org', 'api.mainnet-beta.solana.com', 'arb1.arbitrum.io', 'ethereum-rpc.publicnode.com']],
  ['Banks and payments', ['chase.com', 'bankofamerica.com', 'wellsfargo.com', 'paypal.com', 'stripe.com', 'revolut.com', 'wise.com', 'visa.com']],
  ['Developer infrastructure', ['github.com', 'gitlab.com', 'npmjs.com', 'registry.npmjs.org', 'pypi.org', 'api.openai.com', 'api.anthropic.com', 'amazon.com', 'microsoft.com', 'google.com']],
];
const BOARD_HOSTS = BOARD.flatMap(([, h]) => h);
const MAX_AGE = 3600e3;

export function normalizeHost(input) {
  const s = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/:443$/, '')
    .replace(/\.$/, '');
  if (!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(s)) throw new InputError('Enter a domain such as example.com.');
  if (/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|test|invalid)$/.test(s)) throw new InputError('Enter a public domain.');
  return s;
}

const open = async (host) => {
  const s = connect({ hostname: host, port: 443 });
  await s.opened;
  return s;
};

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS tls (host TEXT PRIMARY KEY, verdict TEXT NOT NULL, version TEXT, preferred TEXT, pq_accepted INTEGER, alert TEXT, ms INTEGER, at TEXT NOT NULL, via TEXT)').run();
}

const row = (r) => r && { host: r.host, verdict: r.verdict, version: r.version, preferred: r.preferred, pqAccepted: !!r.pq_accepted, alert: r.alert, ms: r.ms, via: r.via || 'probe', checkedAt: r.at };

// https://www.cloudflare.com/ips-v4
const CF_V4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22'];
const ip4 = (s) => s.split('.').reduce((a, b) => a * 256 + Number(b), 0);
const inCf = (ip) =>
  CF_V4.some((c) => {
    const [base, bits] = c.split('/');
    const size = 2 ** (32 - Number(bits));
    return Math.floor(ip4(ip) / size) === Math.floor(ip4(base) / size);
  });

/** Workers cannot open TCP sockets to Cloudflare addresses, so domains served by Cloudflare are identified by DNS. */
async function servedByCloudflare(host) {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`, { headers: { accept: 'application/dns-json' } });
  const ips = ((await r.json()).Answer || []).filter((a) => a.type === 1).map((a) => a.data);
  return ips.length > 0 && ips.every(inCf);
}

export async function probeAndStore(db, host) {
  let r;
  try {
    r = { ...(await probeHost(open, host)), via: 'probe' };
  } catch (e) {
    r = { host, verdict: 'failed', version: null, preferred: null, pqAccepted: false, alert: /timeout/.test(e.message) ? 'no answer within 6 seconds' : 'connection failed', ms: null, via: 'probe' };
    if (await servedByCloudflare(host).catch(() => false)) {
      r = { host, verdict: 'hybrid', version: 'TLS 1.3', preferred: 'X25519MLKEM768', pqAccepted: true, alert: null, ms: null, via: 'cloudflare' };
    }
  }
  const at = new Date().toISOString();
  await db
    .prepare('INSERT INTO tls (host, verdict, version, preferred, pq_accepted, alert, ms, at, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(host) DO UPDATE SET verdict = excluded.verdict, version = excluded.version, preferred = excluded.preferred, pq_accepted = excluded.pq_accepted, alert = excluded.alert, ms = excluded.ms, at = excluded.at, via = excluded.via')
    .bind(host, r.verdict, r.version, r.preferred, r.pqAccepted ? 1 : 0, r.alert, r.ms, at, r.via)
    .run();
  return { host, verdict: r.verdict, version: r.version, preferred: r.preferred, pqAccepted: r.pqAccepted, alert: r.alert, ms: r.ms, via: r.via, checkedAt: at };
}

/** Cached result if under an hour old, otherwise a fresh probe. `allowProbe()` gates fresh probes. */
export async function checkHost(db, input, { fresh = false, allowProbe = async () => true } = {}) {
  const host = normalizeHost(input);
  await ensure(db);
  const cached = row(await db.prepare('SELECT * FROM tls WHERE host = ?').bind(host).first());
  if (cached && !fresh && Date.now() - Date.parse(cached.checkedAt) < MAX_AGE) return cached;
  if (cached && !(await allowProbe())) return cached;
  if (!cached && !(await allowProbe())) throw new InputError('Check limit reached for this hour. Try again later.');
  return probeAndStore(db, host);
}

export async function boardRows(db) {
  await ensure(db);
  const { results } = await db.prepare(`SELECT * FROM tls WHERE host IN (${BOARD_HOSTS.map(() => '?').join(',')})`).bind(...BOARD_HOSTS).all();
  const by = Object.fromEntries(results.map((r) => [r.host, row(r)]));
  return BOARD.map(([group, hosts]) => [group, hosts.map((h) => by[h] || { host: h, verdict: null })]);
}

export async function recentChecks(db, n = 12) {
  await ensure(db);
  const { results } = await db.prepare(`SELECT * FROM tls WHERE host NOT IN (${BOARD_HOSTS.map(() => '?').join(',')}) ORDER BY at DESC LIMIT ?`).bind(...BOARD_HOSTS, n).all();
  return results.map(row);
}

/** Cron: re-probe the stalest board hosts. */
export async function refreshBoard(db, n = 12) {
  await ensure(db);
  const { results } = await db.prepare('SELECT host, at FROM tls').all();
  const seen = Object.fromEntries(results.map((r) => [r.host, r.at]));
  const stale = BOARD_HOSTS.filter((h) => !seen[h] || Date.now() - Date.parse(seen[h]) > MAX_AGE).sort((a, b) => (seen[a] || '').localeCompare(seen[b] || '')).slice(0, n);
  for (const h of stale) await probeAndStore(db, h);
  return stale.length;
}
