"use client"

import React, { useState, useEffect, useMemo } from "react"
import Link from "next/link"
import {
  Calculator,
  Percent,
  DollarSign,
  Target,
  TrendingUp,
  TrendingDown,
  RefreshCw,
  ShieldCheck,
  ArrowRightLeft,
  Copy,
  Check,
  ArrowRight,
} from "@/components/icons"
import { AnimatedNumber } from "@/components/animated-number"
import { SymbolWithLogo } from "@/components/symbol-logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useDashboard } from "@/context/dashboard-context"
import { usdPerPointPerLot, type InstrumentKind } from "@/lib/instruments"
import { cn } from "@/lib/utils"

interface RiskCalculatorProps {
  initialBalance?: number
}

type RiskMode = "percent" | "fixed"

interface PresetInstrument {
  symbol: string
  market: string
  kind: InstrumentKind
  pipSize: number
  unitLabel: string
  defaultPrice: number
}

const INSTRUMENTS: PresetInstrument[] = [
  { symbol: "EURUSD", market: "forex", kind: "forex", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 1.08 },
  { symbol: "GBPUSD", market: "forex", kind: "forex", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 1.27 },
  { symbol: "USDJPY", market: "forex", kind: "forex", pipSize: 0.01, unitLabel: "Pips", defaultPrice: 150 },
  { symbol: "AUDUSD", market: "forex", kind: "forex", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 0.66 },
  { symbol: "USDCAD", market: "forex", kind: "forex", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 1.37 },
  { symbol: "USDCHF", market: "forex", kind: "forex", pipSize: 0.0001, unitLabel: "Pips", defaultPrice: 0.89 },
  { symbol: "XAUUSD", market: "metal", kind: "metal", pipSize: 0.01, unitLabel: "Ticks ($0.01)", defaultPrice: 2650 },
  { symbol: "XAGUSD", market: "metal", kind: "metal", pipSize: 0.01, unitLabel: "Ticks ($0.01)", defaultPrice: 31 },
  { symbol: "US30", market: "indices", kind: "index", pipSize: 1, unitLabel: "Points", defaultPrice: 43000 },
  { symbol: "NAS100", market: "indices", kind: "index", pipSize: 1, unitLabel: "Points", defaultPrice: 21000 },
  { symbol: "SPX500", market: "indices", kind: "index", pipSize: 1, unitLabel: "Points", defaultPrice: 6000 },
  { symbol: "BTCUSD", market: "crypto", kind: "crypto", pipSize: 1, unitLabel: "Price ($)", defaultPrice: 95000 },
  { symbol: "ETHUSD", market: "crypto", kind: "crypto", pipSize: 1, unitLabel: "Price ($)", defaultPrice: 3400 },
]

const RISK_PRESETS = [0.5, 1, 1.5, 2, 3]
const RR_PRESETS = [1, 2, 3, 5]

export function PositionSizeCalculator({ initialBalance: rawBalance }: RiskCalculatorProps) {
  const propBalance = typeof rawBalance === "number" ? Math.round(rawBalance * 100) / 100 : rawBalance
  const { accounts, selectedAccountId, addNotification } = useDashboard()

  const activeAccount = accounts.find(a => a.id === selectedAccountId)
  const activeBalance = activeAccount?.balance
  const hasValidActiveBalance = Number.isFinite(activeBalance) && activeBalance !== undefined && activeBalance > 0
  const hasSelectedAccount = selectedAccountId !== null && selectedAccountId !== undefined
  const defaultBalance = hasValidActiveBalance
    ? (activeBalance as number)
    : (hasSelectedAccount ? 0 : (typeof propBalance === "number" ? propBalance : 10000))

  const [symbol, setSymbol] = useState("EURUSD")
  const [balance, setBalance] = useState(defaultBalance)
  const [riskMode, setRiskMode] = useState<RiskMode>("percent")
  const [riskValue, setRiskValue] = useState(1)

  const [usePrice, setUsePrice] = useState(false)
  const [entryPrice, setEntryPrice] = useState("")
  const [stopLossPrice, setStopLossPrice] = useState("")
  const [takeProfitPrice, setTakeProfitPrice] = useState("")
  const [manualPips, setManualPips] = useState(10)
  const [targetRR, setTargetRR] = useState(2)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (Number.isFinite(activeAccount?.balance) && activeAccount?.balance !== undefined && (activeAccount.balance as number) > 0) {
      setBalance(activeAccount.balance)
    } else {
      setBalance(0)
    }
  }, [activeAccount])

  useEffect(() => {
    if (hasSelectedAccount) return
    if (typeof propBalance === "number" && Number.isFinite(propBalance) && propBalance > 0) {
      setBalance(propBalance)
    } else {
      setBalance(0)
    }
  }, [propBalance, hasSelectedAccount])

  const inst = useMemo(
    () => INSTRUMENTS.find(i => i.symbol === symbol) ?? INSTRUMENTS[0],
    [symbol],
  )

  const calc = useMemo(() => {
    const safeBal = Number.isFinite(balance) && balance > 0 ? balance : 0
    const safeRisk = Number.isFinite(riskValue) && riskValue > 0 ? riskValue : 0
    const cashRisk = riskMode === "percent" ? (safeBal * safeRisk) / 100 : safeRisk

    const refPrice = parseFloat(entryPrice) || inst.defaultPrice
    const usdPerPoint = usdPerPointPerLot(inst.symbol, refPrice, inst.market)
    const usdPerUnit = inst.pipSize * usdPerPoint

    let slUnits = Number.isFinite(manualPips) && manualPips > 0 ? manualPips : 0
    let tpUnits = slUnits * (Number.isFinite(targetRR) && targetRR > 0 ? targetRR : 0)

    if (usePrice && entryPrice && stopLossPrice) {
      const entry = parseFloat(entryPrice)
      const sl = parseFloat(stopLossPrice)
      if (!Number.isNaN(entry) && !Number.isNaN(sl)) {
        slUnits = Math.abs(entry - sl) / inst.pipSize
        if (takeProfitPrice) {
          const tp = parseFloat(takeProfitPrice)
          tpUnits = !Number.isNaN(tp) ? Math.abs(tp - entry) / inst.pipSize : 0
        } else {
          tpUnits = 0
        }
      }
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
  }, [balance, riskMode, riskValue, inst, usePrice, entryPrice, stopLossPrice, takeProfitPrice, manualPips, targetRR])

  const copySize = async () => {
    await navigator.clipboard.writeText(calc.lotSize.toFixed(2))
    setCopied(true)
    addNotification({ title: "Lot size copied", message: `${calc.lotSize.toFixed(2)} lots for ${inst.symbol} copied.`, type: "success" })
    setTimeout(() => setCopied(false), 1500)
  }

  const reset = () => {
    setRiskValue(1)
    setRiskMode("percent")
    setManualPips(10)
    setTargetRR(2)
    setEntryPrice("")
    setStopLossPrice("")
    setTakeProfitPrice("")
    setUsePrice(false)
  }

  const rrBarPct = calc.rr > 0 ? Math.min(85, Math.max(20, (calc.rr / (calc.rr + 1)) * 100)) : 50

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card p-5">
      {/* Header */}
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex size-7 items-center justify-center rounded-md bg-secondary text-muted-foreground">
            <Calculator className="size-4" />
          </div>
          <div>
            <h3 className="text-sm font-medium">Position size calculator</h3>
            <p className="text-xs text-muted-foreground">Live lot sizing, risk commitment &amp; reward target</p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground"
          title="Reset"
          aria-label="Reset calculator"
          onClick={reset}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      </div>

      <div className="grid flex-1 grid-cols-1 gap-6 lg:grid-cols-[1.05fr_1fr]">
        {/* Left: Inputs */}
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Instrument</Label>
              <Select value={symbol} onValueChange={setSymbol}>
                <SelectTrigger className="h-10 w-full bg-background dark:bg-input/30">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {(["forex", "metal", "indices", "crypto"] as const).map(group => {
                    const items = INSTRUMENTS.filter(i => i.market === group)
                    return (
                      <SelectGroup key={group}>
                        <SelectLabel className="uppercase">{group}</SelectLabel>
                        {items.map(i => (
                          <SelectItem key={i.symbol} value={i.symbol}>
                            <SymbolWithLogo symbol={i.symbol} size="xs" ringClassName="ring-popover" />
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Account balance</Label>
              <div className="relative">
                <DollarSign className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="number"
                  value={Number.isFinite(balance) ? balance : ""}
                  onChange={(e) => setBalance(Number(e.target.value))}
                  className="h-10 bg-background pl-9 font-mono font-semibold tabular"
                />
              </div>
            </div>
          </div>

          {/* Risk Commitment */}
          <div className="space-y-2.5 rounded-xl border border-border bg-background/40 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs text-muted-foreground">Risk per trade</Label>
              <span className="font-mono text-sm font-semibold text-loss tabular">
                -${calc.cashRisk.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-background p-1">
              <button
                type="button"
                onClick={() => setRiskMode("percent")}
                className={cn(
                  "h-8 rounded-md text-xs font-medium transition-colors",
                  riskMode === "percent" ? "bg-brand-soft text-brand" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Percent (%)
              </button>
              <button
                type="button"
                onClick={() => setRiskMode("fixed")}
                className={cn(
                  "h-8 rounded-md text-xs font-medium transition-colors",
                  riskMode === "fixed" ? "bg-brand-soft text-brand" : "text-muted-foreground hover:text-foreground",
                )}
              >
                Amount ($)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[120px]">
                {riskMode === "percent" ? (
                  <Percent className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                ) : (
                  <DollarSign className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                )}
                <Input
                  type="number"
                  step={riskMode === "percent" ? "0.25" : "5"}
                  min="0"
                  value={Number.isFinite(riskValue) ? riskValue : ""}
                  onChange={(e) => setRiskValue(Number(e.target.value))}
                  className="h-10 bg-background pl-9 font-mono font-semibold tabular"
                />
              </div>
              {riskMode === "percent" && (
                <div className="flex flex-wrap gap-1">
                  {RISK_PRESETS.map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setRiskValue(p)}
                      className={cn(
                        "h-8 rounded-md border px-2 font-mono text-xs tabular transition-colors",
                        riskValue === p
                          ? "border-brand/40 bg-brand-soft text-brand"
                          : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Stop Loss & Target */}
          <div className="space-y-3 rounded-xl border border-border bg-background/40 p-3.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">Stop loss &amp; target</Label>
              <button
                type="button"
                onClick={() => setUsePrice(!usePrice)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ArrowRightLeft className="size-3" />
                {usePrice ? `Use ${inst.unitLabel}` : "Use Price levels"}
              </button>
            </div>

            {usePrice ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <Input
                  type="number"
                  step="any"
                  placeholder="Entry"
                  value={entryPrice}
                  onChange={(e) => setEntryPrice(e.target.value)}
                  className="h-10 bg-background font-mono text-sm"
                />
                <Input
                  type="number"
                  step="any"
                  placeholder="Stop loss"
                  value={stopLossPrice}
                  onChange={(e) => setStopLossPrice(e.target.value)}
                  className="h-10 border-loss/30 bg-loss/5 font-mono text-sm text-loss placeholder:text-loss/50"
                />
                <Input
                  type="number"
                  step="any"
                  placeholder="Take profit"
                  value={takeProfitPrice}
                  onChange={(e) => setTakeProfitPrice(e.target.value)}
                  className="h-10 border-profit/30 bg-profit/5 font-mono text-sm text-profit placeholder:text-profit/50"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Stop distance ({inst.unitLabel})</span>
                  <div className="relative">
                    <Target className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={Number.isFinite(manualPips) ? manualPips : ""}
                      onChange={(e) => setManualPips(Number(e.target.value))}
                      className="h-10 bg-background pl-9 font-mono font-semibold tabular"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">Target R:R</span>
                  <div className="flex items-center gap-1.5">
                    {RR_PRESETS.map(r => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setTargetRR(r)}
                        className={cn(
                          "h-10 flex-1 rounded-md border font-mono text-xs font-medium tabular transition-colors",
                          targetRR === r
                            ? "border-brand/40 bg-brand-soft text-brand"
                            : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        1:{r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Results */}
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-background/60 p-5">
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">Recommended size · {inst.symbol}</p>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="font-mono text-4xl font-semibold tracking-tight tabular">
                    <AnimatedNumber value={calc.lotSize} format={n => n.toFixed(2)} duration={0.4} />
                  </span>
                  <span className="text-sm font-medium text-brand">Lots</span>
                  <span className="font-mono text-xs text-muted-foreground tabular">({calc.lotSize.toFixed(4)})</span>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={copySize} className="h-8 px-2.5 text-xs">
                {copied ? <Check className="size-3.5 text-profit" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>

            {/* Loss / Profit cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-loss/20 bg-loss/5 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-loss">
                  <TrendingDown className="size-3.5" /> Potential loss
                </div>
                <p className="mt-1 font-mono text-xl font-semibold text-loss tabular">
                  -<AnimatedNumber value={calc.cashRisk} format={n => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} duration={0.4} />
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular">
                  {calc.slUnits.toFixed(1)} {inst.unitLabel}
                </p>
              </div>

              <div className="rounded-lg border border-profit/20 bg-profit/5 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-profit">
                  <TrendingUp className="size-3.5" /> Potential profit
                </div>
                <p className="mt-1 font-mono text-xl font-semibold text-profit tabular">
                  +<AnimatedNumber value={calc.potentialProfit} format={n => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} duration={0.4} />
                </p>
                <p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular">
                  {calc.tpUnits > 0 ? `${calc.tpUnits.toFixed(1)} ${inst.unitLabel}` : "Set target"}
                </p>
              </div>
            </div>

            {/* Visual R:R balance bar */}
            <div className="space-y-2 rounded-lg border border-border bg-secondary/40 p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
                  <ShieldCheck className="size-4 text-brand" /> Reward-to-Risk ratio
                </span>
                <span
                  className={cn(
                    "font-mono text-base font-semibold tabular",
                    calc.rr >= 2 ? "text-profit" : calc.rr > 0 ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {calc.rr > 0 ? `1 : ${calc.rr.toFixed(2)}` : "TBD"}
                </span>
              </div>
              {calc.rr > 0 && (
                <div className="flex h-2 overflow-hidden rounded-full bg-secondary">
                  <div className="bg-loss/80 transition-all" style={{ width: `${100 - rrBarPct}%` }} />
                  <div className="bg-profit transition-all" style={{ width: `${rrBarPct}%` }} />
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
            <span>Standard MT5 contract sizes (~${calc.usdPerUnit.toFixed(2)} / {inst.unitLabel.split(" ")[0].toLowerCase()} / lot)</span>
            <Link href="/journal?new=1" className="inline-flex items-center gap-1 font-medium text-brand hover:underline">
              Log trade <ArrowRight className="size-3" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
