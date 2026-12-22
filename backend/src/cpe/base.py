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
    re.compile(r"\bKLR\s*300N\b", re.IGNORECASE),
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

    def _dismiss_prelogin_modals(self, page: Page) -> bool:
        """Dismiss informational modals shown before login (e.g. Intelbras 'TR-069 Habilitado -> Ok, entendi')."""
        dismiss = page.locator(
            "#tr069-managed-btn-dismiss:visible, "
            "#conflict-ip-btn-dismiss:visible, "
            "div.dismiss-button:has-text('Ok, entendi'):visible, "
            "button:has-text('Ok, entendi'):visible"
        ).first
        if dismiss.count() > 0:
            try:
                dismiss.click()
                page.wait_for_timeout(1200)
                return True
            except Exception:
                pass
        return False

    def login(self, page: Page, fp: CPEFingerprint, passwords: List[str]) -> bool:
        """Attempt login using at most the exact candidate passwords from SGP (no brute force)."""
        dismissed = self._dismiss_prelogin_modals(page)

        # Wait for slow SPA login screens OR Intelbras pre-login modal (TP-Link / Mercusys / Intelbras)
        wait_ms = 7000 if dismissed else 5500
        try:
            page.locator(
                "input[type='password']:visible, "
                "#tr069-managed-btn-dismiss:visible, button:has-text('Ok, entendi'):visible, "
                "a:has-text('Sair'):visible, button:has-text('Sair'):visible, "
                "text=Configurações Avançadas, text=Avançado, #tr069"
            ).first.wait_for(state="visible", timeout=wait_ms)
        except Exception:
            pass
        # Dismiss any late-arriving pre-login modal (up to 2 passes) before checking password input
        for _ in range(2):
            if self._dismiss_prelogin_modals(page):
                try:
                    page.locator("input[type='password']:visible").first.wait_for(state="visible", timeout=6000)
                except Exception:
                    pass
            else:
                break

        pass_input = page.locator("input[type='password']:visible").first
        if pass_input.count() == 0:
            # Already logged in or no auth form visible
            return True

        user_input = page.locator(
            "input[type='text']:visible:not(.combobox-text):not([readonly]), "
            "input[name*='user' i]:visible:not([readonly]), "
            "input[id*='user' i]:visible:not([readonly])"
        )
        # Strictly respect max 3 login attempts per CPE to never trip lockouts
        has_editable_user = user_input.count() > 0
        ordered_pwds = list(dict.fromkeys(reversed(passwords)))[:3]
        username_candidates = ["admin", "user", "suporte", "anlix"]
        attempts_used = 0
        max_attempts = 3
        for u_idx, uname in enumerate(username_candidates if has_editable_user else ["admin"]):
            for pwd in ordered_pwds:
                if attempts_used >= max_attempts:
                    return False
                attempts_used += 1
                # Dismiss any Intelbras "Credenciais inválidas -> Continuar" modal before retrying next SGP password
                cont_btn = page.locator("button:has-text('Continuar'):visible, div.dismiss-button:has-text('Continuar'):visible").first
                if cont_btn.count() > 0:
                    try:
                        cont_btn.click(timeout=2000)
                        page.wait_for_timeout(600)
                    except Exception:
                        pass

                if user_input.count() > 0:
                    current_val = (user_input.first.input_value() or "").strip()
                    if not current_val or u_idx > 0:
                        try:
                            user_input.first.fill(uname)
                        except Exception:
                            pass
                pass_input = page.locator("input[type='password']:visible:not([disabled])").first
                if pass_input.count() == 0:
                    try:
                        page.locator("input[type='password']:visible:not([disabled])").first.wait_for(
                            state="visible", timeout=4500
                        )
                    except Exception:
                        pass
                    pass_input = page.locator("input[type='password']:visible:not([disabled])").first
                if pass_input.count() == 0:
                    if page.locator("input[type='password']:visible").count() > 0:
                        # Still disabled (locked/initializing UI); avoid hanging 15s on fill
                        return False
                    return True
                try:
                    pass_input.fill(pwd, timeout=6000)
                except Exception:
                    page.wait_for_timeout(600)
                    pass_input = page.locator("input[type='password']:visible:not([disabled])").first
                    if pass_input.count() == 0:
                        return True
                    try:
                        pass_input.fill(pwd, timeout=5000)
                    except Exception:
                        return False
                page.wait_for_timeout(300)
                # Never match bare `a.button-button` because Mercusys AC10 uses it for the language dropdown ("Português(Brasil)")!
                submit = page.locator(
                    "#pc-login-btn:visible, #subBtn:visible, #button-login:visible, "
                    "button[type='submit']:visible, input[type='submit']:visible, "
                    "button:has-text('Efetuar o login'):visible, a:has-text('Efetuar o login'):visible, "
                    "button:has-text('Entrar'):visible, a.button-button:has-text('Entrar'):visible, "
                    "a:has-text('Entrar'):visible, button:has-text('Login'):visible, "
                    "a.button-button:has-text('Login'):visible, a:has-text('Login'):visible"
                ).first
                if submit.count() > 0:
                    try:
                        submit.click(timeout=5000)
                    except Exception:
                        try:
                            pass_input.press("Enter", timeout=3000)
                        except Exception:
                            pass
                else:
                    try:
                        pass_input.press("Enter", timeout=3000)
                    except Exception:
                        pass
                # Wait dynamically for login transition (fast on quick CPEs, patient up to 4.5s over SOCKS5)
                try:
                    page.locator("input[type='password']:visible").first.wait_for(state="hidden", timeout=4500)
                    page.wait_for_timeout(700)
                except Exception:
                    page.wait_for_timeout(1200)

                self._dismiss_prelogin_modals(page)
                # Handle TP-Link/Mercusys "Another user is logged in -> Confirmar/Sim/OK" session-override modal
                override_btn = page.locator(
                    "#confirm-yes:visible, button:has-text('Confirmar'):visible, "
                    "a.button-button:has-text('Sim'):visible, a.button-button:has-text('OK'):visible, "
                    "button:has-text('Sim'):visible"
                ).first
                if override_btn.count() > 0:
                    try:
                        override_btn.click(timeout=3000)
                        page.wait_for_timeout(2500)
                    except Exception:
                        pass

                # Check if still on login screen or showing explicit auth rejection (safe on <frameset> UIs without <body>)
                try:
                    body_l = (
                        page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
                    ).lower()
                except Exception:
                    body_l = ""
                # Immediately abort on lockout messages (Intelbras + TP-Link Archer C21/EC220/EX521)
                if any(
                    lock in body_l
                    for lock in (
                        "excedeu o número máximo",
                        "excedeu o numero maximo",
                        "você excedeu",
                        "voce excedeu",
                        "favor tentar novamente",
                        "será proibido",
                        "sera proibido",
                        "tente novamente em 1 minuto",
                        "tente novamente em 2 minuto",
                        "tente novamente em 2 horas",
                        "locked out",
                    )
                ):
                    return False
                # Handle short TP-Link cooldown ("Tente novamente em 2s") before trying next valid password
                m_short = re.search(r"tente novamente em\s*(\d+)\s*s\b", body_l)
                if m_short and int(m_short.group(1)) <= 6:
                    page.wait_for_timeout((int(m_short.group(1)) + 1) * 1000)
                    continue
                auth_rejected = any(
                    err in body_l
                    for err in (
                        "credenciais inválidas",
                        "credenciais invalidas",
                        "senha incorreta",
                        "está incorreto",
                        "esta incorreto",
                        "está incorreta",
                        "esta incorreta",
                        "tentativas restantes",
                        "invalid password",
                        "incorrect",
                    )
                )
                if auth_rejected:
                    continue
                if page.locator("input[type='password']:visible").count() == 0 and "/login" not in (page.url or "").lower():
                    return True
                if "tr-069" in body_l and "/login" not in (page.url or "").lower():
                    return True
            # Only test alternate usernames against the single most likely primary password (avoid tripping lockouts)
            ordered_pwds = ordered_pwds[:1]
        return False

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        raise NotImplementedError

