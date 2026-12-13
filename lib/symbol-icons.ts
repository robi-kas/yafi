// Resolves trading symbols (EURUSD, XAUUSDm, GBPAED, BTCUSD, NAS100, AAPL...)
// into TradingView symbol-logo SVG URLs for pair and single-asset badges.

const TV_BASE = "https://s3-symbol-logo.tradingview.com"

const CURRENCY_TO_COUNTRY: Record<string, { code: string; name: string }> = {
  USD: { code: "US", name: "USD" },
  USDT: { code: "US", name: "USDT" },
  USDC: { code: "US", name: "USDC" },
  EUR: { code: "EU", name: "EUR" },
  GBP: { code: "GB", name: "GBP" },
  JPY: { code: "JP", name: "JPY" },
  AUD: { code: "AU", name: "AUD" },
  CAD: { code: "CA", name: "CAD" },
  CHF: { code: "CH", name: "CHF" },
  NZD: { code: "NZ", name: "NZD" },
  AED: { code: "AE", name: "AED" },
  CNH: { code: "CN", name: "CNH" },
  CNY: { code: "CN", name: "CNY" },
  HKD: { code: "HK", name: "HKD" },
  SGD: { code: "SG", name: "SGD" },
  MXN: { code: "MX", name: "MXN" },
  ZAR: { code: "ZA", name: "ZAR" },
  TRY: { code: "TR", name: "TRY" },
  SEK: { code: "SE", name: "SEK" },
  NOK: { code: "NO", name: "NOK" },
  PLN: { code: "PL", name: "PLN" },
}

const METAL_SLUGS: Record<string, { slug: string; name: string }> = {
  XAU: { slug: "gold", name: "Gold" },
  GOLD: { slug: "gold", name: "Gold" },
  XAG: { slug: "silver", name: "Silver" },
  SILVER: { slug: "silver", name: "Silver" },
  XPT: { slug: "platinum", name: "Platinum" },
  PLATINUM: { slug: "platinum", name: "Platinum" },
  XPD: { slug: "palladium", name: "Palladium" },
  PALLADIUM: { slug: "palladium", name: "Palladium" },
  XCU: { slug: "copper", name: "Copper" },
  COPPER: { slug: "copper", name: "Copper" },
}

const CRYPTO_SLUGS: Record<string, { code: string; name: string }> = {
  BTC: { code: "XTVCBTC", name: "Bitcoin" },
  ETH: { code: "XTVCETH", name: "Ethereum" },
  SOL: { code: "XTVCSOL", name: "Solana" },
  XRP: { code: "XTVCXRP", name: "XRP" },
  ADA: { code: "XTVCADA", name: "Cardano" },
  DOT: { code: "XTVCDOT", name: "Polkadot" },
  LINK: { code: "XTVCLINK", name: "Chainlink" },
  DOGE: { code: "XTVCDOGE", name: "Dogecoin" },
  LTC: { code: "XTVCLTC", name: "Litecoin" },
  BNB: { code: "XTVCBNB", name: "BNB" },
}

const INDEX_SLUGS: Record<string, { slug: string; name: string }> = {
  US30: { slug: "dow-30", name: "US30" },
  DJ30: { slug: "dow-30", name: "Dow 30" },
  DIA: { slug: "dow-30", name: "Dow 30" },
  NAS100: { slug: "nasdaq-100", name: "Nasdaq 100" },
  USTEC: { slug: "nasdaq-100", name: "Nasdaq 100" },
  US100: { slug: "nasdaq-100", name: "Nasdaq 100" },
  QQQ: { slug: "nasdaq-100", name: "Nasdaq 100" },
  SPX500: { slug: "s-and-p-500", name: "S&P 500" },
  US500: { slug: "s-and-p-500", name: "S&P 500" },
  SPX: { slug: "s-and-p-500", name: "S&P 500" },
  SPY: { slug: "s-and-p-500", name: "S&P 500" },
  GER40: { slug: "dax", name: "DAX" },
  GER30: { slug: "dax", name: "DAX" },
  DE40: { slug: "dax", name: "DAX" },
  DAX: { slug: "dax", name: "DAX" },
  UK100: { slug: "uk-100", name: "UK 100" },
  JPN225: { slug: "nikkei-225", name: "Nikkei 225" },
  NIKKEI: { slug: "nikkei-225", name: "Nikkei 225" },
  FRA40: { slug: "cac-40", name: "CAC 40" },
  CAC40: { slug: "cac-40", name: "CAC 40" },
  HK50: { slug: "hang-seng", name: "Hang Seng" },
  AUS200: { slug: "asx-200", name: "ASX 200" },
}

const STOCK_SLUGS: Record<string, { slug: string; name: string }> = {
  AAPL: { slug: "apple", name: "Apple" },
  TSLA: { slug: "tesla", name: "Tesla" },
  NVDA: { slug: "nvidia", name: "NVIDIA" },
  MSFT: { slug: "microsoft", name: "Microsoft" },
  AMZN: { slug: "amazon", name: "Amazon" },
  GOOGL: { slug: "alphabet", name: "Alphabet" },
  GOOG: { slug: "alphabet", name: "Alphabet" },
  META: { slug: "meta-platforms", name: "Meta" },
  NFLX: { slug: "netflix", name: "Netflix" },
}

export interface SymbolIconItem {
  src: string
  alt: string
}

export interface SymbolLogoSpec {
  kind: "pair" | "single" | "fallback"
  icons: SymbolIconItem[]
  label: string
}

const countryIcon = (code: string, alt: string): SymbolIconItem => ({
  src: `${TV_BASE}/country/${code}.svg`,
  alt,
})

const metalIcon = (slug: string, alt: string): SymbolIconItem => ({
  src: `${TV_BASE}/metal/${slug}.svg`,
  alt,
})

const cryptoIcon = (code: string, alt: string): SymbolIconItem => ({
  src: `${TV_BASE}/crypto/${code}.svg`,
  alt,
})

function normalizeRaw(raw: string): string {
  // Strip broker prefixes/suffixes like ".r", ".cash", "-ECN", trailing "m"/"z"/"c"
  const upper = raw.toUpperCase().trim()
  const base = upper.split(/[.\s]/)[0] ?? upper
  const cleaned = base.replace(/[^A-Z0-9]/g, "")
  const stripped = cleaned.replace(/(PRO|ECN|RAW|CASH|MINI|MICRO)$/, "")
  if (stripped.length === 7 && /^[A-Z]{6}[MRCZ]$/.test(stripped)) {
    return stripped.slice(0, 6)
  }
  return stripped
}

function resolveUnit(unit: string): SymbolIconItem | null {
  const metal = METAL_SLUGS[unit]
  if (metal) return metalIcon(metal.slug, metal.name)
  const crypto = CRYPTO_SLUGS[unit]
  if (crypto) return cryptoIcon(crypto.code, crypto.name)
  const currency = CURRENCY_TO_COUNTRY[unit]
  if (currency) return countryIcon(currency.code, currency.name)
  return null
}

/**
 * Resolves a trading symbol (e.g. EURUSD, XAUUSD, GBPAED, BTCUSD, NAS100, AAPL)
 * into either a 2-circle pair, a single circle logo, or a monogram fallback.
 */
export function resolveSymbolLogo(symbol?: string | null): SymbolLogoSpec {
  const raw = (symbol || "").trim()
  if (!raw) return { kind: "fallback", icons: [], label: "?" }

  const s = normalizeRaw(raw)

  // 1. Indices (single circle)
  const index =
    INDEX_SLUGS[s] ??
    Object.entries(INDEX_SLUGS).find(([k]) => s.startsWith(k))?.[1]
  if (index) {
    return {
      kind: "single",
      icons: [{ src: `${TV_BASE}/indices/${index.slug}.svg`, alt: index.name }],
      label: raw,
    }
  }

  // 2. Known stocks (single circle)
  const stock = STOCK_SLUGS[s]
  if (stock) {
    return {
      kind: "single",
      icons: [{ src: `${TV_BASE}/${stock.slug}.svg`, alt: stock.name }],
      label: raw,
    }
  }

  // 3. Explicit separator pairs like "EUR/USD", "GBP-AED", "XAU_USD"
  const parts = raw.toUpperCase().split(/[\/\-_]/).map(p => p.replace(/[^A-Z0-9]/g, "")).filter(Boolean)
  if (parts.length === 2) {
    const a = resolveUnit(parts[0])
    const b = resolveUnit(parts[1])
    if (a && b) return { kind: "pair", icons: [a, b], label: raw }
  }

  // 4. Metal pairs (e.g., XAUUSD, XAGUSD, XAUEUR, GOLDUSD) or standalone metal (GOLD, SILVER)
  for (const [prefix, metal] of Object.entries(METAL_SLUGS)) {
    if (s.startsWith(prefix)) {
      const rest = s.slice(prefix.length)
      const base = metalIcon(metal.slug, metal.name)
      if (!rest) return { kind: "single", icons: [base], label: raw }
      const quote = resolveUnit(rest)
      if (quote) return { kind: "pair", icons: [base, quote], label: raw }
    }
  }

  // 5. Crypto pairs (e.g., BTCUSD, BTCUSDT, ETHUSD, SOLUSD) or standalone coin
  for (const [prefix, coin] of Object.entries(CRYPTO_SLUGS)) {
    if (s.startsWith(prefix)) {
      const rest = s.slice(prefix.length)
      const base = cryptoIcon(coin.code, coin.name)
      if (!rest) return { kind: "single", icons: [base], label: raw }
      const quote = resolveUnit(rest)
      if (quote) return { kind: "pair", icons: [base, quote], label: raw }
    }
  }

  // 6. Standard 6-letter FX pairs (e.g., EURUSD, GBPAED, USDJPY)
  if (s.length >= 6) {
    const base = resolveUnit(s.slice(0, 3))
    const quote = resolveUnit(s.slice(3, 6))
    if (base && quote) return { kind: "pair", icons: [base, quote], label: raw }
  }

  // 7. Standalone 3-letter currency
  const soloCurrency = resolveUnit(s)
  if (soloCurrency) return { kind: "single", icons: [soloCurrency], label: raw }

  return { kind: "fallback", icons: [], label: raw }
}
