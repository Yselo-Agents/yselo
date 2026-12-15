import { page } from '../layout.js';
import { band, callSiteStrip, caption, findingsTable, scoreChip, ruleTitle } from '../components.js';
import { recentScans } from '../scanner.js';
import { esc, fmtCompact, fmtDate, fmtInt, pkgPath, scoreColor } from '../lib.js';

export async function scanPage(env, { error = '', value = '' } = {}) {
  const recent = await recentScans(env.DB, 10);
  const body = `
<section class="wrap page-head">
  <p class="plate-no">Scan</p>
  <h1>Scan a repository or a lockfile.</h1>
  <p class="lede">Free, without an account or wallet. Results get a permanent link you can share.</p>
</section>
<section class="wrap block cols-2 scan-cols">
  <div class="panel">
    <h2 class="h3">Repository</h2>
    <p class="muted">Public GitHub repositories, default branch or a <span class="mono">/tree/branch</span> URL. Up to 3,000 source files.</p>
    <form class="scan-form" action="/scan" method="post" data-scan-form>
      <label for="repo" class="sr-only">GitHub repository</label>
      <input id="repo" name="repo" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="github.com/owner/repo" value="${esc(value)}" required>
      <button class="btn" type="submit">Scan</button>
    </form>
    ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : '<p class="form-error" role="alert" hidden></p>'}
  </div>
  <div class="panel" id="lockfile">
    <h2 class="h3">Lockfile</h2>
    <p class="muted">package-lock.json, pnpm-lock.yaml or yarn.lock. Every dependency is matched against the index; the file is read and not stored.</p>
    <form class="lock-form" action="/scan/lockfile" method="post" enctype="multipart/form-data" data-lock-form>
      <label class="file"><input type="file" name="file" accept=".json,.yaml,.yml,.lock" required><span>Choose file</span></label>
      <button class="btn btn-line" type="submit">Check dependencies</button>
    </form>
  </div>
</section>
<section class="wrap block">
  <h2 class="h3">Recent repository scans</h2>
  ${recent.length
    ? `<ol class="ruled">${recent.map((s) => `<li><a class="pkg" href="/scan/${s.id}">${esc(s.target)}</a><span class="dl">${fmtDate(s.created_at)}</span>${scoreChip(s.score)}</li>`).join('')}</ol>`
    : '<p class="muted">No scans yet today.</p>'}
</section>`;
  return page({
    title: 'Scan',
    description: 'Scan a GitHub repository or a lockfile for classical cryptography: signatures, JWT, key exchange, certificates and web3 signing.',
    path: '/scan',
    active: '/scan',
    body,
  });
}

const ACTION_LABEL = { bump: 'Bump', patch: 'Fix in your code', unscanned: 'Not scored yet', current: 'Current' };

function depsTable(deps) {
  if (!deps.length) return '<p class="muted">None of the declared dependencies are in the index.</p>';
  const rich = deps.some((d) => d.action);
  return `<table class="pkgs"><thead><tr><th scope="col">Dependency</th>${rich ? '<th scope="col">Installed</th>' : ''}<th scope="col" class="num">Weekly</th><th scope="col">Score</th><th scope="col">${rich ? 'What to do' : 'Worst finding'}</th></tr></thead>
<tbody>${deps
    .map((d) => `<tr><td><a class="pkg" href="${pkgPath(d.name)}">${esc(d.name)}</a></td>${rich ? `<td class="mono">${esc((d.installed || []).join(', ') || '—')}</td>` : ''}<td class="num">${fmtCompact(d.weekly)}</td><td>${scoreChip(d.score)}</td><td class="${rich ? 'advice' : 'worst'}">${rich ? `<b class="act act-${esc(d.action || '')}">${esc(ACTION_LABEL[d.action] || '')}</b> ${esc(d.advice || '')}` : esc(ruleTitle(d.worst))}</td></tr>`)
    .join('')}</tbody></table>`;
}

export function reportPage(id, r) {
  if (r.kind === 'lockfile') {
    const blockers = r.deps.filter((d) => d.score < 50);
    const body = `
<article class="wrap plate">
  <header class="plate-head">
    <p class="plate-no">Report ${esc(id)} · lockfile</p>
    <h1 class="pkg-title">${esc(r.format)}</h1>
    <dl class="facts">
      <div><dt>Packages in lockfile</dt><dd>${fmtInt(r.packages)}</dd></div>
      <div><dt>In the index</dt><dd>${fmtInt(r.deps.length)}</dd></div>
      <div><dt>Scoring under 50</dt><dd>${fmtInt(blockers.length)}</dd></div>
      <div><dt>Behind the index</dt><dd>${fmtInt(r.deps.filter((d) => d.action === 'bump').length)}</dd></div>
      <div><dt>Mean score</dt><dd>${r.score ?? '—'}</dd></div>
      <div><dt>Checked</dt><dd>${fmtDate(r.scannedAt)}</dd></div>
    </dl>
    <p class="links"><a href="/api/scan/${esc(id)}">JSON</a> · <a href="/api/scan/${esc(id)}/cbom.json">CycloneDX CBOM</a></p>
  </header>
  <section class="block">
    <h2 class="h2">Dependencies that block migration</h2>
    <p class="muted">The score belongs to the indexed release. Bump when the lockfile is behind it. When the lockfile is already on it and the score is under 80, there is no newer release to wait for: the fix is in the code that calls the package.</p>
    ${depsTable(r.deps)}
  </section>
</article>`;
    return page({ title: `Lockfile report ${id}`, description: `${r.deps.length} dependencies with cryptography; ${blockers.length} score under 50.`, path: `/scan/${id}`, active: '/scan', body });
  }

  const b = r.score === null ? null : band(r.score);
  const src = (s) => `${r.url}/blob/${r.ref === 'HEAD' ? 'HEAD' : encodeURIComponent(r.ref)}/${s.file.split('/').map(encodeURIComponent).join('/')}#L${s.line}`;
  const body = `
<article class="wrap plate">
  <header class="plate-head">
    <p class="plate-no">Report ${esc(id)} · repository</p>
    <h1 class="pkg-title">${esc(r.target)}</h1>
    <dl class="facts">
      <div><dt>Score</dt><dd class="big-score">${r.score === null ? '—' : `<i style="background:${scoreColor(r.score)}"></i>${r.score}<span>/100</span>`}</dd></div>
      <div><dt>Band</dt><dd>${b ? b[1] : 'No cryptography found'}</dd></div>
      <div><dt>Files read</dt><dd>${fmtInt(r.files)}${r.truncated ? ' (limit reached)' : ''}</dd></div>
      <div><dt>Dependencies in index</dt><dd>${fmtInt(r.deps.length)} of ${fmtInt(r.declaredDeps)}</dd></div>
      <div><dt>Scanned</dt><dd>${fmtDate(r.scannedAt)}</dd></div>
      <div><dt>Time</dt><dd>${(r.durationMs / 1000).toFixed(1)} s</dd></div>
    </dl>
    <p class="links"><a href="${esc(r.url)}" rel="noopener">Repository</a> · <a href="/api/scan/${esc(id)}">JSON</a> · <a href="/api/scan/${esc(id)}/cbom.json">CycloneDX CBOM</a></p>
  </header>
  <figure class="plate-fig">
    ${callSiteStrip(r.findings, `Call sites in ${r.target}`)}
    ${caption(1, `Call sites in ${esc(r.target)}, one stripe each, darkest severity first; pale stripes are post-quantum code.`)}
  </figure>
  <section class="block">
    <h2 class="h2">Findings in this repository</h2>
    ${findingsTable(r.findings, { linkSource: src })}
  </section>
  <section class="block">
    <h2 class="h2">Dependencies</h2>
    ${depsTable(r.deps)}
  </section>
</article>`;
  return page({
    title: `${r.target} — scan`,
    description: `${r.target}: post-quantum readiness ${r.score ?? 'n/a'}. ${r.findings.length} kinds of cryptography found across ${r.files} files.`,
    path: `/scan/${id}`,
    active: '/scan',
    body,
  });
}

export function cbom(id, r) {
  const components = [];
  const seen = new Set();
  const add = (name, algorithm, family, occurrences) => {
    const key = `${algorithm}|${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    components.push({
      type: 'cryptographic-asset',
      'bom-ref': `crypto-${components.length + 1}`,
      name: algorithm,
      cryptoProperties: { assetType: 'algorithm', algorithmProperties: { primitive: family } },
      evidence: { occurrences },
      properties: [{ name: 'yselo:component', value: name }],
    });
  };
  const famPrimitive = { kex: 'key-agree', sig: 'signature', jwt: 'signature', evm: 'signature', cert: 'signature', pq: 'signature' };
  if (r.findings) {
    for (const f of r.findings) add(r.target, ruleTitle(f.rule), famPrimitive[f.family] || 'other', f.samples.map((s) => ({ location: `${s.file}:${s.line}` })));
  }
  for (const d of r.deps || []) if (d.worst) add(d.name, ruleTitle(d.worst), 'signature', [{ location: `npm:${d.name}` }]);
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    metadata: { timestamp: r.scannedAt, tools: { components: [{ type: 'application', name: 'yselo', version: '1' }] }, component: { type: 'application', name: r.target } },
    components,
  };
}
