/**
 * Shield risk-engine types.
 * The engine is pure: no network, no DOM, no Stellar SDK. Everything it
 * needs is passed in as plain data, which makes it unit-testable and
 * reusable (web app today, API / bot / wallet plugin tomorrow).
 */

export type Severity = "info" | "low" | "medium" | "high" | "critical";
export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface Reason {
  severity: Severity;
  /** Points added to the 0–100 risk score. Negative = trust signal. */
  points: number;
  title: string;
  detail: string;
}

export interface RiskReport {
  /** 0 = no risk signals found, 100 = almost certainly dangerous. */
  score: number;
  level: RiskLevel;
  verdict: string;
  summary: string;
  reasons: Reason[];
  checkedAt: string;
}

/** Plain-data snapshot of a Stellar account (from Horizon or demo data). */
export interface AccountProfile {
  id: string;
  exists: boolean;
  /** ISO timestamp of the account's first transaction, if known. */
  createdAt?: string | null;
  /** ISO timestamp of the most recent transaction, if known. */
  lastActivityAt?: string | null;
  /** Number of recent transactions sampled (capped by the fetcher). */
  recentTxCount?: number;
  balanceXlm?: number;
  signerCount?: number;
  masterWeight?: number;
  thresholds?: { low: number; med: number; high: number };
  homeDomain?: string | null;
  subentryCount?: number;
  trustlineCount?: number;
  flags?: {
    authRequired?: boolean;
    authRevocable?: boolean;
    authClawbackEnabled?: boolean;
    authImmutable?: boolean;
  };
  isDemo?: boolean;
}

/** One normalized operation from a parsed transaction. */
export interface TxOperation {
  type: string;
  source?: string;
  destination?: string;
  amount?: string;
  assetCode?: string;
  assetIssuer?: string;
  startingBalance?: string;
  limit?: string;
  signerKey?: string;
  signerWeight?: number;
  masterWeight?: number;
  lowThreshold?: number;
  medThreshold?: number;
  highThreshold?: number;
  homeDomain?: string;
  dataName?: string;
  dataValue?: string;
  contractId?: string;
  functionName?: string;
  sendMax?: string;
  destMin?: string;
  [key: string]: unknown;
}

/** Plain-data parsed transaction (produced by the XDR explainer). */
export interface ParsedTransaction {
  source: string;
  feeStroops: string;
  memo?: { type: string; value?: string };
  operations: TxOperation[];
  networkPassphrase?: string;
}

export type InputKind = "address" | "xdr" | "domain" | "unknown";
