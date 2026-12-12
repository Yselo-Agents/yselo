// Compiles a single-file contract with the settings used for the Sourcify-verified deployment:
// solc 0.8.24, optimizer 200 runs, viaIR, evm cancun. Writes build/<Name>.json and <Name>.standard-input.json.
//   node compile.mjs                      YseloBounties + YseloFeeBurner
//   node compile.mjs test/Mocks.sol MockToken
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const solc = createRequire(import.meta.url)("solc");

export function compile(solPath, name) {
  const fileName = path.basename(solPath);
  const input = {
    language: "Solidity",
    sources: { [fileName]: { content: fs.readFileSync(solPath, "utf8") } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      evmVersion: "cancun",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object", "metadata"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors || []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = out.contracts[fileName][name];
  if (!c) throw new Error(`${name} not found in ${fileName}`);
  const artifact = { abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
  const dir = path.join(path.dirname(solPath), "build");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(artifact, null, 2));
  fs.writeFileSync(path.join(dir, `${name}.standard-input.json`), JSON.stringify(input, null, 2));
  return { ...artifact, runtimeBytes: c.evm.deployedBytecode.object.length / 2 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [sol, ...names] = process.argv.slice(2);
  const targets = sol ? [[path.resolve(sol), names]] : [["YseloBounties.sol", ["YseloBounties"]], ["YseloFeeBurner.sol", ["YseloFeeBurner"]]];
  for (const [file, list] of targets) {
    for (const n of list) {
      const a = compile(path.resolve(HERE, file), n);
      console.log(`${n}: ${a.runtimeBytes} bytes runtime (solc ${solc.version()})`);
    }
  }
}
