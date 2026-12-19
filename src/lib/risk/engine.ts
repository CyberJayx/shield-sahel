import { isValidStellarPublicKey, looksLikeSecretSeed, shortenAddress } from "./address";
import { analyzeDomainReasons, parseDomain } from "./domain";
import type {
  AccountProfile,
  InputKind,
  ParsedTransaction,
  Reason,
  RiskLevel,
  RiskReport,
} from "./types";

export { isValidStellarPublicKey, looksLikeSecretSeed, shortenAddress };

/* ------------------------------------------------------------------ */
/* Scoring                                                             */
/* ------------------------------------------------------------------ */

export function levelForScore(score: number): RiskLevel {
  if (score >= 75) return "critical";
  if (score >= 50) return "high";
  if (score >= 25) return "medium";
  return "low";
}

const VERDICTS: Record<RiskLevel, string> = {
  low: "No strong danger signals — still verify the details yourself.",
  medium: "Proceed only if you expected this and can explain every line.",
  high: "High risk. Do not sign unless you fully trust the source.",
  critical: "STOP. This matches known wallet-draining patterns.",
};

export function buildReport(summary: string, reasons: Reason[]): RiskReport {
  const raw = reasons.reduce((sum, r) => sum + r.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(raw)));
  const level = levelForScore(score);
  const sorted = [...reasons].sort((a, b) => b.points - a.points);
  return {
    score,
    level,
    verdict: VERDICTS[level],
    summary,
    reasons: sorted,
    checkedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Input detection                                                     */
/* ------------------------------------------------------------------ */

export function detectInputKind(raw: string): InputKind {
  const input = raw.trim();
  if (!input) return "unknown";
  if (isValidStellarPublicKey(input)) return "address";
  // Transaction XDR is base64, long, and contains no dots/spaces.
  if (/^[A-Za-z0-9+/=]{80,}$/.test(input) && !input.includes(".")) return "xdr";
  if (parseDomain(input)) return "domain";
  return "unknown";
}

/* ------------------------------------------------------------------ */
/* Memo / message scam patterns                                        */
/* ------------------------------------------------------------------ */

const MEMO_PATTERNS: { re: RegExp; points: number; title: string; detail: string }[] = [
  {
    re: /seed\s*phrase|recovery\s*phrase|mnemonic|private\s*key|secret\s*key/i,
    points: 60,
    title: "Asks for your seed phrase / private key",
    detail:
      "No legitimate service ever needs your seed phrase. Anyone asking is stealing your wallet — full stop.",
  },
  {
    re: /verify\s*(your\s*)?(wallet|account)|validate\s*wallet|sync\s*wallet|restore\s*wallet/i,
    points: 45,
    title: "\"Verify your wallet\" lure",
    detail:
      "Wallet verification requests are the #1 drainer pretext. Real wallets never ask you to verify by signing or entering secrets.",
  },
  {
    re: /claim\s*(your\s*)?(reward|airdrop|bonus|prize|gift)|airdrop|giveaway/i,
    points: 35,
    title: "Airdrop / claim lure",
    detail:
      "Unsolicited claim messages route you to a drainer site. Real airdrops don't arrive as surprise memos from strangers.",
  },
  {
    re: /send\s*\d+.*(get|receive|double|2x|return)|double\s*your/i,
    points: 50,
    title: "\"Send X, get 2X back\" doubling scam",
    detail: "The oldest crypto scam there is. Nothing comes back.",
  },
  {
    re: /support\s*(agent|team|desk)|customer\s*care|help\s*desk/i,
    points: 30,
    title: "Fake support impersonation",
    detail:
      "Support teams don't cold-message you in transaction memos. This is an impersonator building trust before the drain.",
  },
  {
    re: /urgent|immediately|account\s*(will\s*be\s*)?(suspended|frozen|closed|locked)|action\s*required/i,
    points: 25,
    title: "Urgency / account-threat pressure",
    detail:
      "Manufactured panic is how scammers stop you thinking. Slow down — a real deadline survives a phone call to a trusted person.",
  },
  {
    re: /https?:\/\/|www\.|\.xyz|\.top|\.click/i,
    points: 20,
    title: "Contains a link",
    detail:
      "Links in memos/messages lead to phishing kits. Check the domain with Shield before opening — and never connect your wallet there.",
  },
];

export function analyzeMemoText(text: string): Reason[] {
  if (!text) return [];
  const reasons: Reason[] = [];
  for (const p of MEMO_PATTERNS) {
    if (p.re.test(text)) {
      reasons.push({
        severity: p.points >= 50 ? "critical" : p.points >= 35 ? "high" : "medium",
        points: p.points,
        title: p.title,
        detail: p.detail,
      });
    }
  }
  return reasons;
}

/* ------------------------------------------------------------------ */
/* Account analysis                                                    */
/* ------------------------------------------------------------------ */

function ageHours(createdAt: string, now: Date): number {
  return (now.getTime() - new Date(createdAt).getTime()) / 3_600_000;
}

export function analyzeAccount(
  profile: AccountProfile,
  opts: { now?: Date } = {},
): RiskReport {
  const now = opts.now ?? new Date();
  const reasons: Reason[] = [];
  const short = shortenAddress(profile.id);

  if (!isValidStellarPublicKey(profile.id)) {
    reasons.push({
      severity: "high",
      points: 55,
      title: "Not a valid Stellar address",
      detail: `"${profile.id}" fails Stellar address checksum validation. It may be mistyped, truncated, or for a different network. Sending here can lose funds permanently.`,
    });
    return buildReport(`Invalid address: ${profile.id}`, reasons);
  }

  if (!profile.exists) {
    reasons.push({
      severity: "high",
      points: 45,
      title: "Account does not exist on the network yet",
      detail:
        "This address has never been funded. A normal payment to it will fail; a create-account payment would hand funds to whoever holds its key. If someone just gave you this address to \"receive\" money, ask why it has no history.",
    });
    return buildReport(`Unfunded account ${short} — no on-chain history.`, reasons);
  }

  if (profile.createdAt) {
    const hours = ageHours(profile.createdAt, now);
    if (hours < 1) {
      reasons.push({
        severity: "critical",
        points: 42,
        title: "Account created less than an hour ago",
        detail:
          "Brand-new accounts are the default for scam collections — created, used for a few victims, abandoned. A legitimate business or exchange address is almost never this young.",
      });
    } else if (hours < 24) {
      reasons.push({
        severity: "high",
        points: 32,
        title: "Account created in the last 24 hours",
        detail:
          "Very new account. Scam operations rotate fresh addresses daily to stay ahead of blocklists.",
      });
    } else if (hours < 24 * 7) {
      reasons.push({
        severity: "medium",
        points: 18,
        title: "Account is less than a week old",
        detail: "Young account with little track record. Extra caution on large amounts.",
      });
    } else if (hours < 24 * 30) {
      reasons.push({
        severity: "low",
        points: 8,
        title: "Account is less than a month old",
        detail: "Still building history. Not damning, but not established either.",
      });
    } else if (hours > 24 * 365) {
      reasons.push({
        severity: "info",
        points: -15,
        title: "Account is over a year old",
        detail:
          "Long-lived accounts are harder for scammers to fake. Age alone isn't proof of honesty, but it's a real trust signal.",
      });
    } else if (hours > 24 * 90) {
      reasons.push({
        severity: "info",
        points: -8,
        title: "Account has several months of history",
        detail: "Established account age lowers (but does not remove) risk.",
      });
    }
  } else {
    reasons.push({
      severity: "low",
      points: 6,
      title: "Account age unknown",
      detail: "Shield couldn't determine when this account was created, so age can't vouch for it.",
    });
  }

  if (profile.lastActivityAt) {
    const idleDays = ageHours(profile.lastActivityAt, now) / 24;
    if (idleDays > 365) {
      reasons.push({
        severity: "medium",
        points: 14,
        title: "Dormant for over a year",
        detail:
          "Long-dormant accounts suddenly receiving/soliciting funds can be compromised keys being cashed out, or a lookalike of a known address.",
      });
    }
  }

  if (profile.recentTxCount !== undefined) {
    if (profile.recentTxCount === 0) {
      reasons.push({
        severity: "medium",
        points: 12,
        title: "No transaction activity found",
        detail: "An account with no activity has no reputation to check against.",
      });
    } else if (profile.recentTxCount >= 50) {
      reasons.push({
        severity: "info",
        points: -6,
        title: "Active account with substantial history",
        detail: `At least ${profile.recentTxCount} recent transactions sampled — an operating account, not a throwaway.`,
      });
    }
  }

  if (profile.balanceXlm !== undefined && profile.balanceXlm < 2) {
    reasons.push({
      severity: "low",
      points: 8,
      title: "Near-empty balance",
      detail: `Only ${profile.balanceXlm.toFixed(2)} XLM held — close to the minimum reserve. Throwaway collection accounts are usually kept near-empty.`,
    });
  }

  if (profile.masterWeight === 0) {
    reasons.push({
      severity: "medium",
      points: 15,
      title: "Original key has been disabled (master weight 0)",
      detail:
        "This account is controlled entirely by other signer keys. That's legitimate for multisig custody — and also exactly what a drained/taken-over account looks like. Know which one you're dealing with.",
    });
  }

  if ((profile.signerCount ?? 1) > 3) {
    reasons.push({
      severity: "low",
      points: 6,
      title: `${profile.signerCount} signers on this account`,
      detail:
        "Many signers can mean a real multisig setup — or several attacker keys added over time. Verify out-of-band for large payments.",
    });
  }

  if (profile.homeDomain) {
    const domainReasons = analyzeDomainReasons(profile.homeDomain);
    const worst = Math.max(...domainReasons.map((r) => r.points));
    if (worst >= 40) {
      reasons.push({
        severity: "high",
        points: 35,
        title: `Home domain impersonates a known brand (${profile.homeDomain})`,
        detail:
          "This account claims a home domain that looks like a known wallet/exchange. Asset issuers and services set home domains for identity — impersonators set them to borrow trust.",
      });
    } else {
      reasons.push({
        severity: "info",
        points: -5,
        title: `Publishes a home domain (${profile.homeDomain})`,
        detail:
          "A home domain is a public identity anchor (stellar.toml). Check that the domain itself is the real one before trusting assets from this account.",
      });
    }
  }

  if (profile.flags?.authClawbackEnabled) {
    reasons.push({
      severity: "medium",
      points: 12,
      title: "Issuer can claw back its assets",
      detail:
        "This account issues assets with clawback enabled — the issuer can seize those tokens back from holders. Fine for regulated stablecoins, dangerous from an unknown issuer.",
    });
  }

  if ((profile.trustlineCount ?? 0) > 50) {
    reasons.push({
      severity: "low",
      points: 8,
      title: `${profile.trustlineCount} trustlines`,
      detail:
        "Holding dozens of assets matches airdrop-farming / spam-token collection patterns more than a normal user or business.",
    });
  }

  if (reasons.length === 0) {
    reasons.push({
      severity: "info",
      points: 4,
      title: "No strong risk signals",
      detail:
        "Nothing in this account's age, activity, signers or domain stands out. Shield checks patterns, not intentions — confirm the address with the recipient through a second channel for large amounts.",
    });
  }

  return buildReport(
    `Account ${short}${profile.isDemo ? " (demo data)" : ""} — ${reasons.length} signal${reasons.length === 1 ? "" : "s"} checked.`,
    reasons,
  );
}

/* ------------------------------------------------------------------ */
/* Domain analysis                                                     */
/* ------------------------------------------------------------------ */

export function analyzeDomain(input: string): RiskReport {
  const parsed = parseDomain(input);
  const reasons = analyzeDomainReasons(input);
  return buildReport(
    parsed
      ? `Domain ${parsed.host} (real registrable domain: ${parsed.registrable}).`
      : `Could not parse "${input}" as a domain.`,
    reasons,
  );
}

/* ------------------------------------------------------------------ */
/* Transaction analysis                                                */
/* ------------------------------------------------------------------ */

const UNLIMITED_TRUSTLINE = 9.223372036854776e18 / 1e7; // int64 max in asset units

function num(v: string | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function analyzeTransaction(
  tx: ParsedTransaction,
  opts: { destinationProfile?: AccountProfile; now?: Date } = {},
): RiskReport {
  const reasons: Reason[] = [];
  const ops = tx.operations;
  const hasPayment = ops.some((o) =>
    ["payment", "pathPaymentStrictReceive", "pathPaymentStrictSend", "createAccount"].includes(o.type),
  );
  let hasDangerousOp = false;

  for (const op of ops) {
    switch (op.type) {
      case "setOptions": {
        if (op.signerKey && (op.signerWeight ?? 0) > 0) {
          hasDangerousOp = true;
          reasons.push({
            severity: "critical",
            points: 55,
            title: "Adds a NEW SIGNER to your account",
            detail: `This gives key ${shortenAddress(op.signerKey)} (weight ${op.signerWeight}) power to sign transactions for your account. This is the single most common wallet-drainer move: they don't need your seed phrase if you sign this.`,
          });
        }
        if (op.masterWeight === 0) {
          hasDangerousOp = true;
          reasons.push({
            severity: "critical",
            points: 50,
            title: "Disables YOUR OWN key (master weight → 0)",
            detail:
              "After this, your seed phrase no longer controls your account. Combined with a new signer, your funds are gone and unrecoverable.",
          });
        }
        const thresholds = [op.lowThreshold, op.medThreshold, op.highThreshold].filter(
          (t) => t !== undefined,
        ) as number[];
        if (thresholds.some((t) => t === 0)) {
          hasDangerousOp = true;
          reasons.push({
            severity: "high",
            points: 40,
            title: "Lowers signing thresholds to zero",
            detail:
              "Zero thresholds mean operations can be authorized with effectively no signature weight — your account becomes open to anyone with a signer slot.",
          });
        }
        if (op.homeDomain) {
          reasons.push({
            severity: "low",
            points: 8,
            title: `Changes your account's home domain to ${op.homeDomain}`,
            detail:
              "Home domain is your account's public identity anchor. Only set this if you operate that domain.",
          });
        }
        break;
      }
      case "accountMerge": {
        hasDangerousOp = true;
        reasons.push({
          severity: "critical",
          points: 60,
          title: "MERGES (empties and closes) your account",
          detail: `Account merge sends your ENTIRE XLM balance to ${op.destination ? shortenAddress(op.destination) : "another account"} and deletes your account. There is no undo.`,
        });
        break;
      }
      case "changeTrust": {
        const limit = num(op.limit);
        if (limit === 0) {
          reasons.push({
            severity: "info",
            points: 0,
            title: `Removes trustline for ${op.assetCode ?? "an asset"}`,
            detail: "Closing a trustline is normally safe cleanup (balance must be zero first).",
          });
        } else if (limit >= UNLIMITED_TRUSTLINE / 2 || limit > 1e12) {
          hasDangerousOp = true;
          reasons.push({
            severity: "high",
            points: 28,
            title: `UNLIMITED trustline for ${op.assetCode ?? "an asset"}`,
            detail: `You would trust issuer ${op.assetIssuer ? shortenAddress(op.assetIssuer) : "?"} for an unlimited amount of ${op.assetCode ?? "this asset"}. On Stellar a trustline alone can't move your XLM, but scam assets use it to fake balances and set up follow-on phishing. Only trust issuers you verified.`,
          });
        } else {
          reasons.push({
            severity: "medium",
            points: 14,
            title: `Adds trustline for ${op.assetCode ?? "an asset"} (limit ${op.limit})`,
            detail: `Trusting issuer ${op.assetIssuer ? shortenAddress(op.assetIssuer) : "?"} for ${op.assetCode ?? "this asset"}. Verify the issuer is the real one — anyone can issue a token with a famous name like "USDC".`,
          });
        }
        break;
      }
      case "payment":
      case "createAccount": {
        const amount = num(op.amount ?? op.startingBalance);
        const asset = op.assetCode ?? "XLM";
        if (op.destination && op.destination === tx.source) {
          reasons.push({
            severity: "info",
            points: 0,
            title: "Payment to yourself",
            detail: "Source and destination are the same account.",
          });
        }
        if (asset === "XLM" && amount >= 10000) {
          reasons.push({
            severity: "medium",
            points: 22,
            title: `Large payment: ${amount.toLocaleString()} XLM`,
            detail:
              "Large transfers deserve a second-channel confirmation of the destination address. One swapped character sends it to a stranger forever.",
          });
        } else if (asset === "XLM" && amount >= 1000) {
          reasons.push({
            severity: "low",
            points: 12,
            title: `Sizeable payment: ${amount.toLocaleString()} XLM`,
            detail: "Double-check the destination address character by character before signing.",
          });
        }
        if (asset !== "XLM" && op.assetIssuer) {
          reasons.push({
            severity: "low",
            points: 8,
            title: `Sends ${asset} from issuer ${shortenAddress(op.assetIssuer)}`,
            detail: `Anyone can create an asset called "${asset}". The issuer address is the identity — confirm it matches the real ${asset} issuer.`,
          });
        }
        if (op.type === "createAccount") {
          reasons.push({
            severity: "low",
            points: 6,
            title: "Creates/funds a brand-new account",
            detail: `This funds ${op.destination ? shortenAddress(op.destination) : "a new account"} into existence with ${op.startingBalance ?? "?"} XLM. Make sure that address belongs to who you think it does.`,
          });
        }
        break;
      }
      case "pathPaymentStrictReceive":
      case "pathPaymentStrictSend": {
        const sendMax = num(op.sendMax);
        const destMin = num(op.destMin);
        if (sendMax > 0 && destMin > 0 && destMin < sendMax * 0.5) {
          hasDangerousOp = true;
          reasons.push({
            severity: "high",
            points: 30,
            title: "Path payment with terrible minimum received",
            detail: `You could send up to ${op.sendMax} but are guaranteed only ${op.destMin} at the other end — over half can vanish into a manipulated exchange path.`,
          });
        } else {
          reasons.push({
            severity: "low",
            points: 8,
            title: "Path payment (asset conversion)",
            detail:
              "This converts one asset to another through the DEX order books. Check the send/receive amounts and the minimum-received floor.",
          });
        }
        break;
      }
      case "invokeHostFunction": {
        const fn = (op.functionName ?? "").toLowerCase();
        if (fn.includes("approve") || fn.includes("allowance")) {
          hasDangerousOp = true;
          reasons.push({
            severity: "high",
            points: 35,
            title: `Smart-contract approval (${op.functionName})`,
            detail:
              "Approvals let a contract move your tokens later without asking again. Only approve contracts you trust, for amounts you intend.",
          });
        } else {
          reasons.push({
            severity: "medium",
            points: 20,
            title: `Smart-contract call${op.functionName ? `: ${op.functionName}` : ""}`,
            detail: `Contract ${op.contractId ? shortenAddress(op.contractId) : "(unknown)"}. Shield v1 can't fully decode Soroban arguments yet, so treat unknown contract calls as untrusted until the contract is verified.`,
          });
        }
        break;
      }
      case "clawback": {
        hasDangerousOp = true;
        reasons.push({
          severity: "high",
          points: 30,
          title: "Clawback operation",
          detail: "This seizes issued assets back from a holder. Legitimate only for the asset's issuer under a disclosed policy.",
        });
        break;
      }
      case "manageData": {
        reasons.push({
          severity: "low",
          points: 5,
          title: `Writes data entry "${op.dataName ?? ""}" to your account`,
          detail:
            "Data entries are public labels on your account. Harmless usually — but check you recognize the name/value; attackers use them to mark or confuse accounts.",
        });
        break;
      }
      case "beginSponsoringFutureReserves":
      case "endSponsoringFutureReserves":
      case "revokeSponsorship": {
        reasons.push({
          severity: "medium",
          points: 12,
          title: "Sponsorship change",
          detail:
            "Sponsorship shifts who pays your account reserves. Unexpected sponsorship changes can lock or expose an account — only sign if you arranged it.",
        });
        break;
      }
      case "liquidityPoolDeposit":
      case "liquidityPoolWithdraw": {
        reasons.push({
          severity: "medium",
          points: 12,
          title: op.type === "liquidityPoolDeposit" ? "Liquidity pool deposit" : "Liquidity pool withdrawal",
          detail:
            "Pool positions carry impermanent-loss and pool-counterparty risk. Verify the pool assets and amounts.",
        });
        break;
      }
      case "bumpSequence": {
        reasons.push({
          severity: "info",
          points: 2,
          title: "Bumps account sequence number",
          detail: "Invalidates earlier pre-signed transactions. Unusual to see in a normal payment flow.",
        });
        break;
      }
      default: {
        reasons.push({
          severity: "low",
          points: 6,
          title: `Operation: ${op.type}`,
          detail: "Shield recognizes this operation type but has no specific danger rule for it yet.",
        });
      }
    }
  }

  // Bundled-operation trick: innocent-looking payment + account takeover.
  if (ops.length > 1 && hasPayment && hasDangerousOp) {
    reasons.push({
      severity: "critical",
      points: 25,
      title: "Dangerous operation BUNDLED with a payment",
      detail:
        "This transaction mixes an ordinary-looking payment with an account-control change. Wallets often show the payment prominently and bury the rest — that is exactly how drainers hide in plain sight.",
    });
  } else if (ops.length > 3) {
    reasons.push({
      severity: "medium",
      points: 10,
      title: `${ops.length} operations in one transaction`,
      detail:
        "Multi-operation transactions are powerful and easy to hide things in. Read every line of the summary before signing.",
    });
  }

  // Fee sanity.
  const feeXlm = num(tx.feeStroops) / 1e7;
  if (feeXlm > 1) {
    reasons.push({
      severity: "high",
      points: 20,
      title: `Abnormally high fee: ${feeXlm} XLM`,
      detail:
        "Normal Stellar fees are a tiny fraction of 1 XLM. A fee this large either wastes your money or signals a manipulated transaction.",
    });
  } else if (feeXlm > 0.1) {
    reasons.push({
      severity: "low",
      points: 8,
      title: `Elevated fee: ${feeXlm} XLM`,
      detail: "Higher than a typical Stellar fee. Check why before signing.",
    });
  }

  // Memo checks.
  const memoText = tx.memo?.type === "text" ? tx.memo.value ?? "" : "";
  if (memoText) reasons.push(...analyzeMemoText(memoText));
  const largestPayment = Math.max(
    0,
    ...ops.filter((o) => o.type === "payment").map((o) => num(o.amount)),
  );
  if (hasPayment && largestPayment >= 100 && (!tx.memo || tx.memo.type === "none")) {
    reasons.push({
      severity: "medium",
      points: 12,
      title: "No memo on a sizeable payment",
      detail:
        "Exchange and custodial deposits usually REQUIRE a memo to credit your account. Sending 100+ XLM without one can strand the funds. If this is an exchange deposit, stop and add the exact memo they gave you.",
    });
  }

  // Destination profile, when the caller fetched one.
  if (opts.destinationProfile) {
    const destReport = analyzeAccount(opts.destinationProfile, { now: opts.now });
    const top = destReport.reasons.filter((r) => r.points >= 18).slice(0, 2);
    for (const r of top) {
      reasons.push({
        severity: r.severity,
        points: Math.round(r.points * 0.7),
        title: `Destination: ${r.title}`,
        detail: r.detail,
      });
    }
  }

  if (reasons.length === 0) {
    reasons.push({
      severity: "info",
      points: 3,
      title: "No danger patterns detected",
      detail:
        "Shield found no signer changes, merges, unlimited trustlines, scam memos or fee anomalies. Confirm amount and destination match what you intended — Shield can't know your intent.",
    });
  }

  return buildReport(
    `Transaction from ${shortenAddress(tx.source)} with ${ops.length} operation${ops.length === 1 ? "" : "s"}.`,
    reasons,
  );
}
