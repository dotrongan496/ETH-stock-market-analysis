// Pure helpers for the Market Overview: Heatmap colors, sector grouping, Screener presets & sort.

import type { AssetClass, ScreenerItem } from "@/lib/api";
import { priceLimits, priceState, type PriceState } from "@/lib/price-limits";

export type AssetFilter = "all" | AssetClass;
export type SizeMode = "turnover" | "equal";

export type ScreenerPresetId =
  | "rsi_oversold"
  | "rsi_overbought"
  | "above_ma50"
  | "below_ma50"
  | "volume_spike"
  | "near_52w_high";

export interface ScreenerPreset {
  id: ScreenerPresetId;
  label: string;
  description: string;
  /** Mutually exclusive counterpart (e.g. turning on "Trên MA50" turns off "Dưới MA50"). */
  conflictsWith?: ScreenerPresetId;
  matches: (item: ScreenerItem) => boolean;
}

export const SCREENER_PRESETS: ReadonlyArray<ScreenerPreset> = [
  {
    id: "rsi_oversold",
    label: "RSI quá bán (< 30)",
    description: "RSI (14) dưới 30 — áp lực bán mạnh, có thể sắp hồi phục",
    conflictsWith: "rsi_overbought",
    matches: (item) => item.rsi_14 != null && item.rsi_14 < 30,
  },
  {
    id: "rsi_overbought",
    label: "RSI quá mua (> 70)",
    description: "RSI (14) trên 70 — đà tăng nóng",
    conflictsWith: "rsi_oversold",
    matches: (item) => item.rsi_14 != null && item.rsi_14 > 70,
  },
  {
    id: "above_ma50",
    label: "Trên MA50",
    description: "Giá đóng cửa nằm trên đường trung bình 50 phiên",
    conflictsWith: "below_ma50",
    matches: (item) => item.above_ma50 === true,
  },
  {
    id: "below_ma50",
    label: "Dưới MA50",
    description: "Giá đóng cửa nằm dưới đường trung bình 50 phiên",
    conflictsWith: "above_ma50",
    matches: (item) => item.above_ma50 === false,
  },
  {
    id: "volume_spike",
    label: "KL đột biến (> 1,5× TB20)",
    description: "Khối lượng phiên gần nhất lớn hơn 1,5 lần trung bình 20 phiên",
    matches: (item) => item.volume_ratio_20 != null && item.volume_ratio_20 > 1.5,
  },
  {
    id: "near_52w_high",
    label: "Gần đỉnh 52T (≤ 5%)",
    description: "Giá đóng cửa chỉ cách đỉnh 52 tuần tối đa 5%",
    matches: (item) => item.from_52w_high_pct != null && item.from_52w_high_pct >= -5,
  },
];

export type ScreenerSortKey =
  | "symbol"
  | "last_close_vnd"
  | "change_1d_pct"
  | "change_1m_pct"
  | "rsi_14"
  | "ma50_gap"
  | "volume_ratio_20"
  | "from_52w_high_pct"
  | "turnover_vnd";

export type SortDirection = "asc" | "desc";

/** Toggle a preset chip, clearing any mutually exclusive preset at the same time. */
export function togglePreset(
  active: ReadonlyArray<ScreenerPresetId>,
  id: ScreenerPresetId,
): ScreenerPresetId[] {
  if (active.includes(id)) return active.filter((item) => item !== id);
  const preset = SCREENER_PRESETS.find((p) => p.id === id);
  const cleaned = preset?.conflictsWith
    ? active.filter((item) => item !== preset.conflictsWith)
    : [...active];
  return [...cleaned, id];
}

export function filterScreener(
  items: ReadonlyArray<ScreenerItem>,
  assetFilter: AssetFilter,
  presets: ReadonlyArray<ScreenerPresetId>,
): ScreenerItem[] {
  const activePredicates = SCREENER_PRESETS.filter((p) => presets.includes(p.id));
  return items.filter((item) => {
    if (assetFilter !== "all" && item.asset_class !== assetFilter) return false;
    return activePredicates.every((preset) => preset.matches(item));
  });
}

/** % gap between latest close and SMA50 in VND; null when either is unavailable. */
export function ma50GapPct(item: ScreenerItem): number | null {
  if (item.last_close_vnd == null || item.sma_50_vnd == null || !(item.sma_50_vnd > 0)) return null;
  return ((item.last_close_vnd - item.sma_50_vnd) / item.sma_50_vnd) * 100;
}

function sortValue(item: ScreenerItem, key: ScreenerSortKey): number | null {
  switch (key) {
    case "last_close_vnd":
      return item.last_close_vnd;
    case "change_1d_pct":
      return item.change_1d_pct;
    case "change_1m_pct":
      return item.change_1m_pct;
    case "rsi_14":
      return item.rsi_14;
    case "ma50_gap":
      return ma50GapPct(item);
    case "volume_ratio_20":
      return item.volume_ratio_20;
    case "from_52w_high_pct":
      return item.from_52w_high_pct;
    case "turnover_vnd":
      return item.turnover_vnd;
    default:
      return null;
  }
}

export function sortScreener(
  items: ReadonlyArray<ScreenerItem>,
  key: ScreenerSortKey,
  direction: SortDirection,
): ScreenerItem[] {
  if (key === "symbol") {
    return [...items].sort((a, b) =>
      direction === "asc" ? a.symbol.localeCompare(b.symbol) : b.symbol.localeCompare(a.symbol),
    );
  }
  return [...items].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    // Missing values always go last, whatever the sort direction.
    if (x == null || !Number.isFinite(x)) return y == null || !Number.isFinite(y) ? 0 : 1;
    if (y == null || !Number.isFinite(y)) return -1;
    return direction === "desc" ? y - x : x - y;
  });
}

/** VN price-board state (ceiling / floor / ref / up / down) for a VN stock; null for crypto. */
export function screenerBoardState(item: ScreenerItem): PriceState | null {
  if (
    item.asset_class !== "stock" ||
    item.quote_currency !== "VND" ||
    item.last_close == null ||
    item.prev_close == null
  ) {
    return null;
  }
  const limits = priceLimits(item.prev_close, item.exchange);
  return limits ? priceState(item.last_close, limits) : null;
}

export interface TileStyle {
  backgroundColor: string;
  borderColor: string;
  /** True when the tile carries a VN ceiling/floor badge. */
  boardTag: "Trần" | "Sàn" | null;
}

/**
 * Heatmap tile background color from % change (and VN ceiling / floor limits).
 * Uses CSS color-mix with the theme tokens so both dark and light themes stay legible.
 */
export function heatmapTileStyle(item: ScreenerItem): TileStyle {
  const board = screenerBoardState(item);
  if (board === "ceil") {
    return {
      backgroundColor: "color-mix(in oklab, var(--color-ceil) 34%, var(--color-panel))",
      borderColor: "color-mix(in oklab, var(--color-ceil) 62%, transparent)",
      boardTag: "Trần",
    };
  }
  if (board === "floor") {
    return {
      backgroundColor: "color-mix(in oklab, var(--color-floor) 34%, var(--color-panel))",
      borderColor: "color-mix(in oklab, var(--color-floor) 62%, transparent)",
      boardTag: "Sàn",
    };
  }
  const pct = item.change_1d_pct;
  if (pct == null || Math.abs(pct) < 0.005) {
    return {
      backgroundColor: "color-mix(in oklab, var(--color-flat) 16%, var(--color-panel))",
      borderColor: "color-mix(in oklab, var(--color-flat) 38%, transparent)",
      boardTag: null,
    };
  }
  // Saturate around ±5% for stocks and ±7% for crypto so typical sessions have rich gradation.
  const fullScale = item.asset_class === "crypto" ? 7 : 5;
  const strength = Math.min(1, Math.abs(pct) / fullScale);
  const bgPct = Math.round(14 + strength * 30); // 14% .. 44%
  const borderPct = Math.round(28 + strength * 42); // 28% .. 70%
  const token = pct > 0 ? "var(--color-up)" : "var(--color-down)";
  return {
    backgroundColor: `color-mix(in oklab, ${token} ${bgPct}%, var(--color-panel))`,
    borderColor: `color-mix(in oklab, ${token} ${borderPct}%, transparent)`,
    boardTag: null,
  };
}

export interface SectorGroup {
  sector: string;
  assetClass: AssetClass;
  items: ScreenerItem[];
  totalTurnover: number;
  avgChange1d: number | null;
}

/** Group instruments by sector (keeping VN stocks and crypto distinct), ordered by total turnover. */
export function groupBySector(items: ReadonlyArray<ScreenerItem>): SectorGroup[] {
  const map = new Map<string, SectorGroup>();
  for (const item of items) {
    const key = `${item.asset_class}:${item.sector}`;
    let group = map.get(key);
    if (!group) {
      group = {
        sector: item.sector,
        assetClass: item.asset_class,
        items: [],
        totalTurnover: 0,
        avgChange1d: null,
      };
      map.set(key, group);
    }
    group.items.push(item);
    group.totalTurnover += item.turnover_vnd ?? 0;
  }

  const groups = Array.from(map.values());
  for (const group of groups) {
    group.items.sort((a, b) => (b.turnover_vnd ?? 0) - (a.turnover_vnd ?? 0));
    const changes = group.items
      .map((item) => item.change_1d_pct)
      .filter((v): v is number => v != null && Number.isFinite(v));
    group.avgChange1d =
      changes.length > 0 ? changes.reduce((sum, v) => sum + v, 0) / changes.length : null;
  }

  return groups.sort((a, b) => b.totalTurnover - a.totalTurnover);
}

/** Relative flex weight for a heatmap tile (bounded so huge-turnover BTC does not crush small tiles). */
export function tileWeight(item: ScreenerItem, maxTurnover: number, mode: SizeMode): number {
  if (mode === "equal" || maxTurnover <= 0) return 1;
  const ratio = Math.max(0, item.turnover_vnd ?? 0) / maxTurnover;
  // Square-root compression keeps area visual while preserving readability of smaller stocks.
  return Math.max(0.85, Math.round((0.85 + Math.sqrt(ratio) * 2.15) * 100) / 100);
}

export interface MarketBreadth {
  advancing: number;
  unchanged: number;
  declining: number;
  totalTurnoverVnd: number;
}

export function marketBreadth(items: ReadonlyArray<ScreenerItem>): MarketBreadth {
  let advancing = 0;
  let unchanged = 0;
  let declining = 0;
  let totalTurnoverVnd = 0;
  for (const item of items) {
    totalTurnoverVnd += item.turnover_vnd ?? 0;
    if (item.change_1d_pct == null) continue;
    const shown = Math.round(item.change_1d_pct * 100) / 100;
    if (shown > 0) advancing += 1;
    else if (shown < 0) declining += 1;
    else unchanged += 1;
  }
  return { advancing, unchanged, declining, totalTurnoverVnd };
}
