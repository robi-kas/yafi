// Maps a trader's symbol (EURUSD, XAUUSDm, NAS100, AAPL...) to what each data
// provider calls it, plus the pip size the backtester uses.
import { instrumentKind, usdPerPointPerLot, type InstrumentKind } from "@/lib/instruments"

export interface SymbolSpec {
  /** Canonical key used for caching and display, e.g. EURUSD, QQQ. */
  key: string
  kind: InstrumentKind
  /** One pip in price units (what "20 pips" means). */
  pip: number
  pipLabel: string
  twelveData: string | null
  alphaVantage:
    | { kind: "fx"; from: string; to: string }
    | { kind: "crypto"; symbol: string; market: string }
    | { kind: "stock"; symbol: string }
    | null
  /** Set when an ETF stands in for an index the providers don't carry. */
  proxyNote?: string
}

// Free data plans don't carry cash indices; these ETFs track them closely.
const INDEX_PROXIES: Record<string, { etf: string; name: string }> = {
  US30: { etf: "DIA", name: "Dow Jones" },
  DJ30: { etf: "DIA", name: "Dow Jones" },
  NAS100: { etf: "QQQ", name: "Nasdaq 100" },
  USTEC: { etf: "QQQ", name: "Nasdaq 100" },
  US100: { etf: "QQQ", name: "Nasdaq 100" },
  SPX500: { etf: "SPY", name: "S&P 500" },
  US500: { etf: "SPY", name: "S&P 500" },
  SPX: { etf: "SPY", name: "S&P 500" },
}

const CRYPTO_BASES = ["BTC", "ETH", "XRP", "LTC", "SOL", "ADA", "DOGE", "BNB"]

/** Upper-case, strip separators and common broker suffixes (XAUUSDm, EURUSD.r). */
export function cleanTicker(raw: string): string {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "")
  const trimmed = s.replace(/(M|R|C|PRO|ECN|RAW|Z)$/, "")
  return s.length === 7 && /^[A-Z]{6}$/.test(trimmed) ? trimmed : s
}

export function resolveSymbol(raw: string): SymbolSpec {
  const s = cleanTicker(raw)
  const index = INDEX_PROXIES[s] ?? Object.entries(INDEX_PROXIES).find(([k]) => s.startsWith(k))?.[1]
  if (index) {
    return {
      key: index.etf, kind: "stock", pip: 0.01, pipLabel: "$0.01",
      twelveData: index.etf, alphaVantage: { kind: "stock", symbol: index.etf },
      proxyNote: `${s} uses the ${index.etf} ETF as a stand-in for the ${index.name} (free data plans don't include cash indices).`,
    }
  }

  const kind = instrumentKind(s)
  switch (kind) {
    case "forex": {
      const from = s.slice(0, 3), to = s.slice(3, 6)
      const jpy = to === "JPY"
      return { key: `${from}${to}`, kind, pip: jpy ? 0.01 : 0.0001, pipLabel: jpy ? "0.01" : "0.0001", twelveData: `${from}/${to}`, alphaVantage: { kind: "fx", from, to } }
    }
    case "metal": {
      const base = s.startsWith("XAG") || s.startsWith("SILVER") ? "XAG" : "XAU"
      const pip = base === "XAU" ? 0.1 : 0.01
      // Alpha Vantage's FX endpoints don't serve metals.
      return { key: `${base}USD`, kind, pip, pipLabel: String(pip), twelveData: `${base}/USD`, alphaVantage: null }
    }
    case "crypto": {
      const base = CRYPTO_BASES.find(b => s.startsWith(b)) ?? s.slice(0, 3)
      return { key: `${base}USD`, kind, pip: 1, pipLabel: "1.0", twelveData: `${base}/USD`, alphaVantage: { kind: "crypto", symbol: base, market: "USD" } }
    }
    case "index":
      // An index with no ETF proxy: no free source.
      return { key: s, kind, pip: 1, pipLabel: "1.0", twelveData: null, alphaVantage: null }
    default:
      return { key: s, kind: "stock", pip: 0.01, pipLabel: "$0.01", twelveData: s, alphaVantage: { kind: "stock", symbol: s } }
  }
}

/** USD value of a 1.0 price move for 1 lot (stocks/ETF proxies: 1 share). */
export function contractValue(spec: SymbolSpec, price: number): number {
  return spec.kind === "stock" ? 1 : usdPerPointPerLot(spec.key, price)
}
