import { RULES, FAMILIES, SEVERITY_WEIGHT } from '../../../core/rules.mjs';
import { CONFIG, isLaunched } from '../config.js';
import { page } from '../layout.js';
import { caption, pager, ruleTitle, scoreChip, SEV_LABEL } from '../components.js';
import { BANDS, fixTargets, liveStats } from '../db.js';
import { esc, fmtCompact, fmtDate, fmtInt, pkgPath, stripSvg } from '../lib.js';
import { bountyState, fmtUnits, BOUNTY_STATUS, CLAIM_STATUS } from '../chain.js';
import { repoOf } from '../../../core/claimcheck.mjs';

// yselo-cli with the `mcp` subcommand is on npm.
const CLI_MCP = true;

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const addrLink = (a) => `<a class="mono" href="${CONFIG.explorer}/address/${esc(a)}" rel="noopener">${short(esc(a))}</a>`;

function bountyTarget(t) {
  const m = /^npm:((?:@[^/#\s]+\/)?[^#\s]+)(?:#(.+))?$/.exec(t);
  if (!m) return esc(t);
  return `<a href="${pkgPath(m[1])}">${esc(m[1])}</a>${m[2] ? ` <span class="muted">${esc(ruleTitle(m[2]))}</span>` : ''}`;
}

function targetLabel(t) {
  const m = /^npm:(.+)#(.+)$/.exec(t);
  return m ? `${m[1]} · ${ruleTitle(m[2])}` : t;
}

async function repos(db, targets) {
  const names = [...new Set(targets.map((t) => /^npm:(.+)#/.exec(t)?.[1]).filter(Boolean))];
  if (!names.length) return {};
  const { results } = await db.prepare(`SELECT name, repository FROM packages WHERE name IN (${names.map(() => '?').join(',')})`).bind(...names).all();
  return Object.fromEntries(results.map((r) => [`npm:${r.name}`, repoOf(r.repository)]));
}
const repoFor = (map, target) => map[target.split('#')[0]] || '';

export const CLAIM_RULES = `<ol class="plain claim-rules">
    <li>The pull request is in the repository of the package named in the bounty.</li>
    <li>It was opened after the bounty was funded.</li>
    <li>Its description contains the claiming wallet address. Only the author and the maintainers can edit a pull request, so this ties the wallet to the work.</li>
    <li>It is merged by the maintainers and removes the finding.</li>
  </ol>`;

async function bountyBoard(db) {
  let s;
  try { s = await bountyState(); } catch { return ''; }
  if (!s) return '';
  const repoMap = await repos(db, s.bounties.map((b) => b.target));
  const bountyRepo = (id) => repoFor(repoMap, s.bounties.find((b) => b.id === id)?.target || '');
  const addr = CONFIG.contracts.YseloBounties;
  const open = s.bounties.filter((b) => b.status === 1);
  const now = Date.now() / 1000;
  const claimable = (b) => b.status === 1 && b.deadline >= now;
  const bountyRows = s.bounties
    .map((b) => `<tr><td class="mono">${b.id}</td><td>${bountyTarget(b.target)}</td><td class="num">${fmtUnits(b.amount)} ETH</td><td>${fmtDate(new Date(b.deadline * 1000).toISOString())}</td><td>${BOUNTY_STATUS[b.status]}</td><td>${claimable(b) ? `<button class="btn btn-sm" type="button" data-claim="${b.id}" data-repo="${esc(repoFor(repoMap, b.target))}" data-label="${esc(targetLabel(b.target))} · ${fmtUnits(b.amount)} ETH">Claim</button>` : ''}</td></tr>`)
    .join('');
  const claimRows = s.claims
    .map((c) => `<tr data-claim-row="${c.id}" data-bounty="${c.bountyId}" data-solver="${esc(c.solver)}" data-repo="${esc(bountyRepo(c.bountyId))}"><td class="mono">${c.id}</td><td class="mono">${c.bountyId}</td><td>${addrLink(c.solver)}</td><td data-pr>—</td><td data-rules><span class="muted">—</span></td><td class="num">${fmtUnits(c.stake, 18, 0)}</td><td>${CLAIM_STATUS[c.status]}</td></tr>`)
    .join('');
  return `
<section class="wrap block" id="bounties">
  <h2 class="h2">Bounties</h2>
  <p class="lede">Sponsors lock ETH in <a href="${CONFIG.explorer}/address/${esc(addr)}" rel="noopener">YseloBounties</a> against a fix in a package from the list below. A solver stakes $${CONFIG.ticker} to claim it and links the pull request. A merged fix pays the bounty and returns the stake; spam sends the stake to 0x…dEaD.</p>
  <dl class="facts">
    <div><dt>Open</dt><dd>${fmtInt(open.length)}</dd></div>
    <div><dt>Paid to solvers</dt><dd>${fmtUnits(s.totalPaid)} ETH</dd></div>
    <div><dt>Claim stake</dt><dd>${fmtUnits(s.baseStake, 18, 0)} $${CONFIG.ticker}</dd></div>
    <div><dt>Stake burned for spam</dt><dd>${fmtUnits(s.totalSlashed, 18, 0)}</dd></div>
  </dl>
  ${s.bounties.length ? `<table class="pkgs"><thead><tr><th>#</th><th>Target</th><th class="num">Bounty</th><th>Deadline</th><th>Status</th><th><span class="sr-only">Action</span></th></tr></thead><tbody>${bountyRows}</tbody></table>` : '<p class="muted">The first bounties are being funded.</p>'}
  <h3 class="h3">What a claim needs</h3>
  ${CLAIM_RULES}
  <p class="small muted">The Claim button checks the first three on GitHub before anything is signed. A claim that fails them is marked rejected and the stake comes back. A fabricated pull request, such as an unrelated change in the solver's own repository presented as the fix, is marked spam and its stake goes to 0x…dEaD.</p>
  ${s.claims.length ? `<h3 class="h3">Claims</h3><table class="pkgs"><thead><tr><th>#</th><th>Bounty</th><th>Solver</th><th>Pull request</th><th>Rules</th><th class="num">Stake</th><th>Verdict</th></tr></thead><tbody>${claimRows}</tbody></table>` : ''}
  <p class="small muted">Claim asks for the pull request URL, then your wallet signs two transactions on ${CONFIG.chainName}: approve the stake, then claim. To fund a new bounty, open any package below and press Fund a fix under the finding. Each merged fix lowers your next stake by 10%, down to 25% of the base. Verdicts are recorded by the attester ${addrLink(s.attester)} with the GitHub URL they were read from.</p>
</section>`;
}

export async function targetsPage(env, url) {
  const pageNo = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const per = 40;
  const [{ total, rows }, board] = await Promise.all([fixTargets(env.DB, per, (pageNo - 1) * per), pageNo === 1 ? bountyBoard(env.DB) : '']);
  const list = rows
    .map(
      (t, i) => `<li>
  <span class="n">${String((pageNo - 1) * per + i + 1).padStart(3, '0')}</span>
  <a class="pkg" href="${pkgPath(t.name)}">${esc(t.name)}</a>
  <span class="worst">${esc(ruleTitle(t.worst))}</span>
  <span class="dl">${fmtCompact(t.weekly)}/wk</span>
  <span class="dl">${t.classical} sites</span>
  ${scoreChip(t.score)}
</li>`
    )
    .join('');
  const body = `
<section class="wrap page-head">
  <p class="plate-no">Fix targets</p>
  <h1>Where one fix moves the most code.</h1>
  <p class="lede">Every indexed package scoring under 80, ranked by weighted classical call sites, distance from a full score and weekly downloads. Open a package for exact files, lines and the migration path for each finding.</p>
</section>
${board}
<section class="wrap block">
  <figure>
    <ol class="ruled targets">${list}</ol>
    ${caption(1, `${fmtInt(total)} fix targets. Rank = classical sites × (1 − score/100) × (1 + log₁₀ weekly downloads).`)}
  </figure>
  ${pager('/bounties', pageNo, total, per)}
</section>
<section class="wrap block lifecycle">
  <h2 class="h2">From finding to merged fix</h2>
  <ol class="stations">
    <li><span>01</span><h3>Finding</h3><p>The scanner records the file, line, primitive and migration path.</p></li>
    <li><span>02</span><h3>Maintainer opt-in</h3><p>Work starts on an issue the maintainer has accepted. Nothing is sent cold.</p></li>
    <li><span>03</span><h3>Pull request</h3><p>A hybrid change, small enough to review in one sitting.</p></li>
    <li><span>04</span><h3>CI proof</h3><p>Round-trip and backward-compatibility tests run in the project's own CI.</p></li>
    <li><span>05</span><h3>Merged</h3><p>The next rescan raises the package score and every dependent's.</p></li>
  </ol>
</section>`;
  return page({
    title: 'Fix targets',
    description: `${fmtInt(total)} npm packages ranked by how much classical cryptography a single fix would remove from the ecosystem.`,
    path: '/bounties',
    active: '/bounties',
    body,
    scripts: board ? ['/bounty.js?v=3'] : [],
  });
}

async function tokenUse() {
  const b = CONFIG.contracts.YseloBounties;
  if (!b) return '';
  let s = null;
  try { s = await bountyState(); } catch {}
  return `
<section class="wrap block">
  <h2 class="h2">What $${CONFIG.ticker} does</h2>
  <ol class="stations">
    <li><span>01</span><h3>Stake to claim</h3><p>Claiming a fix bounty locks ${s ? fmtUnits(s.baseStake, 18, 0) : 'a fixed amount of'} $${CONFIG.ticker} in <a href="${CONFIG.explorer}/address/${esc(b)}" rel="noopener">YseloBounties</a> until the pull request gets a verdict.</p></li>
    <li><span>02</span><h3>Merged pays</h3><p>The solver receives the sponsor's ETH and the stake back. Each merged fix lowers the next stake by 10%, down to 25%.</p></li>
    <li><span>03</span><h3>Spam burns</h3><p>A pull request marked spam sends its stake to 0x…dEaD, and that solver's next stake is 50% higher.</p></li>
  </ol>
  ${s ? `<dl class="facts"><div><dt>Burned for spam</dt><dd>${fmtUnits(s.totalSlashed, 18, 0)}</dd></div></dl>` : ''}
</section>`;
}

export async function tokenPage() {
  const launched = isLaunched();
  const contracts = Object.entries(CONFIG.contracts);
  const use = await tokenUse();
  const body = `
<section class="wrap page-head">
  <p class="plate-no">Token</p>
  <h1>$${CONFIG.ticker}</h1>
  <p class="lede">The Yselo network token on ${CONFIG.chainName} (chain ${CONFIG.chainId}).</p>
</section>
<section class="wrap block">
  <table class="kv">
    <tbody>
      <tr><th scope="row">Contract</th><td><code class="ca" data-ca="${CONFIG.ca}">${CONFIG.ca}</code> <button class="copy" type="button" data-copy="${CONFIG.ca}">Copy</button></td></tr>
      <tr><th scope="row">Chain</th><td>${CONFIG.chainName} · ${CONFIG.chainId}</td></tr>
      <tr><th scope="row">Explorer</th><td><a href="${CONFIG.explorer}/token/${CONFIG.ca}" rel="noopener">${CONFIG.explorer.replace('https://', '')}</a></td></tr>
      <tr><th scope="row">Market</th><td><a href="${CONFIG.pons}" rel="noopener">Pons</a></td></tr>
      ${CONFIG.links.x ? `<tr><th scope="row">X</th><td><a href="${esc(CONFIG.links.x)}" rel="noopener">@${esc(CONFIG.links.x.split('/').pop())}</a></td></tr>` : ''}
      ${contracts.map(([name, addr]) => `<tr><th scope="row">${esc(name)}</th><td><a href="${CONFIG.explorer}/address/${esc(addr)}" rel="noopener"><code>${esc(addr)}</code></a> · <a href="https://repo.sourcify.dev/${CONFIG.chainId}/${esc(addr)}" rel="noopener">Sourcify</a></td></tr>`).join('')}
    </tbody>
  </table>
  ${launched ? '' : '<p class="muted small">Address appears here at launch.</p>'}
</section>${use}`;
  return page({ title: 'Token', description: `$${CONFIG.ticker} on ${CONFIG.chainName}.`, path: '/token', active: '/token', body });
}

export async function docsPage(env) {
  const stats = await liveStats(env.DB);
  const ruleRows = RULES.map(
    (r) => `<tr><td class="mono">${r.id}</td><td>${esc(r.title)}</td><td>${esc(FAMILIES[r.family])}</td><td>${SEV_LABEL[r.severity]}</td></tr>`
  ).join('');
  const ep = (method, path, desc, example) =>
    `<div class="endpoint"><p><span class="method">${method}</span> <code>${esc(path)}</code></p><p>${desc}</p>${example ? `<pre><code>${esc(example)}</code></pre>` : ''}</div>`;
  const npm = CONFIG.links.npm;
  const gh = CONFIG.links.github;
  const body = `
<div class="wrap docs">
  <aside class="docs-nav" aria-label="Docs">
    <a href="#start">Quick start</a>
    ${npm ? '<a href="#cli">CLI</a>' : ''}
    ${gh ? '<a href="#action">GitHub Action</a>' : ''}
    <a href="#mcp">MCP server</a>
    <a href="#api">HTTP API</a>
    <a href="#badge">README badge</a>
    <a href="#rules">Rules reference</a>
    <a href="#score">Score</a>
  </aside>
  <article class="docs-body">
    <p class="plate-no">Docs</p>
    <h1>Using Yselo</h1>
    <section id="start">
      <h2>Quick start</h2>
      <p>Paste a public GitHub repository on <a href="/scan">Scan</a>, or upload a lockfile to match your dependencies against the ${fmtInt(stats.count)}-package index. Every report has a permanent URL and a JSON and CycloneDX CBOM export.</p>
    </section>
    ${npm ? `<section id="cli"><h2>CLI</h2>
      <p>Local scans run on your machine with the same rules as the index; nothing is uploaded. <a href="${esc(npm)}" rel="noopener">yselo-cli on npm</a>, no dependencies.</p>
      <pre><code>npx yselo-cli                         # current directory
npx yselo-cli ./packages/auth
npx yselo-cli panva/jose              # public GitHub repo, report on yselo.com
npx yselo-cli --lockfile package-lock.json
npx yselo-cli --min-score 50 --sarif yselo.sarif   # CI: exit 1 below 50</code></pre>
    </section>` : ''}
    ${gh ? `<section id="action"><h2>GitHub Action</h2>
      <pre><code>on: [push, pull_request]
permissions:
  contents: read
  pull-requests: write     # for the pull request comment
jobs:
  yselo:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Yselo-Agents/yselo@v0
        with:
          min-score: 50          # fail the job below this score
          upload-sarif: true     # findings in the Security tab</code></pre>
      <p>On a pull request the step keeps one comment up to date: the readiness score before and after, every classical signature, key exchange, JWT or certificate the change adds with a link to the line and its migration path, and what it removes. A pull request that changes no cryptography gets no comment. Set <code>comment: false</code> to turn it off. Pull requests from forks get a read-only token, so the same report goes to the job summary.</p>
      <p>The step also writes the score to the job summary and exposes it as <code>steps.&lt;id&gt;.outputs.score</code>. Source: <a href="${esc(gh)}" rel="noopener">${esc(gh.replace('https://', ''))}</a>.</p>
    </section>` : ''}
    <section id="mcp"><h2>MCP server for AI agents</h2>
      <p>Cursor, Claude Code, VS Code and any other MCP client can call Yselo directly. Ask the agent to check a repository, a package or the project's lockfile for quantum-vulnerable cryptography, and it gets every finding with file, line and migration path.</p>
      <p><a class="btn btn-sm" href="cursor://anysphere.cursor-deeplink/mcp/install?name=yselo&amp;config=${btoa(JSON.stringify({ url: 'https://yselo.com/mcp' }))}">Add to Cursor</a></p>
      <pre><code>// .cursor/mcp.json, .vscode/mcp.json ("servers") or any MCP client
{ "mcpServers": { "yselo": { "url": "https://yselo.com/mcp" } } }

# Claude Code
claude mcp add --transport http yselo https://yselo.com/mcp</code></pre>
      ${CLI_MCP ? `<p>For code that is not on GitHub, run the server locally. <code>scan_directory</code> reads files on your machine and uploads nothing.</p>
      <pre><code>{ "mcpServers": { "yselo": { "command": "npx", "args": ["-y", "yselo-cli", "mcp"] } } }</code></pre>` : ''}
      <table class="kv"><tbody>
        <tr><th scope="row"><code>scan_repo</code></th><td>Score and findings for a public GitHub repository.</td></tr>
        <tr><th scope="row"><code>check_package</code></th><td>One npm package from the index, with open bounties.</td></tr>
        <tr><th scope="row"><code>check_dependencies</code></th><td>A lockfile, lowest-scoring dependencies first.</td></tr>
        <tr><th scope="row"><code>migration_guide</code></th><td>The post-quantum path for one rule, with runnable hybrid fix code in JavaScript, Go, Python or OpenSSL.</td></tr>
        <tr><th scope="row"><code>fix_targets</code></th><td>Fixes with the most reach across npm.</td></tr>
        <tr><th scope="row"><code>check_tls</code></th><td>Whether a domain negotiates X25519MLKEM768 with current browsers.</td></tr>
        <tr><th scope="row"><code>check_ssh</code></th><td>Whether an SSH server, such as a git host, offers mlkem768x25519-sha256 or sntrup761x25519-sha512.</td></tr>
        <tr><th scope="row"><code>recent_changes</code></th><td>Releases that moved their score in the last days.</td></tr>
        <tr><th scope="row"><code>list_bounties</code></th><td>Open ETH bounties on ${CONFIG.chainName}.</td></tr>
      </tbody></table>
    </section>
    <section id="api">
      <h2>HTTP API</h2>
      <p>No key required. Responses are JSON with CORS enabled.</p>
      ${ep('GET', '/api/field', 'Every indexed package in rank order with its score. Add <code>?date=YYYY-MM-DD</code> for a past snapshot.', 'curl https://yselo.com/api/field')}
      ${ep('GET', '/api/packages', 'Paginated index. Parameters: <code>page</code>, <code>sort</code> (rank, score, -score, downloads, name), <code>band</code>, <code>family</code>, <code>q</code>.', 'curl "https://yselo.com/api/packages?band=exposed&sort=downloads"')}
      ${ep('GET', '/api/package/:name', 'One package with findings, samples, dependencies and history.', 'curl https://yselo.com/api/package/jsonwebtoken')}
      ${ep('POST', '/api/scan', 'Scan a public GitHub repository. Body: <code>{"repo":"github.com/owner/repo"}</code>. Returns the report id and result.', `curl -X POST https://yselo.com/api/scan -H 'content-type: application/json' -d '{"repo":"github.com/panva/jose"}'`)}
      ${ep('POST', '/api/scan/lockfile', 'Match a lockfile against the index. Body: the raw file; set <code>x-filename</code> to its name.', `curl -X POST https://yselo.com/api/scan/lockfile -H 'x-filename: package-lock.json' --data-binary @package-lock.json`)}
      ${ep('GET', '/api/scan/:id', 'A stored report. <code>/api/scan/:id/cbom.json</code> returns it as CycloneDX 1.6.', '')}
      ${ep('GET', '/api/snapshot.json · /api/snapshot.csv', 'The full current index.', '')}
    </section>
    <section id="badge">
      <h2>README badge</h2>
      <pre><code>[![Yselo readiness](https://yselo.com/badge/npm/&lt;package&gt;.svg)](https://yselo.com/p/npm/&lt;package&gt;)</code></pre>
    </section>
    <section id="rules">
      <h2>Rules reference</h2>
      <p>${RULES.length} rules. Classical rules lower the score; post-quantum rules raise it.</p>
      <table class="pkgs"><thead><tr><th scope="col">Id</th><th scope="col">Detects</th><th scope="col">Family</th><th scope="col">Severity</th></tr></thead><tbody>${ruleRows}</tbody></table>
    </section>
    <section id="score">
      <h2>Score</h2>
      <p>Scores run from 0 to 100. The formula, bands and update cadence are on <a href="/methodology">Methodology</a>.</p>
    </section>
  </article>
</div>`;
  return page({ title: 'Docs', description: 'Yselo HTTP API, README badge and rules reference.', path: '/docs', active: '/docs', body });
}

export async function methodologyPage(env) {
  const stats = await liveStats(env.DB);
  const curve = Array.from({ length: 64 }, (_, c) => Math.round(100 - Math.min(100, 18 * Math.log2(1 + c))));
  const body = `
<article class="wrap prose">
  <p class="plate-no">Methodology</p>
  <h1>How the index is built</h1>

  <h2>1. Which packages</h2>
  <p>Candidates come from the npm registry search for keywords around signatures, key exchange, authentication, certificates and web3 (jwt, jose, webauthn, ecdsa, secp256k1, x509, ethereum, wallet, eip712 and about 80 more). They are ordered by weekly downloads and scanned from the top. A package enters the index only if its published tarball contains at least one rule match; the rest are skipped. The current index holds ${fmtInt(stats.count)} packages.</p>

  <h2>2. What is read</h2>
  <p>The published tarball of the latest version: JavaScript, TypeScript, Solidity, Python, Go and Rust sources up to 1.5 MB per file. Tests, examples, docs, benchmarks, fixtures, type declarations and source maps are skipped. A repository scan reads the same file types from the default branch.</p>

  <h2>3. Rules</h2>
  <p>${RULES.length} pattern rules in six families: ${Object.values(FAMILIES).join(', ')}. A match is a reference to the primitive in shipped code; it shows that the code can use it, not that every install reaches it. Each rule is counted at most three times per file, and identical lines repeated across build outputs (CommonJS, ESM, bundles) are counted once.</p>

  <h2>4. Score</h2>
  <p>Each classical match is weighted by severity: ${Object.entries(SEVERITY_WEIGHT).map(([k, v]) => `${SEV_LABEL[k].toLowerCase()} ${v}`).join(', ')}. Key exchange is critical because traffic recorded today can be decrypted once a large quantum computer exists. Each post-quantum match weighs 3.</p>
  <pre class="formula"><code>C = Σ classical weights      P = Σ post-quantum weights
surface = 100 − min(100, 18 · log₂(1 + C))
share   = P / (P + C)
score   = round(surface · (1 − share) + 100 · share)</code></pre>
  <figure>
    ${stripSvg(curve, { height: 36, gap: 1, label: 'Score for 0 to 63 weighted classical matches with no post-quantum code' })}
    ${caption(1, 'Score with no post-quantum code, for 0 to 63 weighted classical matches. One medium match gives 82; thirty-one give 10.')}
  </figure>

  <h2>5. Bands</h2>
  <table class="kv"><tbody>${BANDS.map((b) => `<tr><th scope="row">${b[1]}</th><td>${b[2]}–${b[3]}</td></tr>`).join('')}</tbody></table>

  <h2>6. Updates</h2>
  <p>Every 15 minutes the twenty least recently checked packages are compared with the registry; a new version is rescanned at once. At 00:05 UTC each day, all scores are frozen into that day's snapshot, which feeds the history strips and the day control on the index.</p>

  <h2>7. Fix targets</h2>
  <p>Packages scoring under 80 are ranked by C × (1 − score/100) × (1 + log₁₀ weekly downloads): the classical surface still to migrate, scaled by how many installs carry it.</p>
</article>`;
  return page({ title: 'Methodology', description: 'How the Yselo Readiness Index selects packages, applies rules and computes the 0–100 score.', path: '/methodology', active: '', body });
}

export function changelogPage() {
  const entries = [
    ['2026-12-17', 'Web3 board', 'Thirty-one wallets, SDKs, chain clients and contracts, from MetaMask and viem to Geth, Lighthouse and OpenZeppelin, rescanned about once a day on /web3: score, classical signing by family, and any ML-DSA, SLH-DSA or ML-KEM code found. JSON at /api/web3.'],
    ['2026-12-17', 'Rules for chain code', 'Three new rules: BLS12-381 signatures and pairings (blst, herumi, Go bls packages, @noble/curves/bls12-381), Rust signing crates (ed25519-dalek, k256 and p256 ecdsa, secp256k1, ring, rsa) and Rust key agreement (x25519-dalek, ring agreement, ecdh). Signature recovery now also matches Go crypto.Ecrecover and Rust recover_signer. Index scores pick them up as packages publish new releases.'],
    ['2026-12-16', 'Pull request comments', 'The GitHub Action Yselo-Agents/yselo@v0 now comments on pull requests: readiness score before and after, each classical signature, key exchange, JWT or certificate the change adds with a link to the line and its migration path, and what it removes. One comment, updated on every push; none when the cryptography does not change.'],
    ['2026-12-16', 'Claim checks', 'A bounty claim now has written rules: the pull request is in the package repository, opened after the bounty was funded, and names the claiming wallet in its description. The Claim button checks them on GitHub before anything is signed, and the claims table on /bounties shows the pull request, its author and which rules it meets.'],
    ['2026-12-16', 'SSH check', 'Enter a server on /ssh, as host, host:port or git@host:owner/repo: one read of the clear-text KEXINIT shows whether OpenSSH 10 gets mlkem768x25519-sha256, sntrup761x25519-sha512 or a classical method. A board of git hosts is re-checked every hour. Badge at /badge/ssh/<host>.svg, JSON at /api/ssh, MCP tool check_ssh.'],
    ['2026-12-15', 'Lockfile bumps', 'A lockfile scan compares each installed version with the release the index scored. Behind that release, the report says to bump and gives the indexed score. Already on it and under 80, it says there is no newer release and the fix is in the calling code. The same text comes back from MCP check_dependencies.'],
    ['2026-12-15', 'TLS badge and switches', 'Any checked domain has a README / site badge at /badge/tls/<domain>.svg. When a domain on the TLS board changes its key exchange and two probes in a row agree, the switch is recorded on /tls and /changes, and in JSON at /api/tls/changes.'],
    ['2026-12-15', 'TLS check', 'Enter a domain on /tls: two TLS 1.3 ClientHello probes show whether a current browser gets X25519MLKEM768, whether the server accepts it at all, or whether it is classical only. A board of exchanges, wallets, RPCs, banks and developer services is re-checked every hour. JSON at /api/tls, MCP tool check_tls.'],
    ['2026-12-15', 'Fix code', 'Every signature, key-exchange, JWT and certificate finding opens runnable hybrid code in JavaScript, Go and Python, plus OpenSSL for certificates: ML-DSA-65 next to the classical signature, ML-KEM-768 + X25519, ML-DSA JWT and ML-DSA certificates. Each snippet runs as-is and prints true. MCP migration_guide returns the same code.'],
    ['2026-12-15', 'Changes feed', 'Every rescanned release that moves a score or changes the cryptography it ships is listed on /changes, with an Atom feed and JSON. MCP tool recent_changes.'],
    ['2026-12-15', 'MCP server', 'https://yselo.com/mcp: Cursor, Claude Code and other agents can scan repositories, check packages and lockfiles, read migration paths and list bounties. No key, no install.'],
    ['2026-12-15', 'Bounties from the site', 'Every fixable finding on a package page has Fund a fix: lock ETH against it in one wallet transaction. Open bounties show on the finding and on Fix targets with Claim: paste the pull request, approve the $YSELO stake, claim.'],
    ['2026-12-14', 'CLI, GitHub Action and YseloBounties', 'npx yselo-cli scans locally with SARIF output; Yselo-Agents/yselo@v0 runs it in CI; YseloBounties deployed and verified on Robinhood Chain.'],
    ['2026-12-12', 'Index v1', 'First snapshot of the npm Readiness Index; repository and lockfile scanning; CycloneDX CBOM export; README badges; HTTP API.'],
  ];
  const body = `
<article class="wrap prose">
  <p class="plate-no">Changelog</p>
  <h1>Changelog</h1>
  <ol class="ruled log">${entries.map(([d, t, s]) => `<li><time datetime="${d}">${fmtDate(d)}</time><div><h2 class="h3">${esc(t)}</h2><p>${esc(s)}</p></div></li>`).join('')}</ol>
</article>`;
  return page({ title: 'Changelog', description: 'Changes to the Yselo scanner, rules and index.', path: '/changelog', active: '', body });
}

export function notFoundPage(path) {
  const body = `
<section class="wrap nf">
  <figure>
    <svg class="nf-stripe" viewBox="0 0 10 200" preserveAspectRatio="none" aria-hidden="true"><rect width="10" height="200" fill="#C9D3DD"/></svg>
    ${caption(0, 'nothing indexed at this address.')}
  </figure>
  <p><span class="mono">${esc(path)}</span></p>
  <p><a class="more" href="/index">Open the index</a></p>
</section>`;
  return page({ title: 'Not found', description: 'Nothing indexed at this address.', path, active: '', body });
}
