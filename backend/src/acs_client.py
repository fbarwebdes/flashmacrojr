"""Flashman ACS client for pre-checks and post-configuration TR-069 verification."""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass
from typing import Optional

import requests
from playwright.sync_api import BrowserContext, Page

from .config import AgentConfig

logger = logging.getLogger(__name__)

_IPV4_EXACT_RE = re.compile(r"^(?:\d{1,3}\.){3}\d{1,3}$")


def query_matches_text(query: str, text: str) -> bool:
    """Exact token boundary match so '100.64.1.3' NEVER false-matches '100.64.1.30'."""
    q = (query or "").strip()
    if not q or not text:
        return False
    if _IPV4_EXACT_RE.match(q):
        return bool(re.search(rf"(?<!\d){re.escape(q)}(?!\d)", text))
    return bool(re.search(rf"(?<![a-z0-9_:\-]){re.escape(q)}(?![a-z0-9_:\-])", text, re.IGNORECASE))


@dataclass
class ACSCheckResult:
    found: bool
    online: bool = False
    tr069: bool = False
    bidirectional: bool = False
    model: str = ""
    unique_id: str = ""
    wan_ip: str = ""
    pppoe_user: str = ""


class FlashmanACSClient:
    """Checks CPE presence and TR-069 status via Flashman REST API or web UI."""

    def __init__(self, cfg: AgentConfig, context: Optional[BrowserContext] = None) -> None:
        self.cfg = cfg
        self.context = context
        self._page: Optional[Page] = None
        self._api_supported: Optional[bool] = None
        self._cached_index_text: str = ""
        self._cached_index_at: float = 0.0

    def find_cpe(
        self,
        *,
        pppoe_user: str = "",
        mac: str = "",
        wan_ip: str = "",
        serial: str = "",
        use_cache: bool = False,
    ) -> ACSCheckResult:
        """Query Flashman ACS by PPPoE user, MAC, serial, or WAN IP."""
        queries = [q for q in (pppoe_user, mac, serial, wan_ip) if q]
        if not queries:
            return ACSCheckResult(found=False)

        if use_cache and self.context is not None:
            now = time.monotonic()
            if not self._cached_index_text or (now - self._cached_index_at) > 300:
                self._cached_index_text = self.fetch_device_index_text().lower()
                self._cached_index_at = now
            for q in queries:
                if query_matches_text(q, self._cached_index_text):
                    # Confirm exact status via targeted search only when matched in cache
                    return self.find_cpe(
                        pppoe_user=pppoe_user, mac=mac, wan_ip=wan_ip, serial=serial, use_cache=False
                    )
            return ACSCheckResult(found=False)

        # Try REST API first if credentials are present and API access is enabled
        if self._api_supported is not False and self.cfg.acs_user and self.cfg.acs_password:
            try:
                res = self._query_via_api(queries)
                if res is not None:
                    self._api_supported = True
                    return res
            except requests.HTTPError as exc:
                if exc.response is not None and exc.response.status_code in (401, 403, 404):
                    logger.info("Flashman API not enabled for user; falling back to UI.")
                    self._api_supported = False
            except Exception as exc:
                logger.debug("Flashman API lookup failed: %s", exc)

        # Fallback to authenticated Flashman UI (/devicelist)
        if self.context is not None:
            return self._query_via_ui(queries)

        return ACSCheckResult(found=False)

    def wait_until_online(
        self,
        *,
        pppoe_user: str = "",
        mac: str = "",
        wan_ip: str = "",
        serial: str = "",
        timeout_sec: Optional[int] = None,
        poll_sec: Optional[int] = None,
        stop_checker=None,
    ) -> ACSCheckResult:
        """Poll Flashman ACS politely until the CPE appears Online + TR-069 or times out."""
        timeout = timeout_sec if timeout_sec is not None else self.cfg.acs_wait_timeout_sec
        interval = poll_sec if poll_sec is not None else self.cfg.acs_poll_interval_sec
        deadline = time.monotonic() + timeout

        time.sleep(min(15, interval))

        last = ACSCheckResult(found=False)
        while True:
            if stop_checker and stop_checker():
                return last
            last = self.find_cpe(
                pppoe_user=pppoe_user, mac=mac, wan_ip=wan_ip, serial=serial
            )
            if last.found and last.online:
                return last
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return last
            time.sleep(min(interval, remaining))

    def _query_via_api(self, queries: list[str]) -> Optional[ACSCheckResult]:
        url = f"{self.cfg.acs_url}/api/v2/device/search?page=1&limit=10"
        for q in queries:
            resp = requests.put(
                url,
                auth=(self.cfg.acs_user, self.cfg.acs_password),
                json={
                    "filter_list": q,
                    "query_result_filter": "-firstboot_log,-lastboot_log",
                },
                timeout=15,
            )
            resp.raise_for_status()
            data = resp.json()
            devices = data.get("devices") or data.get("results") or []
            if isinstance(devices, list) and devices:
                dev = devices[0]
                status_color = str(dev.get("status_color") or "").lower()
                is_online = bool(dev.get("online")) or status_color in {"green", "online"}
                return ACSCheckResult(
                    found=True,
                    online=is_online,
                    tr069=bool(dev.get("use_tr069", True)),
                    bidirectional=bool(dev.get("is_bidirectional", False)),
                    model=str(dev.get("model") or dev.get("acs_model") or ""),
                    unique_id=str(dev.get("_id") or dev.get("external_reference", "")),
                    wan_ip=str(dev.get("wan_ip") or ""),
                    pppoe_user=str(dev.get("pppoe_user") or ""),
                )
        return ACSCheckResult(found=False)

    def _ensure_ui_logged_in(self) -> Page:
        assert self.context is not None
        if self._page is None or self._page.is_closed():
            self._page = self.context.new_page()
            self._page.set_default_timeout(35000)

        page = self._page
        if "/devicelist" not in page.url:
            try:
                page.goto(f"{self.cfg.acs_url}/devicelist", wait_until="domcontentloaded", timeout=45000)
            except Exception:
                page.wait_for_timeout(1500)
                page.goto(f"{self.cfg.acs_url}/devicelist", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_timeout(1200)

        if "/login" in page.url or (
            page.locator("tags.tagify").count() == 0
            and page.locator("input[type='password']:visible").count() > 0
        ):
            if not self.cfg.acs_user or not self.cfg.acs_password:
                raise ValueError("ACS_USER and ACS_PASSWORD must be configured in .env")
            page.locator(
                "input[type='text']:visible, input[name='name']:visible, input[type='email']:visible"
            ).first.fill(self.cfg.acs_user)
            page.locator("input[type='password']:visible").first.fill(self.cfg.acs_password)
            page.locator("button[type='submit']:visible, input[type='submit']:visible").first.click()
            page.wait_for_load_state("networkidle", timeout=20000)
            if "/devicelist" not in page.url:
                page.goto(f"{self.cfg.acs_url}/devicelist", wait_until="domcontentloaded")
                page.wait_for_timeout(1000)
        return page

    def _query_via_ui(self, queries: list[str]) -> ACSCheckResult:
        page = self._ensure_ui_logged_in()

        for q in queries:
            if page.locator("tags.tagify tag").count() > 0:
                page.goto(f"{self.cfg.acs_url}/devicelist", wait_until="domcontentloaded")
                page.wait_for_timeout(900)

            tag_input = page.locator("tags.tagify span.tagify__input").first
            if tag_input.count() > 0 and tag_input.is_visible():
                tag_input.click()
                page.keyboard.type(q)
                page.keyboard.press("Enter")
                page.wait_for_timeout(300)
            else:
                fallback_inp = page.locator("input#devices-search-input, input[placeholder*='Buscar']").first
                fallback_inp.fill(q)
                fallback_inp.press("Enter")

            search_btn = page.locator("#devices-search-btn, button:has(i.fa-search), form button.btn-primary").first
            if search_btn.count() > 0 and search_btn.is_visible():
                search_btn.click()
            page.wait_for_timeout(2000)

            rows = page.locator("#devices-table-content tr, table tbody tr")
            for i in range(rows.count()):
                txt = rows.nth(i).inner_text() or ""
                if query_matches_text(q, txt):
                    lower = txt.lower()
                    return ACSCheckResult(
                        found=True,
                        online="online" in lower,
                        tr069="tr-069" in lower or "tr069" in lower,
                        bidirectional="bidirecional" in lower,
                        pppoe_user=q if "_" in q else "",
                    )
        return ACSCheckResult(found=False)

    def fetch_device_index_text(self) -> str:
        """Load ALL pages of Flashman /devicelist and return combined row text for bulk verification."""
        if self.context is None:
            return ""
        page = self._ensure_ui_logged_in()
        page.goto(f"{self.cfg.acs_url}/devicelist", wait_until="domcontentloaded")
        page.wait_for_timeout(1500)

        # Try switching page size to 50 via native select or MDB/Bootstrap dropdown
        try:
            switched = page.evaluate(
                """() => {
                    for (const sel of document.querySelectorAll('select')) {
                        const opt = Array.from(sel.options).find(o => o.value === '50' || o.text.trim() === '50');
                        if (opt) {
                            sel.value = opt.value;
                            sel.dispatchEvent(new Event('change', { bubbles: true }));
                            return true;
                        }
                    }
                    return false;
                }"""
            )
            if switched:
                ok_btn = page.locator("button:has-text('OK'):visible").first
                if ok_btn.count() > 0:
                    ok_btn.click()
                page.wait_for_timeout(1800)
        except Exception:
            pass

        chunks: list[str] = []
        seen_pages: set[int] = set()
        prev_first_row = ""
        for pnum in range(1, 80):
            seen_pages.add(pnum)
            row_texts: list[str] = []
            for _ in range(16):
                row_texts = page.evaluate(
                    """() => {
                        const out = [];
                        for (const tr of document.querySelectorAll('#devices-table-content tr')) {
                            const txt = (tr.innerText || '').trim().replace(/\\s+/g, ' ');
                            if (/online|offline|inst[áa]vel|tr-069/i.test(txt)) out.push(txt);
                        }
                        return out;
                    }"""
                )
                first_sig = row_texts[0] if row_texts else ""
                if first_sig and first_sig != prev_first_row:
                    prev_first_row = first_sig
                    break
                page.wait_for_timeout(450)
            if row_texts:
                chunks.append("\n".join(row_texts))

            next_num = pnum + 1
            if next_num in seen_pages:
                break
            next_btn = page.locator(f"ul.pagination li a.change-page-link:text-is('{next_num}')").first
            if next_btn.count() == 0:
                next_btn = page.locator(f"ul.pagination li a:text-is('{next_num}')").first
            if next_btn.count() > 0 and next_btn.is_visible():
                next_btn.click()
                page.wait_for_timeout(700)
            else:
                break
        return "\n".join(chunks)
