from __future__ import annotations

from abc import ABC, abstractmethod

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


ALL_CRITERIA: list[Criterion] = [
    IVRankCriterion(),
    DeltaCriterion(),
    PremiumYieldCriterion(),
    DTECriterion(),
    LiquidityCriterion(),
]
