import type { AccountProfile } from "../risk/types";

/**
 * Horizon TESTNET reads (public API, no keys).
 * Testnet is the default so the hackathon demo never touches real funds;
 * set VITE_HORIZON_URL to https://horizon.stellar.org for mainnet reads.
 */
export const HORIZON_URL =
  (typeof import.meta !== "undefined" &&
    (import.meta as { env?: Record<string, string> }).env?.VITE_HORIZON_URL) ||
  "https://horizon-testnet.stellar.org";

export const NETWORK_LABEL = HORIZON_URL.includes("testnet") ? "Stellar testnet" : "Stellar mainnet";

interface HorizonAccount {
  id: string;
  balances: { asset_type: string; balance: string; asset_code?: string }[];
  signers: { key: string; weight: number; type: string }[];
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number };
  home_domain?: string;
  subentry_count: number;
  flags: {
    auth_required: boolean;
    auth_revocable: boolean;
    auth_immutable: boolean;
    auth_clawback_enabled: boolean;
  };
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon request failed (${res.status})`);
  return res.json();
}

function txRecords(json: unknown): { created_at: string }[] {
  const records =
    (json as { _embedded?: { records?: { created_at: string }[] } })?._embedded?.records ?? [];
  return records;
}

/**
 * Fetch an account profile from Horizon: balances, signers, flags, plus
 * first/last transaction timestamps for age & dormancy heuristics.
 * Returns exists=false for unfunded accounts instead of throwing.
 */
export async function fetchAccountProfile(
  address: string,
  baseUrl: string = HORIZON_URL,
): Promise<AccountProfile> {
  const account = (await getJson(`${baseUrl}/accounts/${address}`)) as HorizonAccount | null;
  if (!account) return { id: address, exists: false };

  const [firstTx, recentTx] = await Promise.all([
    getJson(`${baseUrl}/accounts/${address}/transactions?order=asc&limit=1`),
    getJson(`${baseUrl}/accounts/${address}/transactions?order=desc&limit=50`),
  ]);
  const first = txRecords(firstTx)[0];
  const recent = txRecords(recentTx);

  const native = account.balances.find((b) => b.asset_type === "native");
  const master = account.signers.find((s) => s.key === address);

  return {
    id: address,
    exists: true,
    createdAt: first?.created_at ?? null,
    lastActivityAt: recent[0]?.created_at ?? null,
    recentTxCount: recent.length,
    balanceXlm: native ? Number(native.balance) : 0,
    signerCount: account.signers.length,
    masterWeight: master?.weight,
    thresholds: {
      low: account.thresholds.low_threshold,
      med: account.thresholds.med_threshold,
      high: account.thresholds.high_threshold,
    },
    homeDomain: account.home_domain || null,
    subentryCount: account.subentry_count,
    trustlineCount: account.balances.filter((b) => b.asset_type !== "native").length,
    flags: {
      authRequired: account.flags.auth_required,
      authRevocable: account.flags.auth_revocable,
      authImmutable: account.flags.auth_immutable,
      authClawbackEnabled: account.flags.auth_clawback_enabled,
    },
  };
}
