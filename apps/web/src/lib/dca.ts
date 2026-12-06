// DCA (dollar-cost averaging) simulator: buy a fixed VND amount every month or week,
// on real daily candles.

import type { PriceBar } from "@/lib/api";
import { shiftMonths } from "@/lib/format";
import { shiftDays } from "@/lib/range";

export type DcaCycle = "month" | "week";
/** Whole years back from the latest candle, the whole history, or the chart's window. */
export type DcaPeriod = 1 | 2 | 3 | "all" | "view";

export const DEFAULT_DCA_AMOUNT = 5_000_000;
export const MIN_DCA_AMOUNT = 10_000;
export const MAX_DCA_AMOUNT = 100_000_000_000;

export interface DcaBuy {
  time: string;
  price: number;
  units: number;
  /** Totals right after this buy. */
  invested: number;
  totalUnits: number;
}

export interface DcaPoint {
  time: string;
  invested: number;
  value: number;
}

export interface DcaResult {
  buys: DcaBuy[];
  invested: number;
  units: number;
  /** Units × the last close of the period. */
  value: number;
  profit: number;
  profitPct: number;
  avgCost: number;
  lastPrice: number;
  lastTime: string;
  /** One point per session from the first buy: money put in vs what it is worth. */
  curve: DcaPoint[];
}

function monday(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // Monday = 0
  return shiftDays(isoDate, -weekday);
}

/** The month ("2026-11") or the week (its Monday) a session belongs to. */
function cycleKey(time: string, cycle: DcaCycle): string {
  return cycle === "month" ? time.slice(0, 7) : monday(time);
}

/**
 * First day of an N-year period ending with the latest session: 12·N whole calendar
 * months (or 52·N weeks) including the current one, so "1 năm" is exactly 12 (52) buys.
 */
export function periodStart(lastTime: string, years: number, cycle: DcaCycle): string {
  if (cycle === "month") return `${shiftMonths(lastTime, -(12 * years - 1)).slice(0, 7)}-01`;
  return shiftDays(monday(lastTime), -7 * (52 * years - 1));
}

/**
 * Buy `amount` ₫ at the close of the first session of every month / week between `from`
 * and `to` (inclusive ISO dates). Fractional shares / coins, no fees, taxes or dividends.
 */
export function simulateDca(
  bars: readonly PriceBar[],
  { amount, cycle, from, to }: { amount: number; cycle: DcaCycle; from: string; to: string },
): DcaResult | null {
  const buys: DcaBuy[] = [];
  const curve: DcaPoint[] = [];
  let invested = 0;
  let units = 0;
  let lastKey: string | null = null;
  let lastBar: PriceBar | null = null;

  for (const bar of bars) {
    if (bar.time < from || !(bar.close > 0)) continue;
    if (bar.time > to) break;
    const key = cycleKey(bar.time, cycle);
    if (key !== lastKey) {
      lastKey = key;
      const bought = amount / bar.close;
      units += bought;
      invested += amount;
      buys.push({ time: bar.time, price: bar.close, units: bought, invested, totalUnits: units });
    }
    lastBar = bar;
    curve.push({ time: bar.time, invested, value: units * bar.close });
  }

  if (!lastBar || buys.length === 0) return null;
  const value = units * lastBar.close;
  return {
    buys,
    invested,
    units,
    value,
    profit: value - invested,
    profitPct: (value / invested - 1) * 100,
    avgCost: invested / units,
    lastPrice: lastBar.close,
    lastTime: lastBar.time,
    curve,
  };
}
