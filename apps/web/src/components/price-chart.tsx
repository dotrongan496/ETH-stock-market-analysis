"use client";

import {
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type AutoscaleInfo,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  type LineSeriesPartialOptions,
  type MouseEventParams,
  type SeriesType,
  type Time,
} from "lightweight-charts";
import { useEffect, useEffectEvent, useRef } from "react";

import type { Interval, PriceBar, PriceSeries } from "@/lib/api";
import { chromeMuted, chromeOptions, formatTimeLabel, tickMarkFormatter, timeToIso } from "@/lib/chart";
import { formatNumber, formatPct, formatPrice, formatVnd, formatVolume } from "@/lib/format";
import {
  INDICATOR_COLORS,
  INDICATOR_INFO,
  indicatorValues,
  type IndicatorId,
  type IndicatorValues,
  type Line,
} from "@/lib/indicators";
import type { ChartWindow } from "@/lib/period-stats";
import {
  bandPct,
  priceLimits,
  priceState,
  type PriceLimits,
  type PriceState,
  type StockView,
} from "@/lib/price-limits";
import { rangeStartIndex, type ChartRange } from "@/lib/range";
import { currentTheme, useTheme, type Theme } from "@/lib/theme";

/** Fewer candles than this keep this width (empty space after them) instead of stretching. */
const MIN_VISIBLE_SLOTS = 10;

// Up / down candle colors are the same in both themes; the chart chrome follows the theme.
const COLORS = {
  up: "#22c55e",
  down: "#ef4444",
} as const;

/** "Thị trường" colors, read from the theme tokens (--color-ceil / --color-floor / --color-flat). */
function boardColors(): Record<PriceState, string> {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ceil: read("--color-ceil", "#d946ef"),
    floor: read("--color-floor", "#38bdf8"),
    ref: read("--color-flat", "#eab308"),
    up: COLORS.up,
    down: COLORS.down,
  };
}

/** "#rrggbb" -> "rgba(r, g, b, alpha)"; other formats are returned unchanged. */
function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return color;
  const n = parseInt(match[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Board state of every bar vs the previous close (its reference price); null for the first bar. */
interface Mark {
  limits: PriceLimits;
  state: PriceState;
}

function boardMarks(bars: PriceBar[], exchange: string): (Mark | null)[] {
  return bars.map((bar, index) => {
    const limits = index > 0 ? priceLimits(bars[index - 1].close, exchange) : null;
    return limits ? { limits, state: priceState(bar.close, limits) } : null;
  });
}

/** Candle color: by close vs open ("Giá trị"), or by close vs reference ("Thị trường"). */
function barColor(bar: PriceBar, mark: Mark | null | undefined, palette: Record<PriceState, string>) {
  if (mark) return palette[mark.state];
  return bar.close >= bar.open ? COLORS.up : COLORS.down;
}

function toCandle(bar: PriceBar, color: string): CandlestickData<Time> {
  return {
    time: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    color,
    borderColor: color,
    wickColor: color,
  };
}

/** Show the last `range` of bars, leaving a little room after the latest candle. */
function applyRange(chart: IChartApi, bars: PriceBar[], interval: Interval, range: ChartRange) {
  if (bars.length === 0) return;
  const last = bars.length - 1;
  const first = rangeStartIndex(bars, interval, range);
  const padding = Math.max(1, Math.round((last - first + 1) * 0.04));
  const to = Math.max(last + 0.5 + padding, first - 0.5 + MIN_VISIBLE_SLOTS);
  chart.timeScale().setVisibleLogicalRange({ from: first - 0.5, to });
}

function setText(root: HTMLElement, field: string, text: string, color?: string) {
  const element = root.querySelector<HTMLElement>(`[data-field="${field}"]`);
  if (!element) return;
  element.textContent = text;
  if (color !== undefined) element.style.color = color;
}

function signed(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatPrice(Math.abs(value))}`;
}

/** MACD in ₫: whole numbers from 100 up, else about three significant digits. */
function macdFormat(value: number): string {
  const abs = Math.abs(value);
  const digits =
    abs === 0 || abs >= 100 ? 0 : abs >= 1 ? 2 : Math.min(8, 2 - Math.floor(Math.log10(abs)));
  return `${value < 0 ? "−" : ""}${formatNumber(abs, digits)}`;
}
const oneDecimal = (value: number) => formatNumber(value, 1);

type ColorKey = keyof (typeof INDICATOR_COLORS)["dark"];

/** One number of an indicator, as shown in the legend and the tooltip. */
interface IndicatorField {
  key: string;
  /** Tooltip row label. */
  label: string;
  /** Line color, drawn as a swatch in the legend. */
  color?: ColorKey;
  /** Legend text before the value, for numbers without a line of their own. */
  short?: string;
  value: (values: IndicatorValues, index: number) => number | null;
  format: (value: number) => string;
}

const FIELDS: Record<IndicatorId, IndicatorField[]> = {
  ma20: [{ key: "ma20", label: "MA20", color: "ma20", value: (v, i) => v.ma20[i], format: formatPrice }],
  ma50: [{ key: "ma50", label: "MA50", color: "ma50", value: (v, i) => v.ma50[i], format: formatPrice }],
  ema200: [
    { key: "ema200", label: "EMA200", color: "ema200", value: (v, i) => v.ema200[i], format: formatPrice },
  ],
  bb: [
    { key: "bb-upper", label: "BB trên", color: "bb", value: (v, i) => v.bb.upper[i], format: formatPrice },
    { key: "bb-middle", label: "BB giữa", value: (v, i) => v.bb.middle[i], format: formatPrice },
    { key: "bb-lower", label: "BB dưới", value: (v, i) => v.bb.lower[i], format: formatPrice },
  ],
  rsi: [{ key: "rsi", label: "RSI 14", color: "rsi", value: (v, i) => v.rsi[i], format: oneDecimal }],
  macd: [
    { key: "macd", label: "MACD", color: "macd", value: (v, i) => v.macd.macd[i], format: macdFormat },
    { key: "signal", label: "Signal", color: "signal", value: (v, i) => v.macd.signal[i], format: macdFormat },
    {
      key: "hist",
      label: "Histogram",
      short: "Hist",
      value: (v, i) => v.macd.histogram[i],
      format: macdFormat,
    },
  ],
};

interface Shown {
  key: string;
  series: PriceSeries;
  bars: PriceBar[];
  interval: Interval;
  /** Index of each bar by date, for the tooltip. */
  index: Map<string, number>;
  /** Present in the "Thị trường" view. */
  marks: (Mark | null)[] | null;
  palette: Record<PriceState, string>;
  values: IndicatorValues;
}

/** Series drawn for one indicator, and the pane they are in (0: over the candles). */
interface Drawn {
  id: IndicatorId;
  pane: number;
  series: ISeriesApi<SeriesType>[];
}

/** MACD histogram, TradingView style: strong while moving away from zero, faded while shrinking. */
function histogramBars(line: Line, bars: PriceBar[]): HistogramData<Time>[] {
  const out: HistogramData<Time>[] = [];
  let previous: number | null = null;
  line.forEach((value, i) => {
    if (value === null) return;
    const strong = previous === null || (value >= 0 ? value >= previous : value <= previous);
    const color = withAlpha(value >= 0 ? COLORS.up : COLORS.down, strong ? 0.85 : 0.4);
    out.push({ time: bars[i].time, value, color });
    previous = value;
  });
  return out;
}

/** Add the series of every indicator switched on: overlays in pane 0, RSI / MACD below. */
function addIndicators(
  chart: IChartApi,
  ids: ReadonlyArray<IndicatorId>,
  shown: Shown,
  theme: Theme,
): Drawn[] {
  const colors = INDICATOR_COLORS[theme];
  const muted = chromeMuted(theme);
  const { bars, values } = shown;
  const points = (line: Line): LineData<Time>[] => {
    const out: LineData<Time>[] = [];
    line.forEach((value, i) => {
      if (value !== null) out.push({ time: bars[i].time, value });
    });
    return out;
  };
  const addLine = (line: Line, options: LineSeriesPartialOptions, pane = 0) => {
    const series = chart.addSeries(
      LineSeries,
      {
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        ...options,
      },
      pane,
    );
    series.setData(points(line));
    return series;
  };

  const drawn: Drawn[] = [];
  let pane = 0;
  for (const id of ids) {
    switch (id) {
      case "ma20":
      case "ma50":
      case "ema200":
        drawn.push({ id, pane: 0, series: [addLine(values[id], { color: colors[id] })] });
        break;
      case "bb": {
        const band = { color: colors.bb, lineWidth: 1 } as const;
        drawn.push({
          id,
          pane: 0,
          series: [
            addLine(values.bb.upper, band),
            addLine(values.bb.middle, { ...band, lineStyle: LineStyle.Dashed }),
            addLine(values.bb.lower, band),
          ],
        });
        break;
      }
      case "rsi": {
        pane += 1;
        const line = addLine(
          values.rsi,
          {
            color: colors.rsi,
            lastValueVisible: true,
            priceFormat: { type: "custom", minMove: 0.01, formatter: oneDecimal },
            // Always 0..100, so the 70 / 30 lines stay put.
            autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
          },
          pane,
        );
        for (const level of [70, 30]) {
          line.createPriceLine({
            price: level,
            color: muted,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
          });
        }
        drawn.push({ id, pane, series: [line] });
        break;
      }
      case "macd": {
        pane += 1;
        const priceFormat = { type: "custom", minMove: 0.000001, formatter: macdFormat } as const;
        const histogram = chart.addSeries(
          HistogramSeries,
          { priceFormat, priceLineVisible: false, lastValueVisible: false },
          pane,
        );
        histogram.setData(histogramBars(values.macd.histogram, bars));
        const macdLine = addLine(
          values.macd.macd,
          { color: colors.macd, lastValueVisible: true, priceFormat },
          pane,
        );
        const signal = addLine(
          values.macd.signal,
          { color: colors.signal, lastValueVisible: true, priceFormat },
          pane,
        );
        drawn.push({ id, pane, series: [histogram, macdLine, signal] });
        break;
      }
    }
  }
  return drawn;
}

interface PriceChartProps {
  /** Data to draw. `undefined` while loading: the previous candles stay on screen. */
  series: PriceSeries | undefined;
  range: ChartRange;
  /**
   * "market": VN price board colors. Each candle is colored against its reference price
   * (previous close): purple at the ceiling, light blue at the floor, yellow when unchanged.
   * The latest session's ceiling / floor / reference are drawn as lines. Daily VN stocks only.
   */
  view?: StockView;
  /** Indicators to draw, in menu order. */
  indicators?: ReadonlyArray<IndicatorId>;
  /** The candles on screen changed (range picker, drag, zoom, new data); null when none. */
  onWindowChange?: (window: ChartWindow | null) => void;
}

const NO_INDICATORS: ReadonlyArray<IndicatorId> = [];

export default function PriceChart({
  series,
  range,
  view = "value",
  indicators = NO_INDICATORS,
  onWindowChange,
}: PriceChartProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candlesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const limitLinesRef = useRef<IPriceLine[]>([]);
  /** Latest session's limits: kept inside the price scale so the three lines stay visible. */
  const latestLimitsRef = useRef<PriceLimits | null>(null);
  const shownRef = useRef<Shown | null>(null);
  const drawnRef = useRef<Drawn[]>([]);
  /** Keeps the RSI / MACD legends on top of their panes when panes are resized. */
  const observerRef = useRef<ResizeObserver | null>(null);
  const windowRef = useRef<ChartWindow | null>(null);
  const theme = useTheme();

  const applyRangeToShown = useEffectEvent(() => {
    const chart = chartRef.current;
    const shown = shownRef.current;
    if (chart && shown) applyRange(chart, shown.bars, shown.interval, range);
  });

  /** Tell the dashboard which candles are on screen, if that changed. */
  const publishWindow = useEffectEvent(() => {
    const chart = chartRef.current;
    const shown = shownRef.current;
    let next: ChartWindow | null = null;
    const visible = chart?.timeScale().getVisibleLogicalRange();
    if (shown && visible && shown.bars.length > 0) {
      // A candle counts as visible when its center is.
      const from = Math.max(0, Math.ceil(visible.from));
      const to = Math.min(shown.bars.length - 1, Math.floor(visible.to));
      if (from <= to) next = { series: shown.series, from, to };
    }
    const previous = windowRef.current;
    if (
      previous?.series === next?.series &&
      previous?.from === next?.from &&
      previous?.to === next?.to
    ) {
      return;
    }
    windowRef.current = next;
    onWindowChange?.(next);
  });

  /** Top of a pane, relative to the chart. */
  const paneTop = (paneIndex: number): number => {
    const element = chartRef.current?.panes()[paneIndex]?.getHTMLElement();
    const root = rootRef.current;
    if (!element || !root) return 0;
    return element.getBoundingClientRect().top - root.getBoundingClientRect().top;
  };

  const positionLegends = useEffectEvent(() => {
    const root = rootRef.current;
    const chart = chartRef.current;
    if (!root || !chart) return;
    const panes = chart.panes();
    for (const drawn of drawnRef.current) {
      if (drawn.pane === 0) continue;
      const legend = root.querySelector<HTMLElement>(`[data-pane-legend="${drawn.id}"]`);
      const element = panes[drawn.pane]?.getHTMLElement();
      if (!legend || !element) continue;
      observerRef.current?.observe(element);
      legend.style.top = `${paneTop(drawn.pane) + 6}px`;
      legend.style.visibility = "visible";
    }
  });

  /** Legend values: the hovered candle, else the latest one. */
  const updateLegend = useEffectEvent((index: number | null) => {
    const root = rootRef.current;
    const shown = shownRef.current;
    if (!root || !shown || shown.bars.length === 0) return;
    const at = index ?? shown.bars.length - 1;
    for (const id of indicators) {
      for (const field of FIELDS[id]) {
        const value = field.value(shown.values, at);
        setText(root, `lg-${field.key}`, value === null ? "—" : field.format(value));
      }
    }
  });

  const drawIndicators = useEffectEvent(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const drawn of drawnRef.current) for (const line of drawn.series) chart.removeSeries(line);
    drawnRef.current = [];
    const shown = shownRef.current;
    if (shown && shown.bars.length > 0) {
      drawnRef.current = addIndicators(chart, indicators, shown, currentTheme());
    }
    // Candles keep most of the height; each extra pane gets a share (drag the line to resize).
    const panes = chart.panes();
    panes.forEach((pane, i) => pane.setStretchFactor(i === 0 ? (panes.length > 2 ? 2.4 : 3) : 1));
    // Pane elements are laid out on the chart's next frame.
    const observer = observerRef.current;
    observer?.disconnect();
    if (rootRef.current) observer?.observe(rootRef.current);
    requestAnimationFrame(() => positionLegends());
    updateLegend(null);
  });

  const updateTooltip = useEffectEvent((param: MouseEventParams<Time>) => {
    const tooltip = tooltipRef.current;
    const container = containerRef.current;
    const candles = candlesRef.current;
    const volume = volumeRef.current;
    const shown = shownRef.current;
    if (!tooltip || !container || !candles || !volume || !shown) return;

    const candle = param.seriesData.get(candles) as CandlestickData<Time> | undefined;
    const barIndex = candle ? shown.index.get(timeToIso(candle.time)) : undefined;
    const point = param.point;
    updateLegend(point && barIndex !== undefined ? barIndex : null);
    if (!point || !candle || point.x < 0 || point.y < 0) {
      tooltip.style.display = "none";
      return;
    }
    const traded = param.seriesData.get(volume) as HistogramData<Time> | undefined;
    const interval = shown.interval;
    const bar = barIndex === undefined ? undefined : shown.bars[barIndex];
    const mark = barIndex === undefined ? null : (shown.marks?.[barIndex] ?? null);

    setText(
      tooltip,
      "date",
      `${interval === "1m" ? "Tháng" : "Ngày"} ${formatTimeLabel(candle.time, interval)}`,
    );
    setText(tooltip, "open", formatVnd(candle.open));
    setText(tooltip, "high", formatVnd(candle.high));
    setText(tooltip, "low", formatVnd(candle.low));
    setText(
      tooltip,
      "close",
      formatVnd(candle.close),
      bar ? barColor(bar, mark, shown.palette) : undefined,
    );
    setText(tooltip, "volume", traded ? formatVolume(traded.value) : "—");

    tooltip.querySelectorAll<HTMLElement>("[data-board]").forEach((rows) => {
      rows.style.display = shown.marks ? "contents" : "none";
    });
    if (shown.marks) {
      const { palette } = shown;
      if (mark) {
        const diff = candle.close - mark.limits.reference;
        setText(tooltip, "ref", formatVnd(mark.limits.reference));
        setText(tooltip, "ceil", formatVnd(mark.limits.ceiling));
        setText(tooltip, "floor", formatVnd(mark.limits.floor));
        setText(
          tooltip,
          "change",
          `${signed(diff)} (${formatPct((diff / mark.limits.reference) * 100)})`,
          palette[mark.state],
        );
      } else {
        for (const field of ["ref", "ceil", "floor", "change"]) setText(tooltip, field, "—");
      }
    }

    for (const id of indicators) {
      for (const field of FIELDS[id]) {
        const value = barIndex === undefined ? null : field.value(shown.values, barIndex);
        setText(tooltip, `tip-${field.key}`, value === null ? "—" : field.format(value));
      }
    }

    // Follow the cursor, flipping sides near the right/bottom edges. The point is relative
    // to the pane under the cursor (candles, RSI or MACD).
    tooltip.style.display = "block";
    const gap = 14;
    const top = paneTop(param.paneIndex ?? 0);
    let x = point.x + gap;
    let y = top + point.y + gap;
    if (x + tooltip.offsetWidth > container.clientWidth - 4) x = point.x - tooltip.offsetWidth - gap;
    if (y + tooltip.offsetHeight > container.clientHeight - 4) {
      y = top + point.y - tooltip.offsetHeight - gap;
    }
    tooltip.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
  });

  const clearWindow = useEffectEvent(() => {
    windowRef.current = null;
    onWindowChange?.(null);
  });

  // Create the chart once; it resizes itself with its container (autoSize).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        fontSize: 12,
        fontFamily: getComputedStyle(container).fontFamily,
        attributionLogo: true,
      },
      rightPriceScale: { scaleMargins: { top: 0.08, bottom: 0.26 } },
      timeScale: {
        rightOffset: 4,
        minBarSpacing: 0.5,
        tickMarkFormatter,
      },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { locale: "vi-VN", timeFormatter: (time: Time) => formatTimeLabel(time, "1d") },
      kineticScroll: { mouse: true, touch: true },
    });
    chart.applyOptions(chromeOptions(currentTheme()));

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: COLORS.up,
      downColor: COLORS.down,
      borderUpColor: COLORS.up,
      borderDownColor: COLORS.down,
      wickUpColor: COLORS.up,
      wickDownColor: COLORS.down,
      priceFormat: {
        type: "custom",
        minMove: 0.0001,
        // The bottom margin kept free for volume can push the scale below zero on wide
        // ranges (e.g. BTC monthly, "Tất cả"): prices are never negative, so hide those labels.
        formatter: (price: number) => (price < 0 ? "" : formatPrice(price)),
        tickmarksFormatter: (prices: number[]) =>
          prices.map((price) => (price < 0 ? "" : formatPrice(price))),
      },
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        const limits = latestLimitsRef.current;
        if (!info?.priceRange || !limits) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(info.priceRange.minValue, limits.floor),
            maxValue: Math.max(info.priceRange.maxValue, limits.ceiling),
          },
        };
      },
    });

    // Volume on its own invisible scale, squeezed into the bottom 20% of the chart.
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });

    const onCrosshairMove = (param: MouseEventParams<Time>) => updateTooltip(param);
    chart.subscribeCrosshairMove(onCrosshairMove);
    // Range picker, drag, zoom: the period statistics follow the candles on screen.
    const onVisibleRange = () => publishWindow();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleRange);
    const observer = new ResizeObserver(() => positionLegends());
    observer.observe(container);

    chartRef.current = chart;
    candlesRef.current = candles;
    volumeRef.current = volume;
    observerRef.current = observer;

    return () => {
      observer.disconnect();
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleRange);
      chart.remove();
      chartRef.current = null;
      candlesRef.current = null;
      volumeRef.current = null;
      observerRef.current = null;
      shownRef.current = null;
      drawnRef.current = [];
      limitLinesRef.current = [];
      latestLimitsRef.current = null;
      clearWindow();
    };
  }, []);

  // New data, other view or theme. Same symbol + interval (e.g. another USDT rate, "Giá trị" ->
  // "Thị trường"): keep the user's zoom/pan.
  useEffect(() => {
    const chart = chartRef.current;
    const candles = candlesRef.current;
    const volume = volumeRef.current;
    if (!series || !chart || !candles || !volume) return;

    const key = `${series.symbol}|${series.interval}`;
    const keepView =
      shownRef.current?.key === key ? chart.timeScale().getVisibleLogicalRange() : null;

    const board =
      view === "market" && series.interval === "1d" && bandPct(series.exchange) !== null;
    const marks = board ? boardMarks(series.bars, series.exchange) : null;
    const palette = boardColors();

    candles.setData(
      series.bars.map((bar, i) => toCandle(bar, barColor(bar, marks?.[i], palette))),
    );
    volume.setData(
      series.bars.map((bar, i) => ({
        time: bar.time,
        value: bar.volume,
        color: withAlpha(barColor(bar, marks?.[i], palette), 0.5),
      })),
    );

    // Ceiling / floor / reference of the latest session.
    for (const line of limitLinesRef.current) candles.removePriceLine(line);
    const latest = marks?.[marks.length - 1]?.limits ?? null;
    latestLimitsRef.current = latest;
    limitLinesRef.current = latest
      ? [
          { price: latest.ceiling, color: palette.ceil },
          { price: latest.floor, color: palette.floor },
          { price: latest.reference, color: palette.ref },
        ].map((line) =>
          candles.createPriceLine({
            ...line,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
          }),
        )
      : [];
    // Up / down price line of the last candle would sit on top of the TC / Trần / Sàn labels.
    candles.applyOptions({ priceLineVisible: !latest });

    chart.applyOptions({
      localization: { timeFormatter: (time: Time) => formatTimeLabel(time, series.interval) },
    });
    shownRef.current = {
      key,
      series,
      bars: series.bars,
      interval: series.interval,
      index: new Map(series.bars.map((bar, i) => [bar.time, i])),
      marks,
      palette,
      values: indicatorValues(series.bars.map((bar) => bar.close)),
    };
    drawIndicators();

    if (keepView) chart.timeScale().setVisibleLogicalRange(keepView);
    else applyRangeToShown();
    // Same window with new prices (USDT rate) fires no range event.
    publishWindow();
  }, [series, view, theme]);

  // Indicators switched on / off.
  const indicatorsKey = indicators.join(",");
  useEffect(() => {
    drawIndicators();
  }, [indicatorsKey]);

  // Theme switch flipped.
  useEffect(() => {
    if (theme) chartRef.current?.applyOptions(chromeOptions(theme));
  }, [theme]);

  // Range picker (N ngày / tháng / năm).
  useEffect(() => {
    applyRangeToShown();
    publishWindow();
  }, [range]);

  const colors = INDICATOR_COLORS[theme ?? "dark"];
  const overlays = indicators.filter((id) => INDICATOR_INFO[id].place === "overlay");
  const paneIndicators = indicators.filter((id) => INDICATOR_INFO[id].place === "pane");

  return (
    <div ref={rootRef} className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />

      {/* Legends: value of each indicator at the hovered candle, else the latest one. */}
      {overlays.length > 0 && (
        <div className="pointer-events-none absolute left-2 top-2 z-[5] flex max-w-[calc(100%-6rem)] flex-wrap gap-1">
          {overlays.map((id) => (
            <Legend key={id} id={id} colors={colors} />
          ))}
        </div>
      )}
      {paneIndicators.map((id) => (
        <div
          key={id}
          data-pane-legend={id}
          className="pointer-events-none invisible absolute left-2 top-0 z-[5] flex max-w-[calc(100%-6rem)]"
        >
          <Legend id={id} colors={colors} />
        </div>
      ))}

      <div
        ref={tooltipRef}
        className="pointer-events-none absolute left-0 top-0 z-10 hidden min-w-52 rounded-lg border border-line bg-raised/95 px-3 py-2 text-xs shadow-xl shadow-black/40 backdrop-blur-sm"
      >
        <div data-field="date" className="mb-1.5 font-semibold text-ink" />
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 tabular-nums">
          <div data-board className="hidden">
            <dt className="text-muted">Tham chiếu</dt>
            <dd data-field="ref" className="text-right text-flat" />
            <dt className="text-muted">Trần</dt>
            <dd data-field="ceil" className="text-right text-ceil" />
            <dt className="text-muted">Sàn</dt>
            <dd data-field="floor" className="text-right text-floor" />
          </div>
          <dt className="text-muted">Mở</dt>
          <dd data-field="open" className="text-right" />
          <dt className="text-muted">Cao</dt>
          <dd data-field="high" className="text-right" />
          <dt className="text-muted">Thấp</dt>
          <dd data-field="low" className="text-right" />
          <dt className="text-muted">Đóng</dt>
          <dd data-field="close" className="text-right font-semibold" />
          <div data-board className="hidden">
            <dt className="text-muted">Thay đổi</dt>
            <dd data-field="change" className="text-right" />
          </div>
          <dt className="text-muted">Khối lượng</dt>
          <dd data-field="volume" className="text-right" />
        </dl>
        {indicators.length > 0 && (
          <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 border-t border-line pt-1.5 tabular-nums">
            {indicators.flatMap((id) =>
              FIELDS[id].map((field) => (
                <div key={field.key} className="contents">
                  <dt className="flex items-center gap-1.5 text-muted">
                    {field.color && <Swatch color={colors[field.color]} />}
                    {field.label}
                  </dt>
                  <dd data-field={`tip-${field.key}`} className="text-right" />
                </div>
              )),
            )}
          </dl>
        )}
      </div>
    </div>
  );
}

function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: color }} />;
}

/** "MA20 ▬ 85.900", "BB 20 2 ▬ 86.100 / 84.000 / 82.000", "MACD … ▬ 12 ▬ 10 Hist 2". */
function Legend({ id, colors }: { id: IndicatorId; colors: Record<ColorKey, string> }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded bg-canvas/75 px-1.5 py-0.5 text-[11px] tabular-nums">
      <span className="font-medium text-muted">{INDICATOR_INFO[id].short}</span>
      {FIELDS[id].map((field, i) => (
        <span key={field.key} className="inline-flex items-center gap-1">
          {field.color ? (
            <Swatch color={colors[field.color]} />
          ) : field.short ? (
            <span className="text-muted">{field.short}</span>
          ) : i > 0 ? (
            <span className="text-muted">/</span>
          ) : null}
          <span data-field={`lg-${field.key}`} className="text-ink">
            —
          </span>
        </span>
      ))}
    </span>
  );
}
