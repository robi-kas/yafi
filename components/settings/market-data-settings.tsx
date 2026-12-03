"use client"

import React, { useEffect, useState } from "react"
import { useDashboard } from "@/context/dashboard-context"
import { Panel, PanelHeader, PanelBody } from "@/components/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { CandlestickChart, Eye, EyeOff, ExternalLink, Trash2, CheckCircle2, AlertCircle, Loader2, Zap } from "@/components/icons"
import { cn } from "@/lib/utils"

type Provider = "twelvedata" | "alphavantage"
interface KeyStatus { configured: boolean; hint: string | null }
type Status = Record<Provider, KeyStatus> & { encryptionReady: boolean }

const PROVIDERS: { id: Provider; name: string; url: string; linkLabel: string; blurb: string; placeholder: string }[] = [
  {
    id: "twelvedata",
    name: "Twelve Data",
    url: "https://twelvedata.com/register",
    linkLabel: "twelvedata.com",
    blurb: "Recommended. The free key includes intraday candles (M15–H4) for forex, crypto and US stocks: 800 requests a day.",
    placeholder: "Your Twelve Data API key",
  },
  {
    id: "alphavantage",
    name: "Alpha Vantage",
    url: "https://www.alphavantage.co/support/#api-key",
    linkLabel: "alphavantage.co",
    blurb: "Free keys give daily (D1) candles for forex, crypto and stocks; intraday needs a premium key. 25 requests a day.",
    placeholder: "Your Alpha Vantage API key",
  },
]

async function api(method: "GET" | "PUT" | "POST" | "DELETE", body?: object, query = "") {
  const res = await fetch(`/api/market-data/key${query}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
  const data = await res.json().catch(() => ({ error: `Unexpected server response (${res.status}).` }))
  if (!res.ok) throw new Error(data.error || "Request failed")
  return data
}

function ProviderKey({ p, status, onStatus }: { p: (typeof PROVIDERS)[number]; status: Status | null; onStatus: (s: Status) => void }) {
  const { addNotification } = useDashboard()
  const [value, setValue] = useState("")
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null)
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null)
  const s = status?.[p.id]
  const typed = value.trim().length > 0

  const run = async (kind: "save" | "test" | "remove") => {
    if (kind === "remove" && !window.confirm(`Remove your ${p.name} key? Cached prices stay, but new data can't be fetched with it.`)) return
    setBusy(kind)
    setTest(null)
    try {
      if (kind === "save") {
        onStatus(await api("PUT", { provider: p.id, apiKey: value }))
        setValue("")
        setShow(false)
        addNotification({ title: `${p.name} key saved`, message: "Backtesting is ready.", type: "success" })
      } else if (kind === "test") {
        const r = await api("POST", { action: "test", provider: p.id, ...(typed ? { apiKey: value } : {}) })
        setTest(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error })
      } else {
        onStatus(await api("DELETE", undefined, `?provider=${p.id}`))
        addNotification({ title: `${p.name} key removed`, message: "The key was deleted from YAFI.", type: "success" })
      }
    } catch (err: any) {
      if (kind === "test") setTest({ ok: false, text: err.message })
      else addNotification({ title: "Something went wrong", message: err.message, type: "error" })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-3 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{p.name}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{p.blurb}</p>
        </div>
        <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand underline-offset-2 hover:underline">
          Get a free key <ExternalLink className="size-3" />
        </a>
      </div>

      <div className="flex items-center gap-2 text-sm">
        {s?.configured ? (
          <><CheckCircle2 className="size-4 text-profit" /> Key saved <span className="font-mono text-muted-foreground">••••{s.hint}</span></>
        ) : (
          <span className="text-muted-foreground">{status ? "No key saved yet." : "Loading…"}</span>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`key-${p.id}`} className="sr-only">{p.name} API key</Label>
        <div className="relative">
          <Input
            id={`key-${p.id}`}
            type={show ? "text" : "password"}
            value={value}
            onChange={e => setValue(e.target.value)}
            placeholder={s?.configured ? "Paste a new key to replace the saved one" : p.placeholder}
            autoComplete="off"
            spellCheck={false}
            className="pr-10 font-mono"
          />
          <button type="button" onClick={() => setShow(v => !v)} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground" aria-label={show ? "Hide key" : "Show key"}>
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => run("save")} disabled={!typed || !!busy || status?.encryptionReady === false}>
          {busy === "save" && <Loader2 className="animate-spin" />}
          {s?.configured ? "Save new key" : "Save key"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => run("test")} disabled={(!typed && !s?.configured) || !!busy}>
          {busy === "test" ? <Loader2 className="animate-spin" /> : <Zap />} Test connection
        </Button>
        {s?.configured && (
          <Button size="sm" variant="outline" className="text-loss hover:text-loss" onClick={() => run("remove")} disabled={!!busy}>
            {busy === "remove" ? <Loader2 className="animate-spin" /> : <Trash2 />} Remove key
          </Button>
        )}
      </div>

      {test && (
        <p role="status" className={cn("flex items-start gap-2 text-sm", test.ok ? "text-profit" : "text-loss")}>
          {test.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <AlertCircle className="mt-0.5 size-4 shrink-0" />}
          {test.text}
        </p>
      )}
    </div>
  )
}

export function MarketDataSettings() {
  const [status, setStatus] = useState<Status | null>(null)
  useEffect(() => {
    api("GET").then(setStatus).catch(() => setStatus({ twelvedata: { configured: false, hint: null }, alphavantage: { configured: false, hint: null }, encryptionReady: true }))
  }, [])

  return (
    <Panel>
      <PanelHeader title="Market Data" description="Price data for backtesting, with your own free API key" icon={CandlestickChart} />
      <PanelBody className="space-y-4">
        {status && !status.encryptionReady && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/5 p-3 text-xs">
            <AlertCircle className="mt-px size-4 shrink-0 text-warning" />
            Saving API keys isn’t available yet: the server’s encryption secret hasn’t been set up.
          </div>
        )}
        <div className="divide-y divide-border">
          {PROVIDERS.map(p => <ProviderKey key={p.id} p={p} status={status} onStatus={setStatus} />)}
        </div>
        <p className="text-xs text-muted-foreground">
          Keys are stored encrypted and never shown again after saving. Prices you fetch are cached in your account, so the same symbol and timeframe is never downloaded twice.
          With both keys saved, Twelve Data is used first.
        </p>
      </PanelBody>
    </Panel>
  )
}
