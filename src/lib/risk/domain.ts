import { KNOWN_BRANDS, LURE_KEYWORDS, RISKY_TLDS } from "./brands";
import type { Reason } from "./types";

/** Levenshtein edit distance (classic DP, labels are short). */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  let curr = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/**
 * Fold common homoglyph / leetspeak substitutions so "1obstr", "l0bstr"
 * and "rnicrosoft"-style tricks compare equal to the real brand.
 */
export function foldHomoglyphs(label: string): string {
  return label
    .toLowerCase()
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/0/g, "o")
    .replace(/1/g, "l")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/8/g, "b")
    .replace(/@/g, "a")
    .replace(/\$/g, "s")
    .replace(/[-_]/g, "");
}

export interface ParsedDomain {
  host: string;
  /** Registrable domain, e.g. "lobstr.co" (naive: last two labels). */
  registrable: string;
  label: string;
  tld: string;
  subdomains: string[];
}

const MULTI_PART_SUFFIXES = new Set([
  "co.uk", "com.ng", "org.ng", "co.ke", "com.gh", "co.za", "com.au",
]);

export function parseDomain(input: string): ParsedDomain | null {
  let host = input.trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // strip scheme
  host = host.split(/[/?#]/)[0]; // strip path/query
  host = host.split("@").pop() ?? host; // strip userinfo trick
  host = host.split(":")[0]; // strip port
  host = host.replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  const parts = host.split(".");
  const lastTwo = parts.slice(-2).join(".");
  const suffixLen = MULTI_PART_SUFFIXES.has(lastTwo) ? 3 : 2;
  if (parts.length < suffixLen) return null;
  const registrable = parts.slice(-suffixLen).join(".");
  return {
    host,
    registrable,
    label: parts[parts.length - suffixLen],
    tld: parts[parts.length - 1],
    subdomains: parts.slice(0, parts.length - suffixLen),
  };
}

export function analyzeDomainReasons(input: string): Reason[] {
  const reasons: Reason[] = [];
  const parsed = parseDomain(input);
  if (!parsed) {
    return [
      {
        severity: "medium",
        points: 30,
        title: "Could not parse this as a domain",
        detail: `"${input}" doesn't look like a valid website address. Don't connect a wallet or enter a seed phrase anywhere you can't identify.`,
      },
    ];
  }

  // Exact official domain (or a subdomain of one) → trusted.
  for (const brand of KNOWN_BRANDS) {
    if (brand.domains.some((d) => parsed.host === d || parsed.host.endsWith(`.${d}`))) {
      return [
        {
          severity: "info",
          points: -20,
          title: `Official ${brand.name} domain`,
          detail: `${parsed.host} is the real ${brand.name} domain (${brand.domains.join(", ")}). Still bookmark it — and never type your seed phrase into any website.`,
        },
      ];
    }
  }

  const foldedLabel = foldHomoglyphs(parsed.label);
  const foldedHostLabels = parsed.host.split(".").map(foldHomoglyphs);

  for (const brand of KNOWN_BRANDS) {
    for (const official of brand.domains) {
      // Brand's full official domain used as a subdomain of another site:
      // binance.com.claim-rewards.xyz
      if (parsed.host.startsWith(`${official}.`)) {
        reasons.push({
          severity: "critical",
          points: 65,
          title: `Fake ${brand.name} subdomain trick`,
          detail: `The real domain here is ${parsed.registrable} — "${official}" is only a subdomain label designed to fool you. This is not ${brand.name}.`,
        });
      }
    }
    for (const brandLabel of brand.labels) {
      if (foldedLabel === brandLabel && parsed.label !== brandLabel) {
        reasons.push({
          severity: "critical",
          points: 60,
          title: `Lookalike of ${brand.name} (character swap)`,
          detail: `"${parsed.label}" uses lookalike characters to imitate "${brandLabel}". The real ${brand.name} site is ${brand.domains[0]}.`,
        });
      } else if (
        foldedLabel !== brandLabel &&
        foldedLabel.includes(brandLabel) &&
        brandLabel.length >= 4
      ) {
        reasons.push({
          severity: "high",
          points: 50,
          title: `Uses the ${brand.name} name but isn't ${brand.name}`,
          detail: `"${parsed.registrable}" contains "${brandLabel}" but the official domain is ${brand.domains[0]}. Scammers add words like claim/verify/support to real brand names.`,
        });
      } else if (parsed.subdomains.some((s) => foldHomoglyphs(s) === brandLabel)) {
        reasons.push({
          severity: "high",
          points: 45,
          title: `${brand.name} name hidden in a subdomain`,
          detail: `"${brandLabel}" appears only as a subdomain of ${parsed.registrable}. Anyone can create that label — it proves nothing. Real ${brand.name}: ${brand.domains[0]}.`,
        });
      } else {
        const dist = editDistance(foldedLabel, brandLabel);
        if (dist === 1 && brandLabel.length >= 4) {
          reasons.push({
            severity: "high",
            points: 55,
            title: `One letter away from ${brand.name}`,
            detail: `"${parsed.label}" differs from "${brandLabel}" by a single character — the classic typosquat. Real ${brand.name}: ${brand.domains[0]}.`,
          });
        } else if (dist === 2 && brandLabel.length >= 6) {
          reasons.push({
            severity: "medium",
            points: 32,
            title: `Very similar to ${brand.name}`,
            detail: `"${parsed.label}" is two edits away from "${brandLabel}". If you meant ${brand.name}, go to ${brand.domains[0]} directly.`,
          });
        }
      }
    }
  }

  if (parsed.host.includes("xn--")) {
    reasons.push({
      severity: "high",
      points: 35,
      title: "Punycode (encoded) domain",
      detail:
        "This domain uses punycode (xn--), which can render as a perfect visual copy of a real brand using foreign-alphabet characters. Treat it as hostile until proven otherwise.",
    });
  }

  const lureHits = LURE_KEYWORDS.filter((k) =>
    foldedHostLabels.some((l) => l.includes(k)),
  );
  if (lureHits.length > 0) {
    reasons.push({
      severity: lureHits.length >= 2 ? "high" : "medium",
      points: Math.min(15 * lureHits.length, 30),
      title: `Scam lure words in the address: ${lureHits.slice(0, 3).join(", ")}`,
      detail:
        "Legitimate wallets and exchanges don't put claim/airdrop/verify/connect in their domain names. Scam sites do, because urgency is the product.",
    });
  }

  if (RISKY_TLDS.has(parsed.tld)) {
    reasons.push({
      severity: "low",
      points: 12,
      title: `High-abuse domain ending (.${parsed.tld})`,
      detail: `.${parsed.tld} domains are cheap and heavily used in phishing kits. Weak signal on its own — serious combined with a brand name.`,
    });
  }

  const hyphens = (parsed.label.match(/-/g) ?? []).length;
  const digits = (parsed.label.match(/\d/g) ?? []).length;
  if (hyphens >= 2 || digits >= 3) {
    reasons.push({
      severity: "low",
      points: 8,
      title: "Machine-generated looking name",
      detail: `"${parsed.label}" has ${hyphens} hyphens and ${digits} digits — a pattern of throwaway scam domains, not real products.`,
    });
  }

  if (reasons.length === 0) {
    reasons.push({
      severity: "info",
      points: 5,
      title: "No known-brand impersonation detected",
      detail: `${parsed.registrable} doesn't resemble the wallets/exchanges Shield tracks. That is not a guarantee of safety — check who sent you the link and never enter a seed phrase.`,
    });
  }
  return reasons;
}
