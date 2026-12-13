"use client";

import { useRef, useState } from "react";

import SegmentedControl, { type SegmentOption } from "@/components/segmented-control";
import type { ScreenerItem } from "@/lib/api";
import {
  changeDirection,
  formatCompactVnd,
  formatNumber,
  formatPct,
  formatVnd,
} from "@/lib/format";
import { baseSymbol, exchangeLabel } from "@/lib/instrument";
import { STATE_TEXT } from "@/lib/price-limits";
import {
  groupBySector,
  heatmapTileStyle,
  screenerBoardState,
  tileWeight,
  type SizeMode,
} from "@/lib/screener";

const SIZE_OPTIONS: ReadonlyArray<SegmentOption<SizeMode>> = [
  { value: "turnover", label: "Theo GTGD", title: "Ô to hơn cho mã có giá trị giao dịch lớn hơn" },
  { value: "equal", label: "Đồng đều", title: "Mọi mã có kích thước ô bằng nhau" },
];

const CHANGE_TEXT = { up: "text-up", down: "text-down", flat: "text-flat" } as const;

interface MarketHeatmapProps {
  items: ReadonlyArray<ScreenerItem>;
  onSelect: (item: ScreenerItem) => void;
}

export default function MarketHeatmap({ items, onSelect }: MarketHeatmapProps) {
  const [sizeMode, setSizeMode] = useState<SizeMode>("turnover");
  const [hovered, setHovered] = useState<{
    item: ScreenerItem;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const groups = groupBySector(items);
  const maxTurnover = items.reduce((max, item) => Math.max(max, item.turnover_vnd ?? 0), 0);

  const updateHover = (item: ScreenerItem, clientX: number, clientY: number) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return;
    setHovered({
      item,
      x: clientX - box.left,
      y: clientY - box.top,
      width: box.width,
      height: box.height,
    });
  };

  return (
    <section
      aria-label="Bản đồ nhiệt thị trường"
      className="rounded-xl border border-line bg-panel p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Bản đồ nhiệt</h2>
          <p className="text-xs text-muted">
            Màu theo biến động 1 phiên · bấm vào ô bất kỳ để mở biểu đồ chi tiết
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <HeatmapLegend />
          <SegmentedControl
            label="Kích thước ô bản đồ nhiệt"
            value={sizeMode}
            options={SIZE_OPTIONS}
            onChange={setSizeMode}
          />
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line py-10 text-center text-sm text-muted">
          Chưa có dữ liệu để hiển thị bản đồ nhiệt.
        </div>
      ) : (
        <div
          ref={containerRef}
          onMouseLeave={() => setHovered(null)}
          className="relative grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3"
        >
          {groups.map((group) => {
            const avgDir = changeDirection(group.avgChange1d);
            // Larger sector (e.g. Layer-1 with 7 coins) spans 2 columns on wide screens.
            const spanClass = group.items.length >= 4 ? "md:col-span-2" : "";
            return (
              <div
                key={`${group.assetClass}:${group.sector}`}
                className={`flex flex-col rounded-lg border border-line/80 bg-canvas/60 p-2 ${spanClass}`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-muted">
                    {group.sector}
                  </span>
                  <span
                    className={`font-medium tabular-nums ${
                      avgDir ? CHANGE_TEXT[avgDir] : "text-muted"
                    }`}
                  >
                    {formatPct(group.avgChange1d)}
                  </span>
                </div>
                <div className="flex flex-1 flex-wrap gap-1.5">
                  {group.items.map((item) => {
                    const style = heatmapTileStyle(item);
                    const weight = tileWeight(item, maxTurnover, sizeMode);
                    const board = screenerBoardState(item);
                    const dir = changeDirection(item.change_1d_pct);
                    const pctTone = board
                      ? STATE_TEXT[board]
                      : dir
                        ? CHANGE_TEXT[dir]
                        : "text-muted";
                    return (
                      <button
                        key={`${item.exchange}:${item.symbol}`}
                        type="button"
                        onClick={() => onSelect(item)}
                        onMouseEnter={(e) => updateHover(item, e.clientX, e.clientY)}
                        onMouseMove={(e) => updateHover(item, e.clientX, e.clientY)}
                        onMouseLeave={() => setHovered(null)}
                        onFocus={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          updateHover(item, rect.left + rect.width / 2, rect.top);
                        }}
                        onBlur={() => setHovered(null)}
                        style={{
                          backgroundColor: style.backgroundColor,
                          borderColor: style.borderColor,
                          flexGrow: weight,
                          flexBasis: `${Math.round(88 + weight * 26)}px`,
                        }}
                        className="group relative flex min-h-[78px] flex-col justify-between rounded-md border px-2.5 py-2 text-left transition-transform duration-150 hover:-translate-y-px hover:brightness-110 focus-visible:outline-2 focus-visible:outline-accent"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <span className="text-sm font-bold tracking-tight text-ink">
                            {baseSymbol(item)}
                          </span>
                          {style.boardTag ? (
                            <span
                              className={`rounded px-1 py-px text-[10px] font-semibold uppercase ${
                                style.boardTag === "Trần"
                                  ? "bg-ceil/25 text-ceil"
                                  : "bg-floor/25 text-floor"
                              }`}
                            >
                              {style.boardTag}
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium uppercase text-muted/85">
                              {exchangeLabel(item.exchange)}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-baseline justify-between gap-1.5 tabular-nums">
                          <span className={`text-xs font-semibold ${pctTone}`}>
                            {formatPct(item.change_1d_pct)}
                          </span>
                          <span className="truncate text-[11px] text-ink/85">
                            {formatCompactVnd(item.last_close_vnd)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {hovered && (
            <HeatmapTooltip
              item={hovered.item}
              x={hovered.x}
              y={hovered.y}
              width={hovered.width}
              height={hovered.height}
            />
          )}
        </div>
      )}
    </section>
  );
}

function HeatmapLegend() {
  const swatches = [
    { label: "Sàn", color: "var(--color-floor)" },
    { label: "Giảm", color: "var(--color-down)" },
    { label: "TC", color: "var(--color-flat)" },
    { label: "Tăng", color: "var(--color-up)" },
    { label: "Trần", color: "var(--color-ceil)" },
  ];
  return (
    <div className="hidden items-center gap-2 text-[11px] text-muted sm:flex" aria-hidden>
      {swatches.map((swatch) => (
        <span key={swatch.label} className="inline-flex items-center gap-1">
          <span
            className="size-2.5 rounded-xs"
            style={{ backgroundColor: swatch.color }}
          />
          {swatch.label}
        </span>
      ))}
    </div>
  );
}

function HeatmapTooltip({
  item,
  x,
  y,
  width,
  height,
}: {
  item: ScreenerItem;
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const tipW = 224;
  const tipH = 136;
  const gap = 14;
  const left = x + gap + tipW > width ? Math.max(4, x - tipW - gap) : x + gap;
  const top = y + gap + tipH > height ? Math.max(4, y - tipH - gap) : y + gap;

  const board = screenerBoardState(item);
  const dir = changeDirection(item.change_1d_pct);
  const tone = board ? STATE_TEXT[board] : dir ? CHANGE_TEXT[dir] : "text-muted";

  return (
    <div
      style={{ transform: `translate(${left}px, ${top}px)` }}
      className="pointer-events-none absolute left-0 top-0 z-20 w-56 rounded-lg border border-line bg-raised/95 px-3 py-2 text-xs shadow-xl shadow-black/40 backdrop-blur-sm"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold text-ink">{baseSymbol(item)}</span>
        <span className="text-[10px] uppercase tracking-wider text-muted">{item.sector}</span>
      </div>
      {item.name && item.asset_class === "stock" && (
        <div className="truncate text-[11px] text-muted">{item.name}</div>
      )}
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
        <dt className="text-muted">Giá VND</dt>
        <dd className="text-right font-medium text-ink">{formatVnd(item.last_close_vnd)}</dd>
        <dt className="text-muted">Biến động 1D</dt>
        <dd className={`text-right font-semibold ${tone}`}>{formatPct(item.change_1d_pct)}</dd>
        <dt className="text-muted">GTGD</dt>
        <dd className="text-right text-ink">{formatCompactVnd(item.turnover_vnd)}</dd>
        <dt className="text-muted">RSI (14)</dt>
        <dd className="text-right text-ink">
          {item.rsi_14 == null ? "—" : formatNumber(item.rsi_14, 1)}
        </dd>
      </dl>
    </div>
  );
}
