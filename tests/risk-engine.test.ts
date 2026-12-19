import { describe, expect, it } from "vitest";
import {
  analyzeAccount,
  analyzeDomain,
  analyzeMemoText,
  analyzeTransaction,
  detectInputKind,
  isValidStellarPublicKey,
  looksLikeSecretSeed,
} from "../src/lib/risk/engine";
import { editDistance, foldHomoglyphs, parseDomain } from "../src/lib/risk/domain";
import type { AccountProfile, ParsedTransaction } from "../src/lib/risk/types";

// Real checksum-valid addresses (generated with the Stellar SDK).
const ADDR_A = "GAYDMMT7IWPOKHJF3UOPA5P3YKGFEYH3E2DIFHWEQ3FMUSJLHDKJ2UVR";
const ADDR_B = "GD75PX22QCD4EKRVIMMGAMGQ3WX4SWH372BEMZGO3PN5ASF57EBQP3LD";
const NOW = new Date("2026-12-19T12:00:00Z");

function profile(over: Partial<AccountProfile>): AccountProfile {
  return { id: ADDR_A, exists: true, ...over };
}

describe("address validation", () => {
  it("accepts checksum-valid public keys", () => {
    expect(isValidStellarPublicKey(ADDR_A)).toBe(true);
    expect(isValidStellarPublicKey(ADDR_B)).toBe(true);
  });
  it("rejects a mutated checksum", () => {
    const mutated = ADDR_A.slice(0, -1) + (ADDR_A.endsWith("R") ? "S" : "R");
    expect(isValidStellarPublicKey(mutated)).toBe(false);
  });
  it("rejects garbage and secret seeds as public keys", () => {
    expect(isValidStellarPublicKey("hello")).toBe(false);
    expect(isValidStellarPublicKey("S" + ADDR_A.slice(1))).toBe(false);
    expect(looksLikeSecretSeed("S" + "A".repeat(55))).toBe(true);
  });
});

describe("input detection", () => {
  it("classifies address, domain, xdr, unknown", () => {
    expect(detectInputKind(ADDR_A)).toBe("address");
    expect(detectInputKind("https://lobstr.co/login")).toBe("domain");
    expect(detectInputKind("A".repeat(200))).toBe("xdr");
    expect(detectInputKind("???")).toBe("unknown");
    expect(detectInputKind("")).toBe("unknown");
  });
});

describe("domain analysis", () => {
  it("trusts exact official domains", () => {
    const r = analyzeDomain("https://lobstr.co/");
    expect(r.score).toBe(0);
    expect(r.level).toBe("low");
  });
  it("flags brand + lure + risky TLD phishing", () => {
    const r = analyzeDomain("lobstr-claim-rewards.xyz");
    expect(r.score).toBeGreaterThanOrEqual(75);
    expect(r.level).toBe("critical");
  });
  it("flags one-letter typosquats", () => {
    const r = analyzeDomain("binanse.com");
    expect(r.reasons.some((x) => x.title.includes("One letter away"))).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(50);
  });
  it("flags homoglyph swaps", () => {
    const r = analyzeDomain("1obstr.co");
    expect(r.reasons.some((x) => x.title.includes("character swap"))).toBe(true);
  });
  it("flags official-domain-as-subdomain trick", () => {
    const r = analyzeDomain("binance.com.verify-wallet.top");
    expect(r.reasons.some((x) => x.title.includes("subdomain trick"))).toBe(true);
    expect(r.level).toBe("critical");
  });
  it("flags punycode", () => {
    const r = analyzeDomain("xn--lobstr-9we.co");
    expect(r.reasons.some((x) => x.title.includes("Punycode"))).toBe(true);
  });
  it("gives unknown clean domains a low, non-zero score", () => {
    const r = analyzeDomain("example.com");
    expect(r.score).toBeLessThan(25);
    expect(r.score).toBeGreaterThan(0);
  });
  it("edit distance and homoglyph folding work", () => {
    expect(editDistance("binance", "binanse")).toBe(1);
    expect(editDistance("stellar", "stellar")).toBe(0);
    expect(foldHomoglyphs("1obstr")).toBe("lobstr");
    expect(foldHomoglyphs("rnicrosoft")).toBe("microsoft");
    expect(parseDomain("https://user@evil.com:8080/x")?.registrable).toBe("evil.com");
  });
});

describe("memo scam patterns", () => {
  it("catches seed-phrase requests", () => {
    expect(analyzeMemoText("Enter your seed phrase to verify")[0].points).toBeGreaterThanOrEqual(50);
  });
  it("catches doubling scams and claim lures", () => {
    expect(analyzeMemoText("Send 100 get 200 back double your XLM").length).toBeGreaterThan(0);
    expect(analyzeMemoText("Claim your airdrop reward now").length).toBeGreaterThan(0);
  });
  it("ignores ordinary invoice memos", () => {
    expect(analyzeMemoText("Invoice 1042 - design work")).toHaveLength(0);
  });
});

describe("account analysis", () => {
  it("flags brand-new accounts as high risk", () => {
    const r = analyzeAccount(
      profile({
        createdAt: "2026-12-19T11:30:00Z",
        recentTxCount: 2,
        balanceXlm: 1.2,
        signerCount: 1,
        masterWeight: 1,
      }),
      { now: NOW },
    );
    expect(r.score).toBeGreaterThanOrEqual(50);
  });
  it("rewards old, active accounts with a home domain", () => {
    const r = analyzeAccount(
      profile({
        createdAt: "2022-01-01T00:00:00Z",
        lastActivityAt: "2026-12-19T10:00:00Z",
        recentTxCount: 50,
        balanceXlm: 5000,
        signerCount: 1,
        masterWeight: 1,
        homeDomain: "lobstr.co",
      }),
      { now: NOW },
    );
    expect(r.score).toBeLessThan(10);
    expect(r.level).toBe("low");
  });
  it("flags unfunded accounts", () => {
    const r = analyzeAccount({ id: ADDR_A, exists: false }, { now: NOW });
    expect(r.score).toBeGreaterThanOrEqual(40);
  });
  it("flags invalid addresses", () => {
    const r = analyzeAccount({ id: "not-an-address", exists: false }, { now: NOW });
    expect(r.score).toBeGreaterThanOrEqual(50);
  });
  it("flags disabled master key and clawback issuers", () => {
    const r = analyzeAccount(
      profile({
        createdAt: "2024-01-01T00:00:00Z",
        masterWeight: 0,
        flags: { authClawbackEnabled: true },
      }),
      { now: NOW },
    );
    expect(r.reasons.some((x) => x.title.includes("master weight 0"))).toBe(true);
    expect(r.reasons.some((x) => x.title.includes("claw back"))).toBe(true);
  });
  it("flags impersonating home domains", () => {
    const r = analyzeAccount(
      profile({ createdAt: "2024-01-01T00:00:00Z", homeDomain: "lobstr-claim.xyz" }),
      { now: NOW },
    );
    expect(r.reasons.some((x) => x.title.includes("impersonates"))).toBe(true);
  });
});

function tx(over: Partial<ParsedTransaction>): ParsedTransaction {
  return { source: ADDR_A, feeStroops: "100", memo: { type: "none" }, operations: [], ...over };
}

describe("transaction analysis", () => {
  it("scores a clean small payment low", () => {
    const r = analyzeTransaction(
      tx({
        memo: { type: "text", value: "Invoice 1" },
        operations: [{ type: "payment", destination: ADDR_B, amount: "25", assetCode: "XLM" }],
      }),
    );
    expect(r.level).toBe("low");
    expect(r.score).toBeLessThan(25);
  });
  it("treats signer-add + masterWeight 0 as critical", () => {
    const r = analyzeTransaction(
      tx({
        operations: [
          { type: "setOptions", signerKey: ADDR_B, signerWeight: 1, masterWeight: 0 },
        ],
      }),
    );
    expect(r.level).toBe("critical");
    expect(r.score).toBe(100);
  });
  it("detects the bundled payment + takeover pattern", () => {
    const r = analyzeTransaction(
      tx({
        memo: { type: "text", value: "Claim your airdrop reward" },
        operations: [
          { type: "payment", destination: ADDR_B, amount: "10", assetCode: "XLM" },
          { type: "setOptions", signerKey: ADDR_B, signerWeight: 1, masterWeight: 0 },
        ],
      }),
    );
    expect(r.reasons.some((x) => x.title.includes("BUNDLED"))).toBe(true);
    expect(r.level).toBe("critical");
  });
  it("flags account merge as critical", () => {
    const r = analyzeTransaction(
      tx({ operations: [{ type: "accountMerge", destination: ADDR_B }] }),
    );
    expect(r.score).toBeGreaterThanOrEqual(60);
  });
  it("flags unlimited trustlines, not trustline removal", () => {
    const unlimited = analyzeTransaction(
      tx({
        operations: [
          { type: "changeTrust", assetCode: "USDC", assetIssuer: ADDR_B, limit: "922337203685.4775807" },
        ],
      }),
    );
    expect(unlimited.reasons.some((x) => x.title.includes("UNLIMITED"))).toBe(true);
    const removal = analyzeTransaction(
      tx({ operations: [{ type: "changeTrust", assetCode: "USDC", assetIssuer: ADDR_B, limit: "0" }] }),
    );
    expect(removal.score).toBeLessThan(10);
  });
  it("warns about missing memo on large payments", () => {
    const r = analyzeTransaction(
      tx({ operations: [{ type: "payment", destination: ADDR_B, amount: "500", assetCode: "XLM" }] }),
    );
    expect(r.reasons.some((x) => x.title.includes("No memo"))).toBe(true);
  });
  it("flags abnormal fees and zero thresholds", () => {
    const r = analyzeTransaction(
      tx({ feeStroops: "50000000", operations: [{ type: "setOptions", lowThreshold: 0 }] }),
    );
    expect(r.reasons.some((x) => x.title.includes("fee"))).toBe(true);
    expect(r.reasons.some((x) => x.title.includes("thresholds to zero"))).toBe(true);
  });
  it("folds destination-account risk into the report", () => {
    const r = analyzeTransaction(
      tx({
        memo: { type: "text", value: "hi" },
        operations: [{ type: "payment", destination: ADDR_B, amount: "50", assetCode: "XLM" }],
      }),
      {
        now: NOW,
        destinationProfile: {
          id: ADDR_B,
          exists: true,
          createdAt: "2026-12-19T11:30:00Z",
          recentTxCount: 1,
          balanceXlm: 1.1,
        },
      },
    );
    expect(r.reasons.some((x) => x.title.startsWith("Destination:"))).toBe(true);
    expect(r.score).toBeGreaterThan(20);
  });
});
