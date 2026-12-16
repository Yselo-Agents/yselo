// What a pull request changes in classical and post-quantum cryptography, as a PR comment.
import { createAccumulator, scanText, finalize } from './scan.mjs';
import { RULE_BY_ID, FAMILIES, isScannable } from './rules.mjs';

export const MARKER = '<!-- yselo-pr -->';

function fileFindings(path, text) {
  if (text == null) return [];
  const acc = createAccumulator();
  scanText(acc, path, text);
  return finalize(acc).findings.flatMap((f) => f.samples.map((s) => ({ rule: f.rule, line: s.line, snippet: s.snippet, file: path })));
}

/** `changes`: [{ path, before, after }] with file text, null when the file did not exist on that side. */
export function diffFiles(changes) {
  const added = [];
  const removed = [];
  for (const { path, before, after } of changes) {
    if (!isScannable(path, Math.max(before?.length || 0, after?.length || 0))) continue;
    const b = fileFindings(path, before);
    const a = fileFindings(path, after);
    const key = (x) => `${x.rule}\u0000${x.snippet}`;
    const bk = new Set(b.map(key));
    const ak = new Set(a.map(key));
    added.push(...a.filter((x) => !bk.has(key(x))));
    removed.push(...b.filter((x) => !ak.has(key(x))));
  }
  return { added, removed };
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/`/g, "'").replace(/\s+/g, ' ');
const SEV = { critical: 'critical', high: 'high', medium: 'medium', low: 'low', pq: 'post-quantum' };

/**
 * @param {object} a
 * @param {number|null} a.base   repository score before the PR
 * @param {number|null} a.head   repository score with the PR
 * @param {{added: object[], removed: object[]}} a.diff
 * @param {string} a.api         https://yselo.com
 * @param {(file: string, line: number) => string} [a.link]  URL of a file line in the PR head
 */
export function commentMarkdown({ base, head, diff, api, link }) {
  const classicalAdded = diff.added.filter((x) => RULE_BY_ID[x.rule].family !== 'pq');
  const pqAdded = diff.added.filter((x) => RULE_BY_ID[x.rule].family === 'pq');
  const classicalRemoved = diff.removed.filter((x) => RULE_BY_ID[x.rule].family !== 'pq');
  const fmt = (s) => (s == null ? '—' : String(s));
  const delta = base != null && head != null && head !== base ? ` (${head > base ? '+' : '−'}${Math.abs(head - base)})` : '';
  const where = (x) => (link ? `[\`${cell(x.file)}:${x.line}\`](${link(x.file, x.line)})` : `\`${cell(x.file)}:${x.line}\``);
  const out = [MARKER, '### Yselo post-quantum check', '', `Readiness score **${fmt(base)} → ${fmt(head)}**${delta} out of 100.`];
  if (!diff.added.length && !diff.removed.length) {
    out.push('', 'This pull request does not add or remove quantum-vulnerable cryptography.');
  }
  if (classicalAdded.length) {
    out.push('', `**Adds ${classicalAdded.length} classical ${classicalAdded.length === 1 ? 'use' : 'uses'}** that a large quantum computer breaks:`, '', '| Severity | Finding | Where | Migration path |', '|---|---|---|---|');
    for (const x of classicalAdded.slice(0, 15)) {
      const r = RULE_BY_ID[x.rule];
      out.push(`| ${SEV[r.severity]} | ${cell(r.title)} | ${where(x)} | ${cell(r.path || FAMILIES[r.family])} |`);
    }
    if (classicalAdded.length > 15) out.push('', `…and ${classicalAdded.length - 15} more.`);
  }
  if (classicalRemoved.length) {
    out.push('', `**Removes ${classicalRemoved.length} classical ${classicalRemoved.length === 1 ? 'use' : 'uses'}:** ${[...new Set(classicalRemoved.map((x) => RULE_BY_ID[x.rule].title))].map(cell).join(', ')}.`);
  }
  if (pqAdded.length) {
    out.push('', `**Adds post-quantum cryptography:** ${[...new Set(pqAdded.map((x) => RULE_BY_ID[x.rule].title))].map(cell).join(', ')}.`);
  }
  out.push('', `<sub>Changed files compared with the base branch. Runnable hybrid code for each finding: [${api.replace(/^https?:\/\//, '')}/docs#rules](${api}/docs#rules). Updated on every push.</sub>`);
  return out.join('\n');
}
