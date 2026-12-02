from __future__ import annotations

import gc
import json
import re
import shutil
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import PROJECTS_DIR, UPLOADS_DIR, ensure_directories

ALLOWED_MEDIA_EXTS = (".mp4", ".mp3")
RECORD_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,64}$")


def _force_remove_path(path: Path, retries: int = 8, delay: float = 0.15) -> bool:
    """Reliably delete a file or directory on Windows with brief retries for releasing media handles."""
    for attempt in range(retries):
        try:
            if not path.exists() and not path.is_symlink():
                return True
            if path.is_dir() and not path.is_symlink():
                shutil.rmtree(path)
            else:
                path.unlink(missing_ok=True)
            return True
        except OSError:
            gc.collect()
            if attempt < retries - 1:
                time.sleep(delay)
    return not path.exists()


def _now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _validate_record_id(record_id: str) -> str:
    if not RECORD_ID_RE.fullmatch(record_id or ""):
        raise ValueError("非法的历史记录 ID。")
    return record_id


def _media_file_exists(media_id: str | None) -> bool:
    if not media_id or not RECORD_ID_RE.fullmatch(media_id):
        return False
    return any((UPLOADS_DIR / f"{media_id}{ext}").is_file() for ext in ALLOWED_MEDIA_EXTS)


def _find_upload_files_for_media(media_id: str | None) -> list[Path]:
    if not media_id or not RECORD_ID_RE.fullmatch(str(media_id)):
        return []
    found: list[Path] = []
    seen: set[Path] = set()
    for candidate in UPLOADS_DIR.glob(f"{media_id}.*"):
        if candidate.is_file() and candidate not in seen:
            seen.add(candidate)
            found.append(candidate)
    exact = UPLOADS_DIR / str(media_id)
    if exact.is_file() and exact not in seen:
        found.append(exact)
    return found


def _compute_cache_stats() -> dict[str, int]:
    ensure_directories()
    total_bytes = 0
    upload_count = 0
    for f in PROJECTS_DIR.glob("*.json"):
        if f.is_file():
            try:
                total_bytes += f.stat().st_size
            except OSError:
                pass
    for f in UPLOADS_DIR.rglob("*"):
        if f.is_file():
            upload_count += 1
            try:
                total_bytes += f.stat().st_size
            except OSError:
                pass
    return {
        "cache_size_bytes": total_bytes,
        "upload_file_count": upload_count,
    }


def _to_summary(data: dict[str, Any]) -> dict[str, Any]:
    cues = data.get("cues") or []
    zh_filled = sum(1 for c in cues if isinstance(c, dict) and str(c.get("zh") or "").strip())
    media = data.get("media") if isinstance(data.get("media"), dict) else None
    media_id = media.get("media_id") if media else None
    media_exists = _media_file_exists(media_id)
    media_filename = str(media.get("filename") or "") if media else ""
    txt_filename = str(data.get("txt_filename") or "")
    title = str(data.get("title") or "").strip()
    if not title:
        title = media_filename or txt_filename or "未命名双语字幕项目"

    return {
        "id": str(data.get("id") or ""),
        "title": title,
        "created_at": str(data.get("created_at") or ""),
        "updated_at": str(data.get("updated_at") or ""),
        "txt_filename": txt_filename,
        "media_id": str(media_id or ""),
        "media_filename": media_filename,
        "media_type": str(media.get("media_type") or "") if media else "",
        "media_exists": media_exists,
        "cue_count": len(cues),
        "zh_filled_count": zh_filled,
        "strict_match": len(cues) > 0 and zh_filled == len(cues),
        "seg_mode": str(data.get("seg_mode") or "landscape"),
        "min_chars": int(data.get("min_chars") or 30),
        "max_chars": int(data.get("max_chars") or 80),
        "duration": media.get("duration") if media else None,
    }


def list_history_records() -> dict[str, Any]:
    ensure_directories()
    items: list[dict[str, Any]] = []
    for path in PROJECTS_DIR.glob("*.json"):
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("id"):
                items.append(_to_summary(data))
        except Exception:
            continue

    items.sort(key=lambda x: x.get("updated_at") or x.get("created_at") or "", reverse=True)
    return {
        "items": items,
        **_compute_cache_stats(),
    }


def get_history_record(record_id: str) -> dict[str, Any] | None:
    ensure_directories()
    safe_id = _validate_record_id(record_id)
    path = PROJECTS_DIR / f"{safe_id}.json"
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    summary = _to_summary(data)
    detail = {**data, **summary}
    if not summary["media_exists"]:
        detail["media"] = None
    return detail


def save_history_record(payload: dict[str, Any]) -> dict[str, Any]:
    ensure_directories()
    raw_id = str(payload.get("id") or "").strip()
    if raw_id:
        record_id = _validate_record_id(raw_id)
    else:
        record_id = f"h_{uuid.uuid4().hex[:12]}"

    path = PROJECTS_DIR / f"{record_id}.json"
    now = _now_iso()
    created_at = now
    if path.is_file():
        try:
            existing = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(existing, dict) and existing.get("created_at"):
                created_at = str(existing["created_at"])
        except Exception:
            pass

    media = payload.get("media") if isinstance(payload.get("media"), dict) else None
    media_filename = str(media.get("filename") or "") if media else ""
    txt_filename = str(payload.get("txt_filename") or "")
    title = str(payload.get("title") or "").strip() or media_filename or txt_filename or "未命名双语字幕项目"

    record = {
        "id": record_id,
        "title": title,
        "created_at": created_at,
        "updated_at": now,
        "txt_filename": txt_filename,
        "raw_english": str(payload.get("raw_english") or ""),
        "cleaned_english": str(payload.get("cleaned_english") or ""),
        "clean_options": payload.get("clean_options") or {},
        "clean_stats": payload.get("clean_stats"),
        "media": media,
        "chinese_text": str(payload.get("chinese_text") or ""),
        "style_hint": str(payload.get("style_hint") or ""),
        "glossary": str(payload.get("glossary") or ""),
        "seg_mode": str(payload.get("seg_mode") or "landscape"),
        "min_chars": int(payload.get("min_chars") or 30),
        "max_chars": int(payload.get("max_chars") or 80),
        "segmented_lines": list(payload.get("segmented_lines") or []),
        "seg_metrics": payload.get("seg_metrics"),
        "cues": list(payload.get("cues") or []),
        "verification": payload.get("verification"),
    }

    tmp_path = PROJECTS_DIR / f"{record_id}.json.tmp"
    tmp_path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(path)

    return {
        "item": _to_summary(record),
        **_compute_cache_stats(),
    }


def _is_media_referenced_elsewhere(media_id: str, exclude_record_id: str) -> bool:
    for path in PROJECTS_DIR.glob("*.json"):
        if not path.is_file() or path.stem == exclude_record_id:
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            media = data.get("media") if isinstance(data, dict) else None
            if isinstance(media, dict) and media.get("media_id") == media_id:
                return True
        except Exception:
            continue
    return False


def delete_history_record(record_id: str) -> dict[str, Any]:
    ensure_directories()
    safe_id = _validate_record_id(record_id)
    path = PROJECTS_DIR / f"{safe_id}.json"
    if not path.is_file():
        return {
            "deleted": False,
            "deleted_uploads": 0,
            "failed_uploads": [],
            **_compute_cache_stats(),
        }

    media_id = None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        media = data.get("media") if isinstance(data, dict) else None
        if isinstance(media, dict):
            media_id = media.get("media_id")
    except Exception:
        pass

    _force_remove_path(path)

    deleted_uploads = 0
    failed_uploads: list[str] = []

    # Delete the corresponding media file(s) in data/uploads/ unless still referenced by another record
    if media_id and not _is_media_referenced_elsewhere(str(media_id), safe_id):
        for media_path in _find_upload_files_for_media(str(media_id)):
            if _force_remove_path(media_path):
                deleted_uploads += 1
            else:
                failed_uploads.append(media_path.name)

    return {
        "deleted": True,
        "deleted_media_id": str(media_id or ""),
        "deleted_uploads": deleted_uploads,
        "failed_uploads": failed_uploads,
        **_compute_cache_stats(),
    }


def clear_all_history_and_cache() -> dict[str, Any]:
    ensure_directories()
    deleted_records = 0
    deleted_uploads = 0
    failed_uploads: list[str] = []

    for path in PROJECTS_DIR.iterdir():
        if path.is_file() and (path.suffix == ".json" or path.name.endswith(".json.tmp")):
            if _force_remove_path(path):
                if path.suffix == ".json":
                    deleted_records += 1

    # Completely empty the data/uploads directory (files and any subdirectories)
    for entry in list(UPLOADS_DIR.iterdir()):
        file_count = sum(1 for f in entry.rglob("*") if f.is_file()) if entry.is_dir() else 1
        if _force_remove_path(entry):
            deleted_uploads += file_count
        else:
            failed_uploads.append(entry.name)

    return {
        "deleted_records": deleted_records,
        "deleted_uploads": deleted_uploads,
        "failed_uploads": failed_uploads,
        **_compute_cache_stats(),
    }
