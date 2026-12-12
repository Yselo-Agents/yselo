#!/usr/bin/env node
// Builds the daily Readiness Index snapshot: node crawler/build-index.mjs [--target 1000] [--out data]
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanTarball } from '../core/scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const TARGET = Number(opt('target', 1000));
const OUT = join(here, '..', opt('out', 'data'));
const CONCURRENCY = Number(opt('concurrency', 10));

const KEYWORDS = [
  'jwt', 'jsonwebtoken', 'jose', 'jws', 'jwk', 'jwe', 'oauth', 'oauth2', 'openid', 'oidc', 'saml', 'webauthn', 'passkey', 'fido2',
  'crypto', 'cryptography', 'signature', 'signing', 'sign', 'verify', 'ecdsa', 'rsa', 'ed25519', 'secp256k1', 'elliptic', 'curve25519',
  'x25519', 'ecdh', 'pki', 'x509', 'certificate', 'tls', 'ssl', 'ssh', 'pgp', 'openpgp', 'cose', 'did', 'verifiable-credentials',
  'ethereum', 'web3', 'wallet', 'evm', 'eip712', 'eip-712', 'siwe', 'permit', 'erc20', 'solana', 'bitcoin', 'bip32', 'bip39', 'hdwallet',
  'multisig', 'account-abstraction', 'erc4337', 'cosmos', 'polkadot', 'starknet', 'aptos', 'sui', 'tron', 'ton', 'blockchain',
  'encryption', 'encrypt', 'hmac', 'keypair', 'keystore', 'kms', 'vault', 'post-quantum', 'pqc', 'ml-kem', 'ml-dsa', 'kyber', 'dilithium',
  'auth', 'authentication', 'session', 'token', 'cookie-signature', 'csrf', 'acme', 'letsencrypt', 'https', 'mtls', 'grpc', 'nostr',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'yselo-index/1.0 (+https://yselo.com)' } });
      if (r.status === 429 || r.status >= 500) { await sleep(1500 * (i + 1)); continue; }
      if (!r.ok) return null;
      return await r.json();
    } catch { await sleep(1000 * (i + 1)); }
  }
  return null;
}

async function collectCandidates() {
  const byName = new Map();
  for (const kw of KEYWORDS) {
    for (let from = 0; from < 500; from += 250) {
      const j = await getJson(`https://registry.npmjs.org/-/v1/search?text=keywords:${encodeURIComponent(kw)}&size=250&from=${from}&popularity=1.0`);
      const objs = j?.objects || [];
      for (const o of objs) {
        const p = o.package;
        if (!p?.name || p.name.startsWith('@types/')) continue;
        const weekly = o.downloads?.weekly ?? 0;
        const prev = byName.get(p.name);
        if (!prev || weekly > prev.weekly) {
          byName.set(p.name, {
            name: p.name,
            version: p.version,
            weekly,
            dependents: Number(o.dependents) || 0,
            description: (p.description || '').slice(0, 200),
            repository: p.links?.repository || '',
          });
        }
      }
      if (objs.length < 250) break;
    }
    process.stdout.write(`\rcandidates ${byName.size} (${kw})          `);
  }
  process.stdout.write('\n');
  return [...byName.values()].sort((a, b) => b.weekly - a.weekly);
}

async function scanOne(c) {
  const meta = await getJson(`https://registry.npmjs.org/${c.name.replace('/', '%2f')}/${encodeURIComponent(c.version)}`);
  if (!meta?.dist?.tarball) return null;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(meta.dist.tarball);
      if (!res.ok) throw new Error(`tarball ${res.status}`);
      const r = await scanTarball(res.body, { maxBytes: 150 * 1024 * 1024 });
      return {
        ...c,
        deps: Object.keys(meta.dependencies || {}),
        score: r.score,
        classical: r.classical,
        pq: r.pq,
        worst: r.worst,
        files: r.files,
        findings: r.findings,
      };
    } catch (e) {
      if (i === 2) return { ...c, error: String(e.message || e) };
      await sleep(1000);
    }
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);
  const candidates = await collectCandidates();
  console.log(`scanning top candidates until ${TARGET} packages have signing or key-exchange code`);

  const kept = [];
  const skipped = { noFindings: 0, errors: 0 };
  let next = 0;
  let scanned = 0;

  async function worker() {
    while (kept.length < TARGET && next < candidates.length) {
      const c = candidates[next++];
      const r = await scanOne(c);
      scanned++;
      if (!r || r.error) skipped.errors++;
      else if (r.score === null) skipped.noFindings++;
      else kept.push(r);
      if (scanned % 20 === 0) process.stdout.write(`\rscanned ${scanned}  kept ${kept.length}  no-findings ${skipped.noFindings}  errors ${skipped.errors}   `);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  process.stdout.write('\n');

  const packages = kept.sort((a, b) => b.weekly - a.weekly).slice(0, TARGET);
  const names = new Set(packages.map((p) => p.name));
  const dependents = new Map();
  for (const p of packages) {
    for (const d of p.deps) if (names.has(d)) {
      if (!dependents.has(d)) dependents.set(d, []);
      dependents.get(d).push(p.name);
    }
  }
  packages.forEach((p, i) => {
    p.rank = i + 1;
    p.indexDeps = p.deps.filter((d) => names.has(d));
    p.indexDependents = dependents.get(p.name) || [];
    delete p.deps;
  });

  const scores = packages.map((p) => p.score).sort((a, b) => a - b);
  const snapshot = {
    date,
    generatedAt: new Date().toISOString(),
    ecosystem: 'npm',
    universe: 'npm packages found through signing, key-exchange, auth and web3 keywords, ranked by weekly downloads',
    candidates: candidates.length,
    scanned,
    skipped,
    count: packages.length,
    median: scores[Math.floor(scores.length / 2)],
    packages,
  };
  const file = join(OUT, `snapshot-${date}.json`);
  writeFileSync(file, JSON.stringify(snapshot));
  console.log(`wrote ${file}: ${packages.length} packages, median ${snapshot.median}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
