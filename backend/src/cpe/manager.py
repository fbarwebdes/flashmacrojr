"""CPE connection, fingerprinting, driver routing, and safe execution manager."""

from __future__ import annotations

import logging
import socket
import time
from typing import List, Optional

import socks
from playwright.sync_api import BrowserContext, Page

from ..config import AgentConfig
from .base import CPEConfigResult, CPEFingerprint, capture_screenshot, detect_unsupported_model
from .drivers import KNOWN_DRIVERS
from .intelligent_fallback import IntelligentFallbackDriver

logger = logging.getLogger(__name__)


class CPEConfigurator:
    """Connects to a single CPE through the SOCKS5 tunnel and applies TR-069 settings."""

    def __init__(self, cfg: AgentConfig, proxy_context: BrowserContext) -> None:
        self.cfg = cfg
        self.proxy_context = proxy_context
        self.fallback = IntelligentFallbackDriver(cfg.catalog_path)

    def configure(
        self,
        *,
        client_name: str,
        ip: str,
        passwords: List[str],
        sheet_note: str = "",
    ) -> CPEConfigResult:
        # Pre-check if spreadsheet note already flagged a known non-TR-069 model
        unsupported_note = detect_unsupported_model(sheet_note)
        if unsupported_note:
            return CPEConfigResult(
                success=False,
                status_code="SEM_TR069",
                model=unsupported_note,
                message=f"Known non-TR-069 model in sheet note: {unsupported_note}",
            )

        page = self.proxy_context.new_page()
        page.set_default_timeout(15000)
        try:
            fp = self._probe_cpe(page, ip)
            if fp is None:
                return CPEConfigResult(
                    success=False,
                    status_code="UNREACHABLE",
                    message=f"No HTTP response on {ip} ports {self.cfg.cpe_ports}",
                )

            unsupported = detect_unsupported_model(f"{fp.title} {fp.html_snippet}")
            if unsupported:
                return CPEConfigResult(
                    success=False,
                    status_code="SEM_TR069",
                    model=unsupported,
                    message=f"Device fingerprinted as non-TR-069 model: {unsupported}",
                )

            if not passwords:
                return CPEConfigResult(
                    success=False,
                    status_code="SEM_SENHA_SGP",
                    model=fp.model or fp.title,
                    message="No router password found in SGP Outras Informações",
                )

            driver = next((d for d in KNOWN_DRIVERS if d.matches(fp)), self.fallback)
            logger.info("Selected driver '%s' for %s (%s)", driver.vendor_name, client_name, fp.base_url)

            if not driver.login(page, fp, passwords):
                shot = capture_screenshot(page, self.cfg, client_name, "auth_failed")
                return CPEConfigResult(
                    success=False,
                    status_code="AUTH_FAILED",
                    model=fp.model or fp.title,
                    message="Router login rejected SGP password(s); stopping immediately to avoid lockout",
                    screenshot_path=shot,
                )

            # Re-check model on authenticated home page (safe on <frameset> UIs without <body>)
            try:
                home_text = page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
            except Exception:
                home_text = ""
            unsupported_after = detect_unsupported_model(home_text)
            if unsupported_after:
                return CPEConfigResult(
                    success=False,
                    status_code="SEM_TR069",
                    model=unsupported_after,
                    message=f"Model {unsupported_after} does not support TR-069",
                )

            result = driver.configure_tr069(page, fp, self.cfg, client_name)
            if not result.success and result.status_code != "SEM_TR069" and driver is not self.fallback:
                # Retry once with adaptive engine if rigid driver selectors missed a firmware variant
                logger.info("Primary driver missed UI element; delegating to adaptive fallback")
                result = self.fallback.configure_tr069(page, fp, self.cfg, client_name)
            return result
        finally:
            try:
                page.close()
            except Exception:
                pass

    def _tcp_socks_open(self, ip: str, port: int, timeout: float = 2.5) -> bool:
        """Fast TCP reachability check over SOCKS5 before launching Playwright navigation."""
        s = socks.socksocket(socket.AF_INET, socket.SOCK_STREAM)
        s.set_proxy(socks.SOCKS5, self.cfg.socks_host, self.cfg.socks_port)
        s.settimeout(timeout)
        try:
            s.connect((ip, port))
            return True
        except OSError:
            return False
        finally:
            try:
                s.close()
            except Exception:
                pass

    def _probe_cpe(self, page: Page, ip: str) -> Optional[CPEFingerprint]:
        """Try only the configured management ports with fast TCP pre-check + HTTPS fallback."""
        for port in self.cfg.cpe_ports:
            if not self._tcp_socks_open(ip, port, timeout=2.5):
                continue
            schemes = ("https", "http") if port in (443, 8443) else ("http", "https")
            for scheme in schemes:
                base_url = f"{scheme}://{ip}:{port}" if port != 80 else f"{scheme}://{ip}"
                try:
                    resp = page.goto(base_url, wait_until="domcontentloaded", timeout=15000)
                    if resp is None:
                        continue
                    # Wait for JS-rendered login UIs (TP-Link, Mercusys, Intelbras SPAs)
                    try:
                        page.locator(
                            "input[type='password']:visible, #tr069-managed-btn-dismiss:visible, "
                            "#pc-login-password:visible, #login-password:visible, a:has-text('ENTRAR'):visible"
                        ).first.wait_for(state="visible", timeout=4500)
                    except Exception:
                        page.wait_for_timeout(1000)
                    title = page.title() or ""
                    body_txt = ""
                    try:
                        body_txt = (page.locator("body").inner_text() or "")[:1500]
                    except Exception:
                        pass
                    snippet = (body_txt + "\n" + (page.content() or ""))[:4500]
                    return CPEFingerprint(
                        ip=ip,
                        port=port,
                        base_url=base_url,
                        title=title,
                        html_snippet=snippet,
                    )
                except Exception as exc:
                    logger.debug("Probe %s failed: %s", base_url, exc)
        return None

