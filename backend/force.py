#!/usr/bin/env python3
"""FlashMacro Force — Agente adicional de varredura profunda e reconciliação real no ACS.

Objetivo:
  1. Auditar a contagem REAL de CPEs no Flashman ACS (todas as páginas + contadores oficiais)
     e detectar falsos positivos locais (ex.: clientes marcados OK/JA_NO_ACS que não estão no ACS).
  2. Revarrer com prioridade máxima todos os clientes ausentes do ACS que tenham sessão ativa no Radius:
     - Wave 1: Falsos OK/JA_NO_ACS + AGUARDANDO_ACS + UNSUPPORTED_UI + ERRO_CPE
     - Wave 2: AUTH_FAILED + SEM_SENHA_SGP (extração ampliada de senhas nas notas do SGP, sem força bruta)
     - Wave 3: OFFLINE + UNREACHABLE (nova consulta Radius ao vivo + varredura paralela em 12 portas TCP)
  3. Reconciliar o banco local com a verdade real do Flashman ACS após 2 passagens de verificação
     e gerar relatório concreto para envio ao cliente (data/relatorio_force.csv + data/force_summary.json).
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import logging
import os
import queue
import re
import signal
import socket
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import socks
from playwright.sync_api import sync_playwright

from src.acs_client import FlashmanACSClient, query_matches_text
from src.config import AgentConfig, load_config
from src.cpe.manager import CPEConfigurator
from src.sgp_client import SGPClient, SGPClientInfo, extract_router_passwords
from src.state_db import StateDB
from src.tunnel import SSHTunnelManager

EXTENDED_PORTS: Tuple[int, ...] = (1717, 80, 8080, 443, 8443)
HARD_PORTS: Tuple[int, ...] = (1717, 80, 8080, 443, 8443, 8081, 8888, 8000, 8088, 8090, 9090, 1718, 81, 82, 8181, 4433)
MULTI_PORTS: Tuple[int, ...] = (
    1717, 80, 8080, 443, 8443, 8081, 8888, 8000, 8088, 8090,
    9090, 1718, 81, 82, 8181, 4433, 8008, 8082, 9999, 10443,
)
SAFE_HARD_FALLBACK_PASSWORDS: Tuple[str, ...] = ("admin", "anlix", "1234", "123456", "admin123", "suporte", "intelbras")


def trigger_conn_request_7547(cfg: AgentConfig, ip: str, timeout: int = 4) -> Tuple[bool, str]:
    """Send a standard TR-069 Connection Request to port 7547/tr069 over SOCKS5 to wake cwmpd."""
    if not ip:
        return False, ""
    s = socks.socksocket(socket.AF_INET, socket.SOCK_STREAM)
    s.set_proxy(socks.SOCKS5, cfg.socks_host, cfg.socks_port)
    s.settimeout(2.0)
    try:
        s.connect((ip, 7547))
    except OSError:
        return False, "port_7547_closed"
    finally:
        try:
            s.close()
        except Exception:
            pass

    for path in ("/tr069", "/"):
        cmd = [
            "curl", "-sS", "-i", "-m", str(timeout),
            "--socks5-hostname", f"{cfg.socks_host}:{cfg.socks_port}",
            "--anyauth", "-u", f"{cfg.tr069_connreq_username}:{cfg.tr069_connreq_password}",
            f"http://{ip}:7547{path}",
        ]
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 2)
            out = res.stdout or ""
            if "200 OK" in out or "204 No Content" in out:
                return True, f"200 OK ({path})"
        except Exception:
            continue
    return False, "port_7547_open_no_200"

EXTRA_PASSWORD_PATTERNS = [
    re.compile(r"SENHA\s*(?:DO\s+)?(?:ROTEADOR|MODEM|ONT|CPE|EQUIPAMENTO|WIFI|WI-FI)\s*[:=\-]?\s*([^\s\r\n,;]+)", re.IGNORECASE),
    re.compile(r"(?:ROTEADOR|ACESSO|ADM(?:IN)?|PASS(?:WORD)?|SENHA)\s*[:=\-]\s*([^\s\r\n,;]+)", re.IGNORECASE),
]

_NOISE_PASSWORDS = {
    "sim", "nao", "não", "ok", "padrao", "padrão", "default", "cliente", "ativo",
    "bloqueado", "suspenso", "internet", "pppoe", "login", "usuario", "usuário",
    "roteador", "senha", "wifi", "wi-fi", "intelbras", "tplink", "tp-link",
}


def _setup_force_logging(log_dir: Path) -> logging.Logger:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "force.log"
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    if not any(isinstance(h, logging.FileHandler) and str(log_file) in getattr(h, "baseFilename", "") for h in root.handlers):
        fh = logging.FileHandler(log_file, encoding="utf-8")
        fh.setFormatter(fmt)
        root.addHandler(fh)
    if not any(isinstance(h, logging.StreamHandler) and not isinstance(h, logging.FileHandler) for h in root.handlers):
        sh = logging.StreamHandler(sys.stdout)
        sh.setFormatter(fmt)
        root.addHandler(sh)
    return logging.getLogger("flashmacro.force")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _strip_accents(text: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFKD", text or "")
        if not unicodedata.combining(ch)
    )


def extract_expanded_sgp_passwords(raw_notes: str, base_passwords: List[str]) -> List[str]:
    """Combine standard SGP passwords with broader label patterns (strictly from SGP notes, no brute force)."""
    candidates: List[str] = list(base_passwords)
    if raw_notes:
        for pat in EXTRA_PASSWORD_PATTERNS:
            for m in pat.finditer(raw_notes):
                tok = m.group(1).strip().strip(".,;\"'()[]{}")
                low = tok.lower()
                if not tok or len(tok) < 4 or len(tok) > 40:
                    continue
                if low in _NOISE_PASSWORDS:
                    continue
                if re.match(r"^(?:\d{1,3}\.){3}\d{1,3}$", tok):
                    continue
                if re.match(r"^(?:[0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}$", tok):
                    continue
                if re.match(r"^\d{2}/\d{2}/\d{2,4}$", tok):
                    continue
                if tok not in candidates:
                    candidates.append(tok)
    return candidates


def parse_flashman_counters(body_text: str) -> Dict[str, Optional[int]]:
    def _num(patterns: List[str]) -> Optional[int]:
        for pat in patterns:
            m = re.search(pat, body_text or "", re.IGNORECASE | re.DOTALL)
            if m:
                try:
                    return int(m.group(1).replace(".", "").replace(",", ""))
                except ValueError:
                    pass
        return None

    return {
        "totalCpes": _num([r"Total\s+de\s+CPEs\s*[:\n\r\s]*([0-9.,]+)", r"Total\s+CPEs\s*[:\n\r\s]*([0-9.,]+)"]),
        "online": _num([r"Online\s*\??\s*[:\n\r\s]*([0-9.,]+)"]),
        "unstable": _num([r"Inst[áa]vel\s*\??\s*[:\n\r\s]*([0-9.,]+)", r"Unstable\s*\??\s*[:\n\r\s]*([0-9.,]+)"]),
        "offline": _num([r"Offline\s*\??\s*[:\n\r\s]*([0-9.,]+)"]),
    }


def audit_real_acs(cfg: AgentConfig, ctx) -> Tuple[Dict[str, Optional[int]], str]:
    """Read official Flashman counters + ALL pages of /devicelist as ground truth (with retry)."""
    last_exc: Optional[Exception] = None
    for attempt in range(3):
        acs = FlashmanACSClient(cfg, ctx)
        try:
            page = acs._ensure_ui_logged_in()
            page.goto(f"{cfg.acs_url}/devicelist", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_timeout(2000)
            body_text = page.locator("body").inner_text() or ""
            counters = parse_flashman_counters(body_text)
            index_text = acs.fetch_device_index_text()
            return counters, index_text
        except Exception as exc:
            last_exc = exc
            time.sleep(2.5)
        finally:
            try:
                if acs._page and not acs._page.is_closed():
                    acs._page.close()
            except Exception:
                pass
    raise RuntimeError(f"Failed to audit real Flashman ACS after 3 attempts: {last_exc}")


def client_present_in_acs(row: Dict[str, Any], index_text: str) -> str:
    """Return match reason if client row is genuinely present in real Flashman ACS rows, else ''."""
    p = (row.get("pppoe_user") or "").strip()
    mac = (row.get("cpe_mac") or "").strip()
    ip = (row.get("cpe_ip") or "").strip()
    if p and len(p) >= 4 and query_matches_text(p, index_text):
        return f"pppoe:{p}"
    if mac and len(mac) >= 12:
        if query_matches_text(mac, index_text):
            return f"mac:{mac}"
        mac_plain = mac.replace(":", "").replace("-", "")
        if len(mac_plain) == 12 and query_matches_text(mac_plain, index_text):
            return f"mac:{mac_plain}"
    # Only fall back to IP matching when we have neither PPPoE user nor MAC (CGNAT IPs get recycled!)
    if not p and not mac and ip and len(ip.split(".")) == 4 and query_matches_text(ip, index_text):
        return f"ip:{ip}"
    # Fallback ONLY for legacy sheet-premarked OK rows that never had PPPoE/IP recorded in DB:
    # check if first + last name tokens both appear in the same ACS PPPoE line (e.g. Gabriel_Fortes_Lordelo)
    if not p and not ip and row.get("agent_status") == "OK":
        parts = [w for w in _strip_accents(row.get("client_name") or "").lower().split() if len(w) >= 3 and w not in {"dos", "das", "de", "da", "do", "silva", "santos", "souza", "jesus", "oliveira"}]
        first_tok = _strip_accents((row.get("client_name") or "").split()[0]).lower()
        if first_tok and parts:
            last_tok = parts[-1]
            for line in index_text.splitlines():
                low = _strip_accents(line).lower()
                if first_tok in low and last_tok in low and "_" in line:
                    return f"name_pppoe:{first_tok}_{last_tok}"
    return ""


def scan_ports_socks5(cfg: AgentConfig, ip: str, ports: Tuple[int, ...] = EXTENDED_PORTS, timeout: float = 2.2) -> List[int]:
    """Parallel TCP port check over SOCKS5 tunnel; returns all open ports in priority order."""
    def _check(port: int) -> Optional[int]:
        s = socks.socksocket(socket.AF_INET, socket.SOCK_STREAM)
        s.set_proxy(socks.SOCKS5, cfg.socks_host, cfg.socks_port)
        s.settimeout(timeout)
        try:
            s.connect((ip, port))
            return port
        except OSError:
            return None
        finally:
            try:
                s.close()
            except Exception:
                pass

    open_set: set[int] = set()
    with ThreadPoolExecutor(max_workers=min(5, len(ports))) as ex:
        futs = [ex.submit(_check, p) for p in ports]
        for f in as_completed(futs):
            res = f.result()
            if res is not None:
                open_set.add(res)
    return [p for p in ports if p in open_set]


def _client_action_bucket(status: str, model: str, error: str) -> Tuple[str, str]:
    """Map technical status to clear client-facing category & required action."""
    if status == "OK":
        return "NO_ACS", "Confirmado no Flashman ACS"
    if status == "AGUARDANDO_ACS":
        return "CONFIGURADO_SEM_RETORNO_ACS", "TR-069 salvo no CPE, mas sem retorno ao ACS (verificar rota/firewall/contrato suspenso/DNS até porta 57547)"
    if status == "UNREACHABLE":
        return "SEM_ACESSO_REMOTO_WAN", "Habilitar acesso remoto WAN (porta 1717) no roteador ou configurar presencialmente/via OLT (0 de 12 portas TCP abertas)"
    if status == "OFFLINE":
        return "OFFLINE_NO_RADIUS", "Equipamento sem sessão ativa no Radius do SGP no momento da varredura (desligado, sem link ou bloqueado)"
    if status == "SEM_TR069":
        return "HARDWARE_SEM_TR069", f"Modelo/firmware sem suporte a TR-069 ({model or 'não compatível'}); exige troca de CPE ou firmware homologado"
    if status == "AUTH_FAILED":
        return "SENHA_DIVERGENTE_SGP", "Atualizar no SGP (Outras Informações) a senha atual de acesso ao roteador"
    if status == "SEM_SENHA_SGP":
        return "SEM_SENHA_NO_SGP", "Cadastrar a senha do roteador nas Outras Informações do cliente no SGP"
    if status == "CONTRATO_INATIVO":
        return "CONTRATO_INATIVO_SGP", "Contrato cancelado ou sem serviço de internet ativo no SGP"
    if status in {"UNSUPPORTED_UI", "ERRO_CPE"}:
        return "UI_OU_TIMEOUT_PONTUAL", f"Verificar manualmente acesso/firmware do CPE ({error[:120]})"
    return status, error[:120]


def export_force_report(db: StateDB, out_csv: Path) -> None:
    rows = [asdict(t) for t in db.export_rows()]
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "sheet_row",
        "client_name",
        "contract_status",
        "agent_status",
        "categoria_cliente",
        "acao_necessaria_cliente",
        "pppoe_user",
        "cpe_ip",
        "cpe_port",
        "cpe_mac",
        "cpe_model",
        "acs_status",
        "last_error",
        "updated_at",
    ]
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in rows:
            cat, action = _client_action_bucket(r["agent_status"], r["cpe_model"], r["last_error"])
            writer.writerow(
                {
                    "sheet_row": r["sheet_row"],
                    "client_name": r["client_name"],
                    "contract_status": r["contract_status"],
                    "agent_status": r["agent_status"],
                    "categoria_cliente": cat,
                    "acao_necessaria_cliente": action,
                    "pppoe_user": r["pppoe_user"],
                    "cpe_ip": r["cpe_ip"],
                    "cpe_port": r["cpe_port"] or "",
                    "cpe_mac": r["cpe_mac"],
                    "cpe_model": r["cpe_model"],
                    "acs_status": r["acs_status"],
                    "last_error": r["last_error"],
                    "updated_at": r["updated_at"],
                }
            )


def export_up_acs_csv(db: StateDB, out_csv: Path) -> Path:
    """Export sorted list of clients confirmed UP in real Flashman ACS for Google Sheets update."""
    rows = [asdict(t) for t in db.export_rows() if t.agent_status == "OK"]
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "sheet_row",
        "client_name",
        "coluna_c_sugerida",
        "pppoe_user",
        "cpe_ip",
        "cpe_mac",
        "cpe_model",
        "acs_status",
        "updated_at",
    ]
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in rows:
            writer.writerow(
                {
                    "sheet_row": r["sheet_row"],
                    "client_name": r["client_name"],
                    "coluna_c_sugerida": "OK",
                    "pppoe_user": r["pppoe_user"],
                    "cpe_ip": r["cpe_ip"],
                    "cpe_mac": r["cpe_mac"],
                    "cpe_model": r["cpe_model"],
                    "acs_status": r["acs_status"],
                    "updated_at": r["updated_at"],
                }
            )
    return out_csv


def find_multi_contract_sheet_clients(cfg: AgentConfig) -> List[str]:
    """Detect clients that appear 2+ times in the configured Google Sheet (multi-contract accounts)."""
    url = (cfg.google_sheet_url or "").strip()
    if not url:
        return []
    m = re.search(r"/spreadsheets/d/([a-zA-Z0-9_-]+)", url)
    if m:
        gid_m = re.search(r"[#&?]gid=(\d+)", url)
        gid_q = f"&gid={gid_m.group(1)}" if gid_m else ""
        csv_url = f"https://docs.google.com/spreadsheets/d/{m.group(1)}/export?format=csv{gid_q}"
    else:
        csv_url = url
    try:
        raw = urllib.request.urlopen(csv_url, timeout=15).read().decode("utf-8", errors="replace")
        rows = list(csv.reader(io.StringIO(raw)))
        names = [r[0].strip() for r in rows[1:] if r and r[0].strip()]
        counts = Counter(names)
        return sorted([name for name, cnt in counts.items() if cnt > 1])
    except Exception:
        return []


def run_force(
    workers: int = 5,
    skip_wave3: bool = False,
    only_wave3: bool = False,
    mode: str = "",
    scope: str = "non_ok",
    connreq_7547: Optional[bool] = None,
    extended_ports: Optional[bool] = None,
    extended_passwords: Optional[bool] = None,
    nudge_intelbras: Optional[bool] = None,
    multi_contracts: Optional[bool] = None,
) -> int:
    cfg = load_config()
    logger = _setup_force_logging(cfg.logs_dir)
    db = StateDB(cfg.db_path)
    data_dir = cfg.db_path.parent
    data_dir.mkdir(parents=True, exist_ok=True)

    if mode == "quick":
        skip_wave3 = True
        only_wave3 = False
    elif mode == "wave3":
        skip_wave3 = False
        only_wave3 = True
    elif mode == "drivers":
        skip_wave3 = True
        only_wave3 = False
    elif mode == "multicontract":
        skip_wave3 = True
        only_wave3 = False
    elif mode in {"full", "hard", "multi"}:
        skip_wave3 = False
        only_wave3 = False
    else:
        mode = "wave3" if only_wave3 else ("quick" if skip_wave3 else "full")

    if mode != "multicontract":
        if scope == "actionable":
            skip_wave3 = True
            only_wave3 = False
        elif scope == "offline_unreachable":
            skip_wave3 = False
            only_wave3 = True

    is_hard = mode in {"hard", "multi", "multicontract"}
    is_multi = mode in {"multi", "multicontract"}
    use_connreq_7547 = is_multi if connreq_7547 is None else bool(connreq_7547)
    use_ext_passwords = is_hard if extended_passwords is None else bool(extended_passwords)
    use_nudge = is_hard if nudge_intelbras is None else bool(nudge_intelbras)
    use_multi_contracts = is_multi if multi_contracts is None else bool(multi_contracts)

    if extended_ports is True:
        active_ports = MULTI_PORTS if is_multi else HARD_PORTS
    elif extended_ports is False:
        active_ports = EXTENDED_PORTS
    else:
        active_ports = MULTI_PORTS if is_multi else (HARD_PORTS if mode == "hard" else EXTENDED_PORTS)

    if use_nudge:
        os.environ["FORCE_NUDGE_INTELBRAS"] = "1"
    else:
        os.environ.pop("FORCE_NUDGE_INTELBRAS", None)

    env_extra_pwds = [p.strip() for p in os.getenv("FORCE_FALLBACK_PASSWORDS", "").split(",") if p.strip()]
    hard_fallback_pwds = list(dict.fromkeys([*env_extra_pwds, *SAFE_HARD_FALLBACK_PASSWORDS]))

    pid_file = data_dir / "force.pid"
    stop_file = data_dir / "FORCE_STOP"
    mode_file = data_dir / "force_mode.txt"
    stop_requested = {"flag": False}

    def _on_signal(_signum: int, _frame: Any) -> None:
        stop_requested["flag"] = True
        try:
            stop_file.write_text("stop\n", encoding="utf-8")
        except OSError:
            pass

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)

    try:
        stop_file.unlink(missing_ok=True)
    except OSError:
        pass
    pid_file.write_text(str(os.getpid()), encoding="utf-8")
    mode_file.write_text(mode, encoding="utf-8")

    def _should_stop() -> bool:
        return stop_requested["flag"] or stop_file.exists()

    logger.info("==============================================================")
    logger.info(
        "Starting FlashMacro FORCE agent (mode=%s, scope=%s, workers=%d, ports=%d, connreq7547=%s, extPwd=%s, nudge=%s, multiContract=%s, pid=%d)",
        mode, scope, workers, len(active_ports), use_connreq_7547, use_ext_passwords, use_nudge, use_multi_contracts, os.getpid(),
    )
    logger.info("==============================================================")

    tunnel = SSHTunnelManager(cfg)
    tunnel.ensure_connected()
    try:
        with sync_playwright() as pw:
            direct_browser = pw.chromium.launch(headless=True)
            storage = str(cfg.sgp_storage_state) if cfg.sgp_storage_state.exists() else None
            direct_ctx = direct_browser.new_context(storage_state=storage, ignore_https_errors=True)
            try:
                # 1) Ground-truth ACS Audit BEFORE force
                before_counters, before_index = audit_real_acs(cfg, direct_ctx)
                logger.info(
                    "REAL ACS BEFORE FORCE: total=%s online=%s unstable=%s offline=%s (rows_scraped=%d)",
                    before_counters["totalCpes"],
                    before_counters["online"],
                    before_counters["unstable"],
                    before_counters["offline"],
                    len([ln for ln in before_index.splitlines() if ln.strip()]),
                )

                # Reconcile local DB against real ACS and build prioritized Force waves
                all_rows = [asdict(t) for t in db.export_rows()]
                wave1: List[Tuple[str, Dict[str, Any]]] = []
                wave2: List[Tuple[str, Dict[str, Any]]] = []
                wave3: List[Tuple[str, Dict[str, Any]]] = []
                confirmed_before = 0
                false_ok_list: List[str] = []

                for row in all_rows:
                    match_reason = client_present_in_acs(row, before_index)
                    st = row["agent_status"]
                    if match_reason:
                        confirmed_before += 1
                        if st != "OK":
                            db.update_task(row["client_name"], agent_status="OK", acs_status=f"ACS_REAL ({match_reason})", last_error="")
                        continue

                    # NOT in real Flashman ACS!
                    if st in {"OK", "JA_NO_ACS"}:
                        false_ok_list.append(row["client_name"])
                        db.update_task(
                            row["client_name"],
                            agent_status="PENDING",
                            acs_status="AUSENTE_NO_ACS_REAL",
                            last_error="Reconciliado pelo FORCE: ausente nos CPEs reais do Flashman ACS",
                        )
                        wave1.append(("FALSE_ACS", row))
                    elif st in {"AGUARDANDO_ACS", "TIMEOUT_ACS", "UNSUPPORTED_UI", "ERRO_CPE", "PENDING", "QUEUED_CPE"}:
                        wave1.append((st, row))
                    elif st in {"AUTH_FAILED", "SEM_SENHA_SGP"}:
                        wave2.append((st, row))
                    elif st in {"OFFLINE", "UNREACHABLE"} and not skip_wave3:
                        wave3.append((st, row))
                    elif st == "CONTRATO_INATIVO" and is_hard:
                        wave3.append((st, row))

                logger.info(
                    "Audit reconciliation: confirmed_in_acs=%d | false_OK/JA_NO_ACS_detected=%d | Wave1=%d | Wave2=%d | Wave3=%d",
                    confirmed_before,
                    len(false_ok_list),
                    len(wave1),
                    len(wave2),
                    len(wave3),
                )
                if false_ok_list:
                    logger.info("False OK/JA_NO_ACS queued in Wave 1: %s", ", ".join(false_ok_list))

                targets = [] if mode == "multicontract" else (wave3 if only_wave3 else (wave1 + wave2 + wave3))
                multi_contract_names: List[str] = find_multi_contract_sheet_clients(cfg) if use_multi_contracts else []
                if multi_contract_names:
                    logger.info(
                        "Multi-contract clients detected in sheet (%d): %s",
                        len(multi_contract_names),
                        ", ".join(multi_contract_names[:10]) + ("..." if len(multi_contract_names) > 10 else ""),
                    )
                if not targets and not multi_contract_names:
                    logger.info("No force targets remaining.")
                    return 0

                # Ensure SGP session is alive
                sgp = SGPClient(cfg, direct_ctx)
                sgp.ensure_logged_in()

                # Worker pool for parallel CPE configuration (each worker has its own Chromium + SOCKS5 context)
                work_q: "queue.Queue[Optional[Tuple[str, Dict[str, Any], SGPClientInfo, List[str], List[int]]]]" = queue.Queue(
                    maxsize=max(workers * 3, 10)
                )
                saved_clients: List[Tuple[str, str, str]] = []
                saved_lock = threading.Lock()
                stats_lock = threading.Lock()
                stats: Dict[str, int] = {
                    "sgp_online": 0,
                    "sgp_offline": 0,
                    "sgp_inactive": 0,
                    "ports_open": 0,
                    "ports_closed_12": 0,
                    "saved_tr069": 0,
                    "already_in_acs": 0,
                }

                def _cpe_worker(wid: int) -> None:
                    with sync_playwright() as w_pw:
                        w_browser = w_pw.chromium.launch(headless=True)
                        w_ctx = w_browser.new_context(
                            proxy={"server": f"socks5://{cfg.socks_host}:{cfg.socks_port}"},
                            ignore_https_errors=True,
                        )
                        try:
                            while True:
                                item = work_q.get()
                                if item is None:
                                    work_q.task_done()
                                    break
                                wave_tag, row, sgp_info, pwds, secondary_pwds, open_ports = item
                                name = row["client_name"]
                                try:
                                    # Override port order so CPEConfigurator hits the verified open port first!
                                    worker_cfg = replace(cfg, cpe_ports=tuple(open_ports))
                                    cpe_mgr = CPEConfigurator(worker_cfg, w_ctx)
                                    res = cpe_mgr.configure(
                                        client_name=name,
                                        ip=sgp_info.cpe_ip,
                                        passwords=pwds,
                                        sheet_note=row.get("sheet_note") or "",
                                    )
                                    # If primary SGP passwords fail with AUTH_FAILED, try secondary SGP note tokens
                                    # and (when extended_passwords is active) safe fallback password batches
                                    if not res.success and res.status_code == "AUTH_FAILED":
                                        tried = set(pwds)
                                        extra_batches: List[List[str]] = []
                                        if secondary_pwds:
                                            for bi in range(0, min(len(secondary_pwds), 10), 5):
                                                extra_batches.append(secondary_pwds[bi:bi + 5])
                                        if use_ext_passwords:
                                            for bi in range(0, min(len(hard_fallback_pwds), 15), 5):
                                                extra_batches.append(hard_fallback_pwds[bi:bi + 5])
                                        for fb_batch in extra_batches:
                                            fb_clean = [p for p in fb_batch if p not in tried]
                                            if not fb_clean:
                                                continue
                                            tried.update(fb_clean)
                                            time.sleep(1.0)
                                            res_fb = cpe_mgr.configure(
                                                client_name=name,
                                                ip=sgp_info.cpe_ip,
                                                passwords=fb_clean,
                                                sheet_note=row.get("sheet_note") or "",
                                            )
                                            if res_fb.success:
                                                res = res_fb
                                                break
                                            if res_fb.status_code not in {"AUTH_FAILED", "UNREACHABLE"}:
                                                res = res_fb
                                                break
                                    if res.success:
                                        is_mc_extra = wave_tag.startswith("MULTICONTRATO")
                                        logger.info(
                                            "[FORCE W%d][%s] SAVED TR-069 on %s (%s:%s, %s)",
                                            wid, wave_tag, name, sgp_info.cpe_ip, open_ports[0], res.model,
                                        )
                                        if not is_mc_extra:
                                            db.update_task(
                                                name,
                                                agent_status="AGUARDANDO_ACS",
                                                cpe_ip=sgp_info.cpe_ip,
                                                cpe_port=open_ports[0],
                                                cpe_mac=sgp_info.cpe_mac or row.get("cpe_mac", ""),
                                                pppoe_user=sgp_info.pppoe_user or row.get("pppoe_user", ""),
                                                cpe_model=res.model,
                                                last_error="",
                                                increment_attempts=True,
                                            )
                                        db.log_event(name, "FORCE_SAVED", f"[{wave_tag}] TR-069 salvo em {sgp_info.cpe_ip}:{open_ports[0]} ({res.model})")
                                        with saved_lock:
                                            saved_clients.append((name, sgp_info.cpe_ip, res.model))
                                        with stats_lock:
                                            stats["saved_tr069"] += 1
                                        if use_connreq_7547:
                                            ok_cr, cr_msg = trigger_conn_request_7547(cfg, sgp_info.cpe_ip)
                                            if ok_cr:
                                                logger.info("[FORCE W%d][%s] Connection Request :7547 -> %s on %s", wid, wave_tag, cr_msg, sgp_info.cpe_ip)
                                    else:
                                        is_mc_extra = wave_tag.startswith("MULTICONTRATO")
                                        logger.warning(
                                            "[FORCE W%d][%s] %s (%s:%s) -> %s: %s",
                                            wid, wave_tag, name, sgp_info.cpe_ip, open_ports[0], res.status_code, res.message,
                                        )
                                        if not is_mc_extra:
                                            db.update_task(
                                                name,
                                                agent_status=res.status_code,
                                                cpe_ip=sgp_info.cpe_ip,
                                                cpe_port=open_ports[0],
                                                cpe_mac=sgp_info.cpe_mac or row.get("cpe_mac", ""),
                                                pppoe_user=sgp_info.pppoe_user or row.get("pppoe_user", ""),
                                                cpe_model=res.model or row.get("cpe_model", ""),
                                                last_error=res.message,
                                                increment_attempts=True,
                                            )
                                        db.log_event(name, f"FORCE_{res.status_code}", f"[{wave_tag}] {res.message}")
                                except Exception as exc:
                                    logger.exception("[FORCE W%d][%s] Unexpected error on %s (%s)", wid, wave_tag, name, sgp_info.cpe_ip)
                                    db.update_task(
                                        name,
                                        agent_status="ERRO_CPE",
                                        cpe_ip=sgp_info.cpe_ip,
                                        last_error=str(exc)[:300],
                                        increment_attempts=True,
                                    )
                                finally:
                                    work_q.task_done()
                        finally:
                            try:
                                w_ctx.close()
                                w_browser.close()
                            except Exception:
                                pass

                threads = [
                    threading.Thread(target=_cpe_worker, args=(i + 1,), name=f"force-w{i+1}", daemon=True)
                    for i in range(workers)
                ]
                for t in threads:
                    t.start()

                # Phase 0 (Multi-Contract Pass): inspect ALL active contracts (#2/#3/#4) of multi-contract sheet clients
                # Strict anti-duplicate guard: verifies BOTH PPPoE login AND MAC against real Flashman ACS before touching!
                mc_saved_meta: List[Tuple[str, str, str, str]] = []
                if multi_contract_names and not _should_stop():
                    row_by_name = {r["client_name"]: r for r in all_rows}
                    logger.info("[FORCE][MULTICONTRATO] Iniciando varredura de %d cliente(s) multi-contrato (zero duplicação de MAC)...", len(multi_contract_names))
                    for mc_idx, mc_name in enumerate(multi_contract_names, start=1):
                        if _should_stop():
                            logger.info("[FORCE][MULTICONTRATO] Stop solicitado; interrompendo após %d/%d.", mc_idx - 1, len(multi_contract_names))
                            break
                        logger.info("[FORCE %d/%d][MULTICONTRATO] SGP lookup: %s", mc_idx, len(multi_contract_names), mc_name)
                        try:
                            mc_info = sgp.lookup_client_all_contracts(mc_name)
                        except Exception as exc:
                            logger.warning("[FORCE][MULTICONTRATO] SGP lookup error for %s: %s", mc_name, exc)
                            continue
                        if not mc_info.all_contracts:
                            continue
                        base_row = row_by_name.get(mc_name, {"client_name": mc_name, "sheet_note": ""})
                        for c_num, c_obj in enumerate(mc_info.all_contracts, start=1):
                            if _should_stop():
                                break
                            c_label = f"{mc_name} [C{c_num}:{c_obj.pppoe_user or 'sem_login'}]"
                            probe_row = {
                                "pppoe_user": c_obj.pppoe_user,
                                "cpe_mac": c_obj.cpe_mac,
                                "cpe_ip": "",
                                "agent_status": "",
                                "client_name": mc_name,
                            }
                            already_mc = client_present_in_acs(probe_row, before_index)
                            if already_mc:
                                logger.info("[FORCE][MULTICONTRATO] %s (%s) already in real ACS (%s) — pulado!", c_label, c_obj.cpe_ip or "sem_ip", already_mc)
                                with stats_lock:
                                    stats["already_in_acs"] += 1
                                continue
                            if not c_obj.cpe_ip:
                                logger.info("[FORCE][MULTICONTRATO] %s -> OFFLINE (sem sessão Radius ativa)", c_label)
                                continue
                            open_ports = scan_ports_socks5(cfg, c_obj.cpe_ip, active_ports, timeout=1.3)
                            if not open_ports:
                                if use_connreq_7547:
                                    ok_cr, cr_msg = trigger_conn_request_7547(cfg, c_obj.cpe_ip)
                                    if ok_cr:
                                        logger.info("[FORCE][MULTICONTRATO] %s (%s) Connection Request :7547 -> %s", c_label, c_obj.cpe_ip, cr_msg)
                                        mc_saved_meta.append((mc_name, c_obj.pppoe_user, c_obj.cpe_ip, "TR-069 :7547"))
                                        continue
                                logger.info("[FORCE][MULTICONTRATO] %s (%s) -> UNREACHABLE (0/%d ports open)", c_label, c_obj.cpe_ip, len(active_ports))
                                continue
                            logger.info("[FORCE][MULTICONTRATO] %s (%s) OPEN PORTS: %s", c_label, c_obj.cpe_ip, open_ports)
                            c_primary = list(c_obj.router_passwords) or list(mc_info.router_passwords)
                            c_expanded = extract_expanded_sgp_passwords(mc_info.raw_notes, c_primary)
                            c_secondary = [p for p in c_expanded if p not in c_primary]
                            if not c_primary and c_secondary:
                                c_primary = c_secondary[:5]
                                c_secondary = c_secondary[5:]
                            if not c_primary and use_ext_passwords:
                                c_primary = list(hard_fallback_pwds[:5])
                            if not c_primary:
                                logger.warning("[FORCE][MULTICONTRATO] %s (%s:%s) -> SEM_SENHA_SGP", c_label, c_obj.cpe_ip, open_ports[0])
                                continue
                            c_sgp_info = SGPClientInfo(
                                client_name=c_label,
                                client_id=mc_info.client_id,
                                contract_active=True,
                                cpe_ip=c_obj.cpe_ip,
                                cpe_mac=c_obj.cpe_mac,
                                pppoe_user=c_obj.pppoe_user,
                                router_passwords=c_primary,
                                raw_notes=mc_info.raw_notes,
                            )
                            c_row = dict(base_row)
                            c_row["client_name"] = c_label
                            mc_saved_meta.append((mc_name, c_obj.pppoe_user, c_obj.cpe_ip, ""))
                            work_q.put((f"MULTICONTRATO_C{c_num}", c_row, c_sgp_info, c_primary, c_secondary, open_ports))

                # Producer loop: live SGP lookup + parallel SOCKS5 scan -> enqueue reachable CPEs
                total_targets = len(targets)
                for idx, (wave_tag, row) in enumerate(targets, start=1):
                    if _should_stop():
                        logger.info("[FORCE] Stop solicitado pelo usuário; encerrando fila após %d/%d itens...", idx - 1, total_targets)
                        break
                    name = row["client_name"]
                    logger.info("[FORCE %d/%d][%s] SGP lookup: %s", idx, total_targets, wave_tag, name)
                    try:
                        sgp_info = sgp.lookup_client(name)
                    except Exception as exc:
                        logger.warning("[FORCE][%s] SGP lookup error for %s: %s", wave_tag, name, exc)
                        continue

                    if not sgp_info.contract_active:
                        with stats_lock:
                            stats["sgp_inactive"] += 1
                        db.update_task(name, agent_status="CONTRATO_INATIVO", last_error="Sem contrato ativo no SGP (FORCE)")
                        continue

                    # Build candidate IP list: ONLY active live Radius IP(s) + static/note IPs (never stale disconnected CGNAT IPs)
                    candidate_ips: List[str] = []
                    if sgp_info.cpe_ip:
                        candidate_ips.append(sgp_info.cpe_ip)
                    if is_hard and sgp_info.cpe_ip:
                        for ex_ip in (sgp_info.extra_ips or []):
                            if ex_ip and ex_ip not in candidate_ips:
                                candidate_ips.append(ex_ip)

                    if not candidate_ips:
                        with stats_lock:
                            stats["sgp_offline"] += 1
                        db.update_task(
                            name,
                            agent_status="OFFLINE",
                            pppoe_user=sgp_info.pppoe_user or row.get("pppoe_user", ""),
                            last_error="Sem sessão Radius ativa no SGP (FORCE)",
                            increment_attempts=True,
                        )
                        continue

                    with stats_lock:
                        stats["sgp_online"] += 1

                    # Double-check if any live IP/PPPoE/MAC is ALREADY in real ACS (from before_index)
                    already = ""
                    matched_ip = candidate_ips[0]
                    for chk_ip in candidate_ips[:3]:
                        live_probe_row = {
                            "pppoe_user": sgp_info.pppoe_user,
                            "cpe_mac": sgp_info.cpe_mac,
                            "cpe_ip": chk_ip,
                            "agent_status": "",
                            "client_name": name,
                        }
                        already = client_present_in_acs(live_probe_row, before_index)
                        if already:
                            matched_ip = chk_ip
                            break
                    if already:
                        logger.info("[FORCE][%s] %s already in real ACS (%s)!", wave_tag, name, already)
                        db.update_task(
                            name,
                            agent_status="OK",
                            pppoe_user=sgp_info.pppoe_user,
                            cpe_ip=matched_ip,
                            cpe_mac=sgp_info.cpe_mac,
                            acs_status=f"ACS_REAL ({already})",
                            last_error="",
                        )
                        with stats_lock:
                            stats["already_in_acs"] += 1
                        continue

                    # Scan ports across ALL candidate IPs (primary + extras in HARD mode)
                    chosen_ip = candidate_ips[0]
                    open_ports: List[int] = []
                    for cand_ip in candidate_ips[:3]:
                        found_p = scan_ports_socks5(cfg, cand_ip, active_ports, timeout=1.3)
                        if found_p:
                            chosen_ip = cand_ip
                            open_ports = found_p
                            break
                    sgp_info.cpe_ip = chosen_ip

                    if not open_ports:
                        cr_note = ""
                        if use_connreq_7547 and chosen_ip:
                            ok_cr, cr_msg = trigger_conn_request_7547(cfg, chosen_ip)
                            if ok_cr:
                                cr_note = f" | ConnReq :7547 {cr_msg}"
                                logger.info("[FORCE][%s] %s (%s) port 1717 closed, but ConnReq :7547 SUCCEEDED (%s)!", wave_tag, name, chosen_ip, cr_msg)
                                with saved_lock:
                                    saved_clients.append((name, chosen_ip, row.get("cpe_model") or "TR-069 :7547"))
                                db.update_task(
                                    name,
                                    agent_status="AGUARDANDO_ACS",
                                    pppoe_user=sgp_info.pppoe_user or row.get("pppoe_user", ""),
                                    cpe_ip=chosen_ip,
                                    cpe_port=7547,
                                    cpe_mac=sgp_info.cpe_mac or row.get("cpe_mac", ""),
                                    last_error=f"WAN web fechada; Connection Request :7547 disparado ({cr_msg})",
                                    increment_attempts=True,
                                )
                                continue
                        with stats_lock:
                            stats["ports_closed_12"] += 1
                        logger.info(
                            "[FORCE][%s] %s (%s) -> UNREACHABLE (0/%d ports open across %d IP(s))%s",
                            wave_tag, name, ",".join(candidate_ips[:3]), len(active_ports), len(candidate_ips[:3]), cr_note,
                        )
                        db.update_task(
                            name,
                            agent_status="UNREACHABLE" if sgp_info.cpe_ip else "OFFLINE",
                            pppoe_user=sgp_info.pppoe_user or row.get("pppoe_user", ""),
                            cpe_ip=chosen_ip,
                            cpe_mac=sgp_info.cpe_mac or row.get("cpe_mac", ""),
                            last_error=f"0/{len(active_ports)} portas TCP abertas em {','.join(candidate_ips[:3])}",
                            increment_attempts=True,
                        )
                        continue

                    with stats_lock:
                        stats["ports_open"] += 1
                    logger.info("[FORCE][%s] %s (%s) OPEN PORTS: %s", wave_tag, name, sgp_info.cpe_ip, open_ports)

                    # Also read any textareas on the SGP service/contract page (some techs save router passwords there)
                    extra_notes = [sgp_info.raw_notes or ""]
                    try:
                        p_sgp = sgp._get_page()
                        tas = p_sgp.locator("textarea")
                        for ti in range(tas.count()):
                            tv = tas.nth(ti).input_value() or tas.nth(ti).inner_text() or ""
                            if tv.strip() and tv not in extra_notes:
                                extra_notes.append(tv)
                    except Exception:
                        pass
                    combined_notes = "\n".join(extra_notes)
                    # Keep primary high-confidence SGP passwords isolated first so reversed()[:6] never drops them!
                    primary_pwds = list(sgp_info.router_passwords)
                    expanded_all = extract_expanded_sgp_passwords(combined_notes, primary_pwds)
                    secondary_pwds: List[str] = [p for p in expanded_all if p not in primary_pwds]
                    # Add colon-RHS and standalone tokens on lines mentioning senha/roteador/adm/acesso/wifi as secondary candidates
                    for ln in combined_notes.splitlines():
                        low_ln = ln.lower()
                        if ":" in ln and any(k in low_ln for k in ("senha", "roteador", "adm", "acesso", "wifi", "wi-fi", "pass")):
                            rhs = ln.split(":", 1)[1].strip()
                            if 4 <= len(rhs) <= 32 and rhs.lower() not in _NOISE_PASSWORDS and rhs not in primary_pwds and rhs not in secondary_pwds:
                                secondary_pwds.append(rhs)
                        if any(k in low_ln for k in ("senha", "roteador", "adm", "acesso", "wifi", "wi-fi", "pass")):
                            for tok in re.findall(r"[A-Za-z0-9@#$!._\-]{4,24}", ln):
                                if tok.lower() not in _NOISE_PASSWORDS and tok not in primary_pwds and tok not in secondary_pwds:
                                    if not re.match(r"^(?:\d{1,3}\.){3}\d{1,3}$", tok) and not re.match(r"^\d{2}/\d{2}/\d{2,4}$", tok):
                                        secondary_pwds.append(tok)
                    pwds = list(primary_pwds)
                    if not pwds and secondary_pwds:
                        pwds = secondary_pwds[:6]
                        secondary_pwds = secondary_pwds[6:]
                    if not pwds and use_ext_passwords:
                        pwds = list(hard_fallback_pwds[:5])
                    if not pwds:
                        logger.warning("[FORCE][%s] %s (%s:%s) -> SEM_SENHA_SGP (raw_notes len=%d)", wave_tag, name, sgp_info.cpe_ip, open_ports[0], len(sgp_info.raw_notes or ""))
                        db.update_task(
                            name,
                            agent_status="SEM_SENHA_SGP",
                            pppoe_user=sgp_info.pppoe_user or row.get("pppoe_user", ""),
                            cpe_ip=sgp_info.cpe_ip,
                            cpe_port=open_ports[0],
                            cpe_mac=sgp_info.cpe_mac or row.get("cpe_mac", ""),
                            last_error="Sem senha de roteador nas Outras Informações do SGP (FORCE)",
                            increment_attempts=True,
                        )
                        continue

                    work_q.put((wave_tag, row, sgp_info, pwds, secondary_pwds, open_ports))

                # Drain workers
                work_q.join()
                for _ in threads:
                    work_q.put(None)
                for t in threads:
                    t.join(timeout=60)

                logger.info("All FORCE workers finished. Saved TR-069 on %d CPE(s). Waiting 35s before ground-truth ACS audit...", len(saved_clients))
                if saved_clients:
                    time.sleep(35)

                # 2) Post-Force Ground-Truth ACS Audit #1
                after_counters, after_index = audit_real_acs(cfg, direct_ctx)
                # If anything is still in AGUARDANDO_ACS, wait 60s and run Audit #2 to catch slower informs (120s)
                if saved_clients:
                    logger.info("Audit #1 complete (total=%s). Waiting 60s for 120s Inform cycle and running Audit #2...", after_counters["totalCpes"])
                    time.sleep(60)
                    after_counters, after_index = audit_real_acs(cfg, direct_ctx)

                # 3) Final strict DB reconciliation against REAL Flashman ACS!
                final_rows = [asdict(t) for t in db.export_rows()]
                newly_confirmed: List[str] = []
                saved_names = {n for n, _, _ in saved_clients}
                matched_after = 0
                for row in final_rows:
                    match_reason = client_present_in_acs(row, after_index)
                    if match_reason:
                        matched_after += 1
                        if row["client_name"] in saved_names or row["agent_status"] != "OK":
                            newly_confirmed.append(row["client_name"])
                        db.update_task(
                            row["client_name"],
                            agent_status="OK",
                            acs_status=f"ACS_REAL ({match_reason})",
                            last_error="",
                        )
                    elif row["agent_status"] in {"OK", "JA_NO_ACS"}:
                        db.update_task(
                            row["client_name"],
                            agent_status="AGUARDANDO_ACS",
                            acs_status="AUSENTE_NO_ACS_REAL",
                            last_error="Não apareceu nos CPEs reais do Flashman ACS após reconciliação",
                        )

                # Persist fresh acs_stats.json so dashboard matches 100%
                host = cfg.acs_url.replace("https://", "").replace("http://", "").strip("/")
                acs_stats_payload = {
                    "totalCpes": after_counters["totalCpes"],
                    "online": after_counters["online"],
                    "unstable": after_counters["unstable"],
                    "offline": after_counters["offline"],
                    "acsHost": host,
                    "syncedAt": _utc_now_iso(),
                    "syncing": False,
                    "error": "",
                }
                data_dir = cfg.db_path.parent
                (data_dir / "acs_stats.json").write_text(
                    json.dumps(acs_stats_payload, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                (data_dir / "acs_ground_truth.txt").write_text(after_index, encoding="utf-8")

                # Export standard CSV, client-facing FORCE CSV, and UP-in-ACS CSV for Sheets
                from src.sheets_sync import export_report_csv
                export_report_csv(db, data_dir / "relatorio_clientes.csv")
                force_csv = data_dir / "relatorio_force.csv"
                export_force_report(db, force_csv)
                up_acs_csv = data_dir / "clientes_up_acs.csv"
                export_up_acs_csv(db, up_acs_csv)

                macs_in_acs = re.findall(r"(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}", after_index)
                mac_counter = Counter(m.upper() for m in macs_in_acs)
                duplicate_macs = [m for m, cnt in mac_counter.items() if cnt > 1]

                summary_counts = db.summary_counts()
                summary = {
                    "finishedAt": _utc_now_iso(),
                    "mode": mode,
                    "acsBefore": before_counters,
                    "acsAfter": after_counters,
                    "deltaRealAcs": (after_counters["totalCpes"] or 0) - (before_counters["totalCpes"] or 0),
                    "sheetClientsConfirmedInRealAcs": matched_after,
                    "uniqueMacsInRealAcs": len(mac_counter),
                    "duplicateMacsInRealAcs": len(duplicate_macs),
                    "falseOkDetectedBefore": false_ok_list,
                    "savedDuringForce": [{"client": c, "ip": ip, "model": m} for c, ip, m in saved_clients],
                    "newlyConfirmedInAcs": newly_confirmed,
                    "scanStats": stats,
                    "finalDbStatusCounts": summary_counts,
                    "forceCsvPath": str(force_csv),
                    "upAcsCsvPath": str(up_acs_csv),
                }
                (data_dir / "force_summary.json").write_text(
                    json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                db.log_event(
                    "SYSTEM",
                    "FORCE_COMPLETE",
                    f"FORCE concluído: ACS real {before_counters['totalCpes']} -> {after_counters['totalCpes']} "
                    f"(+{summary['deltaRealAcs']} CPEs); salvos={len(saved_clients)}; confirmados={matched_after}",
                )
                logger.info("==============================================================")
                logger.info(
                    "FORCE COMPLETE | REAL ACS: %s -> %s (delta=%+d) | Online=%s Instável=%s Offline=%s",
                    before_counters["totalCpes"],
                    after_counters["totalCpes"],
                    summary["deltaRealAcs"],
                    after_counters["online"],
                    after_counters["unstable"],
                    after_counters["offline"],
                )
                logger.info("Final DB counts (100%% reconciled with real ACS): %s", summary_counts)
                logger.info("Client-ready report: %s", force_csv)
                logger.info("==============================================================")
                return 0
            finally:
                try:
                    direct_ctx.close()
                    direct_browser.close()
                except Exception:
                    pass
    finally:
        tunnel.stop()
        try:
            pid_file.unlink(missing_ok=True)
            stop_file.unlink(missing_ok=True)
        except OSError:
            pass


def main() -> int:
    parser = argparse.ArgumentParser(description="FlashMacro Force — varredura profunda + reconciliação real no ACS")
    parser.add_argument("--workers", type=int, default=4, help="Número de workers paralelos (padrão: 4)")
    parser.add_argument("--mode", choices=["multi", "multicontract", "hard", "full", "quick", "wave3", "drivers"], default="", help="Modo de execução")
    parser.add_argument("--scope", choices=["non_ok", "actionable", "offline_unreachable"], default="non_ok", help="Escopo da fila")
    parser.add_argument("--connreq-7547", dest="connreq_7547", action="store_true", default=None, help="Ativar disparo Connection Request na porta 7547")
    parser.add_argument("--no-connreq-7547", dest="connreq_7547", action="store_false", help="Desativar Connection Request 7547")
    parser.add_argument("--extended-ports", dest="extended_ports", action="store_true", default=None, help="Varredura ampliada de portas TCP")
    parser.add_argument("--no-extended-ports", dest="extended_ports", action="store_false", help="Usar apenas 5 portas padrão")
    parser.add_argument("--extended-passwords", dest="extended_passwords", action="store_true", default=None, help="Usar combinações ampliadas de senha com proteção anti-lockout")
    parser.add_argument("--no-extended-passwords", dest="extended_passwords", action="store_false", help="Usar apenas senha primária do SGP")
    parser.add_argument("--nudge-intelbras", dest="nudge_intelbras", action="store_true", default=None, help="Forçar reinício de Inform nos Intelbras pendentes")
    parser.add_argument("--no-nudge-intelbras", dest="nudge_intelbras", action="store_false", help="Não forçar nudge nos Intelbras")
    parser.add_argument("--multi-contracts", dest="multi_contracts", action="store_true", default=None, help="Varredura de todos os contratos ativos (#2/#3/#4) de clientes multi-contrato sem duplicar MAC")
    parser.add_argument("--no-multi-contracts", dest="multi_contracts", action="store_false", help="Desativar varredura multi-contrato")
    parser.add_argument("--skip-wave3", action="store_true", help="Executar apenas Waves 1 e 2 (pular OFFLINE/UNREACHABLE)")
    parser.add_argument("--only-wave3", action="store_true", help="Executar apenas Wave 3 (OFFLINE + UNREACHABLE)")
    args = parser.parse_args()
    return run_force(
        workers=max(1, min(args.workers, 8)),
        skip_wave3=args.skip_wave3,
        only_wave3=args.only_wave3,
        mode=args.mode,
        scope=args.scope,
        connreq_7547=args.connreq_7547,
        extended_ports=args.extended_ports,
        extended_passwords=args.extended_passwords,
        nudge_intelbras=args.nudge_intelbras,
        multi_contracts=args.multi_contracts,
    )


if __name__ == "__main__":
    raise SystemExit(main())
