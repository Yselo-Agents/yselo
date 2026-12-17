import { home } from './pages/home.js';
import { indexPage } from './pages/index-page.js';
import { platePage, badgeSvg } from './pages/plate.js';
import { scanPage, reportPage, cbom } from './pages/scan.js';
import { targetsPage, tokenPage, docsPage, methodologyPage, changelogPage, notFoundPage } from './pages/misc.js';
import { articlePage } from './pages/article.js';
import { field, getPackage, listPackages, packageHistory } from './db.js';
import { scanRepo, scanLockfile, getScan, InputError, refreshPackages, rollupDay } from './scanner.js';
import { html, json } from './lib.js';
import { mcp } from './mcp.js';
import { changesPage, changesFeed, changesJson } from './pages/changes.js';
import { tlsPage, tlsReport, tlsBadgeSvg, switchText } from './pages/tls.js';
import { badgeVerdict, checkHost, normalizeHost, refreshBoard, tlsChanges } from './tls.js';
import { sshPage, sshReport, sshBadgeSvg } from './pages/ssh.js';
import { claimChecks, PR_RE, repoOf } from '../../core/claimcheck.mjs';
import { checkSsh, normalizeSshTarget, refreshSshBoard, sshBadgeVerdict } from './ssh.js';
import { web3Page, web3Json } from './pages/web3.js';
import { refreshWeb3Board } from './web3-board.js';

const SCAN_LIMIT_PER_HOUR = 30;

async function rateLimited(env, request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const since = new Date(Date.now() - 3600e3).toISOString();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS scan_ips (ip TEXT, at TEXT)').run();
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM scan_ips WHERE ip = ? AND at > ?').bind(ip, since).first())?.n || 0;
  if (n >= SCAN_LIMIT_PER_HOUR) return true;
  await env.DB.prepare('INSERT INTO scan_ips (ip, at) VALUES (?, ?)').bind(ip, new Date().toISOString()).run();
  return false;
}

function csv(rows) {
  const head = 'rank,name,version,weekly_downloads,score,classical_weight,pq_weight,worst_rule';
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  return [head, ...rows.map((r) => [r.rank, q(r.name), q(r.version), r.weekly, r.score, r.classical, r.pq, q(r.worst)].join(','))].join('\n');
}

async function readRepoInput(request) {
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) return (await request.json().catch(() => ({}))).repo;
  const form = await request.formData().catch(() => null);
  return form?.get('repo');
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;
  const db = env.DB;

  if (url.hostname === 'www.yselo.com') return Response.redirect(`https://yselo.com${url.pathname}${url.search}`, 301);
  if (path === '/mcp') return mcp(request, env, rateLimited);

  if (method === 'GET' && path === '/') return html(await home(env));
  if (method === 'GET' && path === '/index') return html(await indexPage(env, url));
  if (method === 'GET' && path === '/bounties') return html(await targetsPage(env, url));
  if (method === 'GET' && path === '/token') return html(await tokenPage());
  if (method === 'GET' && path === '/docs') return html(await docsPage(env));
  if (method === 'GET' && path === '/article') return html(await articlePage(env));
  if (method === 'GET' && path === '/methodology') return html(await methodologyPage(env));
  if (method === 'GET' && path === '/changelog') return html(changelogPage());
  if (method === 'GET' && path === '/changes') return html(await changesPage(env), 200, { 'cache-control': 'public, max-age=300' });
  if (method === 'GET' && path === '/changes.xml') return changesFeed(env);
  if (method === 'GET' && path === '/api/changes') return json(await changesJson(env, url), 200, { 'cache-control': 'public, max-age=300' });

  if (method === 'GET' && path.startsWith('/badge/tls/') && path.endsWith('.svg')) {
    const input = decodeURIComponent(path.slice(11, -4));
    const r = await badgeVerdict(db, input, { allowProbe: async () => !(await rateLimited(env, request)), waitUntil: (p) => ctx.waitUntil(p) }).catch(() => null);
    return new Response(tlsBadgeSvg(input, r?.verdict), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600' } });
  }
  if (method === 'GET' && path === '/api/tls/changes') {
    const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 30));
    const rows = await tlsChanges(db, { days, limit: 200 });
    return json({ days, changes: rows.map((c) => ({ ...c, text: switchText(c), url: `${url.origin}/tls/${c.host}` })) }, 200, { 'cache-control': 'public, max-age=300' });
  }
  if (method === 'GET' && (path === '/tls' || path.startsWith('/tls/') || path === '/api/tls')) {
    const api = path === '/api/tls';
    const input = path.startsWith('/tls/') ? decodeURIComponent(path.slice(5)) : url.searchParams.get('host');
    if (!api && !input) return html(await tlsPage(env));
    try {
      const host = normalizeHost(input);
      if (path === '/tls') return Response.redirect(`${url.origin}/tls/${host}`, 303);
      const r = await checkHost(db, host, { fresh: url.searchParams.has('fresh'), allowProbe: async () => !(await rateLimited(env, request)) });
      return api ? json(r, 200, { 'access-control-allow-origin': '*' }) : html(tlsReport(r));
    } catch (e) {
      const msg = e instanceof InputError ? e.message : 'The check could not finish. Try again in a minute.';
      if (api) return json({ error: msg }, 400);
      return html(await tlsPage(env, { value: String(input || ''), error: msg }), 400);
    }
  }

  if (method === 'GET' && path === '/web3') return html(await web3Page(env), 200, { 'cache-control': 'public, max-age=300' });
  if (method === 'GET' && path === '/api/web3') return json(await web3Json(env), 200, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' });
  if (method === 'GET' && path === '/claimcheck.mjs') {
    // The browser runs the same rules as core/claimcheck.mjs: the Robinhood RPC refuses Worker addresses, so logs are read client-side.
    const src = `const __name = (f) => f;\nexport const PR_RE = ${PR_RE};\nexport ${repoOf};\nexport ${claimChecks};\n`;
    return new Response(src, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
  }
  if (method === 'GET' && path.startsWith('/badge/ssh/') && path.endsWith('.svg')) {
    const input = decodeURIComponent(path.slice(11, -4));
    const r = await sshBadgeVerdict(db, input, { allowProbe: async () => !(await rateLimited(env, request)), waitUntil: (p) => ctx.waitUntil(p) }).catch(() => null);
    return new Response(sshBadgeSvg(input, r?.verdict), { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600' } });
  }
  if (method === 'GET' && (path === '/ssh' || path.startsWith('/ssh/') || path === '/api/ssh')) {
    const api = path === '/api/ssh';
    const input = path.startsWith('/ssh/') ? decodeURIComponent(path.slice(5)) : url.searchParams.get('host');
    if (!api && !input) return html(await sshPage(env));
    try {
      const target = normalizeSshTarget(input);
      if (path === '/ssh') return Response.redirect(`${url.origin}/ssh/${target}`, 303);
      const r = await checkSsh(db, target, { fresh: url.searchParams.has('fresh'), allowProbe: async () => !(await rateLimited(env, request)) });
      return api ? json(r, 200, { 'access-control-allow-origin': '*' }) : html(sshReport(r));
    } catch (e) {
      const msg = e instanceof InputError ? e.message : 'The check could not finish. Try again in a minute.';
      if (api) return json({ error: msg }, 400);
      return html(await sshPage(env, { value: String(input || ''), error: msg }), 400);
    }
  }

  if (path.startsWith('/p/npm/')) {
    const name = decodeURIComponent(path.slice(7));
    const out = await platePage(env, name);
    return out ? html(out) : html(notFoundPage(path), 404);
  }

  if (path.startsWith('/badge/npm/') && path.endsWith('.svg')) {
    const name = decodeURIComponent(path.slice(11, -4));
    const p = await db.prepare('SELECT score FROM packages WHERE name = ?').bind(name).first();
    return new Response(badgeSvg(name, p ? p.score : null), {
      headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600' },
    });
  }

  if (path === '/scan' && method === 'GET') return html(await scanPage(env));
  if (path === '/scan' && method === 'POST') {
    const repo = await readRepoInput(request);
    try {
      if (await rateLimited(env, request)) throw new InputError('Scan limit reached for this hour. Try again later.');
      const id = await scanRepo(db, repo);
      return Response.redirect(`${url.origin}/scan/${id}`, 303);
    } catch (e) {
      const msg = e instanceof InputError ? e.message : 'The scan could not finish. Try again in a minute.';
      return html(await scanPage(env, { error: msg, value: String(repo || '') }), 400);
    }
  }
  if (path === '/scan/lockfile' && method === 'POST') {
    try {
      const form = await request.formData();
      const file = form.get('file');
      if (!file || typeof file === 'string') throw new InputError('Choose a lockfile first.');
      const id = await scanLockfile(db, await file.text(), file.name);
      return Response.redirect(`${url.origin}/scan/${id}`, 303);
    } catch (e) {
      const msg = e instanceof InputError ? e.message : 'The lockfile could not be read.';
      return html(await scanPage(env, { error: msg }), 400);
    }
  }
  if (path.startsWith('/scan/') && method === 'GET') {
    const id = path.slice(6);
    const r = /^[a-z0-9]{6,16}$/.test(id) ? await getScan(db, id) : null;
    return r ? html(reportPage(id, r), 200, { 'cache-control': 'public, max-age=300' }) : html(notFoundPage(path), 404);
  }

  // API
  if (path === '/api/field' && method === 'GET') {
    const rows = await field(db, url.searchParams.get('date'));
    return json({ count: rows.length, names: rows.map((r) => r.name), scores: rows.map((r) => r.score), worst: rows.map((r) => r.worst) }, 200, { 'cache-control': 'public, max-age=300' });
  }
  if (path === '/api/packages' && method === 'GET') {
    const q = url.searchParams;
    return json(await listPackages(db, { page: Number(q.get('page')) || 1, per: Math.min(200, Number(q.get('per')) || 50), sort: q.get('sort') || 'rank', band: q.get('band') || '', family: q.get('family') || '', q: q.get('q') || '' }));
  }
  if (path.startsWith('/api/package/') && method === 'GET') {
    const name = decodeURIComponent(path.slice(13));
    const p = await getPackage(db, name);
    if (!p) return json({ error: 'not in index' }, 404);
    return json({ ...p, history: await packageHistory(db, name) });
  }
  if (path === '/api/snapshot.json' || path === '/api/snapshot.csv') {
    const { results } = await db.prepare('SELECT rank, name, version, weekly, score, classical, pq, worst, scanned_at FROM packages ORDER BY rank').all();
    if (path.endsWith('.csv')) return new Response(csv(results), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="yselo-index.csv"' } });
    return json({ generatedAt: new Date().toISOString(), count: results.length, packages: results });
  }
  if (path === '/api/scan' && method === 'POST') {
    try {
      if (await rateLimited(env, request)) return json({ error: 'Scan limit reached for this hour.' }, 429);
      const id = await scanRepo(db, await readRepoInput(request));
      return json({ id, url: `${url.origin}/scan/${id}`, result: await getScan(db, id) });
    } catch (e) {
      return json({ error: e instanceof InputError ? e.message : 'The scan could not finish. Try again in a minute.' }, e instanceof InputError ? 400 : 502);
    }
  }
  if (path === '/api/scan/lockfile' && method === 'POST') {
    try {
      const id = await scanLockfile(db, await request.text(), request.headers.get('x-filename') || '');
      return json({ id, url: `${url.origin}/scan/${id}`, result: await getScan(db, id) });
    } catch (e) {
      return json({ error: e instanceof InputError ? e.message : 'The lockfile could not be read.' }, 400);
    }
  }
  if (path.startsWith('/api/scan/') && method === 'GET') {
    const rest = path.slice(10);
    const isCbom = rest.endsWith('/cbom.json');
    const id = isCbom ? rest.slice(0, -10) : rest;
    const r = await getScan(db, id);
    if (!r) return json({ error: 'not found' }, 404);
    return json(isCbom ? cbom(id, r) : r);
  }

  if (path === '/robots.txt') return new Response('User-agent: *\nAllow: /\nSitemap: https://yselo.com/sitemap.xml\n');
  if (path === '/sitemap.xml') {
    const { results } = await db.prepare('SELECT name FROM packages ORDER BY rank').all();
    const urls = ['/', '/index', '/scan', '/bounties', '/changes', '/tls', '/ssh', '/web3', '/docs', '/article', '/methodology', '/changelog', '/token', ...results.map((r) => `/p/npm/${r.name.split('/').map(encodeURIComponent).join('/')}`)];
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>https://yselo.com${u}</loc></url>`).join('')}</urlset>`, { headers: { 'content-type': 'application/xml' } });
  }

  return html(notFoundPage(path), 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (e) {
      console.error(e);
      return new Response('Something went wrong on our side.', { status: 500 });
    }
  },
  async scheduled(event, env, ctx) {
    if (event.cron === '5 0 * * *') ctx.waitUntil(rollupDay(env.DB));
    else ctx.waitUntil(Promise.all([refreshPackages(env.DB, 20), refreshBoard(env.DB, 12), refreshSshBoard(env.DB, 8), refreshWeb3Board(env.DB, 2)]));
  },
};
