"""Sync client queue from Speed Bahia Google Sheets CSV and export progress reports."""

from __future__ import annotations

import csv
import io
import socket
from pathlib import Path
from typing import Dict, List, Tuple

import requests
import urllib3.util.connection as urllib3_cn

from .state_db import StateDB

# Prefer IPv4 to avoid blackholed IPv6 SYN-SENT stalls on Google Sheets redirects
urllib3_cn.allowed_gai_family = lambda: socket.AF_INET


def fetch_sheet_rows(csv_url: str, timeout: tuple[int, int] = (5, 10)) -> List[Tuple[int, str, str, str, str]]:
    """Download and parse the Speed Bahia client Google Sheet CSV."""
    resp = requests.get(csv_url, timeout=timeout)
    resp.raise_for_status()
    resp.encoding = "utf-8"
    reader = csv.reader(io.StringIO(resp.text))
    raw_rows = list(reader)

    header_idx = next(
        (i for i, row in enumerate(raw_rows) if any("Nome" in col for col in row)),
        6,
    )

    parsed: List[Tuple[int, str, str, str, str]] = []
    for idx, row in enumerate(raw_rows[header_idx + 1 :], start=header_idx + 2):
        name = row[0].strip() if len(row) > 0 else ""
        if not name:
            continue
        status = row[1].strip() if len(row) > 1 else ""
        mark = row[2].strip() if len(row) > 2 else ""
        note = row[3].strip() if len(row) > 3 else ""
        parsed.append((idx, name, status, mark, note))
    return parsed


def sync_sheet_to_db(csv_url: str, db: StateDB) -> Dict[str, int]:
    """Sync all rows from Google Sheets into SQLite without overwriting completed states."""
    rows = fetch_sheet_rows(csv_url)
    # Deduplicate clients with multiple contract rows: keep 'Ativo' if any row is active
    merged: Dict[str, Tuple[int, str, str, str]] = {}
    for sheet_row, name, status, mark, note in rows:
        prev = merged.get(name)
        if prev is None:
            merged[name] = (sheet_row, status, mark, note)
            continue
        p_row, p_status, p_mark, p_note = prev
        best_status = "Ativo" if (p_status.strip().lower() == "ativo" or status.strip().lower() == "ativo") else p_status
        best_mark = p_mark or mark
        best_note = p_note or note
        merged[name] = (p_row, best_status, best_mark, best_note)

    inserted = 0
    updated = 0
    for name, (sheet_row, status, mark, note) in merged.items():
        action = db.upsert_from_sheet(sheet_row, name, status, mark, note)
        if action == "inserted":
            inserted += 1
        else:
            updated += 1
    return {"total_rows": len(rows), "unique_clients": len(merged), "inserted": inserted, "updated": updated}


def export_report_csv(db: StateDB, output_path: Path) -> Path:
    """Export current agent ledger in a format directly copyable back to Google Sheets."""
    rows = db.export_rows()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(
            [
                "Linha Planilha",
                "Nome/Razão Social",
                "Status Contrato",
                "Marcação Planilha",
                "Status Agente",
                "PPPoE",
                "IP CPE",
                "Porta",
                "MAC",
                "Modelo CPE",
                "Status ACS",
                "Tentativas",
                "Último Erro / Obs",
                "Atualizado Em",
            ]
        )
        for t in rows:
            writer.writerow(
                [
                    t.sheet_row,
                    t.client_name,
                    t.contract_status,
                    t.sheet_mark,
                    t.agent_status,
                    t.pppoe_user,
                    t.cpe_ip,
                    t.cpe_port or "",
                    t.cpe_mac,
                    t.cpe_model,
                    t.acs_status,
                    t.attempts,
                    t.last_error,
                    t.updated_at,
                ]
            )
    return output_path
