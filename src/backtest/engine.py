from __future__ import annotations

import logging
from datetime import date, timedelta

import numpy as np
import pandas as pd

from src.core.enums import Market, OptionType, StrategyType
from src.core.models import OptionContract, Order, Position, ScreeningResult, UnderlyingAsset
from src.data.base import DataProvider
from src.data.utils import black_scholes_greeks
from src.backtest.portfolio import Portfolio
from src.screener.engine import ScreenerEngine

logger = logging.getLogger(__name__)


class BacktestEngine:
    def __init__(
        self,
        provider: DataProvider,
        config: dict,
        strategy_type: StrategyType,
        market: Market,
    ):
        self.provider = provider
        self.config = config
        self.strategy_type = strategy_type
        self.market = market
        self.screener = ScreenerEngine(provider, config)

    def run(
        self,
        tickers: list[str],
        start_date: date,
        end_date: date,
        initial_capital: float = 100000,
    ) -> dict:
        portfolio = Portfolio(initial_capital)
        logger.info(
            "Backtest: %s to %s, capital $%.0f, tickers: %s",
            start_date, end_date, initial_capital, tickers,
        )

        hist_data = {}
        for ticker in tickers:
            hist = self.provider.get_historical_prices(ticker, period="2y")
            if not hist.empty:
                hist_data[ticker] = hist

        if not hist_data:
            logger.warning("No historical data available for backtesting")
            return {"error": "No historical data", "metrics": portfolio.get_metrics()}

        current = start_date
        trading_days_since_entry = 0

        while current <= end_date:
            if current.weekday() >= 5:
                current += timedelta(days=1)
                continue

            for position in portfolio.get_open_positions():
                self._check_exit(portfolio, position, current, hist_data)

            if trading_days_since_entry % 5 == 0:
                for ticker in tickers:
                    if ticker not in hist_data:
                        continue
                    self._try_entry(portfolio, ticker, current, hist_data[ticker])

            trading_days_since_entry += 1
            portfolio.record_snapshot(current)
            current += timedelta(days=1)

        for position in portfolio.get_open_positions():
            self._force_close(portfolio, position, end_date, hist_data)

        metrics = portfolio.get_metrics()
        logger.info("Backtest complete: %d trades, PnL: $%.2f", metrics["total_trades"], metrics["total_pnl"])

        return {
            "metrics": metrics,
            "trades": [
                {
                    "ticker": t.position.orders[0].ticker if t.position.orders else "?",
                    "entry_date": t.position.entry_date.isoformat(),
                    "exit_date": t.exit_date.isoformat() if t.exit_date else None,
                    "entry_price": t.position.entry_price,
                    "exit_price": t.exit_price,
                    "pnl": t.pnl,
                    "holding_days": t.holding_days,
                }
                for t in portfolio.state.trades
            ],
            "snapshots": portfolio.state.daily_snapshots,
        }

    def _get_price_on_date(self, hist: pd.DataFrame, target: date) -> float | None:
        for offset in range(5):
            d = target - timedelta(days=offset)
            ts = pd.Timestamp(d)
            matches = hist.index[hist.index.date == d]
            if len(matches) > 0:
                return float(hist.loc[matches[0], "Close"])
        return None

    def _try_entry(self, portfolio: Portfolio, ticker: str, current: date, hist: pd.DataFrame) -> None:
        if portfolio.state.open_position_count >= 5:
            return

        spot = self._get_price_on_date(hist, current)
        if not spot:
            return

        dte_target = 30
        expiry = current + timedelta(days=dte_target)
        strike = round(spot * 1.05 / 0.5) * 0.5

        prices = hist["Close"].values
        if len(prices) < 30:
            return
        hv = float(np.std(np.log(prices[-31:] / np.roll(prices[-31:], 1))[1:]) * np.sqrt(252))
        if hv <= 0:
            hv = 0.25

        greeks = black_scholes_greeks(spot, strike, dte_target / 365, 0.05, hv * 100)
        delta = greeks["delta"]

        from scipy.stats import norm
        import math

        d1 = (math.log(spot / strike) + (0.05 + 0.5 * hv**2) * (dte_target / 365)) / (hv * math.sqrt(dte_target / 365))
        d2 = d1 - hv * math.sqrt(dte_target / 365)
        call_price = spot * norm.cdf(d1) - strike * math.exp(-0.05 * dte_target / 365) * norm.cdf(d2)

        if call_price <= 0.05:
            return

        premium_yield = (call_price / spot) * 100
        if premium_yield < 0.5:
            return

        order = Order(
            ticker=ticker,
            option_type=OptionType.CALL,
            strike=strike,
            expiry=expiry,
            side="sell",
            quantity=1,
            limit_price=call_price,
        )

        position = Position(
            orders=[order],
            entry_date=current,
            entry_price=call_price,
            underlying_price_at_entry=spot,
            strategy_type=self.strategy_type,
        )

        portfolio.open_position(position)
        portfolio.state.cash += call_price * 100
        logger.debug("Entry: %s strike=%.2f premium=%.2f on %s", ticker, strike, call_price, current)

    def _check_exit(self, portfolio: Portfolio, position: Position, current: date, hist_data: dict) -> None:
        if not position.orders:
            return

        ticker = position.orders[0].ticker
        hist = hist_data.get(ticker)
        if hist is None:
            return

        spot = self._get_price_on_date(hist, current)
        if not spot:
            return

        strike = position.orders[0].strike
        expiry = position.orders[0].expiry
        dte = (expiry - current).days

        if dte <= 0:
            payoff = max(0, spot - strike)
            portfolio.close_position(position, payoff, current)
            portfolio.state.cash -= payoff * 100
            return

        prices = hist["Close"].values
        hv = float(np.std(np.log(prices[-31:] / np.roll(prices[-31:], 1))[1:]) * np.sqrt(252)) if len(prices) > 30 else 0.25
        if hv <= 0:
            hv = 0.25

        from scipy.stats import norm
        import math

        d1 = (math.log(spot / strike) + (0.05 + 0.5 * hv**2) * (dte / 365)) / (hv * math.sqrt(dte / 365))
        d2 = d1 - hv * math.sqrt(dte / 365)
        current_price = spot * norm.cdf(d1) - strike * math.exp(-0.05 * dte / 365) * norm.cdf(d2)

        exit_rules = self.config.get("exit_rules", {})
        profit_target = exit_rules.get("profit_target_pct", 50)
        close_dte = exit_rules.get("close_at_dte", 5)

        entry_price = position.entry_price
        if entry_price > 0:
            pnl_pct = ((entry_price - current_price) / entry_price) * 100
            if pnl_pct >= profit_target:
                portfolio.close_position(position, current_price, current)
                portfolio.state.cash -= current_price * 100
                return

        if dte <= close_dte:
            portfolio.close_position(position, current_price, current)
            portfolio.state.cash -= current_price * 100

    def _force_close(self, portfolio: Portfolio, position: Position, end_date: date, hist_data: dict) -> None:
        if not position.orders:
            portfolio.close_position(position, 0, end_date)
            return

        ticker = position.orders[0].ticker
        hist = hist_data.get(ticker)
        spot = self._get_price_on_date(hist, end_date) if hist is not None else None

        if spot is None:
            portfolio.close_position(position, position.entry_price * 0.5, end_date)
            return

        strike = position.orders[0].strike
        intrinsic = max(0, spot - strike)
        portfolio.close_position(position, intrinsic, end_date)
        portfolio.state.cash -= intrinsic * 100
