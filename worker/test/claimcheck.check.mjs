// node worker/test/claimcheck.check.mjs
import assert from 'node:assert/strict';
import { claimChecks, repoOf } from '../../core/claimcheck.mjs';

const wallet = '0x19a0cAc832c96CaF290A254113961aE40a62D63D';
const fundedAt = Date.parse('2026-12-14T08:36:59Z');
const ids = (r) => r.checks.filter((c) => !c.ok).map((c) => c.id);

assert.equal(repoOf('git+https://github.com/openpgpjs/openpgpjs.git'), 'openpgpjs/openpgpjs');
assert.equal(repoOf('github:panva/jose'), null);
assert.equal(repoOf('https://github.com/panva/jose/tree/main'), 'panva/jose');

// Claim 0 on YseloBounties: a maintainer's pull request merged five months before the bounty.
const old = claimChecks({
  url: 'https://github.com/openpgpjs/openpgpjs/pull/2022',
  pr: { created_at: '2026-06-11T12:26:27Z', merged_at: '2026-07-10T12:36:50Z', state: 'closed', body: 'Implements ML-KEM-768+X25519 and ML-DSA-65+Ed25519.', user: { login: 'twiss' } },
  wallet,
  fundedAt,
  repo: 'openpgpjs/openpgpjs',
});
assert.equal(old.ok, false);
assert.deepEqual(ids(old), ['after', 'wallet']);

const good = claimChecks({
  url: 'https://github.com/OpenPGPjs/openpgpjs/pull/2100',
  pr: { created_at: '2026-12-20T10:00:00Z', merged_at: null, state: 'open', body: `Hybrid ECDH.\n\nYselo bounty wallet: ${wallet.toLowerCase()}`, user: { login: 'someone' } },
  wallet,
  fundedAt,
  repo: 'openpgpjs/openpgpjs',
});
assert.equal(good.ok, true, JSON.stringify(good.checks));

const elsewhere = claimChecks({ url: 'https://github.com/me/fork/pull/1', pr: { created_at: '2026-12-20T10:00:00Z', state: 'closed', merged_at: null, body: wallet }, wallet, fundedAt, repo: 'openpgpjs/openpgpjs' });
assert.deepEqual(ids(elsewhere), ['repo', 'state']);

console.log('claimcheck ok');
