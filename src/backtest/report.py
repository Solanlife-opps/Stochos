from __future__ import annotations

from rich.console import Console
from rich.table import Table
from rich.panel import Panel

console = Console()


def print_backtest_report(results: dict) -> None:
    metrics = results.get("metrics", {})

    if "error" in results:
        console.print(f"[bold red]Backtest Error:[/bold red] {results['error']}")
        return

    console.print()
    panel_content = (
        f"[bold]Total Trades:[/bold] {metrics.get('total_trades', 0)}\n"
        f"[bold]Total P&L:[/bold] ${metrics.get('total_pnl', 0):,.2f}\n"
        f"[bold]Return:[/bold] {metrics.get('return_pct', 0):.2f}%\n"
        f"[bold]Win Rate:[/bold] {metrics.get('win_rate', 0):.1f}%\n"
        f"[bold]Avg P&L per Trade:[/bold] ${metrics.get('avg_pnl', 0):,.2f}\n"
        f"[bold]Avg Win:[/bold] ${metrics.get('avg_win', 0):,.2f}\n"
        f"[bold]Avg Loss:[/bold] ${metrics.get('avg_loss', 0):,.2f}\n"
        f"[bold]Max Drawdown:[/bold] {metrics.get('max_drawdown', 0):.2f}%\n"
        f"[bold]Avg Holding Days:[/bold] {metrics.get('avg_holding_days', 0):.1f}"
    )
    console.print(Panel(panel_content, title="Backtest Results", border_style="green"))

    trades = results.get("trades", [])
    if trades:
        table = Table(title="Trade Log", show_header=True, header_style="bold cyan")
        table.add_column("Ticker", width=8)
        table.add_column("Entry", width=12)
        table.add_column("Exit", width=12)
        table.add_column("Entry $", justify="right", width=10)
        table.add_column("Exit $", justify="right", width=10)
        table.add_column("P&L", justify="right", width=10)
        table.add_column("Days", justify="right", width=6)

        for t in trades[:30]:
            pnl = t.get("pnl", 0)
            pnl_style = "green" if pnl >= 0 else "red"
            table.add_row(
                t.get("ticker", "?"),
                t.get("entry_date", ""),
                t.get("exit_date", ""),
                f"${t.get('entry_price', 0):.2f}",
                f"${t.get('exit_price', 0):.2f}" if t.get("exit_price") else "-",
                f"[{pnl_style}]${pnl:,.2f}[/{pnl_style}]",
                str(t.get("holding_days", 0)),
            )

        console.print()
        console.print(table)

        if len(trades) > 30:
            console.print(f"  ... and {len(trades) - 30} more trades")

    console.print()
