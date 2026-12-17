import { scanRepo, getScan } from './scanner.js';

export const WEB3_BOARD = [
  ['Wallets', [
    { repo: 'MetaMask/metamask-extension', name: 'MetaMask' },
    { repo: 'RabbyHub/Rabby', name: 'Rabby' },
    { repo: 'rainbow-me/rainbow', name: 'Rainbow' },
    { repo: 'coinbase/coinbase-wallet-sdk', name: 'Coinbase Wallet SDK' },
    { repo: 'LedgerHQ/ledger-live', name: 'Ledger Live' },
    { repo: 'trezor/trezor-suite', name: 'Trezor Suite' },
    { repo: 'safe-global/safe-wallet-monorepo', name: 'Safe{Wallet}' },
    { repo: 'argentlabs/argent-x', name: 'Argent X' },
    { repo: 'anza-xyz/wallet-adapter', name: 'Solana Wallet Adapter' },
  ]],
  ['SDKs and libraries', [
    { repo: 'ethers-io/ethers.js', name: 'ethers' },
    { repo: 'wevm/viem', name: 'viem' },
    { repo: 'wevm/wagmi', name: 'wagmi' },
    { repo: 'web3/web3.js', name: 'web3.js' },
    { repo: 'anza-xyz/kit', name: 'Solana Kit' },
    { repo: 'solana-foundation/solana-web3.js', name: 'Solana web3.js' },
    { repo: 'paulmillr/noble-curves', name: 'noble-curves' },
    { repo: 'cosmos/cosmjs', name: 'CosmJS' },
    { repo: 'MystenLabs/ts-sdks', name: 'Sui TS SDK' },
  ]],
  ['Nodes and rollups', [
    { repo: 'ethereum/go-ethereum', name: 'Geth' },
    { repo: 'paradigmxyz/reth', name: 'Reth' },
    { repo: 'erigontech/erigon', name: 'Erigon' },
    { repo: 'sigp/lighthouse', name: 'Lighthouse' },
    { repo: 'OffchainLabs/prysm', name: 'Prysm' },
    { repo: 'anza-xyz/agave', name: 'Agave (Solana)' },
    { repo: 'OffchainLabs/nitro', name: 'Arbitrum Nitro' },
    { repo: 'ethereum-optimism/optimism', name: 'OP Stack' },
  ]],
  ['Contracts and DeFi', [
    { repo: 'OpenZeppelin/openzeppelin-contracts', name: 'OpenZeppelin Contracts' },
    { repo: 'safe-global/safe-smart-account', name: 'Safe Smart Account' },
    { repo: 'Uniswap/interface', name: 'Uniswap interface' },
    { repo: 'aave-dao/aave-v3-origin', name: 'Aave v3' },
    { repo: 'eth-infinitism/account-abstraction', name: 'ERC-4337' },
  ]],
];
const BOARD_REPOS = WEB3_BOARD.flatMap(([, r]) => r.map((x) => x.repo));
const MAX_AGE = 20 * 3600e3;

async function ensure(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS web3 (repo TEXT PRIMARY KEY, score INTEGER, prev_score INTEGER, changed_at TEXT, classical INTEGER, pq INTEGER, files INTEGER, truncated INTEGER, findings TEXT, scan_id TEXT, at TEXT NOT NULL)').run();
}

const list = (s) => {
  try {
    return s ? JSON.parse(s) : [];
  } catch {
    return [];
  }
};

async function rescan(db, repo) {
  const id = await scanRepo(db, repo);
  const r = await getScan(db, id);
  if (!r) return;
  const at = new Date().toISOString();
  const prev = await db.prepare('SELECT score, prev_score, changed_at FROM web3 WHERE repo = ?').bind(repo).first();
  const moved = prev && prev.score !== r.score;
  await db
    .prepare('INSERT OR REPLACE INTO web3 (repo, score, prev_score, changed_at, classical, pq, files, truncated, findings, scan_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(repo, r.score, moved ? prev.score : prev?.prev_score ?? null, moved ? at : prev?.changed_at ?? null, r.classical, r.pq, r.files, r.truncated ? 1 : 0, JSON.stringify(r.findings.map((f) => ({ rule: f.rule, family: f.family, count: f.count }))), id, at)
    .run();
}

/** Cron: rescan the stalest board repositories; each one about once a day. */
export async function refreshWeb3Board(db, n = 2) {
  await ensure(db);
  const { results } = await db.prepare('SELECT repo, at FROM web3').all();
  const seen = Object.fromEntries(results.map((r) => [r.repo, r.at]));
  const missing = BOARD_REPOS.filter((r) => !seen[r]).length;
  const stale = BOARD_REPOS.filter((r) => !seen[r] || Date.now() - Date.parse(seen[r]) > MAX_AGE)
    .sort((a, b) => (seen[a] || '').localeCompare(seen[b] || ''))
    .slice(0, missing ? Math.max(n, 4) : n);
  for (const repo of stale) {
    try {
      await rescan(db, repo);
    } catch {
      if (seen[repo]) await db.prepare('UPDATE web3 SET at = ? WHERE repo = ?').bind(new Date().toISOString(), repo).run();
    }
  }
  return stale.length;
}

export async function web3BoardRows(db) {
  await ensure(db);
  const { results } = await db.prepare(`SELECT * FROM web3 WHERE repo IN (${BOARD_REPOS.map(() => '?').join(',')})`).bind(...BOARD_REPOS).all();
  const by = Object.fromEntries(results.map((r) => [r.repo, { ...r, truncated: !!r.truncated, findings: list(r.findings) }]));
  return WEB3_BOARD.map(([group, items]) => [group, items.map((x) => ({ ...x, ...(by[x.repo] || {}) }))]);
}
