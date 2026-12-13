"""Unit and endpoint tests for GET /api/screener and pure screener metrics (no DB)."""

from __future__ import annotations

import datetime as dt
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from eth_api.db.queries import (
    InstrumentBars,
    InstrumentInfo,
    build_recent_bars_query,
    group_recent_bars,
)
from eth_api.main import create_app
from eth_api.market import Bar
from eth_api.routers.market import get_market_repository
from eth_api.screener import (
    compute_rsi,
    compute_screener_metrics,
    compute_sma,
    sector_for,
)

FPT = InstrumentInfo(1, "FPT", "HOSE", "stock", "FPT Corporation", "VND")
BTC = InstrumentInfo(2, "BTCUSDT", "BINANCE", "crypto", "BTC", "USDT")
NEW = InstrumentInfo(3, "NEW", "HNX", "stock", None, "VND")


def make_bars(closes: list[float], volumes: list[float] | None = None) -> list[Bar]:
    start = dt.date(2026, 1, 1)
    vols = volumes if volumes is not None else [1000.0] * len(closes)
    out: list[Bar] = []
    for i, (c, v) in enumerate(zip(closes, vols, strict=True)):
        out.append(
            Bar(
                time=start + dt.timedelta(days=i),
                open=Decimal(str(c)),
                high=Decimal(str(round(c * 1.02, 4))),
                low=Decimal(str(round(c * 0.98, 4))),
                close=Decimal(str(c)),
                volume=Decimal(str(v)),
            )
        )
    return out


class FakeScreenerRepository:
    def __init__(self, instruments: list[InstrumentInfo], bars: dict[int, list[Bar]]) -> None:
        self.instruments = instruments
        self.bars = bars

    def list_recent_bars(
        self, sessions: int = 365, asset_class: str | None = None
    ) -> list[InstrumentBars]:
        rows: list[Any] = []
        for inst in self.instruments:
            if asset_class is not None and inst.asset_class != asset_class:
                continue
            recent = sorted(self.bars.get(inst.id, []), key=lambda b: b.time)[-sessions:]
            for b in recent or [None]:
                rows.append(
                    SimpleNamespace(
                        id=inst.id,
                        symbol=inst.symbol,
                        exchange=inst.exchange,
                        asset_class=inst.asset_class,
                        name=inst.name,
                        quote_currency=inst.quote_currency,
                        trade_date=b.time if b else None,
                        open=b.open if b else None,
                        high=b.high if b else None,
                        low=b.low if b else None,
                        close=b.close if b else None,
                        volume=b.volume if b else None,
                    )
                )
        return group_recent_bars(rows)


def make_client(repo: Any) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_market_repository] = lambda: repo
    return TestClient(app)


# --- Pure indicator helpers ---------------------------------------------------


def test_compute_sma_and_warmup() -> None:
    assert compute_sma([10.0, 20.0, 30.0, 40.0], 3) == [None, None, 20.0, 30.0]
    assert compute_sma([10.0, 20.0], 5) == [None, None]


def test_compute_rsi_extremes_and_warmup() -> None:
    # Need at least period + 1 bars.
    assert compute_rsi([100.0] * 14, 14) is None
    # Strictly rising -> RSI = 100.
    assert compute_rsi([float(i) for i in range(1, 20)], 14) == pytest.approx(100.0)
    # Strictly falling -> RSI = 0.
    assert compute_rsi([float(50 - i) for i in range(20)], 14) == pytest.approx(0.0)
    # Flat -> RSI = 50.
    assert compute_rsi([100.0] * 20, 14) == pytest.approx(50.0)


def test_sector_mapping_and_fallbacks() -> None:
    assert sector_for("fpt", "stock") == "Công nghệ"
    assert sector_for("VCB", "stock") == "Ngân hàng"
    assert sector_for("BTCUSDT", "crypto") == "Layer-1"
    assert sector_for("UNKNOWN", "stock") == "Khác"
    assert sector_for("NEWUSDT", "crypto") == "Crypto khác"


# --- Screener metrics ---------------------------------------------------------


def test_screener_metrics_full_series_and_volume_spike() -> None:
    # 60 rising sessions with a 2x volume spike on the latest bar.
    closes = [10000.0 + i * 100.0 for i in range(60)]
    volumes = [1000.0] * 59 + [2000.0]
    metrics = compute_screener_metrics(FPT, make_bars(closes, volumes), Decimal("25400"))

    assert metrics.symbol == "FPT"
    assert metrics.sector == "Công nghệ"
    assert metrics.last_close == pytest.approx(15900.0)
    assert metrics.last_close_vnd == pytest.approx(15900.0)
    assert metrics.prev_close == pytest.approx(15800.0)
    assert metrics.change_1d_pct == pytest.approx((15900.0 - 15800.0) / 15800.0 * 100, abs=1e-4)
    # 5 trading sessions back for stocks.
    assert metrics.change_1w_pct == pytest.approx((15900.0 - 15400.0) / 15400.0 * 100, abs=1e-4)
    # 21 trading sessions back for stocks.
    assert metrics.change_1m_pct == pytest.approx((15900.0 - 13800.0) / 13800.0 * 100, abs=1e-4)
    assert metrics.rsi_14 == pytest.approx(100.0)
    assert metrics.sma_20_vnd == pytest.approx(sum(closes[-20:]) / 20)
    assert metrics.sma_50_vnd == pytest.approx(sum(closes[-50:]) / 50)
    assert metrics.above_ma50 is True
    assert metrics.ma_cross is None
    # Avg volume over last 20 bars = (19*1000 + 2000)/20 = 1050; ratio = 2000 / 1050.
    assert metrics.avg_volume_20 == pytest.approx(1050.0)
    assert metrics.volume_ratio_20 == pytest.approx(2000.0 / 1050.0, abs=1e-4)
    assert metrics.high_52w_vnd == pytest.approx(15900.0 * 1.02)
    assert metrics.low_52w_vnd == pytest.approx(10000.0 * 0.98)
    assert metrics.from_52w_high_pct == pytest.approx(
        (15900.0 / (15900.0 * 1.02) - 1.0) * 100, abs=1e-3
    )


def test_screener_metrics_golden_and_death_cross() -> None:
    # SMA20 crosses above SMA50 on the last bar (95.0 < 96.8 -> 98.0 > 97.6).
    golden_closes = [100.0] * 35 + [80.0] * 18 + [140.0] * 6
    golden = compute_screener_metrics(FPT, make_bars(golden_closes), Decimal("25400"))
    assert golden.sma_20_vnd is not None and golden.sma_50_vnd is not None
    assert golden.sma_20_vnd > golden.sma_50_vnd
    assert golden.ma_cross == "golden"

    # Mirror: SMA20 crosses below SMA50 on the last bar.
    death_closes = [100.0] * 35 + [120.0] * 18 + [60.0] * 6
    death = compute_screener_metrics(FPT, make_bars(death_closes), Decimal("25400"))
    assert death.sma_20_vnd is not None and death.sma_50_vnd is not None
    assert death.sma_20_vnd < death.sma_50_vnd
    assert death.ma_cross == "death"


def test_screener_metrics_short_series_and_empty() -> None:
    empty = compute_screener_metrics(NEW, [], Decimal("25400"))
    assert empty.last_close_vnd is None
    assert empty.rsi_14 is None
    assert empty.above_ma50 is None
    assert empty.volume_ratio_20 is None

    short = compute_screener_metrics(FPT, make_bars([100.0, 110.0, 105.0]), Decimal("25400"))
    assert short.change_1d_pct == pytest.approx((105.0 - 110.0) / 110.0 * 100, abs=1e-4)
    assert short.change_1w_pct is None
    assert short.change_1m_pct is None
    assert short.rsi_14 is None
    assert short.sma_20_vnd is None
    assert short.sma_50_vnd is None
    assert short.above_ma50 is None
    assert short.volume_ratio_20 is None


def test_screener_metrics_crypto_vnd_conversion() -> None:
    closes = [100.0 + i for i in range(40)]
    metrics = compute_screener_metrics(BTC, make_bars(closes), Decimal("25000"))
    assert metrics.last_close == pytest.approx(139.0)
    assert metrics.last_close_vnd == pytest.approx(139.0 * 25000)
    assert metrics.sma_20_vnd == pytest.approx((sum(closes[-20:]) / 20) * 25000)
    # 7 calendar days back for crypto.
    assert metrics.change_1w_pct == pytest.approx((139.0 - 132.0) / 132.0 * 100, abs=1e-4)
    # 30 calendar days back for crypto.
    assert metrics.change_1m_pct == pytest.approx((139.0 - 109.0) / 109.0 * 100, abs=1e-4)


def test_recent_bars_query_compiles_with_filter() -> None:
    sql_all = str(build_recent_bars_query(sessions=365))
    assert "LATERAL" in sql_all.upper()
    sql_stock = str(build_recent_bars_query(sessions=100, asset_class="stock"))
    assert "asset_class" in sql_stock


# --- Endpoint GET /api/screener -----------------------------------------------


def test_screener_endpoint_returns_items_and_filters_asset_class() -> None:
    repo = FakeScreenerRepository(
        [FPT, BTC, NEW],
        {
            FPT.id: make_bars([80000.0 + i * 500.0 for i in range(55)]),
            BTC.id: make_bars([50000.0 - i * 100.0 for i in range(55)]),
        },
    )
    client = make_client(repo)

    res = client.get("/api/screener?usd_vnd_rate=26000")
    assert res.status_code == 200
    body = {item["symbol"]: item for item in res.json()}
    assert set(body) == {"FPT", "BTCUSDT", "NEW"}
    assert body["FPT"]["above_ma50"] is True
    assert body["BTCUSDT"]["above_ma50"] is False
    assert body["BTCUSDT"]["last_close_vnd"] == pytest.approx(body["BTCUSDT"]["last_close"] * 26000)
    assert body["NEW"]["last_close_vnd"] is None

    stocks_only = client.get("/api/screener?asset_class=stock")
    assert stocks_only.status_code == 200
    assert {item["symbol"] for item in stocks_only.json()} == {"FPT", "NEW"}

    assert client.get("/api/screener?asset_class=forex").status_code == 422
    assert client.get("/api/screener?usd_vnd_rate=0").status_code == 422


def test_screener_endpoint_db_error_503() -> None:
    class BrokenRepo:
        def list_recent_bars(self, sessions: int = 365, asset_class: str | None = None) -> Any:
            raise OperationalError("SELECT 1", {}, Exception("down"))

    client = make_client(BrokenRepo())
    assert client.get("/api/screener").status_code == 503
