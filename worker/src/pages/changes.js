import { page } from '../layout.js';
import { fmtDelta, ruleTitle, scoreChip } from '../components.js';
import { changeStats, recentChanges } from '../db.js';
import { esc, fmtDate, fmtInt, pkgPath } from '../lib.js';
import { tlsChanges } from '../tls.js';
import { switchList } from './tls.js';

const SITE = 'https://yselo.com';
const DAYS = 14;

function ruleChips(c) {
  const chip = (r, kind) => `<span class="rchip ${kind}${r.startsWith('pq-') ? ' pq' : ''}">${kind === 'add' ? '+' : '−'} ${esc(ruleTitle(r))}</span>`;
  return [...c.added.map((r) => chip(r, 'add')), ...c.removed.map((r) => chip(r, 'rm'))].join('');
}

/** One-line description, shared by the page, the feed and the API. */
export function describe(c) {
  const d = (c.to_score ?? 0) - (c.from_score ?? 0);
  const ver = c.to_version ? `${c.from_version} → ${c.to_version}` : '(daily snapshot)';
  const move = d ? `score ${c.from_score} → ${c.to_score} (${fmtDelta(d)})` : `score unchanged at ${c.to_score}`;
  const rules = [...c.added.map((r) => `added ${ruleTitle(r)}`), ...c.removed.map((r) => `removed ${ruleTitle(r)}`)];
  return `${c.name} ${ver}: ${move}${rules.length ? `; ${rules.join('; ')}` : ''}.`;
}

export async function changesPage(env) {
  const rows = await recentChanges(env.DB, { days: DAYS, limit: 400 });
  const s = changeStats(rows);
  const switches = await tlsChanges(env.DB, { days: DAYS, limit: 50 });
  const moved = rows.filter((c) => c.from_score !== c.to_score || c.added.length || c.removed.length);
  const quiet = rows.length - moved.length;
  const byDay = new Map();
  for (const c of moved) {
    const day = c.at.slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(c);
  }
  const list = [...byDay]
    .map(([day, items]) => `<h2 class="h3 change-day"><time datetime="${day}">${fmtDate(day)}</time></h2>
<ol class="changes">${items
      .map((c) => {
        const d = (c.to_score ?? 0) - (c.from_score ?? 0);
        return `<li>
  <a class="pkg" href="${pkgPath(c.name)}">${esc(c.name)}</a>
  <span class="ver mono">${c.to_version ? `${esc(c.from_version)} → ${esc(c.to_version)}` : 'daily snapshot'}</span>
  <span class="move">${scoreChip(c.from_score)}<span class="arrow">→</span>${scoreChip(c.to_score)}<b class="${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${fmtDelta(d)}</b></span>
  <span class="rules">${ruleChips(c)}</span>
</li>`;
      })
      .join('')}</ol>`)
    .join('');

  const body = `
<section class="wrap page-head">
  <p class="plate-no">Changes</p>
  <h1>Who moved this week.</h1>
  <p class="lede">Every 15 minutes the index checks npm for new releases and rescans them. This page lists the releases that changed a score or the cryptography a package ships: new post-quantum code, classical code removed or added.</p>
  <p class="links"><a href="/changes.xml">Atom feed</a> · <a href="/api/changes">JSON</a></p>
</section>
<section class="wrap block">
  <dl class="facts">
    <div><dt>Packages moved, ${DAYS} days</dt><dd>${fmtInt(s.packages)}</dd></div>
    <div><dt>Scores up</dt><dd>${fmtInt(s.up)}</dd></div>
    <div><dt>Scores down</dt><dd>${fmtInt(s.down)}</dd></div>
    <div><dt>Added post-quantum code</dt><dd>${fmtInt(s.pqAdded)}</dd></div>
    <div><dt>Crossed into Ready</dt><dd>${fmtInt(s.ready)}</dd></div>
  </dl>
  ${list || '<p class="muted">No score moved in this window.</p>'}
  ${quiet ? `<p class="small muted">${fmtInt(quiet)} more releases were rescanned with the same score and the same cryptography.</p>` : ''}
  <h2 class="h3 change-day">TLS switches</h2>
  ${switchList(switches) || '<p class="muted">No site on the <a href="/tls">TLS board</a> has changed its key exchange in this window.</p>'}
</section>`;
  return page({
    title: 'Changes',
    description: `npm releases that changed their post-quantum readiness in the last ${DAYS} days: ${s.up} up, ${s.down} down, ${s.pqAdded} added post-quantum code.`,
    path: '/changes',
    active: '/changes',
    body,
  });
}

export async function changesFeed(env) {
  const rows = (await recentChanges(env.DB, { days: 30, limit: 100 })).filter((c) => c.from_score !== c.to_score || c.added.length || c.removed.length);
  const x = (s) => esc(String(s));
  const updated = rows[0]?.at || new Date().toISOString();
  const entries = rows
    .map((c) => `<entry>
  <id>${SITE}/changes#${c.id}</id>
  <title>${x(describe(c))}</title>
  <updated>${x(c.at)}</updated>
  <link href="${SITE}${pkgPath(c.name)}"/>
  <summary>${x(describe(c))}</summary>
</entry>`)
    .join('\n');
  return new Response(`<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>Yselo: post-quantum readiness changes</title>
<id>${SITE}/changes</id>
<link href="${SITE}/changes"/>
<link rel="self" href="${SITE}/changes.xml"/>
<updated>${x(updated)}</updated>
${entries}
</feed>`, { headers: { 'content-type': 'application/atom+xml; charset=utf-8', 'cache-control': 'public, max-age=900' } });
}

export async function changesJson(env, url) {
  const days = Math.max(1, Math.min(30, Number(url.searchParams.get('days')) || 7));
  const rows = await recentChanges(env.DB, { days, limit: 500 });
  const moved = rows.filter((c) => c.from_score !== c.to_score || c.added.length || c.removed.length);
  return { days, stats: changeStats(rows), changes: moved.map((c) => ({ ...c, text: describe(c), url: `${SITE}${pkgPath(c.name)}` })) };
}
