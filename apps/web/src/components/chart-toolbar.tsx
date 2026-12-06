"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import {
  changeDirection,
  formatCompactNumber,
  formatCompactVnd,
  formatDay,
  formatMonth,
  formatPct,
  formatVnd,
} from "@/lib/format";
import {
  INDICATORS,
  INDICATOR_COLORS,
  activeIndicators,
  toggleIndicator,
  type IndicatorId,
} from "@/lib/indicators";
import { baseSymbol } from "@/lib/instrument";
import { periodStats, type ChartWindow } from "@/lib/period-stats";
import type { Store } from "@/lib/store";
import { useTheme } from "@/lib/theme";

const TONE = { up: "text-up", down: "text-down", flat: "text-flat" } as const;

interface ChartToolbarProps {
  /** Candles on screen, published by the price chart. */
  visibleWindow: Store<ChartWindow | null>;
  /** The comparison chart has no candles: no statistics, no indicators. */
  comparing: boolean;
  /** No instrument selected yet. */
  disabled: boolean;
  onOpenDca: () => void;
}

/** Strip between the header and the chart: statistics of the visible period + tools. */
export default function ChartToolbar({
  visibleWindow,
  comparing,
  disabled,
  onOpenDca,
}: ChartToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2 sm:px-5">
      <div className="order-2 w-full min-w-0 lg:order-1 lg:w-auto lg:flex-1">
        {comparing ? (
          <p className="py-1.5 text-xs text-muted">
            Đang so sánh nhiều mã. Bỏ so sánh để xem thống kê theo kỳ và chỉ báo kỹ thuật.
          </p>
        ) : (
          <PeriodStatsBar store={visibleWindow} />
        )}
      </div>
      <div className="order-1 ml-auto flex shrink-0 items-center gap-2 lg:order-2">
        <IndicatorMenu disabled={comparing || disabled} />
        <button
          type="button"
          onClick={onOpenDca}
          disabled={disabled}
          title="Mua đều đặn một số tiền mỗi tháng / tuần: kết quả trên giá lịch sử thật"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40"
        >
          <CoinsIcon />
          Giả lập DCA
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Period statistics

/** "2026-11-09" -> "09/11/26": short enough to fit six figures on one line. */
function shortDay(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year.slice(2)}`;
}

const STAT_LABELS = [
  "Kỳ đang xem",
  "Biến động",
  "Cao nhất",
  "Thấp nhất",
  "Sụt giảm tối đa",
  "Thanh khoản TB",
] as const;

function PeriodStatsBar({ store }: { store: Store<ChartWindow | null> }) {
  const shown = store.use();
  const stats = shown ? periodStats(shown) : null;
  const monthly = shown?.series.interval === "1m";
  const date = monthly ? formatMonth : shortDay;
  const fullDate = monthly ? formatMonth : formatDay;
  const per = monthly ? "tháng" : "phiên";
  const unit = shown
    ? shown.series.asset_class === "stock"
      ? "cp"
      : baseSymbol(shown.series)
    : "";

  if (!stats || !shown) {
    return (
      <dl className="flex gap-x-5 overflow-x-auto" aria-busy="true">
        {STAT_LABELS.map((label) => (
          <Stat key={label} label={label} sub={" "}>
            <span className="text-muted">—</span>
          </Stat>
        ))}
      </dl>
    );
  }

  const direction = changeDirection(stats.changePct) ?? "flat";
  const drawdown = stats.drawdown;
  return (
    <dl
      className="flex gap-x-5 overflow-x-auto"
      aria-label="Thống kê các nến đang hiển thị trên biểu đồ"
    >
      <Stat
        label={STAT_LABELS[0]}
        title="Kéo hoặc phóng to / thu nhỏ biểu đồ, các số liệu sẽ tính lại theo các nến đang hiển thị"
        sub={`${date(stats.firstTime)} – ${date(stats.lastTime)}`}
      >
        {stats.count} {per}
      </Stat>
      <Stat
        label={STAT_LABELS[1]}
        title={`Giá đóng cửa ${fullDate(stats.last.time)} (${formatVnd(stats.last.price)}) so với ${
          shown.from === 0
            ? `giá mở cửa ${fullDate(stats.base.time)}`
            : `giá đóng cửa ${fullDate(stats.base.time)}, ${per} ngay trước kỳ`
        } (${formatVnd(stats.base.price)})`}
        sub={
          <span className={TONE[direction]}>
            {stats.change > 0 ? "+" : stats.change < 0 ? "−" : ""}
            {formatVnd(Math.abs(stats.change))}
          </span>
        }
      >
        <span className={TONE[direction]}>{formatPct(stats.changePct)}</span>
      </Stat>
      <Stat
        label={STAT_LABELS[2]}
        sub={date(stats.high.time)}
        title={`Giá cao nhất trong kỳ (đỉnh bóng nến), ngày ${fullDate(stats.high.time)}`}
      >
        {formatVnd(stats.high.price)}
      </Stat>
      <Stat
        label={STAT_LABELS[3]}
        sub={date(stats.low.time)}
        title={`Giá thấp nhất trong kỳ (đáy bóng nến), ngày ${fullDate(stats.low.time)}`}
      >
        {formatVnd(stats.low.price)}
      </Stat>
      <Stat
        label={STAT_LABELS[4]}
        title={
          drawdown
            ? `Giá đóng cửa giảm từ đỉnh ${formatVnd(drawdown.peak.price)} (${fullDate(
                drawdown.peak.time,
              )}) xuống ${formatVnd(drawdown.trough.price)} (${fullDate(drawdown.trough.time)})`
            : "Giá đóng cửa không lần nào thấp hơn đỉnh trước đó trong kỳ"
        }
        sub={drawdown ? `${date(drawdown.peak.time)} → ${date(drawdown.trough.time)}` : "Không giảm"}
      >
        <span className={drawdown ? "text-down" : ""}>
          {drawdown ? formatPct(drawdown.pct) : formatPct(0)}
        </span>
      </Stat>
      <Stat
        label={STAT_LABELS[5]}
        title={`Trung bình mỗi ${per}: giá trị giao dịch (giá đóng cửa × khối lượng) và khối lượng`}
        sub={`${formatCompactNumber(stats.avgVolume)} ${unit}/${per}`}
      >
        {formatCompactVnd(stats.avgTurnover)}/{per}
      </Stat>
    </dl>
  );
}

/** Label, figure, and a detail line (dates, ₫ change, volume). */
function Stat({
  label,
  sub,
  title,
  children,
}: {
  label: string;
  sub: ReactNode;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-col whitespace-nowrap tabular-nums" title={title}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-sm font-semibold leading-5 text-ink">{children}</dd>
      <dd className="text-[11px] leading-4 text-muted">{sub}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Indicator menu

function IndicatorMenu({ disabled }: { disabled: boolean }) {
  const active = activeIndicators.use();
  const theme = useTheme();
  const colors = INDICATOR_COLORS[theme ?? "dark"];
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const dismiss = useEffectEvent((refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  });

  // Click outside / Escape closes the menu.
  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) dismiss(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss(true);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const swatch = (id: IndicatorId) => {
    if (id === "macd") return [colors.macd, colors.signal];
    return [colors[id]];
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40 ${
          active.length > 0 && !disabled
            ? "border-accent/60 bg-accent/10 text-accent"
            : "border-line bg-canvas text-ink hover:border-accent hover:text-accent"
        }`}
      >
        <PulseIcon />
        Chỉ báo
        {active.length > 0 && !disabled && (
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-canvas">
            {active.length}
          </span>
        )}
        <ChevronIcon open={open} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Chọn chỉ báo kỹ thuật"
          className="absolute right-0 top-full z-40 mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-panel p-1.5 shadow-xl shadow-black/40"
        >
          {(["overlay", "pane"] as const).map((place) => (
            <fieldset key={place} className="py-1">
              <legend className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted">
                {place === "overlay" ? "Vẽ trên biểu đồ giá" : "Khung riêng bên dưới"}
              </legend>
              {INDICATORS.filter((item) => item.place === place).map((item) => {
                const checked = active.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-raised"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleIndicator(item.id)}
                      className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-medium text-ink">
                        {item.label}
                        <span aria-hidden className="flex gap-0.5">
                          {swatch(item.id).map((color) => (
                            <span
                              key={color}
                              className="h-0.5 w-3.5 rounded-full"
                              style={{ background: color }}
                            />
                          ))}
                        </span>
                      </span>
                      <span className="block text-xs text-muted">{item.description}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ))}
          {active.length > 0 && (
            <div className="border-t border-line px-2 pb-0.5 pt-1.5">
              <button
                type="button"
                onClick={() => activeIndicators.set([])}
                className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
              >
                Tắt tất cả
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PulseIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M1.5 9h3l2-5 3 8 2-5h3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={`size-3.5 text-muted transition-transform ${open ? "rotate-180" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CoinsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <ellipse cx="6" cy="4.5" rx="4" ry="2" />
      <path d="M2 4.5v3c0 1.1 1.8 2 4 2s4-.9 4-2v-3" />
      <path d="M6 9.5v2c0 1.1 1.8 2 4 2s4-.9 4-2v-3c0-1.1-1.8-2-4-2" />
    </svg>
  );
}
