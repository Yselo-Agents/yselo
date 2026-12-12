import { RULES, RULE_BY_ID, SEVERITY_WEIGHT, isScannable } from './rules.mjs';
import { readTarGz, stripTopDir } from './tar.mjs';

const decoder = new TextDecoder();
const PER_FILE_CAP = 3;
const SAMPLES_PER_RULE = 4;

function lineAt(text, index) {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

function snippetAt(text, index, length) {
  const start = Math.max(0, text.lastIndexOf('\n', index) + 1, index - 60);
  let end = text.indexOf('\n', index + length);
  if (end === -1 || end - index > 80) end = Math.min(text.length, index + length + 60);
  return text.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function createAccumulator() {
  return { files: 0, bytes: 0, rules: new Map() };
}

export function scanText(acc, path, text) {
  acc.files++;
  acc.bytes += text.length;
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m;
    let inFile = 0;
    while ((m = rule.re.exec(text)) && inFile < PER_FILE_CAP) {
      const snippet = snippetAt(text, m.index, m[0].length);
      let entry = acc.rules.get(rule.id);
      if (!entry) {
        entry = { count: 0, seen: new Set(), samples: [] };
        acc.rules.set(rule.id, entry);
      }
      const key = snippet.replace(/[\w$]{12,}/g, '').slice(0, 80);
      if (entry.seen.has(key)) continue;
      entry.seen.add(key);
      entry.count++;
      inFile++;
      if (entry.samples.length < SAMPLES_PER_RULE) {
        entry.samples.push({ file: path, line: lineAt(text, m.index), snippet });
      }
    }
  }
}

/**
 * Score 0-100. Classical surface shrinks the score on a log scale; post-quantum usage pulls it back up.
 * Documented on /methodology — keep both in sync.
 */
export function scoreFindings(findings) {
  let classical = 0;
  let pq = 0;
  for (const f of findings) {
    const rule = RULE_BY_ID[f.rule];
    if (!rule) continue;
    if (rule.family === 'pq') pq += 3 * f.count;
    else classical += SEVERITY_WEIGHT[rule.severity] * f.count;
  }
  if (classical === 0 && pq === 0) return { score: null, classical, pq };
  const surface = 100 - Math.min(100, 18 * Math.log2(1 + classical));
  const share = pq / (pq + classical);
  const score = Math.round(surface * (1 - share) + 100 * share);
  return { score, classical, pq };
}

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'pq'];

export function finalize(acc) {
  const findings = [...acc.rules.entries()]
    .map(([rule, e]) => ({
      rule,
      family: RULE_BY_ID[rule].family,
      severity: RULE_BY_ID[rule].severity,
      count: e.count,
      samples: e.samples,
    }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || b.count - a.count);
  const { score, classical, pq } = scoreFindings(findings);
  const worst = findings.find((f) => f.family !== 'pq')?.rule || null;
  return { files: acc.files, bytes: acc.bytes, score, classical, pq, worst, findings };
}

export async function scanTarball(body, { maxBytes, maxFiles = 4000 } = {}) {
  const acc = createAccumulator();
  let n = 0;
  for await (const entry of readTarGz(body, {
    maxBytes,
    want: (path, size) => n < maxFiles && isScannable(stripTopDir(path), size),
  })) {
    n++;
    scanText(acc, stripTopDir(entry.path), decoder.decode(entry.data));
  }
  return finalize(acc);
}
