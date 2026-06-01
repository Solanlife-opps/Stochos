from __future__ import annotations

from src.core.enums import OptionType
from src.core.models import OptionContract


def pre_filter(options: list[OptionContract], config: dict) -> list[OptionContract]:
    cfg = config.get("screening", {})
    min_dte = cfg.get("dte", {}).get("min", 20)
    max_dte = cfg.get("dte", {}).get("max", 50)
    min_oi = cfg.get("liquidity", {}).get("min_open_interest", 50)
    min_vol = cfg.get("liquidity", {}).get("min_volume", 10)

    # OTM bounds — fast reject options way too close or way too far
    otm_cfg = cfg.get("otm_buffer", {})
    min_otm_pct = otm_cfg.get("min_pct", 2.0)
    max_otm_pct = otm_cfg.get("max_pct", 15.0)

    filtered = []
    for opt in options:
        if opt.option_type != OptionType.CALL:
            continue
        if opt.days_to_expiry < min_dte or opt.days_to_expiry > max_dte:
            continue
        has_liquidity = opt.open_interest >= min_oi or opt.volume >= min_vol
        if not has_liquidity:
            continue
        if opt.mid_price <= 0:
            continue
        if opt.strike <= opt.underlying.current_price:
            continue
        # Fast OTM filter — skip options clearly outside range
        otm = opt.otm_pct
        if otm < min_otm_pct * 0.5 or otm > max_otm_pct * 1.5:
            continue
        filtered.append(opt)

    return filtered
