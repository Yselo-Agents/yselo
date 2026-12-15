# yselo-cli

The command-line scanner for [Yselo](https://yselo.com). Run it with `npx yselo-cli`, or `npm i -g yselo-cli` for a `yselo` command.

Find the cryptography quantum computers break. `yselo` reads JS, TS, Go, Python and Solidity for signatures (ECDSA, RSA, Ed25519), JWT algorithms, ECDH and RSA key transport, P-256 certificates and EVM signing (`ecrecover`, EIP-712, permit), and scores the code from 0 to 100 for post-quantum readiness.

```sh
npx yselo-cli                          # scan the current directory
npx yselo-cli ./packages/auth          # scan a directory
npx yselo-cli panva/jose               # scan a public GitHub repo on yselo.com
npx yselo-cli --lockfile package-lock.json
```

## CI

```sh
npx yselo-cli --min-score 50 --sarif yselo.sarif
```

Exits with code 1 when the score is below `--min-score`. The SARIF file uploads to GitHub code scanning. The repository root also ships a GitHub Action:

```yaml
- uses: Yselo-Agents/yselo@v0
  with:
    min-score: 50
```

## MCP

`yselo mcp` runs an MCP server over stdio. `scan_directory` reads files on your machine and uploads nothing; the index tools (`check_package`, `scan_repo`, `check_lockfile`, `fix_targets`, `list_bounties`, `migration_guide`) call yselo.com.

```json
{ "mcpServers": { "yselo": { "command": "npx", "args": ["-y", "yselo-cli", "mcp"] } } }
```

Without a local install: `{ "url": "https://yselo.com/mcp" }`.

## Score

| Score | Band |
|---|---|
| 80–100 | Ready |
| 50–79 | Partial |
| 20–49 | Heavy |
| 0–19 | Exposed |

Classical findings lower the score on a log scale; ML-DSA, ML-KEM, SLH-DSA and Falcon usage raises it. The formula and every rule: [yselo.com/methodology](https://yselo.com/methodology).

Local scans never leave your machine. Repo and lockfile scans run on yselo.com and get a shareable report with a CycloneDX CBOM.

MIT
