"use client";

import {
  CrosshairMode,
  LineSeries,
  LineType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ChartSkeleton } from "@/components/chart-loading";
import DigitsInput from "@/components/digits-input";
import SegmentedControl, { type SegmentOption } from "@/components/segmented-control";
import type { Instrument, PriceSeries } from "@/lib/api";
import { chromeOptions, tickMarkFormatter, timeToIso } from "@/lib/chart";
import {
  DEFAULT_DCA_AMOUNT,
  MAX_DCA_AMOUNT,
  MIN_DCA_AMOUNT,
  periodStart,
  simulateDca,
  type DcaCycle,
  type DcaPeriod,
  type DcaPoint,
  type DcaResult,
} from "@/lib/dca";
import {
  changeDirection,
  formatCompactNumber,
  formatDay,
  formatNumber,
  formatPct,
  formatUnits,
  formatVnd,
  shiftMonths,
} from "@/lib/format";
import { baseSymbol, displayName } from "@/lib/instrument";
import type { ChartWindow } from "@/lib/period-stats";
import { shiftDays } from "@/lib/range";
import type { Store } from "@/lib/store";
import { currentTheme, useTheme, type Theme } from "@/lib/theme";

const CYCLE_OPTIONS: ReadonlyArray<SegmentOption<DcaCycle>> = [
  { value: "month", label: "Hằng tháng", title: "Mua vào phiên giao dịch đầu tiên của mỗi tháng" },
  { value: "week", label: "Hằng tuần", title: "Mua vào phiên giao dịch đầu tiên của mỗi tuần" },
];

type PeriodKey = "1" | "2" | "3" | "all" | "view";

function periodOptions(viewAvailable: boolean): ReadonlyArray<SegmentOption<PeriodKey>> {
  return [
    { value: "1", label: "1 năm" },
    { value: "2", label: "2 năm" },
    { value: "3", label: "3 năm" },
    { value: "all", label: "Tất cả", title: "Từ phiên đầu tiên có dữ liệu" },
    {
      value: "view",
      label: "Khung đang xem",
      title: viewAvailable
        ? "Đúng khoảng thời gian đang hiển thị trên biểu đồ nến"
        : "Chỉ có khi đang xem biểu đồ nến của mã này (không so sánh)",
      disabled: !viewAvailable,
    },
  ];
}

const toPeriod = (key: PeriodKey): DcaPeriod =>
  key === "all" || key === "view" ? key : (Number(key) as 1 | 2 | 3);

/** Lines of the result chart; the dashed muted line is the money put in. */
const DCA_COLORS: Record<Theme, { value: string; invested: string }> = {
  dark: { value: "#60a5fa", invested: "#8b95a7" },
  light: { value: "#2b5fd9", invested: "#586272" },
};

const TONE = { up: "text-up", down: "text-down", flat: "text-flat" } as const;

function parseAmount(input: string): number | null {
  const value = Number(input.replace(/\D/g, ""));
  return Number.isFinite(value) && value >= MIN_DCA_AMOUNT && value <= MAX_DCA_AMOUNT ? value : null;
}

function signedVnd(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatVnd(Math.abs(value))}`;
}

interface DcaDialogProps {
  open: boolean;
  onClose: () => void;
  instrument: Instrument | null;
  /** Daily candles of the instrument; `undefined` while loading. */
  series: PriceSeries | undefined;
  error: string | null;
  onRetry: () => void;
  /** Candles on the price chart, for "Khung đang xem". */
  visibleWindow: Store<ChartWindow | null>;
}

/** DCA simulator in a modal; the inputs are kept between openings. */
export default function DcaDialog({ open, onClose, ...panel }: DcaDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [amountInput, setAmountInput] = useState(String(DEFAULT_DCA_AMOUNT));
  const [cycle, setCycle] = useState<DcaCycle>("month");
  const [period, setPeriod] = useState<PeriodKey>("1");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="dca-title"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(60rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-line bg-panel p-0 text-ink shadow-2xl shadow-black/50 backdrop:bg-black/55 backdrop:backdrop-blur-[2px]"
    >
      {open && (
        <DcaPanel
          {...panel}
          amountInput={amountInput}
          onAmountInput={setAmountInput}
          cycle={cycle}
          onCycle={setCycle}
          period={period}
          onPeriod={setPeriod}
          onDismiss={() => ref.current?.close()}
        />
      )}
    </dialog>
  );
}

function DcaPanel({
  instrument,
  series,
  error,
  onRetry,
  visibleWindow,
  amountInput,
  onAmountInput,
  cycle,
  onCycle,
  period,
  onPeriod,
  onDismiss,
}: Omit<DcaDialogProps, "open" | "onClose"> & {
  amountInput: string;
  onAmountInput: (value: string) => void;
  cycle: DcaCycle;
  onCycle: (value: DcaCycle) => void;
  period: PeriodKey;
  onPeriod: (value: PeriodKey) => void;
  onDismiss: () => void;
}) {
  const shown = visibleWindow.use();
  const viewAvailable = shown !== null && shown.series.symbol === instrument?.symbol;
  const periodKey = period === "view" && !viewAvailable ? "1" : period;
  const amount = parseAmount(amountInput);
  const bars = series?.bars;

  // Dates the simulation covers.
  const span = useMemo(() => {
    if (!bars || bars.length === 0) return null;
    const last = bars[bars.length - 1].time;
    const chosen = toPeriod(periodKey);
    if (chosen === "all") return { from: bars[0].time, to: last };
    if (chosen === "view" && shown) {
      const first = shown.series.bars[shown.from].time;
      const end = shown.series.bars[shown.to].time;
      // Monthly candles are dated on the 1st: include the whole last month.
      const to = shown.series.interval === "1m" ? shiftDays(shiftMonths(end, 1), -1) : end;
      return { from: first, to };
    }
    return { from: periodStart(last, chosen === "view" ? 1 : chosen, cycle), to: last };
  }, [bars, periodKey, shown, cycle]);

  const result = useMemo(
    () => (bars && span && amount ? simulateDca(bars, { amount, cycle, ...span }) : null),
    [bars, span, amount, cycle],
  );

  const unit = instrument ? (instrument.asset_class === "stock" ? "cp" : baseSymbol(instrument)) : "";
  const historyStartsLater = bars && span && bars.length > 0 && bars[0].time > span.from;

  let body: ReactNode;
  if (error) {
    body = (
      <Notice>
        <p className="font-medium text-ink">Không tải được dữ liệu giá ngày</p>
        <p className="mt-1">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-md bg-accent/15 px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/25"
        >
          Thử lại
        </button>
      </Notice>
    );
  } else if (!bars) {
    body = (
      <div className="relative h-72 overflow-hidden rounded-xl border border-line" role="status">
        <span className="sr-only">Đang tải dữ liệu giá…</span>
        <ChartSkeleton />
      </div>
    );
  } else if (amount === null) {
    body = (
      <Notice>
        Nhập số tiền mỗi kỳ từ {formatVnd(MIN_DCA_AMOUNT)} đến {formatVnd(MAX_DCA_AMOUNT)}.
      </Notice>
    );
  } else if (!result) {
    body = <Notice>Không có phiên giao dịch nào trong khoảng thời gian này.</Notice>;
  } else {
    body = <DcaResultView result={result} amount={amount} unit={unit} cycle={cycle} />;
  }

  return (
    <div>
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h2 id="dca-title" className="text-lg font-semibold tracking-tight">
            Giả lập DCA{instrument ? ` · ${displayName(instrument)}` : ""}
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            Mua đều đặn một số tiền cố định, tính trên giá lịch sử thật
            {instrument?.name && instrument.asset_class === "stock" ? ` của ${instrument.name}` : ""}.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Đóng"
          className="grid size-8 shrink-0 place-items-center rounded-md text-xl leading-none text-muted hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          ×
        </button>
      </header>

      <div className="space-y-5 px-5 py-4">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <AmountInput value={amountInput} valid={amount !== null} onChange={onAmountInput} />
          <Field label="Chu kỳ mua">
            <SegmentedControl label="Chu kỳ mua" value={cycle} options={CYCLE_OPTIONS} onChange={onCycle} />
          </Field>
          <Field label="Khoảng thời gian">
            {/* Scrolls sideways on narrow phones instead of overflowing the dialog. */}
            <div className="max-w-full overflow-x-auto">
              <SegmentedControl
                label="Khoảng thời gian"
                value={periodKey}
                options={periodOptions(viewAvailable)}
                onChange={onPeriod}
              />
            </div>
          </Field>
        </div>
        {result && (
          <p className="text-xs text-muted">
            Mô phỏng từ {formatDay(result.buys[0].time)} đến {formatDay(result.lastTime)}
            {historyStartsLater && bars
              ? ` (dữ liệu của mã này chỉ có từ ${formatDay(bars[0].time)}).`
              : "."}
          </p>
        )}
        {body}
        <p className="text-xs leading-relaxed text-muted">
          Giả định mua ở giá đóng cửa của phiên giao dịch đầu tiên mỗi {cycle === "month" ? "tháng" : "tuần"},
          được mua số lẻ (không theo lô 100 cổ phiếu), chưa tính phí giao dịch, thuế và cổ tức.
          {series?.asset_class === "crypto" && series.usd_vnd_rate
            ? ` Giá crypto quy đổi sang VND theo tỷ giá ${formatNumber(series.usd_vnd_rate, 0)} ₫ cho toàn bộ lịch sử.`
            : ""}{" "}
          Kết quả trong quá khứ không đảm bảo cho tương lai và không phải khuyến nghị đầu tư.
        </p>
      </div>
    </div>
  );
}

function DcaResultView({
  result,
  amount,
  unit,
  cycle,
}: {
  result: DcaResult;
  amount: number;
  unit: string;
  cycle: DcaCycle;
}) {
  const direction = changeDirection(result.profitPct) ?? "flat";
  const priceVsCost = changeDirection(result.lastPrice - result.avgCost) ?? "flat";
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Tile label="Tổng vốn đã đầu tư" sub={`${formatVnd(amount)} × ${result.buys.length} lần`}>
          {formatVnd(result.invested)}
        </Tile>
        <Tile label="Giá trị danh mục" sub={`Theo giá ngày ${formatDay(result.lastTime)}`}>
          {formatVnd(result.value)}
        </Tile>
        <Tile
          label="Lãi / Lỗ ròng"
          sub={<span className={TONE[direction]}>{formatPct(result.profitPct)}</span>}
        >
          <span className={TONE[direction]}>{signedVnd(result.profit)}</span>
        </Tile>
        <Tile
          label="Giá vốn trung bình"
          sub={
            <>
              Giá hiện tại <span className={TONE[priceVsCost]}>{formatVnd(result.lastPrice)}</span>
            </>
          }
        >
          {formatVnd(result.avgCost)}
        </Tile>
        <Tile label="Số lượng tích lũy" sub={`Sau ${result.buys.length} lần mua ${cycle === "month" ? "hằng tháng" : "hằng tuần"}`}>
          {formatUnits(result.units)} {unit}
        </Tile>
      </dl>

      <DcaChart curve={result.curve} />
      <BuyHistory result={result} unit={unit} />
    </div>
  );
}

function Tile({ label, sub, children }: { label: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-canvas/60 px-3.5 py-3">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 text-base font-semibold tabular-nums text-ink wrap-anywhere">{children}</dd>
      <dd className="mt-0.5 text-xs tabular-nums text-muted">{sub}</dd>
    </div>
  );
}

/** Money put in (step line) vs what it is worth, one point per session. */
function DcaChart({ curve }: { curve: DcaPoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const valueRef = useRef<ISeriesApi<"Line"> | null>(null);
  const investedRef = useRef<ISeriesApi<"Line"> | null>(null);
  const indexRef = useRef(new Map<string, number>());
  const [hover, setHover] = useState<number | null>(null);
  const theme = useTheme();
  const colors = DCA_COLORS[theme ?? "dark"];

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const compact = { type: "custom", minMove: 1, formatter: (v: number) => formatCompactNumber(v) } as const;
    const chart = createChart(container, {
      autoSize: true,
      layout: { fontSize: 11, fontFamily: getComputedStyle(container).fontFamily, attributionLogo: true },
      rightPriceScale: { scaleMargins: { top: 0.1, bottom: 0.06 } },
      timeScale: { tickMarkFormatter, fixLeftEdge: true, fixRightEdge: true },
      crosshair: { mode: CrosshairMode.Magnet },
      localization: { locale: "vi-VN", timeFormatter: (time: Time) => formatDay(timeToIso(time)) },
      handleScroll: false,
      handleScale: false,
    });
    chart.applyOptions(chromeOptions(currentTheme()));
    const palette = DCA_COLORS[currentTheme()];
    investedRef.current = chart.addSeries(LineSeries, {
      color: palette.invested,
      lineWidth: 2,
      lineType: LineType.WithSteps,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: compact,
    });
    valueRef.current = chart.addSeries(LineSeries, {
      color: palette.value,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: compact,
    });
    const onMove = (param: MouseEventParams<Time>) => {
      const index = param.time !== undefined && param.point ? indexRef.current.get(timeToIso(param.time)) : undefined;
      setHover(index ?? null);
    };
    chart.subscribeCrosshairMove(onMove);
    chartRef.current = chart;
    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      chart.remove();
      chartRef.current = null;
      valueRef.current = null;
      investedRef.current = null;
    };
  }, []);

  useEffect(() => {
    indexRef.current = new Map(curve.map((point, i) => [point.time, i]));
    investedRef.current?.setData(curve.map((point) => ({ time: point.time, value: point.invested })));
    valueRef.current?.setData(curve.map((point) => ({ time: point.time, value: point.value })));
    chartRef.current?.timeScale().fitContent();
  }, [curve]);

  useEffect(() => {
    if (!theme) return;
    chartRef.current?.applyOptions(chromeOptions(theme));
    investedRef.current?.applyOptions({ color: DCA_COLORS[theme].invested });
    valueRef.current?.applyOptions({ color: DCA_COLORS[theme].value });
  }, [theme]);

  const point = curve[hover ?? curve.length - 1];
  const profit = point ? point.value - point.invested : 0;
  const direction = point ? (changeDirection(profit === 0 ? 0 : (profit / point.invested) * 100) ?? "flat") : "flat";

  return (
    <figure className="rounded-xl border border-line">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-3.5 py-2 text-xs tabular-nums">
        <span className="font-medium text-ink">{point ? formatDay(point.time) : "—"}</span>
        <LegendItem color={colors.value} label="Giá trị danh mục" value={point ? formatVnd(point.value) : "—"} />
        <LegendItem color={colors.invested} label="Tổng vốn đã bỏ ra" value={point ? formatVnd(point.invested) : "—"} step />
        {point && (
          <span className="text-muted">
            Lãi / Lỗ <span className={TONE[direction]}>{signedVnd(profit)}</span>
          </span>
        )}
      </figcaption>
      <div ref={containerRef} className="h-64 w-full sm:h-72" />
    </figure>
  );
}

function LegendItem({ color, label, value, step = false }: { color: string; label: string; value: string; step?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg aria-hidden viewBox="0 0 14 8" className="h-2 w-3.5" fill="none" stroke={color} strokeWidth="2">
        <path d={step ? "M0 7h5V1h9" : "M0 4h14"} />
      </svg>
      <span className="text-muted">{label}</span>
      <span className="font-medium text-ink">{value}</span>
    </span>
  );
}

const HISTORY_PREVIEW = 6;

function BuyHistory({ result, unit }: { result: DcaResult; unit: string }) {
  const [all, setAll] = useState(false);
  const rows = [...result.buys].reverse();
  const shown = all ? rows : rows.slice(0, HISTORY_PREVIEW);
  return (
    <section aria-labelledby="dca-history">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 id="dca-history" className="text-sm font-semibold">
          Lịch sử mua <span className="font-normal text-muted">({result.buys.length} lần, mới nhất trước)</span>
        </h3>
        {rows.length > HISTORY_PREVIEW && (
          <button
            type="button"
            onClick={() => setAll((value) => !value)}
            className="text-xs font-medium text-accent hover:underline"
          >
            {all ? "Thu gọn" : `Xem tất cả ${rows.length} lần mua`}
          </button>
        )}
      </div>
      <div className={`overflow-x-auto rounded-xl border border-line ${all ? "max-h-80 overflow-y-auto" : ""}`}>
        <table className="w-full min-w-[34rem] text-right text-xs tabular-nums">
          <thead className="sticky top-0 bg-raised text-[11px] uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">Ngày mua</th>
              <th scope="col" className="px-3 py-2 font-medium">Giá mua</th>
              <th scope="col" className="px-3 py-2 font-medium">Số lượng mua</th>
              <th scope="col" className="px-3 py-2 font-medium">Tổng vốn</th>
              <th scope="col" className="px-3 py-2 font-medium">Giá trị danh mục</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((buy) => {
              const worth = buy.totalUnits * buy.price;
              const direction = changeDirection(((worth - buy.invested) / buy.invested) * 100) ?? "flat";
              return (
                <tr key={buy.time}>
                  <td className="px-3 py-1.5 text-left text-ink">{formatDay(buy.time)}</td>
                  <td className="px-3 py-1.5">{formatVnd(buy.price)}</td>
                  <td className="px-3 py-1.5">
                    {formatUnits(buy.units)} {unit}
                  </td>
                  <td className="px-3 py-1.5">{formatVnd(buy.invested)}</td>
                  <td className={`px-3 py-1.5 ${TONE[direction]}`}>{formatVnd(worth)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-canvas/60 px-4 py-6 text-center text-sm text-muted">
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</span>
      {children}
    </div>
  );
}

function AmountInput({
  value,
  valid,
  onChange,
}: {
  value: string;
  valid: boolean;
  onChange: (digits: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted">Số tiền mỗi kỳ</span>
      <span
        className={`flex h-9 items-center rounded-md border bg-canvas px-2.5 transition-colors ${
          valid ? "border-line focus-within:border-accent" : "border-down"
        }`}
      >
        <DigitsInput
          autoComplete="off"
          spellCheck={false}
          placeholder="5.000.000"
          value={value}
          maxDigits={12}
          aria-invalid={!valid}
          onChange={onChange}
          className="w-32 bg-transparent text-right text-sm font-medium tabular-nums outline-none placeholder:text-muted/60"
        />
        <span className="ml-1.5 text-sm text-muted">₫</span>
      </span>
    </label>
  );
}
