from __future__ import annotations

from datetime import date, datetime
from pydantic import BaseModel, Field

from src.core.enums import Market, OptionType, StrategyType, SignalStrength, OrderSide


class UnderlyingAsset(BaseModel):
    ticker: str
    name: str = ""
    market: Market
    current_price: float
    sector: str = ""
    market_cap: float = 0.0
    avg_volume: int = 0
    beta: float = 0.0
    fifty_day_ma: float = 0.0
    two_hundred_day_ma: float = 0.0
    fifty_two_week_high: float = 0.0
    fifty_two_week_low: float = 0.0
    next_earnings_date: date | None = None
    ex_dividend_date: date | None = None
    dividend_yield: float = 0.0


class OptionContract(BaseModel):
    underlying: UnderlyingAsset
    strike: float
    expiry: date
    option_type: OptionType
    bid: float = 0.0
    ask: float = 0.0
    last_price: float = 0.0
    volume: int = 0
    open_interest: int = 0
    implied_volatility: float = 0.0
    delta: float = 0.0
    gamma: float = 0.0
    theta: float = 0.0
    vega: float = 0.0

    @property
    def mid_price(self) -> float:
        if self.bid > 0 and self.ask > 0:
            return (self.bid + self.ask) / 2
        return self.last_price

    @property
    def bid_ask_spread_pct(self) -> float:
        if self.mid_price <= 0:
            return 100.0
        return ((self.ask - self.bid) / self.mid_price) * 100

    @property
    def days_to_expiry(self) -> int:
        return (self.expiry - date.today()).days

    @property
    def premium_yield_pct(self) -> float:
        if self.underlying.current_price <= 0:
            return 0.0
        return (self.mid_price / self.underlying.current_price) * 100

    @property
    def annualized_yield_pct(self) -> float:
        dte = self.days_to_expiry
        if dte <= 0:
            return 0.0
        return (self.premium_yield_pct / dte) * 365

    @property
    def otm_pct(self) -> float:
        if self.underlying.current_price <= 0:
            return 0.0
        return ((self.strike - self.underlying.current_price) / self.underlying.current_price) * 100


class CriterionResult(BaseModel):
    name: str
    passed: bool
    score: float = Field(ge=0, le=100)
    reason: str = ""


class ScreeningResult(BaseModel):
    option: OptionContract
    strategy_type: StrategyType
    criteria_results: list[CriterionResult] = []
    composite_score: float = Field(default=0.0, ge=0, le=100)
    signal_strength: SignalStrength = SignalStrength.WEAK
    iv_rank: float = 0.0

    @property
    def ticker(self) -> str:
        return self.option.underlying.ticker


class Order(BaseModel):
    ticker: str
    option_type: OptionType
    strike: float
    expiry: date
    side: OrderSide
    quantity: int = 1
    limit_price: float | None = None


class Position(BaseModel):
    orders: list[Order]
    entry_date: date
    entry_price: float
    underlying_price_at_entry: float
    strategy_type: StrategyType
    status: str = "open"


class Trade(BaseModel):
    position: Position
    exit_date: date | None = None
    exit_price: float | None = None
    pnl: float = 0.0
    holding_days: int = 0


class PortfolioState(BaseModel):
    cash: float
    positions: list[Position] = []
    trades: list[Trade] = []
    daily_snapshots: list[dict] = []

    @property
    def realized_pnl(self) -> float:
        return sum(t.pnl for t in self.trades)

    @property
    def open_position_count(self) -> int:
        return len([p for p in self.positions if p.status == "open"])
