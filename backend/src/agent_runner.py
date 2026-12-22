"""Main autonomous 24/7 agent loop with parallel CPE workers and Pass-2 ACS sweep."""

from __future__ import annotations

import logging
import queue
import signal
import threading
from typing import Optional, Tuple

from playwright.sync_api import sync_playwright

from .acs_client import FlashmanACSClient
from .config import AgentConfig
from .cpe import CPEConfigurator
from .schedule_utils import (
    interruptible_sleep,
    is_within_active_hours,
    random_inter_cpe_delay,
)
from .sgp_client import SGPClient, SGPClientInfo, SGPSessionRequiredError
from .sheets_sync import export_report_csv, sync_sheet_to_db
from .state_db import ClientTask, StateDB
from .tunnel import SSHTunnelManager

logger = logging.getLogger(__name__)


class SpeedBahiaAgent:
    """Producer-consumer runner: 1 SGP/ACS lookup stream + N parallel SOCKS5 CPE workers."""

    def __init__(self, cfg: AgentConfig) -> None:
        self.cfg = cfg
        self.db = StateDB(cfg.db_path)
        self.tunnel = SSHTunnelManager(cfg)
        self._sig_stop = False
        self._export_lock = threading.Lock()
        self._processed = 0
        self._processed_lock = threading.Lock()

    def should_stop(self) -> bool:
        return self._sig_stop or self.cfg.stop_flag_path.exists()

    def _install_signal_handlers(self) -> None:
        def _handle(_signum, _frame):
            logger.info("Received stop signal; finishing active CPEs cleanly...")
            self._sig_stop = True

        signal.signal(signal.SIGTERM, _handle)
        signal.signal(signal.SIGINT, _handle)

    def _safe_export(self) -> None:
        with self._export_lock:
            export_report_csv(self.db, self.cfg.data_dir / "relatorio_speedbahia.csv")

    def _inc_processed(self) -> int:
        with self._processed_lock:
            self._processed += 1
            return self._processed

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

        recovered = self.db.reset_stale_queued()
        if recovered:
            logger.info("Recovered %d stale QUEUED_CPE row(s) back to PENDING.", recovered)

        workers_n = 1 if single_client else max(1, self.cfg.max_workers)
        logger.info("Starting SpeedBahiaAgent (FlashMacroJr) with max_workers=%d", workers_n)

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
            sgp = SGPClient(self.cfg, direct_ctx)
            acs = FlashmanACSClient(self.cfg, acs_ctx)

            work_q: queue.Queue[Optional[Tuple[ClientTask, SGPClientInfo]]] = queue.Queue(
                maxsize=workers_n * 2
            )
            threads: list[threading.Thread] = []

            try:
                # Warm up SSH tunnel once before workers start
                self.tunnel.ensure_connected()

                for wid in range(workers_n):
                    t = threading.Thread(
                        target=self._cpe_worker_loop,
                        args=(wid + 1, work_q),
                        daemon=True,
                        name=f"cpe-worker-{wid + 1}",
                    )
                    t.start()
                    threads.append(t)

                dispatched = 0
                retry_mode = False
                retry_seen: set[str] = set()

                while not self.should_stop():
                    if limit is not None and dispatched >= limit:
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

                    if single_client:
                        task = self.db.get_client(single_client)
                    else:
                        task = self.db.next_pending(include_retryable=False)
                        if task is not None:
                            retry_mode = False
                        elif retry_mode and retry_offline:
                            task = self.db.next_pending(
                                include_retryable=True, exclude_names=retry_seen
                            )

                    if task is None:
                        # Drain active CPE workers before Pass 2 ACS sweep
                        work_q.join()
                        if self.db.list_by_status(["AGUARDANDO_ACS", "TIMEOUT_ACS"]):
                            if interruptible_sleep(25, self.should_stop):
                                break
                            verified_now = self.verify_awaiting_acs(acs)
                            logger.info(
                                "End-of-queue ACS verification pass promoted %d CPE(s) to OK.",
                                verified_now,
                            )
                            self._safe_export()

                            if (
                                verified_now > 0
                                and not self.should_stop()
                                and self.db.list_by_status(["AGUARDANDO_ACS", "TIMEOUT_ACS"])
                            ):
                                if not interruptible_sleep(60, self.should_stop):
                                    verified_2 = self.verify_awaiting_acs(acs)
                                    logger.info(
                                        "Second ACS verification sweep promoted %d CPE(s) to OK.",
                                        verified_2,
                                    )
                                    self._safe_export()

                        if retry_offline and not self.should_stop():
                            if retry_mode:
                                # Finished a full retry cycle; rest briefly before starting a fresh cycle
                                retry_seen.clear()
                                if interruptible_sleep(60, self.should_stop):
                                    break
                            retry_mode = True
                            task = self.db.next_pending(
                                include_retryable=True, exclude_names=retry_seen
                            )
                        if task is None:
                            logger.info("Queue sweep complete. No remaining pending clients.")
                            break

                    if retry_mode:
                        retry_seen.add(task.client_name)

                    # Mark IN_PROGRESS transiently in memory by picking next row after SGP lookup
                    sgp_info = self._lookup_sgp_and_precheck(task, sgp, acs)
                    dispatched += 1
                    if sgp_info is None:
                        self._inc_processed()
                        self._safe_export()
                        if single_client or (limit is not None and dispatched >= limit):
                            break
                        continue

                    # Keep tunnel alive and dispatch CPE job to worker pool
                    self.tunnel.ensure_connected()
                    while not self.should_stop():
                        try:
                            work_q.put((task, sgp_info), timeout=1.0)
                            break
                        except queue.Full:
                            continue

                    if single_client or (limit is not None and dispatched >= limit):
                        break

                    if dispatched % 25 == 0:
                        try:
                            sync_sheet_to_db(self.cfg.google_sheet_url, self.db)
                        except Exception as exc:
                            logger.debug("Periodic sheet sync skipped: %s", exc)

                # Wait for queued CPEs to finish cleanly
                for _ in threads:
                    work_q.put(None)
                for t in threads:
                    t.join(timeout=60)

                if single_client and not self.cfg.dry_run and not self.should_stop():
                    self.verify_awaiting_acs(acs, wait_first=True)
                    self._safe_export()

            finally:
                try:
                    if self.cfg.sgp_cdp_url == "" and direct_ctx:
                        direct_ctx.close()
                    if acs_ctx is not direct_ctx:
                        acs_ctx.close()
                    browser.close()
                except Exception:
                    pass
                self.tunnel.stop()
                logger.info(
                    "Agent stopped cleanly. Processed %d client(s) in this run.",
                    self._processed,
                )

    def _cpe_worker_loop(
        self, worker_id: int, work_q: queue.Queue[Optional[Tuple[ClientTask, SGPClientInfo]]]
    ) -> None:
        """Each worker owns its own Playwright Chromium instance sharing the SOCKS5 tunnel."""
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            proxy_ctx = browser.new_context(
                proxy={"server": self.cfg.socks_proxy_url},
                ignore_https_errors=True,
            )
            cpe_mgr = CPEConfigurator(self.cfg, proxy_ctx)
            try:
                while True:
                    item = work_q.get()
                    try:
                        if item is None:
                            break
                        if self.should_stop():
                            continue
                        task, sgp_info = item
                        self._configure_cpe_job(worker_id, task, sgp_info, cpe_mgr)
                        self._inc_processed()
                        self._safe_export()
                        delay = random_inter_cpe_delay(
                            self.cfg.inter_cpe_jitter_min_sec,
                            self.cfg.inter_cpe_jitter_max_sec,
                        )
                        interruptible_sleep(delay, self.should_stop, step=0.5)
                    finally:
                        work_q.task_done()
            finally:
                try:
                    proxy_ctx.close()
                    browser.close()
                except Exception:
                    pass

    def _lookup_sgp_and_precheck(
        self, task: ClientTask, sgp: SGPClient, acs: FlashmanACSClient
    ) -> Optional[SGPClientInfo]:
        name = task.client_name
        logger.info("=== [Row %d] SGP lookup: %s ===", task.sheet_row, name)

        try:
            sgp_info = sgp.lookup_client(name)
        except SGPSessionRequiredError as exc:
            logger.error("SGP session required/expired: %s", exc)
            self._sig_stop = True
            return None
        except Exception as exc:
            logger.exception("SGP lookup error for %s", name)
            self.db.update_task(
                name,
                agent_status="ERRO_SGP",
                last_error=str(exc),
                increment_attempts=True,
            )
            self.db.log_event(name, "ERRO_SGP", str(exc))
            return None

        if not sgp_info.contract_active:
            self.db.update_task(
                name,
                agent_status="CONTRATO_INATIVO",
                last_error="No active internet service found in SGP",
                increment_attempts=True,
            )
            self.db.log_event(name, "CONTRATO_INATIVO", "Inactive/cancelled in SGP")
            return None

        # Fast cached ACS pre-check (0.0001s when cached; never crash daemon on transient ACS timeout)
        if sgp_info.pppoe_user or sgp_info.cpe_mac or sgp_info.cpe_ip:
            try:
                pre = acs.find_cpe(
                    pppoe_user=sgp_info.pppoe_user,
                    mac=sgp_info.cpe_mac,
                    wan_ip=sgp_info.cpe_ip,
                    serial=sgp_info.serial_number,
                    use_cache=True,
                )
            except Exception as exc:
                logger.warning("ACS pre-check skipped for %s (transient ACS error): %s", name, exc)
                pre = None
            if pre and pre.found and pre.online and pre.tr069:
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
                return None

        if not sgp_info.cpe_ip:
            self.db.update_task(
                name,
                agent_status="OFFLINE",
                pppoe_user=sgp_info.pppoe_user,
                last_error="No active Radius IP found in SGP Sessões Radius",
                increment_attempts=True,
            )
            self.db.log_event(name, "OFFLINE", "No active Radius IP")
            return None

        # Mark temporarily queued so next_pending() immediately advances to the next row
        self.db.update_task(
            name,
            agent_status="QUEUED_CPE",
            pppoe_user=sgp_info.pppoe_user,
            cpe_ip=sgp_info.cpe_ip,
            cpe_mac=sgp_info.cpe_mac,
        )
        return sgp_info

    def _configure_cpe_job(
        self,
        worker_id: int,
        task: ClientTask,
        sgp_info: SGPClientInfo,
        cpe_mgr: CPEConfigurator,
    ) -> None:
        name = task.client_name
        try:
            res = cpe_mgr.configure(
                client_name=name,
                ip=sgp_info.cpe_ip,
                passwords=sgp_info.router_passwords,
                sheet_note=task.sheet_note,
            )
        except Exception as exc:
            logger.exception("[W%d] Unexpected CPE error for %s (%s)", worker_id, name, sgp_info.cpe_ip)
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
            logger.warning(
                "[W%d] CPE %s (%s) -> %s: %s",
                worker_id,
                name,
                sgp_info.cpe_ip,
                res.status_code,
                res.message,
            )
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
            logger.info("[W%d][DRY-RUN] %s (%s) ready: %s", worker_id, name, sgp_info.cpe_ip, res.message)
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

        logger.info(
            "[W%d] SAVED TR-069 on %s (%s, %s). Marked AGUARDANDO_ACS.",
            worker_id,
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

    def verify_awaiting_acs(self, acs: FlashmanACSClient, *, wait_first: bool = False) -> int:
        """Pass 2: sweep all configured CPEs in Flashman ACS and promote Online ones to OK."""
        pending_acs = self.db.list_by_status(["AGUARDANDO_ACS", "TIMEOUT_ACS"])
        if not pending_acs:
            return 0
        if wait_first and interruptible_sleep(20, self.should_stop):
            return 0

        logger.info("Pass 2: Checking %d configured CPE(s) in Flashman ACS...", len(pending_acs))
        try:
            index_text = acs.fetch_device_index_text().lower()
        except Exception as exc:
            logger.warning("Pass 2 ACS index fetch failed transiently; will retry next cycle: %s", exc)
            return 0
        index_lines = [ln for ln in index_text.splitlines() if ln.strip()]
        promoted = 0
        for item in pending_acs:
            if self.should_stop():
                break
            matched = False
            bidir = False
            needles = [
                n.lower()
                for n in (item.pppoe_user, item.cpe_mac, item.cpe_mac.replace(":", ""), item.cpe_ip)
                if n
            ]
            for ln in index_lines:
                if any(n in ln for n in needles):
                    if "online" in ln:
                        matched = True
                        bidir = "bidirecional" in ln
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
