"use client"

import React, { useCallback, useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

const DEFAULT_STOPS = ["Off", "Low", "Medium", "High", "Max"]

export interface MagneticSliderProps {
  stops?: readonly string[]
  /** 0-based active index; pass -1 for unset (rests cleanly at start until interacted with). */
  value?: number
  defaultIndex?: number
  onValueChange?: (index: number) => void
  ariaLabel?: string
  className?: string
  fillColor?: string
}

/**
 * Magnetic slider adapted from transitions.dev (p38).
 * While held, the thumb tracks the pointer with zero lag; on release, thumb
 * and clipped fill spring to the nearest stop with a subtle magnetic overshoot.
 */
export function MagneticSlider({
  stops = DEFAULT_STOPS,
  value,
  defaultIndex = 0,
  onValueChange,
  ariaLabel = "Level",
  className,
  fillColor,
}: MagneticSliderProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [internalIndex, setInternalIndex] = useState(defaultIndex)
  const dragging = useRef(false)
  const snapTimer = useRef<number | null>(null)
  const last = Math.max(1, stops.length - 1)

  const controlled = value !== undefined
  const activeIndex = controlled ? value : internalIndex
  const isUnset = activeIndex < 0
  const clampedIndex = Math.max(0, Math.min(last, isUnset ? 0 : activeIndex))

  const px = (name: string) => {
    const el = ref.current
    if (!el) return 0
    return parseFloat(getComputedStyle(el).getPropertyValue(name)) || 0
  }

  const travel = () => {
    const el = ref.current
    if (!el) return 0
    return Math.max(1, el.getBoundingClientRect().width - px("--mslider-thumb") - px("--mslider-inset") * 2)
  }

  // One writer for both layers: the fill is cut to the thumb's centre so the colour always ends under it.
  const paint = useCallback((ratio: number, unset = false) => {
    const el = ref.current
    if (!el) return
    const w = el.getBoundingClientRect().width
    if (w <= 0) return
    const x = travel() * ratio
    const centre = px("--mslider-inset") + x + px("--mslider-thumb") / 2
    el.style.setProperty("--x", x.toFixed(2) + "px")
    el.style.setProperty("--cut", (unset ? 100 : 100 - (centre / w) * 100).toFixed(2) + "%")
    el.classList.toggle("is-min", unset || ratio <= 0.0005)
    el.classList.toggle("is-unset", unset)
  }, [])

  const ratioFrom = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    const x = e.clientX - r.left - px("--mslider-inset") - px("--mslider-thumb") / 2
    return Math.max(0, Math.min(1, x / travel()))
  }

  const commitIndex = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(last, nextIndex))
    if (!controlled) setInternalIndex(clamped)
    onValueChange?.(clamped)
  }

  useEffect(() => {
    if (!dragging.current) {
      paint(clampedIndex / last, isUnset)
    }
  }, [clampedIndex, isUnset, last, paint])

  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      if (!dragging.current) paint(clampedIndex / last, isUnset)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      if (snapTimer.current) window.clearTimeout(snapTimer.current)
    }
  }, [clampedIndex, isUnset, last, paint])

  const triggerSnap = () => {
    const el = ref.current
    if (!el) return
    if (snapTimer.current) window.clearTimeout(snapTimer.current)
    el.classList.add("is-snapping")
    const dur =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mslider-snap")) || 380
    snapTimer.current = window.setTimeout(() => el.classList.remove("is-snapping"), dur + 40)
  }

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return
    const el = ref.current
    if (!el) return
    dragging.current = true
    try {
      el.setPointerCapture(e.pointerId)
    } catch {}
    if (snapTimer.current) window.clearTimeout(snapTimer.current)
    el.classList.remove("is-snapping")
    el.classList.add("is-grabbed")
    paint(ratioFrom(e), false)
  }

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) paint(ratioFrom(e), false)
  }

  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    const el = ref.current
    dragging.current = false
    el?.classList.remove("is-grabbed")
    const nextIdx = Math.round(ratioFrom(e) * last)
    triggerSnap()
    paint(nextIdx / last, false)
    commitIndex(nextIdx)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null
    const base = isUnset ? 0 : clampedIndex
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = isUnset ? 0 : Math.min(last, base + 1)
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = isUnset ? 0 : Math.max(0, base - 1)
    else if (e.key === "Home") next = 0
    else if (e.key === "End") next = last
    if (next === null) return
    e.preventDefault()
    triggerSnap()
    commitIndex(next)
  }

  const dots = Array.from({ length: stops.length }, (_, i) => (
    <span key={i} className="t-mslider-dot" />
  ))

  return (
    <div
      ref={ref}
      className={cn("t-mslider", isUnset && "is-unset", className)}
      style={fillColor ? ({ "--mslider-fill": fillColor } as React.CSSProperties) : undefined}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={1}
      aria-valuemax={stops.length}
      aria-valuenow={isUnset ? undefined : clampedIndex + 1}
      aria-valuetext={isUnset ? "Not set" : stops[clampedIndex]}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={handleKeyDown}
    >
      <div className="t-mslider-track">
        <span className="t-mslider-dots" aria-hidden="true">
          {dots}
        </span>
        <span className="t-mslider-fill" />
        <span className="t-mslider-dots--on" aria-hidden="true">
          <span className="t-mslider-dots">{dots}</span>
        </span>
      </div>
      <span className="t-mslider-thumb" />
    </div>
  )
}
