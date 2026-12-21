#!/usr/bin/env python3
"""Build the static data + image pack used by the SilverMoon mobile app.

Reads the user's local SilverMoon data directory (core DB, user DB, quest DB,
images-Lite) and writes a self-contained, read-only bundle into
``mobile/public``.  No network access is required.

Usage:
    python3 scripts/mobile/build-mobile-data.py
    SILVERMOON_DATA_DIR=/path/to/data python3 scripts/mobile/build-mobile-data.py
"""
from __future__ import annotations

import argparse
import gzip
import re
from concurrent.futures import ThreadPoolExecutor
import json
import os
import shutil
import sqlite3
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
MOBILE = ROOT / "mobile"
PUBLIC = MOBILE / "public"
DEFAULT_DATA_DIR = Path("/Users/stargomia/Files/GenshinWikiData")

# --------------------------------------------------------------------------- #
# image reference collection
# --------------------------------------------------------------------------- #

JSON_LIST_COLUMNS = {
    "wish_banners": ["banner_image"],
    "game_data": ["images"],
    "version_meta": ["images"],
}

CORE_SELECTS = [
    ("characters", "SELECT splash_art, card_art, namecard_art, dish_image FROM characters"),
    ("character_talents", "SELECT icon FROM character_talents"),
    ("character_constellations", "SELECT icon FROM character_constellations"),
    ("character_outfits", "SELECT image, avatar_image FROM character_outfits"),
    ("weapons", "SELECT image, simple_art FROM weapons"),
    ("artifacts", "SELECT image, flower_image, plume_image, sands_image, goblet_image, circlet_image FROM artifacts"),
    ("materials", "SELECT image FROM materials"),
    ("foods", "SELECT image FROM foods"),
    ("food_variants", "SELECT image FROM food_variants"),
    ("books", "SELECT image FROM books"),
    ("enemies", "SELECT icon, local_image FROM enemy_archive"),
    ("websites", "SELECT icon, image FROM websites"),
    ("wish_banners", "SELECT banner_image FROM wish_banners"),
    ("wishes", "SELECT banner_image FROM wishes"),
    ("perilous_trail_bosses", "SELECT boss_image FROM perilous_trail_bosses"),
    ("quest_catalog", "SELECT icon, image_title FROM quest_catalog"),
    ("wisehall_pages", "SELECT icon FROM wisehall_pages"),
    ("game_data", "SELECT images FROM game_data"),
    ("version_meta", "SELECT images FROM version_meta"),
]


def clean_ref(value) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.startswith("[") or text.startswith("{"):
        try:
            parsed = json.loads(text)
        except Exception:
            return None
        return None if parsed else None
    if text.startswith(("http://", "https://", "data:", "blob:")):
        return None
    # Some fields contain a comma separated list.  Treat each piece separately.
    if "," in text and " " not in text and not text.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
        return None
    name = text.replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not name or name.startswith("."):
        return None
    return name


def refs_from_value(value) -> list[str]:
    if value is None:
        return []
    text = str(value).strip()
    if not text:
        return []
    if text.startswith("["):
        try:
            parsed = json.loads(text)
        except Exception:
            return []
        out: list[str] = []
        if isinstance(parsed, list):
            for item in parsed:
                if isinstance(item, str):
                    ref = clean_ref(item)
                    if ref:
                        out.append(ref)
                elif isinstance(item, dict):
                    for key in ("filename", "image", "icon", "src"):
                        ref = clean_ref(item.get(key))
                        if ref:
                            out.append(ref)
        return out
    ref = clean_ref(text)
    return [ref] if ref else []


def collect_refs(conn: sqlite3.Connection, quest_conn: sqlite3.Connection | None):
    refs: set[str] = set()
    for _table, sql in CORE_SELECTS:
        try:
            rows = conn.execute(sql).fetchall()
        except sqlite3.Error as exc:
            print(f"  ! skip {_table}: {exc}")
            continue
        for row in rows:
            for value in row:
                refs.update(refs_from_value(value))
    # Book volumes embed illustrations as ``[img:BookImg_xxx.png]`` tokens.
    # They are not a column, so CORE_SELECTS cannot see them.
    try:
        for (content,) in conn.execute("SELECT content FROM book_volumes WHERE content LIKE '%[img:%'"):
            for match in re.finditer(r"\[img:([^\]\s]+)\]", content or ""):
                ref = clean_ref(match.group(1))
                if ref:
                    refs.add(ref)
    except sqlite3.Error as exc:
        print(f"  ! skip book_volumes images: {exc}")
    if quest_conn is not None:
        for sql in (
            "SELECT icon FROM quest_chapters",
            "SELECT icon FROM quest_catalog" if False else "SELECT 1 WHERE 0",
        ):
            try:
                for (value,) in quest_conn.execute(sql):
                    refs.update(refs_from_value(value))
            except sqlite3.Error:
                pass
    return refs


# --------------------------------------------------------------------------- #
# image pack
# --------------------------------------------------------------------------- #

def target_width(base: str) -> int:
    if base.startswith(("UI_Gacha_AvatarImg",)):
        return 1000
    if base.startswith(("UI_AvatarIcon",)):
        return 256
    if "Splash" in base or base.startswith(("UI_Splash",)):
        return 1000
    if base.startswith(("UI_NameCardPic",)):
        return 840
    if base.startswith(("UI_Talent", "UI_Constellation")):
        return 192
    # These are 256px in the Medium pack: never downscale the source art.
    if base.startswith(("UI_ItemIcon", "UI_EquipIcon", "UI_RelicIcon", "UI_Icon")):
        return 256
    if base.startswith(("UI_MonsterIcon", "MonsterIcon")):
        return 256
    if base.startswith("BookImg_"):
        return 768
    if base.startswith(("Book", "UI_ChapterIcon")):
        return 384
    if base.startswith(("Gacha_", "Web_img_", "Version_", "UI_Gacha")):
        return 1000
    return 640


def hd_target_width(base: str) -> int:
    """Splash art is the only asset users zoom into; keep a full-size copy."""
    if base.startswith("UI_Gacha_AvatarImg"):
        return 2048
    return 0


def quality_for(base: str) -> int:
    if base.startswith(("UI_ItemIcon", "UI_EquipIcon", "UI_RelicIcon", "UI_Talent", "UI_Constellation", "UI_AvatarIcon", "UI_MonsterIcon")):
        return 90
    if base.startswith(("UI_NameCardPic",)):
        return 86
    if "Splash" in base:
        return 84
    if base.startswith(("Gacha_", "Web_img_", "Version_")):
        return 82
    return 86


def build_image_index(image_dirs: list[Path]) -> dict[str, Path]:
    """Index by basename, earliest (preferred) pack wins for duplicate names."""
    index: dict[str, Path] = {}
    for directory in image_dirs:
        if not directory.exists():
            continue
        for path in directory.rglob("*"):
            if not path.is_file():
                continue
            if path.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                continue
            base = path.stem
            if base in index:
                continue
            index[base] = path
    return index


def convert_images(refs: set[str], image_dirs: list[Path], out_dir: Path):
    index = build_image_index(image_dirs)
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    hd_dir = out_dir.with_name("images-hd")
    if hd_dir.exists():
        shutil.rmtree(hd_dir)
    hd_dir.mkdir(parents=True, exist_ok=True)
    meta: dict[str, list] = {}
    hd_meta: dict[str, list] = {}
    missing: list[str] = []
    total_bytes = 0
    hd_bytes = 0
    refs_sorted = sorted(refs)

    def convert_one(ref: str):
        base = Path(ref).stem
        src = index.get(base)
        if src is None and base.endswith("_{0}"):
            # New-skin weapons reference a template placeholder; the drawn
            # element is stored under _Fire / _Great_Fire in the pack.
            stem = base[:-4]
            for candidate in (stem + "_Great_Fire", stem + "_Fire",
                              stem.replace("UI_Gacha_EquipIcon_", "UI_EquipIcon_") + "_Great_Fire",
                              stem.replace("UI_Gacha_EquipIcon_", "UI_EquipIcon_") + "_Fire"):
                if candidate in index:
                    src = index[candidate]
                    break
        if src is None and base.startswith("UI_Gacha_EquipIcon_"):
            alt = base.replace("UI_Gacha_EquipIcon_", "UI_EquipIcon_", 1)
            for candidate in (alt, alt + "_Fire", alt + "_Great_Fire"):
                if candidate in index:
                    src = index[candidate]
                    break
        if src is None:
            return ref, base, None, 0, None, 0, "missing"
        out = out_dir / f"{base}.webp"
        try:
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                if im.mode not in ("RGB", "RGBA"):
                    im = im.convert("RGBA")
                source = im
                width = target_width(base)
                normal = source
                if normal.width > width:
                    height = max(1, round(normal.height * width / normal.width))
                    normal = normal.resize((width, height), Image.LANCZOS)
                color_im = normal.convert("RGB").resize((1, 1), Image.LANCZOS)
                r, g, b = color_im.getpixel((0, 0))
                color = f"#{r:02x}{g:02x}{b:02x}"
                normal.save(out, "WEBP", quality=quality_for(base), method=4)

                hd_info = None
                hd_size = 0
                hd_width = hd_target_width(base)
                if hd_width and source.width > width:
                    hd_im = source
                    if hd_im.width > hd_width:
                        hd_height = max(1, round(hd_im.height * hd_width / hd_im.width))
                        hd_im = hd_im.resize((hd_width, hd_height), Image.LANCZOS)
                    hd_out = hd_dir / f"{base}.webp"
                    hd_im.save(hd_out, "WEBP", quality=quality_for(base), method=4)
                    hd_info = [hd_im.width, hd_im.height, color]
                    hd_size = hd_out.stat().st_size

                return (
                    ref, base,
                    [normal.width, normal.height, color], out.stat().st_size,
                    hd_info, hd_size, None,
                )
        except Exception as exc:
            return ref, base, None, 0, None, 0, str(exc)

    workers = min(8, (os.cpu_count() or 4))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for i, (ref, base, info, size, hd_info, hd_size, err) in enumerate(pool.map(convert_one, refs_sorted), 1):
            if err == "missing":
                missing.append(ref)
            elif err:
                print(f"  ! image {base}: {err}")
                missing.append(ref)
            else:
                meta[base] = info
                total_bytes += size
                if hd_info:
                    hd_meta[base] = hd_info
                    hd_bytes += hd_size
            if i % 250 == 0:
                print(f"  images {i}/{len(refs)} …", flush=True)

    (PUBLIC / "data" / "images.json").write_text(
        json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (PUBLIC / "data" / "images-hd.json").write_text(
        json.dumps(hd_meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    print(f"  images: {len(meta)} converted, {len(missing)} missing, {total_bytes/1024/1024:.1f} MB")
    print(f"  images-hd: {len(hd_meta)} splash art, {hd_bytes/1024/1024:.1f} MB")
    if missing:
        (PUBLIC / "data" / "images-missing.json").write_text(
            json.dumps(missing, ensure_ascii=False, indent=2), encoding="utf-8"
        )


# --------------------------------------------------------------------------- #
# data exports
# --------------------------------------------------------------------------- #

def json_safe(value):
    if isinstance(value, bytes):
        try:
            return value.decode("utf-8")
        except UnicodeDecodeError:
            return None
    return value


def export_gacha(user_db: Path):
    conn = sqlite3.connect(f"file:{user_db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    payload = {"archives": [], "items": [], "accounts": [], "simArchives": []}
    try:
        payload["archives"] = [{k: json_safe(v) for k, v in dict(r).items()} for r in conn.execute("SELECT * FROM gacha_archives")]
        payload["items"] = [{k: json_safe(v) for k, v in dict(r).items()} for r in conn.execute("SELECT * FROM gacha_items ORDER BY time")]
        payload["accounts"] = [
            {k: json_safe(v) for k, v in dict(r).items() if k != "avatar_url"}
            for r in conn.execute(
                "SELECT uid, server, nickname, level, updated_at FROM genshin_accounts"
            )
        ]
        payload["simArchives"] = [
            {k: json_safe(v) for k, v in dict(r).items()}
            for r in conn.execute("SELECT * FROM wish_sim_archives")
        ]
    finally:
        conn.close()
    out = PUBLIC / "data" / "gacha.json"
    out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"  gacha: {len(payload['items'])} pulls, {len(payload['accounts'])} accounts, {out.stat().st_size/1024:.0f} KB")


def export_quests(quest_db: Path):
    out_dir = PUBLIC / "data" / "quests"
    out_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(f"file:{quest_db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    total = 0
    try:
        chapters = conn.execute("SELECT * FROM quest_chapters ORDER BY id").fetchall()
        for chapter in chapters:
            chapter_id = chapter["id"]
            quests = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM quests WHERE chapter_id = ? ORDER BY sort_index, id", (chapter_id,)
                )
            ]
            if not quests:
                continue
            steps = [
                dict(r)
                for r in conn.execute(
                    "SELECT step_key, quest_id, step_index, title, description, hidden, lines_json, line_count, char_count "
                    "FROM quest_steps WHERE chapter_id = ? ORDER BY step_index",
                    (chapter_id,),
                )
            ]
            by_quest: dict[int, list] = {}
            for step in steps:
                by_quest.setdefault(step["quest_id"], []).append(step)
            payload = {
                "chapter": dict(chapter),
                "quests": [{**q, "steps": by_quest.get(q["id"], [])} for q in quests],
            }
            raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            target = out_dir / f"{chapter_id}.json.gz"
            with gzip.open(target, "wb", compresslevel=9) as fh:
                fh.write(raw)
            total += target.stat().st_size
    finally:
        conn.close()
    print(f"  quests: {len(list(out_dir.glob('*.json.gz')))} chapters, {total/1024/1024:.1f} MB")


def copy_db(src: Path, dst: Path):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)
    print(f"  {dst.name}: {dst.stat().st_size/1024/1024:.1f} MB")


def copy_sqljs_wasm():
    candidates = [
        ROOT / "node_modules" / "sql.js" / "dist" / "sql-wasm.wasm",
        ROOT / "node_modules" / "sql.js" / "dist" / "sql-wasm-browser.wasm",
    ]
    vendor = PUBLIC / "vendor"
    vendor.mkdir(parents=True, exist_ok=True)
    copied = False
    for candidate in candidates:
        if candidate.exists():
            shutil.copyfile(candidate, vendor / candidate.name)
            print(f"  sql.js wasm: {candidate.name} {candidate.stat().st_size/1024:.0f} KB")
            copied = True
    if not copied:
        raise SystemExit("sql.js wasm not found; run npm install first")


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", default=os.environ.get("SILVERMOON_DATA_DIR", str(DEFAULT_DATA_DIR)))
    parser.add_argument("--skip-images", action="store_true")
    args = parser.parse_args()

    data_dir = Path(args.data_dir).expanduser()
    core_db = data_dir / "silvermoon_terminal.db"
    user_db = data_dir / "user.db"
    quest_db = data_dir / "quest.db"
    lite_dir = data_dir / "images-Lite" / "lite_assets"
    medium_dir = data_dir / "images-Medium"
    if not core_db.exists():
        raise SystemExit(f"core DB not found: {core_db}")
    if not medium_dir.exists() and not args.skip_images:
        raise SystemExit(f"Medium image pack not found: {medium_dir}")

    PUBLIC.mkdir(parents=True, exist_ok=True)
    (PUBLIC / "data").mkdir(parents=True, exist_ok=True)
    print(f"data dir: {data_dir}")

    copy_db(core_db, PUBLIC / "data" / "core.db")
    copy_sqljs_wasm()

    if user_db.exists():
        export_gacha(user_db)
    if quest_db.exists():
        export_quests(quest_db)

    if not args.skip_images:
        conn = sqlite3.connect(f"file:{core_db}?mode=ro", uri=True)
        quest_conn = sqlite3.connect(f"file:{quest_db}?mode=ro", uri=True) if quest_db.exists() else None
        try:
            refs = collect_refs(conn, quest_conn)
        finally:
            conn.close()
            if quest_conn is not None:
                quest_conn.close()
        print(f"  refs: {len(refs)}")
        images_dir = PUBLIC / "images"
        if images_dir.exists():
            shutil.rmtree(images_dir)
        # Medium is the quality source (RGBA, transparent corners). Lite is
        # only a last-resort fallback for references absent from Medium.
        icon_cache = PUBLIC.parent / "image-cache"
        convert_images(refs, [icon_cache, medium_dir, lite_dir], images_dir)

    print("done.")


if __name__ == "__main__":
    main()
