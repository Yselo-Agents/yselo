import { page } from '../layout.js';
import { boardRows, recentChecks, tlsChanges } from '../tls.js';
import { esc, fmtInt } from '../lib.js';

export const VERDICT = {
  hybrid: ['Post-quantum', 'A current browser gets X25519MLKEM768. Traffic recorded today stays closed to a future quantum computer.'],
  supported: ['Accepts post-quantum', 'Accepts X25519MLKEM768 when it is the only offer, but picks a classical group when a browser offers both.'],
  classical: ['Classical only', 'Offered X25519MLKEM768 alone, the server refuses it. Traffic recorded today can be decrypted once a large quantum computer exists.'],
  failed: ['No answer', 'The probe could not read a TLS answer from port 443.'],
};

const BADGE = {
  hybrid: ['X25519MLKEM768', '#0E8F6B'],
  supported: ['accepts pq', '#6F7F94'],
  classical: ['classical', '#C2410C'],
  failed: ['no answer', '#7D8CA0'],
};

export function tlsBadgeSvg(host, verdict) {
  const [value, color] = BADGE[verdict] || ['unknown', '#7D8CA0'];
  const label = 'pq tls';
  const w = (s) => Math.round(s.length * 6.8 + 14);
  const lw = w(label);
  const vw = w(value);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + vw}" height="20" role="img" aria-label="${label}: ${value}">
<title>${esc(host)} ${label}: ${value}</title>
<rect width="${lw}" height="20" fill="#0C1B2A"/><rect x="${lw}" width="${vw}" height="20" fill="${color}"/>
<g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" fill="#FFFFFF"><text x="${lw / 2}" y="14" text-anchor="middle">${label}</text><text x="${lw + vw / 2}" y="14" text-anchor="middle">${value}</text></g>
</svg>`;
}

export const switchText = (c) => `${c.host}: ${VERDICT[c.from_verdict][0].toLowerCase()} → ${VERDICT[c.to_verdict][0].toLowerCase()}${c.to_group ? ` (${c.to_group})` : ''}.`;

export function switchList(items) {
  if (!items.length) return '';
  return `<ol class="changes tls-switches">${items
    .map(
      (c) => `<li>
  <a class="pkg" href="/tls/${esc(c.host)}">${esc(c.host)}</a>
  <span class="ver mono">${esc(c.at.slice(0, 10))}</span>
  <span class="move">${chip(c.from_verdict)}<span class="arrow">→</span>${chip(c.to_verdict)}</span>
  <span class="rules mono">${esc(c.from_group || '—')} → ${esc(c.to_group || '—')}</span>
</li>`
    )
    .join('')}</ol>`;
}

const chip = (v) => (v ? `<span class="verdict v-${v}">${VERDICT[v][0]}</span>` : '<span class="verdict v-none">Queued</span>');
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

const form = (value = '', error = '') => `<form class="scan-form" action="/tls" method="get">
    <label for="host" class="sr-only">Domain</label>
    <input id="host" name="host" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="example.com" value="${esc(value)}" required>
    <button class="btn" type="submit">Check</button>
  </form>
  ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}`;

const rows = (items) =>
  items
    .map(
      (r) => `<tr>
  <td><a class="pkg" href="/tls/${esc(r.host)}">${esc(r.host)}</a></td>
  <td>${chip(r.verdict)}</td>
  <td class="mono">${esc(r.preferred || '—')}${r.via === 'cloudflare' ? ' <span class="muted">· Cloudflare edge</span>' : ''}</td>
  <td class="num">${r.checkedAt ? ago(r.checkedAt) : '—'}</td>
</tr>`
    )
    .join('');

export async function tlsPage(env, { value = '', error = '' } = {}) {
  const board = await boardRows(env.DB);
  const recent = await recentChecks(env.DB, 10);
  const switches = await tlsChanges(env.DB, { days: 30, limit: 20 });
  const all = board.flatMap(([, h]) => h).filter((r) => r.verdict && r.verdict !== 'failed');
  const n = (v) => all.filter((r) => r.verdict === v).length;
  const body = `
<section class="wrap page-head">
  <p class="plate-no">TLS check</p>
  <h1>Is the connection post-quantum?</h1>
  <p class="lede">Yselo opens a connection to the site the way a current browser does and reads which key exchange the server picks. X25519MLKEM768 keeps recorded traffic closed to a future quantum computer. X25519 or P-256 alone does not.</p>
  ${form(value, error)}
</section>
<section class="wrap block">
  <dl class="facts">
    <div><dt>Sites on the board</dt><dd>${fmtInt(all.length)}</dd></div>
    <div><dt>Post-quantum</dt><dd>${fmtInt(n('hybrid'))}</dd></div>
    <div><dt>Accepts, not preferred</dt><dd>${fmtInt(n('supported'))}</dd></div>
    <div><dt>Classical only</dt><dd>${fmtInt(n('classical'))}</dd></div>
  </dl>
  <h2 class="h3 change-day">Switches, last 30 days</h2>
  ${switchList(switches) || '<p class="muted">No site on the board has changed its key exchange since tracking started on 15 Dec 2026. A switch is recorded when two probes in a row agree.</p>'}
  ${board
    .map(
      ([group, items]) => `<h2 class="h3 change-day">${esc(group)}</h2>
  <table class="tls-board"><thead><tr><th>Domain</th><th>Verdict</th><th>Key exchange</th><th class="num">Checked</th></tr></thead><tbody>${rows(items)}</tbody></table>`
    )
    .join('')}
  ${recent.length ? `<h2 class="h3 change-day">Recently checked</h2><table class="tls-board"><thead><tr><th>Domain</th><th>Verdict</th><th>Key exchange</th><th class="num">Checked</th></tr></thead><tbody>${rows(recent)}</tbody></table>` : ''}
  <p class="small muted">Board domains are re-checked every hour. JSON: <a href="/api/tls?host=github.com">/api/tls?host=</a>. MCP tool: check_tls.</p>
</section>`;
  return page({
    title: 'TLS check: is the connection post-quantum?',
    description: `Which sites negotiate X25519MLKEM768: ${n('hybrid')} of ${all.length} exchanges, wallets, banks and developer services on the board do.`,
    path: '/tls',
    active: '/tls',
    body,
  });
}

const FIX = {
  classical: `<h2 class="h3">Turning it on</h2>
  <ul class="plain">
    <li><b>nginx, HAProxy, Apache on OpenSSL 3.5+</b>: X25519MLKEM768 is in the default group list. With an explicit list, put it first, for example <code>ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1;</code></li>
    <li><b>Go 1.24+</b>: crypto/tls negotiates it by default while <code>Config.CurvePreferences</code> is empty.</li>
    <li><b>Node.js 24</b>: ships OpenSSL 3.5 and negotiates it by default.</li>
    <li><b>Behind a CDN or load balancer</b>: the edge terminates TLS, so the setting lives there.</li>
  </ul>`,
};
FIX.supported = FIX.classical.replace('Turning it on', 'Making it the first choice');

export function tlsReport(r) {
  const [label, text] = VERDICT[r.verdict];
  const body = `
<article class="wrap plate">
  <header class="plate-head">
    <p class="plate-no">TLS check</p>
    <h1 class="pkg-title">${esc(r.host)}</h1>
    <p class="tls-verdict">${chip(r.verdict)}</p>
    <p class="lede">${esc(text)}</p>
    <dl class="facts">
      <div><dt>Key exchange a browser gets</dt><dd class="mono">${esc(r.preferred || '—')}</dd></div>
      <div><dt>Accepts X25519MLKEM768 alone</dt><dd>${r.pqAccepted ? 'Yes' : 'No'}</dd></div>
      <div><dt>Protocol</dt><dd>${esc(r.version || '—')}</dd></div>
      <div><dt>Checked</dt><dd><time datetime="${esc(r.checkedAt)}">${ago(r.checkedAt)}</time></dd></div>
    </dl>
    ${r.alert ? `<p class="small muted">Server answer: ${esc(r.alert)}.</p>` : ''}
    ${r.via === 'cloudflare' ? '<p class="small muted">Served through Cloudflare. Cloudflare Workers, where Yselo runs, cannot open sockets to Cloudflare addresses, so this verdict comes from the edge: Cloudflare negotiates X25519MLKEM768 with current browsers for the sites it serves.</p>' : ''}
  </header>
  <section class="block">
    ${FIX[r.verdict] || ''}
    <h2 class="h3">How the check works</h2>
    <p class="muted">Two TLS 1.3 ClientHello messages to port 443. The first offers X25519MLKEM768, X25519, P-256 and P-384, as Chrome and Firefox do; the group in the ServerHello is what a browser gets. The second offers X25519MLKEM768 only. No handshake is completed and nothing is sent after the hello. The probe code is public: <a href="https://github.com/Yselo-Agents/yselo/blob/main/core/tlsprobe.mjs" rel="noopener">core/tlsprobe.mjs</a>.</p>
    <p class="links"><a href="/tls/${esc(r.host)}?fresh=1" rel="nofollow">Check again</a> · <a href="/api/tls?host=${esc(r.host)}">JSON</a> · <a href="/tls">All sites</a></p>
  </section>
  <section class="block badge-block">
    <h2 class="h3">Badge</h2>
    <p><img src="/badge/tls/${esc(r.host)}.svg" alt="pq tls: ${esc(BADGE[r.verdict]?.[0] || 'unknown')}" height="20"></p>
    <pre><code>[![pq tls](https://yselo.com/badge/tls/${esc(r.host)}.svg)](https://yselo.com/tls/${esc(r.host)})</code></pre>
    <pre><code>&lt;a href="https://yselo.com/tls/${esc(r.host)}"&gt;&lt;img src="https://yselo.com/badge/tls/${esc(r.host)}.svg" alt="pq tls" height="20"&gt;&lt;/a&gt;</code></pre>
    <p class="small muted">The badge shows the latest check; a request for a result older than an hour triggers a new one.</p>
  </section>
  <section class="block">
    <h2 class="h3">Check another site</h2>
    ${form()}
  </section>
</article>`;
  return page({
    title: `${r.host}: ${label} TLS`,
    description: `${r.host} ${r.verdict === 'hybrid' ? 'negotiates X25519MLKEM768 with current browsers' : r.verdict === 'supported' ? 'accepts X25519MLKEM768 but prefers a classical group' : r.verdict === 'classical' ? 'uses classical key exchange only' : 'did not answer the TLS probe'}. Checked by Yselo.`,
    path: `/tls/${r.host}`,
    active: '/tls',
    body,
  });
}
