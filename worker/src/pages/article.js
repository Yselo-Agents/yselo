import { CONFIG } from '../config.js';
import { page } from '../layout.js';
import { liveStats, medianScore } from '../db.js';
import { bountyState, fmtUnits } from '../chain.js';
import { esc, fmtDate, fmtInt, pkgPath } from '../lib.js';
import { ruleTitle } from '../components.js';

const PUBLISHED = '2026-12-14';

function targetCell(t) {
  const m = /^npm:((?:@[^/#\s]+\/)?[^#\s]+)(?:#(.+))?$/.exec(t);
  if (!m) return esc(t);
  const rule = m[2] ? ruleTitle(m[2]) : '';
  return `<a href="${pkgPath(m[1])}">${esc(m[1])}</a>${rule ? `, ${esc(rule)}` : ''}`;
}

export async function articlePage(env) {
  const [stats, median] = await Promise.all([liveStats(env.DB), medianScore(env.DB)]);
  let bounties = null;
  try { bounties = await bountyState(); } catch { bounties = null; }
  const open = (bounties?.bounties || []).filter((b) => b.status === 1);
  const openEth = open.reduce((a, b) => a + b.amount, 0n);
  const bountyList = open.length
    ? `<ul>${open.map((b) => `<li>${targetCell(b.target)}: ${fmtUnits(b.amount)} ETH, open until ${fmtDate(new Date(b.deadline * 1000).toISOString())}.</li>`).join('')}</ul>`
    : '';
  const bountiesAddr = CONFIG.contracts.YseloBounties;
  const burnerAddr = CONFIG.contracts.YseloFeeBurner;
  const contractLink = (addr, label) =>
    addr ? `<a href="${CONFIG.explorer}/address/${esc(addr)}" rel="noopener">${label}</a>` : label;

  const body = `
<article class="wrap prose">
  <p class="plate-no">Article · ${fmtDate(PUBLISHED)}</p>
  <h1>The cryptography open source still ships.</h1>
  <p class="lede">A large quantum computer breaks the signatures, the key exchange and the certificates that most software uses. Traffic recorded today can be decrypted later, and signatures can be forged. The code that does this work sits in a few hundred npm packages, and almost every application depends on one of them.</p>
  <p>Yselo reads that code, scores each package from 0 to 100, and publishes the result. On ${fmtDate(PUBLISHED)} the index holds ${fmtInt(stats.count)} packages that sign, verify or exchange keys. The median score is ${median}. ${fmtInt(stats.ready)} score 80 or above. ${fmtInt(stats.exposed)} score under 20. ${fmtInt(stats.with_pq)} contain post-quantum code. Every figure on this site is that index, and every number here can be opened.</p>

  <h2>What the scanner looks for</h2>
  <p>Six families, applied to JavaScript, TypeScript, Go, Python, Rust and Solidity in the published tarball. Tests, examples and documentation are skipped.</p>
  <p><strong>Key exchange.</strong> ECDH, X25519 and RSA encryption. A recording made now stays readable once the machine exists, so these weigh the most.</p>
  <p><strong>Signatures.</strong> ECDSA, RSA and Ed25519, in Node, in the browser, and in Go and Python.</p>
  <p><strong>JWT.</strong> The ES256, RS256 and EdDSA algorithms in token libraries.</p>
  <p><strong>Certificates.</strong> P-256 keys.</p>
  <p><strong>Web3 signing.</strong> <code>ecrecover</code>, EIP-712 typed data and permit flows.</p>
  <p><strong>Post-quantum code.</strong> ML-DSA, ML-KEM, SLH-DSA and Falcon. These raise the score.</p>
  <p>A match is a reference to the primitive in shipped code. It shows that the package can use it. The rules are listed on <a href="/docs#rules">Docs</a>, and the file selection is on <a href="/methodology">Methodology</a>.</p>

  <h2>The score</h2>
  <p>Each classical match carries a weight: critical 4, high 3, medium 2. Each post-quantum match weighs 3. The classical weight lowers the score on a log scale, so the first findings move it and the hundredth barely does. Post-quantum usage pulls the score back toward 100 in proportion to its share of the weight.</p>
  <p>80 to 100 is ready. 50 to 79 is partial. 20 to 49 is heavy. Below 20 is exposed. The formula and the curve are on <a href="/methodology">Methodology</a>.</p>
  <p>A package page gives the file and line of each finding, the migration path for that primitive, and a badge for a README:</p>
  <pre><code>[![Yselo](https://yselo.com/badge/npm/jsonwebtoken.svg)](https://yselo.com/p/npm/jsonwebtoken)</code></pre>

  <h2>One stripe per package</h2>
  <p>The index is drawn as a field. One vertical stripe per package, ordered by weekly downloads, darker where the classical weight is higher. Hovering a stripe names the package. Clicking it opens the page. The field is the first thing on the <a href="/">home page</a>, and the table behind it is the <a href="/index">index</a>, with filters and a CSV.</p>
  <p>Paste a public repository on <a href="/scan">Scan</a> and it is read the same way, then drawn into the field as an orange stripe, next to the packages it depends on. Uploading a <code>package-lock.json</code>, <code>pnpm-lock.yaml</code> or <code>yarn.lock</code> matches the dependencies against the index and returns the ones that score lowest, with a CycloneDX CBOM.</p>
  <p>The same rules run on your own machine. Nothing from a local scan is uploaded.</p>
  <pre><code>npx yselo-cli
npx yselo-cli --min-score 50 --sarif yselo.sarif</code></pre>
  <p>The GitHub Action is <code>Yselo-Agents/yselo@v0</code>. It writes the score into the job summary and can upload the SARIF file to code scanning. Source and tests: <a href="${esc(CONFIG.links.github)}" rel="noopener">github.com/Yselo-Agents/yselo</a>. The package is <a href="${esc(CONFIG.links.npm)}" rel="noopener">yselo-cli</a>, and it has no dependencies.</p>

  <h2>Where a fix has the most reach</h2>
  <p>Packages scoring under 80 are ranked by classical call sites, distance from a full score and weekly downloads. The ranking is <a href="/bounties">Fix targets</a>. A change near the top of that list moves every application that depends on the package.</p>
  ${open.length ? `<p>${fmtInt(open.length)} bounties are open, ${fmtUnits(openEth)} ETH in total, held by ${contractLink(bountiesAddr, 'YseloBounties')} on Robinhood Chain. The contract is verified on <a href="https://repo.sourcify.dev/${CONFIG.chainId}/${esc(bountiesAddr)}" rel="noopener">Sourcify</a>.</p>${bountyList}` : `<p>Bounties are held by ${contractLink(bountiesAddr, 'YseloBounties')} and listed on <a href="/bounties">Fix targets</a>.</p>`}
  <p>A sponsor locks ETH against one finding. A solver stakes ${bounties ? fmtUnits(bounties.baseStake, 18, 0) : '25,000'} $YSELO, links a pull request, and the attester records a verdict read from GitHub, with the URL it came from.</p>
  <p>Merged, the solver receives the bounty minus 5 percent and the stake back. Each merged fix lowers the next stake by 10 percent, down to a quarter of the base. Rejected, the stake comes back and the bounty stays open. Marked spam, the stake is sent to 0x…dEaD and the next stake is 50 percent higher.</p>
  <p>A claim left for 30 days can be withdrawn by the solver. After the deadline, ETH that was never paid returns to the sponsor. The 5 percent and the creator fees go to ${contractLink(burnerAddr, 'YseloFeeBurner')}. Once an hour anyone can call <code>run()</code>: 30 percent buys $YSELO in its pool and burns it. Both contracts and the current bounties are on the <a href="/token">token page</a>.</p>
</article>`;

  return page({
    title: 'The cryptography open source still ships',
    description: `Yselo scores ${fmtInt(stats.count)} npm packages for the cryptography a quantum computer breaks. Median readiness ${median} of 100.`,
    path: '/article',
    active: '/article',
    body,
    jsonld: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'The cryptography open source still ships',
      datePublished: PUBLISHED,
      dateModified: PUBLISHED,
      author: { '@type': 'Organization', name: 'Yselo', url: 'https://yselo.com' },
      publisher: { '@type': 'Organization', name: 'Yselo', url: 'https://yselo.com' },
      mainEntityOfPage: 'https://yselo.com/article',
    },
  });
}
