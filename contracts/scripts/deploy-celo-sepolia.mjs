/**
 * Deploy Shield's agent-trust contracts to Celo Sepolia TESTNET.
 *
 * - Generates a throwaway deployer key locally if none exists
 *   (.secrets/celo-testnet-key.txt, gitignored, chmod 600, never printed).
 * - If the deployer has no testnet CELO, prints the address + faucet step
 *   and exits cleanly. Faucets require a human (captcha) — by design.
 * - TESTNET ONLY. This script refuses any other chain id.
 */
import { createPublicClient, createWalletClient, formatEther, http } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const secretDir = join(root, ".secrets");
const secretFile = join(secretDir, "celo-testnet-key.txt");

mkdirSync(secretDir, { recursive: true });
let privateKey;
if (existsSync(secretFile)) {
  privateKey = readFileSync(secretFile, "utf8").trim();
} else {
  privateKey = generatePrivateKey();
  writeFileSync(secretFile, privateKey + "\n", { mode: 0o600 });
  chmodSync(secretFile, 0o600);
  console.log("Generated Celo testnet deployer key (.secrets/celo-testnet-key.txt, gitignored).");
}
const account = privateKeyToAccount(privateKey);
console.log("Deployer address:", account.address);
console.log("Chain:", celoSepolia.name, `(id ${celoSepolia.id})`);

if (celoSepolia.id !== 11142220) {
  console.error("Refusing: expected Celo Sepolia testnet (11142220).");
  process.exit(1);
}

const rpcUrl = process.env.CELO_SEPOLIA_RPC || "https://forno.celo-sepolia.celo-testnet.org";
const publicClient = createPublicClient({ chain: celoSepolia, transport: http(rpcUrl) });
let balance;
try {
  balance = await publicClient.getBalance({ address: account.address });
} catch (e) {
  console.error("Could not reach Celo Sepolia RPC:", e.shortMessage ?? e.message);
  console.error("Check network, then re-run: npm run contracts:deploy:celo-sepolia");
  process.exit(2);
}
console.log("Balance:", formatEther(balance), "CELO (testnet)");

if (balance === 0n) {
  console.log("\nDeployer is unfunded. One human step remains:");
  console.log("  1. Open https://faucet.celo.org (Celo Sepolia)");
  console.log(`  2. Send testnet CELO to ${account.address}`);
  console.log("  3. Re-run: npm run contracts:compile && npm run contracts:deploy:celo-sepolia");
  process.exit(0);
}

const wallet = createWalletClient({ account, chain: celoSepolia, transport: http(rpcUrl) });
const deployments = { network: "celo-sepolia", chainId: celoSepolia.id, deployer: account.address, contracts: {} };

for (const name of ["AgentTrustRegistry", "AgentEscrow"]) {
  const artifactPath = join(root, "contracts", "out", `${name}.json`);
  if (!existsSync(artifactPath)) {
    console.error(`Missing ${artifactPath}. Run: npm run contracts:compile`);
    process.exit(1);
  }
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode });
  console.log(`${name} deploy tx:`, hash);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${name} deployed at:`, receipt.contractAddress);
  deployments.contracts[name] = { address: receipt.contractAddress, txHash: hash };
}

deployments.deployedAt = new Date().toISOString();
const outFile = join(root, "contracts", "deployments.celo-sepolia.json");
writeFileSync(outFile, JSON.stringify(deployments, null, 2) + "\n");
console.log("Wrote contracts/deployments.celo-sepolia.json");
