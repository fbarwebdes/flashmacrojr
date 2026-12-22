"""Intelligent fallback engine for mixed/unknown CPEs using Anlix catalog + DOM/LLM analysis."""

from __future__ import annotations

import base64
import json
import logging
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import requests
from playwright.sync_api import Page

from ..config import AgentConfig
from .base import (
    FORBIDDEN_ACTION_WORDS,
    BaseCPEDriver,
    CPEConfigResult,
    CPEFingerprint,
    capture_screenshot,
    ensure_tr069_service_type,
)

logger = logging.getLogger(__name__)

MENU_KEYWORDS = (
    "tr-069",
    "tr069",
    "cwmp",
    "acs",
    "gerenciamento",
    "management",
    "administração",
    "administration",
    "sistema",
    "system",
    "serviço",
    "service",
    "avançado",
    "advanced",
    "rede",
    "network",
)


class IntelligentFallbackDriver(BaseCPEDriver):
    """Adaptive CPE configurator combining Anlix Wiki knowledge, DOM semantics, and optional Vision LLM."""

    vendor_name = "intelligent_fallback"

    def __init__(self, catalog_path: Path) -> None:
        self.catalog = self._load_catalog(catalog_path)

    @staticmethod
    def _load_catalog(path: Path) -> Dict[str, Any]:
        if path.exists():
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {"brands": {}, "unsupported_known_models": ["RF301K", "C50"]}

    def matches(self, fp: CPEFingerprint) -> bool:
        return True

    def lookup_anlix_manual(self, fp: CPEFingerprint) -> Optional[Dict[str, str]]:
        haystack = f"{fp.title} {fp.model} {fp.html_snippet}".lower()
        for brand, models in self.catalog.get("brands", {}).items():
            for entry in models:
                model = entry.get("model", "")
                if model and model.lower() in haystack:
                    return {"brand": brand, **entry}
        return None

    def configure_tr069(
        self, page: Page, fp: CPEFingerprint, cfg: AgentConfig, client_name: str
    ) -> CPEConfigResult:
        manual_ref = self.lookup_anlix_manual(fp)
        model_label = (
            f"{manual_ref['brand']} {manual_ref['model']}"
            if manual_ref
            else (fp.model or fp.title or "Unknown CPE")
        )

        # 1. Try navigating to TR-069 / CWMP page via heuristic menu traversal (never clicking reset/factory!)
        found_tr_page = self._navigate_to_tr069_menu(page)

        # 2. If still not on a TR-069 form and an LLM key is configured, ask Vision+DOM planner for nav click
        if not found_tr_page and self._has_llm(cfg):
            found_tr_page = self._llm_navigate_step(page, cfg, model_label)

        if not found_tr_page:
            shot = capture_screenshot(page, cfg, client_name, "fallback_nav_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=model_label,
                message=f"TR-069/CWMP page not located automatically (manual ref: {manual_ref.get('manual_url') if manual_ref else 'none'})",
                screenshot_path=shot,
            )

        if cfg.dry_run:
            return CPEConfigResult(
                success=True,
                status_code="DRY_RUN_OK",
                model=model_label,
                message=f"Dry-run: TR-069 page located via adaptive engine ({model_label})",
            )

        # 3. Attempt safe ONT Service Type unlock if applicable
        if cfg.auto_unlock_ont_dom:
            ensure_tr069_service_type(page)

        # 4. Fill form via semantic DOM inspection (with LLM field mapping fallback if needed)
        applied = self._semantic_fill_and_save(page, cfg)
        if not applied and self._has_llm(cfg):
            applied = self._llm_fill_and_save(page, cfg, model_label)

        if not applied:
            shot = capture_screenshot(page, cfg, client_name, "fallback_fill_miss")
            return CPEConfigResult(
                success=False,
                status_code="UNSUPPORTED_UI",
                model=model_label,
                message="Located TR-069 section but could not safely map/submit all fields",
                screenshot_path=shot,
            )

        return CPEConfigResult(
            success=True,
            status_code="OK",
            model=model_label,
            message=f"Configured TR-069 via adaptive engine ({model_label})",
        )

    def _is_tr069_form_visible(self, page: Page) -> bool:
        txt = (page.evaluate("() => (document.body ? document.body.innerText : '') || ''") or "").lower()
        return any(
            marker in txt
            for marker in ("acs url", "url acs", "url do acs", "periodic inform", "notificação programada", "cwmp")
        )

    def _navigate_to_tr069_menu(self, page: Page, max_hops: int = 4) -> bool:
        if self._is_tr069_form_visible(page):
            return True

        visited = set()
        for _ in range(max_hops):
            if self._is_tr069_form_visible(page):
                return True
            clickables = page.locator("a:visible, button:visible, li:visible, span:visible")
            best_el = None
            best_score = 0
            for i in range(min(clickables.count(), 120)):
                el = clickables.nth(i)
                try:
                    txt = " ".join((el.inner_text() or "").split())
                except Exception:
                    continue
                if not txt or len(txt) > 45:
                    continue
                low = txt.lower()
                if any(bad in low for bad in FORBIDDEN_ACTION_WORDS):
                    continue
                if low in visited:
                    continue
                score = 0
                if "tr-069" in low or "tr069" in low or "cwmp" in low:
                    score = 100
                elif "acs" in low:
                    score = 80
                elif any(k in low for k in ("gerenciamento", "management", "administração", "administration")):
                    score = 50
                elif any(k in low for k in ("sistema", "system", "avançado", "advanced")):
                    score = 30
                if score > best_score:
                    best_score = score
                    best_el = (low, el)

            if not best_el:
                break
            visited.add(best_el[0])
            try:
                best_el[1].click()
                page.wait_for_timeout(1000)
            except Exception:
                continue
        return self._is_tr069_form_visible(page)

    def _semantic_fill_and_save(self, page: Page, cfg: AgentConfig) -> bool:
        """Inspect form inputs and labels uniformly across mixed router UIs."""
        field_map = page.evaluate(
            """() => {
                const items = [];
                const inputs = document.querySelectorAll('input, select');
                for (let idx = 0; idx < inputs.length; idx++) {
                    const el = inputs[idx];
                    if (el.type === 'hidden' || el.offsetParent === null) continue;
                    const row = el.closest('tr, div, li, .form-group');
                    const labelText = (row ? row.innerText : '') || '';
                    const attrs = [el.id, el.name, el.placeholder, el.getAttribute('formcontrolname')].filter(Boolean).join(' ');
                    items.push({
                        idx,
                        tag: el.tagName.toLowerCase(),
                        type: (el.type || '').toLowerCase(),
                        attrs: attrs.toLowerCase(),
                        label: labelText.toLowerCase().slice(0, 180)
                    });
                }
                return items;
            }"""
        )

        url_filled = False
        for item in field_map:
            hint = f"{item['attrs']} {item['label']}"
            idx = item["idx"]
            loc = page.locator("input, select").nth(idx)

            if item["type"] == "checkbox":
                if any(k in hint for k in ("tr069", "tr-069", "cwmp", "inform", "notifica", "solicitar", "connection request")):
                    if not loc.is_checked():
                        loc.check(force=True)
                continue

            if item["tag"] != "input":
                continue

            if any(k in hint for k in ("acs url", "url acs", "url do acs", "acsurl")):
                loc.fill(cfg.acs_tr069_url)
                url_filled = True
            elif any(k in hint for k in ("interval", "intervalo")):
                loc.fill(str(cfg.tr069_inform_interval))
            elif ("connection" in hint or "solicita" in hint or "connreq" in hint) and ("user" in hint or "usu" in hint):
                loc.fill(cfg.tr069_connreq_username)
            elif ("connection" in hint or "solicita" in hint or "connreq" in hint) and ("pass" in hint or "senha" in hint or "pwd" in hint):
                loc.fill(cfg.tr069_connreq_password)
            elif ("acs" in hint) and ("user" in hint or "usu" in hint):
                loc.fill(cfg.tr069_acs_username)
            elif ("acs" in hint) and ("pass" in hint or "senha" in hint or "pwd" in hint):
                loc.fill(cfg.tr069_acs_password)

        if not url_filled:
            return False

        save_btn = page.locator(
            "button:has-text('Salvar'):visible, button:has-text('Aplicar'):visible, "
            "button:has-text('Save'):visible, button:has-text('Apply'):visible, "
            "input[type='submit']:visible"
        ).first
        if save_btn.count() == 0:
            return False

        btn_text = (save_btn.inner_text() or save_btn.get_attribute("value") or "").lower()
        if any(bad in btn_text for bad in FORBIDDEN_ACTION_WORDS):
            return False

        save_btn.click()
        page.wait_for_timeout(2500)
        return True

    @staticmethod
    def _has_llm(cfg: AgentConfig) -> bool:
        return bool(cfg.gemini_api_key or (cfg.llm_api_key and cfg.llm_base_url))

    def _call_vision_llm(self, cfg: AgentConfig, prompt: str, png_bytes: bytes) -> Optional[Dict[str, Any]]:
        b64_img = base64.b64encode(png_bytes).decode("ascii")
        try:
            if cfg.gemini_api_key:
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{cfg.gemini_model}:generateContent?key={cfg.gemini_api_key}"
                )
                payload = {
                    "contents": [
                        {
                            "parts": [
                                {"text": prompt},
                                {"inline_data": {"mime_type": "image/png", "data": b64_img}},
                            ]
                        }
                    ],
                    "generationConfig": {"responseMimeType": "application/json"},
                }
                resp = requests.post(url, json=payload, timeout=30)
                resp.raise_for_status()
                raw_txt = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                return json.loads(raw_txt)

            if cfg.llm_api_key and cfg.llm_base_url:
                headers = {"Authorization": f"Bearer {cfg.llm_api_key}"}
                payload = {
                    "model": cfg.llm_model or "gpt-4o-mini",
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_img}"}},
                            ],
                        }
                    ],
                }
                resp = requests.post(
                    f"{cfg.llm_base_url.rstrip('/')}/chat/completions",
                    headers=headers,
                    json=payload,
                    timeout=30,
                )
                resp.raise_for_status()
                raw_txt = resp.json()["choices"][0]["message"]["content"]
                return json.loads(raw_txt)
        except Exception as exc:
            logger.warning("Vision LLM fallback failed: %s", exc)
        return None

    def _llm_navigate_step(self, page: Page, cfg: AgentConfig, model_label: str) -> bool:
        for _ in range(3):
            if self._is_tr069_form_visible(page):
                return True
            png = page.screenshot(full_page=False)
            prompt = (
                f"You are configuring TR-069 on router '{model_label}'. "
                "Return JSON {\"click_text\": \"...\"} with the exact visible menu item text to reach TR-069/CWMP settings. "
                "Never pick Reset/Factory/Delete. If impossible, return {\"click_text\": \"\"}."
            )
            ans = self._call_vision_llm(cfg, prompt, png)
            target = (ans or {}).get("click_text", "").strip()
            if not target or any(bad in target.lower() for bad in FORBIDDEN_ACTION_WORDS):
                break
            loc = page.locator(f"a:has-text('{target}'), button:has-text('{target}'), span:has-text('{target}')").first
            if loc.count() == 0:
                break
            loc.click()
            page.wait_for_timeout(1200)
        return self._is_tr069_form_visible(page)

    def _llm_fill_and_save(self, page: Page, cfg: AgentConfig, model_label: str) -> bool:
        png = page.screenshot(full_page=True)
        dom_summary = page.evaluate(
            """() => Array.from(document.querySelectorAll('input, select, button')).slice(0, 60).map((el, i) => ({
                i, tag: el.tagName, type: el.type || '', id: el.id || '', name: el.name || '',
                text: (el.innerText || el.value || '').slice(0, 40)
            }))"""
        )
        prompt = (
            f"Map TR-069 fields on '{model_label}' from DOM {json.dumps(dom_summary)}. "
            "Return JSON {\"acs_url_idx\": int|null, \"acs_user_idx\": int|null, \"acs_pass_idx\": int|null, "
            "\"inform_interval_idx\": int|null, \"enable_checkbox_idxs\": [int], \"save_btn_idx\": int|null}."
        )
        plan = self._call_vision_llm(cfg, prompt, png)
        if not plan or plan.get("acs_url_idx") is None or plan.get("save_btn_idx") is None:
            return False

        elems = page.locator("input, select, button")
        for idx in plan.get("enable_checkbox_idxs") or []:
            cb = elems.nth(int(idx))
            if not cb.is_checked():
                cb.check(force=True)

        mappings = [
            ("acs_url_idx", cfg.acs_tr069_url),
            ("acs_user_idx", cfg.tr069_acs_username),
            ("acs_pass_idx", cfg.tr069_acs_password),
            ("inform_interval_idx", str(cfg.tr069_inform_interval)),
        ]
        for key, val in mappings:
            idx = plan.get(key)
            if idx is not None:
                elems.nth(int(idx)).fill(val)

        save_el = elems.nth(int(plan["save_btn_idx"]))
        if any(bad in (save_el.inner_text() or "").lower() for bad in FORBIDDEN_ACTION_WORDS):
            return False
        save_el.click()
        page.wait_for_timeout(2500)
        return True

