from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class LLMConfig(BaseModel):
    base_url: str = Field(default="https://api.openai.com/v1", description="OpenAI-compatible API base URL")
    api_key: str = Field(default="", description="API Key")
    model: str = Field(default="gpt-4o-mini", description="Model identifier")
    temperature: float = Field(default=0.3, ge=0.0, le=2.0)


class WhisperXConfig(BaseModel):
    model_tier: str = Field(default="medium")
    device: Literal["auto", "cpu", "cuda"] = "auto"
    compute_type: Literal["auto", "int8", "float16", "float32"] = "auto"
    batch_size: int = Field(default=8, ge=1, le=64)
    hf_endpoint: str = Field(default="https://hf-mirror.com")
    refine_with_wav2vec2: bool = Field(default=True)


class SettingsPayload(BaseModel):
    llm: LLMConfig | None = None
    whisperx: WhisperXConfig | None = None


class CleanOptions(BaseModel):
    remove_chevrons: bool = True
    remove_bracket_tags: bool = True
    remove_paren_sound_cues: bool = True
    remove_music_symbols: bool = True
    remove_timestamps: bool = True
    remove_speaker_labels: bool = False
    normalize_whitespace: bool = True


class CleanTextRequest(BaseModel):
    raw_text: str
    options: CleanOptions = Field(default_factory=CleanOptions)


class TestLLMRequest(BaseModel):
    llm: LLMConfig


class TranslateRequest(BaseModel):
    llm: LLMConfig
    english_text: str
    style_hint: str = Field(default="视频口语自然流畅，准确传神，避免生硬机翻")
    glossary: str = Field(default="")


class SegmentRequest(BaseModel):
    llm: LLMConfig
    english_text: str
    mode: Literal["portrait", "landscape", "custom"] = "landscape"
    min_chars: int = Field(default=30, ge=1, le=200)
    max_chars: int = Field(default=80, ge=10, le=240)
    overflow_ratio: float = Field(default=0.20, ge=0.0, le=0.5)


class SubtitleCue(BaseModel):
    index: int
    start: float
    end: float
    en: str
    zh: str = ""


class AlignRequest(BaseModel):
    media_id: str
    lines: list[str]
    whisperx: WhisperXConfig = Field(default_factory=WhisperXConfig)


class BilingualAlignRequest(BaseModel):
    llm: LLMConfig
    chinese_text: str
    cues: list[SubtitleCue]
    strip_trailing_punctuation: bool = True
    style_hint: str = Field(default="")


class ExportSRTRequest(BaseModel):
    cues: list[SubtitleCue]
    layout: Literal["zh_en", "en_zh", "en_only", "zh_only"] = "en_zh"
    utf8_bom: bool = True
    filename: str = "bilingual_subtitles.srt"


class ModelDownloadRequest(BaseModel):
    tier: str
    hf_endpoint: str = "https://hf-mirror.com"
    include_align_model: bool = True


class InstallEnvRequest(BaseModel):
    mode: Literal["cpu", "cuda"] = "cpu"
    pip_mirror: str = ""


class HistorySaveRequest(BaseModel):
    id: str | None = None
    title: str = ""
    txt_filename: str = ""
    raw_english: str = ""
    cleaned_english: str = ""
    clean_options: dict = Field(default_factory=dict)
    clean_stats: dict | None = None
    media: dict | None = None
    chinese_text: str = ""
    style_hint: str = ""
    glossary: str = ""
    seg_mode: Literal["portrait", "landscape", "custom"] = "landscape"
    min_chars: int = 30
    max_chars: int = 80
    segmented_lines: list[str] = Field(default_factory=list)
    seg_metrics: dict | None = None
    cues: list[SubtitleCue] = Field(default_factory=list)
    verification: dict | None = None

