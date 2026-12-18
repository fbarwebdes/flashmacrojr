"""Schedule and polite-pacing utilities for 24/7 or time-windowed operation."""

from __future__ import annotations

import random
import time
from datetime import datetime
from typing import Callable, Optional
from zoneinfo import ZoneInfo


def is_within_active_hours(active_hours: str, tz_name: str, now: Optional[datetime] = None) -> bool:
    """Return True if current time in tz_name is allowed by active_hours ('24/7' or 'HH:MM-HH:MM')."""
    spec = (active_hours or "24/7").strip().lower()
    if spec in {"24/7", "24x7", "always", ""}:
        return True

    if "-" not in spec:
        return True

    start_str, end_str = [part.strip() for part in spec.split("-", 1)]
    sh, sm = [int(x) for x in start_str.split(":")]
    eh, em = [int(x) for x in end_str.split(":")]

    tz = ZoneInfo(tz_name)
    cur = now.astimezone(tz) if now else datetime.now(tz)
    cur_min = cur.hour * 60 + cur.minute
    start_min = sh * 60 + sm
    end_min = eh * 60 + em

    if start_min <= end_min:
        return start_min <= cur_min < end_min
    return cur_min >= start_min or cur_min < end_min


def interruptible_sleep(seconds: float, stop_checker: Callable[[], bool], step: float = 1.0) -> bool:
    """Sleep up to `seconds`, waking early if stop_checker() becomes True. Returns True if stopped."""
    remaining = max(0.0, seconds)
    while remaining > 0:
        if stop_checker():
            return True
        chunk = min(step, remaining)
        time.sleep(chunk)
        remaining -= chunk
    return stop_checker()


def random_inter_cpe_delay(min_sec: int, max_sec: int) -> float:
    low = max(1, min_sec)
    high = max(low, max_sec)
    return random.uniform(low, high)

