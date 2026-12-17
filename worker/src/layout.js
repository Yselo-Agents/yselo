import { CONFIG } from './config.js';
import { esc } from './lib.js';

const NAV = [
  ['/index', 'Index'],
  ['/scan', 'Scan'],
  ['/tls', 'TLS check'],
  ['/ssh', 'SSH check'],
  ['/web3', 'Web3 board'],
  ['/bounties', 'Fix targets'],
  ['/changes', 'Changes'],
  ['/docs', 'Docs'],
];

const MARK = `<svg class="mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M4 28A20 20 0 0 1 10.4 13.336L10.4 42.664A20 20 0 0 1 4 28ZM12.4 9.708A20 20 0 0 1 18.8 6.688L18.8 45.312A20 20 0 0 1 12.4 42.292ZM20.8 4.258A20 20 0 0 1 27.2 4.258L27.2 43.742A20 20 0 0 1 20.8 43.742ZM29.2 2.688A20 20 0 0 1 35.6 5.708L35.6 38.292A20 20 0 0 1 29.2 41.312ZM37.6 5.336A20 20 0 0 1 44 20L44 20A20 20 0 0 1 37.6 34.664Z"/></svg>`;

export function wordmark() {
  return `<a class="wordmark" href="/" aria-label="Yselo home">${MARK}<span>yselo</span></a>`;
}

function nav(active) {
  const links = NAV.map(([href, label]) => `<a href="${href}"${active === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<header class="top">
  <div class="wrap top-in">
    ${wordmark()}
    <nav class="primary" aria-label="Primary">${links}</nav>
    <div class="top-right">
      <a href="/token"${active === '/token' ? ' aria-current="page"' : ''}>Token</a>
      ${CONFIG.links.x ? `<a href="${esc(CONFIG.links.x)}" rel="noopener" aria-label="Yselo on X">X</a>` : ''}
      <a class="btn" href="/scan">Scan a repo</a>
      <button class="menu-btn" type="button" aria-expanded="false" aria-controls="sheet">Menu</button>
    </div>
  </div>
</header>
<div class="slim" aria-hidden="true">
  <div class="wrap slim-in">${wordmark()}<span class="slim-title"></span><a class="btn btn-sm" href="/scan" tabindex="-1">Scan a repo</a></div>
</div>
<div class="sheet" id="sheet" hidden>
  <nav aria-label="Menu">${NAV.map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}<a href="/token">Token</a>${CONFIG.links.x ? `<a href="${esc(CONFIG.links.x)}" rel="noopener">X</a>` : ''}<a href="/article">Article</a><a href="/methodology">Methodology</a><a href="/changelog">Changelog</a></nav>
</div>`;
}

function footer() {
  const l = CONFIG.links;
  const opt = (url, label) => (url ? `<a href="${esc(url)}" rel="noopener">${label}</a>` : '');
  return `<footer class="foot">
  <div class="wrap">
    <div class="foot-cols">
      <div>${wordmark()}<p class="foot-note">Post-quantum readiness for open source.</p></div>
      <div><h2>Product</h2><a href="/index">Index</a><a href="/scan">Scan</a><a href="/tls">TLS check</a><a href="/ssh">SSH check</a><a href="/web3">Web3 board</a><a href="/bounties">Fix targets</a><a href="/changes">Changes</a></div>
      <div><h2>Developers</h2><a href="/docs">Docs</a><a href="/docs#api">API</a><a href="/docs#rules">Rules</a>${opt(l.github, 'GitHub')}${opt(l.npm, 'npm package')}</div>
      <div><h2>Network</h2><a href="/token">Token</a>${opt(l.x, 'X')}</div>
      <div><h2>Yselo</h2><a href="/article">Article</a><a href="/methodology">Methodology</a><a href="/changelog">Changelog</a></div>
    </div>
    <div class="foot-ca">
      <span class="ca-label">$${CONFIG.ticker}</span>
      <code class="ca" id="ca" data-ca="${CONFIG.ca}">${CONFIG.ca}</code>
      <button class="copy" type="button" data-copy="${CONFIG.ca}">Copy</button>
      <span class="ca-chain">${CONFIG.chainName} · ${CONFIG.chainId}</span>
      <a href="${CONFIG.explorer}/token/${CONFIG.ca}" rel="noopener">Explorer</a>
      <a href="${CONFIG.pons}" rel="noopener">Pons</a>
    </div>
  </div>
</footer>`;
}

export function page({ title, description, path, active, body, og = '/og/home.png', jsonld = null, scripts = [] }) {
  const site = 'https://yselo.com';
  const fullTitle = title ? `${title} — Yselo` : 'Yselo — post-quantum readiness for open source';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${site}${esc(path)}">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="preload" href="/fonts/host-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/spline-sans-mono.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css?v=10">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Yselo">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${site}${esc(path)}">
<meta property="og:image" content="${site}${og}">
<meta name="twitter:card" content="summary_large_image">
${CONFIG.links.x ? `<meta name="twitter:site" content="@${esc(CONFIG.links.x.split('/').pop())}">` : ''}
<meta name="twitter:image" content="${site}${og}">
<meta name="theme-color" content="#F2F5F7">
<script>window.YSELO=${JSON.stringify({ ca: CONFIG.ca, chainId: CONFIG.chainId, chainName: CONFIG.chainName, ticker: CONFIG.ticker, explorer: CONFIG.explorer, rpc: CONFIG.rpc, pons: CONFIG.pons, bounties: CONFIG.contracts.YseloBounties || null })};</script>
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${nav(active)}
<main id="main" data-title="${esc(title || '')}">
${body}
</main>
${footer()}
<script src="/app.js?v=2" defer></script>
${scripts.map((s) => `<script src="${s}" defer></script>`).join('')}
</body>
</html>`;
}
