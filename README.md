# 🛡️ Shield — Know what you're signing


**Pre-signing transaction safety checker for Stellar (and, next, Celo agents and Solana).**

Most wallet drains aren't hacks — they're signatures. A "payment" that secretly adds an
attacker's key as a signer. A trustline for a fake "USDC" issued by a stranger. An account
merge dressed up as a "wallet migration". A claim site one letter off the real thing.

Shield catches these *before* you sign. Paste any of:

- a **Stellar account address** (`G…`) → age/activity/signer/domain risk report from live Horizon data,
- a **transaction XDR envelope** → every operation decoded into plain English + danger scoring,
- a **website domain** → lookalike/phishing check against known wallets & exchanges (edit distance + homoglyph folding),

…and get a **0–100 risk score with human-readable reasons** and a shareable report link.

> Shield never asks for seed phrases or private keys. If you paste one, it warns you and
> tells you to move your funds. It only reads public chain data.

## Live proof (Stellar testnet)

| | |
|---|---|
| Testnet account | `GCFWQGGEI5WHP6QTCIN3UWY5KJOPRA5B2NVFPAXAE7R74IROO544VIX7` |
| Proof transaction | [`85837d6c…fa274`](https://stellar.expert/explorer/testnet/tx/85837d6c8d432028acfdc603c038be38e79a44bd86b5a7aa4bb39d1fde9fa274) |
| What it does | `manageData("shield-proof", "know-what-you-sign")` + 1 XLM self-payment |
| Reproduce | `npm run proof:testnet` (generates/funds its own throwaway testnet key via Friendbot) |

Machine-readable record: [`testnet-proof.json`](./testnet-proof.json).

## What Shield checks

**Transactions (XDR)**
- New signer added / your master key disabled / thresholds zeroed (account takeover)
- Dangerous operations *bundled* behind an innocent-looking payment — the classic drainer shape
- Account merge (empties + deletes your account)
- Unlimited trustlines and fake-name assets (anyone can issue "USDC"; the issuer is the identity)
- Scam memos: seed-phrase requests, "verify wallet", claim/airdrop lures, doubling scams, fake support, urgency pressure
- Missing memo on sizeable payments (exchange deposits get stranded), abnormal fees,
  path-payment minimum-received traps, Soroban approvals, clawbacks, sponsorship changes
- Live destination-account risk folded in when Horizon is reachable

**Accounts (Horizon reads)**
- Account age (minutes/hours/days — scam collection accounts are young and disposable)
- Dormancy, activity volume, near-empty balance, disabled master key, signer count
- Home-domain identity (including home domains that impersonate known brands)
- Clawback-enabled issuers, trustline-farm patterns

**Domains**
- Typosquats (edit distance 1–2 from known brands), homoglyph swaps (`1obstr`, `rnicrosoft`)
- Brand name + lure words (`lobstr-claim-rewards.xyz`), brand-as-subdomain tricks
  (`binance.com.verify-wallet.top`), punycode, high-abuse TLDs

**Demo mode** — 8 one-click seeded cases (drainer tx, safe payment, fake-USDC trustline,
account merge, new vs. established account, phishing vs. official domain) work fully offline.
Demo XDRs are real, parseable Stellar envelopes built locally from throwaway keys.

## Screenshots

<!-- Capture these three before submitting; the UI is designed around them. -->
1. **Hero / checker** — "Know what you're signing" headline, paste box with auto-detect hint,
   demo-case grid below. *Alt: Shield home page with paste box for address, XDR, or domain.*
2. **Critical report** — the wallet-drainer demo: red 100/100 gauge, "STOP" verdict,
   plain-English operation list with the signer-add line highlighted, reason cards
   (BUNDLED operation, new signer, master weight 0, claim lure). *Alt: Shield flags a drainer transaction as critical risk.*
3. **Low-risk report** — the ordinary-payment demo: green gauge, clean explainer,
   "no danger patterns" reasoning. *Alt: Shield clears an ordinary 25 XLM payment as low risk.*

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 35 unit tests: risk engine + XDR explainer
npm run build      # typecheck + production build → dist/
```

Requires Node ≥ 18. No API keys. Account reads default to **Stellar testnet**
(`https://horizon-testnet.stellar.org`); set `VITE_HORIZON_URL=https://horizon.stellar.org`
(see `.env.example`) for mainnet reads. The risk engine and XDR explainer are network-agnostic
and work offline.

## Deploy (Vercel, one command)

```bash
npx vercel --prod
```

`vercel.json` is preconfigured (Vite framework, `dist` output, SPA rewrite).
Or import the repo in the Vercel dashboard — no settings changes needed.
Optional env var: `VITE_HORIZON_URL`.

## Architecture

```
src/
  lib/risk/          Pure, dependency-free risk engine (the product's brain)
    engine.ts        account / transaction / memo analysis, scoring, verdicts
    domain.ts        lookalike detection: edit distance, homoglyphs, subdomains
    brands.ts        known-brand registry + lure keywords + risky TLDs
    address.ts       StrKey checksum validation from scratch (base32 + CRC16)
    types.ts         plain-data contracts — no SDK types leak into the engine
  lib/stellar/
    xdr.ts           @stellar/stellar-sdk parsing → plain data + plain English
    horizon.ts       Horizon testnet reads (public API, no keys)
    demo.ts          seeded offline demo cases (real XDRs, throwaway keys)
  App.tsx            checker UI, score gauge, reason cards, shareable ?q= links
tests/               Vitest suites for the engine and explainer (35 tests)
scripts/
  testnet-proof.mjs  Friendbot-funded testnet proof transaction
contracts/           Celo stretch: agent trust registry + escrow (see below)
```

Design choices worth noting:

- **The engine is pure.** No network, no DOM, no SDK — plain data in, scored report out.
  That's what makes it unit-testable today and embeddable tomorrow (wallet plugin, API, X/Telegram bot).
- **Reasons, not just scores.** Every point is explained in language a first-time user
  understands, including what to do instead. Trust signals (old account, official domain)
  subtract points and are shown too.
- **Graceful offline.** XDR/domain checks never need network; account checks fall back to
  format validation with an honest "live data unavailable" report; demo cases always work.

## Celo stretch: agent trust registry + escrow

`contracts/` contains the next deployment of the same idea — *know who you're paying*:

- **`AgentTrustRegistry.sol`** — agent identity (name, metadata URI), attestation log
  (score −5…+5 with task reference), and an explainable 0–100 `trustScore()`.
  ERC-8004-aligned concepts: identity, reputation, validation.
- **`AgentEscrow.sol`** — minimal agent-to-agent escrow: lock CELO, release on proof,
  refund after deadline, optional arbiter for disputes. No admin keys, no upgradeability.

```bash
npm run contracts:compile                    # solc-js, no Foundry/Hardhat needed
npm run contracts:deploy:celo-sepolia        # testnet only; refuses other chains
```

The deploy script generates a throwaway deployer key locally (`.secrets/`, gitignored,
chmod 600) and, if unfunded, prints the address and the one human step remaining:
fund it at [faucet.celo.org](https://faucet.celo.org) (Celo Sepolia), then re-run.
Current testnet deployer: `0xE24ce72c42c31434b84a6948eab4b10c709B46A7` (unfunded at time of writing).

## Roadmap

1. **Now (Stellar Hacks):** Stellar checker live on Vercel, public repo, demo video.
2. **Celo:** deploy registry + escrow to Celo Sepolia → mainnet; ERC-8004 registration;
   Shield score as a pre-payment check for agent-to-agent commerce (MiniPay/Africa fit).
3. **Solana:** same engine, Solana address/program/approval rules; public API + X bot
   that replies to scam links with a Shield report.
4. **Distribution:** shareable report links as the viral loop; wallet-plugin SDK so the
   check happens inside the signing flow; community scam-pattern feed.
5. **Depth:** full Soroban argument decoding, known-bad address intelligence,
   asset-issuer verification against stellar.toml, approval/revocation monitoring.

## Honest limitations

- Pattern-based, not an oracle. A low score means "no known danger signals", never
  "guaranteed safe". A patient scammer with an aged account can still fool it.
- Account checks default to testnet Horizon; mainnet is one env var, but scores were
  tuned against testnet/demo distributions.
- Soroban contract calls are flagged cautiously but arguments aren't fully decoded yet.
- The brand list is a starter set of the most-impersonated wallets/exchanges,
  not a comprehensive phishing blocklist. No live threat-intel feed yet.
- Heuristic weights are hand-tuned and unit-tested, not learned from labeled scam data.

## License

MIT — see [`LICENSE`](./LICENSE). Built by **Sahel Finance**.
**Live demo:** https://shield-sahel.vercel.app — by Cyberjay / Sahel Finance
