"""Offline unit tests for queue sync, SGP parsing, schedule, and model guards."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

from src.cpe.base import detect_unsupported_model
from src.schedule_utils import is_within_active_hours
from src.sgp_client import extract_router_passwords
from src.sheets_sync import export_report_csv, sync_sheet_to_db
from src.state_db import StateDB


SAMPLE_CSV = """\
,,,
Relatório de Clientes,,,
,,,
Nome/Razão Social,Status,,
CLIENTE EXEMPLO UM, Ativo ,OK,
CLIENTE EXEMPLO DOIS, Suspenso,,
CLIENTE EXEMPLO TRES, Ativo ,Ñ tem TR,C50
CLIENTE EXEMPLO QUATRO, Ativo ,Ñ tem TR,RF301K
CLIENTE EXEMPLO CINCO, Ativo ,,
CLIENTE EXEMPLO SEIS, Ativo ,,
CLIENTE EXEMPLO SEIS, Suspenso,,
"""


class _FakeResponse:
    def __init__(self, text: str) -> None:
        self.text = text
        self.encoding = "utf-8"

    def raise_for_status(self) -> None:
        return None


def test_sheet_sync_and_queue_ordering(tmp_path: Path) -> None:
    db = StateDB(tmp_path / "state.db")
    with patch("src.sheets_sync.requests.get", return_value=_FakeResponse(SAMPLE_CSV)):
        stats = sync_sheet_to_db("https://example.test/csv", db)

    assert stats["total_rows"] == 7
    assert stats["unique_clients"] == 6
    counts = db.summary_counts()
    assert counts["OK"] == 1
    assert counts["SUSPENSO"] == 1
    assert counts["SEM_TR069"] == 2
    assert counts["PENDING"] == 2

    nxt = db.next_pending()
    assert nxt is not None
    assert nxt.client_name == "CLIENTE EXEMPLO CINCO"

    db.update_task(
        nxt.client_name,
        agent_status="OK",
        cpe_ip="100.64.10.10",
        acs_status="Online+TR069+Bidirecional",
        increment_attempts=True,
    )
    nxt2 = db.next_pending()
    assert nxt2 is not None
    assert nxt2.client_name == "CLIENTE EXEMPLO SEIS"

    out_csv = export_report_csv(db, tmp_path / "report.csv")
    assert out_csv.exists()
    assert "Online+TR069+Bidirecional" in out_csv.read_text(encoding="utf-8")


def test_sgp_password_extraction_variants() -> None:
    blocks = [
        "SN: TESTSN0001\nSSID: TEST_WIFI\nSENHA DO ROTEADOR: TEST_PASS_1",
        "SENHA DO ROTEADOR: TEST_PASS_2",
    ]
    assert extract_router_passwords(blocks) == ["TEST_PASS_1", "TEST_PASS_2"]

    blocks2 = ["SENHA ROTEADOR: TEST_PASS_3@\nPPPOE:\nLOGIN: test_pppoe"]
    assert extract_router_passwords(blocks2) == ["TEST_PASS_3@"]


def test_unsupported_model_detection() -> None:
    assert detect_unsupported_model("Intelbras RF301K N300") == "RF301K"
    assert detect_unsupported_model("TP-Link Archer C50") == "Archer C50"
    assert detect_unsupported_model("Intelbras W5-1200GS") is None


def test_schedule_24x7_and_window() -> None:
    bahia_3am = datetime(2026, 12, 18, 3, 0, tzinfo=ZoneInfo("America/Bahia"))
    bahia_10am = datetime(2026, 12, 18, 10, 0, tzinfo=ZoneInfo("America/Bahia"))
    assert is_within_active_hours("24/7", "America/Bahia", bahia_3am) is True
    assert is_within_active_hours("08:00-17:00", "America/Bahia", bahia_3am) is False
    assert is_within_active_hours("08:00-17:00", "America/Bahia", bahia_10am) is True
