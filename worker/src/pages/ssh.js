import { page } from '../layout.js';
import { sshBoardRows, recentSsh } from '../ssh.js';
import { PQ_KEX } from '../../../core/sshprobe.mjs';
import { esc, fmtInt } from '../lib.js';

export const SSH_VERDICT = {
  mlkem: ['Post-quantum', 'OpenSSH 10 gets mlkem768x25519-sha256, the hybrid of ML-KEM-768 and X25519. A session recorded today, including the code pushed over it, stays closed to a future quantum computer.'],
  sntrup: ['Post-quantum, NTRU Prime', 'Clients get sntrup761x25519-sha512, a hybrid of NTRU Prime and X25519 available since OpenSSH 9.0. Post-quantum, though not the ML-KEM standard that OpenSSH 10 prefers.'],
  supported: ['Post-quantum, not used', 'The server lists a post-quantum method that OpenSSH clients do not pick, so sessions fall back to a classical one.'],
  classical: ['Classical only', 'No post-quantum key exchange is offered. A session recorded today can be decrypted once a large quantum computer exists. OpenSSH 10.1 and later print a warning when connecting.'],
  failed: ['No answer', 'The probe could not read an SSH greeting from this port.'],
};

const BADGE = {
  mlkem: ['mlkem768x25519', '#0E8F6B'],
  sntrup: ['sntrup761x25519', '#0E8F6B'],
  supported: ['pq unused', '#6F7F94'],
  classical: ['classical', '#C2410C'],
  failed: ['no answer', '#7D8CA0'],
};

export function sshBadgeSvg(target, verdict) {
  const [value, color] = BADGE[verdict] || ['unknown', '#7D8CA0'];
  const label = 'pq ssh';
  const w = (s) => Math.round(s.length * 6.8 + 14);
  const lw = w(label);
  const vw = w(value);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + vw}" height="20" role="img" aria-label="${label}: ${value}">
<title>${esc(target)} ${label}: ${value}</title>
<rect width="${lw}" height="20" fill="#0C1B2A"/><rect x="${lw}" width="${vw}" height="20" fill="${color}"/>
<g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" fill="#FFFFFF"><text x="${lw / 2}" y="14" text-anchor="middle">${label}</text><text x="${lw + vw / 2}" y="14" text-anchor="middle">${value}</text></g>
</svg>`;
}

const css = (v) => (v === 'mlkem' || v === 'sntrup' ? 'hybrid' : v);
const chip = (v) => (v ? `<span class="verdict v-${css(v)}">${SSH_VERDICT[v][0]}</span>` : '<span class="verdict v-none">Queued</span>');
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
const href = (t) => `/ssh/${esc(t)}`;

const form = (value = '', error = '') => `<form class="scan-form" action="/ssh" method="get">
    <label for="target" class="sr-only">SSH server</label>
    <input id="target" name="host" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="git@example.com or example.com:2222" value="${esc(value)}" required>
    <button class="btn" type="submit">Check</button>
  </form>
  ${error ? `<p class="form-error" role="alert">${esc(error)}</p>` : ''}`;

const rows = (items) =>
  items
    .map(
      (r) => `<tr>
  <td><a class="pkg" href="${href(r.target)}">${esc(r.target)}</a></td>
  <td>${chip(r.verdict)}</td>
  <td class="mono">${esc(r.chosen || '—')}${r.via === 'external' ? ' <span class="muted">· checked outside Cloudflare</span>' : ''}</td>
  <td class="num">${r.checkedAt ? ago(r.checkedAt) : '—'}</td>
</tr>`
    )
    .join('');

const table = (items) => `<table class="tls-board"><thead><tr><th>Server</th><th>Verdict</th><th>Key exchange OpenSSH 10 gets</th><th class="num">Checked</th></tr></thead><tbody>${rows(items)}</tbody></table>`;

export async function sshPage(env, { value = '', error = '' } = {}) {
  const board = await sshBoardRows(env.DB);
  const recent = await recentSsh(env.DB, 10);
  const all = board.flatMap(([, t]) => t).filter((r) => r.verdict && r.verdict !== 'failed');
  const pq = all.filter((r) => r.verdict === 'mlkem' || r.verdict === 'sntrup').length;
  const n = (v) => all.filter((r) => r.verdict === v).length;
  const body = `
<section class="wrap page-head">
  <p class="plate-no">SSH check</p>
  <h1>Is git push post-quantum?</h1>
  <p class="lede">Yselo opens port 22 and reads the key exchange methods the server offers before any login. mlkem768x25519-sha256 keeps a recorded session, and the code pushed over it, closed to a future quantum computer. curve25519 or Diffie-Hellman alone does not.</p>
  ${form(value, error)}
</section>
<section class="wrap block">
  <dl class="facts">
    <div><dt>Servers on the board</dt><dd>${fmtInt(all.length)}</dd></div>
    <div><dt>Post-quantum</dt><dd>${fmtInt(pq)}</dd></div>
    <div><dt>ML-KEM</dt><dd>${fmtInt(n('mlkem'))}</dd></div>
    <div><dt>Classical only</dt><dd>${fmtInt(n('classical'))}</dd></div>
  </dl>
  ${board.map(([group, items]) => `<h2 class="h3 change-day">${esc(group)}</h2>${table(items)}`).join('')}
  ${recent.length ? `<h2 class="h3 change-day">Recently checked</h2>${table(recent)}` : ''}
  <h2 class="h3 change-day">Your side</h2>
  <p class="muted">The client has to offer it too. <code>ssh -Q kex</code> lists what your OpenSSH supports: mlkem768x25519-sha256 needs 9.9 or later, sntrup761x25519-sha512 needs 9.0. <code>ssh -v git@github.com</code> prints the method a session actually uses on the <code>kex: algorithm:</code> line.</p>
  <p class="small muted">Board servers are re-checked every hour. JSON: <a href="/api/ssh?host=github.com">/api/ssh?host=</a>. MCP tool: check_ssh.</p>
</section>`;
  return page({
    title: 'SSH check: is git push post-quantum?',
    description: `Which git hosts offer post-quantum SSH key exchange: ${pq} of ${all.length} servers on the board do.`,
    path: '/ssh',
    active: '/ssh',
    body,
  });
}

const FIX = `<h2 class="h3">Turning it on</h2>
  <ul class="plain">
    <li><b>OpenSSH 10.0+</b>: mlkem768x25519-sha256 is the default. 9.9 supports it, 9.0 to 9.8 offer sntrup761x25519-sha512. With an explicit list in <code>sshd_config</code>, put them first: <code>KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,curve25519-sha256</code></li>
    <li><b>Go, golang.org/x/crypto/ssh</b>: current releases offer mlkem768x25519-sha256 by default; update the module.</li>
    <li><b>Appliances and hosted git</b>: the setting lives with the vendor. The OpenSSH 10.1 client warning is a concrete reason to ask.</li>
  </ul>`;

export function sshReport(r) {
  const [label, text] = SSH_VERDICT[r.verdict];
  const body = `
<article class="wrap plate">
  <header class="plate-head">
    <p class="plate-no">SSH check</p>
    <h1 class="pkg-title">${esc(r.target)}</h1>
    <p class="tls-verdict">${chip(r.verdict)}</p>
    <p class="lede">${esc(text)}</p>
    <dl class="facts">
      <div><dt>Key exchange OpenSSH 10 gets</dt><dd class="mono">${esc(r.chosen || '—')}</dd></div>
      <div><dt>Post-quantum methods offered</dt><dd>${fmtInt(r.pq.length)}</dd></div>
      <div><dt>Server</dt><dd class="mono">${esc(r.banner ? r.banner.replace(/^SSH-2\.0-/, '') : '—')}</dd></div>
      <div><dt>Checked</dt><dd><time datetime="${esc(r.checkedAt)}">${ago(r.checkedAt)}</time></dd></div>
    </dl>
    ${r.via === 'external' ? `<p class="small muted">This server's SSH port sits on a Cloudflare address, and Cloudflare Workers, where Yselo runs, cannot open sockets to Cloudflare addresses. The result was read from outside Cloudflare with the same probe: <code>node worker/test/sshprobe.check.mjs ${esc(r.target)}</code> in the public repo, or <code>ssh -v git@${esc(r.target.split(':')[0])}</code>.</p>` : ''}
    ${r.error ? `<p class="small muted">${esc(r.error[0].toUpperCase() + r.error.slice(1))}. Servers behind Cloudflare addresses cannot be reached from Cloudflare Workers, where Yselo runs.</p>` : ''}
  </header>
  <section class="block">
    ${r.kex.length ? `<h2 class="h3">Offered key exchange, in server order</h2>
    <ul class="plain mono">${r.kex.map((k) => `<li>${esc(k)}${PQ_KEX[k] ? ` <span class="verdict v-hybrid">${esc(PQ_KEX[k])}</span>` : ''}</li>`).join('')}</ul>
    <p class="small muted">Host key types: ${esc(r.hostKeys.join(', ') || '—')}. Host keys sign the handshake live, so a recording does not help forge them later; the key exchange is what protects recorded traffic.</p>` : ''}
    ${r.verdict === 'classical' || r.verdict === 'supported' ? FIX : ''}
    <h2 class="h3">How the check works</h2>
    <p class="muted">A TCP connection to the SSH port, a version line, and one read: the server's KEXINIT message, which SSH sends in clear text before any key exchange or login. The verdict is the first method in the OpenSSH 10 client order that the server lists, which is what <code>ssh -v</code> reports on its <code>kex: algorithm:</code> line. Nothing else is sent. The probe code is public: <a href="https://github.com/Yselo-Agents/yselo/blob/main/core/sshprobe.mjs" rel="noopener">core/sshprobe.mjs</a>.</p>
    <p class="links"><a href="${href(r.target)}?fresh=1" rel="nofollow">Check again</a> · <a href="/api/ssh?host=${esc(r.target)}">JSON</a> · <a href="/ssh">All servers</a></p>
  </section>
  ${r.verdict !== 'failed' ? `<section class="block badge-block">
    <h2 class="h3">Badge</h2>
    <p><img src="/badge/ssh/${esc(r.target)}.svg" alt="pq ssh: ${esc(BADGE[r.verdict]?.[0] || 'unknown')}" height="20"></p>
    <pre><code>[![pq ssh](https://yselo.com/badge/ssh/${esc(r.target)}.svg)](https://yselo.com/ssh/${esc(r.target)})</code></pre>
  </section>` : ''}
  <section class="block">
    <h2 class="h3">Check another server</h2>
    ${form()}
  </section>
</article>`;
  return page({
    title: `${r.target}: ${label} SSH`,
    description: `${r.target} ${r.verdict === 'mlkem' ? 'offers mlkem768x25519-sha256 to OpenSSH 10 clients' : r.verdict === 'sntrup' ? 'offers sntrup761x25519-sha512' : r.verdict === 'classical' ? 'offers classical SSH key exchange only' : r.verdict === 'supported' ? 'lists a post-quantum method OpenSSH does not use' : 'did not answer the SSH probe'}. Checked by Yselo.`,
    path: `/ssh/${r.target}`,
    active: '/ssh',
    body,
  });
}
