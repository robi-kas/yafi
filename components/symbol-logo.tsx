"use client"

import React, { useMemo, useState } from "react"
import { resolveSymbolLogo } from "@/lib/symbol-icons"
import { cn } from "@/lib/utils"

type Size = "xs" | "sm" | "md" | "lg"

const BOX_SIZE: Record<Size, string> = {
  xs: "size-5",
  sm: "size-6",
  md: "size-7",
  lg: "size-8",
}

const CIRCLE_SIZE: Record<Size, string> = {
  xs: "size-[13px]",
  sm: "size-4",
  md: "size-[18px]",
  lg: "size-5",
}

const SINGLE_SIZE: Record<Size, string> = {
  xs: "size-4",
  sm: "size-5",
  md: "size-6",
  lg: "size-7",
}

const MONO_TEXT: Record<Size, string> = {
  xs: "text-[9px]",
  sm: "text-[10px]",
  md: "text-[11px]",
  lg: "text-xs",
}

interface SymbolLogoProps {
  symbol?: string | null
  size?: Size
  className?: string
  /** Ring colour around the overlapping front circle; should match the surface behind it. */
  ringClassName?: string
}

/**
 * TradingView-style circular symbol logo: overlapping base (bottom-left, front)
 * and quote (top-right, back) circles for pairs, a single circle for indices/stocks,
 * and a monogram circle fallback when offline or unmapped.
 */
export function SymbolLogo({
  symbol,
  size = "sm",
  className,
  ringClassName = "ring-card",
}: SymbolLogoProps) {
  const spec = useMemo(() => resolveSymbolLogo(symbol), [symbol])
  const [failedSrcs, setFailedSrcs] = useState<Record<string, true>>({})

  const markFailed = (src: string) => {
    setFailedSrcs(prev => (prev[src] ? prev : { ...prev, [src]: true }))
  }

  const validIcons = spec.icons.filter(i => !failedSrcs[i.src])

  if (spec.kind === "pair" && validIcons.length === 2) {
    const [base, quote] = validIcons
    return (
      <span
        className={cn("relative inline-block shrink-0 select-none align-middle", BOX_SIZE[size], className)}
        aria-hidden="true"
      >
        <img
          src={quote.src}
          alt={quote.alt}
          loading="lazy"
          decoding="async"
          onError={() => markFailed(quote.src)}
          className={cn(
            "absolute right-0 top-0 rounded-full bg-secondary object-cover",
            CIRCLE_SIZE[size],
          )}
        />
        <img
          src={base.src}
          alt={base.alt}
          loading="lazy"
          decoding="async"
          onError={() => markFailed(base.src)}
          className={cn(
            "absolute bottom-0 left-0 z-10 rounded-full bg-secondary object-cover ring-[1.5px]",
            CIRCLE_SIZE[size],
            ringClassName,
          )}
        />
      </span>
    )
  }

  if (validIcons.length >= 1) {
    const icon = validIcons[0]
    return (
      <span
        className={cn("inline-flex shrink-0 items-center justify-center select-none align-middle", BOX_SIZE[size], className)}
        aria-hidden="true"
      >
        <img
          src={icon.src}
          alt={icon.alt}
          loading="lazy"
          decoding="async"
          onError={() => markFailed(icon.src)}
          className={cn("rounded-full bg-secondary object-cover", SINGLE_SIZE[size])}
        />
      </span>
    )
  }

  const monogram = (symbol || "?").replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "?"
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-secondary font-mono font-semibold text-muted-foreground select-none align-middle",
        SINGLE_SIZE[size],
        MONO_TEXT[size],
        className,
      )}
      aria-hidden="true"
    >
      {monogram}
    </span>
  )
}

export function SymbolWithLogo({
  symbol,
  size = "sm",
  className,
  labelClassName,
  ringClassName,
}: {
  symbol: string
  size?: Size
  className?: string
  labelClassName?: string
  ringClassName?: string
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <SymbolLogo symbol={symbol} size={size} ringClassName={ringClassName} />
      <span className={cn("truncate", labelClassName)}>{symbol}</span>
    </span>
  )
}
