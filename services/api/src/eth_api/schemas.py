"""Response models for the market-data endpoints.

Prices are serialized as JSON numbers (not strings) so charting libraries can
consume them directly. All prices are in VND after conversion.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, Field

Interval = Literal["1d", "1m"]


class InstrumentOut(BaseModel):
    """An instrument with its latest close converted to VND."""

    symbol: str
    exchange: str
    asset_class: str
    name: str | None
    quote_currency: str
    last_trade_date: dt.date | None = Field(description="Latest session with data")
    last_close: float | None = Field(description="Latest close in the quote currency")
    last_close_vnd: float | None = Field(description="Latest close converted to VND")
    prev_close: float | None = Field(
        default=None,
        description="Previous session's close in the quote currency (VN stocks: reference price)",
    )
    change_pct: float | None = Field(description="% change of the close vs the previous session")
    last_volume: float | None = Field(
        default=None, description="Traded quantity in the latest session (shares or coins)"
    )
    turnover_vnd: float | None = Field(
        default=None, description="Traded value of the latest session in VND (close x volume)"
    )


class PriceBarOut(BaseModel):
    """One OHLCV candle; `time` is the session date (1d) or first day of the month (1m)."""

    time: dt.date
    open: float
    high: float
    low: float
    close: float
    volume: float


class PriceSeriesOut(BaseModel):
    """Candles of one instrument, in VND."""

    symbol: str
    exchange: str
    asset_class: str
    name: str | None
    quote_currency: str
    currency: Literal["VND"] = "VND"
    interval: Interval
    usd_vnd_rate: float | None = Field(
        description="USD->VND rate applied; null when the instrument is already quoted in VND"
    )
    bars: list[PriceBarOut]


class ScreenerItemOut(BaseModel):
    """Latest quote and technical snapshot of one instrument for Overview / Screener."""

    symbol: str
    exchange: str
    asset_class: str
    name: str | None
    quote_currency: str
    sector: str
    last_trade_date: dt.date | None = Field(default=None, description="Latest session with data")
    last_close: float | None = Field(default=None, description="Latest close in quote currency")
    last_close_vnd: float | None = Field(default=None, description="Latest close converted to VND")
    prev_close: float | None = Field(
        default=None,
        description="Previous session's close in quote currency (VN stocks: reference price)",
    )
    change_1d_pct: float | None = Field(default=None, description="% change over 1 session")
    change_1w_pct: float | None = Field(default=None, description="% change over ~1 week")
    change_1m_pct: float | None = Field(default=None, description="% change over ~1 month")
    last_volume: float | None = Field(default=None, description="Latest session traded quantity")
    turnover_vnd: float | None = Field(default=None, description="Latest session value in VND")
    rsi_14: float | None = Field(default=None, description="14-period Wilder RSI (0..100)")
    sma_20_vnd: float | None = Field(default=None, description="20-session SMA in VND")
    sma_50_vnd: float | None = Field(default=None, description="50-session SMA in VND")
    above_ma50: bool | None = Field(default=None, description="True when latest close > SMA 50")
    ma_cross: Literal["golden", "death"] | None = Field(
        default=None,
        description="SMA 20 / SMA 50 crossover within the last 3 sessions, if any",
    )
    avg_volume_20: float | None = Field(default=None, description="20-session average volume")
    volume_ratio_20: float | None = Field(
        default=None, description="Latest volume divided by 20-session average volume"
    )
    high_52w_vnd: float | None = Field(default=None, description="52-week high in VND")
    low_52w_vnd: float | None = Field(default=None, description="52-week low in VND")
    from_52w_high_pct: float | None = Field(
        default=None, description="% distance from 52-week high (<= 0)"
    )
