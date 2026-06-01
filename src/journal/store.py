"""SQLite-backed trade journal — log trades and track outcomes."""
from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, date
from pathlib import Path

# Persist under /tmp on Cloud Run (writeable), local data/ dir otherwise
_DB_PATH = Path(os.environ.get("JOURNAL_DB", "/tmp/trade_journal.db"))
_DB_PATH.parent.mkdir(parents=True, exist_ok=True)

_lock = threading.Lock()


def _init_db():
    with sqlite3.connect(_DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS trades (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                ticker TEXT NOT NULL,
                market TEXT NOT NULL,
                scan_type TEXT,
                entry_low REAL,
                entry_high REAL,
                entry_price REAL,
                stop_loss REAL,
                target_1 REAL,
                target_2 REAL,
                shares INTEGER,
                risk_amount REAL,
                hold_time TEXT,
                signals TEXT,
                notes TEXT,
                status TEXT DEFAULT 'open',
                exit_price REAL,
                exit_date TEXT,
                outcome TEXT,
                pnl REAL,
                pnl_pct REAL
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_status ON trades(status)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ticker ON trades(ticker, market)")
        conn.commit()


_init_db()


@contextmanager
def _conn():
    with _lock:
        c = sqlite3.connect(_DB_PATH)
        c.row_factory = sqlite3.Row
        try:
            yield c
            c.commit()
        finally:
            c.close()


def log_trade(payload: dict) -> dict:
    """Log a new trade to the journal. Returns the inserted row."""
    now = datetime.now().isoformat()
    with _conn() as c:
        cur = c.execute(
            """INSERT INTO trades (
                created_at, ticker, market, scan_type,
                entry_low, entry_high, entry_price,
                stop_loss, target_1, target_2,
                shares, risk_amount, hold_time,
                signals, notes, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')""",
            (
                now,
                payload.get("ticker"),
                payload.get("market", "us"),
                payload.get("scan_type"),
                payload.get("entry_low"),
                payload.get("entry_high"),
                payload.get("entry_price"),
                payload.get("stop_loss"),
                payload.get("target_1"),
                payload.get("target_2"),
                payload.get("shares"),
                payload.get("risk_amount"),
                payload.get("hold_time"),
                payload.get("signals"),
                payload.get("notes", ""),
            ),
        )
        tid = cur.lastrowid
        row = c.execute("SELECT * FROM trades WHERE id = ?", (tid,)).fetchone()
        return dict(row)


def list_trades(market: str | None = None, status: str | None = None, limit: int = 100) -> list[dict]:
    q = "SELECT * FROM trades WHERE 1=1"
    params = []
    if market:
        q += " AND market = ?"
        params.append(market)
    if status:
        q += " AND status = ?"
        params.append(status)
    q += " ORDER BY created_at DESC LIMIT ?"
    params.append(limit)
    with _conn() as c:
        rows = c.execute(q, params).fetchall()
        return [dict(r) for r in rows]


def close_trade(trade_id: int, exit_price: float, outcome: str = "manual") -> dict | None:
    with _conn() as c:
        row = c.execute("SELECT * FROM trades WHERE id = ?", (trade_id,)).fetchone()
        if not row:
            return None
        entry = row["entry_price"] or ((row["entry_low"] or 0) + (row["entry_high"] or 0)) / 2
        shares = row["shares"] or 0
        pnl = (exit_price - entry) * shares
        pnl_pct = ((exit_price / entry) - 1) * 100 if entry > 0 else 0
        c.execute(
            """UPDATE trades SET
                status='closed', exit_price=?, exit_date=?, outcome=?,
                pnl=?, pnl_pct=?
            WHERE id=?""",
            (exit_price, datetime.now().isoformat(), outcome, pnl, pnl_pct, trade_id),
        )
        row = c.execute("SELECT * FROM trades WHERE id = ?", (trade_id,)).fetchone()
        return dict(row)


def delete_trade(trade_id: int) -> bool:
    with _conn() as c:
        cur = c.execute("DELETE FROM trades WHERE id = ?", (trade_id,))
        return cur.rowcount > 0


def get_stats(market: str | None = None) -> dict:
    """Compute aggregate stats: win rate, total P&L, avg R, etc."""
    q = "SELECT * FROM trades WHERE status = 'closed'"
    params = []
    if market:
        q += " AND market = ?"
        params.append(market)
    with _conn() as c:
        rows = c.execute(q, params).fetchall()
        closed = [dict(r) for r in rows]

        q_open = "SELECT COUNT(*) as n FROM trades WHERE status='open'"
        params_open = []
        if market:
            q_open += " AND market=?"
            params_open.append(market)
        open_count = c.execute(q_open, params_open).fetchone()["n"]

    if not closed:
        return {
            "total_trades": 0,
            "open_trades": open_count,
            "win_rate": 0,
            "total_pnl": 0,
            "avg_pnl": 0,
            "best_trade": 0,
            "worst_trade": 0,
        }

    pnls = [t["pnl"] or 0 for t in closed]
    wins = [p for p in pnls if p > 0]
    return {
        "total_trades": len(closed),
        "open_trades": open_count,
        "win_rate": round((len(wins) / len(closed)) * 100, 1),
        "total_pnl": round(sum(pnls), 2),
        "avg_pnl": round(sum(pnls) / len(pnls), 2),
        "best_trade": round(max(pnls), 2),
        "worst_trade": round(min(pnls), 2),
    }
