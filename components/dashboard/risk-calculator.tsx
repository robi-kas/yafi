"use client"

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowRight, RefreshCw } from "@/components/icons"
import { SymbolLogo, SymbolWithLogo } from "@/components/symbol-logo"
import { useDashboard } from "@/context/dashboard-context"
import { usdPerPointPerLot, type InstrumentKind } from "@/lib/instruments"
import { cn } from "@/lib/utils"

interface RiskCalculatorProps {
  initialBalance?: number
}

type RiskMode = "percent" | "fixed"
type StopMode = "pips" | "price"

interface PresetInstrument {
  symbol: string
  market: string
  kind: InstrumentKind
  label: string
  pipSize: number
  unitLabel: string
  defaultPrice: number
}

const INSTRUMENTS: PresetInstrument[] = [
  { symbol: "EURUSD", market: "forex", kind: "forex", label: "Forex · Major", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 1.08 },
  { symbol: "GBPUSD", market: "forex", kind: "forex", label: "Forex · Major", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 1.27 },
  { symbol: "USDJPY", market: "forex", kind: "forex", label: "Forex · Major", pipSize: 0.01, unitLabel: "Pips", defaultPrice: 150 },
  { symbol: "AUDUSD", market: "forex", kind: "forex", label: "Forex · Major", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 0.66 },
  { symbol: "USDCAD", market: "forex", kind: "forex", label: "Forex · Major", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 1.37 },
  { symbol: "USDCHF", market: "forex", kind: "forex", label: "Forex · Major", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 0.89 },
  { symbol: "XAUUSD", market: "metal", kind: "metal", label: "Precious Metal", pipSize: 0.01, unitLabel: "Ticks", defaultPrice: 2650 },
  { symbol: "XAGUSD", market: "metal", kind: "metal", label: "Precious Metal", pipSize: 0.01, unitLabel: "Ticks", defaultPrice: 31 },
  { symbol: "US30", market: "indices", kind: "index", label: "US Index CFD", pipSize: 1, unitLabel: "Points", defaultPrice: 43000 },
  { symbol: "NAS100", market: "indices", kind: "index", label: "Tech Index CFD", pipSize: 1, unitLabel: "Points", defaultPrice: 21000 },
  { symbol: "SPX500", market: "indices", kind: "index", label: "S&P Index CFD", pipSize: 1, unitLabel: "Points", defaultPrice: 6000 },
  { symbol: "BTCUSD", market: "crypto", kind: "crypto", label: "Crypto Spot", pipSize: 1, unitLabel: "Points", defaultPrice: 95000 },
  { symbol: "ETHUSD", market: "crypto", kind: "crypto", label: "Crypto Spot", pipSize: 1, unitLabel: "Points", defaultPrice: 3400 },
]

const STOP_MODES: { id: StopMode; label: string }[] = [
  { id: "pips", label: "Stop distance" },
  { id: "price", label: "Price levels" },
]

const RISK_PRESETS = [0.5, 1, 1.5, 2, 3]
const RR_PRESETS = [1, 2, 3, 5]

function readMs(name: string, fb: number) {
  if (typeof window === "undefined") return fb
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
  return Number.isFinite(v) ? v : fb
}

const fmtUsd = (n: number) =>
  "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function PopNumber({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const prev = useRef(value)
  const sameRef = useRef(value.length)
  const first = useRef(true)

  if (prev.current !== value) {
    const p = prev.current
    let s = 0
    while (s < p.length && s < value.length && p[s] === value[s]) s++
    sameRef.current = s
  }
  const same = sameRef.current

  useLayoutEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const g = ref.current
    prev.current = value
    if (!g) return
    g.classList.remove("is-animating")
    void g.offsetHeight
    g.classList.add("is-animating")
  }, [value])

  const chars = value.split("")
  const n = chars.length

  return (
    <span ref={ref} className="t-digit-group" aria-hidden="true">
      {chars.map((ch, i) => (
        <span
          key={i}
          className="t-digit"
          data-same={i < same ? "" : undefined}
          data-stagger={i === n - 2 ? "1" : i === n - 1 ? "2" : undefined}
        >
          {ch}
        </span>
      ))}
    </span>
  )
}

function SwapText({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [shown, setShown] = useState(text)
  const entering = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (text === shown) {
      el.classList.remove("is-exit")
      return
    }
    el.classList.remove("is-enter-start")
    el.classList.add("is-exit")
    const t = window.setTimeout(() => {
      entering.current = true
      setShown(text)
    }, readMs("--text-swap-dur", 150))
    return () => window.clearTimeout(t)
  }, [text, shown])

  useLayoutEffect(() => {
    if (!entering.current) return
    entering.current = false
    const el = ref.current
    if (!el) return
    el.classList.remove("is-exit")
    el.classList.add("is-enter-start")
    void el.offsetHeight
    el.classList.remove("is-enter-start")
  }, [shown])

  return <span ref={ref} className="t-text-swap">{shown}</span>
}

function useFieldError() {
  const wrap = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const revert = useRef<number | null>(null)

  const show = () => {
    const w = wrap.current
    const b = box.current
    if (!w || !b) return
    w.classList.add("is-error")
    b.classList.add("is-error")
    b.classList.remove("is-shaking")
    void b.offsetWidth
    b.classList.add("is-shaking")
    const shakeMs = readMs("--shake-dur-a", 80) * 2 + readMs("--shake-dur-b", 60) * 2
    window.setTimeout(() => b.classList.remove("is-shaking"), shakeMs + 20)
    if (revert.current) window.clearTimeout(revert.current)
    revert.current = window.setTimeout(() => {
      revert.current = null
      w.classList.remove("is-error")
      b.classList.remove("is-error")
    }, shakeMs + readMs("--revert-hold", 3000))
  }

  const clear = () => {
    if (revert.current) {
      window.clearTimeout(revert.current)
      revert.current = null
    }
    wrap.current?.classList.remove("is-error")
    box.current?.classList.remove("is-error")
  }

  return { wrap, box, show, clear }
}

function Matrix() {
  const cycle = readMs("--matrix-cycle", 1200)
  return (
    <span className="t-matrix" aria-hidden="true">
      {Array.from({ length: 16 }, (_, i) =>
        [0, 3, 12, 15].includes(i) ? (
          <i key={i} className="is-gap" />
        ) : (
          <i key={i} style={{ ["--d" as string]: Math.round((i % 4) * (cycle / 10)) }} />
        )
      )}
    </span>
  )
}

export function PositionSizeCalculator({ initialBalance: rawBalance }: RiskCalculatorProps) {
  const propBalance = typeof rawBalance === "number" ? Math.round(rawBalance * 100) / 100 : rawBalance
  const { accounts, selectedAccountId, addNotification } = useDashboard()

  const activeAccount = accounts.find((a) => a.id === selectedAccountId)
  const activeBalance = activeAccount?.balance
  const hasValidActiveBalance = Number.isFinite(activeBalance) && activeBalance !== undefined && activeBalance > 0
  const hasSelectedAccount = selectedAccountId !== null && selectedAccountId !== undefined
  const defaultBalance = hasValidActiveBalance
    ? (activeBalance as number)
    : hasSelectedAccount
      ? 0
      : typeof propBalance === "number"
        ? propBalance
        : 10000

  const [symbol, setSymbol] = useState("EURUSD")
  const [balanceStr, setBalanceStr] = useState(String(defaultBalance || 10000))
  const [riskMode, setRiskMode] = useState<RiskMode>("percent")
  const [riskStr, setRiskStr] = useState("1")
  const [stopMode, setStopMode] = useState<StopMode>("pips")
  const [pipsStr, setPipsStr] = useState("10")
  const [targetRR, setTargetRR] = useState(2)
  const [entryPrice, setEntryPrice] = useState("")
  const [stopLossPrice, setStopLossPrice] = useState("")
  const [takeProfitPrice, setTakeProfitPrice] = useState("")

  // Dropdown state (Symbol + Stop Mode)
  const [symOpen, setSymOpen] = useState(false)
  const [symClosing, setSymClosing] = useState(false)
  const symMenuRef = useRef<HTMLDivElement>(null)
  const symTimer = useRef<number | null>(null)

  const [modeOpen, setModeOpen] = useState(false)
  const [modeClosing, setModeClosing] = useState(false)
  const modeMenuRef = useRef<HTMLDivElement>(null)
  const modeTimer = useRef<number | null>(null)

  // Execution confirmation / page slide state
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const submitTimer = useRef<number | null>(null)
  const slideRef = useRef<HTMLDivElement>(null)

  // Error hooks
  const riskErr = useFieldError()
  const stopErr = useFieldError()

  // Sliding tabs pill for risk mode
  const barRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const firstMove = useRef(true)

  useEffect(() => {
    if (Number.isFinite(activeAccount?.balance) && activeAccount?.balance !== undefined && (activeAccount.balance as number) > 0) {
      setBalanceStr(String(Math.round((activeAccount.balance as number) * 100) / 100))
    } else if (hasSelectedAccount) {
      setBalanceStr("0")
    }
  }, [activeAccount, hasSelectedAccount])

  useEffect(() => {
    if (hasSelectedAccount) return
    if (typeof propBalance === "number" && Number.isFinite(propBalance) && propBalance > 0) {
      setBalanceStr(String(propBalance))
    }
  }, [propBalance, hasSelectedAccount])

  const moveTo = (animate: boolean) => {
    const pill = pillRef.current
    const tab = tabRefs.current[riskMode === "percent" ? 0 : 1]
    if (!pill || !tab) return
    if (!animate) {
      const prev = pill.style.transition
      pill.style.transition = "none"
      pill.style.transform = `translateX(${tab.offsetLeft}px)`
      pill.style.width = `${tab.offsetWidth}px`
      void pill.offsetWidth
      pill.style.transition = prev
    } else {
      pill.style.transform = `translateX(${tab.offsetLeft}px)`
      pill.style.width = `${tab.offsetWidth}px`
    }
  }

  useLayoutEffect(() => {
    moveTo(!firstMove.current)
    firstMove.current = false
    const onResize = () => moveTo(false)
    window.addEventListener("resize", onResize)
    const bar = barRef.current
    const ro = bar && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => moveTo(false)) : null
    if (bar && ro) ro.observe(bar)
    return () => {
      window.removeEventListener("resize", onResize)
      ro?.disconnect()
    }
  }, [riskMode])

  const closeSymMenu = () => {
    setSymOpen(false)
    setSymClosing(true)
    if (symTimer.current) window.clearTimeout(symTimer.current)
    symTimer.current = window.setTimeout(() => setSymClosing(false), readMs("--dropdown-close-dur", 150))
  }

  const closeModeMenu = () => {
    setModeOpen(false)
    setModeClosing(true)
    if (modeTimer.current) window.clearTimeout(modeTimer.current)
    modeTimer.current = window.setTimeout(() => setModeClosing(false), readMs("--dropdown-close-dur", 150))
  }

  useEffect(() => {
    if (!symOpen && !modeOpen) return
    const onDown = (e: PointerEvent) => {
      if (symOpen && symMenuRef.current && !symMenuRef.current.contains(e.target as Node)) closeSymMenu()
      if (modeOpen && modeMenuRef.current && !modeMenuRef.current.contains(e.target as Node)) closeModeMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (symOpen) closeSymMenu()
        if (modeOpen) closeModeMenu()
      }
    }
    document.addEventListener("pointerdown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [symOpen, modeOpen])

  useEffect(() => {
    const pages = slideRef.current?.querySelectorAll(".t-page")
    pages?.forEach((p) => {
      const id = p.getAttribute("data-page-id")
      const hidden = (id === "1" && done) || (id === "2" && !done)
      p.toggleAttribute("inert", hidden)
    })
  }, [done])

  useEffect(() => {
    return () => {
      if (symTimer.current) window.clearTimeout(symTimer.current)
      if (modeTimer.current) window.clearTimeout(modeTimer.current)
      if (submitTimer.current) window.clearTimeout(submitTimer.current)
    }
  }, [])

  const inst = useMemo(() => INSTRUMENTS.find((i) => i.symbol === symbol) ?? INSTRUMENTS[0]!, [symbol])
  const balance = parseFloat(balanceStr) || 0
  const riskNum = parseFloat(riskStr) || 0
  const pipsNum = parseFloat(pipsStr) || 0

  const calc = useMemo(() => {
    const safeBal = Number.isFinite(balance) && balance > 0 ? balance : 0
    const safeRisk = Number.isFinite(riskNum) && riskNum > 0 ? riskNum : 0
    const cashRisk = riskMode === "percent" ? (safeBal * safeRisk) / 100 : safeRisk

    const refPrice = parseFloat(entryPrice) || inst.defaultPrice
    const usdPerPoint = usdPerPointPerLot(inst.symbol, refPrice, inst.market)
    const usdPerUnit = inst.pipSize * usdPerPoint

    let slUnits = 0
    let tpUnits = 0

    if (stopMode === "price") {
      const entry = parseFloat(entryPrice)
      const sl = parseFloat(stopLossPrice)
      if (!Number.isNaN(entry) && !Number.isNaN(sl) && entry > 0 && sl > 0 && entry !== sl) {
        slUnits = Math.abs(entry - sl) / inst.pipSize
        const tp = parseFloat(takeProfitPrice)
        if (!Number.isNaN(tp) && tp > 0) {
          tpUnits = Math.abs(tp - entry) / inst.pipSize
        }
      }
    } else {
      slUnits = Number.isFinite(pipsNum) && pipsNum > 0 ? pipsNum : 0
      tpUnits = slUnits * (Number.isFinite(targetRR) && targetRR > 0 ? targetRR : 0)
    }

    const lotSize = slUnits > 0 && usdPerUnit > 0 ? cashRisk / (slUnits * usdPerUnit) : 0
    const rr = tpUnits > 0 && slUnits > 0 ? tpUnits / slUnits : 0
    const potentialProfit = cashRisk * rr

    return {
      cashRisk,
      slUnits,
      tpUnits,
      lotSize,
      rr,
      potentialProfit,
      usdPerUnit,
    }
  }, [balance, riskMode, riskNum, inst, stopMode, entryPrice, stopLossPrice, takeProfitPrice, pipsNum, targetRR])

  const stepRisk = (delta: number) => {
    riskErr.clear()
    const step = riskMode === "percent" ? 0.25 : 10
    const next = Math.max(0, Math.round((riskNum + delta * step) * 100) / 100)
    setRiskStr(String(next))
  }

  const stepPips = (delta: number) => {
    stopErr.clear()
    const step = inst.kind === "forex" ? 1 : 5
    const next = Math.max(0, Math.round((pipsNum + delta * step) * 10) / 10)
    setPipsStr(String(next))
  }

  const reset = () => {
    setRiskMode("percent")
    setRiskStr("1")
    setStopMode("pips")
    setPipsStr("10")
    setTargetRR(2)
    setEntryPrice("")
    setStopLossPrice("")
    setTakeProfitPrice("")
    riskErr.clear()
    stopErr.clear()
    setDone(false)
  }

  const handleCopyTicket = () => {
    if (loading || done || submitTimer.current) return
    let ok = true
    if (!(riskNum > 0) || (riskMode === "percent" && !(balance > 0))) {
      riskErr.show()
      ok = false
    }
    if (calc.slUnits <= 0 || calc.lotSize <= 0) {
      stopErr.show()
      ok = false
    }
    if (!ok) return

    setLoading(true)
    const lotFormatted = calc.lotSize.toFixed(2)
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(lotFormatted).catch(() => {})
    }
    submitTimer.current = window.setTimeout(() => {
      submitTimer.current = null
      setLoading(false)
      setDone(true)
      addNotification({
        title: "Position size copied",
        message: `${lotFormatted} lots for ${inst.symbol} copied to clipboard.`,
        type: "success",
      })
    }, 450)
  }

  const lotStr = `${calc.lotSize.toFixed(2)} lots`
  const lossStr = `-${fmtUsd(calc.cashRisk)}`
  const profitStr = `+${fmtUsd(calc.potentialProfit)}`
  const rrBarPct = calc.rr > 0 ? Math.min(85, Math.max(18, (calc.rr / (calc.rr + 1)) * 100)) : 50
  const stopModeLabel = STOP_MODES.find((m) => m.id === stopMode)?.label ?? "Stop distance"

  return (
    <div className="ord">
      <div className="t-page-slide" data-page={done ? 2 : 1} ref={slideRef}>
        {/* PAGE 1: Position Size Calculator Order Ticket */}
        <form
          className="t-page ord-page-form"
          data-page-id="1"
          onSubmit={(e) => {
            e.preventDefault()
            handleCopyTicket()
          }}
          noValidate
        >
          {/* Header */}
          <div className="ord-head">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <SymbolLogo symbol={inst.symbol} size="sm" />
              <div className="ord-head-main">
                <h2 className="ord-ticker">Position size calculator · {inst.symbol}</h2>
                <p className="ord-company">
                  {inst.label} · {fmtUsd(calc.usdPerUnit)} / {inst.unitLabel.toLowerCase()} per lot
                </p>
              </div>
            </div>
            <div className="ord-quote">
              <div className="flex items-center gap-2">
                <span className="ord-badge">
                  {calc.rr > 0 ? `1:${calc.rr.toFixed(2)} R:R` : "Set target"}
                </span>
                <button
                  type="button"
                  onClick={reset}
                  title="Reset calculator"
                  aria-label="Reset calculator"
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <RefreshCw className="size-3.5" />
                </button>
              </div>
              <span className="ord-quote-price text-muted-foreground">
                Bal {fmtUsd(balance)}
              </span>
            </div>
          </div>

          {/* 2-Column Ticket Grid */}
          <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-[1.12fr_1fr] lg:items-start lg:gap-6">
            {/* Left: Ticket Controls */}
            <div className="min-w-0 space-y-4">
              {/* Sliding Buy/Sell-style Side Pill for Risk Mode */}
              <div className="t-tabs" role="tablist" aria-label="Risk commitment mode" ref={barRef}>
                <span className="t-tabs-pill" aria-hidden="true" ref={pillRef} />
                {(["percent", "fixed"] as const).map((m, i) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    className="t-tab"
                    aria-selected={riskMode === m}
                    ref={(el) => {
                      tabRefs.current[i] = el
                    }}
                    onClick={() => {
                      setRiskMode(m)
                      if (m === "fixed" && riskNum <= 5 && balance > 0) {
                        setRiskStr(String(Math.round(((balance * riskNum) / 100) * 100) / 100))
                      } else if (m === "percent" && riskNum > 10 && balance > 0) {
                        setRiskStr(String(Math.round(((riskNum / balance) * 100) * 100) / 100))
                      }
                    }}
                  >
                    {m === "percent" ? "Percent (%)" : "Amount ($)"}
                  </button>
                ))}
              </div>

              <div className="ord-fields">
                {/* Instrument Picker Dropdown */}
                <div className="ord-field">
                  <span className="ord-field-label" id="calc-sym-label">Instrument</span>
                  <div className="ord-type-anchor" ref={symMenuRef}>
                    <button
                      type="button"
                      className="ord-box ord-type-btn t-input"
                      aria-haspopup="menu"
                      aria-expanded={symOpen}
                      aria-labelledby="calc-sym-label"
                      onClick={() => {
                        if (modeOpen) closeModeMenu()
                        if (symOpen) {
                          closeSymMenu()
                          return
                        }
                        if (symTimer.current) window.clearTimeout(symTimer.current)
                        setSymClosing(false)
                        setSymOpen(true)
                      }}
                    >
                      <span className="ord-type-btn-label flex items-center gap-1.5">
                        <SymbolWithLogo symbol={inst.symbol} size="xs" />
                      </span>
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="shrink-0 text-muted-foreground">
                        <path d="M4.46967 6.46967C4.76256 6.17678 5.23744 6.17678 5.53033 6.46967L8 8.93934L10.4697 6.46967C10.7626 6.17678 11.2374 6.17678 11.5303 6.46967C11.8232 6.76256 11.8232 7.23744 11.5303 7.53033L8.53033 10.5303C8.23744 10.8232 7.76256 10.8232 7.46967 10.5303L4.46967 7.53033C4.17678 7.23744 4.17678 6.76256 4.46967 6.46967Z" />
                      </svg>
                    </button>
                    <div
                      className={cn("t-dropdown", symOpen ? "is-open" : symClosing ? "is-closing" : "")}
                      role="menu"
                    >
                      {INSTRUMENTS.map((item) => (
                        <button
                          key={item.symbol}
                          type="button"
                          role="menuitemradio"
                          aria-checked={symbol === item.symbol}
                          className="ord-menu-item"
                          tabIndex={symOpen ? 0 : -1}
                          onClick={() => {
                            setSymbol(item.symbol)
                            closeSymMenu()
                          }}
                        >
                          <SymbolWithLogo symbol={item.symbol} size="xs" />
                          {symbol === item.symbol && (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" aria-hidden="true" className="text-brand">
                              <path d="M5.25 12.7033 9.40385 17.37 18.75 6.87" />
                            </svg>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Account Balance */}
                <div className="ord-field">
                  <label className="ord-field-label" htmlFor="calc-balance">Account balance</label>
                  <div className="ord-box ord-price t-input">
                    <span className="ord-prefix" aria-hidden="true">$</span>
                    <input
                      id="calc-balance"
                      inputMode="decimal"
                      value={balanceStr}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 10)
                        setBalanceStr(v)
                        riskErr.clear()
                      }}
                    />
                  </div>
                </div>

                {/* Risk Commitment Stepper */}
                <div className="ord-field t-input-wrap" ref={riskErr.wrap}>
                  <label className="ord-field-label" htmlFor="calc-risk">
                    <SwapText text={riskMode === "percent" ? "Risk (%)" : "Risk ($)"} />
                  </label>
                  <div className="ord-box t-input" ref={riskErr.box}>
                    <button type="button" className="ord-step" aria-label="Decrease risk" onClick={() => stepRisk(-1)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.25" aria-hidden="true">
                        <path d="M5 12h14" />
                      </svg>
                    </button>
                    <input
                      id="calc-risk"
                      inputMode="decimal"
                      value={riskStr}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 7)
                        setRiskStr(v)
                        riskErr.clear()
                      }}
                    />
                    <button type="button" className="ord-step" aria-label="Increase risk" onClick={() => stepRisk(1)}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.25" aria-hidden="true">
                        <path d="M12 4.5v15m7.5-7.5h-15" />
                      </svg>
                    </button>
                  </div>
                  <p className="t-error-msg" aria-live="polite">
                    {!(balance > 0) && riskMode === "percent" ? "Enter a positive account balance" : "Enter a risk amount > 0"}
                  </p>
                </div>

                {riskMode === "percent" && (
                  <div className="flex flex-wrap items-center justify-end gap-1 pb-0.5">
                    {RISK_PRESETS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setRiskStr(String(p))
                          riskErr.clear()
                        }}
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-mono text-[11px] tabular transition-colors",
                          riskNum === p
                            ? "border-brand/40 bg-brand-soft text-brand font-medium"
                            : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {p}%
                      </button>
                    ))}
                  </div>
                )}

                {/* Stop Loss Mode Selector */}
                <div className="ord-field">
                  <span className="ord-field-label" id="calc-mode-label">Stop method</span>
                  <div className="ord-type-anchor" ref={modeMenuRef}>
                    <button
                      type="button"
                      className="ord-box ord-type-btn t-input"
                      aria-haspopup="menu"
                      aria-expanded={modeOpen}
                      aria-labelledby="calc-mode-label"
                      onClick={() => {
                        if (symOpen) closeSymMenu()
                        if (modeOpen) {
                          closeModeMenu()
                          return
                        }
                        if (modeTimer.current) window.clearTimeout(modeTimer.current)
                        setModeClosing(false)
                        setModeOpen(true)
                      }}
                    >
                      <span className="ord-type-btn-label">
                        <SwapText text={stopModeLabel} />
                      </span>
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="shrink-0 text-muted-foreground">
                        <path d="M4.46967 6.46967C4.76256 6.17678 5.23744 6.17678 5.53033 6.46967L8 8.93934L10.4697 6.46967C10.7626 6.17678 11.2374 6.17678 11.5303 6.46967C11.8232 6.76256 11.8232 7.23744 11.5303 7.53033L8.53033 10.5303C8.23744 10.8232 7.76256 10.8232 7.46967 10.5303L4.46967 7.53033C4.17678 7.23744 4.17678 6.76256 4.46967 6.46967Z" />
                      </svg>
                    </button>
                    <div
                      className={cn("t-dropdown", modeOpen ? "is-open" : modeClosing ? "is-closing" : "")}
                      role="menu"
                    >
                      {STOP_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={stopMode === m.id}
                          className="ord-menu-item"
                          tabIndex={modeOpen ? 0 : -1}
                          onClick={() => {
                            setStopMode(m.id)
                            stopErr.clear()
                            closeModeMenu()
                          }}
                        >
                          <span>{m.label}</span>
                          {stopMode === m.id && (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" aria-hidden="true" className="text-brand">
                              <path d="M5.25 12.7033 9.40385 17.37 18.75 6.87" />
                            </svg>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Distance Inputs OR Accordion Exact Prices */}
                <div className="t-acc" data-open={stopMode === "pips"} aria-hidden={stopMode !== "pips"}>
                  <div className="t-acc-panel">
                    <div className="t-acc-panel-inner">
                      <div className="ord-acc-body">
                        <div className="ord-field t-input-wrap" ref={stopMode === "pips" ? stopErr.wrap : undefined}>
                          <label className="ord-field-label" htmlFor="calc-pips">
                            Stop ({inst.unitLabel})
                          </label>
                          <div className="ord-box t-input" ref={stopMode === "pips" ? stopErr.box : undefined}>
                            <button type="button" className="ord-step" aria-label="Decrease stop distance" onClick={() => stepPips(-1)}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.25" aria-hidden="true">
                                <path d="M5 12h14" />
                              </svg>
                            </button>
                            <input
                              id="calc-pips"
                              tabIndex={stopMode === "pips" ? 0 : -1}
                              inputMode="decimal"
                              value={pipsStr}
                              onChange={(e) => {
                                const v = e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 7)
                                setPipsStr(v)
                                stopErr.clear()
                              }}
                            />
                            <button type="button" className="ord-step" aria-label="Increase stop distance" onClick={() => stepPips(1)}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.25" aria-hidden="true">
                                <path d="M12 4.5v15m7.5-7.5h-15" />
                              </svg>
                            </button>
                          </div>
                          <p className="t-error-msg" aria-live="polite">Enter stop distance &gt; 0</p>
                        </div>

                        <div className="ord-field">
                          <span className="ord-field-label text-muted-foreground">Target R:R</span>
                          <div className="flex w-[clamp(132px,42vw,168px)] gap-1 sm:w-[160px]">
                            {RR_PRESETS.map((r) => (
                              <button
                                key={r}
                                type="button"
                                tabIndex={stopMode === "pips" ? 0 : -1}
                                onClick={() => setTargetRR(r)}
                                className={cn(
                                  "h-7 flex-1 rounded-md border font-mono text-[11px] tabular transition-colors",
                                  targetRR === r
                                    ? "border-brand/40 bg-brand-soft text-brand font-medium"
                                    : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
                                )}
                              >
                                1:{r}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="t-acc" data-open={stopMode === "price"} aria-hidden={stopMode !== "price"}>
                  <div className="t-acc-panel">
                    <div className="t-acc-panel-inner">
                      <div className="ord-acc-body">
                        <div className="ord-field">
                          <label className="ord-field-label" htmlFor="calc-entry">Entry price</label>
                          <div className="ord-box ord-price t-input">
                            <input
                              id="calc-entry"
                              tabIndex={stopMode === "price" ? 0 : -1}
                              inputMode="decimal"
                              placeholder={String(inst.defaultPrice)}
                              value={entryPrice}
                              onChange={(e) => {
                                setEntryPrice(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 10))
                                stopErr.clear()
                              }}
                            />
                          </div>
                        </div>
                        <div className="ord-field t-input-wrap" ref={stopMode === "price" ? stopErr.wrap : undefined}>
                          <label className="ord-field-label text-loss" htmlFor="calc-sl">Stop loss</label>
                          <div className="ord-box ord-price t-input" ref={stopMode === "price" ? stopErr.box : undefined}>
                            <input
                              id="calc-sl"
                              tabIndex={stopMode === "price" ? 0 : -1}
                              inputMode="decimal"
                              placeholder="Required"
                              value={stopLossPrice}
                              onChange={(e) => {
                                setStopLossPrice(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 10))
                                stopErr.clear()
                              }}
                            />
                          </div>
                          <p className="t-error-msg" aria-live="polite">Enter valid Entry &amp; Stop Loss</p>
                        </div>
                        <div className="ord-field">
                          <label className="ord-field-label text-profit" htmlFor="calc-tp">Take profit</label>
                          <div className="ord-box ord-price t-input">
                            <input
                              id="calc-tp"
                              tabIndex={stopMode === "price" ? 0 : -1}
                              inputMode="decimal"
                              placeholder="Optional"
                              value={takeProfitPrice}
                              onChange={(e) => {
                                setTakeProfitPrice(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 10))
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Order-Ticket Execution Summary */}
            <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-background/50 p-4 sm:p-5">
              <div className="space-y-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="ord-total-label text-xs font-medium uppercase tracking-wider">Recommended size</span>
                  <span className="font-mono text-xs text-muted-foreground tabular">{calc.lotSize.toFixed(4)} exact</span>
                </div>

                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-3xl font-semibold tracking-tight tabular text-foreground">
                    <PopNumber value={calc.lotSize.toFixed(2)} />
                  </span>
                  <span className="text-sm font-medium text-brand">Lots</span>
                </div>

                <div className="ord-divider" aria-hidden="true" />

                <div className="space-y-2.5">
                  <div className="ord-total">
                    <span className="ord-total-label">
                      Potential loss ({calc.slUnits.toFixed(1)} {inst.unitLabel.toLowerCase()})
                    </span>
                    <span className="ord-total-value text-loss font-mono">
                      <PopNumber value={lossStr} />
                      <span className="sr-only">{lossStr}</span>
                    </span>
                  </div>

                  <div className="ord-total">
                    <span className="ord-total-label">
                      Potential profit ({calc.tpUnits > 0 ? `${calc.tpUnits.toFixed(1)} ${inst.unitLabel.toLowerCase()}` : "target"})
                    </span>
                    <span className="ord-total-value text-profit font-mono">
                      <PopNumber value={profitStr} />
                      <span className="sr-only">{profitStr}</span>
                    </span>
                  </div>

                  {/* Thin Reward-to-Risk visual meter */}
                  <div className="pt-1">
                    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div className="bg-loss/80 transition-all duration-300" style={{ width: `${100 - rrBarPct}%` }} />
                      <div className="bg-profit transition-all duration-300" style={{ width: `${rrBarPct}%` }} />
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopyTicket}
                  className={cn("ord-submit", loading && "is-loading")}
                  aria-live="polite"
                  aria-busy={loading}
                >
                  <span className="ord-btn-loader"><Matrix /></span>
                  <SwapText text={loading ? "Copying size" : "Copy lot size"} />
                </button>

                <Link
                  href="/journal?new=1"
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-full text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  Open trade journal <ArrowRight className="size-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </form>

        {/* PAGE 2: Copied / Locked Confirmation Slide */}
        <section className="t-page ord-page-done" data-page-id="2" aria-hidden={!done}>
          <div className="ord-done-head">
            <span className="ord-done-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" aria-hidden="true">
                <path d="M5.25 12.7033 9.40385 17.37 18.75 6.87" />
              </svg>
            </span>
            <h2 className="ord-done-title">Lot size copied</h2>
            <p className="ord-done-meta">
              {lotStr} on {inst.symbol} · Risk {fmtUsd(calc.cashRisk)} ({calc.slUnits.toFixed(1)} {inst.unitLabel.toLowerCase()})
            </p>
          </div>

          <div className="ord-divider" aria-hidden="true" />

          <div className="mx-auto flex w-full max-w-sm flex-col gap-2">
            <div className="ord-total">
              <span className="ord-total-label">Potential profit</span>
              <span className="ord-total-value text-profit font-mono">{profitStr}</span>
            </div>
            <button
              type="button"
              className="ord-again mt-2"
              tabIndex={done ? 0 : -1}
              onClick={() => setDone(false)}
            >
              Adjust calculation
            </button>
            <Link
              href="/journal?new=1"
              tabIndex={done ? 0 : -1}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-brand text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              Log this trade <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}
