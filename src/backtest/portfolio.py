from __future__ import annotations

from datetime import date

import numpy as np

from src.core.models import PortfolioState, Position, Trade


class Portfolio:
    def __init__(self, initial_capital: float):
        self.state = PortfolioState(cash=initial_capital)
        self._initial_capital = initial_capital

    @property
    def total_value(self) -> float:
        return self.state.cash

    def open_position(self, position: Position) -> bool:
        cost = position.entry_price * 100 * len([o for o in position.orders if o.side.value == "sell"])
        self.state.positions.append(position)
        return True

    def close_position(self, position: Position, exit_price: float, exit_date: date) -> Trade:
        pnl = (position.entry_price - exit_price) * 100

        trade = Trade(
            position=position,
            exit_date=exit_date,
            exit_price=exit_price,
            pnl=pnl,
            holding_days=(exit_date - position.entry_date).days,
        )

        position.status = "closed"
        self.state.cash += pnl
        self.state.trades.append(trade)
        return trade

    def record_snapshot(self, current_date: date) -> None:
        self.state.daily_snapshots.append(
            {
                "date": current_date.isoformat(),
                "cash": self.state.cash,
                "open_positions": self.state.open_position_count,
                "realized_pnl": self.state.realized_pnl,
            }
        )

    def get_open_positions(self) -> list[Position]:
        return [p for p in self.state.positions if p.status == "open"]

    def get_metrics(self) -> dict:
        trades = self.state.trades
        if not trades:
            return {
                "total_trades": 0,
                "total_pnl": 0,
                "win_rate": 0,
                "avg_pnl": 0,
                "max_drawdown": 0,
                "return_pct": 0,
                "total_return": 0,
            }

        pnls = [t.pnl for t in trades]
        wins = [p for p in pnls if p > 0]
        losses = [p for p in pnls if p <= 0]

        snapshots = self.state.daily_snapshots
        equity_curve = [s["cash"] for s in snapshots] if snapshots else [self._initial_capital]
        peak = equity_curve[0]
        max_dd = 0.0
        for val in equity_curve:
            peak = max(peak, val)
            dd = (peak - val) / peak * 100 if peak > 0 else 0
            max_dd = max(max_dd, dd)

        return_pct = (self.state.cash - self._initial_capital) / self._initial_capital * 100
        return {
            "total_trades": len(trades),
            "total_pnl": sum(pnls),
            "win_rate": len(wins) / len(trades) * 100 if trades else 0,
            "avg_pnl": np.mean(pnls) if pnls else 0,
            "avg_win": np.mean(wins) if wins else 0,
            "avg_loss": np.mean(losses) if losses else 0,
            "max_drawdown": max_dd,
            "return_pct": return_pct,
            "total_return": return_pct,  # alias for frontend
            "avg_holding_days": np.mean([t.holding_days for t in trades]) if trades else 0,
        }
