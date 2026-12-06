// Technical indicators, computed in the browser from the candles already loaded.
// Every function returns an array aligned with its input: `null` until the indicator has
// enough bars (its warm-up), then one value per bar. Formulas match TradingView's defaults.

import { storedValue } from "@/lib/stored";
import type { Theme } from "@/lib/theme";

export type Line = (number | null)[];

/** Simple moving average of the last `period` values. */
export function sma(values: readonly number[], period: number): Line {
  const out: Line = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/**
 * Exponential moving average (alpha = 2 / (period + 1)), seeded with the SMA of the first
 * `period` values. Leading nulls in the input are skipped, so it also works on a line that
 * is itself still warming up (the MACD signal line).
 */
export function ema(values: readonly (number | null)[], period: number): Line {
  const out: Line = new Array(values.length).fill(null);
  const alpha = 2 / (period + 1);
  let seen = 0;
  let sum = 0;
  let prev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === null) continue;
    if (prev === null) {
      sum += value;
      seen += 1;
      if (seen === period) prev = sum / period;
    } else {
      prev = alpha * value + (1 - alpha) * prev;
    }
    out[i] = prev;
  }
  return out;
}

export interface Bands {
  upper: Line;
  middle: Line;
  lower: Line;
}

/** Bollinger Bands: SMA ± `mult` standard deviations (population) of the last `period` closes. */
export function bollinger(values: readonly number[], period = 20, mult = 2): Bands {
  const middle = sma(values, period);
  const upper: Line = new Array(values.length).fill(null);
  const lower: Line = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const mean = middle[i] as number;
    let squares = 0;
    for (let k = i - period + 1; k <= i; k++) squares += (values[k] - mean) ** 2;
    const deviation = Math.sqrt(squares / period);
    upper[i] = mean + mult * deviation;
    lower[i] = mean - mult * deviation;
  }
  return { upper, middle, lower };
}

/** Relative Strength Index with Wilder's smoothing (0..100). */
export function rsi(values: readonly number[], period = 14): Line {
  const out: Line = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) gain += change;
    else loss -= change;
  }
  gain /= period;
  loss /= period;
  const value = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = value();
  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
    out[i] = value();
  }
  return out;
}

export interface Macd {
  macd: Line;
  signal: Line;
  histogram: Line;
}

/** MACD: EMA(fast) − EMA(slow), its EMA(signal), and the difference of the two. */
export function macd(values: readonly number[], fast = 12, slow = 26, signalPeriod = 9): Macd {
  const fastLine = ema(values, fast);
  const slowLine = ema(values, slow);
  const line: Line = values.map((_, i) => {
    const a = fastLine[i];
    const b = slowLine[i];
    return a === null || b === null ? null : a - b;
  });
  const signal = ema(line, signalPeriod);
  const histogram: Line = line.map((value, i) => {
    const s = signal[i];
    return value === null || s === null ? null : value - s;
  });
  return { macd: line, signal, histogram };
}

// ---------------------------------------------------------------------------------------
// What the chart offers

export type IndicatorId = "ma20" | "ma50" | "ema200" | "bb" | "rsi" | "macd";

export interface IndicatorInfo {
  id: IndicatorId;
  /** Name in the menu. */
  label: string;
  /** Name in the chart legend. */
  short: string;
  description: string;
  /** Drawn over the candles, or in its own pane under them. */
  place: "overlay" | "pane";
}

export const INDICATORS: ReadonlyArray<IndicatorInfo> = [
  {
    id: "ma20",
    label: "MA20",
    short: "MA20",
    description: "Trung bình giá đóng cửa 20 nến",
    place: "overlay",
  },
  {
    id: "ma50",
    label: "MA50",
    short: "MA50",
    description: "Trung bình giá đóng cửa 50 nến",
    place: "overlay",
  },
  {
    id: "ema200",
    label: "EMA200",
    short: "EMA200",
    description: "Trung bình hàm mũ 200 nến, xu hướng dài hạn",
    place: "overlay",
  },
  {
    id: "bb",
    label: "Bollinger Bands (20, 2)",
    short: "BB 20 2",
    description: "MA20 ± 2 độ lệch chuẩn: dải trên, giữa, dưới",
    place: "overlay",
  },
  {
    id: "rsi",
    label: "RSI (14)",
    short: "RSI 14",
    description: "Khung riêng. Trên 70: quá mua, dưới 30: quá bán",
    place: "pane",
  },
  {
    id: "macd",
    label: "MACD (12, 26, 9)",
    short: "MACD 12 26 9",
    description: "Khung riêng. Đường MACD, Signal và Histogram",
    place: "pane",
  },
];

export const INDICATOR_INFO = Object.fromEntries(INDICATORS.map((item) => [item.id, item])) as Record<
  IndicatorId,
  IndicatorInfo
>;

const IDS = new Set<string>(INDICATORS.map((item) => item.id));

/** Indicators switched on, kept in this browser. */
export const activeIndicators = storedValue<readonly IndicatorId[]>("chart.indicators", [], (raw) =>
  Array.isArray(raw) ? (raw.filter((id) => typeof id === "string" && IDS.has(id)) as IndicatorId[]) : null,
);

export function toggleIndicator(id: IndicatorId) {
  const current = activeIndicators.get();
  const on = current.includes(id);
  // Kept in menu order, so the legend does not depend on the click order.
  activeIndicators.set(
    INDICATORS.map((item) => item.id).filter((item) => (item === id ? !on : current.includes(item))),
  );
}

/**
 * Line colors per theme, checked for color-blind separation against each other and the
 * green / red candles. Overlays: MA20 amber, MA50 cyan, EMA200 neutral, Bollinger violet.
 */
export const INDICATOR_COLORS: Record<
  Theme,
  { ma20: string; ma50: string; ema200: string; bb: string; rsi: string; macd: string; signal: string }
> = {
  dark: {
    ma20: "#fbbf24",
    ma50: "#22d3ee",
    ema200: "#f1f5f9",
    bb: "#9887ef",
    rsi: "#9887ef",
    macd: "#338ced",
    signal: "#fbbf24",
  },
  light: {
    ma20: "#ca8a04",
    ma50: "#0891b2",
    ema200: "#0f172a",
    bb: "#6a4ce2",
    rsi: "#6a4ce2",
    macd: "#257de0",
    signal: "#ca8a04",
  },
};

export interface IndicatorValues {
  ma20: Line;
  ma50: Line;
  ema200: Line;
  bb: Bands;
  rsi: Line;
  macd: Macd;
}

function once<T>(compute: () => T): () => T {
  let result: { value: T } | null = null;
  return () => (result ??= { value: compute() }).value;
}

/** Every indicator for one series of closes, each computed on first use. */
export function indicatorValues(closes: readonly number[]): IndicatorValues {
  const ma20 = once(() => sma(closes, 20));
  const ma50 = once(() => sma(closes, 50));
  const ema200 = once(() => ema(closes, 200));
  const bb = once(() => bollinger(closes, 20, 2));
  const rsi14 = once(() => rsi(closes, 14));
  const macd12 = once(() => macd(closes, 12, 26, 9));
  return {
    get ma20() {
      return ma20();
    },
    get ma50() {
      return ma50();
    },
    get ema200() {
      return ema200();
    },
    get bb() {
      return bb();
    },
    get rsi() {
      return rsi14();
    },
    get macd() {
      return macd12();
    },
  };
}
