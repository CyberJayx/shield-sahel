import {
  Asset,
  Networks,
  TransactionBuilder,
  type FeeBumpTransaction,
  type Transaction,
} from "@stellar/stellar-sdk";
import { shortenAddress } from "../risk/address";
import type { ParsedTransaction, TxOperation } from "../risk/types";

export interface ExplainedTransaction {
  parsed: ParsedTransaction;
  /** Plain-English lines: exactly what signing this would do. */
  lines: string[];
  isFeeBump: boolean;
  network: "testnet" | "public" | "unknown";
}

function assetParts(asset: unknown): { code: string; issuer?: string } {
  if (asset instanceof Asset) {
    return asset.isNative()
      ? { code: "XLM" }
      : { code: asset.getCode(), issuer: asset.getIssuer() };
  }
  const a = asset as { code?: string; issuer?: string } | undefined;
  if (a?.code) return { code: a.code, issuer: a.issuer };
  return { code: "XLM" };
}

function decodeDataValue(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "string") return value;
  try {
    const bytes =
      value instanceof Uint8Array
        ? value
        : new Uint8Array(Object.values(value as Record<string, number>));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

/** Normalize one SDK operation into Shield's plain-data shape. */
export function normalizeOperation(raw: Record<string, unknown>): TxOperation {
  const op: TxOperation = { type: String(raw.type), source: raw.source as string | undefined };
  const dest = (raw.destination ?? raw.dest) as string | undefined;
  if (dest) op.destination = dest;
  if (raw.amount) op.amount = String(raw.amount);
  if (raw.startingBalance) op.startingBalance = String(raw.startingBalance);
  if (raw.limit !== undefined) op.limit = String(raw.limit);
  if (raw.sendMax) op.sendMax = String(raw.sendMax);
  if (raw.destMin) op.destMin = String(raw.destMin);
  if (raw.homeDomain) op.homeDomain = String(raw.homeDomain);
  if (raw.masterWeight !== undefined) op.masterWeight = Number(raw.masterWeight);
  if (raw.lowThreshold !== undefined) op.lowThreshold = Number(raw.lowThreshold);
  if (raw.medThreshold !== undefined) op.medThreshold = Number(raw.medThreshold);
  if (raw.highThreshold !== undefined) op.highThreshold = Number(raw.highThreshold);

  const signer = raw.signer as
    | { ed25519PublicKey?: string; sha256Hash?: string; preAuthTx?: string; weight?: number }
    | undefined;
  if (signer) {
    op.signerKey = signer.ed25519PublicKey ?? signer.sha256Hash ?? signer.preAuthTx;
    op.signerWeight = signer.weight;
  }

  const assetRaw = raw.asset ?? raw.line ?? raw.sendAsset;
  if (assetRaw) {
    const { code, issuer } = assetParts(assetRaw);
    op.assetCode = code;
    op.assetIssuer = issuer;
  }
  if (raw.name) op.dataName = String(raw.name);
  if (raw.value !== undefined) op.dataValue = decodeDataValue(raw.value);

  // Soroban invokeHostFunction: dig out contract + function name if present.
  const func = raw.func as Record<string, unknown> | undefined;
  if (op.type === "invokeHostFunction" && func) {
    try {
      const invoke = (func as { invokeContract?: () => Record<string, unknown> }).invokeContract?.();
      const contractAddress = invoke?.contractAddress as
        | { toString?: () => string }
        | undefined;
      if (contractAddress) op.contractId = String(contractAddress);
      const fnName = invoke?.functionName as { toString?: () => string } | string | undefined;
      if (fnName) op.functionName = String(fnName);
    } catch {
      /* leave unknown — engine treats unknown contract calls cautiously */
    }
  }
  return op;
}

export function explainOperation(op: TxOperation, source: string): string {
  const from = op.source && op.source !== source ? ` (from ${shortenAddress(op.source)})` : "";
  const to = op.destination ? shortenAddress(op.destination) : "an unknown account";
  switch (op.type) {
    case "payment":
      return `Send ${op.amount} ${op.assetCode ?? "XLM"}${op.assetIssuer ? ` (issuer ${shortenAddress(op.assetIssuer)})` : ""} to ${to}${from}.`;
    case "createAccount":
      return `Create and fund a new account ${to} with ${op.startingBalance} XLM${from}.`;
    case "accountMerge":
      return `⚠ Merge your account into ${to}: ALL your XLM moves there and your account is deleted${from}.`;
    case "changeTrust":
      return Number(op.limit) === 0
        ? `Remove your trustline for ${op.assetCode} (issuer ${op.assetIssuer ? shortenAddress(op.assetIssuer) : "?"}).`
        : `Trust ${op.assetCode} from issuer ${op.assetIssuer ? shortenAddress(op.assetIssuer) : "?"} up to ${op.limit} — this lets that asset into your wallet.`;
    case "setOptions": {
      const parts: string[] = [];
      if (op.signerKey)
        parts.push(
          `⚠ add signer ${shortenAddress(op.signerKey)} with weight ${op.signerWeight} — they gain power over your account`,
        );
      if (op.masterWeight !== undefined)
        parts.push(
          op.masterWeight === 0
            ? "⚠ set your own key's weight to 0 — you lose control of your account"
            : `set your key weight to ${op.masterWeight}`,
        );
      const th = [
        op.lowThreshold !== undefined ? `low=${op.lowThreshold}` : null,
        op.medThreshold !== undefined ? `med=${op.medThreshold}` : null,
        op.highThreshold !== undefined ? `high=${op.highThreshold}` : null,
      ].filter(Boolean);
      if (th.length) parts.push(`change signing thresholds (${th.join(", ")})`);
      if (op.homeDomain) parts.push(`set home domain to ${op.homeDomain}`);
      return `Change account settings: ${parts.length ? parts.join("; ") : "options update"}${from}.`;
    }
    case "manageData":
      return `Write data entry "${op.dataName}" = "${op.dataValue ?? ""}" on your account${from}.`;
    case "pathPaymentStrictReceive":
    case "pathPaymentStrictSend":
      return `Convert and send via DEX path to ${to} (send max ${op.sendMax ?? "?"}, receive at least ${op.destMin ?? "?"})${from}.`;
    case "invokeHostFunction":
      return `Call smart contract ${op.contractId ? shortenAddress(op.contractId) : "(unknown)"}${op.functionName ? ` function "${op.functionName}"` : ""}${from}.`;
    case "clawback":
      return `Claw back ${op.amount ?? ""} ${op.assetCode ?? ""} from ${to}${from}.`;
    case "manageBuyOffer":
    case "manageSellOffer":
    case "createPassiveSellOffer":
      return `Place/update a DEX offer (${op.amount ?? "?"} ${op.assetCode ?? ""})${from}.`;
    case "liquidityPoolDeposit":
      return `Deposit into a liquidity pool${from}.`;
    case "liquidityPoolWithdraw":
      return `Withdraw from a liquidity pool${from}.`;
    case "bumpSequence":
      return `Bump your account sequence number${from}.`;
    case "beginSponsoringFutureReserves":
      return `Start sponsoring reserves for ${to}${from}.`;
    case "endSponsoringFutureReserves":
      return `End reserve sponsorship${from}.`;
    case "createClaimableBalance":
      return `Create a claimable balance of ${op.amount ?? "?"} ${op.assetCode ?? "XLM"}${from}.`;
    case "claimClaimableBalance":
      return `Claim a claimable balance${from}.`;
    default:
      return `Operation "${op.type}"${from}.`;
  }
}

/**
 * Parse a transaction envelope XDR (base64) into plain data + plain English.
 * Tries testnet then public passphrases; parsing itself is network-agnostic
 * for classic operations, so this never needs network access.
 */
export function explainXdr(xdrBase64: string): ExplainedTransaction {
  const cleaned = xdrBase64.trim().replace(/\s+/g, "");
  let tx: Transaction | FeeBumpTransaction | null = null;
  let network: ExplainedTransaction["network"] = "unknown";
  for (const [name, passphrase] of [
    ["testnet", Networks.TESTNET],
    ["public", Networks.PUBLIC],
  ] as const) {
    try {
      tx = TransactionBuilder.fromXDR(cleaned, passphrase);
      network = name;
      break;
    } catch {
      /* try next */
    }
  }
  if (!tx) {
    throw new Error(
      "That doesn't parse as a Stellar transaction XDR. Paste the full base64 envelope your wallet showed you.",
    );
  }
  const isFeeBump = "innerTransaction" in tx;
  const inner: Transaction = isFeeBump
    ? (tx as FeeBumpTransaction).innerTransaction
    : (tx as Transaction);

  const operations = inner.operations.map((o) =>
    normalizeOperation(o as unknown as Record<string, unknown>),
  );
  const memoType = inner.memo?.type ?? "none";
  const memoValue =
    inner.memo?.value != null
      ? typeof inner.memo.value === "string"
        ? inner.memo.value
        : decodeDataValue(inner.memo.value) ?? String(inner.memo.value)
      : undefined;

  const parsed: ParsedTransaction = {
    source: inner.source,
    feeStroops: String(tx.fee),
    memo: { type: memoType, value: memoValue },
    operations,
  };

  const lines: string[] = [];
  if (isFeeBump) lines.push("This is a fee-bump wrapper: someone else pays the fee for the inner transaction below.");
  lines.push(`Source account: ${inner.source}`);
  operations.forEach((op, i) => lines.push(`${i + 1}. ${explainOperation(op, inner.source)}`));
  lines.push(
    memoType === "none"
      ? "Memo: none."
      : `Memo (${memoType}): ${memoValue ?? ""}`,
  );
  lines.push(`Network fee: ${(Number(tx.fee) / 1e7).toFixed(7)} XLM.`);

  return { parsed, lines, isFeeBump, network };
}
