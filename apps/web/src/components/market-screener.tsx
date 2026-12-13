"use client";

import { useState } from "react";

import ChangeBadge from "@/components/change-badge";
import type { ScreenerItem } from "@/lib/api";
import {
  changeDirection,
  formatCompactVnd,
  formatNumber,
  formatPct,
  formatVnd,
} from "@/lib/format";
import { baseSymbol, exchangeLabel } from "@/lib/instrument";
import {
  SCREENER_PRESETS,
  filterScreener,
  ma50GapPct,
  screenerBoardState,
  sortScreener,
  togglePreset,
  type AssetFilter,
  type ScreenerPresetId,
  type ScreenerSortKey,
  type SortDirection,
} from "@/lib/screener";

const CHANGE_TEXT = { up: "text-up", down: "text-down", flat: "text-flat" } as const;

interface Column {
  key: ScreenerSortKey;
  label: string;
  align: "left" | "right";
  defaultDir: SortDirection;
  title?: string;
}

const COLUMNS: ReadonlyArray<Column> = [
  { key: "symbol", label: "Mã", align: "left", defaultDir: "asc" },
  { key: "last_close_vnd", label: "Giá (VND)", align: "right", defaultDir: "desc" },
  { key: "change_1d_pct", label: "% 1D", align: "right", defaultDir: "desc" },
  {
    key: "change_1m_pct",
    label: "% 1T",
    align: "right",
    defaultDir: "desc",
    title: "Biến động 21 phiên (cổ phiếu) / 30 ngày (crypto)",
  },
  { key: "rsi_14", label: "RSI (14)", align: "right", defaultDir: "desc" },
  {
    key: "ma50_gap",
    label: "So với MA50",
    align: "right",
    defaultDir: "desc",
    title: "Khoảng cách % giữa giá hiện tại và SMA 50",
  },
  {
    key: "volume_ratio_20",
    label: "KL / TB20",
    align: "right",
    defaultDir: "desc",
    title: "Khối lượng phiên gần nhất chia trung bình 20 phiên",
  },
  {
    key: "from_52w_high_pct",
    label: "Cách đỉnh 52T",
    align: "right",
    defaultDir: "desc",
    title: "Khoảng cách % từ giá đóng cửa tới đỉnh 52 tuần",
  },
  { key: "turnover_vnd", label: "GTGD", align: "right", defaultDir: "desc" },
];

interface MarketScreenerProps {
  items: ReadonlyArray<ScreenerItem>;
  assetFilter: AssetFilter;
  onSelect: (item: ScreenerItem) => void;
}

export default function MarketScreener({ items, assetFilter, onSelect }: MarketScreenerProps) {
  const [presets, setPresets] = useState<ScreenerPresetId[]>([]);
  const [sortKey, setSortKey] = useState<ScreenerSortKey>("turnover_vnd");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");

  const assetPool = filterScreener(items, assetFilter, []);
  const filtered = filterScreener(items, assetFilter, presets);
  const rows = sortScreener(filtered, sortKey, sortDir);

  const toggleSort = (col: Column) => {
    if (sortKey === col.key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(col.key);
      setSortDir(col.defaultDir);
    }
  };

  return (
    <section
      aria-label="Bộ lọc kỹ thuật"
      className="rounded-xl border border-line bg-panel p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Bộ lọc nhanh (Screener)</h2>
          <p className="text-xs text-muted">
            Kết hợp các tiêu chí kỹ thuật · hiển thị{" "}
            <span className="font-medium text-ink tabular-nums">
              {rows.length}/{assetPool.length}
            </span>{" "}
            mã
          </p>
        </div>
        {presets.length > 0 && (
          <button
            type="button"
            onClick={() => setPresets([])}
            className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-accent hover:text-ink"
          >
            Xóa bộ lọc ({presets.length})
          </button>
        )}
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Tiêu chí lọc nhanh">
        {SCREENER_PRESETS.map((preset) => {
          const active = presets.includes(preset.id);
          const count = assetPool.filter((item) => preset.matches(item)).length;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              title={preset.description}
              onClick={() => setPresets((prev) => togglePreset(prev, preset.id))}
              className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                active
                  ? "border-accent bg-accent/15 text-accent"
                  : "border-line bg-canvas text-muted hover:border-muted/60 hover:text-ink"
              }`}
            >
              <span>{preset.label}</span>
              <span
                className={`rounded-full px-1.5 py-px text-[10px] tabular-nums ${
                  active ? "bg-accent/20 text-accent" : "bg-raised text-muted"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[780px] border-collapse text-xs">
          <thead>
            <tr className="border-b border-line bg-canvas/80 text-[11px] uppercase tracking-wider text-muted">
              {COLUMNS.map((col) => {
                const active = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    title={col.title}
                    className={`px-3 py-2 font-medium ${
                      col.align === "right" ? "text-right" : "text-left"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(col)}
                      className={`inline-flex items-center gap-1 transition-colors hover:text-ink ${
                        active ? "text-ink" : ""
                      }`}
                    >
                      <span>{col.label}</span>
                      <span aria-hidden className="text-[10px] leading-none">
                        {active ? (sortDir === "desc" ? "↓" : "↑") : "↕"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70 tabular-nums">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={COLUMNS.length} className="px-4 py-8 text-center text-sm text-muted">
                  Không có mã nào khớp tất cả bộ lọc đang bật.
                </td>
              </tr>
            ) : (
              rows.map((item) => {
                const board = screenerBoardState(item);
                const dir1m = changeDirection(item.change_1m_pct);
                const maGap = ma50GapPct(item);
                const volSpike = item.volume_ratio_20 != null && item.volume_ratio_20 > 1.5;
                const nearHigh =
                  item.from_52w_high_pct != null && item.from_52w_high_pct >= -5;

                return (
                  <tr
                    key={`${item.exchange}:${item.symbol}`}
                    onClick={() => onSelect(item)}
                    className="cursor-pointer transition-colors hover:bg-raised/70"
                  >
                    <td className="px-3 py-2.5 text-left">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink">{baseSymbol(item)}</span>
                        <span className="rounded border border-line px-1 py-px text-[10px] font-medium uppercase text-muted">
                          {exchangeLabel(item.exchange)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-muted">{item.sector}</div>
                    </td>

                    <td className="px-3 py-2.5 text-right font-medium text-ink">
                      {formatVnd(item.last_close_vnd)}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      <ChangeBadge value={item.change_1d_pct} state={board} />
                    </td>

                    <td
                      className={`px-3 py-2.5 text-right font-medium ${
                        dir1m ? CHANGE_TEXT[dir1m] : "text-muted"
                      }`}
                    >
                      {formatPct(item.change_1m_pct)}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      <RsiCell value={item.rsi_14} />
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      <Ma50Cell
                        above={item.above_ma50}
                        gapPct={maGap}
                        cross={item.ma_cross}
                      />
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      {item.volume_ratio_20 == null ? (
                        <span className="text-muted">—</span>
                      ) : (
                        <span
                          className={
                            volSpike
                              ? "rounded bg-accent/15 px-1.5 py-0.5 font-semibold text-accent"
                              : "text-ink"
                          }
                        >
                          {formatNumber(item.volume_ratio_20, 2)}×
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right">
                      {item.from_52w_high_pct == null ? (
                        <span className="text-muted">—</span>
                      ) : (
                        <span className={nearHigh ? "font-semibold text-up" : "text-muted"}>
                          {formatPct(item.from_52w_high_pct)}
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-right text-ink">
                      {formatCompactVnd(item.turnover_vnd)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function RsiCell({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted">—</span>;
  let tone = "text-ink";
  let tag: string | null = null;
  if (value < 30) {
    tone = "bg-up/15 text-up font-semibold";
    tag = "Quá bán";
  } else if (value > 70) {
    tone = "bg-down/15 text-down font-semibold";
    tag = "Quá mua";
  }
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${tone}`}>
      <span>{formatNumber(value, 1)}</span>
      {tag && <span className="text-[10px] font-medium">{tag}</span>}
    </span>
  );
}

function Ma50Cell({
  above,
  gapPct,
  cross,
}: {
  above: boolean | null;
  gapPct: number | null;
  cross: "golden" | "death" | null;
}) {
  if (above == null || gapPct == null) return <span className="text-muted">—</span>;
  return (
    <div className="inline-flex flex-col items-end gap-0.5">
      <span className={above ? "font-medium text-up" : "font-medium text-down"}>
        {above ? "Trên" : "Dưới"} ({formatPct(gapPct)})
      </span>
      {cross && (
        <span
          className={`rounded px-1 py-px text-[10px] font-semibold ${
            cross === "golden" ? "bg-up/15 text-up" : "bg-down/15 text-down"
          }`}
          title={
            cross === "golden"
              ? "MA20 vừa cắt lên MA50 trong 3 phiên gần nhất"
              : "MA20 vừa cắt xuống MA50 trong 3 phiên gần nhất"
          }
        >
          {cross === "golden" ? "MA20 cắt lên" : "MA20 cắt xuống"}
        </span>
      )}
    </div>
  );
}
