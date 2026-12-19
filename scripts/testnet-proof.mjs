/**
 * Stellar TESTNET proof for Shield.
 * Generates a throwaway testnet keypair (secret stored gitignored, chmod 600),
 * funds it via Friendbot, and submits a harmless manageData transaction
 * ("shield-proof") so the submission has a real, verifiable testnet tx hash.
 * Testnet only. No mainnet, no real funds, no user wallets.
 */
import { Keypair, Networks, Operation, TransactionBuilder, Horizon } from "@stellar/stellar-sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const secretDir = join(root, ".secrets");
const secretFile = join(secretDir, "stellar-testnet-key.txt");
const proofFile = join(root, "testnet-proof.json");
const HORIZON = "https://horizon-testnet.stellar.org";

mkdirSync(secretDir, { recursive: true });

let keypair;
if (existsSync(secretFile)) {
  keypair = Keypair.fromSecret(readFileSync(secretFile, "utf8").trim());
  console.log("Reusing existing testnet keypair:", keypair.publicKey());
} else {
  keypair = Keypair.random();
  writeFileSync(secretFile, keypair.secret() + "\n", { mode: 0o600 });
  chmodSync(secretFile, 0o600);
  console.log("Generated testnet keypair:", keypair.publicKey());
  console.log("Secret stored (gitignored, chmod 600) at .secrets/stellar-testnet-key.txt");
}

const server = new Horizon.Server(HORIZON);

async function ensureFunded() {
  try {
    await server.loadAccount(keypair.publicKey());
    console.log("Account already funded on testnet.");
    return;
  } catch {
    /* not funded yet */
  }
  console.log("Funding via Friendbot…");
  const res = await fetch(
    `https://friendbot.stellar.org?addr=${encodeURIComponent(keypair.publicKey())}`,
  );
  if (!res.ok) throw new Error(`Friendbot failed: ${res.status} ${await res.text()}`);
  console.log("Friendbot funded the account.");
}

await ensureFunded();
const account = await server.loadAccount(keypair.publicKey());

const tx = new TransactionBuilder(account, {
  fee: "100",
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(Operation.manageData({ name: "shield-proof", value: "know-what-you-sign" }))
  .addOperation(
    Operation.payment({
      destination: keypair.publicKey(),
      asset: (await import("@stellar/stellar-sdk")).Asset.native(),
      amount: "1",
    }),
  )
  .setTimeout(180)
  .build();
tx.sign(keypair);

const result = await server.submitTransaction(tx);
console.log("Submitted testnet tx:", result.hash);
console.log("Explorer:", `https://stellar.expert/explorer/testnet/tx/${result.hash}`);

const proof = {
  network: "stellar-testnet",
  account: keypair.publicKey(),
  txHash: result.hash,
  explorer: `https://stellar.expert/explorer/testnet/tx/${result.hash}`,
  horizon: `${HORIZON}/transactions/${result.hash}`,
  submittedAt: new Date().toISOString(),
  note: "Harmless manageData('shield-proof') + 1 XLM self-payment on testnet. Secret key is gitignored and never published.",
};
writeFileSync(proofFile, JSON.stringify(proof, null, 2) + "\n");
console.log("Wrote testnet-proof.json");
