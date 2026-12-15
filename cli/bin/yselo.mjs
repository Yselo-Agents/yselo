#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createAccumulator, scanText, finalize } from '../lib/scan.mjs';
import { RULE_BY_ID, FAMILIES, isScannable } from '../lib/rules.mjs';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const API = process.env.YSELO_API || 'https://yselo.com';
const MAX_FILES = 20000;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'target', 'vendor']);

const HELP = `yselo ${VERSION} — find the cryptography quantum computers break

Usage
  yselo [dir]                     scan a local directory (default .)
  yselo <owner/repo>              scan a public GitHub repository on yselo.com
  yselo --lockfile <file>         rate every dependency, and say whether to bump it or fix the calling code
  yselo mcp                       run as an MCP server over stdio for Cursor, Claude Code and other agents

Options
  --json                          print the full result as JSON
  --sarif <file>                  write SARIF 2.1.0 for GitHub code scanning
  --min-score <n>                 exit 1 when the score is below n (for CI)
  --all                           print every sample, not the first per rule
  -v, --version                   print the version

Score 0-100: 80+ ready, 50-79 partial, 20-49 heavy, below 20 exposed.
Rules and method: ${API}/methodology`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint(1), dim = paint(2), red = paint(31), yellow = paint(33), green = paint(32), cyan = paint(36);

function band(score) {
  if (score == null) return 'no findings';
  if (score >= 80) return 'ready';
  if (score >= 50) return 'partial';
  if (score >= 20) return 'heavy';
  return 'exposed';
}
const bandColor = (score) => (score == null || score >= 80 ? green : score >= 50 ? cyan : score >= 20 ? yellow : red);

function parseArgs(argv) {
  const o = { target: null, json: false, all: false, sarif: null, minScore: null, lockfile: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--json') o.json = true;
    else if (a === '--all') o.all = true;
    else if (a === '--sarif') o.sarif = argv[++i];
    else if (a === '--lockfile') o.lockfile = argv[++i];
    else if (a === '--min-score') o.minScore = Number(argv[++i]);
    else if (a.startsWith('-')) throw new Error(`Unknown option ${a}. Run yselo --help.`);
    else o.target = a;
  }
  if (o.minScore != null && !(o.minScore >= 0 && o.minScore <= 100)) throw new Error('--min-score takes a number from 0 to 100.');
  return o;
}

function* walk(root, rel = '') {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(root, r); }
    else if (e.isFile()) yield r;
  }
}

function scanDir(root) {
  const acc = createAccumulator();
  let n = 0;
  let truncated = false;
  for (const rel of walk(root)) {
    let size;
    try { size = fs.statSync(path.join(root, rel)).size; } catch { continue; }
    if (!isScannable(rel, size)) continue;
    if (n >= MAX_FILES) { truncated = true; break; }
    n++;
    scanText(acc, rel, fs.readFileSync(path.join(root, rel), 'utf8'));
  }
  return { kind: 'local', target: root, truncated, ...finalize(acc) };
}

async function post(pathname, body, headers) {
  const res = await fetch(`${API}${pathname}`, { method: 'POST', body, headers: { 'user-agent': `yselo-cli/${VERSION}`, ...headers } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `${API} answered ${res.status}`);
  return j;
}

const isRepoRef = (t) => /^(?:https?:\/\/)?(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+/i.test(t) || (/^[\w.-]+\/[\w.-]+$/.test(t) && !fs.existsSync(t));

function printScan(r, all) {
  const s = r.score;
  console.log(`${bold('yselo')} ${r.target} ${dim(`· ${r.files.toLocaleString('en-US')} files read${r.truncated ? ', stopped at the file limit' : ''}`)}`);
  console.log(`${bold(`Score ${s ?? '—'}${s == null ? '' : '/100'}`)} ${bandColor(s)(band(s))}  ${dim(`classical weight ${r.classical}, post-quantum ${r.pq}`)}\n`);
  if (!r.findings.length) { console.log('No quantum-vulnerable cryptography found.'); return; }
  for (const f of r.findings) {
    const rule = RULE_BY_ID[f.rule];
    const sev = f.severity === 'pq' ? green('pq') : f.severity === 'critical' ? red(f.severity) : f.severity === 'high' ? yellow(f.severity) : f.severity;
    console.log(`${sev.padEnd(color ? 17 : 8)} ${bold(rule.title)} ${dim(`${f.rule} · ${FAMILIES[rule.family]} · ${f.count}`)}`);
    for (const x of all ? f.samples : f.samples.slice(0, 1)) console.log(`         ${cyan(`${x.file}:${x.line}`)}  ${dim(x.snippet.slice(0, 100))}`);
  }
  const paths = [...new Set(r.findings.map((f) => RULE_BY_ID[f.rule]).filter((x) => x.family !== 'pq').map((x) => x.path))];
  if (paths.length) {
    console.log(`\n${bold('Migration paths')}`);
    for (const p of paths) console.log(`  · ${p}`);
  }
  if (r.url) console.log(`\nReport: ${r.url}`);
}

function printLockfile(r) {
  console.log(`${bold('yselo')} ${r.target} ${dim(`· ${r.packages} packages, ${r.deps.length} in the index`)}`);
  console.log(`${bold(`Mean score ${r.score ?? '—'}`)} ${bandColor(r.score)(band(r.score))}\n`);
  for (const d of r.deps.slice(0, 25)) {
    console.log(`  ${bandColor(d.score)(String(d.score).padStart(3))}  ${(d.action || '').padEnd(9)} ${d.name}`);
    if (d.advice) console.log(`       ${dim(d.advice)}`);
  }
  if (r.deps.length > 25) console.log(dim(`  … ${r.deps.length - 25} more`));
  if (r.url) console.log(`\nReport: ${r.url}`);
}

function sarif(r) {
  const used = [...new Set(r.findings.map((f) => f.rule))];
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'yselo', version: VERSION, informationUri: API, rules: used.map((id) => {
        const rule = RULE_BY_ID[id];
        return { id, name: id, shortDescription: { text: rule.title }, fullDescription: { text: rule.path || rule.title }, helpUri: `${API}/docs#rules` };
      }) } },
      results: r.findings.flatMap((f) => f.samples.map((x) => ({
        ruleId: f.rule,
        level: f.severity === 'pq' ? 'note' : f.severity === 'critical' ? 'error' : 'warning',
        message: { text: `${RULE_BY_ID[f.rule].title}: ${x.snippet}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: x.file }, region: { startLine: x.line } } }],
      }))),
    }],
  };
}

async function main() {
  if (process.argv[2] === 'mcp') {
    const { serveMcp } = await import('./mcp.mjs');
    return serveMcp({ scanDir, version: VERSION, api: API });
  }
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  if (o.version) return console.log(VERSION);

  let r;
  if (o.lockfile) {
    const text = fs.readFileSync(o.lockfile, 'utf8');
    const j = await post('/api/scan/lockfile', text, { 'content-type': 'text/plain', 'x-filename': path.basename(o.lockfile) });
    r = { ...j.result, url: j.url };
  } else if (o.target && isRepoRef(o.target)) {
    const j = await post('/api/scan', JSON.stringify({ repo: o.target }), { 'content-type': 'application/json' });
    r = { ...j.result, url: j.url };
  } else {
    const dir = path.resolve(o.target || '.');
    if (o.target && !fs.existsSync(dir) && /^(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(o.target)) {
      throw new Error('That looks like a wallet or token address. yselo reads code: pass a directory, owner/repo or --lockfile.');
    }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Not a directory: ${dir}`);
    r = scanDir(dir);
    r.target = path.relative(process.cwd(), dir) || '.';
  }

  if (o.sarif) {
    if (r.kind === 'lockfile') throw new Error('--sarif works with code scans, not lockfiles.');
    fs.writeFileSync(o.sarif, JSON.stringify(sarif(r), null, 2));
  }
  if (o.json) console.log(JSON.stringify(r, null, 2));
  else if (r.kind === 'lockfile') printLockfile(r);
  else printScan(r, o.all);

  if (o.minScore != null && r.score != null && r.score < o.minScore) {
    if (!o.json) console.log(`\n${red(`Score ${r.score} is below --min-score ${o.minScore}.`)}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(`yselo: ${e.message}`);
  process.exitCode = 2;
});
