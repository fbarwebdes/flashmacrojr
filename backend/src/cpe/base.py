"""Base abstractions, safety guards, and DOM helpers for CPE configuration."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional

from playwright.sync_api import Page

from ..config import AgentConfig

logger = logging.getLogger(__name__)

UNSUPPORTED_MODEL_PATTERNS = [
    re.compile(r"\bRF\s*301K\b", re.IGNORECASE),
    re.compile(r"\bArcher\s*C50\b", re.IGNORECASE),
    re.compile(r"\bTL-WR\d+N\b", re.IGNORECASE),
]

FORBIDDEN_ACTION_WORDS = (
    "reset",
    "restaurar",
    "padrão de fábrica",
    "factory",
    "apagar",
    "delete",
    "excluir",
    "remover wan",
)


@dataclass
class CPEFingerprint:
    ip: str
    port: int
    base_url: str
    title: str = ""
    vendor: str = "unknown"
    model: str = ""
    html_snippet: str = ""


@dataclass
class CPEConfigResult:
    success: bool
    status_code: str  # OK, DRY_RUN_OK, AUTH_FAILED, SEM_TR069, ONT_BLOQUEADA, UNSUPPORTED_UI, UNREACHABLE
    model: str = ""
    message: str = ""
    screenshot_path: str = ""


def detect_unsupported_model(text: str) -> Optional[str]:
    for pat in UNSUPPORTED_MODEL_PATTERNS:
        m = pat.search(text or "")
        if m:
            return m.group(0).strip()
    return None


def safe_unlock_ont_service_fields(page: Page) -> int:
    """Unlock disabled/readonly WAN Service Type fields in ONT web UIs (like DevTools Inspect)."""
    unlocked_count = page.evaluate(
        """() => {
            let count = 0;
            const candidates = document.querySelectorAll('select, input, option');
            for (const el of candidates) {
                const meta = (
                    (el.id || '') + ' ' +
                    (el.name || '') + ' ' +
                    (el.className || '') + ' ' +
                    (el.getAttribute('aria-label') || '')
                ).toLowerCase();
                const nearText = (el.closest('tr, div, li, .form-group')?.innerText || '').toLowerCase();
                const looksLikeService = (
                    meta.includes('service') || meta.includes('servtype') || meta.includes('mode') ||
                    nearText.includes('service type') || nearText.includes('tipo de servi') ||
                    nearText.includes('servicelist') || nearText.includes('tr069')
                );
                if (looksLikeService && (el.disabled || el.readOnly || el.hasAttribute('disabled') || el.hasAttribute('readonly'))) {
                    el.removeAttribute('disabled');
                    el.removeAttribute('readonly');
                    el.disabled = false;
                    el.readOnly = false;
                    count++;
                }
            }
            return count;
        }"""
    )
    if unlocked_count:
        logger.info("Unlocked %d disabled ONT Service Type DOM element(s)", unlocked_count)
    return int(unlocked_count or 0)


def ensure_tr069_service_type(page: Page) -> bool:
    """If an ONT WAN page has a Service Type dropdown/checkbox, add TR069 without removing INTERNET."""
    # Checkbox style (e.g. ZTE / Huawei / FiberHome)
    tr_checkbox = page.locator(
        "input[type='checkbox'][value*='TR069' i], input[type='checkbox'][id*='tr069' i], "
        "input[type='checkbox'][name*='tr069' i]"
    )
    if tr_checkbox.count() > 0:
        cb = tr_checkbox.first
        if cb.is_disabled():
            safe_unlock_ont_service_fields(page)
        if not cb.is_checked():
            cb.check(force=True)
        return True

    # Select dropdown style (prefer TR069_INTERNET / INTERNET_TR069 over TR069-only so customer stays online!)
    selects = page.locator("select")
    for i in range(selects.count()):
        sel = selects.nth(i)
        near = (sel.locator("xpath=ancestor::*[self::tr or self::div][1]").inner_text() or "").lower()
        sel_id = (sel.get_attribute("id") or "" + " " + (sel.get_attribute("name") or "")).lower()
        if not any(k in (near + " " + sel_id) for k in ("service", "servi", "mode", "uso")):
            continue
        if sel.is_disabled():
            safe_unlock_ont_service_fields(page)
        options = sel.locator("option")
        best_val = None
        for j in range(options.count()):
            opt_txt = (options.nth(j).inner_text() or "").upper()
            opt_val = options.nth(j).get_attribute("value") or ""
            if "TR069" in opt_txt and "INTERNET" in opt_txt:
                best_val = opt_val
                break
        if best_val is not None:
            sel.select_option(value=best_val)
            return True
    return False


def capture_screenshot(page: Page, cfg: AgentConfig, client_name: str, tag: str) -> str:
    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", client_name).strip("_")[:48]
    out = cfg.screenshots_dir / f"{safe_name}_{tag}.png"
    try:
        page.screenshot(path=str(out), full_page=True)
        return str(out)
    except Exception:
        return ""


class BaseCPEDriver:
    """Shared login/configuration workflow for vendor-specific CPE drivers."""

    vendor_name: str = "generic"

    def matches(self, fp: CPEFingerprint) -> bool:
        raise NotImplementedError

    def _dismiss_prelogin_modals(self, page: Page) -> None:
        """Dismiss informational modals shown before login (e.g. Intelbras 'TR-069 Habilitado -> Ok, entendi')."""
        dismiss = page.locator(
            "#tr069-managed-btn-dismiss:visible, "
            "div.dismiss-button:has-text('Ok, entendi'):visible, "
            "button:has-text('Ok, entendi'):visible"
        ).first
        if dismiss.count() > 0:
            try:
                dismiss.click()
                page.wait_for_timeout(1000)
            except Exception:
                pass

    def login(self, page: Page, fp: CPEFingerprint, passwords: List[str]) -> bool:
        """Attempt login using at most the exact candidate passwords from SGP (no brute force)."""
        self._dismiss_prelogin_modals(page)

        # Wait briefly for slow SPA login screens (TP-Link / Mercusys / Intelbras)
        try:
            page.locator("input[type='password']:visible").first.wait_for(state="visible", timeout=3500)
        except Exception:
            pass

        pass_input = page.locator("input[type='password']:visible").first
        if pass_input.count() == 0:
            # Already logged in or no auth form visible
            return True

        user_input = page.locator(
            "input[type='text']:visible:not(.combobox-text):not([readonly]), "
            "input[name*='user' i]:visible:not([readonly]), "
            "input[id*='user' i]:visible:not([readonly])"
        )
        for pwd in passwords[:2]:
            if user_input.count() > 0:
                current_val = (user_input.first.input_value() or "").strip()
                if not current_val:
                    user_input.first.fill("admin")
            pass_input = page.locator("input[type='password']:visible").first
            if pass_input.count() == 0:
                return True
            pass_input.fill(pwd)
            submit = page.locator(
                "#pc-login-btn:visible, #subBtn:visible, "
                "button[type='submit']:visible, input[type='submit']:visible, "
                "button:has-text('Entrar'):visible, a:has-text('Entrar'):visible, "
                "button:has-text('Login'):visible, a:has-text('Login'):visible, "
                "a.button-button:visible"
            ).first
            if submit.count() > 0:
                submit.click()
            else:
                pass_input.press("Enter")
            page.wait_for_timeout(2500)

            self._dismiss_prelogin_modals(page)

            # Check if still on login screen
            if page.locator("input[type='password']:visible").count() == 0:
                return True
            body_l = (page.locator("body").inner_text() or "").lower()
            if "tr-069" in body_l or ("status" in body_l and "internet" in body_l):
                return True
        return False

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        raise NotImplementedError

