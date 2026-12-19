import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { AccountProfile } from "../risk/types";

/**
 * Seeded demo cases so Shield works fully offline and judges/users can see
 * every report type in one click. Demo XDRs are real, parseable Stellar
 * transaction envelopes built locally from fixed throwaway keys — they are
 * never signed for broadcast and hold no funds.
 */

function fixedKeypair(byte: number): Keypair {
  return Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(byte));
}

export const DEMO_SOURCE = fixedKeypair(7).publicKey();
const DEMO_DEST = fixedKeypair(11).publicKey();
const DEMO_ATTACKER = fixedKeypair(13).publicKey();
const DEMO_FAKE_ISSUER = fixedKeypair(17).publicKey();

function buildXdr(build: (b: TransactionBuilder) => TransactionBuilder): string {
  const account = new Account(DEMO_SOURCE, "1000");
  const builder = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  });
  return build(builder).setTimeout(300).build().toXDR();
}

export interface DemoCase {
  id: string;
  label: string;
  blurb: string;
  kind: "xdr" | "account" | "domain";
  /** Input fed through the normal pipeline (xdr/domain), if applicable. */
  input?: string;
  /** Seeded profile for account demos (bypasses Horizon). */
  profile?: AccountProfile;
}

function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 3_600_000).toISOString();
}

export function demoCases(): DemoCase[] {
  return [
    {
      id: "drainer",
      label: "🚨 Wallet drainer transaction",
      blurb: "Looks like a 10 XLM payment — secretly hands your account to an attacker.",
      kind: "xdr",
      input: buildXdr((b) =>
        b
          .addOperation(
            Operation.payment({ destination: DEMO_DEST, asset: Asset.native(), amount: "10" }),
          )
          .addOperation(
            Operation.setOptions({
              signer: { ed25519PublicKey: DEMO_ATTACKER, weight: 1 },
              masterWeight: 0,
            }),
          )
          .addMemo(Memo.text("Claim your airdrop reward")),
      ),
    },
    {
      id: "safe-payment",
      label: "✅ Ordinary payment",
      blurb: "25 XLM with an invoice memo. What a clean transaction looks like.",
      kind: "xdr",
      input: buildXdr((b) =>
        b
          .addOperation(
            Operation.payment({ destination: DEMO_DEST, asset: Asset.native(), amount: "25" }),
          )
          .addMemo(Memo.text("Invoice 1042 - design work")),
      ),
    },
    {
      id: "fake-usdc",
      label: "🪙 Fake USDC trustline",
      blurb: "Unlimited trustline for a \"USDC\" issued by a stranger.",
      kind: "xdr",
      input: buildXdr((b) =>
        b.addOperation(
          Operation.changeTrust({ asset: new Asset("USDC", DEMO_FAKE_ISSUER) }),
        ),
      ),
    },
    {
      id: "merge",
      label: "💀 Account merge",
      blurb: "Empties and deletes your account. Sometimes dressed up as \"migration\".",
      kind: "xdr",
      input: buildXdr((b) =>
        b
          .addOperation(Operation.accountMerge({ destination: DEMO_ATTACKER }))
          .addMemo(Memo.text("Verify wallet: migration")),
      ),
    },
    {
      id: "new-account",
      label: "🕐 Brand-new account",
      blurb: "Created 2 hours ago, near-empty, no history. Classic collection address.",
      kind: "account",
      profile: {
        id: DEMO_ATTACKER,
        exists: true,
        createdAt: hoursAgo(2),
        lastActivityAt: hoursAgo(1),
        recentTxCount: 3,
        balanceXlm: 1.5,
        signerCount: 1,
        masterWeight: 1,
        trustlineCount: 0,
        isDemo: true,
      },
    },
    {
      id: "established-account",
      label: "🏦 Established account",
      blurb: "3 years old, active, publishes a home domain.",
      kind: "account",
      profile: {
        id: DEMO_DEST,
        exists: true,
        createdAt: hoursAgo(24 * 365 * 3),
        lastActivityAt: hoursAgo(5),
        recentTxCount: 50,
        balanceXlm: 12500,
        signerCount: 1,
        masterWeight: 1,
        homeDomain: "lobstr.co",
        trustlineCount: 4,
        isDemo: true,
      },
    },
    {
      id: "phishing-domain",
      label: "🎣 Phishing domain",
      blurb: "lobstr-claim-rewards.xyz — brand name + lure words + risky TLD.",
      kind: "domain",
      input: "https://lobstr-claim-rewards.xyz/connect",
    },
    {
      id: "official-domain",
      label: "🔒 Official domain",
      blurb: "The real lobstr.co, for contrast.",
      kind: "domain",
      input: "lobstr.co",
    },
  ];
}
