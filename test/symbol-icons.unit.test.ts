import { describe, expect, it } from "vitest"
import { resolveSymbolLogo } from "@/lib/symbol-icons"

describe("resolveSymbolLogo", () => {
  it("resolves forex pairs into base + quote country flags", () => {
    expect(resolveSymbolLogo("EURUSD")).toEqual({
      kind: "pair",
      label: "EURUSD",
      icons: [
        { src: "https://s3-symbol-logo.tradingview.com/country/EU.svg", alt: "EUR" },
        { src: "https://s3-symbol-logo.tradingview.com/country/US.svg", alt: "USD" },
      ],
    })

    expect(resolveSymbolLogo("GBPAED")).toEqual({
      kind: "pair",
      label: "GBPAED",
      icons: [
        { src: "https://s3-symbol-logo.tradingview.com/country/GB.svg", alt: "GBP" },
        { src: "https://s3-symbol-logo.tradingview.com/country/AE.svg", alt: "AED" },
      ],
    })
  })

  it("strips broker suffixes and separators", () => {
    expect(resolveSymbolLogo("EURUSD.r").icons[0].src).toBe("https://s3-symbol-logo.tradingview.com/country/EU.svg")
    expect(resolveSymbolLogo("GBP/USD").icons[0].src).toBe("https://s3-symbol-logo.tradingview.com/country/GB.svg")
    expect(resolveSymbolLogo("XAUUSDm")).toEqual({
      kind: "pair",
      label: "XAUUSDm",
      icons: [
        { src: "https://s3-symbol-logo.tradingview.com/metal/gold.svg", alt: "Gold" },
        { src: "https://s3-symbol-logo.tradingview.com/country/US.svg", alt: "USD" },
      ],
    })
  })

  it("resolves metals with metal logos", () => {
    expect(resolveSymbolLogo("XAGUSD").icons).toEqual([
      { src: "https://s3-symbol-logo.tradingview.com/metal/silver.svg", alt: "Silver" },
      { src: "https://s3-symbol-logo.tradingview.com/country/US.svg", alt: "USD" },
    ])
    expect(resolveSymbolLogo("XPTUSD").icons[0].src).toBe("https://s3-symbol-logo.tradingview.com/metal/platinum.svg")
    expect(resolveSymbolLogo("XPDUSD").icons[0].src).toBe("https://s3-symbol-logo.tradingview.com/metal/palladium.svg")
  })

  it("resolves crypto pairs, indices and stocks", () => {
    expect(resolveSymbolLogo("BTCUSD")).toEqual({
      kind: "pair",
      label: "BTCUSD",
      icons: [
        { src: "https://s3-symbol-logo.tradingview.com/crypto/XTVCBTC.svg", alt: "Bitcoin" },
        { src: "https://s3-symbol-logo.tradingview.com/country/US.svg", alt: "USD" },
      ],
    })
    expect(resolveSymbolLogo("NAS100")).toEqual({
      kind: "single",
      label: "NAS100",
      icons: [{ src: "https://s3-symbol-logo.tradingview.com/indices/nasdaq-100.svg", alt: "Nasdaq 100" }],
    })
    expect(resolveSymbolLogo("AAPL")).toEqual({
      kind: "single",
      label: "AAPL",
      icons: [{ src: "https://s3-symbol-logo.tradingview.com/apple.svg", alt: "Apple" }],
    })
  })

  it("falls back cleanly for unknown symbols", () => {
    expect(resolveSymbolLogo("UNKNOWN99")).toEqual({
      kind: "fallback",
      label: "UNKNOWN99",
      icons: [],
    })
  })
})
