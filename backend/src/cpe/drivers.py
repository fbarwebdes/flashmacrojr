"""Vendor-specific deterministic drivers for common Speed Bahia CPE models."""

from __future__ import annotations

import logging
import re
from typing import List

from playwright.sync_api import Locator, Page

from ..config import AgentConfig
from .base import (
    BaseCPEDriver,
    CPEConfigResult,
    CPEFingerprint,
    capture_screenshot,
    ensure_tr069_service_type,
)

logger = logging.getLogger(__name__)


def _fill_by_label_or_selectors(
    page: Page, label_patterns: List[str], selectors: List[str], value: str
) -> bool:
    """Set an input value using label proximity first, then explicit CSS selectors."""
    for sel in selectors:
        loc = page.locator(sel)
        if loc.count() > 0 and loc.first.is_visible():
            loc.first.fill(value)
            return True

    for pat in label_patterns:
        rx = re.compile(pat, re.IGNORECASE)
        lbl = page.locator("label, span, td, th, div").filter(has_text=rx)
        for i in range(min(lbl.count(), 8)):
            container = lbl.nth(i).locator("xpath=ancestor-or-self::*[self::tr or self::div][1]")
            inp = container.locator("input:not([type='hidden']):not([type='checkbox']):not([type='radio'])")
            if inp.count() > 0 and inp.first.is_visible():
                inp.first.fill(value)
                return True
    return False


def _ensure_checkbox_by_label(page: Page, label_patterns: List[str], checked: bool = True) -> bool:
    for pat in label_patterns:
        rx = re.compile(pat, re.IGNORECASE)
        lbl = page.locator("label, span, td, div").filter(has_text=rx)
        for i in range(min(lbl.count(), 8)):
            container = lbl.nth(i).locator("xpath=ancestor-or-self::*[self::tr or self::div][1]")
            cb = container.locator("input[type='checkbox']")
            if cb.count() > 0:
                if checked and not cb.first.is_checked():
                    cb.first.check(force=True)
                elif not checked and cb.first.is_checked():
                    cb.first.uncheck(force=True)
                return True
    return False


class IntelbrasW5Driver(BaseCPEDriver):
    """Driver for Intelbras W5-1200GS / W5-1200G / W4-300F / RG1200 SPA UI (as shown in meeting)."""

    vendor_name = "intelbras"

    def matches(self, fp: CPEFingerprint) -> bool:
        haystack = f"{fp.title} {fp.html_snippet} {fp.model}".lower()
        return "intelbras" in haystack or "w5-1200" in haystack or "w4-300" in haystack

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        self._dismiss_prelogin_modals(page)

        # Check if this is an Intelbras Action RG1200 (green sidebar with "Configurações Avançadas" -> "TR069")
        if (
            "action rg" in f"{fp.title} {fp.html_snippet}".lower()
            or page.locator("text=Configurações Avançadas").count() > 0
        ):
            return self._configure_action_rg1200(page, fp, cfg, client_name)

        # Navigate directly to SPA hash route observed in meeting: /#/system/management/tr069
        target_url = f"{fp.base_url}/#/system/management/tr069"
        page.goto(target_url, wait_until="domcontentloaded")
        self._dismiss_prelogin_modals(page)
        try:
            page.locator("#tr069, #acs-url, #tr069-managed-btn-dismiss").first.wait_for(
                state="visible", timeout=10000
            )
            self._dismiss_prelogin_modals(page)
        except Exception:
            page.wait_for_timeout(1500)

        if "tr-069" not in (page.locator("body").inner_text() or "").lower():
            # Try clicking menu -> Sistema -> Gerenciamento -> TR-069
            for nav_txt in ("Sistema", "Gerenciamento", "TR-069"):
                el = page.locator(f"a:has-text('{nav_txt}'), button:has-text('{nav_txt}'), span:has-text('{nav_txt}')").first
                if el.count() > 0 and el.is_visible():
                    el.click()
                    page.wait_for_timeout(700)

        body_txt = page.locator("body").inner_text() or ""
        m_model = re.search(r"(W5-1200\w*|W4-300\w*|RG\s*1200\w*|AX\d+)", body_txt, re.I)
        detected_model = m_model.group(1) if m_model else (fp.model or "Intelbras")

        if "url acs" not in body_txt.lower() and "tr-069" not in body_txt.lower():
            shot = capture_screenshot(page, cfg, client_name, "intelbras_nav_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="TR-069 page not found on Intelbras UI",
                screenshot_path=shot,
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=detected_model,
                message="Dry-run: Intelbras TR-069 form located",
            )

        # Enable TR-069 (click visible label if #tr069 is unchecked so Angular expands fields)
        cb_tr069 = page.locator("#tr069")
        if cb_tr069.count() > 0:
            if not cb_tr069.is_checked():
                page.get_by_text("Habilitar TR-069", exact=False).first.click()
                page.wait_for_timeout(500)
        else:
            _ensure_checkbox_by_label(page, [r"Habilitar\s+TR-069", r"TR-069"], True)
            page.wait_for_timeout(500)

        # Fill ACS URL, username, password
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"URL\s+ACS", r"ACS\s+URL"],
            ["#acs-url", "input[name='acs-url']", "input[formcontrolname*='acsUrl' i]"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Nome\s+de\s+usuário\s+do\s+ACS", r"Usu[áa]rio\s+(?:do\s+)?ACS"],
            ["#acs-username", "input[name='acs-username']", "input[formcontrolname*='acsUser' i]"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+do\s+ACS"],
            ["#acs-pass", "input[name='acs-pass']", "input[formcontrolname*='acsPass' i]"],
            cfg.tr069_acs_password,
        )

        # Enable Periodic Inform = 120s
        cb_inform = page.locator("#tr069-inform")
        if cb_inform.count() > 0:
            if not cb_inform.is_checked():
                page.get_by_text("Habilitar Notificação Programada", exact=False).first.click()
                page.wait_for_timeout(400)
        else:
            _ensure_checkbox_by_label(
                page, [r"Habilitar\s+Notifica[çc][ãa]o\s+Programada", r"Periodic\s+Inform"], True
            )
            page.wait_for_timeout(400)
        _fill_by_label_or_selectors(
            page,
            [r"Intervalo\s+de\s+notifica[çc][ãa]o\s+programada", r"Inform\s+Interval"],
            ["#acs-interval", "input[name='acs-interval']", "input[formcontrolname*='informInterval' i]"],
            str(cfg.tr069_inform_interval),
        )

        # Enable Connection Request (credentials from .env, port 7547, path /tr069)
        cb_conn = page.locator("#tr069-conn")
        if cb_conn.count() > 0:
            if not cb_conn.is_checked():
                page.get_by_text("Solicitar conexão", exact=False).first.click()
                page.wait_for_timeout(400)
        else:
            _ensure_checkbox_by_label(page, [r"Solicitar\s+conex[ãa]o", r"Connection\s+Request"], True)
            page.wait_for_timeout(400)
        _fill_by_label_or_selectors(
            page,
            [r"Usu[áa]rio\s+da\s+solicita[çc][ãa]o\s+de\s+conex[ãa]o"],
            ["#conn-user", "input[name='conn-user']", "input[formcontrolname*='connectionRequestUser' i]"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+da\s+solicita[çc][ãa]o\s+de\s+conex[ãa]o"],
            ["#conn-pass", "input[name='conn-pass']", "input[formcontrolname*='connectionRequestPass' i]"],
            cfg.tr069_connreq_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Porta\s+da\s+solicita[çc][ãa]o\s+de\s+conex[ãa]o"],
            ["#conn-port", "input[name='conn-port']"],
            "7547",
        )
        _fill_by_label_or_selectors(
            page,
            [r"Endere[çc]o\s+da\s+solicita[çc][ãa]o\s+de\s+conex[ãa]o"],
            ["#conn-path", "input[name='conn-path']"],
            "/tr069",
        )

        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "intelbras_url_field_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="Could not locate ACS URL field in Intelbras UI",
                screenshot_path=shot,
            )

        save_btn = page.locator("#button-save-management, button:has-text('Salvar'), button:has-text('Aplicar')").first
        save_btn.scroll_into_view_if_needed()

        api_saved = {"ok": False}

        def _track_tr069_save(res) -> None:
            if "tr069" in res.url.lower() and res.request.method in ("POST", "PUT", "PATCH"):
                if res.status in (200, 201, 204):
                    api_saved["ok"] = True

        page.on("response", _track_tr069_save)
        try:
            save_btn.click()
            page.wait_for_timeout(1000)

            # Intelbras W5-1200GS opens a confirmation modal (<div id="btn-yes">Sim, quero salvar</div>) before PUT /api/v1/tr069_config/0
            confirm_btn = page.locator("#btn-yes, .dismiss-button-yes").first
            if confirm_btn.count() == 0:
                confirm_btn = page.get_by_text("Sim, quero salvar", exact=False).first
            if confirm_btn.count() > 0 and confirm_btn.is_visible():
                confirm_btn.click()
                page.wait_for_timeout(3500)
            else:
                page.wait_for_timeout(2000)
        finally:
            try:
                page.remove_listener("response", _track_tr069_save)
            except Exception:
                pass

        # If the confirmation dialog triggered session expiry (expected on Intelbras), api_saved["ok"] confirms router accepted it
        if not api_saved["ok"]:
            # Fallback check: force real reload if session is still alive
            try:
                page.reload(wait_until="domcontentloaded")
                page.wait_for_timeout(1500)
                if page.locator("#tr069").count() > 0 and page.locator("#tr069").is_checked():
                    api_saved["ok"] = True
            except Exception:
                pass

        if not api_saved["ok"]:
            shot = capture_screenshot(page, cfg, client_name, "intelbras_save_not_persisted")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="Intelbras Salvar clicked, but /api/v1/tr069_config save did not confirm",
                screenshot_path=shot,
            )

        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message="Intelbras TR-069 parameters applied",
        )

    def _configure_action_rg1200(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        """Configure Intelbras Action RG1200 (Configurações Avançadas -> TR069 modal)."""
        adv = page.locator("a:has-text('Configurações Avançadas'):visible, li:has-text('Configurações Avançadas'):visible, span:has-text('Configurações Avançadas'):visible").first
        if adv.count() == 0:
            adv = page.get_by_text("Configurações Avançadas", exact=False).first
        if adv.count() > 0 and adv.is_visible():
            adv.click()
            page.wait_for_timeout(1500)

        # Find VISIBLE TR069 tile (some firmwares keep a hidden DOM copy when another tab is active or lack TR069)
        tr_tile = page.locator(".function-title:visible, div:visible, span:visible, a:visible").filter(
            has_text=re.compile(r"^\s*TR-?069\s*$", re.IGNORECASE)
        ).first
        if tr_tile.count() == 0:
            # Retry clicking Configurações Avançadas once in case sidebar transition lagged
            if adv.count() > 0 and adv.is_visible():
                adv.click()
                page.wait_for_timeout(1500)
            tr_tile = page.locator(".function-title:visible, div:visible, span:visible, a:visible").filter(
                has_text=re.compile(r"^\s*TR-?069\s*$", re.IGNORECASE)
            ).first

        if tr_tile.count() == 0:
            # Firmware without visible TR069 tile under Configurações Avançadas does not support TR-069
            return CPEConfigResult(
                success=False,
                status_code="SEM_TR069",
                model="Intelbras Action RG1200",
                message="TR069 tile absent/hidden in Configurações Avançadas (model/firmware lacks TR-069)",
            )

        tr_tile.scroll_into_view_if_needed()
        tr_tile.click()
        page.wait_for_timeout(1200)

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model="Intelbras Action RG1200",
                message="Dry-run: Action RG1200 TR069 modal located",
            )

        # Toggle switches on RG1200 (Intelbras/Tenda switch widgets sit beside the label as div/span/label/input)
        def _click_rg1200_switch(lbl_pat: str) -> None:
            _ensure_checkbox_by_label(page, [lbl_pat], True)
            clicked = page.evaluate(
                """(pat) => {
                    const rx = new RegExp(pat, 'i');
                    const nodes = Array.from(document.querySelectorAll('label, span, div, td'));
                    for (const el of nodes) {
                        if (el.offsetParent === null) continue;
                        const txt = (el.innerText || '').trim();
                        if (!txt || txt.length > 60 || !rx.test(txt)) continue;
                        const row = el.closest('tr, .control-group, .form-group, .controls, .row, div');
                        if (!row) continue;
                        // 1. Explicit switch/toggle/checkbox classes
                        let sw = row.querySelector(
                            "div[class*='switch'], span[class*='switch'], label[class*='switch'], " +
                            "div[class*='toggle'], span[class*='toggle'], .btn-off, .switch-off, " +
                            "div[id*='En' i], span[id*='En' i], input[type='checkbox']"
                        );
                        // 2. Fallback: visible sibling interactive element in the same form row
                        if (!sw && el.nextElementSibling) {
                            const sib = el.nextElementSibling;
                            sw = sib.querySelector("div, span, label, input") || sib;
                        }
                        if (sw) {
                            const cls = (sw.className || '').toLowerCase();
                            if (sw.type === 'checkbox' && sw.checked) return false;
                            if ((cls.includes('btn-on') || cls.includes('switch-on') || cls.includes('active')) && !cls.includes('off')) return false;
                            sw.click();
                            return true;
                        }
                    }
                    return false;
                }""",
                lbl_pat,
            )
            if clicked:
                page.wait_for_timeout(600)

        # Click Ativar TR069 if URL input is not yet visible
        if page.locator("input[id*='url' i]:visible, input[name*='url' i]:visible, input[type='text']:visible").count() == 0:
            _click_rg1200_switch(r"Ativar\s+TR-?069")
        _click_rg1200_switch(r"Ativar\s+notifica[çc][ãa]o\s+programada")
        _click_rg1200_switch(r"solicitar\s+conex[ãa]o")

        ok_url = _fill_by_label_or_selectors(
            page,
            [r"^URL$", r"ACS\s+URL", r"URL\s+(?:do\s+)?ACS"],
            ["input[id*='url' i]:visible", "input[name*='url' i]:visible"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Nome\s+de\s+usu[áa]rio\s+do\s+ACS"],
            ["input[id*='acsUser' i]:visible", "input[name*='acsUser' i]:visible"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+do\s+ACS"],
            ["input[id*='acsPass' i]:visible", "input[name*='acsPass' i]:visible"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Intervalo\s+de\s+notifica[çc][ãa]o\s+programada"],
            ["input[id*='interval' i]:visible", "input[name*='interval' i]:visible"],
            str(cfg.tr069_inform_interval),
        )
        _fill_by_label_or_selectors(
            page,
            [r"Nome\s+de\s+usu[áa]rio\s+da\s+solicita[çc][ãa]o"],
            ["input[id*='connUser' i]:visible", "input[id*='conReqUser' i]:visible"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+da\s+solicita[çc][ãa]o"],
            ["input[id*='connPass' i]:visible", "input[id*='conReqPass' i]:visible"],
            cfg.tr069_connreq_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"^Porta$"],
            ["input[id*='port' i]:visible", "input[name*='port' i]:visible"],
            "7547",
        )

        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "rg1200_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model="Intelbras Action RG1200",
                message="Could not locate URL field in Action RG1200 TR069 modal",
                screenshot_path=shot,
            )

        save_btn = page.locator("button:has-text('Salvar'):visible, input[value='Salvar']:visible, .btn:has-text('Salvar'):visible").first
        if save_btn.count() == 0:
            shot = capture_screenshot(page, cfg, client_name, "rg1200_save_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model="Intelbras Action RG1200",
                message="Save button not found in Action RG1200 TR069 modal",
                screenshot_path=shot,
            )
        save_btn.scroll_into_view_if_needed()
        save_btn.click()
        page.wait_for_timeout(2500)
        return CPEConfigResult(
            success=True,
            status_code="OK",
            model="Intelbras Action RG1200",
            message="Intelbras Action RG1200 TR-069 parameters applied",
        )


class ZTEF670Driver(BaseCPEDriver):
    """Driver for Multilaser / ZTE ONTs (F670L, F6600P, F673A) with optional DOM Service Type unlock."""

    vendor_name = "zte"

    def matches(self, fp: CPEFingerprint) -> bool:
        haystack = f"{fp.title} {fp.html_snippet} {fp.model}".lower()
        return any(k in haystack for k in ("f670", "f6600", "f673", "zte", "multilaser"))

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        # Step A: If ONT WAN Service Type is locked and AUTO_UNLOCK_ONT_DOM is enabled, inspect & add TR069
        if cfg.auto_unlock_ont_dom:
            for wan_nav in ("Internet", "Rede", "Network", "WAN"):
                el = page.locator(f"a:has-text('{wan_nav}'), li:has-text('{wan_nav}')").first
                if el.count() > 0 and el.is_visible():
                    el.click()
                    page.wait_for_timeout(900)
                    if ensure_tr069_service_type(page):
                        if not cfg.dry_run:
                            apply_btn = page.locator(
                                "input[value*='Aplicar' i], button:has-text('Aplicar'), "
                                "input[value*='Apply' i], button:has-text('Apply'), "
                                "button:has-text('Salvar')"
                            ).first
                            if apply_btn.count() > 0:
                                apply_btn.click()
                                page.wait_for_timeout(1500)
                        break

        # Step B: Navigate to Administration -> TR-069
        for nav_txt in ("Administração", "Administration", "Gerenciamento", "Management", "TR-069", "TR069"):
            el = page.locator(f"a:has-text('{nav_txt}'), li:has-text('{nav_txt}'), span:has-text('{nav_txt}')").first
            if el.count() > 0 and el.is_visible():
                el.click()
                page.wait_for_timeout(800)

        body = page.locator("body").inner_text() or ""
        detected_model = fp.model or "ZTE/Multilaser ONT"
        if "acs" not in body.lower() and "tr069" not in body.lower() and "tr-069" not in body.lower():
            shot = capture_screenshot(page, cfg, client_name, "zte_nav_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="TR-069 tab not found on ZTE/Multilaser UI",
                screenshot_path=shot,
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=detected_model,
                message="Dry-run: ZTE/Multilaser TR-069 form located",
            )

        _ensure_checkbox_by_label(page, [r"Habilitar", r"Enable", r"TR-?069", r"Inform"], True)
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"URL\s+do\s+ACS", r"ACS\s+URL", r"URL\s+ACS"],
            ["input[id*='AcsUrl' i]", "input[name*='AcsUrl' i]", "input[id*='Url' i]"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Usu[áa]rio\s+(?:do\s+)?ACS", r"ACS\s+Username"],
            ["input[id*='AcsUser' i]", "input[name*='AcsUser' i]"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+(?:do\s+)?ACS", r"ACS\s+Password"],
            ["input[id*='AcsPass' i]", "input[name*='AcsPass' i]"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Intervalo\s+(?:de\s+)?(?:Informa[çc][ãa]o|Inform)", r"Periodic\s+Inform\s+Interval"],
            ["input[id*='InformInterval' i]", "input[name*='InformInterval' i]"],
            str(cfg.tr069_inform_interval),
        )
        _fill_by_label_or_selectors(
            page,
            [r"Usu[áa]rio\s+(?:de\s+)?Solicita[çc][ãa]o", r"Connection\s+Request\s+Username"],
            ["input[id*='ConnReqUser' i]", "input[name*='ConnReqUser' i]"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+(?:de\s+)?Solicita[çc][ãa]o", r"Connection\s+Request\s+Password"],
            ["input[id*='ConnReqPass' i]", "input[name*='ConnReqPass' i]"],
            cfg.tr069_connreq_password,
        )

        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "zte_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="Could not locate ACS URL field on ZTE/Multilaser UI",
                screenshot_path=shot,
            )

        save_btn = page.locator(
            "input[value*='Aplicar' i], button:has-text('Aplicar'), button:has-text('Salvar'), input[value*='Apply' i]"
        ).first
        save_btn.click()
        page.wait_for_timeout(2500)

        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message="ZTE/Multilaser TR-069 parameters applied",
        )


class TPLinkTR069Driver(BaseCPEDriver):
    """Driver for TP-Link & Mercusys ISP/TR-069 models (XC220-G3, EC220-G5, EX220, Archer C20/C21/AX12, AC10/AC12G)."""

    vendor_name = "tp-link"

    def matches(self, fp: CPEFingerprint) -> bool:
        haystack = f"{fp.title} {fp.html_snippet} {fp.model}".lower()
        return any(
            k in haystack
            for k in (
                "tp-link",
                "tplink",
                "mercusys",
                "xc220",
                "ec220",
                "ex220",
                "archer",
                "ac10",
                "ac12g",
                "confiável e inteligente",
                "pc-login-password",
                "local-login-forget-pwd",
            )
        )

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        # Navigate Advanced -> System Tools -> CWMP Settings (PT-BR: Avançado -> Ferramentas de/do Sistema -> Configurações CWMP)
        nav_groups = [
            ("Avançado", "Advanced"),
            ("Ferramentas de Sistema", "Ferramentas do Sistema", "System Tools", "Sistema", "System"),
            ("Configurações CWMP", "CWMP Settings", "CWMP", "TR-069", "TR069"),
        ]
        for group in nav_groups:
            for nav_txt in group:
                el = page.locator(
                    f"a:has-text('{nav_txt}'):visible, span:has-text('{nav_txt}'):visible, li:has-text('{nav_txt}'):visible"
                ).first
                if el.count() > 0:
                    try:
                        el.scroll_into_view_if_needed()
                        el.click()
                        page.wait_for_timeout(900)
                        break
                    except Exception:
                        continue

        body = page.locator("body").inner_text() or ""
        m_model = re.search(r"(XC\d+[\w-]*|EC\d+[\w-]*|EX\d+[\w-]*|Archer\s+\w+|AC10\w*|AC12G\w*)", body, re.I)
        detected_model = m_model.group(1) if m_model else (fp.model or "TP-Link/Mercusys")

        if "cwmp" not in body.lower() and "acs url" not in body.lower() and "tr-069" not in body.lower():
            shot = capture_screenshot(page, cfg, client_name, "tplink_cwmp_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="CWMP/TR-069 settings menu not found on TP-Link/Mercusys UI",
                screenshot_path=shot,
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=detected_model,
                message="Dry-run: TP-Link CWMP form located",
            )

        # Enable CWMP + Periodic Inform checkboxes/toggles (supports native + TP-Link custom spans/labels)
        _ensure_checkbox_by_label(
            page,
            [r"CWMP", r"Habilitar\s+CWMP", r"Periodic\s+Inform", r"Informa[çc][ãa]o\s+Peri[óo]dica", r"Notifica[çc][ãa]o\s+Peri[óo]dica"],
            True,
        )
        page.evaluate(
            """() => {
                for (const lbl of document.querySelectorAll('label.checkbox-label, span.icon, .tp-checkbox-label')) {
                    const rowTxt = (lbl.closest('tr, div, li')?.innerText || '').toLowerCase();
                    if (rowTxt.includes('cwmp') || rowTxt.includes('inform') || rowTxt.includes('periódica') || rowTxt.includes('periodica')) {
                        const cb = lbl.closest('div, tr, li')?.querySelector("input[type='checkbox']");
                        if (cb && !cb.checked) lbl.click();
                    }
                }
            }"""
        )
        page.wait_for_timeout(400)

        _fill_by_label_or_selectors(
            page,
            [r"Intervalo.*Inform", r"Intervalo.*Notifica", r"Inform\s+Interval"],
            ["input[id*='informInterval' i]:visible", "input[name*='informInterval' i]:visible"],
            str(cfg.tr069_inform_interval),
        )
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"ACS\s+URL", r"URL\s+do\s+ACS", r"URL\s+ACS"],
            ["input[id*='acsUrl' i]:visible", "input[name*='acsUrl' i]:visible", "input[id*='url' i]:visible"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"ACS\s+Username", r"Nome\s+de\s+Usu[áa]rio\s+(?:do\s+)?ACS", r"Usu[áa]rio\s+(?:do\s+)?ACS"],
            ["input[id*='acsUser' i]:visible", "input[name*='acsUser' i]:visible"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"ACS\s+Password", r"Senha\s+(?:do\s+)?ACS"],
            ["input[id*='acsPwd' i]:visible", "input[id*='acsPass' i]:visible", "input[name*='acsPwd' i]:visible"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Connection\s+Request\s+Username", r"Usu[áa]rio\s+(?:de|da)\s+(?:Requisi|Solicita)[çc][ãa]o"],
            ["input[id*='conReqUser' i]:visible", "input[id*='connReqUser' i]:visible"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Connection\s+Request\s+Password", r"Senha\s+(?:de|da)\s+(?:Requisi|Solicita)[çc][ãa]o"],
            ["input[id*='conReqPwd' i]:visible", "input[id*='conReqPass' i]:visible", "input[id*='connReqPass' i]:visible"],
            cfg.tr069_connreq_password,
        )

        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "tplink_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="Could not locate ACS URL field on TP-Link/Mercusys CWMP page",
                screenshot_path=shot,
            )

        save_btn = page.locator(
            "button:has-text('Salvar'):visible, a:has-text('Salvar'):visible, "
            "button:has-text('Save'):visible, a:has-text('Save'):visible, "
            "input[value='Salvar']:visible, input[value='Save']:visible"
        ).first
        save_btn.scroll_into_view_if_needed()
        save_btn.click()
        page.wait_for_timeout(2500)

        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message="TP-Link/Mercusys CWMP/TR-069 parameters applied",
        )


KNOWN_DRIVERS: List[BaseCPEDriver] = [
    IntelbrasW5Driver(),
    ZTEF670Driver(),
    TPLinkTR069Driver(),
]

