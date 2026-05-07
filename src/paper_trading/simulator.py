from __future__ import annotations

import json
import logging
from datetime import date, datetime
from pathlib import Path

from src.core.enums import Market, StrategyType
from src.core.models import Order, Position
from src.data.base import DataProvider
from src.backtest.portfolio import Portfolio
from src.screener.engine import ScreenerEngine
from src.alerts.console import ConsoleAlert

logger = logging.getLogger(__name__)

TRADES_LOG = Path(__file__).parent.parent.parent / "data" / "paper_trades.json"


class PaperTradingSimulator:
    def __init__(
        self,
        provider: DataProvider,
        config: dict,
        strategy_type: StrategyType,
        market: Market,
        initial_capital: float | None = None,
    ):
        self.provider = provider
        self.config = config
        self.strategy_type = strategy_type
        self.market = market
        capital = initial_capital or config.get("paper_trading", {}).get("initial_capital", 100000)
        self.portfolio = Portfolio(capital)
        self.screener = ScreenerEngine(provider, config)
        self.alert = ConsoleAlert()
        self._load_state()

    def run_scan(self) -> None:
        watchlists = self.config.get("watchlists", {})
        tickers = watchlists.get(self.market.value, [])

        logger.info("Paper trading scan: %s market, %d tickers", self.market.value, len(tickers))

        all_results = []
        for ticker in tickers:
            results = self.screener.screen_ticker(ticker, self.strategy_type)
            all_results.extend(results)

        all_results.sort(key=lambda r: r.composite_score, reverse=True)
        top_n = self.config.get("alerts", {}).get("top_n_results", 10)
        top_results = all_results[:top_n]

        self.alert.send(top_results, self.market.value, self.strategy_type.value)

        for result in top_results:
            if result.signal_strength.value == "strong":
                self._simulate_entry(result)

        self._check_exits()
        self._save_state()
        self._print_portfolio_summary()

    def _simulate_entry(self, result) -> None:
        if self.portfolio.state.open_position_count >= 5:
            logger.info("Max positions reached, skipping entry")
            return

        opt = result.option
        slippage = self.config.get("paper_trading", {}).get("slippage_pct", 0.5) / 100
        fill_price = opt.mid_price * (1 - slippage)

        order = Order(
            ticker=opt.underlying.ticker,
            option_type=opt.option_type,
            strike=opt.strike,
            expiry=opt.expiry,
            side="sell",
            quantity=1,
            limit_price=fill_price,
        )

        position = Position(
            orders=[order],
            entry_date=date.today(),
            entry_price=fill_price,
            underlying_price_at_entry=opt.underlying.current_price,
            strategy_type=self.strategy_type,
        )

        self.portfolio.open_position(position)
        self.portfolio.state.cash += fill_price * 100
        logger.info(
            "Paper trade ENTRY: %s strike=%.2f premium=%.2f exp=%s",
            opt.underlying.ticker, opt.strike, fill_price, opt.expiry,
        )

    def _check_exits(self) -> None:
        for position in self.portfolio.get_open_positions():
            if not position.orders:
                continue

            order = position.orders[0]
            dte = (order.expiry - date.today()).days

            if dte <= 0:
                self.portfolio.close_position(position, 0, date.today())
                logger.info("Paper trade EXPIRED: %s", order.ticker)
                continue

            exit_rules = self.config.get("exit_rules", {})
            profit_target = exit_rules.get("profit_target_pct", 50)
            close_dte = exit_rules.get("close_at_dte", 5)

            if dte <= close_dte:
                est_exit = position.entry_price * 0.3
                self.portfolio.close_position(position, est_exit, date.today())
                self.portfolio.state.cash -= est_exit * 100
                logger.info("Paper trade EXIT (DTE): %s", order.ticker)

    def _print_portfolio_summary(self) -> None:
        from rich.console import Console
        from rich.panel import Panel

        console = Console()
        positions = self.portfolio.get_open_positions()
        metrics = self.portfolio.get_metrics()

        summary = (
            f"[bold]Cash:[/bold] ${self.portfolio.state.cash:,.2f}\n"
            f"[bold]Open Positions:[/bold] {len(positions)}\n"
            f"[bold]Total Trades:[/bold] {metrics['total_trades']}\n"
            f"[bold]Realized P&L:[/bold] ${metrics['total_pnl']:,.2f}"
        )

        if positions:
            summary += "\n\n[bold]Open:[/bold]"
            for p in positions:
                if p.orders:
                    o = p.orders[0]
                    summary += f"\n  {o.ticker} {o.strike:.0f}C exp {o.expiry} @ {p.entry_price:.2f}"

        console.print(Panel(summary, title="Paper Trading Portfolio", border_style="cyan"))

    def _save_state(self) -> None:
        TRADES_LOG.parent.mkdir(parents=True, exist_ok=True)
        state = {
            "cash": self.portfolio.state.cash,
            "positions": [p.model_dump(mode="json") for p in self.portfolio.state.positions],
            "trades": [t.model_dump(mode="json") for t in self.portfolio.state.trades],
            "updated": datetime.now().isoformat(),
        }
        TRADES_LOG.write_text(json.dumps(state, indent=2, default=str))

    def _load_state(self) -> None:
        if not TRADES_LOG.exists():
            return
        try:
            data = json.loads(TRADES_LOG.read_text())
            self.portfolio.state.cash = data.get("cash", self.portfolio.state.cash)
            logger.info("Loaded paper trading state: $%.2f cash", self.portfolio.state.cash)
        except (json.JSONDecodeError, KeyError):
            logger.warning("Could not load paper trading state, starting fresh")
