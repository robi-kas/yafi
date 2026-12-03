// Drawing tools for the backtest chart, as a lightweight-charts series
// primitive: trend lines, horizontal lines, boxes, Fibonacci retracements, and
// a TradingView-style position box for the selected trade.
//
// Points are stored as (unix time, price) and mapped to pixels through a
// fractional bar index, so drawings survive timeframe switches and can extend
// past the last candle.
import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, PrimitivePaneViewZOrder, SeriesAttachedParameter, SeriesType, Time,
} from "lightweight-charts"
import type { CanvasRenderingTarget2D } from "fancy-canvas"

export type Pt = { t: number; p: number }
export type Drawing =
  | { id: string; type: "trend"; a: Pt; b: Pt }
  | { id: string; type: "hline"; p: number }
  | { id: string; type: "rect"; a: Pt; b: Pt }
  | { id: string; type: "fib"; a: Pt; b: Pt }

export interface TradeZone {
  entryT: number
  exitT: number
  entry: number
  sl: number
  tp: number
  exit: number
  win: boolean
}

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
const FIB_COLORS = ["#94a3b8", "#f87171", "#fb923c", "#4ade80", "#38bdf8", "#a78bfa", "#94a3b8"]
const INK = "#38bdf8"

type XFor = (t: number) => number | null
type Ctx = CanvasRenderingContext2D

/** Distance from point (px, py) to segment a-b, in pixels. */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  drawings: Drawing[] = []
  preview: Drawing | null = null
  zone: TradeZone | null = null
  formatPrice: (p: number) => string = p => p.toFixed(5)

  private series: ISeriesApi<SeriesType> | null = null
  private requestUpdate: (() => void) | null = null
  private readonly views: IPrimitivePaneView[]

  constructor(private readonly xFor: XFor) {
    const self = this
    const view = (z: PrimitivePaneViewZOrder, draw: (ctx: Ctx, w: number, h: number) => void): IPrimitivePaneView => ({
      zOrder: () => z,
      renderer: (): IPrimitivePaneRenderer => ({
        draw: (target: CanvasRenderingTarget2D) =>
          target.useMediaCoordinateSpace(({ context, mediaSize }) => draw(context as Ctx, mediaSize.width, mediaSize.height)),
      }),
    })
    this.views = [
      view("bottom", (ctx, w) => self.drawZone(ctx, w)),
      view("top", (ctx, w, h) => self.drawAll(ctx, w, h)),
    ]
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this.series = param.series
    this.requestUpdate = param.requestUpdate
  }

  detached() {
    this.series = null
    this.requestUpdate = null
  }

  paneViews() {
    return this.views
  }

  update(patch: Partial<Pick<DrawingsPrimitive, "drawings" | "preview" | "zone">>) {
    Object.assign(this, patch)
    this.requestUpdate?.()
  }

  private y(p: number) {
    return this.series?.priceToCoordinate(p) ?? null
  }

  private xy(pt: Pt): [number, number] | null {
    const x = this.xFor(pt.t), y = this.y(pt.p)
    return x == null || y == null ? null : [x, y]
  }

  /** Id of the drawing nearest to (x, y) within `tol` pixels. */
  hit(x: number, y: number, tol = 8): string | null {
    let best: { id: string; d: number } | null = null
    for (const d of this.drawings) {
      let dist = Infinity
      if (d.type === "hline") {
        const yy = this.y(d.p)
        if (yy != null) dist = Math.abs(y - yy)
      } else {
        const a = this.xy(d.a), b = this.xy(d.b)
        if (!a || !b) continue
        if (d.type === "trend") dist = segDist(x, y, a[0], a[1], b[0], b[1])
        else if (d.type === "rect") {
          const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [y1, y2] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])]
          dist = x >= x1 && x <= x2 && y >= y1 && y <= y2 ? 0 : Math.min(segDist(x, y, x1, y1, x2, y1), segDist(x, y, x1, y2, x2, y2), segDist(x, y, x1, y1, x1, y2), segDist(x, y, x2, y1, x2, y2))
        } else {
          const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])]
          for (const lv of FIB_LEVELS) {
            const yy = this.y(d.b.p + (d.a.p - d.b.p) * lv)
            if (yy != null) dist = Math.min(dist, segDist(x, y, x1, yy, x2, yy))
          }
        }
      }
      if (dist <= tol && (!best || dist < best.d)) best = { id: d.id, d: dist }
    }
    return best?.id ?? null
  }

  /* ---------- rendering ---------- */

  private label(ctx: Ctx, text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") {
    ctx.font = "500 11px ui-sans-serif, system-ui, sans-serif"
    ctx.textAlign = align
    ctx.textBaseline = "middle"
    const w = ctx.measureText(text).width + 8
    const bx = align === "right" ? x - w : align === "center" ? x - w / 2 : x
    ctx.fillStyle = "rgba(10,10,12,0.85)"
    ctx.beginPath()
    ctx.roundRect(bx, y - 9, w, 18, 4)
    ctx.fill()
    ctx.fillStyle = color
    ctx.fillText(text, align === "right" ? x - 4 : align === "center" ? x : x + 4, y + 0.5)
  }

  private handle(ctx: Ctx, x: number, y: number) {
    ctx.beginPath()
    ctx.arc(x, y, 4, 0, Math.PI * 2)
    ctx.fillStyle = "#0b0b0d"
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = INK
    ctx.stroke()
  }

  private drawZone(ctx: Ctx, _w: number) {
    const z = this.zone
    if (!z) return
    const x1 = this.xFor(z.entryT), x2 = this.xFor(z.exitT)
    const ye = this.y(z.entry), ytp = this.y(z.tp), ysl = this.y(z.sl)
    if (x1 == null || x2 == null || ye == null || ytp == null || ysl == null) return
    const left = Math.min(x1, x2), width = Math.max(Math.abs(x2 - x1), 8)
    ctx.fillStyle = "rgba(46,189,133,0.16)"
    ctx.fillRect(left, Math.min(ye, ytp), width, Math.abs(ytp - ye))
    ctx.fillStyle = "rgba(246,70,93,0.16)"
    ctx.fillRect(left, Math.min(ye, ysl), width, Math.abs(ysl - ye))
    ctx.lineWidth = 1
    ctx.strokeStyle = "rgba(255,255,255,0.35)"
    ctx.beginPath()
    ctx.moveTo(left, ye)
    ctx.lineTo(left + width, ye)
    ctx.stroke()
    // Path from entry to exit.
    const yx = this.y(z.exit)
    if (yx != null) {
      ctx.setLineDash([4, 3])
      ctx.strokeStyle = z.win ? "#2ebd85" : "#f6465d"
      ctx.beginPath()
      ctx.moveTo(x1, ye)
      ctx.lineTo(x2, yx)
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  private drawOne(ctx: Ctx, d: Drawing, w: number, isPreview: boolean) {
    ctx.lineWidth = 2
    ctx.strokeStyle = INK
    ctx.setLineDash(isPreview ? [5, 4] : [])
    if (d.type === "hline") {
      const y = this.y(d.p)
      if (y == null) return
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
      ctx.stroke()
      ctx.setLineDash([])
      this.label(ctx, this.formatPrice(d.p), w - 6, y, INK, "right")
      return
    }
    const a = this.xy(d.a), b = this.xy(d.b)
    if (!a || !b) return
    if (d.type === "trend") {
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    } else if (d.type === "rect") {
      const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), rw = Math.abs(b[0] - a[0]), rh = Math.abs(b[1] - a[1])
      ctx.fillStyle = "rgba(56,189,248,0.10)"
      ctx.fillRect(x, y, rw, rh)
      ctx.lineWidth = 1.5
      ctx.strokeRect(x, y, rw, rh)
    } else {
      const x1 = Math.min(a[0], b[0]), x2 = Math.max(a[0], b[0])
      let prevY: number | null = null
      FIB_LEVELS.forEach((lv, i) => {
        const price = d.b.p + (d.a.p - d.b.p) * lv
        const y = this.y(price)
        if (y == null) return
        if (prevY != null) {
          ctx.fillStyle = `${FIB_COLORS[i]}14`
          ctx.fillRect(x1, Math.min(prevY, y), x2 - x1, Math.abs(y - prevY))
        }
        ctx.setLineDash([])
        ctx.lineWidth = 1
        ctx.strokeStyle = FIB_COLORS[i]
        ctx.beginPath()
        ctx.moveTo(x1, y)
        ctx.lineTo(x2, y)
        ctx.stroke()
        this.label(ctx, `${lv} (${this.formatPrice(price)})`, x1 + 2, y - 10, FIB_COLORS[i])
        prevY = y
      })
      ctx.setLineDash([5, 4])
      ctx.strokeStyle = "rgba(148,163,184,0.5)"
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
    }
    ctx.setLineDash([])
    this.handle(ctx, a[0], a[1])
    this.handle(ctx, b[0], b[1])
  }

  private drawAll(ctx: Ctx, w: number, _h: number) {
    for (const d of this.drawings) this.drawOne(ctx, d, w, false)
    if (this.preview) this.drawOne(ctx, this.preview, w, true)
  }
}
