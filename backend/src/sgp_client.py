"""SGP ERP lookup client: extracts Radius IP, MAC, PPPoE login, and router password."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import List, Optional

from playwright.sync_api import BrowserContext, Page

from .config import AgentConfig

logger = logging.getLogger(__name__)

# Matches variations observed in SGP Outras Informações (e.g., "SENHA DO ROTEADOR: X", "SENHA ROTEADOR: X")
PASSWORD_PATTERNS = [
    re.compile(r"SENHA\s+(?:DO\s+)?ROTEADOR\s*[:=\-]\s*([^\s\r\n]+)", re.IGNORECASE),
    re.compile(r"SENHA\s+(?:DE\s+)?ACESSO\s*[:=\-]\s*([^\s\r\n]+)", re.IGNORECASE),
    re.compile(r"SENHA\s+ADM(?:IN)?\s*[:=\-]\s*([^\s\r\n]+)", re.IGNORECASE),
]
SN_PATTERN = re.compile(r"\bSN\s*[:=\-]\s*([A-Za-z0-9_-]+)", re.IGNORECASE)
PPPOE_LOGIN_PATTERN = re.compile(r"LOGIN\s*[:=\-]\s*([^\s\r\n]+)", re.IGNORECASE)
IPV4_PATTERN = re.compile(r"\b(?:100\.64|10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)\d+\.\d+\b|\b(?:\d{1,3}\.){3}\d{1,3}\b")
MAC_PATTERN = re.compile(r"\b(?:[0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}\b")


def extract_router_passwords(text_blocks: List[str]) -> List[str]:
    """Extract unique candidate router passwords from SGP observation textareas."""
    candidates: List[str] = []
    for block in text_blocks:
        if not block:
            continue
        for pat in PASSWORD_PATTERNS:
            for match in pat.finditer(block):
                pwd = match.group(1).strip().strip(".,;\"'")
                if pwd and pwd not in candidates:
                    candidates.append(pwd)
    return candidates


@dataclass
class SGPClientInfo:
    client_name: str
    client_id: str = ""
    contract_active: bool = False
    cpe_ip: str = ""
    cpe_mac: str = ""
    pppoe_user: str = ""
    serial_number: str = ""
    router_passwords: List[str] = None  # type: ignore[assignment]
    raw_notes: str = ""

    def __post_init__(self) -> None:
        if self.router_passwords is None:
            self.router_passwords = []


class SGPSessionRequiredError(RuntimeError):
    """Raised when SGP requires interactive user login (e.g., ALTCHA on login form)."""


class SGPClient:
    """Reuses an authenticated Playwright context (saved state or open CDP browser) for SGP."""

    def __init__(self, cfg: AgentConfig, context: BrowserContext) -> None:
        self.cfg = cfg
        self.context = context
        self._page: Optional[Page] = None

    def _get_page(self) -> Page:
        if self._page is None or self._page.is_closed():
            # If attached to user's open browser via CDP, reuse an already-open SGP tab if available
            for p in self.context.pages:
                if "sgp.net.br" in (p.url or "") and "/login" not in (p.url or ""):
                    self._page = p
                    break
            if self._page is None or self._page.is_closed():
                self._page = self.context.new_page()
            self._page.set_default_timeout(35000)
        return self._page

    def ensure_logged_in(self) -> None:
        """Verify an active SGP session; never automate or bypass ALTCHA login challenges."""
        page = self._get_page()
        if "sgp.net.br" not in (page.url or "") or "/login" in (page.url or ""):
            page.goto(f"{self.cfg.sgp_url}/admin/", wait_until="domcontentloaded")
            page.wait_for_timeout(800)

        if "/login" in page.url:
            raise SGPSessionRequiredError(
                "SGP session not authenticated (login page is protected by ALTCHA). "
                "Run `.venv/bin/python agent.py sgp-login` to sign in manually in a visible browser, "
                "or set SGP_CDP_URL=http://127.0.0.1:9222 pointing to your open logged-in Chrome."
            )

    def lookup_client(self, client_name: str) -> SGPClientInfo:
        """Search client in SGP, read active Radius IP/PPPoE and router password."""
        self.ensure_logged_in()
        page = self._get_page()
        info = SGPClientInfo(client_name=client_name)

        # Use visible top search bar ("Consultar Cliente")
        search_box = page.locator("input[placeholder*='Consultar Cliente']:visible, #search-cliente:visible").first
        search_box.click()
        search_box.fill("")
        search_box.type(client_name, delay=30)
        page.wait_for_timeout(1200)

        # Prefer jQuery UI autocomplete match if shown, otherwise press Enter
        ac_items = page.locator("ul.ui-autocomplete li:visible")
        if ac_items.count() > 0:
            norm_target = " ".join(client_name.lower().split())
            clicked = False
            for i in range(min(ac_items.count(), 10)):
                txt = " ".join((ac_items.nth(i).inner_text() or "").lower().split())
                if norm_target in txt:
                    ac_items.nth(i).click()
                    clicked = True
                    break
            if not clicked:
                ac_items.first.click()
            page.wait_for_load_state("domcontentloaded")
            page.wait_for_timeout(1000)
        else:
            search_box.press("Enter")
            page.wait_for_load_state("domcontentloaded")
            page.wait_for_timeout(1200)

        # Find best matching client link (/admin/cliente/<id>/...) if not already redirected
        target_link = self._find_best_client_link(page, client_name)
        if target_link is not None:
            href = target_link.get_attribute("href") or ""
            m_id = re.search(r"/cliente/(\d+)", href)
            if m_id:
                info.client_id = m_id.group(1)
            target_link.click()
            page.wait_for_load_state("domcontentloaded")
            page.wait_for_timeout(800)

        if not info.client_id:
            m_id = re.search(r"/cliente/(\d+)", page.url)
            if m_id:
                info.client_id = m_id.group(1)

        if not info.client_id:
            return info

        # Step 1: Read Cadastro -> Outros -> Outras Informações (router password + SN)
        self._read_outros_info(page, info)

        # Step 2: Read Contratos -> Active Service -> Sessões Radius
        self._read_contratos_radius(page, info)

        return info

    def _find_best_client_link(self, page: Page, client_name: str):
        # If search already redirected straight to /admin/cliente/<id>/
        if re.search(r"/admin/cliente/\d+", page.url):
            return None

        links = page.locator("a[href*='/admin/cliente/']:visible")
        count = links.count()
        norm_target = " ".join(client_name.lower().split())
        best = None
        first_numeric = None
        for i in range(min(count, 35)):
            el = links.nth(i)
            href = el.get_attribute("href") or ""
            if not re.search(r"/admin/cliente/\d+", href):
                continue
            if first_numeric is None:
                first_numeric = el
            txt = " ".join((el.inner_text() or "").lower().split())
            if txt == norm_target:
                return el
            if norm_target in txt and best is None:
                best = el
        return best or first_numeric

    def _read_outros_info(self, page: Page, info: SGPClientInfo) -> None:
        if info.client_id and f"/cliente/{info.client_id}/edit" not in page.url:
            page.goto(
                f"{self.cfg.sgp_url}/admin/cliente/{info.client_id}/edit/",
                wait_until="domcontentloaded",
            )
            page.wait_for_timeout(700)

        outros_tab = page.locator(
            "a[href*='#outros']:visible, a:text-is('Outros'):visible, button:text-is('Outros'):visible"
        ).first
        if outros_tab.count() > 0:
            outros_tab.click()
            page.wait_for_timeout(500)

        textareas = page.locator("textarea")
        blocks: List[str] = []
        for i in range(textareas.count()):
            val = textareas.nth(i).input_value() or textareas.nth(i).inner_text() or ""
            if val.strip():
                blocks.append(val)

        info.raw_notes = "\n---\n".join(blocks)
        info.router_passwords = extract_router_passwords(blocks)
        for b in blocks:
            m_sn = SN_PATTERN.search(b)
            if m_sn and not info.serial_number:
                info.serial_number = m_sn.group(1).strip()
            m_pppoe = PPPOE_LOGIN_PATTERN.search(b)
            if m_pppoe and not info.pppoe_user:
                info.pppoe_user = m_pppoe.group(1).strip()

    def _read_contratos_radius(self, page: Page, info: SGPClientInfo) -> None:
        if info.client_id:
            page.goto(
                f"{self.cfg.sgp_url}/admin/cliente/{info.client_id}/contratos/",
                wait_until="domcontentloaded",
            )
        else:
            contratos_tab = page.locator("a:text-is('Contratos'):visible").first
            if contratos_tab.count() > 0:
                contratos_tab.click()
        page.wait_for_timeout(900)

        # Look for active service links (/admin/servicos/internet/<id>/) safely via JS
        service_candidates = page.evaluate(
            """() => Array.from(document.querySelectorAll("a[href*='/admin/servicos/internet/']")).map(a => {
                const container = a.closest('tr, .card, .panel, .row, li, div');
                const txt = (container ? container.innerText : a.innerText) || '';
                return {
                    href: a.getAttribute('href') || '',
                    visible: a.offsetParent !== null,
                    text: txt.toLowerCase().slice(0, 400),
                };
            })"""
        )
        chosen_href = None
        for cand in service_candidates:
            if not cand["visible"] or not cand["href"]:
                continue
            if "cancelado" in cand["text"] or "suspenso" in cand["text"]:
                continue
            chosen_href = cand["href"]
            info.contract_active = True
            break

        if not chosen_href:
            visible_cands = [c for c in service_candidates if c["visible"] and c["href"]]
            page_text = (page.locator("body").inner_text() or "").lower()
            if visible_cands and "ativos: 0" not in page_text:
                chosen_href = visible_cands[0]["href"]
                info.contract_active = True

        if not chosen_href:
            return

        service_url = (
            chosen_href
            if chosen_href.startswith("http")
            else f"{self.cfg.sgp_url}{chosen_href}"
        )
        for attempt in range(2):
            try:
                page.goto(service_url, wait_until="domcontentloaded", timeout=35000)
                break
            except Exception:
                if attempt == 1:
                    raise
                page.wait_for_timeout(1500)
        page.wait_for_timeout(800)

        # Grab PPPoE login shown in Dados do Serviço if not yet extracted
        body_text = page.locator("body").inner_text() or ""
        m_login = re.search(r"Login\s*:\s*([^\s\r\n]+)", body_text)
        if m_login:
            info.pppoe_user = m_login.group(1).strip()

        # Open Sessões Radius tab
        radius_tab = page.locator(
            "a:text-is('Sessões Radius'):visible, a:has-text('Sessões Radius'):visible, button:has-text('Sessões Radius'):visible"
        ).first
        if radius_tab.count() > 0:
            radius_tab.click()
            page.wait_for_timeout(1200)

        # Parse Radius sessions table, focusing strictly on active/online sessions (DESCONECTOU == '-' or empty)
        radius_rows = page.evaluate(
            """() => {
                const tables = Array.from(document.querySelectorAll('table'));
                for (const t of tables) {
                    const ths = Array.from(t.querySelectorAll('thead th')).map(x => (x.innerText || '').trim().toUpperCase());
                    if (!ths.includes('CONECTOU') || !ths.includes('IP')) continue;
                    const idxUser = ths.indexOf('USUÁRIO');
                    const idxMac = ths.indexOf('MAC');
                    const idxDisc = ths.indexOf('DESCONECTOU');
                    const idxIp = ths.indexOf('IP');
                    return Array.from(t.querySelectorAll('tbody tr')).slice(0, 8).map(tr => {
                        const tds = Array.from(tr.querySelectorAll('td')).map(td => (td.innerText || '').trim());
                        return {
                            user: idxUser >= 0 ? (tds[idxUser] || '') : '',
                            mac: idxMac >= 0 ? (tds[idxMac] || '') : '',
                            disc: idxDisc >= 0 ? (tds[idxDisc] || '') : '',
                            ip: idxIp >= 0 ? (tds[idxIp] || '') : '',
                        };
                    });
                }
                return [];
            }"""
        )
        for rr in radius_rows:
            disc = rr["disc"].strip()
            is_online_row = disc in {"", "-", "None"}
            if not is_online_row:
                continue
            ip_matches = IPV4_PATTERN.findall(rr["ip"])
            cgnat_ips = [ip for ip in ip_matches if ip.startswith("100.")]
            chosen_ip = cgnat_ips[0] if cgnat_ips else (ip_matches[0] if ip_matches else "")
            if chosen_ip:
                info.cpe_ip = chosen_ip
                m_mac = MAC_PATTERN.search(rr["mac"])
                if m_mac:
                    info.cpe_mac = m_mac.group(0).upper()
                if rr["user"] and not info.pppoe_user:
                    info.pppoe_user = rr["user"]
                break

