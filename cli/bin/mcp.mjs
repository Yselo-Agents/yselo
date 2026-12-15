// `yselo mcp`: stdio MCP server. Local directory scans run on this machine; index tools are forwarded to yselo.com/mcp.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { RULE_BY_ID, FAMILIES } from '../lib/rules.mjs';

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const LOCAL_TOOLS = [
  {
    name: 'scan_directory',
    title: 'Scan a local directory',
    description: 'Scans a directory on this machine for the cryptography a large quantum computer breaks: ECDSA, RSA and Ed25519 signatures, JWT algorithms, ECDH / X25519 / RSA key exchange, P-256 certificates and EVM signing. Returns a 0-100 readiness score and every finding with file, line and the post-quantum migration path. Nothing is uploaded.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Directory to scan. Defaults to the current working directory.' } } },
  },
  {
    name: 'check_lockfile',
    title: 'Check a local lockfile',
    description: 'Reads package-lock.json, pnpm-lock.yaml or yarn.lock from disk and returns the dependencies with the most quantum-vulnerable cryptography, from the yselo.com index of 1,000 npm packages. Sends the lockfile to yselo.com.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Path to the lockfile, or a directory that contains one. Defaults to the current working directory.' } } },
  },
];

const band = (s) => (s == null ? 'no findings' : s >= 80 ? 'ready' : s >= 50 ? 'partial' : s >= 20 ? 'heavy classical use' : 'exposed');

function report(r, root) {
  const lines = [
    `${r.target}: ${r.score == null ? 'no signing, key-exchange or post-quantum code found' : `readiness ${r.score}/100 (${band(r.score)})`}`,
    `Files read: ${r.files}${r.truncated ? ' (stopped at the file limit)' : ''}. Weighted classical ${r.classical}, post-quantum ${r.pq}.`,
  ];
  if (r.findings.length) lines.push('', 'Findings:');
  for (const f of r.findings) {
    const rule = RULE_BY_ID[f.rule];
    lines.push(`- ${rule.title} [${f.rule}] · ${f.severity === 'pq' ? 'post-quantum' : f.severity} · ${FAMILIES[rule.family]} · ${f.count} site${f.count === 1 ? '' : 's'}`);
    const seen = new Set();
    for (const s of f.samples) {
      const key = `${s.file}:${s.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`    ${path.join(root, s.file)}:${s.line}`, `      ${s.snippet.slice(0, 160)}`);
      if (seen.size >= 5) break;
    }
    if (rule.path) lines.push(`    Migration: ${rule.path}`);
  }
  return lines.join('\n');
}

function findLockfile(p) {
  const abs = path.resolve(p || '.');
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  for (const f of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) if (fs.existsSync(path.join(abs, f))) return path.join(abs, f);
  throw new Error(`No package-lock.json, pnpm-lock.yaml or yarn.lock in ${abs}.`);
}

export async function serveMcp({ scanDir, version, api }) {
  const remoteUrl = `${api}/mcp`;
  const remote = async (method, params) => {
    const res = await fetch(remoteUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': `yselo-cli/${version}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const j = await res.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  let remoteTools = null;
  const listRemote = async () => (remoteTools ||= (await remote('tools/list', {})).tools);

  const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], isError });
  const call = async (name, args) => {
    if (name === 'scan_directory') {
      const dir = path.resolve(args.path || '.');
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return text(`Not a directory: ${dir}`, true);
      const r = scanDir(dir);
      r.target = dir;
      return text(report(r, dir));
    }
    if (name === 'check_lockfile') {
      const file = findLockfile(args.path);
      return remote('tools/call', { name: 'check_dependencies', arguments: { lockfile: fs.readFileSync(file, 'utf8'), filename: path.basename(file) } });
    }
    return remote('tools/call', { name, arguments: args });
  };

  const handle = async (msg) => {
    const { id, method, params = {} } = msg;
    if (id === undefined) return null;
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    try {
      switch (method) {
        case 'initialize':
          return ok({
            protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'yselo', title: 'Yselo', version },
            instructions: 'Yselo finds the cryptography a large quantum computer breaks and gives the post-quantum migration path. Use scan_directory for code on this machine (nothing is uploaded), check_lockfile for dependencies, check_package and scan_repo for published code.',
          });
        case 'ping':
          return ok({});
        case 'tools/list': {
          let extra = [];
          try { extra = (await listRemote()).filter((t) => t.name !== 'check_dependencies'); } catch {}
          return ok({ tools: [...LOCAL_TOOLS, ...extra] });
        }
        case 'tools/call':
          try { return ok(await call(params.name, params.arguments || {})); } catch (e) { return ok(text(e.message, true)); }
        default:
          return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
      }
    } catch (e) {
      return { jsonrpc: '2.0', id, error: { code: -32603, message: e.message } };
    }
  };

  const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const rl = readline.createInterface({ input: process.stdin });
  const pending = new Set();
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const p = (Array.isArray(msg) ? Promise.all(msg.map(handle)).then((r) => r.filter(Boolean)) : handle(msg)).then((out) => {
      if (out && (!Array.isArray(out) || out.length)) send(out);
    });
    pending.add(p);
    p.finally(() => pending.delete(p));
  });
  await new Promise((resolve) => rl.on('close', resolve));
  await Promise.all(pending);
}
