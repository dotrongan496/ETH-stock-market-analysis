"use client";

import { useState, type ReactNode } from "react";

import DigitsInput from "@/components/digits-input";
import MarketHeatmap from "@/components/market-heatmap";
import MarketScreener from "@/components/market-screener";
import SegmentedControl, { type SegmentOption } from "@/components/segmented-control";
import type { ScreenerItem } from "@/lib/api";
import { formatCompactVnd } from "@/lib/format";
import { filterScreener, marketBreadth, type AssetFilter } from "@/lib/screener";

const ASSET_OPTIONS: ReadonlyArray<SegmentOption<AssetFilter>> = [
  { value: "all", label: "Tất cả" },
  { value: "stock", label: "Cổ phiếu VN" },
  { value: "crypto", label: "Crypto" },
];

interface MarketOverviewProps {
  items: ScreenerItem[] | null;
  loading: boolean;
  error: string | null;
  rateInput: string;
  rateValid: boolean;
  onRateInput: (digits: string) => void;
  onSelect: (item: ScreenerItem) => void;
  onRetry: () => void;
  account: ReactNode;
}

export default function MarketOverview({
  items,
  loading,
  error,
  rateInput,
  rateValid,
  onRateInput,
  onSelect,
  onRetry,
  account,
}: MarketOverviewProps) {
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");

  const visible = items ? filterScreener(items, assetFilter, []) : [];
  const breadth = marketBreadth(visible);
  const breadthTotal = breadth.advancing + breadth.unchanged + breadth.declining;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-3 border-b border-line px-4 py-4 sm:px-5">
        <div className="col-start-2 row-start-1 justify-self-end">{account}</div>
        <div className="col-start-1 row-start-1 min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-ink">Tổng quan thị trường</h1>
          <p className="mt-0.5 text-xs text-muted">
            Bản đồ nhiệt theo nhóm ngành &amp; bộ lọc kỹ thuật quy đổi VND
          </p>
        </div>

        <div className="col-span-2 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
                Nhóm tài sản
              </span>
              <SegmentedControl
                label="Lọc nhóm tài sản"
                value={assetFilter}
                options={ASSET_OPTIONS}
                onChange={setAssetFilter}
              />
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
                Tỷ giá USDT → VND
              </span>
              <span
                className={`flex h-9 items-center rounded-md border bg-canvas px-2.5 transition-colors ${
                  rateValid ? "border-line focus-within:border-accent" : "border-down"
                }`}
              >
                <DigitsInput
                  value={rateInput}
                  onChange={onRateInput}
                  maxDigits={7}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="25.400"
                  aria-invalid={!rateValid}
                  title={
                    rateValid
                      ? "Áp dụng cho giá Crypto (USDT)"
                      : "Nhập số nguyên dương, tối đa 1.000.000"
                  }
                  className="w-20 bg-transparent text-right text-sm font-medium tabular-nums outline-none placeholder:text-muted/60"
                />
                <span className="ml-1.5 text-sm text-muted">₫</span>
              </span>
            </label>
          </div>

          {items && (
            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-up">▲ {breadth.advancing} tăng</span>
                  <span className="text-flat">■ {breadth.unchanged} TC</span>
                  <span className="font-semibold text-down">▼ {breadth.declining} giảm</span>
                </div>
                {breadthTotal > 0 && (
                  <div className="flex h-1.5 w-44 overflow-hidden rounded-full bg-raised">
                    <div
                      className="bg-up"
                      style={{ width: `${(breadth.advancing / breadthTotal) * 100}%` }}
                    />
                    <div
                      className="bg-flat"
                      style={{ width: `${(breadth.unchanged / breadthTotal) * 100}%` }}
                    />
                    <div
                      className="bg-down"
                      style={{ width: `${(breadth.declining / breadthTotal) * 100}%` }}
                    />
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end">
                <span className="text-[11px] uppercase tracking-wide text-muted">
                  Tổng GTGD phiên
                </span>
                <span className="text-sm font-semibold text-ink">
                  {formatCompactVnd(breadth.totalTurnoverVnd)}
                </span>
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {loading && (
          <div
            aria-hidden
            className="loading-bar pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-accent/15"
          />
        )}

        {error && !items ? (
          <div className="mx-auto my-12 max-w-md rounded-lg border border-line bg-panel p-5 text-center shadow-lg">
            <p className="font-medium text-ink">Không tải được dữ liệu tổng quan</p>
            <p className="mt-1.5 text-sm text-muted">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 rounded-md bg-accent/15 px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/25"
            >
              Thử lại
            </button>
          </div>
        ) : !items ? (
          <OverviewSkeleton />
        ) : (
          <div className="space-y-4 pb-4">
            {error && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">
                <span>Không làm mới được dữ liệu: {error}</span>
                <button
                  type="button"
                  onClick={onRetry}
                  className="font-semibold underline underline-offset-2"
                >
                  Thử lại
                </button>
              </div>
            )}
            <MarketHeatmap items={visible} onSelect={onSelect} />
            <MarketScreener items={items} assetFilter={assetFilter} onSelect={onSelect} />
          </div>
        )}
      </div>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="rounded-xl border border-line bg-panel p-4">
        <div className="mb-3 h-4 w-36 animate-pulse rounded bg-raised" />
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-raised" />
          ))}
        </div>
      </div>
      <div className="rounded-xl border border-line bg-panel p-4">
        <div className="mb-3 h-4 w-44 animate-pulse rounded bg-raised" />
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-raised" />
          ))}
        </div>
      </div>
    </div>
  );
}
