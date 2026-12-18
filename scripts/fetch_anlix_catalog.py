"""Fetch and store the Anlix Wiki TR-069 configuration catalog as local JSON."""

from __future__ import annotations

import json
import re
from pathlib import Path

import requests

WIKI_URL = "https://wiki.anlix.io/pt-br/tr069_config_manual"
DEFAULT_OUT = (
    Path(__file__).resolve().parent.parent / "knowledge" / "anlix_tr069_catalog.json"
)


def build_catalog(output_path: Path = DEFAULT_OUT) -> dict:
    resp = requests.get(
        WIKI_URL, headers={"User-Agent": "Mozilla/5.0"}, timeout=20
    )
    resp.raise_for_status()
    html_text = resp.text

    m = re.search(r'<template slot="contents">(.*?)</template>', html_text, re.S)
    content = m.group(1) if m else html_text

    sections = re.split(r"<h2[^>]*>(.*?)</h2>", content, flags=re.S)
    catalog = {
        "source": WIKI_URL,
        "unsupported_known_models": ["RF301K", "C50"],
        "brands": {},
    }

    # sections[0] is intro, then pairs (header_html, body_html)
    for i in range(1, len(sections) - 1, 2):
        brand = re.sub(r"<[^>]+>", "", sections[i]).replace("¶", "").strip()
        body = sections[i + 1]
        rows = re.findall(r"<tr>(.*?)</tr>", body, re.S)
        entries = []
        for row in rows:
            cols = [
                re.sub(r"<[^>]+>", "", c).strip()
                for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
            ]
            if not cols or cols[0].lower() == "modelo":
                continue
            links = re.findall(r'href="([^"]+)"', row)
            entries.append(
                {
                    "model": cols[0] if len(cols) > 0 else "",
                    "hardware_version": cols[1] if len(cols) > 1 else "",
                    "firmware": cols[2] if len(cols) > 2 else "",
                    "manual_url": links[0] if links else "",
                }
            )
        if entries:
            catalog["brands"][brand] = entries

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return catalog


if __name__ == "__main__":
    data = build_catalog()
    total = sum(len(v) for v in data["brands"].values())
    print(f"Saved {len(data['brands'])} brands / {total} models to {DEFAULT_OUT}")

