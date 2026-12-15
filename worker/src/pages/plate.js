import { page } from '../layout.js';
import { band, callSiteStrip, caption, findingsTable, scoreChip } from '../components.js';
import { getPackage, packageHistory } from '../db.js';
import { CONFIG } from '../config.js';
import { bountyState } from '../chain.js';
import { esc, fmtCompact, fmtDate, fmtInt, pkgPath, plateNo, scoreColor, stripSvg } from '../lib.js';

function repoUrl(raw) {
  const m = String(raw || '').match(/github\.com[/:]([^/]+)\/([^/#?.]+)/i);
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

export async function platePage(env, name) {
  const db = env.DB;
  const p = await getPackage(db, name);
  if (!p) return null;
  const [history, chain] = await Promise.all([packageHistory(db, name), CONFIG.contracts.YseloBounties ? bountyState().catch(() => null) : null]);
  const bounty = CONFIG.contracts.YseloBounties ? { pkg: p.name, open: {} } : null;
  const now = Date.now() / 1000;
  for (const b of chain?.bounties || []) {
    const m = /^npm:(.+)#([\w-]+)$/.exec(b.target);
    if (b.status !== 1 || b.deadline < now || !m || m[1] !== p.name) continue;
    (bounty.open[m[2]] ||= []).push(b);
  }
  const b = band(p.score);
  const repo = repoUrl(p.repository);
  const npmUrl = `https://www.npmjs.com/package/${p.name}/v/${p.version}`;
  const unpkg = (s) => `https://unpkg.com/${p.name}@${p.version}/${s.file}#L${s.line}`;

  const depsList = (names) =>
    names.length
      ? `<ul class="chips">${names.slice(0, 40).map((n) => `<li><a href="${pkgPath(n)}">${esc(n)}</a></li>`).join('')}</ul>${names.length > 40 ? `<p class="muted small">and ${names.length - 40} more</p>` : ''}`
      : '<p class="muted">None in the index.</p>';

  const body = `
<article class="wrap plate">
  <header class="plate-head">
    <p class="plate-no">${plateNo(p.rank)} · npm</p>
    <h1 class="pkg-title">${esc(p.name)}</h1>
    ${p.description ? `<p class="lede">${esc(p.description)}</p>` : ''}
    <dl class="facts">
      <div><dt>Score</dt><dd class="big-score"><i style="background:${scoreColor(p.score)}"></i>${p.score}<span>/100</span></dd></div>
      <div><dt>Band</dt><dd>${b[1]}</dd></div>
      <div><dt>Version</dt><dd class="mono">${esc(p.version)}</dd></div>
      <div><dt>Weekly downloads</dt><dd>${fmtCompact(p.weekly)}</dd></div>
      <div><dt>Files read</dt><dd>${fmtInt(p.files)}</dd></div>
      <div><dt>Scanned</dt><dd>${fmtDate(p.scanned_at)}</dd></div>
    </dl>
    <p class="links"><a href="${esc(npmUrl)}" rel="noopener">npm</a>${repo ? ` · <a href="${esc(repo)}" rel="noopener">Source</a>` : ''} · <a href="/api/package/${encodeURIComponent(p.name)}">JSON</a></p>
  </header>

  <figure class="plate-fig">
    ${callSiteStrip(p.findings, `Call sites in ${p.name}`)}
    ${caption(1, `Call sites in ${esc(p.name)}@${esc(p.version)}, one stripe each, darkest severity first; pale stripes are post-quantum code. Weighted classical ${p.classical}, post-quantum ${p.pq}.`)}
  </figure>

  <section class="block">
    <h2 class="h2">Findings</h2>
    ${findingsTable(p.findings, { linkSource: unpkg, bounty })}
  </section>

  <section class="block cols-2">
    <div>
      <h2 class="h3">Depends on, in the index</h2>
      ${depsList(p.index_deps)}
    </div>
    <div>
      <h2 class="h3">Indexed packages that depend on it</h2>
      ${depsList(p.index_dependents)}
    </div>
  </section>

  <section class="block">
    <h2 class="h3">Score history</h2>
    ${history.length > 1
      ? `<figure>${stripSvg(history.map((h) => h.score), { height: 28, gap: 1, label: 'Daily score history' })}${caption(2, `Daily score, ${fmtDate(history[0].date)} to ${fmtDate(history[history.length - 1].date)}.`)}</figure>`
      : `<p class="muted">First indexed ${fmtDate(history[0]?.date || p.scanned_at)}. A stripe is added every day.</p>`}
  </section>

  <section class="block badge-block">
    <h2 class="h3">README badge</h2>
    <p><img src="/badge/npm/${esc(p.name)}.svg" alt="Yselo readiness ${p.score}" height="20"></p>
    <pre><code>[![Yselo readiness](https://yselo.com/badge/npm/${esc(p.name)}.svg)](https://yselo.com${pkgPath(p.name)})</code></pre>
  </section>
</article>`;

  return page({
    title: `${p.name} — readiness ${p.score}`,
    description: `${p.name}@${p.version}: post-quantum readiness ${p.score}/100. ${p.findings.length} kinds of cryptography found; worst: ${p.worst || 'none'}.`,
    path: pkgPath(p.name),
    active: '/index',
    body,
    og: '/og/index.png',
    scripts: bounty ? ['/bounty.js?v=1'] : [],
  });
}

export function badgeSvg(name, score) {
  const label = 'pq readiness';
  const value = score === null ? 'n/a' : String(score);
  const lw = 86;
  const vw = 34;
  const color = score === null ? '#7D8CA0' : scoreColor(score);
  const text = score !== null && score >= 60 ? '#0C1B2A' : '#FFFFFF';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + vw}" height="20" role="img" aria-label="${label}: ${value}">
<title>${esc(name)} ${label}: ${value}</title>
<rect width="${lw}" height="20" fill="#0C1B2A"/><rect x="${lw}" width="${vw}" height="20" fill="${color}"/>
<g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11"><text x="8" y="14" fill="#FFFFFF">${label}</text><text x="${lw + vw / 2}" y="14" fill="${text}" text-anchor="middle">${value}</text></g>
</svg>`;
}
