"use client"

import React, { useEffect } from "react"
import { useState } from "react"
import { useDashboard, Trade, TradeMarket, TradeDirection, TradeResult } from "@/context/dashboard-context"
import { getTradeEditMode } from "@/lib/trade-mode"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { X, AlertTriangle } from "@/components/icons"
import { cn } from "@/lib/utils"
import { resolveScreenshotList, screenshotKind } from "@/lib/screenshot-upload"
import { usdPerPointPerLot } from "@/lib/instruments"
import { calcResult } from "@/lib/trading-metrics"
import { SymbolLogo, SymbolWithLogo } from "@/components/symbol-logo"
import { MagneticSlider } from "@/components/ui/magnetic-slider"
import { FileDropzone, type FileDropzoneItem, type FileDropzoneUpload } from "@/components/arc/file-dropzone/file-dropzone"

const EMOTION_STOPS = [
  "1 · Calm",
  "2 · Composed",
  "3 · Steady",
  "4 · Focused",
  "5 · Alert",
  "6 · Tense",
  "7 · Anxious",
  "8 · Impulsive",
  "9 · Tilted",
  "10 · Extreme",
] as const

const emotionFill = (value: number) =>
  value >= 8 ? "var(--loss)" : value >= 5 ? "var(--warning)" : "var(--brand)"

type ScreenshotSlot = "htf" | "entry" | "exit"

const fileKey = (f: File) => `${f.name}-${f.size}-${f.lastModified}`

function readFileAsDataUrl(
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"))
      return
    }
    const reader = new FileReader()
    const onAbort = () => {
      try {
        reader.abort()
      } catch {}
      reject(new DOMException("Aborted", "AbortError"))
    }
    signal.addEventListener("abort", onAbort, { once: true })
    reader.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(90, Math.round((ev.loaded / ev.total) * 90)))
      }
    }
    reader.onerror = () => {
      signal.removeEventListener("abort", onAbort)
      reject(new Error("Could not read image file"))
    }
    reader.onloadend = () => {
      signal.removeEventListener("abort", onAbort)
      if (signal.aborted) return
      if (typeof reader.result === "string") {
        onProgress(100)
        resolve(reader.result)
      } else {
        reject(new Error("Unsupported image data"))
      }
    }
    onProgress(15)
    reader.readAsDataURL(file)
  })
}

// Native selects/textareas kept (optgroups, required validation) but styled to match ui/input.
const selectCls =
  "mt-1.5 h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
const textareaCls =
  "mt-1.5 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
const sectionCls = "rounded-xl border border-border bg-background/40 p-5"
const labelCls = "text-xs font-medium text-muted-foreground"
const chipBase = "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors"
const chipOff = "border-border bg-background text-muted-foreground hover:bg-accent/60 hover:text-foreground"
const statBox = "rounded-lg border border-border bg-background p-2.5"

const MARKET_SYMBOLS: Record<string, string[]> = {
  forex: ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "EURGBP", "EURJPY"],
  crypto: ["BTCUSD", "ETHUSD", "SOLUSD", "XRPUSD", "ADAUSD", "DOTUSD", "LINKUSD"],
  stocks: ["AAPL", "TSLA", "NVDA", "MSFT", "AMZN", "GOOGL", "META", "NFLX"],
  indices: ["US30", "NAS100", "SPX500", "GER40", "UK100", "JPN225"],
  metal: ["XAUUSD", "XAGUSD", "XPTUSD", "XPDUSD"]
}

interface TradeEntryFormProps {
  onClose: () => void
  initialTrade?: Trade
  defaultEntryTime?: string
}

export function TradeEntryForm({ onClose, initialTrade, defaultEntryTime }: TradeEntryFormProps) {
  const { accounts, selectedAccountId, strategies, addTrade, updateTrade, isLoading } = useDashboard()
  const mode = getTradeEditMode(initialTrade)
  const isImported = mode === 'EDIT_IMPORTED_TRADE'

  const selectedAccount = accounts.find(a => a.id === selectedAccountId)
  const accountBalance = selectedAccount?.balance
  const hasValidAccountBalance = Number.isFinite(accountBalance) && accountBalance !== undefined && accountBalance > 0
  const totalBalance = accounts.reduce((sum, a) => sum + (a.balance || 0), 0)
  const hasAnyAccounts = accounts.length > 0
  const effectiveBalance = hasValidAccountBalance
    ? (accountBalance as number)
    : (hasAnyAccounts ? totalBalance : 0)

  const getInitialEntryTime = () => {
    if (initialTrade?.entryTime) {
      return new Date(initialTrade.entryTime).toISOString().slice(0, 16)
    }
    if (defaultEntryTime) {
      return defaultEntryTime
    }
    return ""
  }

  const [formData, setFormData] = useState({
    // Section 1: Trade Basics
    symbol: initialTrade?.symbol || "",
    market: (initialTrade?.market || "forex") as TradeMarket,
    direction: (initialTrade?.direction || "buy") as TradeDirection,
    lotSize: initialTrade?.lotSize || 0,
    riskPercent: 1,
    strategy: initialTrade?.strategy || "",
    tradeStatus: (initialTrade?.tradeStatus || "open") as "open" | "closed",

    // Section 2: Price Levels
    entryPrice: initialTrade?.entryPrice || 0,
    stopLoss: initialTrade?.stopLoss || 0,
    takeProfit: initialTrade?.takeProfit || 0,
    exitPrice: initialTrade?.exitPrice || 0,
    rrPlanned: initialTrade?.rrPlanned || 0,

    // Section 3: Timing
    entryTime: getInitialEntryTime(),
    exitTime: initialTrade?.exitTime ? new Date(initialTrade.exitTime).toISOString().slice(0, 16) : "",

    // Section 4: Market Structure
    htfBias: initialTrade?.htfBias || "",
    trendAlignment: initialTrade?.trendAlignment || "",
    htfTimeframe: initialTrade?.htfTimeframe || "",

    // Section 5: Session Data
    session: initialTrade?.session || "",
    killZone: initialTrade?.killZone || "",

    // Section 6: Setup Validation (individual booleans)
    htfPoi: initialTrade?.htfPoi || false,
    liquiditySweep: initialTrade?.liquiditySweep || false,
    mssConfirmed: initialTrade?.mssConfirmed || false,
    fvgPresent: initialTrade?.fvgPresent || false,
    ifvgPresent: initialTrade?.ifvgPresent || false,
    breakerBlockRetest: initialTrade?.breakerBlockRetest || false,
    orderBlockRetest: initialTrade?.orderBlockRetest || false,
    fibonacciRetracement: initialTrade?.fibonacciRetracement || false,

    // Section 7: Entry Model
    entryModel: initialTrade?.entryModel || "",

    // Section 8: Journal Reasoning
    entryReason: initialTrade?.entryReason || "",
    exitReason: initialTrade?.exitReason || "",
    tradeCause: initialTrade?.tradeCause || "",
    lessonLearned: initialTrade?.lessonLearned || "",
    retakeTrade: initialTrade?.retakeTrade || "",

    // Section 9: Emotional Tracking
    emotionBefore: initialTrade?.emotionBefore || 0,
    emotionAfter: initialTrade?.emotionAfter || 0,
    emotionTags: initialTrade?.emotionTags || [],

    // Section 10: Performance Review
    mistakeTags: initialTrade?.mistakeTags || [],
    mistakes: initialTrade?.mistakes || [],
    rrAchieved: initialTrade?.rrAchieved || 0,
    result: initialTrade?.result || "",

    // Section 12: Additional Notes
    notes: initialTrade?.notes || "",
    tags: initialTrade?.tags || [],

    // Backward compat
    confluences: initialTrade?.confluences || [],
    emotionalState: (initialTrade?.emotionalState && initialTrade.emotionalState !== "focused")
      ? initialTrade.emotionalState : "",
  })

  const [riskPercentHydrated, setRiskPercentHydrated] = useState(!initialTrade)
  useEffect(() => {
    setRiskPercentHydrated(!initialTrade)
  }, [initialTrade?.id, selectedAccountId])

  const [savedScreenshots, setSavedScreenshots] = useState<{ htf: string[]; entry: string[]; exit: string[] }>({
    htf: [],
    entry: [],
    exit: [],
  })
  const [newScreenshots, setNewScreenshots] = useState<{ htf: string[]; entry: string[]; exit: string[] }>({
    htf: [],
    entry: [],
    exit: [],
  })
  const [activeShotSlot, setActiveShotSlot] = useState<ScreenshotSlot>("htf")
  const slotFilesRef = React.useRef<Record<ScreenshotSlot, File[]>>({ htf: [], entry: [], exit: [] })
  const uploadedShotMapRef = React.useRef<Record<ScreenshotSlot, Map<string, string>>>({
    htf: new Map(),
    entry: new Map(),
    exit: new Map(),
  })
  const [showCustomSymbol, setShowCustomSymbol] = useState(
    initialTrade ? !Object.values(MARKET_SYMBOLS).flat().includes(initialTrade.symbol) : false
  )

  useEffect(() => {
    slotFilesRef.current = { htf: [], entry: [], exit: [] }
    uploadedShotMapRef.current = { htf: new Map(), entry: new Map(), exit: new Map() }
    setNewScreenshots({ htf: [], entry: [], exit: [] })
    if (initialTrade?.screenshots) {
      const all = initialTrade.screenshots
      // Stored files carry their slot in the name (htf-/entry-/exit-); older
      // ones fall back to position (htf, entry, exit).
      if (all.some((s) => screenshotKind(s))) {
        const next = { htf: [] as string[], entry: [] as string[], exit: [] as string[] }
        all.forEach((s, i) => {
          const k = screenshotKind(s)
          const slot = k === "htf" || k === "entry" || k === "exit" ? k : (["htf", "entry", "exit"] as const)[Math.min(i, 2)]
          next[slot].push(s)
        })
        setSavedScreenshots(next)
      } else {
        setSavedScreenshots({
          htf: all.length > 0 ? [all[0]] : [],
          entry: all.length > 1 ? [all[1]] : [],
          exit: all.length > 2 ? all.slice(2) : [],
        })
      }
    } else {
      setSavedScreenshots({ htf: [], entry: [], exit: [] })
    }
  }, [initialTrade?.id])

  const screenshots = {
    htf: [...savedScreenshots.htf, ...newScreenshots.htf],
    entry: [...savedScreenshots.entry, ...newScreenshots.entry],
    exit: [...savedScreenshots.exit, ...newScreenshots.exit],
  }
  const allScreenshots = [...screenshots.htf, ...screenshots.entry, ...screenshots.exit]

  const sessionOptions = ["London", "New York", "Asia", "London Open", "NY Open", "London/NY Overlap"]
  const killZoneOptions = ["London Kill Zone", "New York Kill Zone", "Asia Kill Zone"]
  const entryModelOptions = ["Breaker Block", "Order Block", "FVG", "IFVG", "Unicorn", "MMXM", "Other"]
  const emotionCheckboxOptions = ["Fear", "FOMO", "Revenge", "Overconfidence", "Hesitation", "Neutral"]
  const mistakeTagOptions = [
    "Entered Early", "Entered Late", "Ignored HTF Bias", "No MSS", "No Liquidity Sweep",
    "Chased Price", "Overtraded", "Moved Stop Loss", "Closed Early", "Risk Violation",
    "FOMO", "Revenge Trading", "Overleveraged", "Ignored Rules",
  ]
  const resultOptions = ["win", "loss", "breakeven"]

  const setupValidationKeys = [
    { key: "htfPoi", label: "HTF POI" },
    { key: "liquiditySweep", label: "Liquidity Sweep" },
    { key: "mssConfirmed", label: "MSS Confirmed" },
    { key: "fvgPresent", label: "FVG" },
    { key: "ifvgPresent", label: "IFVG" },
    { key: "breakerBlockRetest", label: "Breaker Block" },
    { key: "orderBlockRetest", label: "Order Block" },
    { key: "fibonacciRetracement", label: "Fibonacci Retracement" },
  ]

  const setupScore = setupValidationKeys.filter(k => (formData as any)[k.key]).length
  const setupTotal = setupValidationKeys.length

  const toggleCheckbox = (field: string) => {
    setFormData(prev => ({
      ...prev,
      [field]: !(prev as any)[field],
    }))
  }

  const toggleSelection = (field: string, item: string) => {
    setFormData(prev => {
      const arr = (prev as any)[field] as string[]
      return {
        ...prev,
        [field]: arr.includes(item)
          ? arr.filter(i => i !== item)
          : [...arr, item],
      }
    })
  }

  const trendHtfConflict = formData.trendAlignment && formData.htfBias && formData.trendAlignment !== formData.htfBias

  // Auto-set tradeStatus to "closed" if exitPrice exists
  React.useEffect(() => {
    const exit = Number(formData.exitPrice) || 0
    if (exit > 0 && formData.tradeStatus !== "closed") {
      setFormData(prev => ({ ...prev, tradeStatus: "closed" }))
    }
  }, [formData.exitPrice])

  // Has the user edited anything that changes this trade's P&L / R?
  const sameNum = (a: unknown, b: unknown) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 1e-9
  const pnlInputsChanged = !initialTrade ||
    !sameNum(formData.entryPrice, initialTrade.entryPrice) ||
    !sameNum(formData.exitPrice, initialTrade.exitPrice) ||
    !sameNum(formData.lotSize, initialTrade.lotSize) ||
    formData.direction !== initialTrade.direction ||
    formData.symbol.trim() !== (initialTrade.symbol || "").trim()
  const slChanged = !initialTrade || !sameNum(formData.stopLoss, initialTrade.stopLoss)

  const liveStats = React.useMemo(() => {
    const entry = Number(formData.entryPrice) || 0
    const sl = Number(formData.stopLoss) || 0
    const tp = Number(formData.takeProfit) || 0
    const exit = Number(formData.exitPrice) || 0
    const size = Number(formData.lotSize) || 0
    const direction = formData.direction
    const dir = direction === "buy" ? 1 : -1
    // US$ value of a 1.0 price move for 1 lot (gold 100, EURUSD 100,000, NAS100 1...)
    const usdPerPoint = usdPerPointPerLot(formData.symbol, entry, formData.market)

    // PLANNED METRICS (each needs only its own inputs)
    const riskPoints = entry > 0 && sl > 0 ? (entry - sl) * dir : 0       // > 0 when the stop is on the right side
    const rewardPoints = entry > 0 && tp > 0 ? (tp - entry) * dir : 0
    const rrPlanned = riskPoints > 0 && rewardPoints > 0 ? rewardPoints / riskPoints : 0
    const riskAmount = entry > 0 && sl > 0 && size > 0 ? Math.abs(entry - sl) * size * usdPerPoint : 0
    const plannedProfit = entry > 0 && tp > 0 && size > 0 ? rewardPoints * size * usdPerPoint : 0
    const plannedLoss = -riskAmount

    // ACTUAL METRICS (from exit price; no stop loss needed for P&L)
    const actualRewardPoints = entry > 0 && exit > 0 ? (exit - entry) * dir : 0
    const rrActual = riskPoints > 0 ? actualRewardPoints / riskPoints : 0
    // Show the recorded P&L for an unchanged existing trade (it includes commission/swap).
    const recorded = !pnlInputsChanged && initialTrade?.profitLoss != null ? Number(initialTrade.profitLoss) : null
    const actualPnL = recorded ?? (entry > 0 && exit > 0 && size > 0 ? actualRewardPoints * size * usdPerPoint : 0)
    const tolerance = size > 0 || recorded != null ? 0.001 : 0
    const outcome = size > 0 || recorded != null ? actualPnL : actualRewardPoints
    const actualResult: "win" | "loss" | "breakeven" =
      exit > 0 && outcome > tolerance ? "win" : exit > 0 && outcome < -tolerance ? "loss" : "breakeven"

    // For backward compatibility - use actual P&L if exit exists, otherwise planned
    const pl = exit > 0 ? actualPnL : plannedProfit + plannedLoss

    return {
      // Planned
      riskPoints,
      rewardPoints,
      rrPlanned,
      riskAmount,
      plannedProfit,
      plannedLoss,
      // Actual
      actualRewardPoints,
      rrActual,
      actualPnL,
      actualResult,
      // Compat
      pl,
    }
  }, [formData, pnlInputsChanged, initialTrade])

  useEffect(() => {
    const currentLotSize = Number(formData.lotSize) || 0
    if (initialTrade && !riskPercentHydrated && currentLotSize > 0.001) return

    const entry = Number(formData.entryPrice) || 0
    const sl = Number(formData.stopLoss) || 0
    const riskPercent = Number(formData.riskPercent) || 1
    const balance = effectiveBalance

    if (entry > 0 && sl > 0 && balance > 0) {
      const cashRisk = (balance * riskPercent) / 100
      const riskPerLot = Math.abs(entry - sl) * usdPerPointPerLot(formData.symbol, entry, formData.market)
      if (riskPerLot > 0) {
        const suggestedSize = cashRisk / riskPerLot
        if (Math.abs(suggestedSize - formData.lotSize) > 0.0001) {
          setFormData(prev => ({ ...prev, lotSize: parseFloat(suggestedSize.toFixed(4)) }))
        }
      }
    }
  }, [
    formData.entryPrice,
    formData.stopLoss,
    formData.riskPercent,
    formData.market,
    formData.symbol,
    formData.lotSize,
    initialTrade,
    riskPercentHydrated,
    effectiveBalance,
  ])

  useEffect(() => {
    if (!initialTrade) return
    if (riskPercentHydrated) return
    if (effectiveBalance <= 0) return

    const entry = Number(initialTrade.entryPrice) || 0
    const sl = Number(initialTrade.stopLoss) || 0
    const size = Number(initialTrade.lotSize) || 0
    if (!(entry > 0 && sl > 0 && size > 0)) {
      setRiskPercentHydrated(true)
      return
    }

    const riskAmount = Math.abs(entry - sl) * size * usdPerPointPerLot(initialTrade.symbol, entry, initialTrade.market)
    const riskPercentDerived = (riskAmount / effectiveBalance) * 100

    if (Number.isFinite(riskPercentDerived) && riskPercentDerived >= 0) {
      setFormData(prev => ({ ...prev, riskPercent: Number(riskPercentDerived.toFixed(4)) }))
    }

    setRiskPercentHydrated(true)
  }, [initialTrade, riskPercentHydrated, effectiveBalance])

  const syncSlotFromFiles = (slot: ScreenshotSlot, files: File[]) => {
    slotFilesRef.current[slot] = files
    const map = uploadedShotMapRef.current[slot]
    const urls = files
      .map((f) => map.get(fileKey(f)))
      .filter((v): v is string => typeof v === "string")
    setNewScreenshots((prev) => ({ ...prev, [slot]: urls }))
  }

  const makeSlotUpload = (slot: ScreenshotSlot): FileDropzoneUpload => async (
    item: FileDropzoneItem,
    { onProgress, signal }
  ) => {
    if (!item.file) throw new Error("Missing image file")
    const dataUrl = await readFileAsDataUrl(item.file, onProgress, signal)
    uploadedShotMapRef.current[slot].set(fileKey(item.file), dataUrl)
    syncSlotFromFiles(slot, slotFilesRef.current[slot])
  }

  const removeSavedScreenshot = (type: ScreenshotSlot, index: number) => {
    setSavedScreenshots((prev) => ({
      ...prev,
      [type]: prev[type].filter((_, i) => i !== index),
    }))
  }

  const handleInputChange = (field: string, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const [validationError, setValidationError] = useState<string | null>(null)

  const priceStructureError = React.useMemo(() => {
    const entry = Number(formData.entryPrice) || 0
    const sl = Number(formData.stopLoss) || 0
    const tp = Number(formData.takeProfit) || 0
    const direction = formData.direction

    if (entry === 0 || sl === 0 || tp === 0) return null

    if (direction === "buy") {
      if (sl >= entry) return "Invalid price structure for BUY: Stop Loss must be below Entry"
      if (tp <= entry) return "Invalid price structure for BUY: Take Profit must be above Entry"
    } else {
      if (sl <= entry) return "Invalid price structure for SELL: Stop Loss must be above Entry"
      if (tp >= entry) return "Invalid price structure for SELL: Take Profit must be below Entry"
    }
    return null
  }, [formData.entryPrice, formData.stopLoss, formData.takeProfit, formData.direction])

  const exitPriceRequiredError = React.useMemo(() => {
    if (formData.tradeStatus === "closed" && (!formData.exitPrice || Number(formData.exitPrice) === 0)) {
      return "Exit Price is required when Trade Status is Closed"
    }
    return null
  }, [formData.tradeStatus, formData.exitPrice])

  const [uploadingShots, setUploadingShots] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setValidationError(null)

    if (priceStructureError) {
      setValidationError(priceStructureError)
      return
    }

    if (exitPriceRequiredError) {
      setValidationError(exitPriceRequiredError)
      return
    }

    const missing: string[] = []
    if (!formData.symbol) missing.push("Symbol")
    if (!formData.direction) missing.push("Direction")
    
    if (!isImported) {
      if (!formData.htfBias) missing.push("HTF Bias")
      if (!formData.trendAlignment) missing.push("Trend Alignment")
      if (!formData.session) missing.push("Session")
      if (!formData.entryModel) missing.push("Entry Model")
    }

    if (missing.length > 0) {
      setValidationError(`Complete required journal fields before recording trade: ${missing.join(", ")}.`)
      return
    }

    if (!formData.entryTime || Number.isNaN(new Date(formData.entryTime).getTime())) {
      setValidationError("Enter a valid Entry Time before recording trade.")
      return
    }

    const lotSize = parseFloat(formData.lotSize.toString()) || 0
    const entryPrice = parseFloat(formData.entryPrice.toString()) || 0
    const exitPrice = parseFloat(formData.exitPrice.toString()) || 0
    const stopLoss = parseFloat(formData.stopLoss.toString()) || 0
    const takeProfit = parseFloat(formData.takeProfit.toString()) || 0

    // Editing an existing trade keeps its recorded P&L (from the broker, MT5
    // sync or an import, including commission/swap) unless a field that
    // changes P&L was edited.
    const keepRecordedPnl = !!initialTrade && initialTrade.profitLoss != null && !pnlInputsChanged
    const profitLoss = keepRecordedPnl ? (initialTrade!.profitLoss as number) : exitPrice > 0 ? liveStats.actualPnL : 0
    const derivedResult: TradeResult = keepRecordedPnl
      ? calcResult({ profitLoss })
      : exitPrice > 0 ? liveStats.actualResult : "breakeven"
    const rrAchieved = keepRecordedPnl && !slChanged && initialTrade!.rrAchieved != null
      ? initialTrade!.rrAchieved
      : exitPrice > 0 ? liveStats.rrActual : 0

    // Planned RR (from TP/SL)
    let riskToReward = 0
    if (stopLoss > 0 && takeProfit > 0) {
      let risk = 0
      let reward = 0
      if (formData.direction === "buy") {
        risk = entryPrice - stopLoss
        reward = takeProfit - entryPrice
      } else {
        risk = stopLoss - entryPrice
        reward = entryPrice - takeProfit
      }
      riskToReward = risk > 0 ? reward / risk : 0
    }

    // Upload any new images to storage first; existing ones are kept as-is.
    let allShots: string[] = []
    try {
      setUploadingShots(true)
      allShots = await resolveScreenshotList([
        ...screenshots.htf.map((value) => ({ kind: "htf" as const, value })),
        ...screenshots.entry.map((value) => ({ kind: "entry" as const, value })),
        ...screenshots.exit.map((value) => ({ kind: "exit" as const, value })),
      ])
    } catch (err: any) {
      setValidationError(err?.message || "Could not upload screenshots. Please try again.")
      return
    } finally {
      setUploadingShots(false)
    }

    const tradeData: Omit<Trade, "id"> = {
      ...formData,
      symbol: formData.symbol.trim(),
      entryPrice,
      stopLoss,
      takeProfit,
      exitPrice: exitPrice > 0 ? exitPrice : undefined,
      lotSize,
      profitLoss: exitPrice > 0 ? profitLoss : undefined,
      result: (formData.result || derivedResult) as TradeResult,
      riskToReward: riskToReward > 0 ? riskToReward : undefined,
      entryTime: new Date(formData.entryTime).toISOString(),
      exitTime: formData.exitTime ? new Date(formData.exitTime).toISOString() : undefined,
      // On edits always send the list so removing every screenshot works.
      screenshots: allShots.length > 0 || initialTrade ? allShots : undefined,

      confluences: setupValidationKeys.filter(k => (formData as any)[k.key]).map(k => k.label),
      emotionalState: formData.emotionalState || undefined,
      emotionTags: formData.emotionTags.length > 0 ? formData.emotionTags : undefined,
      mistakeTags: formData.mistakeTags.length > 0 ? formData.mistakeTags : undefined,
      mistakes: formData.mistakes.length > 0 ? formData.mistakes : undefined,
      entryReason: formData.entryReason || undefined,
      exitReason: formData.exitReason || undefined,
      tradeCause: formData.tradeCause || undefined,
      lessonLearned: formData.lessonLearned || undefined,
      retakeTrade: formData.retakeTrade || undefined,
      rrPlanned: Number(formData.rrPlanned) || undefined,
      rrAchieved: exitPrice > 0 ? rrAchieved : (Number(formData.rrAchieved) || undefined),
      tradeStatus: formData.tradeStatus,
    }

    if (initialTrade) {
      updateTrade(initialTrade.id, tradeData)
    } else {
      addTrade(tradeData)
    }

    onClose()
  }

  const emotionBefore = formData.emotionBefore || 0
  const emotionAfter = formData.emotionAfter || 0

  const SLOT_META: { key: ScreenshotSlot; label: string; hint: string }[] = [
    { key: "htf", label: "HTF Screenshot", hint: "Higher timeframe bias, liquidity & market structure" },
    { key: "entry", label: "Entry Screenshot", hint: "Execution trigger, entry model & stop placement" },
    { key: "exit", label: "Exit Screenshot", hint: "Trade management, partials & final outcome" },
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-border bg-card shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card/95 px-6 py-4 backdrop-blur">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">
              {initialTrade ? "Edit trade" : "New trade"}
            </h2>
            <p className="text-xs text-muted-foreground">Execution, setup and your review</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          {isImported && (
            <div className="rounded-xl border border-warning/25 bg-warning/5 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                <div>
                  <h4 className="text-sm font-medium">Imported trade — journal review incomplete</h4>
                  <p className="text-xs text-muted-foreground mt-1">
                    Journal review: {[
                      formData.htfBias, formData.trendAlignment, formData.session, formData.entryModel,
                      formData.entryReason, formData.strategy, formData.emotionBefore, formData.emotionAfter,
                      formData.notes, formData.mistakes.length > 0 || formData.mistakeTags.length > 0
                    ].filter(Boolean).length} of 10 fields completed.
                  </p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-3 pt-3 border-t border-warning/15">
                Broker execution corrections are not available yet. Original MT5 data is preserved for audit.
              </p>
            </div>
          )}

          {/* SECTION 1: TRADE BASICS */}
          <div className={cn(sectionCls, isImported && "opacity-75")}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">1</span>
              {isImported ? "Broker Execution Data (Read Only)" : "Trade Basics"}
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label className={labelCls}>Symbol</Label>
                {showCustomSymbol ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    {formData.symbol && <SymbolLogo symbol={formData.symbol} size="sm" ringClassName="ring-background" />}
                    <Input 
                      value={formData.symbol}
                      onChange={(e) => handleInputChange("symbol", e.target.value)}
                      placeholder="EURUSD"
                      className="flex-1"
                      required
                    />
                    <Button type="button" variant="outline" size="sm" onClick={() => setShowCustomSymbol(false)}>
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                ) : (
                  <Select
                    value={formData.symbol || undefined}
                    onValueChange={(val) => {
                      if (val === "custom") {
                        setShowCustomSymbol(true)
                        handleInputChange("symbol", "")
                      } else {
                        handleInputChange("symbol", val)
                        for (const [market, symbols] of Object.entries(MARKET_SYMBOLS)) {
                          if (symbols.includes(val)) {
                            handleInputChange("market", market as TradeMarket)
                            break
                          }
                        }
                      }
                    }}
                  >
                    <SelectTrigger className="mt-1.5 h-9 w-full bg-background dark:bg-input/30">
                      <SelectValue placeholder="Select Symbol..." />
                    </SelectTrigger>
                    <SelectContent className="z-[60] max-h-72">
                      {Object.entries(MARKET_SYMBOLS).map(([market, symbols]) => (
                        <SelectGroup key={market}>
                          <SelectLabel className="uppercase">{market}</SelectLabel>
                          {symbols.map(s => (
                            <SelectItem key={s} value={s}>
                              <SymbolWithLogo symbol={s} size="xs" ringClassName="ring-popover" />
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                      <SelectSeparator />
                      <SelectItem value="custom">Other / Custom...</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div>
                <Label className={labelCls}>Market</Label>
                <select 
                  value={formData.market}
                  onChange={(e) => handleInputChange("market", e.target.value)}
                  className={selectCls}
                >
                  <option value="forex">Forex</option>
                  <option value="crypto">Crypto</option>
                  <option value="stocks">Stocks</option>
                  <option value="indices">Indices</option>
                  <option value="metal">Metal</option>
                </select>
              </div>
              <div>
                <Label className={labelCls}>Direction</Label>
                <select 
                  value={formData.direction}
                  onChange={(e) => handleInputChange("direction", e.target.value)}
                  className={selectCls}
                  required
                >
                  <option value="">Select...</option>
                  <option value="buy">Buy</option>
                  <option value="sell">Sell</option>
                </select>
              </div>
              <div>
                <Label className={labelCls}>Risk %</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={formData.riskPercent}
                  onChange={(e) => handleInputChange("riskPercent", e.target.value)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label className={labelCls}>Position Size</Label>
                <Input 
                  type="number"
                  step="0.0001"
                  value={formData.lotSize}
                  onChange={(e) => handleInputChange("lotSize", e.target.value)}
                  className="mt-1.5"
                  required
                />
                {effectiveBalance > 0 && liveStats.riskAmount > 0 && (
                  <div className="text-xs mt-1 text-muted-foreground space-y-0.5">
                    <p>Account Size: ${effectiveBalance.toLocaleString()}</p>
                    <p>Risk: ${liveStats.riskAmount.toFixed(2)} ({(liveStats.riskAmount / effectiveBalance * 100).toFixed(2)}% of account)</p>
                  </div>
                )}
              </div>
              <div>
                <Label className={labelCls}>Strategy</Label>
                <select
                  value={formData.strategy}
                  onChange={(e) => handleInputChange("strategy", e.target.value)}
                  className={selectCls}
                >
                  <option value="">Select Strategy...</option>
                  {strategies.map((s) => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                  {!strategies.some(s => s.name === formData.strategy) && formData.strategy && (
                    <option value={formData.strategy}>{formData.strategy}</option>
                  )}
                </select>
              </div>
              <div>
                <Label className={labelCls}>Trade Status</Label>
                <select 
                  value={formData.tradeStatus}
                  onChange={(e) => handleInputChange("tradeStatus", e.target.value)}
                  className={selectCls}
                  required
                >
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
            </div>
          </div>

          {/* SECTION 2: PRICE LEVELS */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">2</span>
              Price Levels
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label className={labelCls}>Entry Price</Label>
                <Input 
                  type="number"
                  step="0.00001"
                  value={formData.entryPrice}
                  onChange={(e) => handleInputChange("entryPrice", e.target.value)}
                  className="mt-1.5"
                  required
                />
              </div>
              <div>
                <Label className={labelCls}>Stop Loss</Label>
                <Input
                  type="number"
                  step="0.00001"
                  value={formData.stopLoss}
                  onChange={(e) => handleInputChange("stopLoss", e.target.value)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label className={labelCls}>Take Profit</Label>
                <Input
                  type="number"
                  step="0.00001"
                  value={formData.takeProfit}
                  onChange={(e) => handleInputChange("takeProfit", e.target.value)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label className={labelCls}>Exit Price</Label>
                <Input 
                  type="number"
                  step="0.00001"
                  value={formData.exitPrice}
                  onChange={(e) => handleInputChange("exitPrice", e.target.value)}
                  className="mt-1.5"
                  placeholder={formData.tradeStatus === "closed" ? "Required when Closed" : "Optional"}
                />
                {(formData.stopLoss > 0 || formData.takeProfit > 0) && (
                  <div className="mt-1 flex gap-2">
                    {formData.stopLoss > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleInputChange("exitPrice", formData.stopLoss)}
                        className="text-xs"
                      >
                        Use SL
                      </Button>
                    )}
                    {formData.takeProfit > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleInputChange("exitPrice", formData.takeProfit)}
                        className="text-xs"
                      >
                        Use TP
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div>
                <Label className={labelCls}>RR Planned</Label>
                <Input
                  type="number"
                  step="0.1"
                  value={formData.rrPlanned}
                  onChange={(e) => handleInputChange("rrPlanned", e.target.value)}
                  className="mt-1.5"
                  placeholder="e.g. 3.0"
                />
              </div>
            </div>

            {/* PLANNED METRICS (from TP) */}
            {(liveStats.riskPoints > 0 || liveStats.rewardPoints > 0 || liveStats.rrPlanned > 0 || liveStats.plannedLoss !== 0 || liveStats.plannedProfit !== 0) && (
              <div className="mt-4 space-y-3 rounded-lg border border-border bg-secondary/40 p-4">
                <h4 className="text-xs font-medium text-muted-foreground">Trade plan (from TP/SL)</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Risk Distance</p>
                    <p className="font-mono text-sm font-medium tabular">{liveStats.riskPoints.toFixed(2)}</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Reward Distance</p>
                    <p className="font-mono text-sm font-medium tabular">{liveStats.rewardPoints.toFixed(2)}</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Planned RR</p>
                    <p className="font-mono text-sm font-medium tabular text-brand">{liveStats.rrPlanned.toFixed(2)}R</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">RR Planned</p>
                    <p className="font-mono text-sm font-medium tabular">{formData.rrPlanned ? `${formData.rrPlanned}R` : "—"}</p>
                  </div>
                </div>
                {formData.rrPlanned && liveStats.rrPlanned > 0 && (
                  <div className="rounded-lg border border-border bg-background/60 p-2.5">
                    <p className="text-xs text-muted-foreground">
                      RR Difference: <span className="font-mono font-medium">
                        {(liveStats.rrPlanned - formData.rrPlanned) > 0 ? "+" : ""}{(liveStats.rrPlanned - formData.rrPlanned).toFixed(2)}R
                      </span>
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Planned Loss</p>
                    <p className="font-mono text-sm font-medium tabular text-loss">${liveStats.plannedLoss.toFixed(2)}</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Planned Gain</p>
                    <p className="font-mono text-sm font-medium tabular text-profit">+${liveStats.plannedProfit.toFixed(2)}</p>
                  </div>
                </div>
                {(liveStats.riskAmount > 0 || (effectiveBalance > 0 && liveStats.rrPlanned > 0)) && (
                  <div className="rounded-lg border border-border bg-background/60 p-2.5 text-xs text-muted-foreground">
                    Position Risk: ${liveStats.riskAmount.toFixed(2)}
                    {effectiveBalance > 0 && liveStats.riskAmount > 0 && (
                      <> ({(liveStats.riskAmount / effectiveBalance * 100).toFixed(2)}% of account)</>
                    )}
                    {effectiveBalance > 0 && liveStats.rrPlanned > 0 && liveStats.riskAmount > 0 && (
                      <> | Expected Profit: ${(liveStats.riskAmount * liveStats.rrPlanned).toFixed(2)}</>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ACTUAL METRICS (from Exit Price) */}
            {formData.tradeStatus === "closed" && liveStats.actualRewardPoints !== 0 && (
              <div className="mt-4 space-y-3 rounded-lg border border-profit/20 bg-profit/5 p-4">
                <h4 className="text-xs font-medium text-profit">Actual result (from exit price)</h4>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Risk Distance</p>
                    <p className="font-mono text-sm font-medium tabular">{liveStats.riskPoints.toFixed(2)}</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Actual Reward</p>
                    <p className="font-mono text-sm font-medium tabular">{liveStats.actualRewardPoints.toFixed(2)}</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Actual RR</p>
                    <p className="font-mono text-sm font-medium tabular text-profit">{liveStats.rrActual.toFixed(2)}R</p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Result</p>
                    <p className="font-mono text-sm font-medium tabular capitalize">{liveStats.actualResult}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">Actual P&L</p>
                    <p className={cn("font-mono text-sm font-medium tabular", liveStats.actualPnL >= 0 ? "text-profit" : "text-loss")}>
                      {liveStats.actualPnL >= 0 ? '+' : ''}${liveStats.actualPnL.toFixed(2)}
                    </p>
                  </div>
                  <div className={statBox}>
                    <p className="text-xs text-muted-foreground">RR Achieved</p>
                    <p className="font-mono text-sm font-medium tabular">{liveStats.rrActual !== 0 ? `${liveStats.rrActual.toFixed(2)}R` : "—"}</p>
                  </div>
                </div>
              </div>
            )}

            {formData.tradeStatus === "open" && (
              <div className="mt-4 rounded-lg border border-border bg-secondary/40 p-3">
                <p className="text-xs text-muted-foreground">Trade is open — enter an exit price to see the actual result.</p>
              </div>
            )}

            {priceStructureError && (
              <div className="mt-3 p-3 rounded-md border border-loss/30 bg-loss/10 flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-loss" />
                <p className="text-xs text-loss">{priceStructureError}</p>
              </div>
            )}
          </div>

          {/* SECTION 3: TIMING */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">3</span>
              Timing
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label className={labelCls}>Entry Time</Label>
                <Input 
                  type="datetime-local"
                  value={formData.entryTime}
                  onChange={(e) => handleInputChange("entryTime", e.target.value)}
                  className="mt-1.5"
                  required
                />
              </div>
              <div>
                <Label className={labelCls}>Exit Time (Optional)</Label>
                <Input 
                  type="datetime-local"
                  value={formData.exitTime}
                  onChange={(e) => handleInputChange("exitTime", e.target.value)}
                  className="mt-1.5"
                />
              </div>
            </div>
          </div>

          {/* SECTION 4: MARKET STRUCTURE */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">4</span>
              Market Structure
            </h3>

            {trendHtfConflict && (
              <div className="mb-3 p-3 rounded-md border border-warning/30 bg-warning/10 flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                <p className="text-xs text-foreground">
                  Trend Alignment ({formData.trendAlignment}) conflicts with HTF Bias ({formData.htfBias}).
                  Trade is only valid when they match.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <Label className={labelCls}>HTF Bias</Label>
                <select
                  value={formData.htfBias}
                  onChange={(e) => handleInputChange("htfBias", e.target.value)}
                  className={selectCls}
                  required
                >
                  <option value="">Select...</option>
                  <option value="Bullish">Bullish</option>
                  <option value="Bearish">Bearish</option>
                </select>
              </div>
              <div>
                <Label className={labelCls}>Trend Alignment</Label>
                <select
                  value={formData.trendAlignment}
                  onChange={(e) => handleInputChange("trendAlignment", e.target.value)}
                  className={selectCls}
                  required
                >
                  <option value="">Select...</option>
                  <option value="Bullish">Bullish</option>
                  <option value="Bearish">Bearish</option>
                </select>
              </div>
              <div>
                <Label className={labelCls}>HTF Timeframe</Label>
                <select
                  value={formData.htfTimeframe}
                  onChange={(e) => handleInputChange("htfTimeframe", e.target.value)}
                  className={selectCls}
                >
                  <option value="">Select...</option>
                  <option value="Daily">Daily</option>
                  <option value="4H">4H</option>
                  <option value="Weekly">Weekly</option>
                </select>
              </div>
            </div>
          </div>

          {/* SECTION 5: SESSION DATA */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">5</span>
              Session Data
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label className={labelCls}>Session</Label>
                <select
                  value={formData.session}
                  onChange={(e) => handleInputChange("session", e.target.value)}
                  className={selectCls}
                  required
                >
                  <option value="">Select Session...</option>
                  {sessionOptions.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label className={labelCls}>Kill Zone</Label>
                <select
                  value={formData.killZone}
                  onChange={(e) => handleInputChange("killZone", e.target.value)}
                  className={selectCls}
                >
                  <option value="">Select Kill Zone...</option>
                  {killZoneOptions.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* SECTION 6: SETUP VALIDATION */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">6</span>
              Setup Validation
            </h3>
            <p className="mb-3 text-xs text-muted-foreground"><span className="font-mono font-medium text-foreground tabular">{setupScore} / {setupTotal}</span> conditions met</p>
            <div className="flex flex-wrap gap-2">
              {setupValidationKeys.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => toggleCheckbox(opt.key)}
                  className={cn(chipBase, (formData as any)[opt.key] ? "border-brand/40 bg-brand-soft text-brand" : chipOff)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* SECTION 7: ENTRY MODEL */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">7</span>
              Entry Model
            </h3>
            <div>
              <Label className={labelCls}>Primary Entry Model</Label>
              <select
                value={formData.entryModel}
                onChange={(e) => handleInputChange("entryModel", e.target.value)}
                className={selectCls}
                required
              >
                <option value="">Select Entry Model...</option>
                {entryModelOptions.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
          </div>

          {/* SECTION 8: JOURNAL REASONING */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">8</span>
              Journal Reasoning
            </h3>
            <div className="space-y-3">
              <div>
                <Label className={labelCls}>Why did you enter?</Label>
                <textarea
                  value={formData.entryReason}
                  onChange={(e) => handleInputChange("entryReason", e.target.value)}
                  placeholder="Technical reason for entry..."
                  className={textareaCls}
                  rows={2}
                />
              </div>
              <div>
                <Label className={labelCls}>Why did you exit?</Label>
                <textarea
                  value={formData.exitReason}
                  onChange={(e) => handleInputChange("exitReason", e.target.value)}
                  placeholder="Reason for exit..."
                  className={textareaCls}
                  rows={2}
                />
              </div>
              <div>
                <Label className={labelCls}>What caused the move?</Label>
                <textarea
                  value={formData.tradeCause}
                  onChange={(e) => handleInputChange("tradeCause", e.target.value)}
                  placeholder="e.g. News, Liquidity grab, FVG fill..."
                  className={textareaCls}
                  rows={2}
                />
              </div>
              <div>
                <Label className={labelCls}>Lesson learned</Label>
                <textarea
                  value={formData.lessonLearned}
                  onChange={(e) => handleInputChange("lessonLearned", e.target.value)}
                  placeholder="What will you do differently?"
                  className={textareaCls}
                  rows={2}
                />
              </div>
              <div>
                <Label className={labelCls}>Would take again?</Label>
                <div className="flex gap-4 mt-1">
                  {["Yes", "No"].map((opt) => (
                    <label key={opt} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="retakeTrade"
                        value={opt}
                        checked={formData.retakeTrade === opt}
                        onChange={(e) => handleInputChange("retakeTrade", e.target.value)}
                        className="accent-brand"
                      />
                      <span className="text-sm">{opt}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* SECTION 9: EMOTIONAL TRACKING */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">9</span>
              Emotional Tracking
            </h3>
            <div className="mb-5 grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Label className={labelCls}>Before Trade Emotion</Label>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium tabular transition-colors",
                        emotionBefore === 0
                          ? "border-border bg-secondary text-muted-foreground"
                          : emotionBefore >= 8
                            ? "border-loss/30 bg-loss/10 text-loss"
                            : emotionBefore >= 5
                              ? "border-warning/30 bg-warning/10 text-warning"
                              : "border-brand/30 bg-brand-soft text-brand"
                      )}
                    >
                      {emotionBefore > 0 ? EMOTION_STOPS[emotionBefore - 1] : "Not rated"}
                    </span>
                    {emotionBefore > 0 && (
                      <button
                        type="button"
                        onClick={() => handleInputChange("emotionBefore", 0)}
                        className="rounded px-1 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        aria-label="Clear before trade emotion"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <MagneticSlider
                  stops={EMOTION_STOPS}
                  value={emotionBefore > 0 ? emotionBefore - 1 : -1}
                  onValueChange={(idx) => handleInputChange("emotionBefore", idx + 1)}
                  fillColor={emotionFill(emotionBefore)}
                  ariaLabel="Before Trade Emotion"
                />
                <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
                  <span>Calm (1)</span>
                  <span>Focused (4)</span>
                  <span>Extreme (10)</span>
                </div>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Label className={labelCls}>After Trade Emotion</Label>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium tabular transition-colors",
                        emotionAfter === 0
                          ? "border-border bg-secondary text-muted-foreground"
                          : emotionAfter >= 8
                            ? "border-loss/30 bg-loss/10 text-loss"
                            : emotionAfter >= 5
                              ? "border-warning/30 bg-warning/10 text-warning"
                              : "border-brand/30 bg-brand-soft text-brand"
                      )}
                    >
                      {emotionAfter > 0 ? EMOTION_STOPS[emotionAfter - 1] : "Not rated"}
                    </span>
                    {emotionAfter > 0 && (
                      <button
                        type="button"
                        onClick={() => handleInputChange("emotionAfter", 0)}
                        className="rounded px-1 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        aria-label="Clear after trade emotion"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <MagneticSlider
                  stops={EMOTION_STOPS}
                  value={emotionAfter > 0 ? emotionAfter - 1 : -1}
                  onValueChange={(idx) => handleInputChange("emotionAfter", idx + 1)}
                  fillColor={emotionFill(emotionAfter)}
                  ariaLabel="After Trade Emotion"
                />
                <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
                  <span>Calm (1)</span>
                  <span>Focused (4)</span>
                  <span>Extreme (10)</span>
                </div>
              </div>
            </div>
            <div>
              <Label className={labelCls}>Emotion Tags</Label>
              <div className="flex flex-wrap gap-2 mt-2">
                {emotionCheckboxOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => toggleSelection("emotionTags", opt)}
                    className={cn(chipBase, formData.emotionTags.includes(opt) ? "border-brand/40 bg-brand-soft text-brand" : chipOff)}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
          </div>

           {/* SECTION 10: PERFORMANCE REVIEW */}
           <div className={sectionCls}>
             <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
               <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">10</span>
               Performance Review
             </h3>
             <div className="space-y-4">
               <div>
                 <Label className={labelCls}>Mistake Tags</Label>
                 <div className="flex flex-wrap gap-2 mt-2">
                   {mistakeTagOptions.map((opt) => (
                     <button
                       key={opt}
                       type="button"
                       onClick={() => toggleSelection("mistakeTags", opt)}
                       className={cn(chipBase, formData.mistakeTags.includes(opt) ? "border-loss/40 bg-loss/10 text-loss" : chipOff)}
                     >
                       {opt}
                     </button>
                   ))}
                 </div>
               </div>
             </div>
           </div>

           {/* SECTION 11: SCREENSHOTS */}
           <div className={sectionCls}>
             <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
               <h3 className="flex items-center gap-2.5 text-sm font-semibold">
                 <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">11</span>
                 Screenshots
               </h3>
               <span className="font-mono text-xs text-muted-foreground tabular">
                 {allScreenshots.length} attached · Drag, click or Ctrl+V to paste
               </span>
             </div>

             <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-lg border border-border bg-secondary/50 p-1">
               {SLOT_META.map((slot) => {
                 const count = screenshots[slot.key].length
                 const active = activeShotSlot === slot.key
                 return (
                   <button
                     key={slot.key}
                     type="button"
                     onClick={() => setActiveShotSlot(slot.key)}
                     onDragEnter={() => setActiveShotSlot(slot.key)}
                     className={cn(
                       "flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                       active
                         ? "bg-card text-foreground shadow-xs border border-border/60"
                         : "text-muted-foreground hover:text-foreground"
                     )}
                   >
                     <span className="truncate">{slot.label.replace(" Screenshot", "")}</span>
                     {count > 0 && (
                       <span className="rounded-full bg-brand-soft px-1.5 py-0.2 font-mono text-[10px] font-semibold text-brand tabular">
                         {count}
                       </span>
                     )}
                   </button>
                 )
               })}
             </div>

             {SLOT_META.map((slot) => (
               <div key={`${initialTrade?.id ?? "new"}-${slot.key}`} className={activeShotSlot === slot.key ? "block space-y-3" : "hidden"}>
                 <FileDropzone
                   accept="image/*"
                   multiple
                   maxFiles={Math.max(1, 5 - savedScreenshots[slot.key].length)}
                   maxSize={10 * 1024 * 1024}
                   compactAt={2}
                   listPlacement="inside"
                   label={`Add ${slot.label.toLowerCase()}`}
                   dropLabel={`Drop ${slot.label.toLowerCase()}`}
                   description={slot.hint}
                   note="PNG, JPG, WebP up to 10 MB · Paste with Ctrl+V / ⌘V"
                   onUpload={makeSlotUpload(slot.key)}
                   onFilesChange={(files) => syncSlotFromFiles(slot.key, files)}
                 />
                 {savedScreenshots[slot.key].length > 0 && (
                   <div className="rounded-lg border border-border bg-card/70 p-2.5">
                     <p className="mb-2 text-[11px] font-medium text-muted-foreground">
                       Saved {slot.label.toLowerCase()}s ({savedScreenshots[slot.key].length})
                     </p>
                     <div className="flex flex-wrap gap-2">
                       {savedScreenshots[slot.key].map((s, i) => (
                         <div key={i} className="group relative">
                           <img
                             src={s}
                             alt={`${slot.label} saved ${i + 1}`}
                             className="h-14 w-20 rounded-md border border-border object-cover"
                           />
                           <button
                             type="button"
                             onClick={() => removeSavedScreenshot(slot.key, i)}
                             className="absolute -right-1.5 -top-1.5 rounded-full bg-loss p-0.5 text-white opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                             aria-label={`Remove saved ${slot.label} ${i + 1}`}
                           >
                             <X className="h-3 w-3" />
                           </button>
                         </div>
                       ))}
                     </div>
                   </div>
                 )}
               </div>
             ))}

             {formData.tradeStatus === "closed" && (
               <p className="mt-2.5 text-xs text-muted-foreground">
                 {(() => {
                   let count = 0
                   if (screenshots.htf.length > 0) count++
                   if (screenshots.entry.length > 0) count++
                   if (screenshots.exit.length > 0) count++
                   return `${count} / 3 screenshot stages covered`
                 })()}
               </p>
             )}
           </div>

          {/* SECTION 12: ADDITIONAL NOTES */}
          <div className={sectionCls}>
            <h3 className="mb-4 flex items-center gap-2.5 text-sm font-semibold">
              <span className="flex size-6 items-center justify-center rounded-full bg-brand-soft font-mono text-[11px] font-semibold text-brand tabular">12</span>
              Additional Notes
            </h3>
            <textarea
              value={formData.notes}
              onChange={(e) => handleInputChange("notes", e.target.value)}
              placeholder="Any additional thoughts, observations, or context..."
              className={textareaCls}
              rows={3}
            />
          </div>

          {/* Validation Error */}
          {validationError && (
            <div className="p-3 rounded-md border border-loss/30 bg-loss/10 flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-loss" />
              <p className="text-xs text-loss">{validationError}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" className="flex-1" disabled={isLoading || uploadingShots}>
              {uploadingShots ? "Uploading screenshots..." : isLoading ? "Saving..." : (initialTrade ? "Update Trade" : "Record Trade")}
            </Button>
          </div>

          {/* Trade Summary Card */}
          {(liveStats.riskPoints > 0 || liveStats.actualPnL !== 0 || liveStats.plannedProfit !== 0 || liveStats.plannedLoss !== 0) && (
            <div className="rounded-xl border border-border bg-secondary/40 p-5">
              <h4 className="mb-3 text-sm font-semibold">Trade summary</h4>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Status</p>
                  <p className="font-medium capitalize">{formData.tradeStatus}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Result</p>
                  <p className="font-medium">
                    {liveStats.actualResult && liveStats.actualResult !== "breakeven"
                      ? (liveStats.actualResult === "win" ? "Win" : "Loss")
                      : (liveStats.rrPlanned > 0 ? "Planned" : "—")}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Actual RR</p>
                  <p className={cn("font-mono font-medium tabular", liveStats.rrActual > 0 ? "text-profit" : liveStats.rrActual < 0 ? "text-loss" : "text-muted-foreground")}>
                    {liveStats.rrActual !== 0 ? `${liveStats.rrActual.toFixed(2)}R` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">P&L</p>
                  <p className={cn("font-mono font-medium tabular", liveStats.actualPnL > 0 ? "text-profit" : liveStats.actualPnL < 0 ? "text-loss" : liveStats.plannedProfit + liveStats.plannedLoss > 0 ? "text-profit" : "text-loss")}>
                    {liveStats.actualPnL !== 0
                      ? `${liveStats.actualPnL >= 0 ? '+' : ''}$${liveStats.actualPnL.toFixed(2)}`
                      : liveStats.plannedProfit + liveStats.plannedLoss !== 0
                        ? `${liveStats.plannedProfit + liveStats.plannedLoss >= 0 ? '+' : ''}$${(liveStats.plannedProfit + liveStats.plannedLoss).toFixed(2)}`
                        : "—"}
                  </p>
                </div>
                <div className="md:col-span-2">
                  <p className="text-xs text-muted-foreground">Session</p>
                  <p className="font-medium">{formData.session || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Model</p>
                  <p className="font-medium">{formData.entryModel || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Setup Score</p>
                  <p className="font-medium">{setupScore} / {setupTotal}</p>
                </div>
              </div>
            </div>
          )}
        </form>

        {/* Live P&L preview */}
        {(Number(formData.exitPrice) > 0 || (liveStats.riskPoints > 0 && liveStats.rewardPoints > 0)) && (
          <div className="px-6 pb-6">
            <div className="rounded-lg border border-border bg-secondary/40 p-3">
              {liveStats.actualPnL !== 0 ? (
                <>
                  <p className="text-sm font-medium">
                    Actual P&L: <span className={liveStats.actualPnL > 0 ? 'text-profit' : liveStats.actualPnL < 0 ? 'text-loss' : 'text-muted-foreground'}>
                      {liveStats.actualPnL >= 0 ? '+' : ''}${liveStats.actualPnL.toFixed(2)}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-4 mt-2 text-xs text-muted-foreground">
                    {liveStats.rrActual !== 0 && <span>Actual RR: {liveStats.rrActual.toFixed(2)}R</span>}
                    {liveStats.actualResult && <span className="capitalize">{liveStats.actualResult}</span>}
                    {liveStats.riskAmount > 0 && <span>Risk: ${liveStats.riskAmount.toFixed(2)}</span>}
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">
                    Planned P&L: <span className={liveStats.plannedProfit + liveStats.plannedLoss > 0 ? 'text-profit' : liveStats.plannedProfit + liveStats.plannedLoss < 0 ? 'text-loss' : 'text-muted-foreground'}>
                      ${(liveStats.plannedProfit + liveStats.plannedLoss).toFixed(2)}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-4 mt-2 text-xs text-muted-foreground">
                    {liveStats.rrPlanned > 0 && <span>Planned RR: {liveStats.rrPlanned.toFixed(2)}R</span>}
                    {liveStats.riskAmount > 0 && <span>Risk: ${liveStats.riskAmount.toFixed(2)}</span>}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
