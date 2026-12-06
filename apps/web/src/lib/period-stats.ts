// Statistics of the candles on screen: what the chart shows after the range picker,
// a drag or a zoom.

import type { PriceBar, PriceSeries } from "@/lib/api";

/** Candles `from`..`to` (indices into `series.bars`, inclusive) are visible on the chart. */
export interface ChartWindow {
  series: PriceSeries;
  from: number;
  to: number;
}

export interface PricePoint {
  price: number;
  time: string;
}

export interface PeriodStats {
  firstTime: string;
  lastTime: string;
  /** Number of candles (sessions, or months for monthly candles). */
  count: number;
  /**
   * Price the change is measured from: the close just before the window (the same base as
   * a daily % change), or the first open when the data starts inside the window.
   */
  base: PricePoint;
  last: PricePoint;
  change: number;
  changePct: number;
  high: PricePoint;
  low: PricePoint;
  /** Largest fall of the close from an earlier close in the window; null if it never fell. */
  drawdown: { pct: number; peak: PricePoint; trough: PricePoint } | null;
  avgVolume: number;
  /** Close × volume, in VND (bars are already converted). */
  avgTurnover: number;
}

export function periodStats({ series, from, to }: ChartWindow): PeriodStats | null {
  const bars = series.bars;
  if (from < 0 || to >= bars.length || from > to) return null;
  const first = bars[from];
  const last = bars[to];
  const before: PriceBar | undefined = bars[from - 1];
  const base: PricePoint = before
    ? { price: before.close, time: before.time }
    : { price: first.open, time: first.time };

  let high: PricePoint = { price: first.high, time: first.time };
  let low: PricePoint = { price: first.low, time: first.time };
  let peak: PricePoint = { price: first.close, time: first.time };
  let drawdown: PeriodStats["drawdown"] = null;
  let volume = 0;
  let turnover = 0;

  for (let i = from; i <= to; i++) {
    const bar = bars[i];
    if (bar.high > high.price) high = { price: bar.high, time: bar.time };
    if (bar.low < low.price) low = { price: bar.low, time: bar.time };
    if (bar.close > peak.price) peak = { price: bar.close, time: bar.time };
    const fall = peak.price > 0 ? (bar.close / peak.price - 1) * 100 : 0;
    if (fall < 0 && (drawdown === null || fall < drawdown.pct)) {
      drawdown = { pct: fall, peak, trough: { price: bar.close, time: bar.time } };
    }
    volume += bar.volume;
    turnover += bar.close * bar.volume;
  }

  const count = to - from + 1;
  const change = last.close - base.price;
  return {
    firstTime: first.time,
    lastTime: last.time,
    count,
    base,
    last: { price: last.close, time: last.time },
    change,
    changePct: base.price > 0 ? (change / base.price) * 100 : 0,
    high,
    low,
    drawdown,
    avgVolume: volume / count,
    avgTurnover: turnover / count,
  };
}
