"use client"

import React, { useRef, useState } from "react"
import { motion, useReducedMotion } from "framer-motion"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { useDashboard, type Trade } from "@/context/dashboard-context"
import { useCurrentUser } from "@/hooks/use-current-user"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Download, Loader2 } from "@/components/icons"
import type { EquityCurvePoint } from "@/lib/analytics"
import type { InsightsResponse } from "@/lib/ai-insights"
import { REPORT_RANGES, buildReportData, renderReportPdf, resolvePeriod, type ReportRange } from "@/lib/performance-report"

const CHART_W = 1000
const CHART_H = 380

const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))

async function fileToDataUrl(url: string): Promise<string | null> {
  try {
    const blob = await (await fetch(url)).blob()
    return await new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/** Rasterises a Recharts SVG to a PNG data URL (2x for a crisp print). */
async function svgToPng(svg: SVGSVGElement, width: number, height: number, scale = 2): Promise<string> {
  const ns = "http://www.w3.org/2000/svg"
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute("xmlns", ns)
  clone.setAttribute("width", String(width))
  clone.setAttribute("height", String(height))
  const style = document.createElementNS(ns, "style")
  style.textContent = "text{font-family:Helvetica,Arial,sans-serif}"
  clone.insertBefore(style, clone.firstChild)
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml;charset=utf-8" }))
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("Couldn't render the equity chart"))
      img.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = width * scale
    canvas.height = height * scale
    const ctx = canvas.getContext("2d")!
    ctx.fillStyle = "#141416" // card colour in the PDF
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/png")
  } finally {
    URL.revokeObjectURL(url)
  }
}

const compactMoney = (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${Math.round(v)}`)

/** Off-screen chart in fixed print colours (CSS variables don't survive rasterising). */
function PrintEquityChart({ data }: { data: EquityCurvePoint[] }) {
  const rising = data.length > 0 && data[data.length - 1].balance >= data[0].balance - data[0].profitLoss
  const color = rising ? "#4ade80" : "#f87171"
  return (
    <AreaChart width={CHART_W} height={CHART_H} data={data} margin={{ top: 20, right: 24, left: 12, bottom: 12 }}>
      <defs>
        <linearGradient id="report-equity" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.35} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <CartesianGrid stroke="#2a2a2e" vertical={false} />
      <XAxis dataKey="tradeNumber" tick={{ fill: "#96969e", fontSize: 14 }} stroke="#2a2a2e" tickLine={false} />
      <YAxis tick={{ fill: "#96969e", fontSize: 14 }} stroke="#2a2a2e" tickLine={false} width={70} tickFormatter={compactMoney} domain={["auto", "auto"]} />
      <Area type="monotone" dataKey="balance" stroke={color} strokeWidth={3} fill="url(#report-equity)" isAnimationActive={false} dot={false} />
    </AreaChart>
  )
}

export function ExportReportButton({ trades, totalDeposit }: { trades: Trade[]; totalDeposit: number }) {
  const { addNotification } = useDashboard()
  const user = useCurrentUser()
  const reduceMotion = useReducedMotion()
  const [range, setRange] = useState<ReportRange>("month")
  const [generating, setGenerating] = useState(false)
  const [chartData, setChartData] = useState<EquityCurvePoint[] | null>(null)
  const chartRef = useRef<HTMLDivElement>(null)

  const exportReport = async () => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      addNotification({ title: "Best viewed on desktop", message: "Your report will still download, but it's easier to read on a bigger screen.", type: "info" })
    }
    const period = resolvePeriod(range)
    const data = buildReportData(trades, period, totalDeposit)
    if (data.metrics.totalTrades === 0) {
      addNotification({ title: "Nothing to report", message: `No closed trades in ${period.label.toLowerCase()}.`, type: "warning" })
      return
    }

    setGenerating(true)
    try {
      // Render the period's equity chart off-screen, then rasterise it.
      let equityChart = null
      if (data.equity.length > 1) {
        setChartData(data.equity)
        await nextFrame()
        const svg = chartRef.current?.querySelector("svg")
        if (svg) equityChart = { dataUrl: await svgToPng(svg, CHART_W, CHART_H), width: CHART_W, height: CHART_H }
      }

      const [logo, ai] = await Promise.all([
        fileToDataUrl("/logo-mark.png"),
        fetch("/api/ai/insights")
          .then(r => (r.ok ? (r.json() as Promise<InsightsResponse>) : null))
          .catch(() => null),
      ])

      const doc = await renderReportPdf(data, {
        email: user?.email,
        logo,
        equityChart,
        ai: ai?.insights ? { recommendations: ai.insights.recommendations, generatedAt: ai.generatedAt, tradeCount: ai.tradeCount } : null,
      })
      const slug = period.label.toLowerCase().replace(/\s+/g, "-")
      doc.save(`YAFI-report-${slug}-${new Date().toISOString().slice(0, 10)}.pdf`)
      addNotification({ title: "Report ready", message: `Your ${period.label.toLowerCase()} report was downloaded.`, type: "success" })
    } catch (err: any) {
      console.error("Report export failed:", err)
      addNotification({ title: "Report not created", message: err?.message || "Something went wrong building the PDF.", type: "error" })
    } finally {
      setChartData(null)
      setGenerating(false)
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Select value={range} onValueChange={v => setRange(v as ReportRange)} disabled={generating}>
        <SelectTrigger className="h-9 w-[140px]" aria-label="Report period">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {REPORT_RANGES.map(r => (
            <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <motion.div
        whileHover={reduceMotion || generating ? undefined : { scale: 1.03 }}
        whileTap={reduceMotion || generating ? undefined : { scale: 0.94 }}
        transition={{ type: "spring", stiffness: 500, damping: 25 }}
      >
        <Button onClick={exportReport} disabled={generating} className="h-9">
          {generating ? <Loader2 className="animate-spin" /> : (
            <motion.span
              key={String(generating)}
              initial={reduceMotion ? false : { y: -4, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              className="inline-flex"
            >
              <Download />
            </motion.span>
          )}
          {generating ? "Generating…" : "Export PDF"}
        </Button>
      </motion.div>

      {chartData && (
        <div ref={chartRef} aria-hidden style={{ position: "fixed", left: -10000, top: 0, width: CHART_W, height: CHART_H, pointerEvents: "none" }}>
          <PrintEquityChart data={chartData} />
        </div>
      )}
    </div>
  )
}
