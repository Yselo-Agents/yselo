#!/usr/bin/env node
// Pull request comment for the GitHub Action: score before and after, and the cryptography the PR adds or removes.
// node cli/bin/pr-comment.mjs <path> — reads BASE_SHA, GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, HEAD_SHA.
// Without GITHUB_TOKEN or PR_NUMBER it prints the comment instead of posting it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { diffFiles, commentMarkdown, MARKER } from '../lib/prdiff.mjs';
import { scanDir } from './dir.mjs';

const API = process.env.YSELO_API || 'https://yselo.com';
const { BASE_SHA, GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, HEAD_SHA, GITHUB_STEP_SUMMARY, GITHUB_SERVER_URL = 'https://github.com', GITHUB_API_URL = 'https://api.github.com' } = process.env;
const scope = (process.argv[2] || '.').replace(/^\.\/?/, '').replace(/\/$/, '');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const show = (rev, file) => {
  try { return git('show', `${rev}:${file}`); } catch { return null; }
};

if (!BASE_SHA) throw new Error('BASE_SHA is not set.');
try { git('cat-file', '-e', `${BASE_SHA}^{commit}`); } catch { git('fetch', '--no-tags', '--depth=1', 'origin', BASE_SHA); }

const baseDir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'yselo-base-'));
git('worktree', 'add', '--detach', baseDir, BASE_SHA);
let base;
try {
  base = scanDir(path.join(baseDir, scope));
} finally {
  git('worktree', 'remove', '--force', baseDir);
}
const head = scanDir(path.resolve(scope || '.'));

const files = git('diff', '--name-only', '--no-renames', BASE_SHA, 'HEAD', '--', scope || '.').split('\n').filter(Boolean);
const diff = diffFiles(files.map((f) => ({ path: f, before: show(BASE_SHA, f), after: fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null })));
const link = GITHUB_REPOSITORY && HEAD_SHA ? (file, line) => `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/blob/${HEAD_SHA}/${file}#L${line}` : null;
const body = commentMarkdown({ base: base.score, head: head.score, diff, api: API, link });

if (GITHUB_STEP_SUMMARY) fs.appendFileSync(GITHUB_STEP_SUMMARY, body.replace(MARKER, '') + '\n');

async function gh(method, url, data) {
  const res = await fetch(`${GITHUB_API_URL}${url}`, {
    method,
    headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'yselo-action', 'content-type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!res.ok) throw Object.assign(new Error(`GitHub API ${res.status} on ${method} ${url}`), { status: res.status });
  return res.json();
}

if (!GITHUB_TOKEN || !PR_NUMBER || !GITHUB_REPOSITORY) {
  console.log(body);
} else {
  const quiet = !diff.added.length && !diff.removed.length;
  try {
    let existing = null;
    for (let page = 1; page <= 10 && !existing; page++) {
      const list = await gh('GET', `/repos/${GITHUB_REPOSITORY}/issues/${PR_NUMBER}/comments?per_page=100&page=${page}`);
      existing = list.find((c) => c.body?.includes(MARKER)) || null;
      if (list.length < 100) break;
    }
    if (existing) await gh('PATCH', `/repos/${GITHUB_REPOSITORY}/issues/comments/${existing.id}`, { body });
    else if (!quiet) await gh('POST', `/repos/${GITHUB_REPOSITORY}/issues/${PR_NUMBER}/comments`, { body });
    console.log(existing ? 'Updated the Yselo comment.' : quiet ? 'No cryptography change; no comment posted.' : 'Posted the Yselo comment.');
  } catch (e) {
    // Pull requests from forks get a read-only token; the job summary still has the report.
    console.log(`::warning::Yselo could not comment on the pull request (${e.message}). Grant pull-requests: write, or read the job summary.`);
  }
}
