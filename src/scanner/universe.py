"""Stock universe for market-wide scanning.

US: ~150 liquid stocks across sectors.
NSE: ~55 liquid Indian stocks (NIFTY 50 core + growth picks).

Kept as simple lists so they load instantly — no API call needed.
"""

# ═══════════════════════════════════════
# US STOCKS
# ═══════════════════════════════════════

# ── Mega Cap Tech / AI ──
TECH = [
    "AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA", "AVGO",
    "AMD", "CRM", "ADBE", "ORCL", "NFLX", "INTC", "QCOM", "MU",
    "UBER", "PLTR", "SNOW", "NET", "DDOG", "CRWD", "PANW", "ZS",
    "SHOP", "SQ", "COIN", "MSTR", "AFRM", "RBLX", "U",
]

# ── Healthcare / Biotech ──
HEALTH = [
    "UNH", "JNJ", "LLY", "ABBV", "MRK", "PFE", "TMO", "ABT",
    "AMGN", "GILD", "MRNA", "BIIB", "REGN", "VRTX", "ISRG",
]

# ── Finance ──
FINANCE = [
    "JPM", "BAC", "GS", "MS", "WFC", "C", "BLK", "SCHW",
    "AXP", "V", "MA", "PYPL", "SOFI", "HOOD",
]

# ── Energy / Materials ──
ENERGY = [
    "XOM", "CVX", "COP", "SLB", "OXY", "DVN", "FSLR", "ENPH",
    "LNG", "ET",
]

# ── Consumer / Retail ──
CONSUMER = [
    "WMT", "COST", "HD", "NKE", "SBUX", "MCD", "DIS", "ABNB",
    "BKNG", "LULU", "TGT", "RIVN", "LCID",
]

# ── Industrial / Aerospace ──
INDUSTRIAL = [
    "CAT", "DE", "BA", "LMT", "RTX", "GE", "HON", "UPS",
]

# ── Popular / Meme / High Short Interest ──
SPECULATIVE = [
    "GME", "AMC", "BB", "BBBY", "WISH", "CLOV", "SPCE", "PLUG",
    "MARA", "RIOT", "HUT", "BITF", "SMCI", "SOUN", "IONQ",
    "JOBY", "STEM", "DNA",
]

# ── ETFs (for market context) ──
ETFS = [
    "SPY", "QQQ", "IWM", "DIA", "XLK", "XLF", "XLE", "XLV",
    "ARKK", "KWEB",
]

# Combined universe — ~150 tickers
FULL_UNIVERSE = list(dict.fromkeys(
    TECH + HEALTH + FINANCE + ENERGY + CONSUMER + INDUSTRIAL + SPECULATIVE + ETFS
))

# Smaller fast-scan universe for quick results
CORE_UNIVERSE = list(dict.fromkeys(
    TECH[:20] + HEALTH[:8] + FINANCE[:8] + ENERGY[:5] +
    CONSUMER[:8] + SPECULATIVE[:10] + ETFS[:4]
))


# ═══════════════════════════════════════
# INDIAN STOCKS (NSE)
# ═══════════════════════════════════════
# All tickers use .NS suffix for yfinance

# ── IT / Tech ──
NSE_IT = [
    "TCS.NS", "INFY.NS", "WIPRO.NS", "HCLTECH.NS", "TECHM.NS",
    "LTIM.NS", "PERSISTENT.NS",
]

# ── Banking ──
NSE_BANKING = [
    "HDFCBANK.NS", "ICICIBANK.NS", "SBIN.NS", "KOTAKBANK.NS",
    "AXISBANK.NS", "INDUSINDBK.NS", "BANKBARODA.NS", "PNB.NS",
]

# ── Financial Services ──
NSE_FINANCE = [
    "BAJFINANCE.NS", "BAJAJFINSV.NS", "HDFCLIFE.NS", "SBILIFE.NS",
]

# ── Energy / Power ──
NSE_ENERGY = [
    "RELIANCE.NS", "ONGC.NS", "BPCL.NS", "NTPC.NS",
    "POWERGRID.NS", "TATAPOWER.NS", "ADANIGREEN.NS",
]

# ── FMCG / Consumer ──
NSE_CONSUMER = [
    "ITC.NS", "HINDUNILVR.NS", "NESTLEIND.NS", "TITAN.NS",
    "TRENT.NS", "DMART.NS",
]

# ── Auto ──
NSE_AUTO = [
    "MARUTI.NS", "HEROMOTOCO.NS", "M&M.NS", "BAJAJ-AUTO.NS",
    "EICHERMOT.NS",
]

# ── Pharma / Healthcare ──
NSE_PHARMA = [
    "SUNPHARMA.NS", "DRREDDY.NS", "CIPLA.NS", "DIVISLAB.NS",
    "APOLLOHOSP.NS",
]

# ── Metals / Industrials ──
NSE_METALS = [
    "TATASTEEL.NS", "HINDALCO.NS", "JSWSTEEL.NS",
    "ULTRACEMCO.NS", "ADANIENT.NS",
]

# ── Telecom / Growth ──
NSE_GROWTH = [
    "BHARTIARTL.NS", "LT.NS", "IRCTC.NS",
    "POLYCAB.NS", "DIXON.NS", "HAL.NS",
]

# Combined NSE universe — ~55 tickers
NSE_FULL_UNIVERSE = list(dict.fromkeys(
    NSE_IT + NSE_BANKING + NSE_FINANCE + NSE_ENERGY +
    NSE_CONSUMER + NSE_AUTO + NSE_PHARMA + NSE_METALS + NSE_GROWTH
))

# Core NSE — ~30 most liquid
NSE_CORE_UNIVERSE = list(dict.fromkeys(
    NSE_IT[:4] + NSE_BANKING[:5] + NSE_FINANCE[:2] + NSE_ENERGY[:4] +
    NSE_CONSUMER[:4] + NSE_AUTO[:3] + NSE_PHARMA[:3] + NSE_METALS[:3] +
    NSE_GROWTH[:3]
))


def display_ticker(ticker: str) -> str:
    """Strip .NS suffix for display — RELIANCE.NS → RELIANCE."""
    return ticker.replace(".NS", "").replace(".BO", "")
