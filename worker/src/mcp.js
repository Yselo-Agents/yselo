// Remote MCP server (Streamable HTTP, stateless, JSON responses) at /mcp.
import { RULES, FAMILIES } from '../../core/rules.mjs';
import { FIX_LANGS, fixFor, langFor } from '../../core/fixes.mjs';
import { BANDS, fixTargets, getPackage } from './db.js';
import { scanRepo, scanLockfile, getScan, InputError } from './scanner.js';
import { bountyState, fmtUnits } from './chain.js';
import { CONFIG } from './config.js';
import { pkgPath } from './lib.js';
import { changesJson } from './pages/changes.js';
import { VERDICT } from './pages/tls.js';
import { checkHost } from './tls.js';
import { SSH_VERDICT } from './pages/ssh.js';
import { checkSsh } from './ssh.js';

const SITE = 'https://yselo.com';
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));
const band = (s) => (s === null || s === undefined ? 'no classical or post-quantum code' : BANDS.find((b) => s >= b[2] && s <= b[3])?.[1] || '');
const ruleTitle = (id) => RULE_BY_ID[id]?.title || id;
const FENCE = { js: 'js', go: 'go', py: 'python', sh: 'sh' };

const TOOLS = [
  {
    name: 'scan_repo',
    title: 'Scan a GitHub repository',
    description: 'Reads a public GitHub repository and returns its post-quantum readiness score (0-100), every classical signature, JWT, key-exchange, certificate and EVM-signing finding with file and line, the migration path for each, and the indexed npm dependencies that score lowest.',
    inputSchema: { type: 'object', properties: { repo: { type: 'string', description: 'owner/repo, owner/repo@ref or a github.com URL' } }, required: ['repo'] },
  },
  {
    name: 'check_package',
    title: 'Check an npm package',
    description: 'Returns the readiness score, findings with file and line, migration paths and open fix bounties for one npm package from the Yselo index of 1,000 packages that sign, verify or exchange keys.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'npm package name, e.g. jsonwebtoken or @noble/curves' } }, required: ['name'] },
  },
  {
    name: 'check_dependencies',
    title: 'Check a lockfile',
    description: 'Matches every package in a package-lock.json, pnpm-lock.yaml or yarn.lock against the index. For each indexed dependency it says whether the installed version is behind the scored release (bump), already on a release that still scores under 80 (fix the calling code), or current.',
    inputSchema: {
      type: 'object',
      properties: { lockfile: { type: 'string', description: 'Full text of the lockfile' }, filename: { type: 'string', description: 'package-lock.json, pnpm-lock.yaml or yarn.lock' } },
      required: ['lockfile'],
    },
  },
  {
    name: 'migration_guide',
    title: 'Migration path for a finding',
    description: 'Explains one Yselo rule (for example kex-ecdh, sig-node, jwt-rsa, cert-curve), the post-quantum migration path, and runnable hybrid fix code in JavaScript, Go, Python or OpenSSL: ML-DSA-65 next to the classical signature, ML-KEM-768 + X25519 key agreement, ML-DSA JWT, ML-DSA certificates.',
    inputSchema: {
      type: 'object',
      properties: {
        rule: { type: 'string', enum: RULES.map((r) => r.id) },
        language: { type: 'string', enum: Object.keys(FIX_LANGS), description: 'js, go, py or sh (OpenSSL). Omit for every language.' },
      },
      required: ['rule'],
    },
  },
  {
    name: 'fix_targets',
    title: 'Highest-reach fixes',
    description: 'Ranks indexed npm packages scoring under 80 by classical call sites, distance from a full score and weekly downloads: the fixes that remove the most quantum-vulnerable code from the ecosystem.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 } } },
  },
  {
    name: 'check_tls',
    title: 'Post-quantum TLS check',
    description: 'Connects to a domain on port 443 the way a current browser does and reports whether the server negotiates the hybrid post-quantum key exchange X25519MLKEM768, accepts it only when it is the sole offer, or uses classical X25519 / P-256 only.',
    inputSchema: { type: 'object', properties: { host: { type: 'string', description: 'Domain, e.g. github.com' } }, required: ['host'] },
  },
  {
    name: 'check_ssh',
    title: 'Post-quantum SSH check',
    description: 'Reads the key exchange methods an SSH server offers before login and reports what an OpenSSH 10 client gets: mlkem768x25519-sha256 (ML-KEM hybrid), sntrup761x25519-sha512 (NTRU Prime hybrid) or classical only. Accepts host, host:port or git@host:owner/repo.',
    inputSchema: { type: 'object', properties: { host: { type: 'string', description: 'SSH server, e.g. github.com, git@gitlab.com:owner/repo.git or example.com:2222' } }, required: ['host'] },
  },
  {
    name: 'recent_changes',
    title: 'Recent readiness changes',
    description: 'npm releases from the index that changed their post-quantum readiness in the last N days: score moves, post-quantum code added, classical code added or removed.',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 30, default: 7 } } },
  },
  {
    name: 'list_bounties',
    title: 'Open fix bounties',
    description: `Lists ETH bounties held by the YseloBounties contract on ${CONFIG.chainName} for fixing specific findings, with amounts, deadlines and the claim page.`,
    inputSchema: { type: 'object', properties: {} },
  },
];

function findingLines(findings, { link = null, samples = 3 } = {}) {
  return findings.map((f) => {
    const r = RULE_BY_ID[f.rule];
    const head = `- ${r?.title || f.rule} [${f.rule}] · ${f.severity === 'pq' ? 'post-quantum' : f.severity} · ${FAMILIES[f.family] || f.family} · ${f.count} site${f.count === 1 ? '' : 's'}`;
    const seen = new Set();
    const uniq = (f.samples || []).filter((s) => !seen.has(`${s.file}:${s.line}`) && seen.add(`${s.file}:${s.line}`));
    const locs = uniq.slice(0, samples).map((s) => `    ${s.file}:${s.line}${link ? ` ${link(s)}` : ''}\n      ${String(s.snippet).slice(0, 160)}`);
    const path = r?.path ? `    Migration: ${r.path}` : '';
    const fix = fixFor(r);
    const code = fix ? `    Fix code: migration_guide rule=${f.rule} language=${langFor(fix, uniq.map((s) => s.file))}` : '';
    return [head, ...locs, path, code].filter(Boolean).join('\n');
  }).join('\n');
}

function depLines(deps, n = 10) {
  const rank = { bump: 0, patch: 1, unscanned: 2, current: 3 };
  const low = [...(deps || [])].sort((a, b) => (rank[a.action] ?? 9) - (rank[b.action] ?? 9) || a.score - b.score).slice(0, n);
  return low.map((d) => `- ${d.name}: ${d.score}/100${d.advice ? `. ${d.advice}` : d.worst ? `, worst ${ruleTitle(d.worst)}` : ''} ${SITE}${pkgPath(d.name)}`).join('\n');
}

async function openBounties() {
  const s = await bountyState().catch(() => null);
  const now = Date.now() / 1000;
  return (s?.bounties || []).filter((b) => b.status === 1 && b.deadline >= now);
}

const handlers = {
  async scan_repo(env, { repo }, ctx) {
    if (await ctx.limited()) throw new InputError('Scan limit reached for this hour. Try again later.');
    const id = await scanRepo(env.DB, repo);
    const r = await getScan(env.DB, id);
    const link = (s) => `${r.url}/blob/${r.ref || 'HEAD'}/${s.file}#L${s.line}`;
    return [
      `${r.target}: ${r.score === null ? 'no signing, key-exchange or post-quantum code found' : `readiness ${r.score}/100 (${band(r.score)})`}`,
      `Files read: ${r.files}${r.truncated ? ' (repository truncated at the size limit)' : ''}. Weighted classical ${r.classical}, post-quantum ${r.pq}.`,
      r.findings?.length ? `\nFindings:\n${findingLines(r.findings, { link })}` : '',
      r.deps?.length ? `\nIndexed dependencies, lowest score first:\n${depLines(r.deps)}` : '',
      `\nReport: ${SITE}/scan/${id}\nCycloneDX CBOM: ${SITE}/api/scan/${id}/cbom.json`,
    ].filter(Boolean).join('\n');
  },

  async check_package(env, { name }) {
    const p = await getPackage(env.DB, String(name || '').trim());
    if (!p) throw new InputError(`${name} is not in the index. The index covers 1,000 npm packages that sign, verify or exchange keys. Use scan_repo for its GitHub repository.`);
    const unpkg = (s) => `https://unpkg.com/${p.name}@${p.version}/${s.file}#L${s.line}`;
    const bounties = (await openBounties()).filter((b) => b.target.startsWith(`npm:${p.name}#`));
    return [
      `${p.name}@${p.version}: readiness ${p.score}/100 (${band(p.score)}). Index rank ${p.rank}, ${p.weekly.toLocaleString('en-US')} weekly downloads.`,
      p.findings.length ? `\nFindings:\n${findingLines(p.findings, { link: unpkg })}` : '',
      p.index_dependents?.length ? `\nIndexed packages that depend on it: ${p.index_dependents.length} (${p.index_dependents.slice(0, 8).join(', ')}${p.index_dependents.length > 8 ? ', …' : ''})` : '',
      bounties.length ? `\nOpen fix bounties:\n${bounties.map((b) => `- #${b.id}: ${fmtUnits(b.amount)} ETH for ${ruleTitle(b.target.split('#')[1])}`).join('\n')}` : '',
      `\nPage: ${SITE}${pkgPath(p.name)}\nBadge: [![Yselo readiness](${SITE}/badge/npm/${p.name}.svg)](${SITE}${pkgPath(p.name)})`,
    ].filter(Boolean).join('\n');
  },

  async check_dependencies(env, { lockfile, filename = '' }) {
    const id = await scanLockfile(env.DB, String(lockfile || ''), filename);
    const r = await getScan(env.DB, id);
    return [
      `${r.format}: ${r.packages} packages, ${r.deps.length} of them in the index. ${r.score === null ? '' : `Average readiness of the indexed ones: ${r.score}/100.`}`,
      r.deps.length ? `\nLowest-scoring dependencies:\n${depLines(r.deps, 15)}` : '\nNone of these packages are in the index.',
      `\nReport: ${SITE}/scan/${id}\nCycloneDX CBOM: ${SITE}/api/scan/${id}/cbom.json`,
    ].join('\n');
  },

  async migration_guide(env, { rule, language }) {
    const r = RULE_BY_ID[rule];
    if (!r) throw new InputError(`Unknown rule. Use one of: ${RULES.map((x) => x.id).join(', ')}`);
    const fix = fixFor(r);
    const langs = fix ? Object.keys(FIX_LANGS).filter((l) => fix[l]) : [];
    if (language && fix && !fix[language]) throw new InputError(`No ${language} code for ${r.id}. Available: ${langs.join(', ')}`);
    const shown = language ? [language] : langs;
    return [
      `${r.title} [${r.id}]`,
      `Family: ${FAMILIES[r.family]}. Severity: ${r.severity}.`,
      r.path ? `Migration: ${r.path}` : 'This is post-quantum code. It raises the score.',
      fix ? `\nFix code. ${fix.note} Each snippet runs as-is and prints true.` : '',
      ...shown.map((l) => `\n${FIX_LANGS[l]}:\n\`\`\`${FENCE[l]}\n${fix[l].trimEnd()}\n\`\`\``),
      `\nRules and file selection: ${SITE}/docs#rules`,
    ].filter(Boolean).join('\n');
  },

  async fix_targets(env, { limit = 10 }) {
    const n = Math.max(1, Math.min(25, Number(limit) || 10));
    const { total, rows } = await fixTargets(env.DB, n);
    return [
      `Top ${rows.length} of ${total} fix targets (score under 80), ranked by classical sites × (1 − score/100) × (1 + log10 weekly downloads):`,
      ...rows.map((t, i) => `${i + 1}. ${t.name}: ${t.score}/100, worst ${ruleTitle(t.worst)}, ${t.classical} weighted classical, ${t.weekly.toLocaleString('en-US')}/wk ${SITE}${pkgPath(t.name)}`),
      `\nFull list: ${SITE}/bounties`,
    ].join('\n');
  },

  async check_tls(env, { host }, ctx) {
    const r = await checkHost(env.DB, host, { allowProbe: async () => !(await ctx.limited()) });
    return [
      `${r.host}: ${VERDICT[r.verdict][0]}. ${VERDICT[r.verdict][1]}`,
      `Key exchange a browser gets: ${r.preferred || 'none'}. Accepts X25519MLKEM768 alone: ${r.pqAccepted ? 'yes' : 'no'}. Protocol: ${r.version || 'unknown'}.${r.alert ? ` Server answer: ${r.alert}.` : ''}${r.via === 'cloudflare' ? ' Served through Cloudflare; verdict from the Cloudflare edge, not a direct probe.' : ''}`,
      `Checked ${r.checkedAt}. Report: ${SITE}/tls/${r.host}`,
    ].join('\n');
  },

  async check_ssh(env, { host }, ctx) {
    const r = await checkSsh(env.DB, host, { allowProbe: async () => !(await ctx.limited()) });
    if (r.verdict === 'failed') return `${r.target}: no SSH answer (${r.error}).`;
    return [
      `${r.target}: ${SSH_VERDICT[r.verdict][0]}. ${SSH_VERDICT[r.verdict][1]}`,
      `Key exchange OpenSSH 10 gets: ${r.chosen || 'none'}. Post-quantum methods offered: ${r.pq.join(', ') || 'none'}. Server: ${r.banner}.`,
      `Checked ${r.checkedAt}. Report: ${SITE}/ssh/${r.target}`,
    ].join('\n');
  },

  async recent_changes(env, { days = 7 }) {
    const j = await changesJson(env, new URL(`${SITE}/api/changes?days=${Number(days) || 7}`));
    const s = j.stats;
    return [
      `Last ${j.days} days: ${s.packages} packages moved, ${s.up} scores up, ${s.down} down, ${s.pqAdded} added post-quantum code, ${s.ready} crossed into Ready.`,
      ...j.changes.slice(0, 40).map((c) => `- ${c.at.slice(0, 10)} ${c.text} ${c.url}`),
      `\nFeed: ${SITE}/changes`,
    ].join('\n');
  },

  async list_bounties() {
    const open = await openBounties();
    if (!open.length) return `No open bounties right now. Fund one from any package page on ${SITE}.`;
    return [
      `${open.length} open bounties in YseloBounties ${CONFIG.contracts.YseloBounties} on ${CONFIG.chainName}:`,
      ...open.map((b) => {
        const [pkg, rule] = b.target.replace(/^npm:/, '').split('#');
        return `- #${b.id}: ${fmtUnits(b.amount)} ETH, ${pkg}, ${ruleTitle(rule)}, open until ${new Date(b.deadline * 1000).toISOString().slice(0, 10)} ${SITE}${pkgPath(pkg)}`;
      }),
      `\nA merged pull request that removes the finding pays the bounty minus 5%. The pull request must be in the package repository, opened after the bounty was funded, and name the claiming wallet address in its description. Claiming stakes $${CONFIG.ticker}: ${SITE}/bounties`,
    ].join('\n');
  },
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-session-id, authorization',
  'access-control-expose-headers': 'mcp-session-id',
};
const reply = (body, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...CORS, ...(body === null ? {} : { 'content-type': 'application/json; charset=utf-8' }) } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function handle(env, msg, ctx) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(msg?.id, -32600, 'Invalid request');
  const { id, method, params = {} } = msg;
  if (id === undefined) return null;
  switch (method) {
    case 'initialize':
      return ok(id, {
        protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'yselo', title: 'Yselo', version: '1.0.0', websiteUrl: SITE },
        instructions: 'Yselo finds the cryptography a large quantum computer breaks (ECDSA/RSA/Ed25519 signatures, JWT, ECDH/X25519/RSA key exchange, P-256 certificates, EVM signing) and gives the post-quantum migration path. Use scan_repo for a GitHub repository, check_package for an npm package, check_dependencies for a lockfile. For local, unpublished code run `npx yselo-cli` in the project.',
      });
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: TOOLS });
    case 'tools/call': {
      const fn = handlers[params.name];
      if (!fn) return fail(id, -32602, `Unknown tool: ${params.name}`);
      try {
        const text = await fn(env, params.arguments || {}, ctx);
        return ok(id, { content: [{ type: 'text', text }], isError: false });
      } catch (e) {
        const text = e instanceof InputError ? e.message : 'The tool could not finish. Try again in a minute.';
        if (!(e instanceof InputError)) console.error(e);
        return ok(id, { content: [{ type: 'text', text }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Method not found: ${method}`);
  }
}

export async function mcp(request, env, rateLimited) {
  if (request.method === 'OPTIONS') return reply(null, 204);
  if (request.method !== 'POST') return new Response('Yselo MCP endpoint. POST JSON-RPC here; this server does not open an SSE stream.', { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } });
  let body;
  try { body = await request.json(); } catch { return reply(fail(null, -32700, 'Parse error'), 400); }
  const batch = Array.isArray(body);
  const msgs = batch ? body : [body];
  let limited = null;
  const ctx = { limited: () => (limited ??= rateLimited(env, request)) };
  const out = (await Promise.all(msgs.map((m) => handle(env, m, ctx)))).filter(Boolean);
  if (!out.length) return reply(null, 202);
  return reply(batch ? out : out[0]);
}
