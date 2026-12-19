/**
 * Known legitimate brands Shield checks lookalike domains against.
 * Seeded from the wallets/exchanges most impersonated in Stellar and
 * general crypto phishing. This is a starter list, not a blocklist —
 * Shield scores *similarity to* these brands, it does not claim any
 * specific third-party domain is malicious.
 */
export interface Brand {
  name: string;
  /** Registrable labels people recognize, e.g. "lobstr". */
  labels: string[];
  /** Official domains (exact match = trusted). */
  domains: string[];
}

export const KNOWN_BRANDS: Brand[] = [
  { name: "Stellar", labels: ["stellar"], domains: ["stellar.org"] },
  { name: "LOBSTR", labels: ["lobstr"], domains: ["lobstr.co"] },
  { name: "Freighter", labels: ["freighter"], domains: ["freighter.app"] },
  { name: "Solar Wallet", labels: ["solarwallet"], domains: ["solarwallet.io"] },
  { name: "StellarX", labels: ["stellarx"], domains: ["stellarx.com"] },
  { name: "Binance", labels: ["binance"], domains: ["binance.com"] },
  { name: "Coinbase", labels: ["coinbase"], domains: ["coinbase.com"] },
  { name: "Kraken", labels: ["kraken"], domains: ["kraken.com"] },
  { name: "KuCoin", labels: ["kucoin"], domains: ["kucoin.com"] },
  { name: "Bybit", labels: ["bybit"], domains: ["bybit.com"] },
  { name: "OKX", labels: ["okx"], domains: ["okx.com"] },
  { name: "MetaMask", labels: ["metamask"], domains: ["metamask.io"] },
  { name: "Trust Wallet", labels: ["trustwallet"], domains: ["trustwallet.com"] },
  { name: "Ledger", labels: ["ledger"], domains: ["ledger.com"] },
  { name: "Trezor", labels: ["trezor"], domains: ["trezor.io"] },
  { name: "Phantom", labels: ["phantom"], domains: ["phantom.app"] },
  { name: "Solana", labels: ["solana"], domains: ["solana.com"] },
  { name: "Celo", labels: ["celo"], domains: ["celo.org"] },
  { name: "MiniPay", labels: ["minipay"], domains: ["minipay.to"] },
  { name: "Valora", labels: ["valora"], domains: ["valoraapp.com"] },
  { name: "Circle / USDC", labels: ["circle"], domains: ["circle.com"] },
  { name: "MoneyGram", labels: ["moneygram"], domains: ["moneygram.com"] },
  { name: "SDF / Stellar Expert", labels: ["stellarexpert"], domains: ["stellar.expert"] },
];

/** TLDs heavily over-represented in phishing kits. Weak signal alone. */
export const RISKY_TLDS = new Set([
  "xyz", "top", "click", "online", "site", "live", "icu", "buzz", "rest",
  "quest", "sbs", "cfd", "bond", "skin", "hair", "makeup", "mom", "lol",
]);

/** Words scammers bolt onto brand names: binance-claim, lobstr-verify… */
export const LURE_KEYWORDS = [
  "claim", "airdrop", "free", "verify", "verification", "connect",
  "bonus", "giveaway", "rewards", "reward", "support", "wallet",
  "secure", "login", "signin", "update", "official", "promo",
  "double", "gift", "prize", "validate", "sync", "restore",
];
