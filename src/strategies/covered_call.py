from __future__ import annotations

from src.core.enums import OptionType, OrderSide, StrategyType
from src.core.models import Order, PortfolioState, ScreeningResult
from src.strategies.base import Strategy


class CoveredCallStrategy(Strategy):
    @property
    def strategy_type(self) -> StrategyType:
        return StrategyType.COVERED_CALL

    def get_screening_overrides(self) -> dict:
        return {
            "screening": {
                "delta": {"max": -0.15, "ideal_range": [-0.30, -0.20]},
                "dte": {"min": 25, "max": 45, "ideal_range": [30, 40]},
                "premium_yield_pct": {"min": 0.8, "ideal_min": 1.5},
            }
        }

    def construct_orders(self, signal: ScreeningResult, portfolio: PortfolioState) -> list[Order]:
        opt = signal.option
        max_pct = 10
        max_allocation = portfolio.cash * (max_pct / 100)
        shares_can_afford = int(max_allocation / opt.underlying.current_price / 100) * 100

        if shares_can_afford < 100:
            return []

        contracts = shares_can_afford // 100

        return [
            Order(
                ticker=opt.underlying.ticker,
                option_type=OptionType.CALL,
                strike=opt.strike,
                expiry=opt.expiry,
                side=OrderSide.BUY,
                quantity=contracts * 100,
                limit_price=opt.underlying.current_price,
            ),
            Order(
                ticker=opt.underlying.ticker,
                option_type=OptionType.CALL,
                strike=opt.strike,
                expiry=opt.expiry,
                side=OrderSide.SELL,
                quantity=contracts,
                limit_price=opt.mid_price,
            ),
        ]

    def should_exit(self, current_price: float, entry_price: float, dte_remaining: int, config: dict) -> str | None:
        exit_rules = config.get("exit_rules", {})
        profit_target = exit_rules.get("profit_target_pct", 50)
        stop_loss = exit_rules.get("stop_loss_pct", 200)
        close_dte = exit_rules.get("close_at_dte", 5)

        if entry_price <= 0:
            return None

        pnl_pct = ((entry_price - current_price) / entry_price) * 100

        if pnl_pct >= profit_target:
            return f"profit_target ({pnl_pct:.1f}% gain)"

        if pnl_pct <= -stop_loss:
            return f"stop_loss ({pnl_pct:.1f}% loss)"

        if dte_remaining <= close_dte:
            return f"expiry_close (DTE {dte_remaining})"

        return None
