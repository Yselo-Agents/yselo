import { RULES, FAMILIES } from '../../../core/rules.mjs';
import { page } from '../layout.js';
import { fieldFigure, caption, scoreChip, ruleTitle, callSiteStrip } from '../components.js';
import { liveStats, medianScore, familyCounts, fixTargets, getPackage, field, snapshotDates } from '../db.js';
import { esc, fmtCompact, fmtDate, fmtInt, pkgPath, stripSvg } from '../lib.js';

export async function home(env) {
  const db = env.DB;
  const [stats, median, families, targets, top, dates] = await Promise.all([
    liveStats(db),
    medianScore(db),
    familyCounts(db),
    fixTargets(db, 6),
    field(db),
    snapshotDates(db, 31),
  ]);
  const sample = await getPackage(db, targets.rows[0]?.name || top[0]?.name);
  const date = (stats.scanned_at || new Date().toISOString()).slice(0, 10);
  const first = dates[0];
  const change = first && dates.length > 1 ? (stats.mean - first.mean).toFixed(1) : null;

  const summary = `${fmtInt(stats.count)} npm packages that sign, verify or exchange keys. Median readiness ${median} of 100. ${fmtInt(stats.ready)} score 80 or more; ${fmtInt(stats.exposed)} score under 20.`;

  const classicalFamilies = Object.entries(FAMILIES).filter(([k]) => k !== 'pq');
  const readsRows = classicalFamilies
    .map(([fam, label]) => {
      const rules = RULES.filter((r) => r.family === fam);
      const c = families[fam] || { packages: 0, sites: 0 };
      return `<tr>
  <th scope="row">${esc(label)}</th>
  <td>${rules.map((r) => `<span class="tag">${esc(r.title)}</span>`).join('')}</td>
  <td class="num">${fmtInt(c.packages)}</td>
  <td class="path-cell">${esc(rules[0].path)}</td>
</tr>`;
    })
    .join('');

  const targetRows = targets.rows
    .map(
      (t, i) => `<li>
  <span class="n">${String(i + 1).padStart(2, '0')}</span>
  <a class="pkg" href="${pkgPath(t.name)}">${esc(t.name)}</a>
  <span class="worst">${esc(ruleTitle(t.worst))}</span>
  <span class="dl">${fmtCompact(t.weekly)}/wk</span>
  ${scoreChip(t.score)}
</li>`
    )
    .join('');

  const sampleFinding = sample?.findings.find((f) => f.family !== 'pq');
  const sampleSite = sampleFinding?.samples[0];

  const body = `
<section class="hero">
  ${fieldFigure({
    n: 1,
    summary,
    captionText: `${fmtInt(stats.count)} npm packages that sign, verify or exchange keys, ordered by weekly downloads. One stripe per package; darker means more classical cryptography. Median ${median}. ${change !== null ? `Mean change over ${dates.length} days ${change > 0 ? '+' : ''}${change}. ` : ''}Index of ${fmtDate(date)}.`,
    date: '',
  })}
  <div class="hero-label">
    <h1>Post-quantum readiness for open source.</h1>
    <p class="lede">Yselo reads code for the cryptography that quantum computers break, scores the npm packages everyone depends on, and points to the fixes that matter most.</p>
    <form class="scan-form" action="/scan" method="post" data-hero-scan>
      <label for="repo" class="sr-only">GitHub repository</label>
      <input id="repo" name="repo" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="github.com/owner/repo" required>
      <button class="btn" type="submit">Scan</button>
    </form>
    <p class="hero-alt"><a href="/scan#lockfile">Or upload a lockfile</a> · free, no account</p>
    <p class="hero-result" aria-live="polite" hidden></p>
  </div>
</section>

<section class="wrap block">
  <div class="plates3">
    <article class="mini-plate">
      <p class="plate-no">Scan</p>
      <h2>Find it in your code</h2>
      <div class="mini-fig mono">
        ${sampleSite ? `<p class="loc">${esc(sample.name)} · ${esc(sampleSite.file)}:${sampleSite.line}</p><code>${esc(sampleSite.snippet)}</code><p class="tagline">${esc(ruleTitle(sampleFinding.rule))}</p>` : ''}
      </div>
      <p>Signatures, JWT algorithms, key exchange, certificates and web3 signing, down to file and line.</p>
      <a class="more" href="/scan">Scan a repository</a>
    </article>
    <article class="mini-plate">
      <p class="plate-no">Index</p>
      <h2>Know what you depend on</h2>
      <div class="mini-fig">${stripSvg(top.slice(0, 48).map((p) => p.score), { height: 64, gap: 2, label: 'Readiness of the 48 most downloaded packages in the index' })}<p class="tagline">The 48 most downloaded packages in the index</p></div>
      <p>${fmtInt(stats.count)} packages, rescanned whenever a new version ships. Upload a lockfile to see which ones you use.</p>
      <a class="more" href="/index">Open the index</a>
    </article>
    <article class="mini-plate">
      <p class="plate-no">Fix targets</p>
      <h2>Fix what has the most reach</h2>
      <div class="mini-fig">${sample ? callSiteStrip(sample.findings, `Call sites in ${sample.name}`) : ''}${sample ? `<p class="tagline">${esc(sample.name)} · ${sample.classical} weighted classical sites</p>` : ''}</div>
      <p>Packages ranked by classical surface times weekly downloads, so one fix moves the most code.</p>
      <a class="more" href="/bounties">See fix targets</a>
    </article>
  </div>
</section>

<section class="wrap block">
  <div class="cols-5-7">
    <div>
      <h2 class="h2">What the scanner reads</h2>
      <p class="muted">${RULES.length} rules across five classical families, plus detection of ML-DSA, SLH-DSA, ML-KEM and Falcon so migrated code scores up, not just down.</p>
      <p><a class="more" href="/docs#rules">Full rules reference</a></p>
    </div>
    <figure>
      <table class="reads">
        <thead><tr><th scope="col">Family</th><th scope="col">Detects</th><th scope="col" class="num">Packages</th><th scope="col">Migration path</th></tr></thead>
        <tbody>${readsRows}</tbody>
      </table>
      ${caption(2, `Rule families and how many indexed packages contain each, ${fmtDate(date)}.`)}
    </figure>
  </div>
</section>

<section class="wrap block">
  <div class="cols-5-7">
    <div>
      <h2 class="h2">Largest fix targets</h2>
      <p class="muted">Where one pull request removes the most classical cryptography from the most installs.</p>
      <p><a class="more" href="/bounties">All fix targets</a></p>
    </div>
    <figure>
      <ol class="ruled targets">${targetRows}</ol>
      ${caption(3, 'Ranked by weighted classical call sites, readiness gap and weekly downloads.')}
    </figure>
  </div>
</section>

<section class="wrap block audiences">
  <div>
    <h2>Maintainers</h2>
    <p>See every classical call site in your package with the migration path for each, and a public plate you can link from your README.</p>
    <a class="more" href="/index">Find your package</a>
  </div>
  <div>
    <h2>Companies</h2>
    <p>Upload a lockfile and get the dependencies that block your migration, in order, ready for a supplier questionnaire.</p>
    <a class="more" href="/scan#lockfile">Check a lockfile</a>
  </div>
  <div>
    <h2>Contributors</h2>
    <p>Pick a fix target, ship a hybrid signature or key exchange with a test that proves round-trip and backward compatibility.</p>
    <a class="more" href="/bounties">Choose a target</a>
  </div>
</section>`;

  return page({
    title: '',
    description: `Post-quantum readiness for open source: a scanner for signatures, JWT, key exchange and web3 signing, and a daily index of ${fmtInt(stats.count)} npm packages.`,
    path: '/',
    active: '/',
    body,
    jsonld: {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'Yselo',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Web',
      url: 'https://yselo.com',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
  });
}
