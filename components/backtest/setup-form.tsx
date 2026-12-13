"use client"

import React, { useState } from "react"
import { Panel, PanelBody } from "@/components/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ChevronDown, Play, Loader2, Info } from "@/components/icons"
import { SESSION_FILTERS, SESSION_LABELS, TIMEFRAMES, type BacktestConfig } from "@/lib/backtest/config"
import { resolveSymbol } from "@/lib/market-data/symbols"
import { cn } from "@/lib/utils"
import { SymbolWithLogo } from "@/components/symbol-logo"

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri"]

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-border pt-4 first:border-0 first:pt-0">
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  )
}

function Field({ label, hint, children, className }: { label: string; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-xs">{label}</Label>
      {children}
      {hint && <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  )
}

function Num({ value, onChange, step = "any", min = 0, suffix, disabled, ariaLabel }: { value: number; onChange: (n: number) => void; step?: string; min?: number; suffix?: string; disabled?: boolean; ariaLabel?: string }) {
  return (
    <div className="relative">
      <Input
        type="number"
        inputMode="decimal"
        value={Number.isFinite(value) ? value : ""}
        step={step}
        min={min}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={e => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
        className={cn("h-9 font-mono", suffix && "pr-12")}
      />
      {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">{suffix}</span>}
    </div>
  )
}

function Pick<T extends string>({ value, onChange, options, disabled, ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; disabled?: boolean; ariaLabel?: string }) {
  return (
    <Select value={value} onValueChange={v => onChange(v as T)} disabled={disabled}>
      <SelectTrigger className="h-9 w-full" aria-label={ariaLabel}><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

function SymbolPicker({ value, onChange, suggestions, disabled }: { value: string; onChange: (s: string) => void; suggestions: string[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const typed = query.trim().toUpperCase().replace(/[^A-Z0-9./-]/g, "")
  const common = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "BTCUSD", "NAS100", "US30", "AAPL"].filter(s => !suggestions.includes(s))
  const choose = (s: string) => {
    onChange(s)
    setQuery("")
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} disabled={disabled} className="h-9 w-full justify-between font-mono">
          {value ? <SymbolWithLogo symbol={value} size="xs" ringClassName="ring-background" /> : "Pick a symbol"}
          <ChevronDown className="size-4 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[220px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search or type a symbol…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>{typed ? null : "No symbols"}</CommandEmpty>
            {typed && !suggestions.includes(typed) && !common.includes(typed) && (
              <CommandGroup heading="Use">
                <CommandItem value={`use-${typed}`} onSelect={() => choose(typed)} className="font-mono">
                  <SymbolWithLogo symbol={typed} size="xs" ringClassName="ring-popover" />
                </CommandItem>
              </CommandGroup>
            )}
            {suggestions.length > 0 && (
              <CommandGroup heading="Your most traded">
                {suggestions.map(s => (
                  <CommandItem key={s} value={s} onSelect={() => choose(s)} className="font-mono">
                    <SymbolWithLogo symbol={s} size="xs" ringClassName="ring-popover" />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Popular">
              {common.map(s => (
                <CommandItem key={s} value={s} onSelect={() => choose(s)} className="font-mono">
                  <SymbolWithLogo symbol={s} size="xs" ringClassName="ring-popover" />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export interface SavedSetup { id: string; name: string; config: BacktestConfig; updatedAt: string }

export function SetupForm({
  value, onChange, symbols, running, onRun, setups, onLoadSetup, onSaveSetup, savingSetup,
}: {
  value: BacktestConfig
  onChange: (c: BacktestConfig) => void
  symbols: string[]
  running: boolean
  onRun: () => void
  setups: SavedSetup[]
  onLoadSetup: (s: SavedSetup) => void
  onSaveSetup: () => void
  savingSetup: boolean
}) {
  const set = <K extends keyof BacktestConfig>(k: K, v: BacktestConfig[K]) => onChange({ ...value, [k]: v })
  const spec = resolveSymbol(value.symbol || "EURUSD")
  const pips = `pips (1 pip = ${spec.pipLabel})`
  const intraday = value.timeframe !== "D1"

  return (
    <Panel>
      <PanelBody className="space-y-4">
        {/* Saved setups */}
        <div className="flex gap-2">
          <Select value="" onValueChange={id => { const s = setups.find(x => x.id === id); if (s) onLoadSetup(s) }} disabled={!setups.length || running}>
            <SelectTrigger className="h-9 flex-1" aria-label="Load a saved setup">
              <SelectValue placeholder={setups.length ? "Load setup…" : "No saved setups"} />
            </SelectTrigger>
            <SelectContent>
              {setups.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" className="h-9" onClick={onSaveSetup} disabled={savingSetup || running || !value.name.trim()} title={value.name.trim() ? "Save this setup" : "Name the strategy to save it"}>
            {savingSetup && <Loader2 className="animate-spin" />} Save setup
          </Button>
        </div>

        <Section title="Basic setup">
          <Field label="Strategy name">
            <Input value={value.name} onChange={e => set("name", e.target.value)} placeholder="e.g. London breakout" className="h-9" maxLength={80} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Symbol" className="col-span-2 sm:col-span-1">
              <SymbolPicker value={value.symbol} onChange={s => set("symbol", s)} suggestions={symbols} disabled={running} />
            </Field>
            <Field label="Timeframe" className="col-span-2 sm:col-span-1">
              <Pick value={value.timeframe} onChange={v => set("timeframe", v)} options={TIMEFRAMES.map(t => ({ value: t, label: t }))} ariaLabel="Timeframe" />
            </Field>
          </div>
          {spec.proxyNote && <p className="flex gap-1.5 text-[11px] text-muted-foreground"><Info className="mt-px size-3.5 shrink-0" />{spec.proxyNote}</p>}
          <Field label="Date range">
            <div className="grid grid-cols-5 gap-1 rounded-lg bg-secondary p-1">
              {(["3M", "6M", "1Y", "2Y", "custom"] as const).map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => set("range", { ...value.range, preset: p })}
                  className={cn("rounded-md py-1.5 text-xs font-medium transition-colors", value.range.preset === p ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {p === "custom" ? "Custom" : p}
                </button>
              ))}
            </div>
            {value.range.preset === "custom" && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Input type="date" aria-label="Start date" value={value.range.from ?? ""} max={value.range.to} onChange={e => set("range", { ...value.range, from: e.target.value })} className="h-9" />
                <Input type="date" aria-label="End date" value={value.range.to ?? ""} min={value.range.from} onChange={e => set("range", { ...value.range, to: e.target.value })} className="h-9" />
              </div>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starting balance"><Num value={value.startingBalance} onChange={n => set("startingBalance", n)} suffix="USD" ariaLabel="Starting balance" /></Field>
            <Field label="Risk per trade"><Num value={value.riskPct} onChange={n => set("riskPct", n)} step="0.1" suffix="%" ariaLabel="Risk per trade" /></Field>
          </div>
        </Section>

        <Section title="Entry conditions">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Direction">
              <Pick value={value.direction} onChange={v => set("direction", v)} options={[{ value: "both", label: "Both" }, { value: "buy", label: "Buy only" }, { value: "sell", label: "Sell only" }]} ariaLabel="Direction" />
            </Field>
            <Field label="Session">
              <Pick value={value.session} onChange={v => set("session", v)} disabled={!intraday} options={SESSION_FILTERS.map(s => ({ value: s, label: SESSION_LABELS[s] }))} ariaLabel="Session" />
            </Field>
          </div>
          <Field label="Days">
            <div className="flex flex-wrap gap-3">
              {DAY_LABELS.map((d, i) => {
                const day = i + 1
                const on = value.days.includes(day)
                return (
                  <label key={d} className="flex cursor-pointer items-center gap-1.5 text-xs">
                    <Checkbox checked={on} onCheckedChange={c => set("days", c ? [...value.days, day].sort() : value.days.filter(x => x !== day))} />
                    {d}
                  </label>
                )
              })}
            </div>
          </Field>
          <Field
            label="Entry type"
            hint={
              value.entryType === "open" ? "Enters at each eligible candle’s open. With Both, direction follows the previous candle’s colour."
                : value.entryType === "breakout" ? "Enters when price breaks the previous candle’s high (buy) or low (sell)."
                  : "After a strong trend candle (body ≥ 60% of range), enters on a 50% retrace during the next candle."
            }
          >
            <Pick value={value.entryType} onChange={v => set("entryType", v)} options={[{ value: "breakout", label: "Breakout" }, { value: "pullback", label: "Pullback" }, { value: "open", label: "Market open" }]} ariaLabel="Entry type" />
          </Field>
        </Section>

        <Section title="Risk management">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Stop loss">
              <Pick value={value.stopLoss.mode} onChange={m => set("stopLoss", { mode: m, value: m === "atr" ? 1.5 : 20 })} options={[{ value: "atr", label: "ATR multiple" }, { value: "pips", label: "Fixed pips" }]} ariaLabel="Stop loss type" />
            </Field>
            <Field label={value.stopLoss.mode === "atr" ? "× ATR(14)" : "Pips"}>
              <Num value={value.stopLoss.value} onChange={n => set("stopLoss", { ...value.stopLoss, value: n })} step="0.1" ariaLabel="Stop loss value" />
            </Field>
            <Field label="Take profit">
              <Pick value={value.takeProfit.mode} onChange={m => set("takeProfit", { mode: m, value: m === "rr" ? 2 : 40 })} options={[{ value: "rr", label: "Risk:reward" }, { value: "pips", label: "Fixed pips" }]} ariaLabel="Take profit type" />
            </Field>
            <Field label={value.takeProfit.mode === "rr" ? "R multiple (e.g. 2 = 2:1)" : "Pips"}>
              <Num value={value.takeProfit.value} onChange={n => set("takeProfit", { ...value.takeProfit, value: n })} step="0.1" ariaLabel="Take profit value" />
            </Field>
            <Field label="Max trades / day">
              <Pick value={String(value.maxTradesPerDay)} onChange={v => set("maxTradesPerDay", Number(v))} options={[{ value: "0", label: "Unlimited" }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }]} ariaLabel="Max trades per day" />
            </Field>
            <Field label="Max daily loss"><Num value={value.maxDailyLossPct} onChange={n => set("maxDailyLossPct", n)} step="0.5" suffix="%" ariaLabel="Max daily loss percent" /></Field>
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="trailing" className="text-xs">Trailing stop</Label>
            <Switch id="trailing" checked={value.trailing.enabled} onCheckedChange={c => set("trailing", { ...value.trailing, enabled: c })} />
          </div>
          {value.trailing.enabled && (
            <Field label="Trail by" hint={pips}><Num value={value.trailing.pips} onChange={n => set("trailing", { ...value.trailing, pips: n })} ariaLabel="Trailing distance in pips" /></Field>
          )}
          {(value.stopLoss.mode === "pips" || value.takeProfit.mode === "pips") && <p className="text-[11px] text-muted-foreground">1 pip = {spec.pipLabel} for {spec.key}. 0 in daily loss = off.</p>}
        </Section>

        <Section title="ICT filters">
          <div className="flex items-center justify-between gap-3">
            <div>
              <Label htmlFor="kz" className="text-xs">Kill zones only</Label>
              <p className="text-[11px] text-muted-foreground">London 02:00–05:00 and New York 07:00–10:00 (New York time){!intraday && " · needs an intraday timeframe"}</p>
            </div>
            <Switch id="kz" checked={value.killZoneOnly} disabled={!intraday} onCheckedChange={c => set("killZoneOnly", c)} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <Label htmlFor="news" className="text-xs">Avoid news days</Label>
              <p className="text-[11px] text-muted-foreground">Skips NFP days (first Friday of each month)</p>
            </div>
            <Switch id="news" checked={value.avoidNews} onCheckedChange={c => set("avoidNews", c)} />
          </div>
          <Field label="Minimum ATR(14)" hint="Skip low-volatility candles. 0 = off.">
            <Num value={value.minAtrPips} onChange={n => set("minAtrPips", n)} suffix="pips" ariaLabel="Minimum ATR in pips" />
          </Field>
        </Section>

        <Button onClick={onRun} disabled={running} className="h-10 w-full">
          {running ? <Loader2 className="animate-spin" /> : <Play />}
          {running ? "Running backtest…" : "Run backtest"}
        </Button>
        <p className="text-center text-[11px] text-muted-foreground">No spread or commission is modelled. When a candle hits both SL and TP, the loss is assumed.</p>
      </PanelBody>
    </Panel>
  )
}
