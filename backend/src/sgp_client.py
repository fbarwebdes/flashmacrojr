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
IPV4_PATTERN = re.compile(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b")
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
class SGPContractInfo:
    service_url: str = ""
    pppoe_user: str = ""
    cpe_ip: str = ""
    cpe_mac: str = ""
    router_passwords: List[str] = None  # type: ignore[assignment]

    def __post_init__(self) -> None:
        if self.router_passwords is None:
            self.router_passwords = []


@dataclass
class SGPClientInfo:
    client_name: str
    client_id: str = ""
    contract_active: bool = False
    cpe_ip: str = ""
    extra_ips: List[str] = None  # type: ignore[assignment]
    cpe_mac: str = ""
    pppoe_user: str = ""
    serial_number: str = ""
    router_passwords: List[str] = None  # type: ignore[assignment]
    raw_notes: str = ""
    all_contracts: List[SGPContractInfo] = None  # type: ignore[assignment]

    def __post_init__(self) -> None:
        if self.router_passwords is None:
            self.router_passwords = []
        if self.extra_ips is None:
            self.extra_ips = []
        if self.all_contracts is None:
            self.all_contracts = []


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
        self._read_contratos_radius(page, info, collect_all=False)

        return info

    def lookup_client_all_contracts(self, client_name: str) -> SGPClientInfo:
        """Search client in SGP and collect EVERY active/non-canceled internet contract (multi-contract support)."""
        self.ensure_logged_in()
        page = self._get_page()
        info = SGPClientInfo(client_name=client_name)

        search_box = page.locator("input[placeholder*='Consultar Cliente']:visible, #search-cliente:visible").first
        search_box.click()
        search_box.fill("")
        search_box.type(client_name, delay=25)
        page.wait_for_timeout(1200)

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
            page.wait_for_timeout(900)
        else:
            search_box.press("Enter")
            page.wait_for_load_state("domcontentloaded")
            page.wait_for_timeout(1100)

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

        self._read_outros_info(page, info)
        self._read_contratos_radius(page, info, collect_all=True)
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
            # Capture any private/CGNAT management IPs mentioned in SGP notes as extra candidate IPs
            for note_ip in IPV4_PATTERN.findall(b):
                if note_ip.startswith(("100.64.", "10.", "172.")) and note_ip not in info.extra_ips:
                    info.extra_ips.append(note_ip)

    def _read_contratos_radius(self, page: Page, info: SGPClientInfo, collect_all: bool = False) -> None:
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

        # Collect ALL active/non-cancelled internet service links for this client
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
        candidate_hrefs: List[str] = []
        fallback_hrefs: List[str] = []
        for cand in service_candidates:
            href = cand["href"]
            if not cand["visible"] or not href:
                continue
            if "cancelado" in cand["text"]:
                continue
            if "suspenso" in cand["text"]:
                if href not in fallback_hrefs:
                    fallback_hrefs.append(href)
                continue
            if href not in candidate_hrefs:
                candidate_hrefs.append(href)

        if not candidate_hrefs:
            page_text = (page.locator("body").inner_text() or "").lower()
            if fallback_hrefs and "ativos: 0" not in page_text:
                candidate_hrefs.extend(fallback_hrefs)

        if not candidate_hrefs:
            return

        info.contract_active = True

        # Inspect each active service contract in SGP (stop on first online unless collect_all=True)
        max_contracts = 10 if collect_all else 4
        for chosen_href in candidate_hrefs[:max_contracts]:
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

            body_text = page.locator("body").inner_text() or ""
            m_login = re.search(r"Login\s*:\s*([^\s\r\n]+)", body_text)
            contract_login = m_login.group(1).strip() if m_login else ""
            if contract_login and not info.pppoe_user:
                info.pppoe_user = contract_login

            # Capture any contract-specific password notes in service page textareas
            contract_pwds: List[str] = list(info.router_passwords)
            if collect_all:
                try:
                    svc_blocks: List[str] = []
                    stas = page.locator("textarea")
                    for ti in range(stas.count()):
                        tv = stas.nth(ti).input_value() or stas.nth(ti).inner_text() or ""
                        if tv.strip():
                            svc_blocks.append(tv)
                    for extra_p in extract_router_passwords(svc_blocks):
                        if extra_p not in contract_pwds:
                            contract_pwds.append(extra_p)
                except Exception:
                    pass

            radius_tab = page.locator(
                "a:text-is('Sessões Radius'):visible, a:has-text('Sessões Radius'):visible, button:has-text('Sessões Radius'):visible"
            ).first
            if radius_tab.count() > 0:
                radius_tab.click()
                page.wait_for_timeout(1100)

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
            contract_ip = ""
            contract_mac = ""
            for rr in radius_rows:
                disc = rr["disc"].strip()
                ip_matches = IPV4_PATTERN.findall(rr["ip"])
                cgnat_ips = [ip for ip in ip_matches if ip.startswith("100.")]
                chosen_ip = cgnat_ips[0] if cgnat_ips else (ip_matches[0] if ip_matches else "")
                if not chosen_ip:
                    continue
                if disc in {"", "-", "None"}:
                    if not contract_ip:
                        contract_ip = chosen_ip
                        m_mac = MAC_PATTERN.search(rr["mac"])
                        if m_mac:
                            contract_mac = m_mac.group(0).upper()
                        if rr["user"]:
                            contract_login = rr["user"].strip()
                    if not info.cpe_ip:
                        info.cpe_ip = chosen_ip
                        if contract_mac:
                            info.cpe_mac = contract_mac
                        if contract_login:
                            info.pppoe_user = contract_login
                    elif chosen_ip != info.cpe_ip and chosen_ip not in info.extra_ips:
                        info.extra_ips.append(chosen_ip)

            info.all_contracts.append(
                SGPContractInfo(
                    service_url=service_url,
                    pppoe_user=contract_login,
                    cpe_ip=contract_ip,
                    cpe_mac=contract_mac,
                    router_passwords=contract_pwds,
                )
            )
            if info.cpe_ip and not collect_all:
                return

