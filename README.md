# Yselo

Post-quantum readiness for open source. [yselo.com](https://yselo.com)

Yselo reads code for the cryptography a large quantum computer breaks: ECDSA, RSA and Ed25519 signatures, ES256 / RS256 / EdDSA JWT, ECDH and RSA key transport, P-256 certificates, and EVM signing (`ecrecover`, EIP-712, permit). It scores every package from 0 to 100, keeps a daily index of the npm packages that sign, verify or exchange keys, and ranks the fixes that remove the most classical cryptography from the ecosystem.

## Use it

```sh
npx yselo-cli                          # scan the current directory, locally
npx yselo-cli panva/jose               # scan a public GitHub repo, report on yselo.com
npx yselo-cli --lockfile package-lock.json
npx yselo-cli --min-score 50 --sarif yselo.sarif
```

```yaml
# .github/workflows/pq.yml
on: [push, pull_request]
permissions:
  contents: read
  pull-requests: write   # pull request comment
jobs:
  yselo:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Yselo-Agents/yselo@v0
        with:
          min-score: 50
          upload-sarif: true
```

On pull requests the Action keeps one comment up to date: score before and after, each classical signature, key exchange, JWT or certificate the change adds with a link to the line, and what it removes.

MCP server for Cursor, Claude Code and other agents, no key:

```json
{ "mcpServers": { "yselo": { "url": "https://yselo.com/mcp" } } }
```

Tools: `scan_repo`, `check_package`, `check_dependencies`, `migration_guide`, `fix_targets`, `list_bounties` ([docs](https://yselo.com/docs#mcp)).

README badge for any indexed package:

```md
[![Yselo readiness](https://yselo.com/badge/npm/jsonwebtoken.svg)](https://yselo.com/p/npm/jsonwebtoken)
```

HTTP API (no key): [yselo.com/docs](https://yselo.com/docs#api).

## Layout

| Path | What |
|---|---|
| `core/` | Rule set, scanner and streaming tar.gz reader. Shared by the CLI, the crawler and the Worker. |
| `cli/` | The `yselo` npm package. No dependencies. |
| `action.yml` | GitHub Action: score, job summary, pull request comment, optional SARIF upload, fail below `min-score`. |
| `crawler/` | Builds the npm index: candidate search, tarball scan, dependency graph, snapshot. |
| `worker/` | Cloudflare Worker + D1 behind yselo.com: pages, API, repo and lockfile scans, badges, CycloneDX CBOM, 15-minute rescans and daily history. |
| `contracts/` | `YseloBounties` for Robinhood Chain, with tests. |

## Score

```
C = Σ classical weights (critical 4, high 3, medium 2)     P = 3 × post-quantum matches
surface = 100 − min(100, 18 · log₂(1 + C))
score   = round(surface · (1 − P/(P+C)) + 100 · P/(P+C))
```

80–100 ready · 50–79 partial · 20–49 heavy · 0–19 exposed. Details: [yselo.com/methodology](https://yselo.com/methodology).

## Bounties

`YseloBounties` holds sponsor ETH against a fix in an indexed package. A solver stakes $YSELO to claim a bounty and links the pull request; the attester reads the pull request on GitHub and records the verdict onchain with the URL it came from.

| Verdict | Solver | Stake |
|---|---|---|
| Merged | bounty minus 5% | returned, next stake −10% (floor 25%) |
| Rejected | — | returned |
| Spam | — | sent to `0x…dEaD`, next stake +50% |

Unanswered claims can be withdrawn after 30 days; sponsors can take unpaid ETH back after the deadline.

```sh
cd contracts && npm install
npm run node          # terminal 1
npm test              # terminal 2
```

## Deployed

Robinhood Chain (4663). `YseloBounties` is verified on [Sourcify](https://repo.sourcify.dev/4663/0x6020bd1e43cd7905e8663700c75769c9bb030cd1).

| | Address |
|---|---|
| $YSELO | [`0x230e87c84c674ed36b4974af85d1aad0cf5b4ba9`](https://robinhoodchain.blockscout.com/token/0x230e87c84c674ed36b4974af85d1aad0cf5b4ba9) · [Pons](https://ponsfamily.com/launchpad/0x230e87c84c674ed36b4974af85d1aad0cf5b4ba9) |
| YseloBounties | [`0x6020bd1e43cd7905e8663700c75769c9bb030cd1`](https://robinhoodchain.blockscout.com/address/0x6020bd1e43cd7905e8663700c75769c9bb030cd1) |

## Local

```sh
node crawler/build-index.mjs && node crawler/to-sql.mjs > data/load.sql
node worker/local-serve.mjs        # http://127.0.0.1:8794 (Node 22.5+, uses node:sqlite)
```

MIT
