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

        # Check if this is an Intelbras Action RG1200 / Reasy UI (green sidebar with "Configurações Avançadas" -> "TR069")
        if (
            "action rg" in f"{fp.title} {fp.html_snippet}".lower()
            or "reasy-ui.css" in fp.html_snippet.lower()
            or page.locator("text=Configurações Avançadas").count() > 0
        ):
            return self._configure_action_rg1200(page, fp, cfg, client_name)

        # Variant A: HashRouter Intelbras W5-1200G/GS/F / Twibi Force (#/system/management/tr069)
        # Note: #tr069 checkbox input can be visually styled/hidden while checked=False collapses #acs-url,
        # so NEVER require :visible on #tr069 and NEVER trigger a full page reload that wipes in-memory tokens!
        if "#/" in (page.url or "") or page.locator("#menu-system").count() == 0:
            page.evaluate("() => { window.location.hash = '#/system/management/tr069'; }")
            self._dismiss_prelogin_modals(page)
            try:
                page.locator("#tr069, #acs-url, text=Habilitar TR-069").first.wait_for(
                    state="attached", timeout=5000
                )
                page.wait_for_timeout(600)
                self._dismiss_prelogin_modals(page)
            except Exception:
                pass

        # Variant B: BrowserRouter Intelbras React SPA (if hash change didn't attach #tr069)
        if page.locator("#tr069, #acs-url").count() == 0 and page.locator("#menu-button, #menu-system, #menu-dashboards").count() > 0:
            try:
                if page.locator("#menu-system:visible").count() == 0:
                    mb = page.locator("#menu-button:visible").first
                    if mb.count() > 0:
                        mb.click()
                        page.wait_for_timeout(700)
                ms = page.locator("#menu-system:visible").first
                if ms.count() > 0:
                    ms.click()
                    page.wait_for_timeout(700)
                mm = page.locator("#menu-system-management:visible").first
                if mm.count() > 0:
                    mm.scroll_into_view_if_needed()
                    mm.click()
                    page.wait_for_timeout(1200)
                if page.locator("#tr069, #acs-url").count() == 0:
                    tr_tab = page.get_by_text("TR-069", exact=True).first
                    if tr_tab.count() > 0 and tr_tab.is_visible():
                        tr_tab.click()
                        page.wait_for_timeout(1200)
                self._dismiss_prelogin_modals(page)
                page.locator("#tr069, #acs-url").first.wait_for(state="attached", timeout=5000)
            except Exception:
                pass

        if page.locator("#tr069, #acs-url").count() == 0 and page.locator("input[type='password']:visible").count() == 0:
            target_url = f"{fp.base_url}/#/system/management/tr069"
            page.goto(target_url, wait_until="domcontentloaded")
            self._dismiss_prelogin_modals(page)
            try:
                page.locator("#tr069, #acs-url").first.wait_for(state="attached", timeout=6000)
            except Exception:
                page.wait_for_timeout(1200)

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

        # On Intelbras Angular UI, Save button stays disabled if all TR-069 fields ALREADY match target values.
        # In FORCE HARD mode (FORCE_NUDGE_INTELBRAS=1), nudge interval 120 <-> 119 to force a real PUT + cwmpd restart!
        if save_btn.is_disabled():
            cur_url = ""
            if page.locator("#acs-url").count() > 0:
                try:
                    cur_url = (page.locator("#acs-url").input_value() or "").strip()
                except Exception:
                    pass
            tr_on = page.locator("#tr069").count() > 0 and page.locator("#tr069").is_checked()
            if tr_on and cfg.acs_tr069_url.lower() in cur_url.lower():
                import os as _os
                if _os.getenv("FORCE_NUDGE_INTELBRAS") == "1" and page.locator("#acs-interval:visible").count() > 0:
                    try:
                        cur_iv = (page.locator("#acs-interval").input_value() or "").strip()
                        nudge_iv = "119" if cur_iv == str(cfg.tr069_inform_interval) else str(cfg.tr069_inform_interval)
                        page.locator("#acs-interval").fill(nudge_iv)
                        page.wait_for_timeout(400)
                    except Exception:
                        pass
                if save_btn.is_disabled():
                    return CPEConfigResult(
                        success=True,
                        status_code="OK",
                        model=detected_model,
                        message="Intelbras TR-069 already configured with target ACS URL",
                    )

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
        """Configure Intelbras Action RG1200 (Configurações Avançadas -> #adv_tr069 -> tr069_config.html iframe)."""
        try:
            page.locator(
                "a:has-text('Configurações Avançadas'):visible, li:has-text('Configurações Avançadas'):visible, "
                "span:has-text('Configurações Avançadas'):visible, a:has-text('Avançado'):visible"
            ).first.wait_for(state="visible", timeout=5000)
        except Exception:
            page.wait_for_timeout(1200)
        adv = page.locator("a:has-text('Configurações Avançadas'):visible, li:has-text('Configurações Avançadas'):visible, span:has-text('Configurações Avançadas'):visible").first
        if adv.count() == 0:
            adv = page.get_by_text("Configurações Avançadas", exact=False).first
        if adv.count() > 0 and adv.is_visible():
            adv.click()
            page.wait_for_timeout(1500)

        # Prefer explicit #adv_tr069 tile, falling back to visible TR069 label
        tr_tile = page.locator("#adv_tr069:visible").first
        if tr_tile.count() == 0:
            tr_tile = page.locator(".function-title:visible, div:visible, span:visible, a:visible").filter(
                has_text=re.compile(r"^\s*TR-?069\s*$", re.IGNORECASE)
            ).first
        if tr_tile.count() == 0:
            if adv.count() > 0 and adv.is_visible():
                adv.click()
                page.wait_for_timeout(1500)
            tr_tile = page.locator("#adv_tr069:visible").first
            if tr_tile.count() == 0:
                tr_tile = page.locator(".function-title:visible, div:visible, span:visible, a:visible").filter(
                    has_text=re.compile(r"^\s*TR-?069\s*$", re.IGNORECASE)
                ).first

        if tr_tile.count() == 0:
            return CPEConfigResult(
                success=False,
                status_code="SEM_TR069",
                model="Intelbras Action RG1200",
                message="TR069 tile absent/hidden in Configurações Avançadas (model/firmware lacks TR-069)",
            )

        tr_tile.scroll_into_view_if_needed()
        tr_tile.click()
        page.wait_for_timeout(1500)

        # Action RG1200 loads the TR-069 form inside an iframe (tr069_config.html)
        target_frame = None
        for _ in range(10):
            for f in page.frames:
                if "tr069" in (f.url or "").lower():
                    target_frame = f
                    break
            if target_frame is not None:
                break
            page.wait_for_timeout(300)
        if target_frame is None and len(page.frames) > 1:
            target_frame = page.frames[-1]

        ctx = target_frame if target_frame is not None else page

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model="Intelbras Action RG1200",
                message="Dry-run: Action RG1200 TR069 iframe located",
            )

        # Helper to turn on Action RG1200 div switches (#tr069En, #noticeEn, #connectEn: class btn-off -> btn-on)
        def _turn_on_switch(sel_id: str) -> None:
            sw = ctx.locator(f"#{sel_id}")
            if sw.count() > 0:
                cls = (sw.first.get_attribute("class") or "").lower()
                if "btn-off" in cls or "off" in cls:
                    sw.first.click()
                    page.wait_for_timeout(600)

        _turn_on_switch("tr069En")
        _turn_on_switch("noticeEn")
        _turn_on_switch("connectEn")

        # Fill exact Action RG1200 iframe inputs
        def _fill_ctx(selectors: List[str], value: str) -> bool:
            for sel in selectors:
                loc = ctx.locator(sel)
                if loc.count() > 0 and loc.first.is_visible():
                    loc.first.fill(value)
                    return True
            return False

        ok_url = _fill_ctx(["#tr069Addr", "input[name='tr069Addr']", "input[id*='url' i]:visible"], cfg.acs_tr069_url)
        _fill_ctx(["#plateUser", "input[name='plateUser']", "input[id*='acsUser' i]:visible"], cfg.tr069_acs_username)
        _fill_ctx(["#platePassword", "input[name='platePassword']", "input[id*='acsPass' i]:visible"], cfg.tr069_acs_password)
        _fill_ctx(["#noticeTime", "input[name='noticeTime']", "input[id*='interval' i]:visible"], str(cfg.tr069_inform_interval))
        _fill_ctx(["#terminalUser", "input[name='terminalUser']", "input[id*='connUser' i]:visible"], cfg.tr069_connreq_username)
        _fill_ctx(["#terminalPwd", "input[name='terminalPwd']", "input[id*='connPass' i]:visible"], cfg.tr069_connreq_password)
        _fill_ctx(["#port", "input[name='port']", "input[id*='port' i]:visible"], "7547")

        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "rg1200_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model="Intelbras Action RG1200",
                message="Could not locate #tr069Addr URL field in Action RG1200 TR069 iframe",
                screenshot_path=shot,
            )

        save_btn = ctx.locator(
            "#submit:visible, input[id='submit']:visible, button:has-text('Salvar'):visible, input[value='Salvar']:visible"
        ).first
        if save_btn.count() == 0:
            shot = capture_screenshot(page, cfg, client_name, "rg1200_save_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model="Intelbras Action RG1200",
                message="Save button (#submit) not found in Action RG1200 TR069 iframe",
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

        body = page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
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
        # Wait past TP-Link/Mercusys post-login splash screen ("Confiável e inteligente")
        try:
            page.locator(
                "a:has-text('Avançado'):visible, span:has-text('Avançado'):visible, "
                "a:has-text('Advanced'):visible, span:has-text('Advanced'):visible, "
                "a:has-text('Ferramentas de Sistema'):visible"
            ).first.wait_for(state="visible", timeout=10000)
        except Exception:
            page.wait_for_timeout(2000)

        body = page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
        m_model = re.search(r"(XC\d+[\w-]*|EC\d+[\w-]*|EX\d+[\w-]*|Archer\s+\w+|AC10\w*|AC12G\w*)", f"{page.title()} {body}", re.I)
        detected_model = m_model.group(1) if m_model else (fp.model or "TP-Link/Mercusys")

        # Variant C: Classic TP-Link <frameset> UI (Archer C20 v5: bottomLeftFrame #menu_tools -> #menu_cwmp + mainFrame)
        left_frame = page.frame(name="bottomLeftFrame")
        main_frame = page.frame(name="mainFrame")
        if left_frame is None:
            for _ in range(8):
                page.wait_for_timeout(500)
                left_frame = page.frame(name="bottomLeftFrame")
                main_frame = page.frame(name="mainFrame")
                if left_frame is not None and main_frame is not None:
                    break
        if left_frame is not None and main_frame is not None:
            try:
                left_frame.locator("#menu_tools").first.wait_for(state="attached", timeout=6000)
                left_frame.locator("#menu_tools").first.click(force=True)
                page.wait_for_timeout(800)
                if left_frame.locator("#menu_cwmp").count() > 0:
                    left_frame.locator("#menu_cwmp").first.click(force=True)
                    page.wait_for_timeout(2000)
                if main_frame.locator("#acs_url").count() > 0:
                    if cfg.dry_run:
                        return CPEConfigResult(
                            success=True,
                            status_code="DRY_RUN_OK",
                            model="TP-Link Archer C20 v5",
                            message="Dry-run: TP-Link frameset CWMP form located",
                        )
                    for rid in ("cwmp_on", "inform_on"):
                        r = main_frame.locator(f"#{rid}").first
                        if r.count() > 0:
                            r.check(force=True)
                    if main_frame.locator("#inform_interval").count() > 0:
                        main_frame.locator("#inform_interval").first.fill(str(cfg.tr069_inform_interval))
                    main_frame.locator("#acs_url").first.fill(cfg.acs_tr069_url)
                    if main_frame.locator("#acs_user_name").count() > 0:
                        main_frame.locator("#acs_user_name").first.fill(cfg.tr069_acs_username)
                    if main_frame.locator("#acs_user_pwd").count() > 0:
                        main_frame.locator("#acs_user_pwd").first.fill(cfg.tr069_acs_password)
                    if main_frame.locator("#CR_Auth_en").count() > 0 and not main_frame.locator("#CR_Auth_en").first.is_checked():
                        main_frame.locator("#CR_Auth_en").first.check(force=True)
                    if main_frame.locator("#CR_name").count() > 0:
                        main_frame.locator("#CR_name").first.fill(cfg.tr069_connreq_username)
                    if main_frame.locator("#CR_pwd").count() > 0:
                        main_frame.locator("#CR_pwd").first.fill(cfg.tr069_connreq_password)
                    if main_frame.locator("#CR_path").count() > 0:
                        main_frame.locator("#CR_path").first.fill("/tr069")
                    if main_frame.locator("#CR_port").count() > 0:
                        main_frame.locator("#CR_port").first.fill("7547")
                    if main_frame.locator("#save").count() > 0:
                        main_frame.locator("#save").first.click(force=True)
                        page.wait_for_timeout(3000)
                    return CPEConfigResult(
                        success=True,
                        status_code="OK",
                        model="TP-Link Archer C20 v5",
                        message="TP-Link Archer C20 v5 (frameset CWMP) TR-069 parameters applied",
                    )
            except Exception as exc:
                logger.warning("TP-Link frameset CWMP attempt failed: %s", exc)

        # Variant A: Modern TP-Link / Mercusys hash-routed SPA (Archer C21, C20, Mercusys AC10 -> /#cwmp)
        if (
            "#" in (page.url or "")
            or page.locator(".widget-container").count() > 0
            or "modo operacional" in body.lower()
            or "mapa de rede" in body.lower()
        ):
            page.evaluate("() => { window.location.hash = '#cwmp'; }")
            try:
                page.locator("label.switch-label:visible, .widget-fieldlabel:visible").first.wait_for(
                    state="visible", timeout=6000
                )
            except Exception:
                page.goto(f"{fp.base_url}/#cwmp", wait_until="domcontentloaded")
                try:
                    page.locator("label.switch-label:visible, .widget-fieldlabel:visible").first.wait_for(
                        state="visible", timeout=6000
                    )
                except Exception:
                    page.wait_for_timeout(2000)

            if page.locator("label.switch-label:visible").count() > 0:
                if cfg.dry_run:
                    return CPEConfigResult(
                        success=True,
                        status_code="DRY_RUN_OK",
                        model=detected_model,
                        message="Dry-run: TP-Link/Mercusys #cwmp page located",
                    )

                # Turn on CWMP & Informe switches (label.switch-label inside .widget-container; strip trailing ':')
                def _enable_tplink_switch(label_rx: str) -> None:
                    containers = page.locator(".widget-container:visible")
                    rx = re.compile(label_rx, re.IGNORECASE)
                    for i in range(containers.count()):
                        wrap = containers.nth(i)
                        fl = wrap.locator(".widget-fieldlabel").first
                        if fl.count() == 0:
                            continue
                        txt = (fl.inner_text() or "").strip().rstrip(":").strip()
                        if not rx.search(txt):
                            continue
                        sw = wrap.locator("label.switch-label:visible").first
                        if sw.count() > 0:
                            cls = (sw.get_attribute("class") or "").lower()
                            if "checked" not in cls:
                                sw.click()
                                page.wait_for_timeout(1200)
                            return

                _enable_tplink_switch(r"^CWMP$")
                # Fallback: if CWMP form still collapsed, click the first visible switch-label on #cwmp
                if page.locator("input[type='text']:visible:not(.combobox-text)").count() == 0:
                    first_sw = page.locator("label.switch-label:visible").first
                    if first_sw.count() > 0:
                        first_sw.click()
                        page.wait_for_timeout(1200)
                _enable_tplink_switch(r"^Informe$|^Inform$")

                def _fill_widget(label_rx: str, value: str) -> bool:
                    containers = page.locator(".widget-container:visible")
                    rx = re.compile(label_rx, re.IGNORECASE)
                    for i in range(containers.count()):
                        wrap = containers.nth(i)
                        fl = wrap.locator(".widget-fieldlabel").first
                        if fl.count() == 0:
                            continue
                        txt = (fl.inner_text() or "").strip().rstrip(":").strip()
                        if not rx.search(txt):
                            continue
                        inp = wrap.locator(
                            "input[type='text']:visible:not(.combobox-text):not([readonly]), "
                            "input[type='password']:visible"
                        ).first
                        if inp.count() > 0:
                            inp.fill(value)
                            return True
                    return False

                _fill_widget(r"Informe\s+Peri[óo]dico|Periodic\s+Inform", str(cfg.tr069_inform_interval))
                ok_url = _fill_widget(r"URL\s+ACS|ACS\s+URL", cfg.acs_tr069_url)
                _fill_widget(r"Nome\s+de\s+Usu[áa]rio\s+ACS|ACS\s+Username", cfg.tr069_acs_username)
                _fill_widget(r"Senha\s+ACS|ACS\s+Password", cfg.tr069_acs_password)
                _fill_widget(r"^Nome\s+de\s+usu[áa]rio$|^Username$", cfg.tr069_connreq_username)
                _fill_widget(r"^Senha$|^Password$", cfg.tr069_connreq_password)
                _fill_widget(r"^Porta$|^Port$", "7547")

                if not ok_url:
                    shot = capture_screenshot(page, cfg, client_name, "tplink_spa_url_miss")
                    return CPEConfigResult(
                        success=False,
                        status_code="UNSUPPORTED_UI",
                        model=detected_model,
                        message="Could not locate URL ACS field on TP-Link/Mercusys #cwmp page",
                        screenshot_path=shot,
                    )

                save_btn = page.locator(
                    "a.button-button:has-text('SALVAR'):visible, a.button-button:has-text('Salvar'):visible, "
                    "a.button-button:has-text('SAVE'):visible, button:has-text('Salvar'):visible"
                ).first
                if save_btn.count() > 0:
                    save_btn.scroll_into_view_if_needed()
                    save_btn.click()
                    page.wait_for_timeout(3000)
                    return CPEConfigResult(
                        success=True,
                        status_code="OK",
                        model=detected_model,
                        message="TP-Link/Mercusys (#cwmp) TR-069 parameters applied",
                    )

        # Variant B: TP-Link Agile/ISP UI (EC220-G5, XC220-G3, EX220 -> Avançado -> Ferramentas de Sistema -> Configurações CWMP)
        # Note: Mercusys AC12G v1 (fw 2.0.3) lacks CWMP under Ferramentas de Sistema
        nav_groups = [
            ("Avançado", "Advanced"),
            ("Ferramentas de Sistema", "Ferramentas do Sistema", "System Tools", "Sistema", "System"),
            ("Configurações CWMP", "CWMP Settings", "CWMP", "TR-069", "TR069"),
        ]
        for group in nav_groups:
            for nav_txt in group:
                el = page.locator(
                    f"a:has-text('{nav_txt}'):visible, span:has-text('{nav_txt}'):visible"
                ).first
                if el.count() > 0:
                    try:
                        el.scroll_into_view_if_needed()
                        el.click()
                        page.wait_for_timeout(1800)
                        break
                    except Exception:
                        continue

        try:
            page.locator("#acs_url:visible, #cwmp_on:visible").first.wait_for(state="visible", timeout=4000)
        except Exception:
            pass

        body = page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
        if (
            any(m in f"{detected_model} {body}".lower() for m in ("ac12g", "ac10"))
            and "cwmp" not in body.lower()
            and "tr-069" not in body.lower()
        ):
            return CPEConfigResult(
                success=False,
                status_code="SEM_TR069",
                model="Mercusys AC12G" if "ac12g" in f"{detected_model} {body}".lower() else "Mercusys AC10",
                message="Mercusys retail firmware lacks CWMP/TR-069 menu",
            )
        if "cwmp" not in body.lower() and "acs" not in body.lower() and "tr-069" not in body.lower():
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

        # Exact TP-Link EC220-G5 / XC220-G3 controls (#cwmp_on, #inform_on, #acs_url, #t_save)
        for btn_id in ("cwmp_on", "inform_on"):
            b = page.locator(f"#{btn_id}:visible").first
            if b.count() > 0 and "select" not in (b.get_attribute("class") or "").lower():
                try:
                    b.scroll_into_view_if_needed()
                    b.click(force=True, timeout=6000)
                    page.wait_for_timeout(500)
                except Exception:
                    try:
                        page.evaluate(f"() => document.getElementById('{btn_id}')?.click()")
                        page.wait_for_timeout(500)
                    except Exception:
                        pass

        _ensure_checkbox_by_label(
            page,
            [r"CWMP", r"Habilitar\s+CWMP", r"Periodic\s+Inform", r"Informa[çc][ãa]o\s+Peri[óo]dica", r"Notifica[çc][ãa]o\s+Peri[óo]dica"],
            True,
        )

        _fill_by_label_or_selectors(
            page,
            [r"Intervalo.*Inform", r"Intervalo.*Notifica", r"Inform\s+Interval"],
            ["#inform_interval:visible", "input[id*='informInterval' i]:visible", "input[name*='informInterval' i]:visible"],
            str(cfg.tr069_inform_interval),
        )
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"URL\s+ACS", r"ACS\s+URL", r"URL\s+do\s+ACS"],
            ["#acs_url:visible", "input[id*='acsUrl' i]:visible", "input[name*='acsUrl' i]:visible", "input[id*='url' i]:visible"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Nome\s+de\s+Usu[áa]rio\s+(?:do\s+)?ACS", r"ACS\s+Username", r"Usu[áa]rio\s+(?:do\s+)?ACS"],
            ["#acs_user_name:visible", "input[id*='acsUser' i]:visible", "input[name*='acsUser' i]:visible"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+(?:do\s+)?ACS", r"ACS\s+Password"],
            ["#acs_user_pwd:visible", "input[id*='acsPwd' i]:visible", "input[id*='acsPass' i]:visible"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Connection\s+Request\s+Username", r"Usu[áa]rio\s+(?:de|da)\s+(?:Requisi|Solicita)[çc][ãa]o"],
            ["#CR_name:visible", "input[id*='conReqUser' i]:visible", "input[id*='connReqUser' i]:visible"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Connection\s+Request\s+Password", r"Senha\s+(?:de|da)\s+(?:Requisi|Solicita)[çc][ãa]o"],
            ["#CR_pwd:visible", "input[id*='conReqPwd' i]:visible", "input[id*='conReqPass' i]:visible"],
            cfg.tr069_connreq_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"^Porta:?$", r"^Port:?$"],
            ["#CR_port:visible", "input[id*='port' i]:visible"],
            "7547",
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
            "#t_save:visible, button:has-text('Salvar'):visible, a.button-button:has-text('Salvar'):visible, "
            "button:has-text('Save'):visible, input[value='Salvar']:visible, input[value='Save']:visible"
        ).first
        save_btn.scroll_into_view_if_needed()
        save_btn.click()
        page.wait_for_timeout(3000)

        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message="TP-Link/Mercusys CWMP/TR-069 parameters applied",
        )


class FiberHomeIntelbrasDriver(BaseCPEDriver):
    """Driver for FiberHome / Intelbras SR1041E & ONTs (Configuração avançada -> TR-069)."""

    vendor_name = "fiberhome"

    def matches(self, fp: CPEFingerprint) -> bool:
        haystack = f"{fp.title} {fp.html_snippet} {fp.model}".lower()
        return any(k in haystack for k in ("fiberhome", "faviconbz.ico", "login_placeholderselect", "sr1041"))

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        # Variant A: FiberHome SR1041E Element-UI SPA (#mIndex_advanceSetup -> Serviço WAN TR069+INTERNET -> TR-069 -> #cwmp_url)
        adv_btn = page.locator("#mIndex_advanceSetup:visible").first
        if adv_btn.count() > 0:
            try:
                adv_btn.hover()
                page.wait_for_timeout(400)
                adv_btn.click()
                page.wait_for_timeout(900)
                # FIRST bind WAN PPPoE Service Type to 'TR069 + INTERNET' (before #cwmp_save spinner)
                wan_mi = page.locator("li.el-menu-item:has-text('Serviço WAN')").first
                if wan_mi.count() > 0:
                    wan_mi.click(force=True)
                    page.wait_for_timeout(1600)
                    st = page.locator("#wanService_serviceType").first
                    if st.count() > 0 and "TR069" not in (st.input_value() or "").upper():
                        st.click(force=True)
                        page.wait_for_timeout(600)
                        opt_tr = page.locator(
                            ".el-select-dropdown__item:visible:has-text('TR069 + INTERNET'), "
                            ".el-select-dropdown__item:visible:has-text('TR069_INTERNET')"
                        ).first
                        if opt_tr.count() > 0:
                            opt_tr.click(force=True)
                            page.wait_for_timeout(500)
                            apply_btn = page.locator("button:visible:has-text('Aplicar')").first
                            if apply_btn.count() > 0:
                                apply_btn.click(force=True)
                                page.wait_for_timeout(4000)
                                logger.info("FiberHome SR1041E %s: Serviço WAN switched to TR069 + INTERNET", client_name)
                tr_item = page.locator("li.el-menu-item:has-text('TR-069')").first
                if tr_item.count() > 0:
                    tr_item.click(force=True)
                    page.wait_for_timeout(1800)
            except Exception:
                pass

        if page.locator("#cwmp_url:visible, #cwmp_save:visible").count() > 0:
            detected_model = fp.model or "FiberHome SR1041E"
            if cfg.dry_run:
                return CPEConfigResult(
                    success=True,
                    status_code="DRY_RUN_OK",
                    model=detected_model,
                    message="Dry-run: FiberHome SR1041E TR-069 form located",
                )

            # Enable #cwmp_tr069 Element-UI switch if unchecked
            tr_sw = page.locator("div.el-switch:has(#cwmp_tr069)").first
            if tr_sw.count() > 0 and "is-checked" not in (tr_sw.get_attribute("class") or ""):
                tr_sw.click()
                page.wait_for_timeout(600)

            page.locator("#cwmp_url:visible").first.fill(cfg.acs_tr069_url)
            if page.locator("#cwmp_userName:visible").count() > 0:
                page.locator("#cwmp_userName:visible").first.fill(cfg.tr069_acs_username)
            if page.locator("#cwmp_password:visible").count() > 0:
                page.locator("#cwmp_password:visible").first.fill(cfg.tr069_acs_password)

            # Enable Periodic Inform: Element-UI radio input[value='1'] (first Habilitado group, NOT STUN)
            inform_radio = page.locator("label.el-radio:has(input[value='1']):visible").first
            if inform_radio.count() > 0:
                try:
                    inform_radio.click()
                    page.wait_for_timeout(400)
                except Exception:
                    pass
            if page.locator("#cwmp_interval:visible").count() > 0:
                page.locator("#cwmp_interval:visible").first.fill(str(cfg.tr069_inform_interval))

            # Enable Connection Request switch (#cwmp_connect) and fill exact SR1041E IDs
            conn_sw = page.locator("div.el-switch:has(#cwmp_connect)").first
            if conn_sw.count() > 0 and "is-checked" not in (conn_sw.get_attribute("class") or ""):
                conn_sw.click()
                page.wait_for_timeout(700)
            if page.locator("#cwmp_name1:visible").count() > 0:
                page.locator("#cwmp_name1:visible").first.fill(cfg.tr069_connreq_username)
            if page.locator("#cwmp_password1:visible").count() > 0:
                page.locator("#cwmp_password1:visible").first.fill(cfg.tr069_connreq_password)
            if page.locator("#cwmp_path:visible").count() > 0:
                page.locator("#cwmp_path:visible").first.fill("/tr069")
            if page.locator("#cwmp_port:visible").count() > 0:
                page.locator("#cwmp_port:visible").first.fill("7547")

            # Verify #cwmp_url was not overwritten before saving
            page.locator("#cwmp_url:visible").first.fill(cfg.acs_tr069_url)

            save_btn = page.locator("#cwmp_save:visible").first
            save_btn.scroll_into_view_if_needed()
            save_btn.click()
            page.wait_for_timeout(3000)

            # CRITICAL for FiberHome SR1041E: bind WAN PPPoE Service Type to 'TR069 + INTERNET'
            # Without TR069 on Serviço WAN (when it is only 'INTERNET'), the CPE never sends CWMP Informs!
            try:
                wan_mi = page.locator("li.el-menu-item:has-text('Serviço WAN'):visible").first
                if wan_mi.count() == 0:
                    adv_btn2 = page.locator("#mIndex_advanceSetup:visible").first
                    if adv_btn2.count() > 0:
                        adv_btn2.click(force=True)
                        page.wait_for_timeout(700)
                wan_mi = page.locator("li.el-menu-item:has-text('Serviço WAN')").first
                if wan_mi.count() > 0:
                    wan_mi.click(force=True)
                    page.wait_for_timeout(1500)
                    st = page.locator("#wanService_serviceType").first
                    if st.count() > 0:
                        cur_st = (st.input_value() or "").upper()
                        if "TR069" not in cur_st:
                            st.click(force=True)
                            page.wait_for_timeout(600)
                            opt_tr = page.locator(
                                ".el-select-dropdown__item:visible:has-text('TR069 + INTERNET'), "
                                ".el-select-dropdown__item:visible:has-text('TR069_INTERNET')"
                            ).first
                            if opt_tr.count() > 0:
                                opt_tr.click(force=True)
                                page.wait_for_timeout(500)
                                apply_btn = page.locator("button:visible:has-text('Aplicar')").first
                                if apply_btn.count() > 0:
                                    apply_btn.click(force=True)
                                    page.wait_for_timeout(3500)
                                    logger.info("FiberHome SR1041E %s: Serviço WAN switched to TR069 + INTERNET", client_name)
            except Exception as exc:
                logger.warning("FiberHome SR1041E Serviço WAN TR069+INTERNET step skipped: %s", exc)

            return CPEConfigResult(
                success=True,
                status_code="OK",
                model=detected_model,
                message="FiberHome SR1041E TR-069 + WAN TR069+INTERNET applied",
            )

        # Variant B: Generic FiberHome / Intelbras ONT menus
        for nav_txt in (
            "Configuração avançada",
            "Gerenciamento",
            "Configurações",
            "TR-069",
            "TR069",
            "CWMP",
            "Aplicações",
        ):
            el = page.locator(
                f"a:has-text('{nav_txt}'):visible, span:has-text('{nav_txt}'):visible, li:has-text('{nav_txt}'):visible"
            ).first
            if el.count() > 0:
                try:
                    el.click()
                    page.wait_for_timeout(800)
                    body_now = (page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or "").lower()
                    if "acs" in body_now and ("url" in body_now or "inform" in body_now):
                        break
                except Exception:
                    continue

        body = page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
        detected_model = fp.model or "Intelbras/FiberHome ONT"
        if "acs" not in body.lower() and "tr-069" not in body.lower() and "tr069" not in body.lower():
            shot = capture_screenshot(page, cfg, client_name, "fiberhome_nav_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="TR-069 menu not found on Intelbras/FiberHome ONT",
                screenshot_path=shot,
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=detected_model,
                message="Dry-run: FiberHome TR-069 page located",
            )

        _ensure_checkbox_by_label(page, [r"Habilitar", r"Enable", r"TR-?069", r"Inform"], True)
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"URL\s+(?:do\s+)?ACS", r"ACS\s+URL", r"^URL$"],
            ["input[id*='url' i]:visible", "input[name*='url' i]:visible"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Usu[áa]rio\s+(?:do\s+)?ACS", r"ACS\s+User"],
            ["input[id*='user' i]:visible"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha\s+(?:do\s+)?ACS", r"ACS\s+Pass"],
            ["input[id*='pass' i]:visible"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Intervalo", r"Inform\s+Interval"],
            ["input[id*='interval' i]:visible"],
            str(cfg.tr069_inform_interval),
        )
        _fill_by_label_or_selectors(
            page,
            [r"Usu[áa]rio.*(?:Conex|Solicita|Request)"],
            ["input[id*='conn' i][id*='user' i]:visible"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Senha.*(?:Conex|Solicita|Request)"],
            ["input[id*='conn' i][id*='pass' i]:visible"],
            cfg.tr069_connreq_password,
        )
        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "fiberhome_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="Could not locate ACS URL field on FiberHome ONT",
                screenshot_path=shot,
            )

        save_btn = page.locator("button:has-text('Aplicar'):visible, button:has-text('Salvar'):visible, input[value='Aplicar']:visible").first
        save_btn.click()
        page.wait_for_timeout(2500)
        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message="FiberHome/Intelbras ONT TR-069 parameters applied",
        )


class HuaweiTR069Driver(BaseCPEDriver):
    """Driver for Huawei ONTs/Routers (EG8145/HG8245/WS5200/AX2/AX3 -> System Tools -> TR-069)."""

    vendor_name = "huawei"

    def matches(self, fp: CPEFingerprint) -> bool:
        haystack = f"{fp.title} {fp.html_snippet} {fp.model}".lower()
        return any(k in haystack for k in ("huawei", "echolife", "eg8145", "hg8245", "hg8145", "ws5200", "ws7100", "ax2s"))

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        for nav_txt in (
            "Mais Funções",
            "More Functions",
            "Configurações do Sistema",
            "System Tools",
            "Ferramentas do Sistema",
            "Manutenção",
            "TR-069",
            "TR069",
            "CWMP",
        ):
            el = page.locator(
                f"a:has-text('{nav_txt}'):visible, span:has-text('{nav_txt}'):visible, li:has-text('{nav_txt}'):visible"
            ).first
            if el.count() > 0:
                try:
                    el.click(force=True)
                    page.wait_for_timeout(900)
                    body_now = (page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or "").lower()
                    if "acs" in body_now and ("url" in body_now or "inform" in body_now):
                        break
                except Exception:
                    continue

        body = page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or ""
        detected_model = fp.model or "Huawei CPE"
        if "acs" not in body.lower() and "tr-069" not in body.lower() and "cwmp" not in body.lower():
            shot = capture_screenshot(page, cfg, client_name, "huawei_nav_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="TR-069/CWMP menu not found on Huawei UI",
                screenshot_path=shot,
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=detected_model,
                message="Dry-run: Huawei TR-069 page located",
            )

        ensure_tr069_service_type(page)
        _ensure_checkbox_by_label(page, [r"Enable\s+CWMP", r"Habilitar\s+TR-?069", r"Periodic\s+Inform", r"Notifica"], True)
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"ACS\s+URL", r"URL\s+(?:do\s+)?ACS"],
            ["input[id*='AcsUrl' i]:visible", "input[id*='url' i]:visible", "input[name*='url' i]:visible"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"ACS\s+User", r"Usu[áa]rio\s+(?:do\s+)?ACS"],
            ["input[id*='AcsUser' i]:visible", "input[id*='user' i]:visible"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"ACS\s+Password", r"Senha\s+(?:do\s+)?ACS"],
            ["input[id*='AcsPwd' i]:visible", "input[id*='pass' i]:visible"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Inform\s+Interval", r"Intervalo"],
            ["input[id*='Interval' i]:visible", "input[name*='interval' i]:visible"],
            str(cfg.tr069_inform_interval),
        )
        _fill_by_label_or_selectors(
            page,
            [r"Connection\s+Request\s+User", r"Usu[áa]rio.*Conex"],
            ["input[id*='ConReqUser' i]:visible", "input[id*='conn' i][id*='user' i]:visible"],
            cfg.tr069_connreq_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Connection\s+Request\s+Pass", r"Senha.*Conex"],
            ["input[id*='ConReqPwd' i]:visible", "input[id*='conn' i][id*='pass' i]:visible"],
            cfg.tr069_connreq_password,
        )
        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "huawei_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message="Could not locate ACS URL field on Huawei TR-069 page",
                screenshot_path=shot,
            )

        save_btn = page.locator("button:has-text('Aplicar'):visible, button:has-text('Salvar'):visible, button:has-text('Apply'):visible, input[value='Apply']:visible").first
        if save_btn.count() > 0:
            save_btn.click(force=True)
            page.wait_for_timeout(3000)
        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message="Huawei TR-069 parameters applied",
        )


class DLinkTR069Driver(BaseCPEDriver):
    """Driver for D-Link DIR-615 / DIR-8xx frameset UIs (probes TR-069 endpoints; classifies retail non-TR069 cleanly)."""

    vendor_name = "dlink"

    def matches(self, fp: CPEFingerprint) -> bool:
        haystack = f"{fp.title} {fp.html_snippet} {fp.model}".lower()
        return any(k in haystack for k in ("d-link", "dir-615", "dir-842", "dir-841", "dir-815", "dir-822"))

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        detected_model = fp.model or "D-Link"
        m_mod = re.search(r"(DIR-\d+\w*)", f"{fp.title} {fp.html_snippet}", re.I)
        if m_mod:
            detected_model = f"D-Link {m_mod.group(1).upper()}"

        target_frame = page.frame(name="main") or page.main_frame
        tr_url_found = ""
        for cand in ("tr069.htm", "tr069config.htm", "cwmp.htm", "adv_tr069.htm", "tools_tr069.htm", "mt_tr069.htm"):
            try:
                st = target_frame.evaluate(
                    f"async () => {{ try {{ const r = await fetch('/{cand}'); if (r.status !== 200) return 0; const t = (await r.text()).toLowerCase(); return (t.includes('acs') || t.includes('cwmp') || t.includes('tr-069') || t.includes('tr069')) ? 200 : 0; }} catch(e) {{ return 0; }} }}"
                )
                if st == 200:
                    tr_url_found = f"{fp.base_url}/{cand}"
                    break
            except Exception:
                continue

        if not tr_url_found:
            return CPEConfigResult(
                success=False,
                status_code="SEM_TR069",
                model=detected_model,
                message=f"{detected_model} retail firmware lacks TR-069/CWMP endpoints",
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=detected_model,
                message=f"Dry-run: {detected_model} TR-069 endpoint found at {tr_url_found}",
            )

        page.goto(tr_url_found, wait_until="domcontentloaded", timeout=12000)
        page.wait_for_timeout(1200)
        _ensure_checkbox_by_label(page, [r"Enable", r"Habilitar", r"TR-?069", r"CWMP", r"Inform"], True)
        ok_url = _fill_by_label_or_selectors(
            page,
            [r"ACS\s+URL", r"URL\s+(?:do\s+)?ACS", r"^URL$"],
            ["input[name*='url' i]:visible", "input[id*='url' i]:visible"],
            cfg.acs_tr069_url,
        )
        _fill_by_label_or_selectors(
            page,
            [r"ACS\s+User", r"Usu[áa]rio"],
            ["input[name*='user' i]:visible", "input[id*='user' i]:visible"],
            cfg.tr069_acs_username,
        )
        _fill_by_label_or_selectors(
            page,
            [r"ACS\s+Pass", r"Senha"],
            ["input[name*='pass' i]:visible", "input[id*='pass' i]:visible"],
            cfg.tr069_acs_password,
        )
        _fill_by_label_or_selectors(
            page,
            [r"Interval", r"Intervalo"],
            ["input[name*='interval' i]:visible", "input[id*='interval' i]:visible"],
            str(cfg.tr069_inform_interval),
        )
        if not ok_url:
            shot = capture_screenshot(page, cfg, client_name, "dlink_url_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=detected_model,
                message=f"Could not locate ACS URL field on {detected_model}",
                screenshot_path=shot,
            )
        save_btn = page.locator("input[type='submit']:visible, input[value*='Save' i]:visible, input[value*='Salvar' i]:visible, button:has-text('Salvar'):visible, button:has-text('Save'):visible").first
        if save_btn.count() > 0:
            save_btn.click(force=True)
            page.wait_for_timeout(3000)
        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=detected_model,
            message=f"{detected_model} TR-069 parameters applied",
        )


KNOWN_DRIVERS: List[BaseCPEDriver] = [
    FiberHomeIntelbrasDriver(),
    IntelbrasW5Driver(),
    ZTEF670Driver(),
    TPLinkTR069Driver(),
    HuaweiTR069Driver(),
    DLinkTR069Driver(),
]

