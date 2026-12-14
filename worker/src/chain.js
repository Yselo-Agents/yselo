import { CONFIG } from './config.js';

const RPCS = [
  'https://rpc.mainnet.chain.robinhood.com',
  'https://robinhood-rpc.publicnode.com',
  'https://robinhood.drpc.org',
  'https://robinhood.rpc.blxrbdn.com',
];
const SEL = {
  bountyCount: '0x3e362c96',
  claimCount: '0x8da4d3c9',
  getBounty: '0xee8c4bbf',
  getClaim: '0x5aef2447',
  baseStake: '0x76e7e23b',
  totalPaid: '0xe7b0f666',
  totalFees: '0x13114a9d',
  totalSlashed: '0xa201bbdd',
  attester: '0x47b0c3b3',
  totalTokensBurned: '0xd157e301',
  totalEthSpentOnBurns: '0x9780c71b',
  runs: '0xb5b24fd4',
};
export const BOUNTY_STATUS = ['—', 'Open', 'Paid', 'Refunded'];
export const CLAIM_STATUS = ['—', 'In review', 'Merged', 'Rejected', 'Spam', 'Withdrawn'];
const SHOW = 50;
const TTL = 60_000;
let cache = null;

const word = (hex, i) => hex.slice(2 + i * 64, 2 + (i + 1) * 64);
const uint = (hex, i) => BigInt(`0x${word(hex, i) || '0'}`);
const addr = (hex, i) => `0x${word(hex, i).slice(24)}`;
const arg = (n) => BigInt(n).toString(16).padStart(64, '0');

async function batchVia(rpc, calls) {
  const res = await fetch(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(calls.map(([to, data], id) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to, data }, 'latest'] }))),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`rpc ${res.status}`);
  const out = await res.json();
  if (!Array.isArray(out)) throw new Error('rpc batch unsupported');
  const byId = new Map(out.map((r) => [r.id, r]));
  return calls.map((_, i) => {
    const r = byId.get(i);
    if (!r || r.error || !r.result) throw new Error(r?.error?.message || 'rpc error');
    return r.result;
  });
}

async function batch(calls) {
  if (!calls.length) return [];
  let last;
  for (const rpc of RPCS) {
    try { return await batchVia(rpc, calls); } catch (e) { last = e; }
  }
  throw last;
}

function decodeBounty(hex) {
  const len = Number(uint(hex, 6));
  const bytes = hex.slice(2 + 7 * 64, 2 + 7 * 64 + len * 2);
  const target = new TextDecoder().decode(Uint8Array.from(bytes.match(/../g) || [], (b) => parseInt(b, 16)));
  return { sponsor: addr(hex, 1), amount: uint(hex, 2), deadline: Number(uint(hex, 3)), status: Number(uint(hex, 4)), target };
}

function decodeClaim(hex) {
  return { bountyId: Number(uint(hex, 0)), solver: addr(hex, 1), stake: uint(hex, 2), openedAt: Number(uint(hex, 3)), status: Number(uint(hex, 4)) };
}

/** Live YseloBounties + YseloFeeBurner state, or null when the contracts are not configured. */
export async function bountyState() {
  const b = CONFIG.contracts.YseloBounties;
  const f = CONFIG.contracts.YseloFeeBurner;
  if (!b) return null;
  if (cache && Date.now() - cache.at < TTL) return cache.data;

  const head = [
    [b, SEL.bountyCount], [b, SEL.claimCount], [b, SEL.baseStake], [b, SEL.totalPaid],
    [b, SEL.totalFees], [b, SEL.totalSlashed], [b, SEL.attester],
  ];
  if (f) head.push([f, SEL.totalTokensBurned], [f, SEL.totalEthSpentOnBurns], [f, SEL.runs]);
  const r = await batch(head);
  const nb = Number(BigInt(r[0])), nc = Number(BigInt(r[1]));
  const bIds = Array.from({ length: Math.min(nb, SHOW) }, (_, i) => nb - 1 - i);
  const cIds = Array.from({ length: Math.min(nc, SHOW) }, (_, i) => nc - 1 - i);
  const rows = await batch([...bIds.map((i) => [b, SEL.getBounty + arg(i)]), ...cIds.map((i) => [b, SEL.getClaim + arg(i)])]);

  const data = {
    bountyCount: nb,
    claimCount: nc,
    baseStake: BigInt(r[2]),
    totalPaid: BigInt(r[3]),
    totalFees: BigInt(r[4]),
    totalSlashed: BigInt(r[5]),
    attester: `0x${r[6].slice(-40)}`,
    burned: f ? BigInt(r[7]) : null,
    burnEth: f ? BigInt(r[8]) : null,
    burnRuns: f ? Number(BigInt(r[9])) : null,
    bounties: bIds.map((id, i) => ({ id, ...decodeBounty(rows[i]) })),
    claims: cIds.map((id, i) => ({ id, ...decodeClaim(rows[bIds.length + i]) })),
  };
  cache = { at: Date.now(), data };
  return data;
}

export function fmtUnits(v, decimals = 18, places = 4) {
  if (v == null) return '—';
  const s = v.toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, -decimals);
  const frac = s.slice(-decimals, -decimals + places).replace(/0+$/, '');
  return `${BigInt(whole).toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}
