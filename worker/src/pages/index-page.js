import { FAMILIES } from '../../../core/rules.mjs';
import { page } from '../layout.js';
import { fieldFigure, packageRows, pager } from '../components.js';
import { BANDS, liveStats, medianScore, listPackages, snapshotDates, scoreDeltas } from '../db.js';
import { esc, fmtDate, fmtInt } from '../lib.js';

export async function indexPage(env, url) {
  const db = env.DB;
  const q = url.searchParams;
  const params = {
    sort: q.get('sort') || 'rank',
    band: q.get('band') || '',
    family: q.get('family') || '',
    q: (q.get('q') || '').slice(0, 60),
  };
  const pageNo = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
  const [stats, median, list, dates] = await Promise.all([
    liveStats(db),
    medianScore(db),
    listPackages(db, { ...params, page: pageNo, per: 50 }),
    snapshotDates(db, 90),
  ]);
  const deltas = dates.length > 1 ? await scoreDeltas(db, list.rows.map((r) => r.name)) : null;
  const date = (stats.scanned_at || '').slice(0, 10);

  const scrub = `<div class="scrub" data-scrub>
  <label for="day">Day</label>
  <input id="day" type="range" min="0" max="${Math.max(0, dates.length - 1)}" value="${Math.max(0, dates.length - 1)}" ${dates.length < 2 ? 'disabled' : ''} data-dates="${esc(dates.map((d) => d.date).join(','))}">
  <output for="day">${dates.length ? fmtDate(dates[dates.length - 1].date) : fmtDate(date || new Date().toISOString())}</output>
  <span class="muted">${dates.length < 2 ? 'History accumulates one day at a time; the first snapshot is today.' : `${dates.length} daily snapshots`}</span>
</div>`;

  const opt = (name, value, label) => `<option value="${esc(value)}"${params[name] === value ? ' selected' : ''}>${esc(label)}</option>`;
  const sortLink = (key, label) => {
    const next = params.sort === key && key === 'score' ? '-score' : key;
    const sp = new URLSearchParams({ ...params, sort: next });
    for (const [k, v] of [...sp.entries()]) if (!v) sp.delete(k);
    const cur = params.sort === key || (key === 'score' && params.sort === '-score');
    return `<a href="/index?${sp}"${cur ? ' aria-current="true"' : ''}>${label}</a>`;
  };

  const body = `
<section class="wrap page-head">
  <p class="plate-no">Readiness Index · npm</p>
  <h1>${fmtInt(stats.count)} packages, one stripe each.</h1>
  <p class="lede">Every npm package here signs, verifies or exchanges keys. Each is scored 0–100 for how much classical cryptography it ships and how much post-quantum cryptography it already uses. <a href="/methodology">How the score works</a>.</p>
  <dl class="facts">
    <div><dt>Median</dt><dd>${median}</dd></div>
    <div><dt>Score 80+</dt><dd>${fmtInt(stats.ready)}</dd></div>
    <div><dt>Under 20</dt><dd>${fmtInt(stats.exposed)}</dd></div>
    <div><dt>Use post-quantum code</dt><dd>${fmtInt(stats.with_pq)}</dd></div>
  </dl>
</section>
<section class="wrap-wide">
  ${fieldFigure({
    n: 1,
    height: 'index',
    summary: `${fmtInt(stats.count)} packages; median ${median}.`,
    captionText: `Readiness of every indexed package, ordered by weekly downloads. Drag the day control to see earlier snapshots. Source: npm registry tarballs, ${fmtDate(date || new Date().toISOString())}.`,
    scrub,
  })}
</section>
<section class="wrap block">
  <form class="filters" method="get" action="/index">
    <label>Search <input type="search" name="q" value="${esc(params.q)}" placeholder="package name"></label>
    <label>Score
      <select name="band">${opt('band', '', 'All')}${BANDS.map((b) => opt('band', b[0], `${b[1]} (${b[2]}–${b[3]})`)).join('')}</select>
    </label>
    <label>Contains
      <select name="family">${opt('family', '', 'Any cryptography')}${Object.entries(FAMILIES).map(([k, v]) => opt('family', k, v)).join('')}</select>
    </label>
    <input type="hidden" name="sort" value="${esc(params.sort)}">
    <button class="btn btn-line" type="submit">Apply</button>
    <span class="dl-links"><a href="/api/snapshot.csv">CSV</a> · <a href="/api/snapshot.json">JSON</a></span>
  </form>
  <table class="pkgs">
    <thead><tr>
      <th scope="col" class="num">${sortLink('rank', 'Rank')}</th>
      <th scope="col">${sortLink('name', 'Package')}</th>
      <th scope="col" class="num">${sortLink('downloads', 'Weekly')}</th>
      <th scope="col">${sortLink('score', 'Score')}</th>
      <th scope="col">Worst finding</th>
      ${deltas ? '<th scope="col" class="num">30 days</th>' : ''}
    </tr></thead>
    <tbody>${list.rows.length ? packageRows(list.rows, { deltas }) : `<tr><td colspan="6" class="muted">No packages match these filters.</td></tr>`}</tbody>
  </table>
  <p class="muted small">${fmtInt(list.total)} packages match.</p>
  ${pager('/index', pageNo, list.total, 50, params)}
</section>`;

  return page({
    title: 'Readiness Index',
    description: `Post-quantum readiness of ${fmtInt(stats.count)} npm packages that sign, verify or exchange keys. Median score ${median}.`,
    path: '/index',
    active: '/index',
    body,
    og: '/og/index.png',
    jsonld: {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: 'Yselo Readiness Index (npm)',
      description: 'Daily post-quantum readiness scores for npm packages that use signatures, key exchange, JWT, certificates or web3 signing.',
      url: 'https://yselo.com/index',
      distribution: [
        { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: 'https://yselo.com/api/snapshot.csv' },
        { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: 'https://yselo.com/api/snapshot.json' },
      ],
    },
  });
}
