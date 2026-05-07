from __future__ import annotations

from rich.console import Console
from rich.table import Table
from rich.panel import Panel
from rich.text import Text

from src.core.enums import SignalStrength
from src.core.models import ScreeningResult
from src.alerts.base import AlertChannel

console = Console()

SIGNAL_COLORS = {
    SignalStrength.STRONG: "bold green",
    SignalStrength.MODERATE: "yellow",
    SignalStrength.WEAK: "dim red",
}


class ConsoleAlert(AlertChannel):
    def send(self, results: list[ScreeningResult], market: str, strategy: str) -> None:
        if not results:
            console.print(
                Panel(
                    f"No opportunities found for [bold]{strategy}[/bold] in [bold]{market.upper()}[/bold]",
                    title="Screening Results",
                    border_style="yellow",
                )
            )
            return

        table = Table(
            title=f"Call Selling Opportunities — {strategy.replace('_', ' ').title()} ({market.upper()})",
            show_header=True,
            header_style="bold cyan",
            border_style="blue",
        )

        table.add_column("Ticker", style="bold white", width=8)
        table.add_column("Strike", justify="right", width=10)
        table.add_column("Expiry", width=12)
        table.add_column("DTE", justify="right", width=5)
        table.add_column("Bid", justify="right", width=8)
        table.add_column("Ask", justify="right", width=8)
        table.add_column("Yield %", justify="right", width=8)
        table.add_column("Ann. %", justify="right", width=8)
        table.add_column("Delta", justify="right", width=8)
        table.add_column("IV", justify="right", width=8)
        table.add_column("OI", justify="right", width=8)
        table.add_column("Score", justify="right", width=7)
        table.add_column("Signal", width=10)

        for r in results:
            opt = r.option
            signal_style = SIGNAL_COLORS.get(r.signal_strength, "white")
            signal_text = Text(r.signal_strength.value.upper(), style=signal_style)

            table.add_row(
                opt.underlying.ticker,
                f"{opt.strike:.2f}",
                opt.expiry.strftime("%Y-%m-%d"),
                str(opt.days_to_expiry),
                f"{opt.bid:.2f}",
                f"{opt.ask:.2f}",
                f"{opt.premium_yield_pct:.2f}",
                f"{opt.annualized_yield_pct:.1f}",
                f"{opt.delta:.3f}",
                f"{opt.implied_volatility:.1f}",
                str(opt.open_interest),
                f"{r.composite_score:.1f}",
                signal_text,
            )

        console.print()
        console.print(table)
        console.print()

        strong = sum(1 for r in results if r.signal_strength == SignalStrength.STRONG)
        moderate = sum(1 for r in results if r.signal_strength == SignalStrength.MODERATE)
        console.print(
            f"  Found [bold green]{strong}[/bold green] strong, "
            f"[yellow]{moderate}[/yellow] moderate signals "
            f"out of {len(results)} results"
        )
        console.print()
