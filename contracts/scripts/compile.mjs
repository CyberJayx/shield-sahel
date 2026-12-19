/**
 * Compile Shield's Celo contracts with solc-js (no Foundry/Hardhat needed).
 * Writes ABIs + bytecode to contracts/out/ (gitignored build artifacts).
 */
import solc from "solc";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const contractsDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = ["AgentTrustRegistry.sol", "AgentEscrow.sol"];

const input = {
  language: "Solidity",
  sources: Object.fromEntries(
    files.map((f) => [f, { content: readFileSync(join(contractsDir, f), "utf8") }]),
  ),
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (output.errors ?? []).filter((e) => e.severity === "error");
for (const e of output.errors ?? []) console.log(e.formattedMessage);
if (errors.length) {
  console.error(`✗ ${errors.length} compile error(s)`);
  process.exit(1);
}

mkdirSync(join(contractsDir, "out"), { recursive: true });
for (const file of files) {
  for (const [name, artifact] of Object.entries(output.contracts[file])) {
    const out = {
      contractName: name,
      abi: artifact.abi,
      bytecode: "0x" + artifact.evm.bytecode.object,
    };
    writeFileSync(join(contractsDir, "out", `${name}.json`), JSON.stringify(out, null, 2));
    console.log(`✓ ${name} compiled (${(artifact.evm.bytecode.object.length / 2).toLocaleString()} bytes bytecode)`);
  }
}
console.log("Artifacts in contracts/out/");
