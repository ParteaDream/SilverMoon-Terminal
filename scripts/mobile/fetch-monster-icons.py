#!/usr/bin/env python3
"""Fetch 256px monster icons for refs whose local pack only has 64px icons.

The local `images-Medium/Monster` pack contains many 64x64 icons; the wiki
transform endpoint can provide the same icon at 256px.  Cached files are used
as the highest-priority image source by build-mobile-data.py.
"""
import concurrent.futures
import sqlite3
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB = ROOT / "mobile/public/data/core.db"
OUT = ROOT / "mobile/image-cache"


def fetch(item):
    icon, url = item
    dst = OUT / f"{Path(icon).stem}.webp"
    if dst.exists() and dst.stat().st_size > 0:
        return icon, "cached"
    if "w=" in url:
        url = url.replace("w=128", "w=256").replace("w=256", "w=256")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "SilverMoon-Mobile/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read()
        if len(data) < 500:
            return icon, "empty"
        dst.write_bytes(data)
        return icon, "ok"
    except Exception as exc:
        return icon, str(exc)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB)
    rows = conn.execute(
        "SELECT DISTINCT icon, image_url FROM enemy_archive "
        "WHERE icon IS NOT NULL AND icon <> '' AND image_url IS NOT NULL"
    ).fetchall()
    print(f"{len(rows)} monster icons")
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for i, (icon, status) in enumerate(pool.map(fetch, rows), 1):
            if i % 50 == 0 or status not in ("ok", "cached"):
                print(i, icon, status)
    print("done")


if __name__ == "__main__":
    main()
