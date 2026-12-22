"""Persistent SQLite queue and audit ledger for Speed Bahia CPE onboarding."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional


TERMINAL_OK_STATUSES = {"OK", "JA_NO_ACS", "DRY_RUN_OK"}
SKIP_FROM_SHEET_MARKERS = {"OK", "Ñ TEM TR", "N TEM TR", "NAO TEM TR", "SEM_TR069"}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class ClientTask:
    """Represents a single customer CPE onboarding task in SQLite."""

    id: int
    sheet_row: int
    client_name: str
    contract_status: str
    sheet_mark: str
    sheet_note: str
    agent_status: str
    pppoe_user: str
    cpe_ip: str
    cpe_port: Optional[int]
    cpe_mac: str
    cpe_model: str
    acs_status: str
    attempts: int
    last_error: str
    updated_at: str


class StateDB:
    """Thread-safe SQLite checkpoint ledger so runs can pause/resume cleanly."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=30)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS clients (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sheet_row INTEGER NOT NULL,
                    client_name TEXT NOT NULL UNIQUE,
                    contract_status TEXT NOT NULL DEFAULT '',
                    sheet_mark TEXT NOT NULL DEFAULT '',
                    sheet_note TEXT NOT NULL DEFAULT '',
                    agent_status TEXT NOT NULL DEFAULT 'PENDING',
                    pppoe_user TEXT NOT NULL DEFAULT '',
                    cpe_ip TEXT NOT NULL DEFAULT '',
                    cpe_port INTEGER,
                    cpe_mac TEXT NOT NULL DEFAULT '',
                    cpe_model TEXT NOT NULL DEFAULT '',
                    acs_status TEXT NOT NULL DEFAULT '',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    client_name TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    detail TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def upsert_from_sheet(
        self,
        sheet_row: int,
        client_name: str,
        contract_status: str,
        sheet_mark: str,
        sheet_note: str,
    ) -> str:
        """Insert or sync a customer row from Google Sheets without clobbering completed runs."""
        norm_mark = sheet_mark.strip().upper()
        norm_contract = contract_status.strip().lower()
        now = _utc_now()

        initial_status = "PENDING"
        if norm_contract != "ativo":
            initial_status = "SUSPENSO"
        elif norm_mark == "OK":
            initial_status = "OK"
        elif norm_mark in {"Ñ TEM TR", "N TEM TR", "NAO TEM TR"}:
            initial_status = "SEM_TR069"

        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, agent_status FROM clients WHERE client_name = ?",
                (client_name,),
            ).fetchone()

            if row is None:
                conn.execute(
                    """
                    INSERT INTO clients (
                        sheet_row, client_name, contract_status, sheet_mark,
                        sheet_note, agent_status, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        sheet_row,
                        client_name,
                        contract_status.strip(),
                        sheet_mark.strip(),
                        sheet_note.strip(),
                        initial_status,
                        now,
                    ),
                )
                return "inserted"

            current_status = row["agent_status"]
            # If someone on the team already marked OK or Ñ tem TR in the sheet, respect it
            # (Do NOT overwrite PENDING back to SUSPENSO so requeued SUSPENSO rows get verified live in SGP!)
            new_status = current_status
            if norm_mark == "OK" and current_status not in {"OK", "JA_NO_ACS"}:
                new_status = "OK"
            elif norm_mark in {"Ñ TEM TR", "N TEM TR", "NAO TEM TR"}:
                new_status = "SEM_TR069"

            conn.execute(
                """
                UPDATE clients
                SET sheet_row = ?, contract_status = ?, sheet_mark = ?,
                    sheet_note = ?, agent_status = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    sheet_row,
                    contract_status.strip(),
                    sheet_mark.strip(),
                    sheet_note.strip(),
                    new_status,
                    now,
                    row["id"],
                ),
            )
            return "updated"

    def next_pending(
        self,
        include_retryable: bool = False,
        exclude_names: Optional[set[str]] = None,
    ) -> Optional[ClientTask]:
        """Return the next client to process sequentially."""
        statuses = ["PENDING"]
        if include_retryable:
            statuses.extend(["OFFLINE", "AGUARDANDO_ACS", "TIMEOUT_ACS", "ERRO_CPE", "ERRO_SGP"])
        placeholders = ",".join("?" for _ in statuses)
        params: List[Any] = list(statuses)
        excl_sql = ""
        if exclude_names:
            excl_list = sorted(exclude_names)
            excl_placeholders = ",".join("?" for _ in excl_list)
            excl_sql = f" AND client_name NOT IN ({excl_placeholders})"
            params.extend(excl_list)
        with self._connect() as conn:
            row = conn.execute(
                f"""
                SELECT * FROM clients
                WHERE agent_status IN ({placeholders})
                  {excl_sql}
                ORDER BY
                    CASE agent_status
                        WHEN 'PENDING' THEN 0
                        WHEN 'ERRO_SGP' THEN 1
                        WHEN 'ERRO_CPE' THEN 2
                        WHEN 'OFFLINE' THEN 3
                        ELSE 4
                    END,
                    attempts ASC,
                    sheet_row ASC
                LIMIT 1
                """,
                tuple(params),
            ).fetchone()
        return self._row_to_task(row) if row else None

    def requeue_statuses(self, statuses: List[str], *, include_all_contracts: bool = False) -> int:
        """Reset clients in the given statuses back to PENDING for immediate re-processing."""
        if not statuses:
            return 0
        placeholders = ",".join("?" for _ in statuses)
        contract_sql = "" if include_all_contracts else " AND lower(contract_status) = 'ativo'"
        with self._connect() as conn:
            cur = conn.execute(
                f"""
                UPDATE clients
                SET agent_status = 'PENDING', updated_at = ?
                WHERE agent_status IN ({placeholders})
                  {contract_sql}
                """,
                (_utc_now(), *statuses),
            )
            return cur.rowcount

    def reset_stale_queued(self) -> int:
        with self._connect() as conn:
            cur = conn.execute(
                "UPDATE clients SET agent_status = 'PENDING' WHERE agent_status = 'QUEUED_CPE'"
            )
            return cur.rowcount

    def list_by_status(self, statuses: List[str]) -> List[ClientTask]:
        placeholders = ",".join("?" for _ in statuses)
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT * FROM clients
                WHERE agent_status IN ({placeholders})
                ORDER BY sheet_row ASC
                """,
                tuple(statuses),
            ).fetchall()
        return [self._row_to_task(r) for r in rows]

    def get_client(self, client_name: str) -> Optional[ClientTask]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM clients WHERE lower(client_name) = lower(?)",
                (client_name.strip(),),
            ).fetchone()
        return self._row_to_task(row) if row else None

    def update_task(
        self,
        client_name: str,
        *,
        agent_status: str,
        pppoe_user: Optional[str] = None,
        cpe_ip: Optional[str] = None,
        cpe_port: Optional[int] = None,
        cpe_mac: Optional[str] = None,
        cpe_model: Optional[str] = None,
        acs_status: Optional[str] = None,
        last_error: Optional[str] = None,
        increment_attempts: bool = False,
    ) -> None:
        now = _utc_now()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM clients WHERE client_name = ?", (client_name,)
            ).fetchone()
            if not row:
                return
            attempts = row["attempts"] + (1 if increment_attempts else 0)
            conn.execute(
                """
                UPDATE clients SET
                    agent_status = ?,
                    pppoe_user = COALESCE(?, pppoe_user),
                    cpe_ip = COALESCE(?, cpe_ip),
                    cpe_port = COALESCE(?, cpe_port),
                    cpe_mac = COALESCE(?, cpe_mac),
                    cpe_model = COALESCE(?, cpe_model),
                    acs_status = COALESCE(?, acs_status),
                    last_error = COALESCE(?, last_error),
                    attempts = ?,
                    updated_at = ?
                WHERE client_name = ?
                """,
                (
                    agent_status,
                    pppoe_user,
                    cpe_ip,
                    cpe_port,
                    cpe_mac,
                    cpe_model,
                    acs_status,
                    last_error,
                    attempts,
                    now,
                    client_name,
                ),
            )

    def log_event(self, client_name: str, event_type: str, detail: str) -> None:
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO events (client_name, event_type, detail, created_at) VALUES (?, ?, ?, ?)",
                (client_name, event_type, detail[:1500], _utc_now()),
            )

    def summary_counts(self) -> Dict[str, int]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT agent_status, COUNT(*) AS cnt FROM clients GROUP BY agent_status"
            ).fetchall()
        return {r["agent_status"]: r["cnt"] for r in rows}

    def export_rows(self) -> List[ClientTask]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM clients ORDER BY sheet_row ASC"
            ).fetchall()
        return [self._row_to_task(r) for r in rows]

    @staticmethod
    def _row_to_task(row: sqlite3.Row) -> ClientTask:
        return ClientTask(
            id=row["id"],
            sheet_row=row["sheet_row"],
            client_name=row["client_name"],
            contract_status=row["contract_status"],
            sheet_mark=row["sheet_mark"],
            sheet_note=row["sheet_note"],
            agent_status=row["agent_status"],
            pppoe_user=row["pppoe_user"],
            cpe_ip=row["cpe_ip"],
            cpe_port=row["cpe_port"],
            cpe_mac=row["cpe_mac"],
            cpe_model=row["cpe_model"],
            acs_status=row["acs_status"],
            attempts=row["attempts"],
            last_error=row["last_error"],
            updated_at=row["updated_at"],
        )

