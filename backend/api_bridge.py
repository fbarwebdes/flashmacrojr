#!/usr/bin/env python3
"""Local HTTP Bridge & static server for the FlashMacroJr frontend (port 8787)."""

from __future__ import annotations

import argparse
import csv
import io
import json
import mimetypes
import os
import re
import signal
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import urlparse

BACKEND_DIR = Path(__file__).resolve().parent
ROOT_DIR = BACKEND_DIR.parent
DIST_DIR = ROOT_DIR / "dist"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from src.config import AgentConfig, load_config  # noqa: E402
from src.sheets_sync import export_report_csv, sync_sheet_to_db  # noqa: E402
from src.state_db import StateDB  # noqa: E402
from src.tunnel import SSHTunnelManager  # noqa: E402


def _read_pid_alive(pid_file: Path) -> Optional[int]:
    if not pid_file.exists():
        return None
    try:
        pid = int(pid_file.read_text(encoding="utf-8").strip())
        os.kill(pid, 0)
        return pid
    except Exception:
        return None


def _tail_log_status(log_path: Path) -> tuple[Optional[str], str]:
    if not log_path.exists():
        return None, "Em espera (fila pronta)"
    try:
        lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()[-40:]
    except OSError:
        return None, "Em espera"

    active_client = None
    step_label = "Em espera"
    for line in reversed(lines):
        m_proc = re.search(r"Processing client:\s*(.+?)\s*===", line)
        m_sgp = re.search(r"SGP lookup:\s*(.+?)\s*===", line)
        m_saved = re.search(r"SAVED TR-069 on\s+(.+?)\s+\(", line)
        m_pass2 = re.search(r"(Pass 2: Checking .+)", line)
        if m_pass2:
            return None, m_pass2.group(1)
        if m_saved:
            return m_saved.group(1), f"TR-069 salvo: {m_saved.group(1)}"
        if m_sgp:
            return m_sgp.group(1), f"Consultando SGP: {m_sgp.group(1)}"
        if m_proc:
            return m_proc.group(1), f"Processando: {m_proc.group(1)}"
    return active_client, step_label


def _sanitized_config(cfg: AgentConfig, bridge_port: int) -> Dict[str, Any]:
    """Return UI config without ever exposing passwords or API keys."""
    return {
        "sshHost": cfg.ssh_host,
        "sshPort": cfg.ssh_port,
        "sshUser": cfg.ssh_user,
        "socksHost": cfg.socks_host,
        "socksPort": cfg.socks_port,
        "sgpUrl": cfg.sgp_url,
        "sgpUser": cfg.sgp_user,
        "sgpCdpUrl": cfg.sgp_cdp_url,
        "acsUrl": cfg.acs_url,
        "acsTr069Url": cfg.acs_tr069_url,
        "acsUser": cfg.acs_user,
        "tr069AcsUsername": cfg.tr069_acs_username,
        "tr069ConnreqUsername": cfg.tr069_connreq_username,
        "tr069InformInterval": cfg.tr069_inform_interval,
        "googleSheetUrl": cfg.google_sheet_url,
        "activeHours": cfg.active_hours,
        "timezone": cfg.timezone,
        "cpePorts": ",".join(str(p) for p in cfg.cpe_ports),
        "acsWaitTimeoutSec": cfg.acs_wait_timeout_sec,
        "acsPollIntervalSec": cfg.acs_poll_interval_sec,
        "interCpeJitterMinSec": cfg.inter_cpe_jitter_min_sec,
        "interCpeJitterMaxSec": cfg.inter_cpe_jitter_max_sec,
        "verifyImmediately": cfg.verify_immediately,
        "autoUnlockOntDom": cfg.auto_unlock_ont_dom,
        "dryRun": cfg.dry_run,
        "geminiModel": cfg.gemini_model,
        "llmBaseUrl": cfg.llm_base_url,
        "llmModel": cfg.llm_model,
        "apiBridgeUrl": f"http://127.0.0.1:{bridge_port}",
    }


def _update_env_safe(env_path: Path, updates: Dict[str, str]) -> None:
    existing = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    out = []
    seen = set()
    for line in existing:
        if "=" in line and not line.strip().startswith("#"):
            key = line.split("=", 1)[0].strip()
            if key in updates:
                out.append(f"{key}={updates[key]}")
                seen.add(key)
                continue
        out.append(line)
    for key, val in updates.items():
        if key not in seen:
            out.append(f"{key}={val}")
    env_path.write_text("\n".join(out) + "\n", encoding="utf-8")
    os.chmod(env_path, 0o600)


class BridgeHandler(BaseHTTPRequestHandler):
    server_version = "FlashMacroJrBridge/1.0"

    @property
    def cfg(self) -> AgentConfig:
        return load_config(BACKEND_DIR / ".env")

    @property
    def db(self) -> StateDB:
        return StateDB(self.cfg.db_path)

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._send_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8", "replace")
        return json.loads(raw) if raw.strip() else {}

    def _build_daemon_state(self, cfg: AgentConfig) -> Dict[str, Any]:
        pid = _read_pid_alive(cfg.data_dir / "agent.pid")
        tunnel_ok = SSHTunnelManager(cfg).is_socks_open(timeout=0.4)
        active_client, step_label = _tail_log_status(cfg.logs_dir / "agent.log")
        if pid is None and not cfg.stop_flag_path.exists():
            step_label = step_label if "Conclu" in step_label else "Em espera (pronto para iniciar)"
        return {
            "running": pid is not None,
            "pid": pid,
            "stopFlag": cfg.stop_flag_path.exists(),
            "retryOffline": False,
            "tunnelConnected": tunnel_ok,
            "sgpSessionValid": cfg.sgp_storage_state.exists() or bool(cfg.sgp_cdp_url),
            "lastSyncAt": "",
            "lastSweepAt": "",
            "activeClientName": active_client,
            "currentStepLabel": step_label,
        }

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors()
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            cfg = self.cfg
            return self._send_json(
                200,
                {
                    "ok": True,
                    "daemon": self._build_daemon_state(cfg),
                    "summary": self.db.summary_counts(),
                },
            )

        if path == "/api/state":
            cfg = self.cfg
            db = self.db
            rows = db.export_rows()
            clients = [
                {
                    "id": t.id,
                    "sheet_row": t.sheet_row,
                    "client_name": t.client_name,
                    "contract_status": t.contract_status,
                    "sheet_mark": t.sheet_mark,
                    "sheet_note": t.sheet_note,
                    "agent_status": t.agent_status,
                    "pppoe_user": t.pppoe_user,
                    "cpe_ip": t.cpe_ip,
                    "cpe_port": t.cpe_port,
                    "cpe_mac": t.cpe_mac,
                    "cpe_model": t.cpe_model,
                    "acs_status": t.acs_status,
                    "attempts": t.attempts,
                    "last_error": t.last_error,
                    "updated_at": t.updated_at,
                }
                for t in rows
            ]
            with db._connect() as conn:
                ev_rows = conn.execute(
                    "SELECT id, client_name, event_type, detail, created_at FROM events ORDER BY id DESC LIMIT 150"
                ).fetchall()
            events = [dict(r) for r in ev_rows]
            return self._send_json(
                200,
                {
                    "clients": clients,
                    "events": events,
                    "daemon": self._build_daemon_state(cfg),
                    "config": _sanitized_config(cfg, self.server.server_port),
                    "summary": db.summary_counts(),
                },
            )

        if path == "/api/export":
            cfg = self.cfg
            csv_path = export_report_csv(self.db, cfg.data_dir / "relatorio_speedbahia.csv")
            data = csv_path.read_bytes()
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="relatorio_flashmacrojr.csv"')
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        # Serve compiled Vite frontend from ../dist if present
        if DIST_DIR.exists():
            rel = path.lstrip("/") or "index.html"
            target = (DIST_DIR / rel).resolve()
            if not str(target).startswith(str(DIST_DIR.resolve())) or not target.is_file():
                target = DIST_DIR / "index.html"
            ctype, _ = mimetypes.guess_type(str(target))
            data = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return

        self._send_json(404, {"error": "Not found (run npm run build to serve dist/)"})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        cfg = self.cfg
        body = self._read_json()

        if path == "/api/daemon/start":
            cmd = [sys.executable, str(BACKEND_DIR / "agent.py"), "start"]
            if body.get("retryOffline"):
                cmd.append("--retry-offline")
            if body.get("dryRun"):
                cmd.append("--dry-run")
            if body.get("workers"):
                cmd.extend(["--workers", str(int(body["workers"]))])
            res = subprocess.run(cmd, cwd=str(BACKEND_DIR), capture_output=True, text=True)
            return self._send_json(
                200 if res.returncode == 0 else 409,
                {"ok": res.returncode == 0, "output": res.stdout.strip() or res.stderr.strip(), "daemon": self._build_daemon_state(cfg)},
            )

        if path == "/api/daemon/stop":
            res = subprocess.run(
                [sys.executable, str(BACKEND_DIR / "agent.py"), "stop"],
                cwd=str(BACKEND_DIR),
                capture_output=True,
                text=True,
            )
            return self._send_json(
                200,
                {"ok": res.returncode == 0, "output": res.stdout.strip(), "daemon": self._build_daemon_state(cfg)},
            )

        if path == "/api/daemon/verify-acs":
            subprocess.Popen(
                [sys.executable, str(BACKEND_DIR / "agent.py"), "verify-acs"],
                cwd=str(BACKEND_DIR),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            return self._send_json(200, {"ok": True, "message": "Varredura ACS iniciada em segundo plano."})

        if path == "/api/daemon/run-next":
            subprocess.Popen(
                [sys.executable, str(BACKEND_DIR / "agent.py"), "run", "--limit", "1"],
                cwd=str(BACKEND_DIR),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            return self._send_json(200, {"ok": True, "message": "Execução unitária iniciada."})

        if path == "/api/daemon/run-client":
            cname = str(body.get("clientName") or "").strip()
            if not cname:
                return self._send_json(400, {"error": "clientName is required"})
            subprocess.Popen(
                [sys.executable, str(BACKEND_DIR / "agent.py"), "run", "--client", cname],
                cwd=str(BACKEND_DIR),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            return self._send_json(200, {"ok": True, "message": f"Processamento de {cname} iniciado."})

        if path == "/api/sync":
            db = self.db
            csv_text = body.get("csvText")
            if isinstance(csv_text, str) and csv_text.strip():
                rows = list(csv.reader(io.StringIO(csv_text)))
                hdr = next((i for i, r in enumerate(rows) if any("Nome" in c for c in r)), 0)
                ins = upd = 0
                for idx, row in enumerate(rows[hdr + 1 :], start=hdr + 2):
                    name = row[0].strip() if len(row) > 0 else ""
                    if not name:
                        continue
                    act = db.upsert_from_sheet(
                        idx,
                        name,
                        row[1].strip() if len(row) > 1 else "",
                        row[2].strip() if len(row) > 2 else "",
                        row[3].strip() if len(row) > 3 else "",
                    )
                    if act == "inserted":
                        ins += 1
                    else:
                        upd += 1
                db.log_event("SYSTEM", "SYNC", f"CSV importado via UI: {ins} novos, {upd} atualizados")
                return self._send_json(200, {"ok": True, "inserted": ins, "updated": upd})

            sheet_url = str(body.get("googleSheetUrl") or cfg.google_sheet_url).strip()
            stats = sync_sheet_to_db(sheet_url, db)
            db.log_event("SYSTEM", "SYNC", f"Planilha sincronizada: {stats}")
            return self._send_json(200, {"ok": True, **stats})

        m_client = re.match(r"^/api/clients/(\d+)/(status|note)$", path)
        if m_client:
            cid = int(m_client.group(1))
            action = m_client.group(2)
            db = self.db
            with db._connect() as conn:
                row = conn.execute("SELECT client_name FROM clients WHERE id = ?", (cid,)).fetchone()
            if not row:
                return self._send_json(404, {"error": "Client not found"})
            cname = row["client_name"]
            if action == "status":
                new_status = str(body.get("status") or "").strip()
                acs_status = body.get("acsStatus")
                db.update_task(cname, agent_status=new_status, acs_status=acs_status)
                db.log_event(cname, new_status, f"Status alterado via interface para {new_status}")
                return self._send_json(200, {"ok": True})
            if action == "note":
                note = str(body.get("note") or "")
                with db._connect() as conn:
                    conn.execute("UPDATE clients SET sheet_note = ? WHERE id = ?", (note, cid))
                return self._send_json(200, {"ok": True})

        if path == "/api/config":
            mapping = {
                "sshHost": "SSH_HOST",
                "sshPort": "SSH_PORT",
                "sshUser": "SSH_USER",
                "socksHost": "SOCKS_HOST",
                "socksPort": "SOCKS_PORT",
                "sgpUrl": "SGP_URL",
                "sgpUser": "SGP_USER",
                "sgpCdpUrl": "SGP_CDP_URL",
                "acsUrl": "ACS_URL",
                "acsTr069Url": "ACS_TR069_URL",
                "acsUser": "ACS_USER",
                "tr069AcsUsername": "TR069_ACS_USERNAME",
                "tr069ConnreqUsername": "TR069_CONNREQ_USERNAME",
                "tr069InformInterval": "TR069_INFORM_INTERVAL",
                "googleSheetUrl": "GOOGLE_SHEET_URL",
                "activeHours": "ACTIVE_HOURS",
                "timezone": "TIMEZONE",
                "cpePorts": "CPE_PORTS",
                "acsWaitTimeoutSec": "ACS_WAIT_TIMEOUT_SEC",
                "acsPollIntervalSec": "ACS_POLL_INTERVAL_SEC",
                "interCpeJitterMinSec": "INTER_CPE_JITTER_MIN_SEC",
                "interCpeJitterMaxSec": "INTER_CPE_JITTER_MAX_SEC",
                "verifyImmediately": "VERIFY_IMMEDIATELY",
                "autoUnlockOntDom": "AUTO_UNLOCK_ONT_DOM",
                "dryRun": "DRY_RUN",
                "geminiModel": "GEMINI_MODEL",
                "llmBaseUrl": "LLM_BASE_URL",
                "llmModel": "LLM_MODEL",
            }
            updates: Dict[str, str] = {}
            for ui_key, env_key in mapping.items():
                if ui_key in body and body[ui_key] is not None:
                    val = body[ui_key]
                    if isinstance(val, bool):
                        updates[env_key] = "true" if val else "false"
                    else:
                        updates[env_key] = str(val)
            if updates:
                _update_env_safe(BACKEND_DIR / ".env", updates)
            return self._send_json(200, {"ok": True, "config": _sanitized_config(self.cfg, self.server.server_port)})

        self._send_json(404, {"error": "Endpoint not found"})


def main() -> int:
    parser = argparse.ArgumentParser(description="FlashMacroJr Local API Bridge & UI Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()

    httpd = ThreadingHTTPServer((args.host, args.port), BridgeHandler)
    print(f"FlashMacroJr UI + API Bridge listening on http://{args.host}:{args.port}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
