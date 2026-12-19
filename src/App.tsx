import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeAccount,
  analyzeDomain,
  analyzeTransaction,
  buildReport,
  detectInputKind,
  looksLikeSecretSeed,
} from "./lib/risk/engine";
import type { RiskLevel, RiskReport, Severity } from "./lib/risk/types";
import { explainXdr } from "./lib/stellar/xdr";
import { fetchAccountProfile, NETWORK_LABEL } from "./lib/stellar/horizon";
import { demoCases, type DemoCase } from "./lib/stellar/demo";

interface Result {
  report: RiskReport;
  kindLabel: string;
  lines?: string[];
  note?: string;
}

const LEVEL_COLORS: Record<RiskLevel, string> = {
  low: "#34d399",
  medium: "#fbbf24",
  high: "#fb923c",
  critical: "#f87171",
};

const SEVERITY_LABEL: Record<Severity, string> = {
  info: "Info",
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

function ScoreGauge({ score, level }: { score: number; level: RiskLevel }) {
  const r = 52;
  const circumference = Math.PI * r; // semicircle
  const filled = (score / 100) * circumference;
  return (
    <div className="gauge" aria-label={`Risk score ${score} out of 100`}>
      <svg viewBox="0 0 130 78" width="170" height="102">
        <path
          d="M 13 72 A 52 52 0 0 1 117 72"
          fill="none"
          stroke="#1e293b"
          strokeWidth="13"
          strokeLinecap="round"
        />
        <path
          d="M 13 72 A 52 52 0 0 1 117 72"
          fill="none"
          stroke={LEVEL_COLORS[level]}
          strokeWidth="13"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
          style={{ transition: "stroke-dasharray .6s ease" }}
        />
      </svg>
      <div className="gauge-score" style={{ color: LEVEL_COLORS[level] }}>
        {score}
        <span>/100</span>
      </div>
      <div className="gauge-label">risk score</div>
    </div>
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

export default function App() {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const demos = useMemo(() => demoCases(), []);

  const kind = input.trim() ? detectInputKind(input) : null;

  const runAnalysis = useCallback(async (raw: string, demo?: DemoCase) => {
    const value = raw.trim();
    setError(null);
    setCopied(false);
    if (!value && !demo?.profile) {
      setError("Paste a Stellar address (G…), a transaction XDR, or a website domain first.");
      return;
    }
    if (looksLikeSecretSeed(value)) {
      setResult({
        kindLabel: "Secret seed detected",
        report: buildReport("You pasted what looks like a SECRET SEED (starts with S).", [
          {
            severity: "critical",
            points: 100,
            title: "Never paste your secret seed anywhere",
            detail:
              "Shield never needs it, and neither does any legitimate service. If you pasted this into any other website, move your funds to a new account now — that seed must be considered compromised.",
          },
        ]),
      });
      return;
    }

    setLoading(true);
    try {
      let next: Result;
      if (demo?.profile) {
        next = {
          kindLabel: "Account report (demo data)",
          report: analyzeAccount(demo.profile),
          note: "Seeded demo profile — no network call was made.",
        };
      } else {
        const detected = detectInputKind(value);
        if (detected === "address") {
          try {
            const profile = await withTimeout(fetchAccountProfile(value), 9000);
            next = {
              kindLabel: `Account report · ${NETWORK_LABEL}`,
              report: analyzeAccount(profile),
              note: `Live data from Horizon (${NETWORK_LABEL}). Shield only reads public chain data — it never asks for keys.`,
            };
          } catch {
            next = {
              kindLabel: "Account report (offline)",
              report: buildReport(`Address ${value.slice(0, 6)}… is format-valid, but Horizon couldn't be reached.`, [
                {
                  severity: "medium",
                  points: 30,
                  title: "Live account data unavailable",
                  detail:
                    "The address checksum is valid, but Shield couldn't fetch age/activity from Horizon (offline or network blocked). Don't rely on format alone — retry when connected, or try a demo case below.",
                },
              ]),
              note: "Offline fallback: format validation only.",
            };
          }
        } else if (detected === "xdr") {
          const explained = explainXdr(value);
          // Best-effort: fold in live destination risk when reachable.
          let destinationProfile;
          const dest = explained.parsed.operations.find(
            (o) => (o.type === "payment" || o.type === "createAccount") && o.destination,
          )?.destination;
          if (dest) {
            try {
              const p = await withTimeout(fetchAccountProfile(dest), 4000);
              if (p.exists) destinationProfile = p;
            } catch {
              /* offline: transaction-only analysis still stands */
            }
          }
          next = {
            kindLabel: "Transaction report",
            report: analyzeTransaction(explained.parsed, { destinationProfile }),
            lines: explained.lines,
            note: destinationProfile
              ? `Includes live destination-account checks from Horizon (${NETWORK_LABEL}).`
              : "Decoded locally from the XDR — no network needed for the transaction itself.",
          };
        } else if (detected === "domain") {
          next = { kindLabel: "Domain report", report: analyzeDomain(value) };
        } else {
          setError(
            "Shield couldn't recognize that input. Paste a Stellar address (56 chars, starts with G), a base64 transaction XDR, or a domain like lobstr.co.",
          );
          setLoading(false);
          return;
        }
      }
      setResult(next);
      if (!demo?.profile) {
        const url = new URL(window.location.href);
        url.searchParams.set("q", value);
        window.history.replaceState(null, "", url.toString());
      }
      requestAnimationFrame(() =>
        reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong analyzing that input.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) {
      setInput(q);
      void runAnalysis(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="page">
      <header className="nav">
        <div className="brand">
          <img src="/shield.svg" alt="" width="34" height="34" />
          <span>Shield</span>
        </div>
        <nav>
          <a href="#check">Check</a>
          <a href="#demo">Demo cases</a>
          <a href="#how">How it works</a>
          <a href="#limits">Limitations</a>
        </nav>
        <span className="network-pill">{NETWORK_LABEL}</span>
      </header>

      <main>
        <section className="hero" id="check">
          <h1>
            Know what you're <span className="accent">signing</span>.
          </h1>
          <p className="lede">
            Most wallet drains aren't hacks — they're signatures. A payment that secretly adds an
            attacker's key. A "USDC" trustline from a stranger. A claim site one letter off the
            real thing. Paste it into Shield first and get a plain-English risk report in seconds.
          </p>

          <div className="checker card">
            <label htmlFor="shield-input">
              Stellar address, transaction XDR, or website domain
            </label>
            <textarea
              id="shield-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={"G… address,  AAAA… transaction XDR,  or  lobstr-claim.xyz"}
              rows={3}
              spellCheck={false}
            />
            <div className="checker-row">
              <span className="kind-hint">
                {kind === "address" && "Detected: Stellar account address"}
                {kind === "xdr" && "Detected: transaction XDR envelope"}
                {kind === "domain" && "Detected: website domain"}
                {kind === "unknown" && "Not recognized yet — keep pasting"}
                {!kind && "Auto-detects what you paste. Nothing leaves your browser except public Horizon reads."}
              </span>
              <button
                className="primary"
                disabled={loading}
                onClick={() => void runAnalysis(input)}
              >
                {loading ? "Checking…" : "Check before I sign →"}
              </button>
            </div>
            {error && <p className="error" role="alert">{error}</p>}
          </div>

          <ul className="trust-row">
            <li>🔑 Never asks for seed phrases or keys</li>
            <li>📖 Plain English, not hex</li>
            <li>🧪 Works offline with demo cases</li>
            <li>🔗 Shareable report links</li>
          </ul>
        </section>

        {result && (
          <section className="card report" ref={reportRef} aria-live="polite">
            <div className="report-head">
              <ScoreGauge score={result.report.score} level={result.report.level} />
              <div className="report-title">
                <span
                  className="level-badge"
                  style={{ background: LEVEL_COLORS[result.report.level] }}
                >
                  {result.report.level.toUpperCase()} RISK
                </span>
                <h2>{result.report.verdict}</h2>
                <p className="muted">
                  {result.kindLabel} · {result.report.summary}
                </p>
                {result.note && <p className="muted small">{result.note}</p>}
                <button className="ghost" onClick={() => void share()}>
                  {copied ? "✓ Link copied" : "Copy shareable report link"}
                </button>
              </div>
            </div>

            {result.lines && (
              <div className="explainer">
                <h3>What this transaction actually does</h3>
                <ol>
                  {result.lines.map((line, i) => (
                    <li key={i} className={line.includes("⚠") ? "danger-line" : undefined}>
                      {line}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <h3>Why Shield scored it this way</h3>
            <div className="reasons">
              {result.report.reasons.map((r, i) => (
                <article key={i} className={`reason sev-${r.severity}`}>
                  <div className="reason-head">
                    <span className={`sev-badge sev-${r.severity}`}>
                      {SEVERITY_LABEL[r.severity]}
                    </span>
                    <strong>{r.title}</strong>
                    <span className="points">
                      {r.points > 0 ? `+${r.points}` : r.points}
                    </span>
                  </div>
                  <p>{r.detail}</p>
                </article>
              ))}
            </div>
          </section>
        )}

        <section id="demo" className="section">
          <h2>Try the demo cases</h2>
          <p className="muted">
            Real, parseable Stellar transactions and seeded profiles — no wallet, no network, no
            funds at risk. This is what the attacks actually look like.
          </p>
          <div className="demo-grid">
            {demos.map((d) => (
              <button
                key={d.id}
                className="demo-card"
                onClick={() => {
                  if (d.input) setInput(d.input);
                  void runAnalysis(d.input ?? "", d);
                }}
              >
                <strong>{d.label}</strong>
                <span>{d.blurb}</span>
              </button>
            ))}
          </div>
        </section>

        <section id="how" className="section">
          <h2>How Shield checks</h2>
          <div className="how-grid">
            <article className="card">
              <h3>1 · Decode</h3>
              <p>
                Transaction XDR is parsed locally into every operation it contains — including the
                ones wallets bury under a friendly payment summary. Addresses are checksum-verified;
                domains are normalized and compared against known brands.
              </p>
            </article>
            <article className="card">
              <h3>2 · Score</h3>
              <p>
                A pure, unit-tested risk engine weighs signer changes, account merges, unlimited
                trustlines, scam memos, account age/activity, lookalike domains (edit distance +
                homoglyph folding) and more into a 0–100 score with reasons.
              </p>
            </article>
            <article className="card">
              <h3>3 · Explain</h3>
              <p>
                You get the verdict first, then the evidence in plain English — what signing does,
                what each red flag means, and what to do instead. Share the link to warn someone
                else before they sign.
              </p>
            </article>
          </div>
        </section>

        <section id="limits" className="section card">
          <h2>Honest limitations</h2>
          <ul className="limits">
            <li>
              Shield is pattern-based, not an oracle. A low score means "no known danger signals",
              never "guaranteed safe". A patient scammer with an old account can still fool it.
            </li>
            <li>
              Account checks read {NETWORK_LABEL} via Horizon. Mainnet reads are one env var away;
              the engine itself is network-agnostic.
            </li>
            <li>
              Soroban contract calls are flagged cautiously but not fully decoded yet — unknown
              contracts and approvals score as risk until verified.
            </li>
            <li>
              The brand list is a starter set of the most-impersonated wallets/exchanges, not a
              comprehensive phishing blocklist.
            </li>
          </ul>
        </section>
      </main>

      <footer>
        <p>
          Shield by <strong>Sahel Finance</strong> · MIT licensed · Built for Stellar Hacks: Full
          Orbit · Roadmap: Celo agent-trust registry, Solana support, wallet-plugin SDK.
        </p>
        <p className="muted small">
          Shield is a safety aid, not financial advice. Never enter your seed phrase into any
          website — including one that looks like this.
        </p>
      </footer>
    </div>
  );
}
