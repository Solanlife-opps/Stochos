from __future__ import annotations

from src.core.enums import OptionType, OrderSide, StrategyType
from src.core.models import Order, PortfolioState, ScreeningResult
from src.strategies.base import Strategy


class LeapsPMCCStrategy(Strategy):
    @property
    def strategy_type(self) -> StrategyType:
        return StrategyType.LEAPS_PMCC

    def get_screening_overrides(self) -> dict:
        return {
            "screening": {
                "delta": {"max": -0.15, "ideal_range": [-0.30, -0.20]},
                "dte": {"min": 25, "max": 45, "ideal_range": [30, 40]},
                "premium_yield_pct": {"min": 0.5, "ideal_min": 1.0},
            }
        }

    def construct_orders(self, signal: ScreeningResult, portfolio: PortfolioState) -> list[Order]:
        opt = signal.option
        spot = opt.underlying.current_price

        leaps_strike = round(spot * 0.80 / 5) * 5
        max_pct = 15
        max_allocation = portfolio.cash * (max_pct / 100)

        leaps_cost_est = spot * 0.25
        contracts = max(1, int(max_allocation / (leaps_cost_est * 100)))

        return [
            Order(
                ticker=opt.underlying.ticker,
                option_type=OptionType.CALL,
                strike=leaps_strike,
                expiry=opt.expiry,
                side=OrderSide.BUY,
                quantity=contracts,
                limit_price=leaps_cost_est,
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
        exit_rules = config.get("exit_rules", {}).get("short_leg", config.get("exit_rules", {}))
        profit_target = exit_rules.get("profit_target_pct", 50)
        stop_loss = exit_rules.get("stop_loss_pct", 200)
        roll_dte = exit_rules.get("roll_at_dte", 21)

        if entry_price <= 0:
            return None

        pnl_pct = ((entry_price - current_price) / entry_price) * 100

        if pnl_pct >= profit_target:
            return f"profit_target ({pnl_pct:.1f}% gain)"

        if pnl_pct <= -stop_loss:
            return f"stop_loss ({pnl_pct:.1f}% loss)"

        if dte_remaining <= roll_dte:
            return f"roll_needed (DTE {dte_remaining})"

        return None
