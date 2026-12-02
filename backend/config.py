from __future__ import annotations

import json
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MODELS_ROOT = PROJECT_ROOT / "models" / "whisperx"
DATA_ROOT = PROJECT_ROOT / "data"
UPLOADS_DIR = DATA_ROOT / "uploads"
PROJECTS_DIR = DATA_ROOT / "projects"
OUTPUTS_DIR = PROJECT_ROOT / "outputs"
SETTINGS_FILE = DATA_ROOT / "settings.json"
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"

WHISPERX_MODEL_TIERS: list[dict[str, Any]] = [
    {
        "id": "tiny",
        "label": "Tiny",
        "params": "39M",
        "disk_hint": "~75 MB",
        "speed": "极快",
        "accuracy": "基础",
        "recommended": "CPU 快速测试",
        "hf_repo": "Systran/faster-whisper-tiny",
    },
    {
        "id": "base",
        "label": "Base",
        "params": "74M",
        "disk_hint": "~145 MB",
        "speed": "很快",
        "accuracy": "良好",
        "recommended": "轻量英文音频",
        "hf_repo": "Systran/faster-whisper-base",
    },
    {
        "id": "small",
        "label": "Small",
        "params": "244M",
        "disk_hint": "~480 MB",
        "speed": "较快",
        "accuracy": "较好",
        "recommended": "CPU 日常推荐",
        "hf_repo": "Systran/faster-whisper-small",
    },
    {
        "id": "medium",
        "label": "Medium",
        "params": "769M",
        "disk_hint": "~1.5 GB",
        "speed": "中等",
        "accuracy": "高精度",
        "recommended": "中端 GPU / 高精度 CPU",
        "hf_repo": "Systran/faster-whisper-medium",
    },
    {
        "id": "large-v2",
        "label": "Large-v2",
        "params": "1.55B",
        "disk_hint": "~3.0 GB",
        "speed": "较慢",
        "accuracy": "极高",
        "recommended": "独立 GPU (6GB+ VRAM)",
        "hf_repo": "Systran/faster-whisper-large-v2",
    },
    {
        "id": "large-v3",
        "label": "Large-v3",
        "params": "1.55B",
        "disk_hint": "~3.0 GB",
        "speed": "较慢",
        "accuracy": "最高",
        "recommended": "独立 GPU (6GB+ VRAM)",
        "hf_repo": "Systran/faster-whisper-large-v3",
    },
    {
        "id": "large-v3-turbo",
        "label": "Large-v3-Turbo",
        "params": "809M",
        "disk_hint": "~1.6 GB",
        "speed": "快",
        "accuracy": "极高",
        "recommended": "速度与精度最佳平衡",
        "hf_repo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
    },
]

ALIGN_MODEL_DIR = MODELS_ROOT / "align"


def ensure_directories() -> None:
    """Ensure all required data, output, and per-tier WhisperX model directories exist."""
    DATA_ROOT.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    MODELS_ROOT.mkdir(parents=True, exist_ok=True)
    ALIGN_MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for tier in WHISPERX_MODEL_TIERS:
        (MODELS_ROOT / tier["id"]).mkdir(parents=True, exist_ok=True)


def get_tier_dir(tier: str) -> Path:
    valid_ids = {t["id"] for t in WHISPERX_MODEL_TIERS}
    if tier not in valid_ids:
        raise ValueError(f"Unsupported WhisperX model tier: {tier}. Allowed: {sorted(valid_ids)}")
    path = MODELS_ROOT / tier
    path.mkdir(parents=True, exist_ok=True)
    return path


DEFAULT_SETTINGS: dict[str, Any] = {
    "llm": {
        "base_url": "https://api.openai.com/v1",
        "api_key": "",
        "model": "gpt-4o-mini",
        "temperature": 0.3,
    },
    "whisperx": {
        "model_tier": "medium",
        "device": "auto",
        "compute_type": "auto",
        "batch_size": 8,
        "hf_endpoint": "https://hf-mirror.com",
        "refine_with_wav2vec2": True,
    },
}


def load_settings() -> dict[str, Any]:
    ensure_directories()
    if not SETTINGS_FILE.exists():
        return json.loads(json.dumps(DEFAULT_SETTINGS))
    try:
        saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return json.loads(json.dumps(DEFAULT_SETTINGS))
    merged = json.loads(json.dumps(DEFAULT_SETTINGS))
    for section in ("llm", "whisperx"):
        if isinstance(saved.get(section), dict):
            merged[section].update(saved[section])
    return merged


def save_settings(payload: dict[str, Any]) -> dict[str, Any]:
    ensure_directories()
    current = load_settings()
    for section in ("llm", "whisperx"):
        if isinstance(payload.get(section), dict):
            current[section].update(payload[section])
    SETTINGS_FILE.write_text(json.dumps(current, ensure_ascii=False, indent=2), encoding="utf-8")
    return current
