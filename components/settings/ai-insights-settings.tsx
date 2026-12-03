"use client"

import React, { useEffect, useState } from "react"
import { useDashboard } from "@/context/dashboard-context"
import { Panel, PanelHeader, PanelBody } from "@/components/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sparkles, Eye, EyeOff, ExternalLink, Trash2, CheckCircle2, AlertCircle, Loader2, Zap } from "@/components/icons"
import { cn } from "@/lib/utils"

interface KeyStatus {
  configured: boolean
  hint: string | null
  encryptionReady: boolean
}

async function keyApi(method: "GET" | "PUT" | "POST" | "DELETE", body?: object) {
  const res = await fetch("/api/ai/key", {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({ error: `Unexpected server response (${res.status}).` }))
  if (!res.ok) throw new Error(data.error || "Request failed")
  return data
}

export function AiInsightsSettings() {
  const { addNotification } = useDashboard() as any
  const [status, setStatus] = useState<KeyStatus | null>(null)
  const [keyInput, setKeyInput] = useState("")
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState<"save" | "test" | "remove" | null>(null)
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    keyApi("GET").then(setStatus).catch(() => setStatus({ configured: false, hint: null, encryptionReady: true }))
  }, [])

  const save = async () => {
    setBusy("save")
    setTest(null)
    try {
      setStatus(await keyApi("PUT", { apiKey: keyInput }))
      setKeyInput("")
      setShow(false)
      addNotification?.({ title: "Groq key saved", message: "AI insights are ready on the AI Insights page.", type: "success" })
    } catch (err: any) {
      addNotification?.({ title: "Key not saved", message: err.message, type: "error" })
    } finally {
      setBusy(null)
    }
  }

  const testConnection = async () => {
    setBusy("test")
    setTest(null)
    try {
      // Tests the key being typed, or the saved key when the field is empty.
      const r = await keyApi("POST", { action: "test", ...(keyInput.trim() ? { apiKey: keyInput } : {}) })
      setTest(
        r.ok
          ? {
              ok: true,
              text: r.primaryModel
                ? "Connected. Llama 3.3 70B is available on your plan."
                : "Connected. Your plan doesn’t include Llama 3.3 70B, so insights will use Llama 3.1 8B.",
            }
          : { ok: false, text: r.error },
      )
    } catch (err: any) {
      setTest({ ok: false, text: err.message })
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    if (!window.confirm("Remove your Groq API key? AI insights stop working until you add one again.")) return
    setBusy("remove")
    setTest(null)
    try {
      setStatus(await keyApi("DELETE"))
      addNotification?.({ title: "Groq key removed", message: "Your key was deleted from YAFI.", type: "success" })
    } catch (err: any) {
      addNotification?.({ title: "Key not removed", message: err.message, type: "error" })
    } finally {
      setBusy(null)
    }
  }

  const typed = keyInput.trim().length > 0

  return (
    <Panel>
      <PanelHeader
        title="AI Insights"
        description="Use your own Groq API key to generate AI insights"
        icon={Sparkles}
        actions={
          <Button variant="outline" size="sm" asChild>
            <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Get a key
            </a>
          </Button>
        }
      />
      <PanelBody className="space-y-4">
        {status && !status.encryptionReady && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/5 p-3 text-xs">
            <AlertCircle className="mt-px size-4 shrink-0 text-warning" />
            Saving API keys isn’t available yet: the server’s encryption secret hasn’t been set up.
          </div>
        )}

        <div className="flex items-center gap-2 text-sm">
          {status?.configured ? (
            <>
              <CheckCircle2 className="size-4 text-profit" />
              <span>
                Key saved <span className="font-mono text-muted-foreground">••••{status.hint}</span>
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">{status ? "No key saved yet." : "Loading…"}</span>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="groq-key">{status?.configured ? "Replace key" : "Groq API key"}</Label>
          <div className="relative">
            <Input
              id="groq-key"
              type={show ? "text" : "password"}
              value={keyInput}
              onChange={e => setKeyInput(e.target.value)}
              placeholder={status?.configured ? "Paste a new key to replace the saved one" : "gsk_…"}
              autoComplete="off"
              spellCheck={false}
              className="pr-10 font-mono"
            />
            <button
              type="button"
              onClick={() => setShow(s => !s)}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
              aria-label={show ? "Hide key" : "Show key"}
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            Free at{" "}
            <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer" className="text-brand underline-offset-2 hover:underline">
              console.groq.com
            </a>{" "}
            → API Keys. It’s stored encrypted and never shown again after saving. Only aggregated stats (no notes or account details) are sent to Groq.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={!typed || !!busy || status?.encryptionReady === false}>
            {busy === "save" && <Loader2 className="animate-spin" />}
            {status?.configured ? "Save new key" : "Save key"}
          </Button>
          <Button variant="outline" onClick={testConnection} disabled={(!typed && !status?.configured) || !!busy}>
            {busy === "test" ? <Loader2 className="animate-spin" /> : <Zap />}
            Test connection
          </Button>
          {status?.configured && (
            <Button variant="outline" className="text-loss hover:text-loss" onClick={remove} disabled={!!busy}>
              {busy === "remove" ? <Loader2 className="animate-spin" /> : <Trash2 />}
              Remove key
            </Button>
          )}
        </div>

        {test && (
          <p role="status" className={cn("flex items-start gap-2 text-sm", test.ok ? "text-profit" : "text-loss")}>
            {test.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <AlertCircle className="mt-0.5 size-4 shrink-0" />}
            {test.text}
          </p>
        )}
      </PanelBody>
    </Panel>
  )
}
