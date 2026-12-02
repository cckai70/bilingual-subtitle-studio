from __future__ import annotations

import mimetypes
import re
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .config import (
    FRONTEND_DIST_DIR,
    OUTPUTS_DIR,
    UPLOADS_DIR,
    ensure_directories,
    load_settings,
    save_settings,
)
from .history_service import (
    clear_all_history_and_cache,
    delete_history_record,
    get_history_record,
    list_history_records,
    save_history_record,
)
from .llm_service import (
    align_bilingual_chinese,
    list_remote_models,
    segment_english_text,
    test_llm_connection,
    translate_full_text,
)
from .models_schema import (
    AlignRequest,
    BilingualAlignRequest,
    CleanOptions,
    CleanTextRequest,
    ExportSRTRequest,
    HistorySaveRequest,
    InstallEnvRequest,
    ModelDownloadRequest,
    SegmentRequest,
    SettingsPayload,
    TestLLMRequest,
    TranslateRequest,
)
from .srt_utils import build_srt
from .text_cleaner import clean_english_transcript
from .whisperx_service import (
    check_runtime_environment,
    get_active_download_job,
    get_active_install_job,
    get_job,
    get_media_duration_seconds,
    list_model_tiers,
    start_alignment_job,
    start_env_install_job,
    start_model_download_job,
)

ensure_directories()

app = FastAPI(title="双语字幕工作台 API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Saved-Filename"],
)

ALLOWED_MEDIA_EXTS = {".mp4", ".mp3"}


def _resolve_media_path(media_id: str) -> Path:
    if not re.fullmatch(r"[a-zA-Z0-9_-]{4,64}", media_id):
        raise HTTPException(status_code=400, detail="非法的媒体 ID。")
    for ext in ALLOWED_MEDIA_EXTS:
        candidate = UPLOADS_DIR / f"{media_id}{ext}"
        if candidate.is_file():
            return candidate
    raise HTTPException(status_code=404, detail="未找到对应的媒体文件，请重新上传。")


# ========================
# Health & Settings
# ========================
@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "env": check_runtime_environment()}


@app.get("/api/settings")
async def api_get_settings() -> dict[str, Any]:
    return load_settings()


@app.post("/api/settings")
async def api_save_settings(payload: SettingsPayload) -> dict[str, Any]:
    data = payload.model_dump(exclude_none=True)
    return save_settings(data)


# ========================
# History & Cache Management
# ========================
@app.get("/api/history")
async def api_list_history() -> dict[str, Any]:
    return list_history_records()


@app.get("/api/history/{record_id}")
async def api_get_history(record_id: str) -> dict[str, Any]:
    try:
        record = get_history_record(record_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not record:
        raise HTTPException(status_code=404, detail="历史记录不存在或已被删除。")
    return record


@app.post("/api/history")
async def api_save_history(req: HistorySaveRequest) -> dict[str, Any]:
    try:
        return save_history_record(req.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/history/{record_id}")
async def api_delete_history(record_id: str) -> dict[str, Any]:
    try:
        return delete_history_record(record_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/history")
async def api_clear_all_history() -> dict[str, Any]:
    return clear_all_history_and_cache()


# ========================
# Step 1: Upload TXT + Media (MP4 / MP3) & Clean Text
# ========================
@app.post("/api/upload/txt")
async def upload_txt(file: UploadFile = File(...)) -> dict[str, Any]:
    filename = file.filename or "transcript.txt"
    ext = Path(filename).suffix.lower()
    if ext not in {".txt", ".srt", ".vtt", ".md", ""}:
        raise HTTPException(status_code=400, detail="请上传英文文本文件（.txt）。")

    raw_bytes = await file.read()
    raw_text = None
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            raw_text = raw_bytes.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if raw_text is None:
        raise HTTPException(status_code=400, detail="无法识别文本编码，请使用 UTF-8 编码的 TXT 文件。")

    cleaned = clean_english_transcript(raw_text, CleanOptions())
    return {
        "filename": filename,
        "raw_text": raw_text,
        **cleaned,
    }


@app.post("/api/clean-text")
async def api_clean_text(req: CleanTextRequest) -> dict[str, Any]:
    return clean_english_transcript(req.raw_text, req.options)


@app.post("/api/upload/media")
async def upload_media(file: UploadFile = File(...)) -> dict[str, Any]:
    filename = file.filename or "media.mp4"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_MEDIA_EXTS:
        raise HTTPException(status_code=400, detail="仅支持上传 MP4 或 MP3 格式的媒体文件。")

    media_id = f"m_{uuid.uuid4().hex[:12]}"
    dest = UPLOADS_DIR / f"{media_id}{ext}"

    size = 0
    with dest.open("wb") as out:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
            size += len(chunk)

    duration = get_media_duration_seconds(dest)
    media_type = "video" if ext == ".mp4" else "audio"
    return {
        "media_id": media_id,
        "filename": filename,
        "ext": ext,
        "media_type": media_type,
        "size_bytes": size,
        "duration": round(duration, 3) if duration is not None else None,
        "url": f"/api/media/{media_id}",
    }


@app.get("/api/media/{media_id}")
async def stream_media(media_id: str, request: Request) -> Response:
    """Serve uploaded MP4/MP3 with HTTP Range support for smooth seeking in HTML5 player."""
    path = _resolve_media_path(media_id)
    file_size = path.stat().st_size
    content_type = mimetypes.guess_type(str(path))[0] or (
        "video/mp4" if path.suffix.lower() == ".mp4" else "audio/mpeg"
    )

    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(path, media_type=content_type, headers={"Accept-Ranges": "bytes"})

    m = re.match(r"bytes=(\d*)-(\d*)", range_header)
    if not m:
        return FileResponse(path, media_type=content_type, headers={"Accept-Ranges": "bytes"})

    start = int(m.group(1)) if m.group(1) else 0
    end = int(m.group(2)) if m.group(2) else file_size - 1
    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        raise HTTPException(status_code=416, detail="Requested Range Not Satisfiable")

    chunk_len = end - start + 1

    def iterfile():
        with path.open("rb") as f:
            f.seek(start)
            remaining = chunk_len
            while remaining > 0:
                data = f.read(min(65536, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_len),
    }
    return StreamingResponse(iterfile(), status_code=206, media_type=content_type, headers=headers)


# ========================
# LLM Connectivity & Step 2 / Step 3 / Step 5
# ========================
@app.post("/api/llm/test")
async def api_test_llm(req: TestLLMRequest) -> dict[str, Any]:
    try:
        return await test_llm_connection(req.llm)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/llm/models")
async def api_list_llm_models(req: TestLLMRequest) -> dict[str, Any]:
    try:
        models = await list_remote_models(req.llm)
        return {"models": models}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/step2/translate")
async def api_step2_translate(req: TranslateRequest) -> dict[str, Any]:
    try:
        return await translate_full_text(
            llm=req.llm,
            english_text=req.english_text,
            style_hint=req.style_hint,
            glossary=req.glossary,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/step3/segment")
async def api_step3_segment(req: SegmentRequest) -> dict[str, Any]:
    try:
        return await segment_english_text(
            llm=req.llm,
            english_text=req.english_text,
            mode=req.mode,
            min_chars=req.min_chars,
            max_chars=req.max_chars,
            overflow_ratio=req.overflow_ratio,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/step5/bilingual")
async def api_step5_bilingual(req: BilingualAlignRequest) -> dict[str, Any]:
    try:
        return await align_bilingual_chinese(
            llm=req.llm,
            chinese_text=req.chinese_text,
            cues=req.cues,
            strip_trailing_punctuation=req.strip_trailing_punctuation,
            style_hint=req.style_hint,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ========================
# WhisperX Local Models & Step 4 Forced Alignment
# ========================
@app.get("/api/whisperx/status")
async def api_whisperx_status() -> dict[str, Any]:
    return {
        "env": check_runtime_environment(),
        "tiers": list_model_tiers(),
        "active_install_job": get_active_install_job(),
        "active_download_job": get_active_download_job(),
    }


@app.post("/api/whisperx/install-env")
async def api_whisperx_install_env(req: InstallEnvRequest) -> dict[str, Any]:
    try:
        job_id = start_env_install_job(mode=req.mode, pip_mirror=req.pip_mirror)
        return {"job_id": job_id}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/whisperx/download")
async def api_whisperx_download(req: ModelDownloadRequest) -> dict[str, Any]:
    try:
        job_id = start_model_download_job(
            tier=req.tier,
            hf_endpoint=req.hf_endpoint,
            include_align_model=req.include_align_model,
        )
        return {"job_id": job_id}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/step4/align")
async def api_step4_align(req: AlignRequest) -> dict[str, Any]:
    media_path = _resolve_media_path(req.media_id)
    try:
        job_id = start_alignment_job(media_path=media_path, lines=req.lines, cfg=req.whisperx)
        return {"job_id": job_id}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/jobs/{job_id}")
async def api_job_status(job_id: str) -> dict[str, Any]:
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在或已过期。")
    return job


# ========================
# SRT Export
# ========================
@app.post("/api/export/srt")
async def api_export_srt(req: ExportSRTRequest) -> Response:
    srt_text = build_srt(req.cues, layout=req.layout)
    encoded = ("\ufeff" + srt_text).encode("utf-8") if req.utf8_bom else srt_text.encode("utf-8")
    safe_name = re.sub(r"[^a-zA-Z0-9._\-\u4e00-\u9fff]+", "_", req.filename or "subtitles.srt").strip("._")
    if not safe_name:
        safe_name = "subtitles.srt"
    if not safe_name.lower().endswith(".srt"):
        safe_name += ".srt"

    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    saved_file = OUTPUTS_DIR / safe_name
    saved_file.write_bytes(encoded)

    encoded_name = quote(safe_name)
    return Response(
        content=encoded,
        media_type="application/x-subrip; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="subtitles.srt"; filename*=UTF-8\'\'{encoded_name}',
            "X-Saved-Filename": encoded_name,
        },
    )


# ========================
# Serve Built Frontend SPA (when frontend/dist exists)
# ========================
if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    _dist_root = FRONTEND_DIST_DIR.resolve()

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> Response:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        if full_path:
            candidate = (_dist_root / full_path).resolve()
            if candidate.is_relative_to(_dist_root) and candidate.is_file():
                return FileResponse(candidate)
        index_html = _dist_root / "index.html"
        if index_html.is_file():
            return FileResponse(
                index_html,
                headers={
                    "Cache-Control": "no-cache, no-store, must-revalidate",
                    "Pragma": "no-cache",
                    "Expires": "0",
                },
            )
        raise HTTPException(status_code=404, detail="Frontend not built yet.")
