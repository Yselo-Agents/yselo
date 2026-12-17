import { page } from '../layout.js';
import { web3BoardRows } from '../web3-board.js';
import { RULES, FAMILIES } from '../../../core/rules.mjs';
import { esc, fmtInt } from '../lib.js';

const TITLE = Object.fromEntries(RULES.map((r) => [r.id, r.title]));
const PQ_SHORT = { 'pq-mldsa': 'ML-DSA', 'pq-slhdsa': 'SLH-DSA', 'pq-mlkem': 'ML-KEM', 'pq-falcon': 'Falcon', 'pq-lib': 'PQ library' };

const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const surface = (findings) => {
  const by = {};
  for (const f of findings) {
    if (f.family === 'pq') continue;
    const label = f.rule === 'sig-bls' ? 'BLS' : FAMILIES[f.family];
    by[label] = (by[label] || 0) + f.count;
  }
  return Object.entries(by).sort((a, b) => b[1] - a[1]);
};

const pqOf = (findings) => findings.filter((f) => f.family === 'pq');

const move = (r) => {
  if (r.prev_score == null || r.score == null || !r.changed_at || Date.now() - Date.parse(r.changed_at) > 14 * 86400e3) return '';
  const d = r.score - r.prev_score;
  return d ? ` <span class="small ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${Math.abs(d)}</span>` : '';
};

const row = (r) => {
  if (!r.at) return `<tr><td><a class="pkg" href="https://github.com/${esc(r.repo)}" rel="noopener">${esc(r.name)}</a><br><span class="small muted mono">${esc(r.repo)}</span></td><td class="num">—</td><td class="muted">—</td><td><span class="verdict v-none">Queued</span></td><td class="num">—</td></tr>`;
  const s = surface(r.findings);
  const pq = pqOf(r.findings);
  return `<tr>
  <td><a class="pkg" href="/scan/${esc(r.scan_id)}">${esc(r.name)}</a><br><span class="small muted mono">${esc(r.repo)}</span></td>
  <td class="num"><b>${r.score ?? '—'}</b>${move(r)}</td>
  <td>${s.length ? s.slice(0, 3).map(([l, n]) => `<span class="w3-fam">${esc(l)} <span class="muted">${fmtInt(n)}</span></span>`).join(' ') : '<span class="muted">No matches</span>'}${r.truncated ? '<br><span class="small muted">partial: size limit reached</span>' : ''}</td>
  <td>${pq.length ? pq.map((f) => `<span class="verdict v-hybrid" title="${esc(TITLE[f.rule] || f.rule)}">${esc(PQ_SHORT[f.rule] || f.rule)}</span>`).join(' ') : '<span class="muted">None found</span>'}</td>
  <td class="num">${ago(r.at)}</td>
</tr>`;
};

const table = (items) => `<table class="tls-board w3-board"><thead><tr><th>Project</th><th class="num">Score</th><th>Classical code, matches</th><th>Post-quantum code</th><th class="num">Scanned</th></tr></thead><tbody>${items.map(row).join('')}</tbody></table>`;

export async function web3Json(env) {
  const board = await web3BoardRows(env.DB);
  return {
    generatedAt: new Date().toISOString(),
    groups: board.map(([group, items]) => ({
      group,
      projects: items.map((r) => ({
        name: r.name,
        repo: r.repo,
        score: r.score ?? null,
        previousScore: r.prev_score ?? null,
        classical: r.classical ?? null,
        pq: r.pq ?? null,
        truncated: !!r.truncated,
        findings: r.findings || [],
        report: r.scan_id ? `https://yselo.com/scan/${r.scan_id}` : null,
        scannedAt: r.at || null,
      })),
    })),
  };
}

export async function web3Page(env) {
  const board = await web3BoardRows(env.DB);
  const all = board.flatMap(([, items]) => items).filter((r) => r.at);
  const withPq = all.filter((r) => pqOf(r.findings).length);
  const bls = all.filter((r) => r.findings.some((f) => f.rule === 'sig-bls')).length;
  const names = withPq.map((r) => r.name);
  const listed = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '';
  const body = `
<section class="wrap page-head">
  <p class="plate-no">Web3 board</p>
  <h1>Which web3 code is ready for quantum computers?</h1>
  <p class="lede">Yselo reads the source of ${fmtInt(board.flatMap(([, i]) => i).length)} wallets, SDKs, chain clients and contracts about once a day, and counts the classical cryptography in each next to any post-quantum code.${withPq.length ? ` ${fmtInt(withPq.length)} already ${withPq.length === 1 ? 'ships' : 'ship'} some: ${esc(listed)}.` : ''}</p>
</section>
<section class="wrap block">
  <dl class="facts">
    <div><dt>Projects scanned</dt><dd>${fmtInt(all.length)}</dd></div>
    <div><dt>With post-quantum code</dt><dd>${fmtInt(withPq.length)}</dd></div>
    <div><dt>Using BLS12-381</dt><dd>${fmtInt(bls)}</dd></div>
    <div><dt>Classical only</dt><dd>${fmtInt(all.length - withPq.length)}</dd></div>
  </dl>
  ${board.map(([group, items]) => `<h2 class="h3 change-day">${esc(group)}</h2>${table(items)}`).join('')}
  <h2 class="h3 change-day">Reading the board</h2>
  <p class="muted">A score near 0 means a lot of classical signing and no post-quantum code yet. For most of these projects that follows from the chain: they sign with secp256k1, Ed25519 or BLS because the protocol requires it, so the change starts in the protocol and the code here follows. The post-quantum column is what to watch: it lists ML-DSA, SLH-DSA, ML-KEM or Falcon code found in the repository.</p>
  <p class="small muted">Default branch, same limits as <a href="/scan">/scan</a>: 80 MB archive, 3,000 source files. Pattern matches, not an audit; each project name opens the full report with file and line samples. JSON: <a href="/api/web3">/api/web3</a>. Scan your own repository on <a href="/scan">/scan</a>, or add the <a href="/docs#action">GitHub Action</a> to see the change on each pull request.</p>
</section>`;
  return page({
    title: 'Web3 board: post-quantum readiness of wallets, SDKs and chain clients',
    description: `${withPq.length} of ${all.length} web3 projects on the board ship post-quantum code. Wallets, SDKs, nodes and contracts rescanned daily by Yselo.`,
    path: '/web3',
    active: '/web3',
    body,
  });
}
