import { describe, expect, it } from "vitest";
import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { explainXdr } from "../src/lib/stellar/xdr";
import { analyzeTransaction } from "../src/lib/risk/engine";
import { demoCases } from "../src/lib/stellar/demo";

function fixed(byte: number): Keypair {
  return Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(byte));
}

function buildXdr(build: (b: TransactionBuilder) => TransactionBuilder): string {
  const b = new TransactionBuilder(new Account(fixed(7).publicKey(), "1000"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  });
  return build(b).setTimeout(300).build().toXDR();
}

describe("XDR explainer", () => {
  it("explains a simple payment in plain English", () => {
    const xdr = buildXdr((b) =>
      b
        .addOperation(Operation.payment({ destination: fixed(11).publicKey(), asset: Asset.native(), amount: "25" }))
        .addMemo(Memo.text("Invoice 1042")),
    );
    const explained = explainXdr(xdr);
    expect(explained.parsed.operations).toHaveLength(1);
    expect(explained.parsed.operations[0].type).toBe("payment");
    expect(explained.lines.join("\n")).toContain("Send 25.0000000 XLM");
    expect(explained.lines.join("\n")).toContain("Invoice 1042");
    expect(analyzeTransaction(explained.parsed).level).toBe("low");
  });

  it("surfaces signer takeover hidden in a bundle", () => {
    const xdr = buildXdr((b) =>
      b
        .addOperation(Operation.payment({ destination: fixed(11).publicKey(), asset: Asset.native(), amount: "10" }))
        .addOperation(
          Operation.setOptions({ signer: { ed25519PublicKey: fixed(13).publicKey(), weight: 1 }, masterWeight: 0 }),
        ),
    );
    const explained = explainXdr(xdr);
    expect(explained.lines.join("\n")).toContain("add signer");
    expect(explained.lines.join("\n")).toContain("lose control");
    const report = analyzeTransaction(explained.parsed);
    expect(report.level).toBe("critical");
    expect(report.score).toBe(100);
  });

  it("explains unlimited trustline and account merge", () => {
    const trust = explainXdr(
      buildXdr((b) => b.addOperation(Operation.changeTrust({ asset: new Asset("USDC", fixed(17).publicKey()) }))),
    );
    expect(trust.parsed.operations[0].limit).toBe("922337203685.4775807");
    expect(analyzeTransaction(trust.parsed).reasons.some((r) => r.title.includes("UNLIMITED"))).toBe(true);

    const merge = explainXdr(
      buildXdr((b) => b.addOperation(Operation.accountMerge({ destination: fixed(13).publicKey() }))),
    );
    expect(merge.lines.join("\n")).toContain("ALL your XLM");
  });

  it("decodes manageData values", () => {
    const explained = explainXdr(
      buildXdr((b) => b.addOperation(Operation.manageData({ name: "shield", value: "proof" }))),
    );
    expect(explained.parsed.operations[0].dataName).toBe("shield");
    expect(explained.parsed.operations[0].dataValue).toBe("proof");
  });

  it("rejects non-XDR input with a helpful error", () => {
    expect(() => explainXdr("not base64 xdr at all!!!")).toThrow(/doesn't parse/);
  });

  it("every seeded demo XDR parses and scores as labelled", () => {
    const cases = demoCases().filter((c) => c.kind === "xdr");
    expect(cases.length).toBeGreaterThanOrEqual(4);
    for (const c of cases) {
      const report = analyzeTransaction(explainXdr(c.input!).parsed);
      if (c.id === "safe-payment") expect(report.level).toBe("low");
      if (c.id === "drainer") expect(report.level).toBe("critical");
      if (c.id === "merge") expect(report.score).toBeGreaterThanOrEqual(75);
      if (c.id === "fake-usdc") expect(report.score).toBeGreaterThanOrEqual(25);
    }
  });
});
