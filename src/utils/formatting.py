from src.core.enums import Market


def format_currency(amount: float, market: Market) -> str:
    if market == Market.NSE:
        return f"₹{amount:,.2f}"
    return f"${amount:,.2f}"


def format_pct(value: float) -> str:
    return f"{value:.2f}%"


def format_delta(value: float) -> str:
    return f"{value:.3f}"
