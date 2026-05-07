from enum import Enum


class Market(str, Enum):
    US = "us"
    NSE = "nse"


class StrategyType(str, Enum):
    COVERED_CALL = "covered_call"
    NAKED_CALL = "naked_call"
    LEAPS_PMCC = "leaps_pmcc"


class SignalStrength(str, Enum):
    STRONG = "strong"
    MODERATE = "moderate"
    WEAK = "weak"


class OptionType(str, Enum):
    CALL = "call"
    PUT = "put"


class OrderSide(str, Enum):
    BUY = "buy"
    SELL = "sell"
