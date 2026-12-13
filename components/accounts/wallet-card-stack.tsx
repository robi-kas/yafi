"use client"

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import type { Account, Trade } from "@/context/dashboard-context"
import { getWinLossCounts, calculateWinRate } from "@/lib/trading-metrics"
import { formatMoney } from "@/components/kit"
import { Edit2, Trash2 } from "@/components/icons"
import { cn } from "@/lib/utils"

const THEMES = ["graphite", "ocean", "copper", "emerald"] as const
const TYPE_LABEL: Record<string, string> = { personal: "Personal", prop_firm: "Prop firm", demo: "Demo" }

interface AccountWithStats {
  account: Account
  deposit: number
  pnl: number
  currentBalance: number
  trades: number
  wins: number
  losses: number
  winRate: number
  theme: (typeof THEMES)[number]
  digits: string
}

function formatBalance(n: number): string {
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n < 0 ? `-$${abs}` : `$${abs}`
}

function cardTheme(a: Account, idx: number): (typeof THEMES)[number] {
  if (idx === 0 && a.type === "personal") return "emerald"
  if (a.type === "prop_firm") return idx % 2 === 0 ? "ocean" : "graphite"
  if (a.type === "demo") return "copper"
  return THEMES[idx % THEMES.length]
}

function maskedDigits(a: Account, idx: number): string {
  const raw = (a as any).brokerLogin ? String((a as any).brokerLogin) : a.id.replace(/[^0-9]/g, "")
  const tail = (raw || String(1000 + idx * 137)).slice(-4).padStart(4, "•")
  return `•••• ${tail}`
}

function useReelCounter() {
  const reelRef = useRef<HTMLSpanElement>(null)
  const liveRef = useRef<HTMLSpanElement>(null)
  const defsRef = useRef<SVGDefsElement>(null)
  const curRef = useRef("")
  const rafRef = useRef(0)
  const fidRef = useRef(0)

  const set = useCallback((text: string, animate: boolean) => {
    const reel = reelRef.current
    const live = liveRef.current
    const defs = defsRef.current
    if (!reel || !live || !defs) return
    if (text === curRef.current) return

    live.textContent = text
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animate = false
    }
    cancelAnimationFrame(rafRef.current)

    const NS = "http://www.w3.org/2000/svg"
    const cs = getComputedStyle(document.documentElement)
    const num = (v: string, fb: number) => {
      const n = parseFloat(cs.getPropertyValue(v))
      return Number.isFinite(n) ? n : fb
    }
    const place = (strip: HTMLElement, idx: number) => {
      strip.style.transform = `translateY(calc(var(--reel-cell) * -${idx}))`
    }

    const pd = curRef.current.replace(/\D/g, "")
    const nd = text.replace(/\D/g, "")
    let di = 0
    const moving: { strip: HTMLSpanElement; blur: SVGFEGaussianBlurElement; target: number; digit: number; dist: number; delay: number }[] = []
    curRef.current = text

    reel.replaceChildren()
    defs.replaceChildren()

    text.split("").forEach((ch) => {
      if (!/\d/.test(ch)) {
        const s = document.createElement("span")
        s.className = "t-reel-sym"
        s.textContent = ch
        reel.appendChild(s)
        return
      }
      const d = +ch
      const fromEnd = nd.length - 1 - di++
      const p = pd.charAt(pd.length - 1 - fromEnd)

      const col = document.createElement("span")
      col.className = "t-reel-col"
      const strip = document.createElement("span")
      strip.className = "t-reel-strip"
      for (let k = 0; k < 20; k++) {
        const digitEl = document.createElement("span")
        digitEl.className = "t-reel-digit"
        digitEl.textContent = String(k % 10)
        strip.appendChild(digitEl)
      }
      col.appendChild(strip)

      const f = document.createElementNS(NS, "filter")
      const id = `t-reel-blur-${fidRef.current++}`
      f.setAttribute("id", id)
      f.setAttribute("x", "-20%")
      f.setAttribute("y", "-50%")
      f.setAttribute("width", "140%")
      f.setAttribute("height", "200%")
      const g = document.createElementNS(NS, "feGaussianBlur")
      g.setAttribute("stdDeviation", "0 0")
      f.appendChild(g)
      defs.appendChild(f)

      let start = d
      let target = d
      let dist = 0
      if (animate && p !== ch) {
        const from = p === "" ? 0 : +p
        const fwd = (d - from + 10) % 10
        if (fwd <= 10 - fwd) {
          start = from
          target = from + fwd
          dist = fwd
        } else {
          start = from + 10
          target = from + fwd
          dist = 10 - fwd
        }
        moving.push({ strip, blur: g, target, digit: d, dist, delay: 0 })
      }
      strip.style.transition = "none"
      place(strip, start)
      // Store filter id on dataset so we can apply it cleanly after layout
      strip.dataset.fid = id
      reel.appendChild(col)
    })

    if (!moving.length) return
    void reel.offsetHeight
    const dur = num("--reel-dur", 327)
    const stag = num("--reel-stagger", 19)
    const blurAmt = num("--reel-spin-blur", 2)

    moving.forEach((m, idx) => {
      m.delay = idx * stag
      m.strip.style.filter = `url(#${m.strip.dataset.fid})`
      m.strip.style.transition = `transform var(--reel-dur) var(--reel-ease) ${m.delay}ms`
      place(m.strip, m.target)
    })

    const t0 = performance.now()
    const tick = (now: number) => {
      let done = true
      moving.forEach((m) => {
        const p = (now - t0 - m.delay) / dur
        if (p < 1) done = false
        const b = p <= 0 || p >= 1 ? 0 : blurAmt * Math.min(1, m.dist / 5) * Math.pow(1 - p, 3)
        m.blur.setAttribute("stdDeviation", `0 ${b.toFixed(2)}`)
      })
      if (!done) {
        rafRef.current = requestAnimationFrame(tick)
        return
      }
      moving.forEach((m) => {
        m.strip.style.filter = "none"
        m.strip.style.transition = "none"
        place(m.strip, m.digit)
      })
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [])

  useEffect(() => () => cancelAnimationFrame(rafRef.current), [])

  return { reelRef, liveRef, defsRef, set }
}

export function WalletCardStack({
  accounts,
  trades,
  selectedId,
  onSelectAccount,
  onEdit,
  onDelete,
  className,
}: {
  accounts: Account[]
  trades: Trade[]
  selectedId?: string | null
  onSelectAccount?: (account: Account) => void
  onEdit?: (account: Account) => void
  onDelete?: (account: Account) => void
  className?: string
}) {
  const detailsId = useId()
  const items: AccountWithStats[] = useMemo(() => {
    return accounts.map((account, idx) => {
      const accTrades = trades.filter(t => t.accountId === account.id)
      const pnl = accTrades.reduce((s, t) => s + (t.profitLoss || 0), 0)
      const { wins, losses } = getWinLossCounts(accTrades)
      const deposit = account.balance || 0
      return {
        account,
        deposit,
        pnl,
        currentBalance: deposit + pnl,
        trades: accTrades.length,
        wins,
        losses,
        winRate: calculateWinRate(wins, losses),
        theme: cardTheme(account, idx),
        digits: maskedDigits(account, idx),
      }
    })
  }, [accounts, trades])

  // Order array of indices; last element is front card (matching transitions.dev pattern)
  const [order, setOrder] = useState<number[]>(() =>
    items.length ? [...Array(items.length).keys()].reverse() : [],
  )
  const [open, setOpen] = useState(false)
  const [detailIdx, setDetailIdx] = useState(0)
  const [pressedIdx, setPressedIdx] = useState<number | null>(null)
  const [accPressed, setAccPressed] = useState(false)

  const swapRef = useRef<HTMLSpanElement>(null)
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const detailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasInitRef = useRef(false)

  const { reelRef, liveRef, defsRef, set: setBalance } = useReelCounter()

  // Keep order synced if accounts are added or deleted
  useEffect(() => {
    setOrder(prev => {
      const valid = prev.filter(i => i < items.length)
      const missing: number[] = []
      for (let i = 0; i < items.length; i++) if (!valid.includes(i)) missing.push(i)
      const next = [...missing.reverse(), ...valid]
      return next.length ? next : items.map((_, i) => i).reverse()
    })
  }, [items.length])

  // Sync external selectedId if passed
  useEffect(() => {
    if (!selectedId || !items.length) return
    const idx = items.findIndex(x => x.account.id === selectedId)
    if (idx >= 0) {
      setOrder(prev => {
        if (prev[prev.length - 1] === idx) return prev
        return prev.filter(x => x !== idx).concat(idx)
      })
    }
  }, [selectedId, items])

  const frontIdx = order.length ? order[order.length - 1] : 0
  const frontItem = items[frontIdx] ?? items[0]
  const detailItem = items[detailIdx] ?? frontItem

  // Initialize & update spinning balance when front account or its balance changes
  useEffect(() => {
    if (!frontItem) return
    setBalance(formatBalance(frontItem.currentBalance), hasInitRef.current)
    hasInitRef.current = true
  }, [frontItem?.account.id, frontItem?.currentBalance, setBalance])

  // Keep detail index valid when items shrink
  useEffect(() => {
    if (detailIdx >= items.length) setDetailIdx(0)
  }, [detailIdx, items.length])

  // Text swap animation when switching front account
  const swapName = useCallback((nextName: string) => {
    const el = swapRef.current
    if (!el) return
    if (el.textContent === nextName) return
    const cs = getComputedStyle(document.documentElement)
    const dur = parseFloat(cs.getPropertyValue("--text-swap-dur")) || 150
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current)
    el.classList.add("is-exit")
    swapTimerRef.current = setTimeout(() => {
      el.textContent = nextName
      el.classList.remove("is-exit")
      el.classList.add("is-enter-start")
      void el.offsetHeight
      el.classList.remove("is-enter-start")
    }, dur)
  }, [])

  useEffect(() => {
    if (frontItem) swapName(frontItem.account.name)
  }, [frontItem?.account.name, swapName])

  useEffect(() => () => {
    if (swapTimerRef.current) clearTimeout(swapTimerRef.current)
    if (detailTimerRef.current) clearTimeout(detailTimerRef.current)
  }, [])

  const selectCard = (i: number) => {
    const wasOpen = open
    setOrder(prev => prev.filter(x => x !== i).concat(i))
    if (wasOpen) setOpen(false)
    if (items[i]) {
      setBalance(formatBalance(items[i].currentBalance), true)
      swapName(items[i].account.name)
      onSelectAccount?.(items[i].account)
    }
    const cs = getComputedStyle(document.documentElement)
    const collapseMs = parseFloat(cs.getPropertyValue("--acc-collapse")) || 250
    if (detailTimerRef.current) clearTimeout(detailTimerRef.current)
    detailTimerRef.current = setTimeout(() => setDetailIdx(i), wasOpen ? collapseMs : 0)
  }

  // Touch press hold for --press-dur
  const handlePointerDown = (e: React.PointerEvent, idx: number | "acc") => {
    if (e.pointerType === "mouse") return
    const min = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--press-dur")) || 150
    const t0 = performance.now()
    if (idx === "acc") setAccPressed(true)
    else setPressedIdx(idx)
    const up = () => {
      window.removeEventListener("pointerup", up, true)
      window.removeEventListener("pointercancel", up, true)
      setTimeout(() => {
        if (idx === "acc") setAccPressed(false)
        else setPressedIdx(cur => (cur === idx ? null : cur))
      }, Math.max(0, min - (performance.now() - t0)))
    }
    window.addEventListener("pointerup", up, true)
    window.addEventListener("pointercancel", up, true)
  }

  if (!items.length) return null

  const stackCount = Math.max(0, items.length - 1)

  return (
    <div
      className={cn("wallet mx-auto", className)}
      data-open={open ? "true" : "false"}
      style={{ "--stack-count": stackCount } as React.CSSProperties}
    >
      <div className="wallet-head">
        <span className="wallet-balance">
          <span ref={reelRef} className="t-reel" aria-hidden="true" />
          <span ref={liveRef} className="sr-only" aria-live="polite" />
        </span>
        <p className="wallet-meta">
          Balance on <span ref={swapRef} className="t-text-swap">{frontItem?.account.name}</span>
        </p>
        <svg className="t-reel-defs" width="0" height="0" aria-hidden="true" focusable="false">
          <defs ref={defsRef} />
        </svg>
      </div>

      <div className="wallet-stack t-resize">
        {items.map((item, i) => {
          const pos = order.indexOf(i)
          const p = pos >= 0 ? pos : i
          const isFront = i === frontIdx
          return (
            <button
              key={item.account.id}
              type="button"
              onPointerDown={(e) => handlePointerDown(e, i)}
              onClick={() => {
                if (isFront) {
                  setDetailIdx(i)
                  setOpen(o => !o)
                } else {
                  selectCard(i)
                }
              }}
              aria-controls={detailsId}
              aria-expanded={isFront ? open : undefined}
              aria-label={
                isFront
                  ? `${item.account.name} card, ${open ? "hide" : "show"} details`
                  : `Select ${item.account.name} card`
              }
              className={cn(
                "w-card",
                `w-card--${item.theme}`,
                isFront && "is-front",
                pressedIdx === i && "is-pressed",
              )}
              style={{
                "--p": p,
                zIndex: p + 1,
              } as React.CSSProperties}
            >
              <span className="w-row">
                <span className="w-name">{item.account.name}</span>
                <span className="w-type">{TYPE_LABEL[item.account.type] || item.account.type}</span>
              </span>

              <span className="w-mid" aria-hidden="true">
                <span className="w-emv" />
                <svg className="w-nfc" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
                  <path d="M8.288 15.038a5.25 5.25 0 0 1 7.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 0 1 1.06 0Z" />
                </svg>
                {item.account.isLive && (
                  <span className="ml-auto rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-medium tracking-wide text-white/90">
                    LIVE
                  </span>
                )}
              </span>

              <span className="w-row w-row--end">
                <span className="w-num">
                  <span className="w-digits">{item.digits}</span>
                  <span className="w-holder">{item.account.broker || "Personal Broker"}</span>
                </span>
                <span className="w-brand">{item.account.currency || "USD"}</span>
              </span>
            </button>
          )
        })}
      </div>

      <div className="t-acc" data-open={open ? "true" : "false"}>
        <button
          type="button"
          className={cn("t-acc-head", accPressed && "is-pressed")}
          aria-expanded={open}
          aria-controls={detailsId}
          onPointerDown={(e) => handlePointerDown(e, "acc")}
          onClick={() => {
            setDetailIdx(frontIdx)
            setOpen(o => !o)
          }}
        >
          Account details
          <span className="t-acc-chevron">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M4.46967 6.46967C4.76256 6.17678 5.23744 6.17678 5.53033 6.46967L8 8.93934L10.4697 6.46967C10.7626 6.17678 11.2374 6.17678 11.5303 6.46967C11.8232 6.76256 11.8232 7.23744 11.5303 7.53033L8.53033 10.5303C8.23744 10.8232 7.76256 10.8232 7.46967 10.5303L4.46967 7.53033C4.17678 7.23744 4.17678 6.76256 4.46967 6.46967Z" />
            </svg>
          </span>
        </button>

        <div className="t-acc-panel" id={detailsId}>
          <div className="t-acc-panel-inner">
            <div className="d-row">
              <span className="d-label">Deposit</span>
              <span className="d-val font-mono">{formatMoney(detailItem.deposit)}</span>
            </div>
            <div className="d-row">
              <span className="d-label">Realized P&amp;L</span>
              <span className={cn("d-val font-mono", detailItem.pnl > 0 ? "text-profit" : detailItem.pnl < 0 ? "text-loss" : "")}>
                {formatMoney(detailItem.pnl, { sign: true })}
              </span>
            </div>
            <div className="d-row">
              <span className="d-label">Performance</span>
              <span className="d-val font-mono">
                {detailItem.trades} trades · {detailItem.trades ? `${detailItem.winRate.toFixed(0)}% WR` : "—"}
              </span>
            </div>
            <div className="d-row">
              <span className="d-label">Broker</span>
              <span className="d-val truncate max-w-[160px]">{detailItem.account.broker || "—"}</span>
            </div>
            {(onEdit || onDelete) && (
              <div className="d-row">
                <span className="d-label">Manage</span>
                <span className="flex items-center gap-2">
                  {onEdit && (
                    <button
                      type="button"
                      onClick={() => onEdit(detailItem.account)}
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-accent"
                    >
                      <Edit2 className="size-3" /> Edit
                    </button>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(detailItem.account)}
                      className="inline-flex items-center gap-1 rounded-md border border-loss/30 px-2 py-1 text-xs font-medium text-loss hover:bg-loss/10"
                    >
                      <Trash2 className="size-3" /> Delete
                    </button>
                  )}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
