// Rules a YseloBounties claim must meet before the attester can mark it merged.
// `pr` is the GitHub pull request JSON (api.github.com/repos/{o}/{r}/pulls/{n}).

export const PR_RE = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/;

export function repoOf(raw) {
  const m = String(raw || '').match(/github\.com[/:]([^/]+)\/([^/#?\s]+?)(?:\.git)?(?:[/#?]|$)/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/**
 * @param {object} a
 * @param {string} a.url        pull request URL
 * @param {object} a.pr         GitHub pull request JSON
 * @param {string} a.wallet     claiming wallet
 * @param {number} a.fundedAt   bounty funding time, ms
 * @param {string|null} a.repo  package repository as owner/repo, null when unknown
 */
export function claimChecks({ url, pr, wallet, fundedAt, repo }) {
  const m = PR_RE.exec(url);
  const prRepo = m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
  const opened = Date.parse(pr.created_at);
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const checks = [
    repo
      ? { id: 'repo', ok: prRepo === repo, text: prRepo === repo ? `In ${repo}, the package repository.` : `In ${prRepo}, not the package repository ${repo}.` }
      : { id: 'repo', ok: true, text: `In ${prRepo}. The index has no repository for this package; the attester checks it by hand.` },
    { id: 'after', ok: opened > fundedAt, text: opened > fundedAt ? `Opened ${day(opened)}, after the bounty was funded on ${day(fundedAt)}.` : `Opened ${day(opened)}, before the bounty was funded on ${day(fundedAt)}.` },
    {
      id: 'wallet',
      ok: String(pr.body || '').toLowerCase().includes(String(wallet).toLowerCase()),
      text: String(pr.body || '').toLowerCase().includes(String(wallet).toLowerCase()) ? `The description names ${wallet}.` : `The description does not name ${wallet}. Add the address to it; only the author and maintainers can edit a pull request.`,
    },
    pr.merged_at
      ? { id: 'state', ok: true, text: `Merged ${day(pr.merged_at)} by the maintainers.` }
      : pr.state === 'open'
        ? { id: 'state', ok: true, text: 'Open. The bounty pays when it is merged.' }
        : { id: 'state', ok: false, text: 'Closed without merging.' },
  ];
  return { ok: checks.every((c) => c.ok), author: pr.user?.login || null, checks };
}
