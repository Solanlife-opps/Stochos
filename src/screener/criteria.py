from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import date, timedelta

from src.core.models import CriterionResult, OptionContract


class Criterion(ABC):
    @abstractmethod
    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        ...


class IVRankCriterion(Criterion):
    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("iv_rank", {})
        min_rank = cfg.get("min", 30)
        ideal_min = cfg.get("ideal_min", 50)

        if iv_rank < min_rank:
            return CriterionResult(
                name="IV Rank",
                passed=False,
                score=0,
                reason=f"IV rank {iv_rank:.1f} below minimum {min_rank}",
            )

        if iv_rank >= ideal_min:
            score = 70 + (iv_rank - ideal_min) / (100 - ideal_min) * 30
        else:
            score = (iv_rank - min_rank) / (ideal_min - min_rank) * 70

        return CriterionResult(
            name="IV Rank",
            passed=True,
            score=min(100, max(0, score)),
            reason=f"IV rank {iv_rank:.1f}",
        )


class DeltaCriterion(Criterion):
    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("delta", {})
        max_delta = cfg.get("max", -0.10)
        ideal_range = cfg.get("ideal_range", [-0.30, -0.15])

        delta = option.delta
        # For call selling, we want delta to be positive but represent probability of ITM
        # yfinance gives positive delta for calls; we compare absolute values
        sell_delta = -abs(delta) if delta > 0 else delta

        if sell_delta > max_delta:
            return CriterionResult(
                name="Delta",
                passed=False,
                score=0,
                reason=f"Delta {sell_delta:.3f} too high (max {max_delta})",
            )

        ideal_low, ideal_high = ideal_range[0], ideal_range[1]
        if ideal_low <= sell_delta <= ideal_high:
            score = 80 + 20 * (1 - abs(sell_delta - (ideal_low + ideal_high) / 2) / abs(ideal_high - ideal_low))
        elif sell_delta < ideal_low:
            score = max(30, 80 * (1 - abs(sell_delta - ideal_low) / abs(ideal_low)))
        else:
            score = max(20, 60 * (1 - (sell_delta - ideal_high) / abs(max_delta - ideal_high)))

        return CriterionResult(
            name="Delta",
            passed=True,
            score=min(100, max(0, score)),
            reason=f"Delta {sell_delta:.3f}",
        )


class PremiumYieldCriterion(Criterion):
    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("premium_yield_pct", {})
        min_yield = cfg.get("min", 0.5)
        ideal_min = cfg.get("ideal_min", 1.5)

        prem_yield = option.premium_yield_pct
        ann_yield = option.annualized_yield_pct

        if prem_yield < min_yield:
            return CriterionResult(
                name="Premium Yield",
                passed=False,
                score=0,
                reason=f"Yield {prem_yield:.2f}% below min {min_yield}%",
            )

        if prem_yield >= ideal_min:
            score = 70 + min(30, (prem_yield - ideal_min) / ideal_min * 30)
        else:
            score = (prem_yield - min_yield) / (ideal_min - min_yield) * 70

        return CriterionResult(
            name="Premium Yield",
            passed=True,
            score=min(100, max(0, score)),
            reason=f"Yield {prem_yield:.2f}% (ann. {ann_yield:.1f}%)",
        )


class DTECriterion(Criterion):
    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("dte", {})
        min_dte = cfg.get("min", 20)
        max_dte = cfg.get("max", 50)
        ideal_range = cfg.get("ideal_range", [30, 45])

        dte = option.days_to_expiry

        if dte < min_dte or dte > max_dte:
            return CriterionResult(
                name="DTE",
                passed=False,
                score=0,
                reason=f"DTE {dte} outside range [{min_dte}, {max_dte}]",
            )

        ideal_low, ideal_high = ideal_range
        if ideal_low <= dte <= ideal_high:
            mid = (ideal_low + ideal_high) / 2
            score = 80 + 20 * (1 - abs(dte - mid) / (ideal_high - ideal_low))
        elif dte < ideal_low:
            score = 50 + 30 * (dte - min_dte) / max(1, ideal_low - min_dte)
        else:
            score = 50 + 30 * (max_dte - dte) / max(1, max_dte - ideal_high)

        return CriterionResult(
            name="DTE",
            passed=True,
            score=min(100, max(0, score)),
            reason=f"DTE {dte} days",
        )


class LiquidityCriterion(Criterion):
    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("liquidity", {})
        min_oi = cfg.get("min_open_interest", 50)
        min_vol = cfg.get("min_volume", 10)
        max_spread = cfg.get("max_bid_ask_spread_pct", 15.0)

        reasons = []

        if option.open_interest < min_oi and option.volume < min_vol:
            return CriterionResult(
                name="Liquidity",
                passed=False,
                score=0,
                reason=f"OI {option.open_interest} and Vol {option.volume} too low",
            )

        score = 60.0
        if option.volume >= min_vol:
            vol_ratio = min(option.volume / (min_vol * 10), 1.0)
            score += vol_ratio * 15
            reasons.append(f"Vol {option.volume}")
        else:
            score -= 10
            reasons.append(f"Low vol {option.volume}")

        oi_ratio = min(option.open_interest / (min_oi * 10), 1.0)
        score += oi_ratio * 15

        spread_pct = option.bid_ask_spread_pct
        if spread_pct > max_spread:
            return CriterionResult(
                name="Liquidity",
                passed=False,
                score=0,
                reason=f"Spread {spread_pct:.1f}% exceeds max {max_spread}%",
            )
        spread_score = max(0, (1 - spread_pct / max_spread)) * 10
        score += spread_score

        reasons.append(f"OI {option.open_interest}")
        reasons.append(f"Spread {spread_pct:.1f}%")

        return CriterionResult(
            name="Liquidity",
            passed=True,
            score=min(100, max(0, score)),
            reason=", ".join(reasons),
        )


class EarningsProximityCriterion(Criterion):
    """Avoid selling calls when earnings fall within the option's life.

    Earnings cause 10-20% overnight moves that can overwhelm any premium
    collected.  Best practice: never sell covered calls within 14 days of
    an earnings announcement.
    """

    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("earnings", {})
        buffer_days = cfg.get("buffer_days", 14)

        earnings_date = option.underlying.next_earnings_date
        if earnings_date is None:
            # No data — give a neutral pass so we don't block everything
            return CriterionResult(
                name="Earnings Safety",
                passed=True,
                score=60,
                reason="No earnings date available",
            )

        today = date.today()
        expiry = option.expiry

        # Danger zone: earnings falls between now and expiry + buffer
        earnings_in_window = today <= earnings_date <= expiry
        earnings_near_expiry = (
            expiry < earnings_date <= expiry + timedelta(days=buffer_days)
        )
        earnings_imminent = (
            today <= earnings_date <= today + timedelta(days=buffer_days)
        )

        if earnings_in_window:
            return CriterionResult(
                name="Earnings Safety",
                passed=False,
                score=0,
                reason=f"Earnings {earnings_date} falls INSIDE expiry window — high risk",
            )

        if earnings_imminent:
            return CriterionResult(
                name="Earnings Safety",
                passed=False,
                score=0,
                reason=f"Earnings in {(earnings_date - today).days}d — too close",
            )

        if earnings_near_expiry:
            # Slight penalty but still passes
            days_after = (earnings_date - expiry).days
            score = 50 + min(40, days_after * 3)
            return CriterionResult(
                name="Earnings Safety",
                passed=True,
                score=score,
                reason=f"Earnings {days_after}d after expiry — close but OK",
            )

        # Earnings well outside window — perfect
        days_away = (earnings_date - expiry).days if earnings_date > expiry else (today - earnings_date).days
        return CriterionResult(
            name="Earnings Safety",
            passed=True,
            score=95,
            reason=f"Earnings clear of expiry by {days_away}+ days",
        )


class ExDividendCriterion(Criterion):
    """Check if ex-dividend date falls within expiration window.

    When a stock goes ex-dividend before the call expires, early assignment
    risk increases sharply because call holders may exercise to capture the
    dividend.  Penalise — don't necessarily fail — so the user is warned.
    """

    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        ex_div = option.underlying.ex_dividend_date
        if ex_div is None:
            return CriterionResult(
                name="Dividend Safety",
                passed=True,
                score=80,
                reason="No ex-dividend date — OK",
            )

        today = date.today()
        expiry = option.expiry

        if today <= ex_div <= expiry:
            days_to = (ex_div - today).days
            return CriterionResult(
                name="Dividend Safety",
                passed=True,          # warn, not block
                score=35,
                reason=f"Ex-dividend {ex_div} in {days_to}d — early assignment risk ⚠",
            )

        return CriterionResult(
            name="Dividend Safety",
            passed=True,
            score=90,
            reason="Ex-dividend clear of expiry",
        )


class TrendCriterion(Criterion):
    """Only sell covered calls on stocks in a bullish or neutral trend.

    Checks the stock price relative to its 50-day and 200-day moving
    averages plus position in the 52-week range.  A stock in a confirmed
    downtrend produces losses that overwhelm any premium.
    """

    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("trend", {})
        require_above_50ma = cfg.get("require_above_50ma", True)

        u = option.underlying
        price = u.current_price

        # If we have no MA data, give a neutral pass
        if u.fifty_day_ma <= 0:
            return CriterionResult(
                name="Trend",
                passed=True,
                score=50,
                reason="No moving average data available",
            )

        above_50ma = price >= u.fifty_day_ma
        above_200ma = price >= u.two_hundred_day_ma if u.two_hundred_day_ma > 0 else True

        # 52-week range position (0% = at low, 100% = at high)
        range_pct = 50.0
        if u.fifty_two_week_high > u.fifty_two_week_low > 0:
            range_pct = ((price - u.fifty_two_week_low) / (u.fifty_two_week_high - u.fifty_two_week_low)) * 100

        if require_above_50ma and not above_50ma:
            pct_below = ((u.fifty_day_ma - price) / u.fifty_day_ma) * 100
            if pct_below > 10:
                return CriterionResult(
                    name="Trend",
                    passed=False,
                    score=0,
                    reason=f"Price {pct_below:.1f}% below 50-day MA — downtrend",
                )
            # Slightly below 50MA — penalise but allow
            return CriterionResult(
                name="Trend",
                passed=True,
                score=max(25, 50 - pct_below * 5),
                reason=f"Price {pct_below:.1f}% below 50-day MA — weak trend ⚠",
            )

        # Score based on trend strength
        score = 50.0
        if above_50ma:
            score += 20
        if above_200ma:
            score += 15
        # Bonus for being in the upper half of 52-week range
        if range_pct >= 50:
            score += min(15, (range_pct - 50) / 50 * 15)

        reasons = []
        if above_50ma:
            reasons.append("Above 50MA ✓")
        if above_200ma:
            reasons.append("Above 200MA ✓")
        reasons.append(f"52wk range: {range_pct:.0f}%")

        return CriterionResult(
            name="Trend",
            passed=True,
            score=min(100, score),
            reason=", ".join(reasons),
        )


class OTMBufferCriterion(Criterion):
    """Score the out-of-the-money percentage.

    The sweet spot for covered calls is 5-10% OTM — enough room for the
    stock to appreciate without getting called away, while still
    collecting meaningful premium.

    - 2-5% OTM  → high premium, 30-40% assignment probability
    - 5-10% OTM → sweet spot for balanced approach
    - 10-15% OTM → lower premium, keep shares
    - 15%+ OTM  → usually not worth the premium
    """

    def evaluate(self, option: OptionContract, config: dict, iv_rank: float) -> CriterionResult:
        cfg = config.get("screening", {}).get("otm_buffer", {})
        min_otm = cfg.get("min_pct", 2.0)
        max_otm = cfg.get("max_pct", 15.0)
        ideal_range = cfg.get("ideal_range", [5.0, 10.0])

        otm = option.otm_pct

        if otm < min_otm:
            return CriterionResult(
                name="OTM Buffer",
                passed=False,
                score=0,
                reason=f"Only {otm:.1f}% OTM — too close, high assignment risk",
            )

        if otm > max_otm:
            return CriterionResult(
                name="OTM Buffer",
                passed=False,
                score=0,
                reason=f"{otm:.1f}% OTM — too far, premium not worth it",
            )

        ideal_low, ideal_high = ideal_range
        if ideal_low <= otm <= ideal_high:
            # Perfect sweet spot
            mid = (ideal_low + ideal_high) / 2
            dist = abs(otm - mid) / (ideal_high - ideal_low)
            score = 85 + 15 * (1 - dist)
            return CriterionResult(
                name="OTM Buffer",
                passed=True,
                score=min(100, score),
                reason=f"{otm:.1f}% OTM — sweet spot ✓",
            )
        elif otm < ideal_low:
            score = 50 + 35 * (otm - min_otm) / max(0.1, ideal_low - min_otm)
            return CriterionResult(
                name="OTM Buffer",
                passed=True,
                score=max(40, score),
                reason=f"{otm:.1f}% OTM — close to ATM, higher premium but more assignment risk",
            )
        else:
            score = 50 + 35 * (max_otm - otm) / max(0.1, max_otm - ideal_high)
            return CriterionResult(
                name="OTM Buffer",
                passed=True,
                score=max(30, score),
                reason=f"{otm:.1f}% OTM — far out, lower premium",
            )


ALL_CRITERIA: list[Criterion] = [
    IVRankCriterion(),
    DeltaCriterion(),
    PremiumYieldCriterion(),
    DTECriterion(),
    LiquidityCriterion(),
    EarningsProximityCriterion(),
    ExDividendCriterion(),
    TrendCriterion(),
    OTMBufferCriterion(),
]
