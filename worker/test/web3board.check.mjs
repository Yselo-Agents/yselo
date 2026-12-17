// Scans the web3 board repositories from Node with the Worker's limits. node worker/test/web3board.check.mjs [owner/repo ...]
import { readTarGz, stripTopDir } from '../../core/tar.mjs';
import { createAccumulator, scanText, finalize } from '../../core/scan.mjs';
import { isScannable } from '../../core/rules.mjs';
import { WEB3_BOARD } from '../src/web3-board.js';

const decoder = new TextDecoder();
const args = process.argv.slice(2);
const show = args.find((a) => a.startsWith('--rule='))?.slice(7);
const named = args.filter((a) => !a.startsWith('--'));
const repos = named.length ? named : WEB3_BOARD.flatMap(([, r]) => r.map((x) => x.repo));

async function scan(full) {
  const t0 = Date.now();
  const res = await fetch(`https://codeload.github.com/${full}/tar.gz/HEAD`, { headers: { 'user-agent': 'yselo-scanner/1.0 (+https://yselo.com)' } });
  if (!res.ok) return { full, error: res.status };
  const acc = createAccumulator();
  let n = 0;
  let truncated = false;
  try {
    for await (const e of readTarGz(res.body, {
      maxBytes: 80 * 1024 * 1024,
      want: (p, size) => {
        const rel = stripTopDir(p);
        if (n >= 3000) { truncated = true; return false; }
        return isScannable(rel, size, 800_000);
      },
    })) {
      n++;
      scanText(acc, stripTopDir(e.path), decoder.decode(e.data));
    }
  } catch (err) {
    if (!/too large/.test(err.message)) return { full, error: err.message };
    truncated = true;
  }
  const r = finalize(acc);
  const rules = r.findings.map((f) => `${f.rule}:${f.count}`).join(' ') + (show ? `\n${r.findings.filter((f) => f.rule === show).flatMap((f) => f.samples).map((s) => `      ${JSON.stringify(s).slice(0, 220)}`).join('\n')}` : '');
  return { full, score: r.score, classical: r.classical, pq: r.pq, rules, files: r.files, truncated, ms: Date.now() - t0 };
}

for (const full of repos) {
  const r = await scan(full);
  console.log(r.error ? `${full.padEnd(42)} ERROR ${r.error}` : `${full.padEnd(42)} ${String(r.score ?? '—').padStart(3)} c=${r.classical} pq=${r.pq} files=${r.files}${r.truncated ? ' truncated' : ''} ${r.ms}ms\n    ${r.rules}`);
}
