import { RULE_BY_ID, FAMILIES } from '../../core/rules.mjs';
import { FIX_LANGS, fixFor, langFor } from '../../core/fixes.mjs';
import { BANDS } from './db.js';
import { esc, fmtCompact, pkgPath, scoreColor, stripSvg } from './lib.js';

export const SEV_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', pq: 'Post-quantum' };

export function band(score) {
  return BANDS.find((b) => score >= b[2] && score <= b[3]) || BANDS[0];
}

export function scoreChip(score) {
  if (score === null || score === undefined) return '<span class="score score-na">—</span>';
  return `<span class="score"><i style="background:${scoreColor(score)}"></i>${score}</span>`;
}

export function ruleTitle(id) {
  return RULE_BY_ID[id]?.title || id || '—';
}

export function caption(n, text) {
  return `<figcaption class="cap">Fig. ${n} — ${text}</figcaption>`;
}

/** Canvas field; data comes from /api/field. The text summary is the accessible alternative. */
export function fieldFigure({ id = 'field', n, summary, captionText, date = '', height = 'hero', scrub = null }) {
  return `<figure class="field-fig field-${height}">
  <div class="field" id="${id}" data-field data-date="${esc(date)}" role="img" aria-label="${esc(summary)}" tabindex="0">
    <canvas></canvas>
    <div class="field-tip" hidden></div>
  </div>
  ${scrub || ''}
  ${caption(n, captionText)}
  <p class="sr-only">${esc(summary)}</p>
</figure>`;
}

/** Strip of call sites: each finding contributes `count` sub-stripes, darkest severity first. */
export function callSiteStrip(findings, label) {
  const shade = { critical: '#0A2A4F', high: '#163F70', medium: '#2E5E98', low: '#4A7DB8', pq: '#E4EEF7' };
  const values = [];
  for (const f of findings) for (let i = 0; i < Math.min(f.count, 60); i++) values.push(shade[f.severity] || '#2E5E98');
  if (!values.length) values.push('#E4EEF7');
  return stripSvg(values, { height: 56, gap: values.length > 120 ? 0 : 1.5, label });
}

// `bounty`: { pkg, open: { [rule]: [{ id, amount }] } } adds fund / claim actions for fixable classical findings.
function bountyActions(f, title, bounty) {
  if (!bounty || f.severity === 'pq' || f.rule.startsWith('evm-')) return '';
  const label = `${bounty.pkg} · ${title}`;
  const open = (bounty.open[f.rule] || [])
    .map((b) => `<button class="bounty-open" type="button" data-claim="${b.id}" data-label="${esc(label)}">${fmtEth(b.amount)} ETH bounty · Claim</button>`)
    .join('');
  return `<div class="bounty-actions">${open}<button class="btn btn-line btn-sm" type="button" data-fund="npm:${esc(bounty.pkg)}#${esc(f.rule)}" data-pkg="${esc(bounty.pkg)}" data-rule="${esc(title)}">Fund a fix</button></div>`;
}

const fmtEth = (wei) => {
  const s = BigInt(wei).toString().padStart(19, '0');
  const frac = s.slice(-18, -14).replace(/0+$/, '');
  return frac ? `${s.slice(0, -18)}.${frac}` : s.slice(0, -18);
};

function fixBlock(f, r) {
  const fix = fixFor(r);
  if (!fix) return '';
  const langs = Object.keys(FIX_LANGS).filter((l) => fix[l]);
  const first = langFor(fix, f.samples.map((s) => s.file));
  return `<details class="fixcode">
  <summary>Fix code <span>${langs.map((l) => FIX_LANGS[l]).join(' · ')}</span></summary>
  <p class="fix-note">${esc(fix.note)}</p>
  <div class="fix-tabs" role="tablist">${langs
    .map((l) => `<button type="button" role="tab" data-lang="${l}" aria-selected="${l === first}">${FIX_LANGS[l]}</button>`)
    .join('')}<button type="button" class="fix-copy">Copy</button></div>
  ${langs.map((l) => `<pre data-lang="${l}"${l === first ? '' : ' hidden'}><code>${esc(fix[l])}</code></pre>`).join('')}
</details>`;
}

export function findingsTable(findings, { linkSource = null, bounty = null } = {}) {
  if (!findings.length) return '<p class="muted">No signing, key-exchange or post-quantum code was found.</p>';
  return `<div class="findings">${findings
    .map((f) => {
      const r = RULE_BY_ID[f.rule];
      const samples = f.samples
        .map((s) => {
          const loc = `${esc(s.file)}:${s.line}`;
          const href = linkSource ? linkSource(s) : null;
          return `<li><span class="loc">${href ? `<a href="${esc(href)}" rel="noopener">${loc}</a>` : loc}</span><code>${esc(s.snippet)}</code></li>`;
        })
        .join('');
      return `<section class="finding sev-${f.severity}">
  <header>
    <h3>${esc(r?.title || f.rule)}</h3>
    <span class="sev">${SEV_LABEL[f.severity] || f.severity}</span>
    <span class="fam">${esc(FAMILIES[f.family] || f.family)}</span>
    <span class="cnt">${f.count} ${f.count === 1 ? 'site' : 'sites'}</span>
  </header>
  <ul class="samples">${samples}</ul>
  ${r?.path ? `<p class="path"><span>Migration path</span>${esc(r.path)}</p>` : ''}
  ${fixBlock(f, r)}
  ${bountyActions(f, r?.title || f.rule, bounty)}
</section>`;
    })
    .join('')}</div>`;
}

export function packageRows(rows, { deltas = null } = {}) {
  return rows
    .map(
      (p) => `<tr>
  <td class="num">${p.rank}</td>
  <td><a class="pkg" href="${pkgPath(p.name)}">${esc(p.name)}</a></td>
  <td class="num">${fmtCompact(p.weekly)}</td>
  <td>${scoreChip(p.score)}</td>
  <td class="worst">${esc(p.worst ? ruleTitle(p.worst) : (p.pq ? 'Post-quantum only' : '—'))}</td>
  ${deltas ? `<td class="num">${p.name in deltas ? fmtDelta(p.score - deltas[p.name]) : '—'}</td>` : ''}
</tr>`
    )
    .join('');
}

export function fmtDelta(d) {
  if (!d) return '0';
  return d > 0 ? `+${d}` : `${d}`;
}

export function pager(base, page, total, per, params = {}) {
  const pages = Math.max(1, Math.ceil(total / per));
  if (pages === 1) return '';
  const link = (p) => {
    const q = new URLSearchParams({ ...params, page: String(p) });
    for (const [k, v] of [...q.entries()]) if (!v || (k === 'page' && v === '1')) q.delete(k);
    const s = q.toString();
    return `${base}${s ? `?${s}` : ''}`;
  };
  const nums = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 2) nums.push(p);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  return `<nav class="pager" aria-label="Pages">
  ${page > 1 ? `<a href="${link(page - 1)}" rel="prev">Previous</a>` : '<span></span>'}
  <span class="pnums">${nums.map((p) => (p === '…' ? '<span>…</span>' : p === page ? `<span aria-current="page">${p}</span>` : `<a href="${link(p)}">${p}</a>`)).join('')}</span>
  ${page < pages ? `<a href="${link(page + 1)}" rel="next">Next</a>` : '<span></span>'}
</nav>`;
}
