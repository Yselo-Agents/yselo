#!/usr/bin/env node
// Simulates YseloFeeBurner's buy-and-burn against live Robinhood Chain state with eth_call (nothing is sent).
//   node simulate-burner.mjs <token> [<token> ...]      (SIM_ETH=0.001 by default)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, parseAbi, encodeDeployData, decodeErrorResult, parseEther, formatEther } from "viem";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const solc = createRequire(import.meta.url)("solc");

const input = {
  language: "Solidity",
  sources: {
    "YseloFeeBurner.sol": { content: fs.readFileSync(path.join(HERE, "YseloFeeBurner.sol"), "utf8") },
    "test/FeeBurnerHarness.sol": { content: fs.readFileSync(path.join(HERE, "test/FeeBurnerHarness.sol"), "utf8").replace("../YseloFeeBurner.sol", "YseloFeeBurner.sol") },
  },
  settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "cancun", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errs = (out.errors || []).filter((e) => e.severity === "error");
if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join("\n"));
const H = out.contracts["test/FeeBurnerHarness.sol"].FeeBurnerHarness;
const abi = H.abi;
const bytecode = "0x" + H.evm.bytecode.object;

// Pons v3 launch factory: tokens open straight into a Uniswap v4 pool, no curve.
const FACTORY = "0x134216dE473810945cD63d6c874e7a5c42E64ced";
const client = createPublicClient({ transport: http("https://rpc.mainnet.chain.robinhood.com") });
const fAbi = parseAbi([
  "struct L { address token; address curve; address deployer; address creatorFeeRecipient; address pairToken; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled; uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists; }",
  "function getLaunchedToken(address) view returns (L)",
  "function hookOf(address) view returns (address)",
]);
const SIM_FROM = "0x00000000000000000000000000000000000b0a12";
const value = parseEther(process.env.SIM_ETH || "0.001");

for (const t of process.argv.slice(2)) {
  const l = await client.readContract({ address: FACTORY, abi: fAbi, functionName: "getLaunchedToken", args: [t] });
  if (!l.exists || l.curve !== "0x0000000000000000000000000000000000000000") {
    console.log(t, "not a Pons v3 launch");
    continue;
  }
  const hook = await client.readContract({ address: FACTORY, abi: fAbi, functionName: "hookOf", args: [t] });
  const data = encodeDeployData({ abi, bytecode, args: [t, l.poolFee, l.tickSpacing, hook] });
  try {
    await client.call({ account: SIM_FROM, data, value, stateOverride: [{ address: SIM_FROM, balance: parseEther("10") }] });
    console.log(t, "unexpected: no Result revert");
  } catch (e) {
    const raw = e.walk?.((x) => x?.data)?.data ?? e.data;
    try {
      const r = decodeErrorResult({ abi, data: raw });
      const [spent, burned, before, after] = r.args;
      console.log(`${t} v3 pool fee=${l.poolFee} tickSpacing=${l.tickSpacing} spent=${formatEther(spent)} ETH burned=${formatEther(burned)} supply ${formatEther(before)} -> ${formatEther(after)} (drop ${formatEther(before - after)}) ${before - after === burned && burned > 0n ? "OK" : "FAIL"}`);
    } catch {
      console.log(t, "call failed:", e.shortMessage || e.message);
    }
  }
}
