// Compares versions installed in a lockfile with the release the index has scored.

export function cmpVer(a, b) {
  const num = (v) => String(v).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pa = num(a);
  const pb = num(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  const pre = (v) => (String(v).includes('-') ? String(v).slice(String(v).indexOf('-') + 1) : null);
  const pra = pre(a);
  const prb = pre(b);
  if (pra === prb) return 0;
  if (pra === null) return 1;
  if (prb === null) return -1;
  return pra < prb ? -1 : 1;
}

const clean = (list) => [...new Set((list || []).filter((v) => /^\d+\.\d+\.\d+/.test(String(v))))];

/**
 * `move` is a recorded rescan, { from_version, to_version, from_score, to_score }, and is used
 * only when it starts at an installed version and ends at the indexed release.
 */
export function advise(name, installed, indexedVersion, score, move = null) {
  const versions = clean(installed);
  if (!indexedVersion || !versions.length || score == null) return null;
  const behind = versions.filter((v) => cmpVer(v, indexedVersion) < 0).sort(cmpVer);
  const ahead = versions.filter((v) => cmpVer(v, indexedVersion) > 0).sort(cmpVer);
  if (
    behind.length &&
    move &&
    move.to_version === indexedVersion &&
    behind.includes(move.from_version) &&
    move.from_score != null &&
    move.to_score != null
  ) {
    return { action: 'bump', text: `${name} ${move.from_version} → ${indexedVersion}, score ${move.from_score} → ${move.to_score}.` };
  }
  if (behind.length && !ahead.length) {
    const shown = behind.length > 1 ? `${behind[0]} (${behind.length} versions installed)` : behind[0];
    return { action: 'bump', text: `${name} ${shown} is behind the indexed release ${indexedVersion}, which scores ${score}.` };
  }
  if (behind.length && ahead.length) {
    return { action: 'bump', text: `${name} has ${behind[0]} and ${ahead.at(-1)} installed. The indexed release is ${indexedVersion}, score ${score}.` };
  }
  if (ahead.length) {
    return { action: 'unscanned', text: `${name} ${ahead.at(-1)} is newer than the indexed release ${indexedVersion}, which scores ${score}.` };
  }
  if (score < 80) {
    return { action: 'patch', text: `${name} ${indexedVersion} is the indexed release and scores ${score}. No newer release to bump. The fix is in the code that calls it.` };
  }
  return { action: 'current', text: `${name} ${indexedVersion} is the indexed release and scores ${score}.` };
}
