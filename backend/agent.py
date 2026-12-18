#!/usr/bin/env python3
"""CLI controller for the Speed Bahia autonomous TR-069 agent."""

from __future__ import annotations

import argparse
import logging
import os
import signal
import subprocess
import sys
from pathlib import Path

from src.agent_runner import SpeedBahiaAgent
from src.config import AgentConfig, load_config
from src.sheets_sync import export_report_csv, sync_sheet_to_db
from src.state_db import StateDB


def _setup_logging(cfg: AgentConfig) -> None:
    log_file = cfg.logs_dir / "agent.log"
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[
            logging.FileHandler(log_file, encoding="utf-8"),
            logging.StreamHandler(sys.stdout),
        ],
    )


def _pid_file(cfg: AgentConfig) -> Path:
    return cfg.data_dir / "agent.pid"


def _is_pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def cmd_sync(cfg: AgentConfig) -> int:
    db = StateDB(cfg.db_path)
    stats = sync_sheet_to_db(cfg.google_sheet_url, db)
    print(f"Sync OK: {stats}")
    print("Status summary:", db.summary_counts())
    return 0


def cmd_status(cfg: AgentConfig) -> int:
    db = StateDB(cfg.db_path)
    pid_path = _pid_file(cfg)
    running = False
    pid_val = None
    if pid_path.exists():
        try:
            pid_val = int(pid_path.read_text().strip())
            running = _is_pid_alive(pid_val)
        except Exception:
            pass
    print(f"Daemon: {'RUNNING (PID ' + str(pid_val) + ')' if running else 'STOPPED'}")
    print(f"STOP flag present: {cfg.stop_flag_path.exists()}")
    print(f"Active hours: {cfg.active_hours} ({cfg.timezone})")
    print("Queue summary:", db.summary_counts())
    return 0


def cmd_start(cfg: AgentConfig, args: argparse.Namespace) -> int:
    pid_path = _pid_file(cfg)
    if pid_path.exists():
        try:
            old_pid = int(pid_path.read_text().strip())
            if _is_pid_alive(old_pid):
                print(f"Agent is already running (PID {old_pid}).")
                return 1
        except Exception:
            pass

    if cfg.stop_flag_path.exists():
        cfg.stop_flag_path.unlink()

    cmd = [sys.executable, str(Path(__file__).resolve()), "run"]
    if args.dry_run:
        cmd.append("--dry-run")
    if args.retry_offline:
        cmd.append("--retry-offline")
    if getattr(args, "workers", None) is not None:
        cmd.extend(["--workers", str(args.workers)])

    log_fh = (cfg.logs_dir / "daemon_stdout.log").open("a", encoding="utf-8")
    proc = subprocess.Popen(
        cmd,
        cwd=str(cfg.base_dir),
        stdout=log_fh,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    pid_path.write_text(str(proc.pid), encoding="utf-8")
    print(f"Agent started in background (PID {proc.pid}). Logs: {cfg.logs_dir / 'agent.log'}")
    return 0


def cmd_stop(cfg: AgentConfig) -> int:
    cfg.stop_flag_path.write_text("STOP\n", encoding="utf-8")
    pid_path = _pid_file(cfg)
    if pid_path.exists():
        try:
            pid = int(pid_path.read_text().strip())
            if _is_pid_alive(pid):
                os.kill(pid, signal.SIGTERM)
                print(f"Sent SIGTERM to PID {pid} and created STOP flag.")
                return 0
        except Exception as exc:
            print(f"Warning stopping PID: {exc}")
    print("STOP flag created. Any running loop will stop cleanly after its current step.")
    return 0


def cmd_export(cfg: AgentConfig) -> int:
    db = StateDB(cfg.db_path)
    out = export_report_csv(db, cfg.data_dir / "relatorio_speedbahia.csv")
    print(f"Exported report to {out}")
    return 0


def cmd_sgp_login(cfg: AgentConfig) -> int:
    """Open a visible browser so the user completes SGP login + ALTCHA once and saves session state."""
    from playwright.sync_api import sync_playwright

    print(
        f"Opening visible browser at {cfg.sgp_url}/accounts/login?next=/admin/\n"
        "Complete the login in the browser window. Once inside /admin/, the session will be saved automatically."
    )
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=False)
        ctx = browser.new_context(ignore_https_errors=True)
        page = ctx.new_page()
        page.goto(f"{cfg.sgp_url}/accounts/login?next=/admin/", wait_until="domcontentloaded")
        page.wait_for_function(
            "() => !window.location.pathname.includes('login') && window.location.pathname.startsWith('/admin')",
            timeout=300000,
        )
        page.wait_for_timeout(1500)
        cfg.sgp_storage_state.parent.mkdir(parents=True, exist_ok=True)
        ctx.storage_state(path=str(cfg.sgp_storage_state))
        os.chmod(cfg.sgp_storage_state, 0o600)
        ctx.close()
        browser.close()
    print(f"SGP session saved to {cfg.sgp_storage_state}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Speed Bahia TR-069 Autonomous Agent")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("sync", help="Sync Google Sheet rows into local SQLite queue")
    sub.add_parser("status", help="Show daemon status and queue counters")
    sub.add_parser("stop", help="Gracefully stop the background agent")
    sub.add_parser("export", help="Export progress CSV report")
    sub.add_parser("verify-acs", help="Sweep AGUARDANDO_ACS CPEs in Flashman ACS and promote to OK")
    sub.add_parser("sgp-login", help="Open visible browser to sign into SGP manually and save session")

    p_run = sub.add_parser("run", help="Run agent in foreground")
    p_run.add_argument("--dry-run", action="store_true", help="Inspect without saving TR-069 changes")
    p_run.add_argument("--limit", type=int, default=None, help="Process at most N clients")
    p_run.add_argument("--client", type=str, default=None, help="Process a single client by exact name")
    p_run.add_argument("--retry-offline", action="store_true", help="Retry OFFLINE/TIMEOUT_ACS clients")
    p_run.add_argument("--workers", type=int, default=None, help="Parallel CPE workers (default from MAX_WORKERS)")

    p_start = sub.add_parser("start", help="Start 24/7 background daemon")
    p_start.add_argument("--dry-run", action="store_true", help="Start in dry-run mode")
    p_start.add_argument("--retry-offline", action="store_true", help="Include retryable offline/timeout rows")
    p_start.add_argument("--workers", type=int, default=None, help="Parallel CPE workers (default from MAX_WORKERS)")

    args = parser.parse_args()
    cfg = load_config()
    if args.command in {"run", "start"} and getattr(args, "dry_run", False):
        cfg = AgentConfig(**{**cfg.__dict__, "dry_run": True})
    if args.command in {"run", "start"} and getattr(args, "workers", None) is not None:
        cfg = AgentConfig(**{**cfg.__dict__, "max_workers": max(1, args.workers)})

    _setup_logging(cfg)

    if args.command == "sync":
        return cmd_sync(cfg)
    if args.command == "status":
        return cmd_status(cfg)
    if args.command == "stop":
        return cmd_stop(cfg)
    if args.command == "export":
        return cmd_export(cfg)
    if args.command == "verify-acs":
        from playwright.sync_api import sync_playwright
        from src.acs_client import FlashmanACSClient
        agent = SpeedBahiaAgent(cfg)
        with sync_playwright() as pw:
            b = pw.chromium.launch(headless=True)
            ctx = b.new_context(ignore_https_errors=True)
            acs = FlashmanACSClient(cfg, ctx)
            promoted = agent.verify_awaiting_acs(acs)
            export_report_csv(agent.db, cfg.data_dir / "relatorio_speedbahia.csv")
            ctx.close()
            b.close()
        print(f"Promoted {promoted} CPE(s) to OK. Summary:", agent.db.summary_counts())
        return 0
    if args.command == "sgp-login":
        return cmd_sgp_login(cfg)
    if args.command == "start":
        return cmd_start(cfg, args)
    if args.command == "run":
        if cfg.stop_flag_path.exists() and (args.client or args.limit):
            cfg.stop_flag_path.unlink()
        agent = SpeedBahiaAgent(cfg)
        agent.run(
            limit=args.limit,
            single_client=args.client,
            retry_offline=args.retry_offline,
        )
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

