"""Centralized configuration loader for the Speed Bahia TR-069 Agent."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent


def _parse_bool(val: str | None, default: bool = False) -> bool:
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "sim", "on"}


def _parse_ports(val: str | None) -> List[int]:
    if not val:
        return [1717, 80]
    ports: List[int] = []
    for item in val.split(","):
        item = item.strip()
        if item.isdigit():
            ports.append(int(item))
    return ports or [1717, 80]


@dataclass(frozen=True)
class AgentConfig:
    """Immutable runtime configuration loaded from .env and defaults."""

    base_dir: Path = BASE_DIR
    data_dir: Path = BASE_DIR / "data"
    logs_dir: Path = BASE_DIR / "logs"
    screenshots_dir: Path = BASE_DIR / "screenshots"
    db_path: Path = BASE_DIR / "data" / "state.db"
    stop_flag_path: Path = BASE_DIR / "STOP"
    catalog_path: Path = BASE_DIR / "knowledge" / "anlix_tr069_catalog.json"

    # SSH Jump Host (must be provided via .env)
    ssh_host: str = ""
    ssh_port: int = 22
    ssh_user: str = ""
    ssh_password: str = ""
    ssh_key_path: str = ""
    socks_host: str = "127.0.0.1"
    socks_port: int = 48888

    # SGP ERP (must be provided via .env)
    sgp_url: str = ""
    sgp_user: str = ""
    sgp_password: str = ""
    sgp_cdp_url: str = ""
    sgp_storage_state: Path = BASE_DIR / "data" / "sgp_storage_state.json"

    # Flashman ACS (must be provided via .env)
    acs_url: str = ""
    acs_tr069_url: str = ""
    acs_user: str = ""
    acs_password: str = ""
    tr069_acs_username: str = ""
    tr069_acs_password: str = ""
    tr069_connreq_username: str = ""
    tr069_connreq_password: str = ""
    tr069_inform_interval: int = 120

    # Google Sheet Queue (must be provided via .env)
    google_sheet_url: str = ""

    # Schedule & Anti-Invasion Pacing
    active_hours: str = "24/7"
    timezone: str = "America/Bahia"
    cpe_ports: List[int] = field(default_factory=lambda: [1717, 80])
    acs_wait_timeout_sec: int = 180
    acs_poll_interval_sec: int = 25
    inter_cpe_jitter_min_sec: int = 1
    inter_cpe_jitter_max_sec: int = 3
    max_workers: int = 4
    verify_immediately: bool = False
    auto_unlock_ont_dom: bool = True
    dry_run: bool = False

    # Optional LLM Vision/DOM fallback
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = ""

    @property
    def socks_proxy_url(self) -> str:
        return f"socks5://{self.socks_host}:{self.socks_port}"


def load_config(env_path: Optional[Path] = None) -> AgentConfig:
    """Load configuration from .env file (if present) and environment variables."""
    target_env = env_path or (BASE_DIR / ".env")
    if target_env.exists():
        load_dotenv(target_env, override=True)

    raw_sgp_state = os.getenv("SGP_STORAGE_STATE", "").strip()
    sgp_state_path = (
        (Path(raw_sgp_state) if Path(raw_sgp_state).is_absolute() else BASE_DIR / raw_sgp_state)
        if raw_sgp_state
        else (BASE_DIR / "data" / "sgp_storage_state.json")
    )

    cfg = AgentConfig(
        ssh_host=os.getenv("SSH_HOST", "").strip(),
        ssh_port=int(os.getenv("SSH_PORT", "22")),
        ssh_user=os.getenv("SSH_USER", "").strip(),
        ssh_password=os.getenv("SSH_PASSWORD", ""),
        ssh_key_path=os.getenv("SSH_KEY_PATH", "").strip(),
        socks_host=os.getenv("SOCKS_HOST", "127.0.0.1").strip(),
        socks_port=int(os.getenv("SOCKS_PORT", "48888")),
        sgp_url=os.getenv("SGP_URL", "").strip().rstrip("/"),
        sgp_user=os.getenv("SGP_USER", "").strip(),
        sgp_password=os.getenv("SGP_PASSWORD", ""),
        sgp_cdp_url=os.getenv("SGP_CDP_URL", "").strip(),
        sgp_storage_state=sgp_state_path,
        acs_url=os.getenv("ACS_URL", "").strip().rstrip("/"),
        acs_tr069_url=os.getenv("ACS_TR069_URL", "").strip(),
        acs_user=os.getenv("ACS_USER", "").strip(),
        acs_password=os.getenv("ACS_PASSWORD", ""),
        tr069_acs_username=os.getenv("TR069_ACS_USERNAME", "").strip(),
        tr069_acs_password=os.getenv("TR069_ACS_PASSWORD", ""),
        tr069_connreq_username=os.getenv("TR069_CONNREQ_USERNAME", "").strip(),
        tr069_connreq_password=os.getenv("TR069_CONNREQ_PASSWORD", ""),
        tr069_inform_interval=int(os.getenv("TR069_INFORM_INTERVAL", "120")),
        google_sheet_url=os.getenv("GOOGLE_SHEET_URL", "").strip(),
        active_hours=os.getenv("ACTIVE_HOURS", "24/7").strip(),
        timezone=os.getenv("TIMEZONE", "America/Bahia").strip(),
        cpe_ports=_parse_ports(os.getenv("CPE_PORTS", "1717,80")),
        acs_wait_timeout_sec=int(os.getenv("ACS_WAIT_TIMEOUT_SEC", "180")),
        acs_poll_interval_sec=int(os.getenv("ACS_POLL_INTERVAL_SEC", "25")),
        inter_cpe_jitter_min_sec=int(os.getenv("INTER_CPE_JITTER_MIN_SEC", "1")),
        inter_cpe_jitter_max_sec=int(os.getenv("INTER_CPE_JITTER_MAX_SEC", "3")),
        max_workers=max(1, int(os.getenv("MAX_WORKERS", "4"))),
        verify_immediately=_parse_bool(os.getenv("VERIFY_IMMEDIATELY"), False),
        auto_unlock_ont_dom=_parse_bool(os.getenv("AUTO_UNLOCK_ONT_DOM"), True),
        dry_run=_parse_bool(os.getenv("DRY_RUN"), False),
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip(),
        llm_api_key=os.getenv("LLM_API_KEY", "").strip(),
        llm_base_url=os.getenv("LLM_BASE_URL", "").strip(),
        llm_model=os.getenv("LLM_MODEL", "").strip(),
    )
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    cfg.logs_dir.mkdir(parents=True, exist_ok=True)
    cfg.screenshots_dir.mkdir(parents=True, exist_ok=True)
    return cfg

