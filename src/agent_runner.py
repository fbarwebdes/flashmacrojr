"""Main autonomous 24/7 agent loop for Speed Bahia CPE TR-069 onboarding."""

from __future__ import annotations

import logging
import signal
from pathlib import Path
from typing import Optional

from playwright.sync_api import sync_playwright

from .acs_client import FlashmanACSClient
from .config import AgentConfig
from .cpe import CPEConfigurator
from .schedule_utils import (
    interruptible_sleep,
    is_within_active_hours,
    random_inter_cpe_delay,
)
from .sgp_client import SGPClient, SGPSessionRequiredError
from .sheets_sync import export_report_csv, sync_sheet_to_db
from .state_db import StateDB
from .tunnel import SSHTunnelManager

logger = logging.getLogger(__name__)


class SpeedBahiaAgent:
    """Processes active clients sequentially (1-by-1) until queue empties or STOP is requested."""

    def __init__(self, cfg: AgentConfig) -> None:
        self.cfg = cfg
        self.db = StateDB(cfg.db_path)
        self.tunnel = SSHTunnelManager(cfg)
        self._sig_stop = False

    def should_stop(self) -> bool:
        return self._sig_stop or self.cfg.stop_flag_path.exists()

    def _install_signal_handlers(self) -> None:
        def _handle(_signum, _frame):
            logger.info("Received stop signal; finishing current step cleanly...")
            self._sig_stop = True

        signal.signal(signal.SIGTERM, _handle)
        signal.signal(signal.SIGINT, _handle)

    def run(
        self,
        *,
        limit: Optional[int] = None,
        single_client: Optional[str] = None,
        retry_offline: bool = False,
        sync_first: bool = True,
    ) -> None:
        self._install_signal_handlers()

        if self.cfg.stop_flag_path.exists():
            logger.warning(
                "STOP flag exists at %s. Remove it (or use `agent.py start`) before running.",
                self.cfg.stop_flag_path,
            )
            return

        if sync_first:
            try:
                stats = sync_sheet_to_db(self.cfg.google_sheet_url, self.db)
                logger.info("Synced Google Sheet: %s", stats)
            except Exception as exc:
                logger.warning("Failed initial Google Sheet sync (using cached DB): %s", exc)

        processed = 0
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            storage_arg = (
                str(self.cfg.sgp_storage_state)
                if self.cfg.sgp_storage_state.exists()
                else None
            )
            sgp_browser = (
                pw.chromium.connect_over_cdp(self.cfg.sgp_cdp_url)
                if self.cfg.sgp_cdp_url
                else None
            )
            direct_ctx = (
                sgp_browser.contexts[0]
                if (sgp_browser and sgp_browser.contexts)
                else browser.new_context(
                    ignore_https_errors=True,
                    storage_state=storage_arg,
                )
            )
            acs_ctx = (
                browser.new_context(ignore_https_errors=True)
                if sgp_browser is not None
                else direct_ctx
            )
            proxy_ctx = browser.new_context(
                proxy={"server": self.cfg.socks_proxy_url},
                ignore_https_errors=True,
            )
            sgp = SGPClient(self.cfg, direct_ctx)
            acs = FlashmanACSClient(self.cfg, acs_ctx)
            cpe_mgr = CPEConfigurator(self.cfg, proxy_ctx)

            try:
                while not self.should_stop():
                    if limit is not None and processed >= limit:
                        logger.info("Reached requested limit (%d). Stopping.", limit)
                        break

                    if not is_within_active_hours(self.cfg.active_hours, self.cfg.timezone):
                        logger.info(
                            "Outside active hours (%s %s). Resting 60s...",
                            self.cfg.active_hours,
                            self.cfg.timezone,
                        )
                        if interruptible_sleep(60, self.should_stop):
                            break
                        continue

                    task = (
                        self.db.get_client(single_client)
                        if single_client
                        else self.db.next_pending(include_retryable=False)
                    )
                    if task is None:
                        # Pass 2: end-of-queue ACS verification sweep for configured CPEs
                        if self.db.list_by_status(["AGUARDANDO_ACS", "TIMEOUT_ACS"]):
                            if interruptible_sleep(45, self.should_stop):
                                break
                            verified_now = self.verify_awaiting_acs(acs)
                            logger.info("End-of-queue ACS verification pass promoted %d CPE(s) to OK.", verified_now)
                            export_report_csv(self.db, self.cfg.data_dir / "relatorio_speedbahia.csv")

                            # Second sweep 90s later for late 120s Inform check-ins
                            if not self.should_stop() and self.db.list_by_status(["AGUARDANDO_ACS", "TIMEOUT_ACS"]):
                                if not interruptible_sleep(90, self.should_stop):
                                    verified_2 = self.verify_awaiting_acs(acs)
                                    logger.info("Second ACS verification sweep promoted %d CPE(s) to OK.", verified_2)
                                    export_report_csv(self.db, self.cfg.data_dir / "relatorio_speedbahia.csv")

                        # Retry any still-pending configured or offline items if retry_offline is enabled
                        if retry_offline:
                            task = self.db.next_pending(include_retryable=True)
                        if task is None:
                            logger.info("Queue sweep complete. No remaining pending clients.")
                            break

                    self._process_one(task, sgp, acs, cpe_mgr)
                    processed += 1

                    # Export updated CSV report after every client
                    export_report_csv(self.db, self.cfg.data_dir / "relatorio_speedbahia.csv")

                    if single_client or (limit is not None and processed >= limit):
                        if single_client and not self.cfg.dry_run:
                            self.verify_awaiting_acs(acs, wait_first=True)
                            export_report_csv(self.db, self.cfg.data_dir / "relatorio_speedbahia.csv")
                        break

                    # Periodic resync with Google Sheet every 25 clients
                    if processed % 25 == 0:
                        try:
                            sync_sheet_to_db(self.cfg.google_sheet_url, self.db)
                        except Exception as exc:
                            logger.debug("Periodic sheet sync skipped: %s", exc)

                    delay = random_inter_cpe_delay(
                        self.cfg.inter_cpe_jitter_min_sec,
                        self.cfg.inter_cpe_jitter_max_sec,
                    )
                    logger.info("Polite pacing wait: %.1fs before next CPE...", delay)
                    if interruptible_sleep(delay, self.should_stop):
                        break
            finally:
                try:
                    if self.cfg.sgp_cdp_url == "" and direct_ctx:
                        direct_ctx.close()
                    if acs_ctx is not direct_ctx:
                        acs_ctx.close()
                    proxy_ctx.close()
                    browser.close()
                except Exception:
                    pass
                self.tunnel.stop()
                logger.info("Agent stopped cleanly. Processed %d client(s) in this run.", processed)

    def _process_one(
        self,
        task,
        sgp: SGPClient,
        acs: FlashmanACSClient,
        cpe_mgr: CPEConfigurator,
    ) -> None:
        name = task.client_name
        logger.info("=== [Row %d] Processing client: %s ===", task.sheet_row, name)

        # 1. Lookup client in SGP
        try:
            sgp_info = sgp.lookup_client(name)
        except SGPSessionRequiredError as exc:
            logger.error("SGP session required/expired: %s", exc)
            self._sig_stop = True
            return
        except Exception as exc:
            logger.exception("SGP lookup error for %s", name)
            self.db.update_task(
                name,
                agent_status="ERRO_SGP",
                last_error=str(exc),
                increment_attempts=True,
            )
            self.db.log_event(name, "ERRO_SGP", str(exc))
            return

        if not sgp_info.contract_active:
            self.db.update_task(
                name,
                agent_status="CONTRATO_INATIVO",
                last_error="No active internet service found in SGP",
                increment_attempts=True,
            )
            self.db.log_event(name, "CONTRATO_INATIVO", "Inactive/cancelled in SGP")
            return

        # 2. Pre-check Flashman ACS before touching the customer's router
        if sgp_info.pppoe_user or sgp_info.cpe_mac or sgp_info.cpe_ip:
            pre = acs.find_cpe(
                pppoe_user=sgp_info.pppoe_user,
                mac=sgp_info.cpe_mac,
                wan_ip=sgp_info.cpe_ip,
                serial=sgp_info.serial_number,
            )
            if pre.found and pre.online and pre.tr069:
                logger.info("Client %s already Online+TR069 in Flashman ACS; skipping.", name)
                self.db.update_task(
                    name,
                    agent_status="JA_NO_ACS",
                    pppoe_user=sgp_info.pppoe_user,
                    cpe_ip=sgp_info.cpe_ip,
                    cpe_mac=sgp_info.cpe_mac,
                    cpe_model=pre.model,
                    acs_status="Online+TR069",
                    last_error="",
                    increment_attempts=True,
                )
                self.db.log_event(name, "JA_NO_ACS", f"Already in ACS ({pre.model})")
                return

        if not sgp_info.cpe_ip:
            self.db.update_task(
                name,
                agent_status="OFFLINE",
                pppoe_user=sgp_info.pppoe_user,
                last_error="No Radius IP found in SGP Sessões Radius",
                increment_attempts=True,
            )
            self.db.log_event(name, "OFFLINE", "No Radius IP")
            return

        # 3. Ensure persistent SSH SOCKS5 tunnel is up
        self.tunnel.ensure_connected()

        # 4. Configure CPE via SOCKS5 tunnel
        try:
            res = cpe_mgr.configure(
                client_name=name,
                ip=sgp_info.cpe_ip,
                passwords=sgp_info.router_passwords,
                sheet_note=task.sheet_note,
            )
        except Exception as exc:
            logger.exception("Unexpected CPE configuration error for %s (%s)", name, sgp_info.cpe_ip)
            self.db.update_task(
                name,
                agent_status="ERRO_CPE",
                pppoe_user=sgp_info.pppoe_user,
                cpe_ip=sgp_info.cpe_ip,
                cpe_mac=sgp_info.cpe_mac,
                last_error=str(exc),
                increment_attempts=True,
            )
            self.db.log_event(name, "ERRO_CPE", str(exc))
            return
        if not res.success:
            logger.warning("CPE %s (%s) -> %s: %s", name, sgp_info.cpe_ip, res.status_code, res.message)
            self.db.update_task(
                name,
                agent_status=res.status_code,
                pppoe_user=sgp_info.pppoe_user,
                cpe_ip=sgp_info.cpe_ip,
                cpe_mac=sgp_info.cpe_mac,
                cpe_model=res.model,
                last_error=res.message,
                increment_attempts=True,
            )
            self.db.log_event(name, res.status_code, res.message)
            return

        if self.cfg.dry_run:
            logger.info("[DRY-RUN] %s (%s) ready: %s", name, sgp_info.cpe_ip, res.message)
            self.db.update_task(
                name,
                agent_status="DRY_RUN_OK",
                pppoe_user=sgp_info.pppoe_user,
                cpe_ip=sgp_info.cpe_ip,
                cpe_mac=sgp_info.cpe_mac,
                cpe_model=res.model,
                last_error=res.message,
                increment_attempts=True,
            )
            self.db.log_event(name, "DRY_RUN_OK", res.message)
            return

        # Non-blocking fast path: mark AGUARDANDO_ACS and move immediately to next CPE!
        if not self.cfg.verify_immediately:
            logger.info(
                "SAVED TR-069 on %s (%s, %s). Marked AGUARDANDO_ACS and advancing to next CPE.",
                name,
                sgp_info.cpe_ip,
                res.model,
            )
            self.db.update_task(
                name,
                agent_status="AGUARDANDO_ACS",
                pppoe_user=sgp_info.pppoe_user,
                cpe_ip=sgp_info.cpe_ip,
                cpe_mac=sgp_info.cpe_mac,
                cpe_model=res.model,
                acs_status="Configurado (verificação no fim da fila)",
                last_error="",
                increment_attempts=True,
            )
            self.db.log_event(name, "AGUARDANDO_ACS", f"TR-069 saved on {res.model} ({sgp_info.cpe_ip})")
            return

        # Optional immediate blocking verification (when VERIFY_IMMEDIATELY=true)
        logger.info(
            "TR-069 applied on %s (%s). Waiting up to %ds for Flashman ACS check-in...",
            name,
            sgp_info.cpe_ip,
            self.cfg.acs_wait_timeout_sec,
        )
        post = acs.wait_until_online(
            pppoe_user=sgp_info.pppoe_user,
            mac=sgp_info.cpe_mac,
            wan_ip=sgp_info.cpe_ip,
            serial=sgp_info.serial_number,
            stop_checker=self.should_stop,
        )
        if post.found and post.online:
            acs_label = "Online+TR069+Bidirecional" if post.bidirectional else "Online+TR069"
            logger.info("SUCCESS: %s appeared in Flashman ACS (%s)", name, acs_label)
            self.db.update_task(
                name,
                agent_status="OK",
                pppoe_user=sgp_info.pppoe_user,
                cpe_ip=sgp_info.cpe_ip,
                cpe_mac=sgp_info.cpe_mac,
                cpe_model=post.model or res.model,
                acs_status=acs_label,
                last_error="",
                increment_attempts=True,
            )
            self.db.log_event(name, "OK", f"Verified in ACS: {acs_label}")
        else:
            logger.warning("TIMEOUT_ACS: %s configured, did not check in within %ds", name, self.cfg.acs_wait_timeout_sec)
            self.db.update_task(
                name,
                agent_status="AGUARDANDO_ACS",
                pppoe_user=sgp_info.pppoe_user,
                cpe_ip=sgp_info.cpe_ip,
                cpe_mac=sgp_info.cpe_mac,
                cpe_model=res.model,
                acs_status="Aguardando subida no ACS",
                last_error=f"Applied TR-069, pending ACS check-in",
                increment_attempts=True,
            )
            self.db.log_event(name, "AGUARDANDO_ACS", "Applied TR-069, pending end-of-queue sweep")

    def verify_awaiting_acs(self, acs: FlashmanACSClient, *, wait_first: bool = False) -> int:
        """Pass 2: sweep all configured CPEs in Flashman ACS and promote Online ones to OK."""
        pending_acs = self.db.list_by_status(["AGUARDANDO_ACS", "TIMEOUT_ACS"])
        if not pending_acs:
            return 0
        if wait_first:
            if interruptible_sleep(20, self.should_stop):
                return 0

        logger.info("Pass 2: Checking %d configured CPE(s) in Flashman ACS...", len(pending_acs))
        index_text = acs.fetch_device_index_text().lower()
        promoted = 0
        for item in pending_acs:
            if self.should_stop():
                break
            matched = False
            bidir = False
            for needle in (item.pppoe_user, item.cpe_mac, item.cpe_mac.replace(":", ""), item.cpe_ip):
                if needle and needle.lower() in index_text:
                    matched = True
                    # Fallback targeted search to read exact Bidirecional badge
                    exact = acs.find_cpe(
                        pppoe_user=item.pppoe_user, mac=item.cpe_mac, wan_ip=item.cpe_ip
                    )
                    if exact.found and exact.online:
                        bidir = exact.bidirectional
                    elif exact.found and not exact.online:
                        matched = False
                    break

            if matched:
                acs_label = "Online+TR069+Bidirecional" if bidir else "Online+TR069"
                self.db.update_task(
                    item.client_name,
                    agent_status="OK",
                    acs_status=acs_label,
                    last_error="",
                )
                self.db.log_event(item.client_name, "OK", f"Pass 2 verified in ACS: {acs_label}")
                promoted += 1
        return promoted

