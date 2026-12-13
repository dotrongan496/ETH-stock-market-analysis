"""Pure screener and overview analytics computed from recent daily OHLCV bars.

Kept free of I/O so every indicator and edge case can be unit-tested without a DB.
Indicator formulas (SMA, Wilder RSI) mirror `apps/web/src/lib/indicators.ts`.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from eth_api.db.queries import InstrumentInfo
from eth_api.market import Bar, UnsupportedCurrencyError, vnd_factor

# 365 daily sessions cover a full 52-week window for both 365-day crypto and ~250-day stocks.
SCREENER_SESSIONS = 365

MaCross = Literal["golden", "death"]

# Sector labels displayed in the Heatmap and Screener for the tracked watchlist.
SECTOR_BY_SYMBOL: dict[str, str] = {
    # VN Stocks
    "VCB": "Ngân hàng",
    "TCB": "Ngân hàng",
    "SSI": "Chứng khoán",
    "SHS": "Chứng khoán",
    "FPT": "Công nghệ",
    "HPG": "Thép",
    "MWG": "Bán lẻ",
    "VNM": "Tiêu dùng",
    "PVS": "Dầu khí",
    "ACV": "Hàng không",
    # Crypto
    "BTCUSDT": "Layer-1",
    "ETHUSDT": "Layer-1",
    "BNBUSDT": "Layer-1",
    "SOLUSDT": "Layer-1",
    "ADAUSDT": "Layer-1",
    "AVAXUSDT": "Layer-1",
    "TRXUSDT": "Layer-1",
    "XRPUSDT": "Thanh toán",
    "LINKUSDT": "Hạ tầng",
    "DOGEUSDT": "Meme",
}


@dataclass(frozen=True, slots=True)
class ScreenerMetrics:
    """Latest quote and technical snapshot of one instrument, prices in VND."""

    symbol: str
    exchange: str
    asset_class: str
    name: str | None
    quote_currency: str
    sector: str
    last_trade_date: dt.date | None
    last_close: float | None
    last_close_vnd: float | None
    prev_close: float | None
    change_1d_pct: float | None
    change_1w_pct: float | None
    change_1m_pct: float | None
    last_volume: float | None
    turnover_vnd: float | None
    rsi_14: float | None
    sma_20_vnd: float | None
    sma_50_vnd: float | None
    above_ma50: bool | None
    ma_cross: MaCross | None
    avg_volume_20: float | None
    volume_ratio_20: float | None
    high_52w_vnd: float | None
    low_52w_vnd: float | None
    from_52w_high_pct: float | None


def sector_for(symbol: str, asset_class: str) -> str:
    """Return the Vietnamese sector label for a symbol."""
    found = SECTOR_BY_SYMBOL.get(symbol.upper())
    if found is not None:
        return found
    return "Crypto khác" if asset_class == "crypto" else "Khác"


def compute_sma(values: Sequence[float], period: int) -> list[float | None]:
    """Simple moving average aligned with `values` (None during warm-up)."""
    n = len(values)
    out: list[float | None] = [None] * n
    if period <= 0 or n < period:
        return out
    window_sum = 0.0
    for i, val in enumerate(values):
        window_sum += val
        if i >= period:
            window_sum -= values[i - period]
        if i >= period - 1:
            out[i] = window_sum / period
    return out


def compute_rsi(values: Sequence[float], period: int = 14) -> float | None:
    """Latest Relative Strength Index with Wilder's smoothing (0..100).

    Matches `rsi()` in `apps/web/src/lib/indicators.ts`.
    """
    if period <= 0 or len(values) <= period:
        return None
    gain = 0.0
    loss = 0.0
    for i in range(1, period + 1):
        delta = values[i] - values[i - 1]
        if delta > 0:
            gain += delta
        else:
            loss -= delta
    gain /= period
    loss /= period

    for i in range(period + 1, len(values)):
        delta = values[i] - values[i - 1]
        gain = (gain * (period - 1) + max(delta, 0.0)) / period
        loss = (loss * (period - 1) + max(-delta, 0.0)) / period

    if loss == 0.0:
        return 50.0 if gain == 0.0 else 100.0
    rs = gain / loss
    return 100.0 - 100.0 / (1.0 + rs)


def _pct_return(closes: Sequence[float], steps_back: int) -> float | None:
    if len(closes) <= steps_back:
        return None
    base = closes[-1 - steps_back]
    if base <= 0:
        return None
    return (closes[-1] - base) / base * 100.0


def _recent_ma_cross(
    fast: Sequence[float | None],
    slow: Sequence[float | None],
    lookback: int = 3,
) -> MaCross | None:
    """Detect whether `fast` crossed above/below `slow` within the last `lookback` sessions."""
    n = len(fast)
    if n < 2:
        return None
    start = max(1, n - lookback)
    for i in range(n - 1, start - 1, -1):
        f_cur, s_cur = fast[i], slow[i]
        f_prev, s_prev = fast[i - 1], slow[i - 1]
        if f_cur is None or s_cur is None or f_prev is None or s_prev is None:
            continue
        if f_prev <= s_prev and f_cur > s_cur:
            return "golden"
        if f_prev >= s_prev and f_cur < s_cur:
            return "death"
    return None


def _round_opt(value: float | None, digits: int = 4) -> float | None:
    return round(value, digits) if value is not None else None


def compute_screener_metrics(
    inst: InstrumentInfo,
    bars: Sequence[Bar],
    usd_vnd_rate: Decimal,
) -> ScreenerMetrics:
    """Compute screener indicators and VND-converted snapshot for one instrument."""
    sector = sector_for(inst.symbol, inst.asset_class)
    ordered = sorted(bars, key=lambda b: b.time)
    if not ordered:
        return ScreenerMetrics(
            symbol=inst.symbol,
            exchange=inst.exchange,
            asset_class=inst.asset_class,
            name=inst.name,
            quote_currency=inst.quote_currency,
            sector=sector,
            last_trade_date=None,
            last_close=None,
            last_close_vnd=None,
            prev_close=None,
            change_1d_pct=None,
            change_1w_pct=None,
            change_1m_pct=None,
            last_volume=None,
            turnover_vnd=None,
            rsi_14=None,
            sma_20_vnd=None,
            sma_50_vnd=None,
            above_ma50=None,
            ma_cross=None,
            avg_volume_20=None,
            volume_ratio_20=None,
            high_52w_vnd=None,
            low_52w_vnd=None,
            from_52w_high_pct=None,
        )

    try:
        factor: float | None = float(vnd_factor(inst.quote_currency, usd_vnd_rate))
    except UnsupportedCurrencyError:
        factor = None

    closes = [float(b.close) for b in ordered]
    highs = [float(b.high) for b in ordered]
    lows = [float(b.low) for b in ordered]
    volumes = [float(b.volume) for b in ordered]

    last_bar = ordered[-1]
    last_close = closes[-1]
    prev_close = closes[-2] if len(closes) >= 2 else None
    last_volume = volumes[-1]

    last_close_vnd = last_close * factor if factor is not None else None
    turnover_vnd = last_close_vnd * last_volume if last_close_vnd is not None else None

    is_crypto = inst.asset_class == "crypto"
    week_steps = 7 if is_crypto else 5
    month_steps = 30 if is_crypto else 21
    year_window = 365 if is_crypto else 252

    change_1d = _pct_return(closes, 1)
    change_1w = _pct_return(closes, week_steps)
    change_1m = _pct_return(closes, month_steps)

    rsi_14 = compute_rsi(closes, 14)
    sma20_line = compute_sma(closes, 20)
    sma50_line = compute_sma(closes, 50)
    raw_sma20 = sma20_line[-1]
    raw_sma50 = sma50_line[-1]

    sma_20_vnd = raw_sma20 * factor if raw_sma20 is not None and factor is not None else None
    sma_50_vnd = raw_sma50 * factor if raw_sma50 is not None and factor is not None else None
    above_ma50 = (last_close > raw_sma50) if raw_sma50 is not None else None
    ma_cross = _recent_ma_cross(sma20_line, sma50_line, lookback=3)

    avg_vol_20: float | None = None
    vol_ratio_20: float | None = None
    if len(volumes) >= 20:
        avg_vol_20 = sum(volumes[-20:]) / 20.0
        if avg_vol_20 > 0:
            vol_ratio_20 = last_volume / avg_vol_20

    recent_highs = highs[-year_window:]
    recent_lows = lows[-year_window:]
    raw_high_52w = max(recent_highs)
    raw_low_52w = min(recent_lows)
    high_52w_vnd = raw_high_52w * factor if factor is not None else None
    low_52w_vnd = raw_low_52w * factor if factor is not None else None
    from_52w_high_pct = (
        (last_close / raw_high_52w - 1.0) * 100.0 if raw_high_52w > 0 else None
    )

    return ScreenerMetrics(
        symbol=inst.symbol,
        exchange=inst.exchange,
        asset_class=inst.asset_class,
        name=inst.name,
        quote_currency=inst.quote_currency,
        sector=sector,
        last_trade_date=last_bar.time,
        last_close=last_close,
        last_close_vnd=last_close_vnd,
        prev_close=prev_close,
        change_1d_pct=_round_opt(change_1d, 4),
        change_1w_pct=_round_opt(change_1w, 4),
        change_1m_pct=_round_opt(change_1m, 4),
        last_volume=last_volume,
        turnover_vnd=turnover_vnd,
        rsi_14=_round_opt(rsi_14, 2),
        sma_20_vnd=sma_20_vnd,
        sma_50_vnd=sma_50_vnd,
        above_ma50=above_ma50,
        ma_cross=ma_cross,
        avg_volume_20=avg_vol_20,
        volume_ratio_20=_round_opt(vol_ratio_20, 4),
        high_52w_vnd=high_52w_vnd,
        low_52w_vnd=low_52w_vnd,
        from_52w_high_pct=_round_opt(from_52w_high_pct, 4),
    )
