from __future__ import annotations

import collections
import contextlib
import difflib
import importlib
import importlib.metadata
import io
import math
import os
import pickle
import re
import shutil
import subprocess
import sys
import sysconfig
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Iterator

from .config import ALIGN_MODEL_DIR, MODELS_ROOT, PROJECT_ROOT, WHISPERX_MODEL_TIERS, ensure_directories, get_tier_dir
from .models_schema import WhisperXConfig


# In-memory background job registry for alignment & model downloads
_JOBS: dict[str, dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()


def _update_job(job_id: str, **kwargs: Any) -> None:
    with _JOBS_LOCK:
        if job_id in _JOBS:
            _JOBS[job_id].update(kwargs)
            _JOBS[job_id]["updated_at"] = time.time()


def get_job(job_id: str) -> dict[str, Any] | None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        return dict(job) if job else None


def _dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for p in path.rglob("*"):
        if p.is_file():
            try:
                total += p.stat().st_size
            except OSError:
                pass
    return total


def _format_bytes(num: int) -> str:
    if num <= 0:
        return "0 B"
    for unit in ("B", "KB", "MB", "GB"):
        if num < 1024 or unit == "GB":
            return f"{num:.1f} {unit}" if unit != "B" else f"{num} B"
        num /= 1024
    return f"{num:.1f} GB"


def find_local_ct2_model_dir(tier_dir: Path) -> Path | None:
    """Detect if a CTranslate2 Whisper model (model.bin) exists inside tier_dir."""
    if not tier_dir.exists():
        return None
    if (tier_dir / "model.bin").is_file():
        return tier_dir
    for candidate in tier_dir.rglob("model.bin"):
        if candidate.is_file():
            return candidate.parent
    return None


def is_align_model_ready() -> bool:
    if not ALIGN_MODEL_DIR.exists():
        return False
    for ext in ("*.pth", "*.pt", "*.bin", "*.safetensors"):
        if any(ALIGN_MODEL_DIR.rglob(ext)):
            return True
    return False


def get_active_install_job() -> dict[str, Any] | None:
    with _JOBS_LOCK:
        candidates = [j for j in _JOBS.values() if j.get("type") == "install_env"]
        if not candidates:
            return None
        candidates.sort(key=lambda x: x.get("created_at", 0), reverse=True)
        return dict(candidates[0])


def get_active_download_job() -> dict[str, Any] | None:
    with _JOBS_LOCK:
        candidates = [
            j
            for j in _JOBS.values()
            if j.get("type") == "download" and j.get("status") in ("queued", "running")
        ]
        if not candidates:
            return None
        candidates.sort(key=lambda x: x.get("created_at", 0), reverse=True)
        return dict(candidates[0])


def _detect_nvidia_gpu() -> bool:
    nvidia_smi = shutil.which("nvidia-smi")
    if not nvidia_smi:
        return False
    try:
        res = subprocess.run([nvidia_smi, "-L"], capture_output=True, text=True, timeout=5)
        return res.returncode == 0 and "GPU" in (res.stdout or "")
    except Exception:
        return False


def check_runtime_environment() -> dict[str, Any]:
    """
    Inspect local Python environment for WhisperX, PyTorch, CUDA, and FFmpeg.
    Uses importlib.metadata instead of importing torch/whisperx eagerly, so Windows
    DLL files in site-packages are never locked while pip is installing or upgrading.
    """
    importlib.invalidate_caches()
    ffmpeg_path = shutil.which("ffmpeg")
    whisperx_installed = False
    whisperx_version = None
    torch_installed = False
    torch_version = None
    cuda_available = False
    cuda_device_name = None

    try:
        torch_version = importlib.metadata.version("torch")
        torch_installed = True
    except importlib.metadata.PackageNotFoundError:
        torch_installed = False

    try:
        whisperx_version = importlib.metadata.version("whisperx")
        whisperx_installed = True
    except importlib.metadata.PackageNotFoundError:
        whisperx_installed = False

    nvidia_gpu_detected = _detect_nvidia_gpu()

    # Only query torch.cuda if torch is already loaded in-process (never trigger DLL load during status check)
    if "torch" in sys.modules:
        try:
            torch_mod = sys.modules["torch"]
            cuda_available = bool(torch_mod.cuda.is_available())
            if cuda_available:
                cuda_device_name = torch_mod.cuda.get_device_name(0)
        except Exception:
            pass
    elif torch_installed and nvidia_gpu_detected and torch_version and "+cu" in torch_version:
        cuda_available = True

    return {
        "whisperx_installed": whisperx_installed,
        "whisperx_version": whisperx_version,
        "torch_installed": torch_installed,
        "torch_version": torch_version,
        "cuda_available": cuda_available,
        "cuda_device_name": cuda_device_name,
        "nvidia_gpu_detected": cuda_available or nvidia_gpu_detected,
        "ffmpeg_available": bool(ffmpeg_path),
        "ffmpeg_path": ffmpeg_path,
        "models_root": str(MODELS_ROOT),
        "align_dir": str(ALIGN_MODEL_DIR),
        "align_model_ready": is_align_model_ready(),
        "align_dir_size": _format_bytes(_dir_size_bytes(ALIGN_MODEL_DIR)),
    }


def list_model_tiers() -> list[dict[str, Any]]:
    ensure_directories()
    result: list[dict[str, Any]] = []
    for meta in WHISPERX_MODEL_TIERS:
        tier_dir = get_tier_dir(meta["id"])
        local_model_path = find_local_ct2_model_dir(tier_dir)
        size_bytes = _dir_size_bytes(tier_dir)
        result.append(
            {
                **meta,
                "folder_path": str(tier_dir),
                "ready": local_model_path is not None,
                "local_model_path": str(local_model_path) if local_model_path else None,
                "size_bytes": size_bytes,
                "size_display": _format_bytes(size_bytes),
            }
        )
    return result


def get_media_duration_seconds(media_path: Path) -> float | None:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return None
    try:
        out = subprocess.check_output(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(media_path),
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=15,
        ).strip()
        return float(out)
    except Exception:
        return None


def _resolve_device_and_compute(cfg: WhisperXConfig) -> tuple[str, str]:
    import torch  # type: ignore

    if cfg.device == "auto":
        device = "cuda" if torch.cuda.is_available() else "cpu"
    else:
        device = cfg.device
        if device == "cuda" and not torch.cuda.is_available():
            device = "cpu"

    if cfg.compute_type == "auto":
        compute_type = "float16" if device == "cuda" else "int8"
    else:
        compute_type = cfg.compute_type
        if device == "cpu" and compute_type == "float16":
            compute_type = "int8"

    return device, compute_type


def _norm_token(word: str) -> str:
    return re.sub(r"[^a-z0-9']", "", word.lower())


def _tokenize_line_words(line: str) -> list[str]:
    return [t for t in (_norm_token(w) for w in re.findall(r"[A-Za-z0-9']+", line)) if t]


def map_lines_to_word_timestamps(
    lines: list[str],
    aligned_words: list[dict[str, Any]],
    total_duration: float,
) -> list[dict[str, Any]]:
    """
    Map Step-3 segmented English lines onto WhisperX word-level timestamps using
    SequenceMatcher DP alignment + monotonic interpolation, preserving exact cue count.
    """
    # 1. Clean & interpolate any WhisperX words missing timestamps
    def _clean_ts(val: Any) -> float | None:
        if val is None:
            return None
        try:
            f = float(val)
            return None if (math.isnan(f) or math.isinf(f)) else f
        except (TypeError, ValueError):
            return None

    clean_wx: list[dict[str, Any]] = []
    for w in aligned_words:
        tok = _norm_token(str(w.get("word", "")))
        if not tok:
            continue
        clean_wx.append(
            {
                "tok": tok,
                "start": _clean_ts(w.get("start")),
                "end": _clean_ts(w.get("end")),
            }
        )

    # Fill missing start/end in WhisperX words
    for i, item in enumerate(clean_wx):
        if item["start"] is None or item["end"] is None:
            prev_end = None
            for p in range(i - 1, -1, -1):
                if clean_wx[p]["end"] is not None:
                    prev_end = clean_wx[p]["end"]
                    break
            next_start = None
            for n in range(i + 1, len(clean_wx)):
                if clean_wx[n]["start"] is not None:
                    next_start = clean_wx[n]["start"]
                    break
            lo = prev_end if prev_end is not None else 0.0
            hi = next_start if next_start is not None else max(lo + 0.25, total_duration)
            item["start"] = lo
            item["end"] = max(lo + 0.05, min(hi, lo + 0.35))

    # 2. Flatten Step-3 lines into tokens
    line_tokens: list[list[str]] = [_tokenize_line_words(line) for line in lines]
    flat_target: list[str] = []
    line_spans: list[tuple[int, int]] = []
    for toks in line_tokens:
        s_idx = len(flat_target)
        flat_target.extend(toks)
        line_spans.append((s_idx, len(flat_target)))

    # Fallback if WhisperX returned no aligned words or target has no words
    if not clean_wx or not flat_target:
        dur = max(total_duration, len(lines) * 2.0)
        weights = [max(len(line), 1) for line in lines]
        total_w = sum(weights)
        cues: list[dict[str, Any]] = []
        cursor = 0.0
        for idx, (line, w) in enumerate(zip(lines, weights), start=1):
            span = dur * (w / total_w)
            cues.append(
                {
                    "index": idx,
                    "start": round(cursor, 3),
                    "end": round(cursor + span, 3),
                    "en": line.strip(),
                    "zh": "",
                }
            )
            cursor += span
        return cues

    wx_tokens = [w["tok"] for w in clean_wx]
    matcher = difflib.SequenceMatcher(None, flat_target, wx_tokens, autojunk=False)

    # Anchor matched tokens directly to WhisperX word timestamps
    tok_starts: list[float | None] = [None] * len(flat_target)
    tok_ends: list[float | None] = [None] * len(flat_target)

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for offset in range(i2 - i1):
                tok_starts[i1 + offset] = clean_wx[j1 + offset]["start"]
                tok_ends[i1 + offset] = clean_wx[j1 + offset]["end"]
        elif tag == "replace" and (i2 - i1) > 0 and (j2 - j1) > 0:
            # Distribute replacement span evenly across the corresponding audio segment
            seg_start = clean_wx[j1]["start"]
            seg_end = clean_wx[j2 - 1]["end"]
            count = i2 - i1
            step = max(0.02, (seg_end - seg_start) / count)
            for offset in range(count):
                tok_starts[i1 + offset] = seg_start + offset * step
                tok_ends[i1 + offset] = min(seg_end, seg_start + (offset + 1) * step)

    # Interpolate any remaining unmatched target tokens between nearest anchors
    n_toks = len(flat_target)
    i = 0
    while i < n_toks:
        if tok_starts[i] is not None:
            i += 1
            continue
        run_start = i
        while i < n_toks and tok_starts[i] is None:
            i += 1
        run_end = i  # exclusive

        left_time = tok_ends[run_start - 1] if run_start > 0 and tok_ends[run_start - 1] is not None else 0.0
        right_time = (
            tok_starts[run_end]
            if run_end < n_toks and tok_starts[run_end] is not None
            else max(left_time + 0.3 * (run_end - run_start), total_duration)
        )
        if right_time <= left_time:
            right_time = left_time + 0.25 * (run_end - run_start)
        step = (right_time - left_time) / (run_end - run_start)
        for k in range(run_start, run_end):
            tok_starts[k] = left_time + (k - run_start) * step
            tok_ends[k] = left_time + (k - run_start + 1) * step

    # Build per-line cues from first/last token timestamps
    raw_cues: list[dict[str, Any]] = []
    last_end = 0.0
    for line_idx, (line, (s_idx, e_idx)) in enumerate(zip(lines, line_spans), start=1):
        if s_idx < e_idx:
            st = float(tok_starts[s_idx] or last_end)
            ed = float(tok_ends[e_idx - 1] or (st + 1.0))
        else:
            st = last_end
            ed = min(total_duration, st + 1.2)
        if st < last_end:
            st = last_end
        if ed <= st + 0.15:
            ed = st + 0.4
        if total_duration > 0:
            ed = min(ed, total_duration)
            if ed <= st:
                st = max(0.0, ed - 0.2)
        last_end = ed
        raw_cues.append(
            {
                "index": line_idx,
                "start": round(st, 3),
                "end": round(ed, 3),
                "en": line.strip(),
                "zh": "",
            }
        )

    # Final non-overlap & natural readability pass
    for idx in range(len(raw_cues)):
        if idx > 0 and raw_cues[idx]["start"] < raw_cues[idx - 1]["end"]:
            mid = round((raw_cues[idx - 1]["end"] + raw_cues[idx]["start"]) / 2.0, 3)
            raw_cues[idx - 1]["end"] = max(raw_cues[idx - 1]["start"] + 0.15, mid)
            raw_cues[idx]["start"] = raw_cues[idx - 1]["end"]
        if raw_cues[idx]["end"] <= raw_cues[idx]["start"] + 0.15:
            raw_cues[idx]["end"] = round(raw_cues[idx]["start"] + 0.35, 3)

    return raw_cues


_DEFAULT_HF_ENDPOINT = "https://huggingface.co"


def _normalize_hf_endpoint(hf_endpoint: str) -> str:
    cleaned = (hf_endpoint or "").strip().rstrip("/")
    return cleaned or _DEFAULT_HF_ENDPOINT


def _sync_hf_hub_endpoint(endpoint: str, disable_xet: bool | None = None) -> None:
    """Update huggingface_hub's cached ENDPOINT, URL template, and Xet toggle across loaded modules."""
    template = endpoint + "/{repo_id}/resolve/{revision}/{filename}"
    for mod_name in ("huggingface_hub.constants", "huggingface_hub.file_download"):
        mod = sys.modules.get(mod_name)
        if mod is None:
            continue
        if hasattr(mod, "ENDPOINT"):
            try:
                mod.ENDPOINT = endpoint
            except Exception:
                pass
        if hasattr(mod, "HUGGINGFACE_CO_URL_TEMPLATE"):
            try:
                mod.HUGGINGFACE_CO_URL_TEMPLATE = template
            except Exception:
                pass
        if disable_xet is not None and hasattr(mod, "HF_HUB_DISABLE_XET"):
            try:
                mod.HF_HUB_DISABLE_XET = disable_xet
            except Exception:
                pass


@contextlib.contextmanager
def _hf_endpoint_context(hf_endpoint: str, disable_xet: bool = False) -> Iterator[str]:
    """Temporarily apply HF_ENDPOINT (and optional HF_HUB_DISABLE_XET) to env and loaded huggingface_hub modules."""
    endpoint = _normalize_hf_endpoint(hf_endpoint)
    old_env = os.environ.get("HF_ENDPOINT")
    old_xet_env = os.environ.get("HF_HUB_DISABLE_XET")
    hf_constants = sys.modules.get("huggingface_hub.constants")
    old_const = getattr(hf_constants, "ENDPOINT", None) if hf_constants is not None else None
    old_xet_const = getattr(hf_constants, "HF_HUB_DISABLE_XET", None) if hf_constants is not None else None
    try:
        os.environ["HF_ENDPOINT"] = endpoint
        if disable_xet:
            os.environ["HF_HUB_DISABLE_XET"] = "1"
        _sync_hf_hub_endpoint(endpoint, disable_xet=True if disable_xet else None)
        yield endpoint
    finally:
        if old_env is None:
            os.environ.pop("HF_ENDPOINT", None)
        else:
            os.environ["HF_ENDPOINT"] = old_env
        if disable_xet:
            if old_xet_env is None:
                os.environ.pop("HF_HUB_DISABLE_XET", None)
            else:
                os.environ["HF_HUB_DISABLE_XET"] = old_xet_env
        _sync_hf_hub_endpoint(
            old_const or old_env or _DEFAULT_HF_ENDPOINT,
            disable_xet=old_xet_const if disable_xet else None,
        )


class _NullTqdmWriter(io.TextIOBase):
    def write(self, s: str) -> int:
        return len(s)

    def flush(self) -> None:
        return None


_NULL_TQDM_WRITER = _NullTqdmWriter()


def _make_snapshot_tqdm_class(
    job_id: str,
    repo_id: str,
    endpoint: str,
    start_pct: int = 12,
    end_pct: int = 68,
) -> type[Any]:
    """Build a tqdm_class compatible with huggingface_hub 0.x and 2.x that streams live byte/file progress."""
    from tqdm.auto import tqdm as base_auto_tqdm  # type: ignore

    try:
        from huggingface_hub.utils import tqdm as hf_base_tqdm  # type: ignore
    except Exception:
        hf_base_tqdm = base_auto_tqdm

    state_lock = threading.Lock()
    byte_bars: dict[int, tuple[int, int]] = {}
    file_bars: dict[int, tuple[int, int]] = {}
    started_at = time.monotonic()
    last_emit = [0.0]

    def _emit_progress(force: bool = False) -> None:
        now = time.monotonic()
        with state_lock:
            if not force and (now - last_emit[0]) < 0.35:
                return
            total_bytes = sum(t for _, t in byte_bars.values() if t > 0)
            done_bytes = sum(n for n, _ in byte_bars.values())
            total_files = sum(t for _, t in file_bars.values() if t > 0)
            done_files = sum(n for n, _ in file_bars.values())
            last_emit[0] = now

        elapsed = max(0.2, now - started_at)
        if total_bytes > 0 and done_bytes > 0:
            clamped_done = min(done_bytes, total_bytes)
            ratio = clamped_done / total_bytes
            pct = start_pct + int(round((end_pct - start_pct) * ratio))
            speed = done_bytes / elapsed
            _update_job(
                job_id,
                progress=min(end_pct, max(start_pct, pct)),
                message=(
                    f"正在从 {endpoint} 下载 {repo_id}："
                    f"{_format_bytes(clamped_done)} / {_format_bytes(total_bytes)} "
                    f"（{ratio * 100:.1f}%，{_format_bytes(int(speed))}/s）..."
                ),
            )
        elif done_bytes > 0:
            speed = done_bytes / elapsed
            _update_job(
                job_id,
                progress=max(start_pct, start_pct + 4),
                message=(
                    f"正在从 {endpoint} 下载 {repo_id}："
                    f"已接收 {_format_bytes(done_bytes)}（{_format_bytes(int(speed))}/s）..."
                ),
            )
        elif total_files > 0 and done_files > 0:
            ratio = min(1.0, done_files / total_files)
            pct = start_pct + int(round((end_pct - start_pct) * ratio))
            _update_job(
                job_id,
                progress=min(end_pct, max(start_pct, pct)),
                message=f"正在从 {endpoint} 校验/同步 {repo_id}：已完成 {done_files}/{total_files} 个文件...",
            )

    class _JobProgressTqdm(hf_base_tqdm):  # type: ignore[misc, valid-type]
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            bar_name = str(kwargs.pop("name", "") or "")
            self._is_transfer_bar = bar_name == "huggingface_hub.snapshot_download.transfer"
            self._is_byte_bar = (kwargs.get("unit") == "B") and not self._is_transfer_bar
            self._is_file_bar = not self._is_byte_bar and not self._is_transfer_bar
            kwargs["disable"] = False
            kwargs["file"] = _NULL_TQDM_WRITER
            # Call tqdm.auto.tqdm.__init__ directly so HF_HUB_DISABLE_PROGRESS_BARS never disables tracking
            base_auto_tqdm.__init__(self, *args, **kwargs)
            self._sync_bar_state(force=False)

        def _sync_bar_state(self, force: bool = False) -> None:
            if self._is_transfer_bar:
                return
            n_val = int(max(0, getattr(self, "n", 0) or 0))
            t_val = int(max(0, getattr(self, "total", 0) or 0))
            bar_id = id(self)
            with state_lock:
                if self._is_byte_bar:
                    byte_bars[bar_id] = (n_val, t_val)
                elif self._is_file_bar and t_val > 0:
                    file_bars[bar_id] = (n_val, t_val)
            _emit_progress(force=force)

        def update(self, n: int | float | None = 1) -> bool | None:
            res = super().update(n)
            self._sync_bar_state(force=False)
            return res

        def refresh(self, *args: Any, **kwargs: Any) -> Any:
            res = super().refresh(*args, **kwargs)
            self._sync_bar_state(force=False)
            return res

        def close(self) -> None:
            self._sync_bar_state(force=True)
            super().close()

    return _JobProgressTqdm


def _is_network_or_ssl_error(exc: Exception) -> bool:
    keywords = (
        "unexpected_eof",
        "ssl",
        "connecterror",
        "connectionerror",
        "proxyerror",
        "timed out",
        "timeout",
        "connection reset",
        "eof occurred",
        "cannot find the appropriate snapshot folder",
        "cannot find the requested files in the local cache",
        "distant resource does not seem to be on huggingface.co",
        "filemetadataerror",
        "localentrynotfounderror",
    )
    cur: BaseException | None = exc
    seen: set[int] = set()
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        text = f"{type(cur).__name__}: {cur}".lower()
        if any(k in text for k in keywords):
            return True
        cur = cur.__cause__ or cur.__context__
    return False


_ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def _strip_ansi(text: str) -> str:
    return _ANSI_ESCAPE_RE.sub("", text or "")


def _patch_torchaudio_compat() -> None:
    """
    Restore legacy torchaudio attributes removed in torchaudio >= 2.9 (e.g. AudioMetaData,
    list_audio_backends) that pyannote.audio / whisperx still reference at import or init time.
    """
    try:
        import torchaudio  # type: ignore
    except ImportError:
        return

    if not hasattr(torchaudio, "AudioMetaData"):
        class _CompatAudioMetaData:
            def __init__(
                self,
                sample_rate: int = 16000,
                num_frames: int = 0,
                num_channels: int = 1,
                bits_per_sample: int = 16,
                encoding: str = "PCM_S",
            ) -> None:
                self.sample_rate = sample_rate
                self.num_frames = num_frames
                self.num_channels = num_channels
                self.bits_per_sample = bits_per_sample
                self.encoding = encoding

            def __repr__(self) -> str:
                return (
                    f"AudioMetaData(sample_rate={self.sample_rate}, num_frames={self.num_frames}, "
                    f"num_channels={self.num_channels}, bits_per_sample={self.bits_per_sample}, "
                    f"encoding={self.encoding})"
                )

        torchaudio.AudioMetaData = _CompatAudioMetaData  # type: ignore[attr-defined]

    if not hasattr(torchaudio, "list_audio_backends"):
        torchaudio.list_audio_backends = lambda: ["soundfile"]  # type: ignore[attr-defined]
    if not hasattr(torchaudio, "get_audio_backend"):
        torchaudio.get_audio_backend = lambda: "soundfile"  # type: ignore[attr-defined]
    if not hasattr(torchaudio, "set_audio_backend"):
        torchaudio.set_audio_backend = lambda *args, **kwargs: None  # type: ignore[attr-defined]


def _patch_whisperx_runtime_compat() -> None:
    """
    Ensure WhisperX + Pyannote VAD + Wav2Vec2 alignment work seamlessly across PyTorch >= 2.6,
    torchaudio >= 2.9, and restricted/offline NLTK environments:
      1. Patch removed torchaudio symbols before pyannote.audio is imported.
      2. Allowlist OmegaConf / Pyannote / Lightning checkpoint globals for PyTorch >= 2.6
         `torch.load(..., weights_only=True)` default, with a trusted-local-checkpoint fallback
         on `lightning_fabric.utilities.cloud_io._load`.
      3. Harden `whisperx.alignment.nltk_load` so missing/inaccessible `punkt_tab` data falls
         back cleanly to `PunktSentenceTokenizer()` instead of aborting forced alignment.
    """
    _patch_torchaudio_compat()

    try:
        import torch  # type: ignore
    except ImportError:
        return

    # 1. Register safe globals for PyTorch >= 2.6 weights_only=True unpickler
    add_safe_globals = getattr(getattr(torch, "serialization", None), "add_safe_globals", None)
    if callable(add_safe_globals):
        safe_globals: list[Any] = [
            list,
            dict,
            tuple,
            set,
            frozenset,
            int,
            float,
            str,
            bool,
            bytes,
            slice,
            complex,
            Any,
            collections.defaultdict,
            collections.OrderedDict,
        ]
        torch_ver_cls = getattr(getattr(torch, "torch_version", None), "TorchVersion", None)
        if torch_ver_cls is not None:
            safe_globals.append(torch_ver_cls)

        for mod_name, attr_names in (
            ("omegaconf", ("ListConfig", "DictConfig")),
            ("omegaconf.base", ("ContainerMetadata", "Metadata", "Node")),
            (
                "omegaconf.nodes",
                (
                    "AnyNode",
                    "ValueNode",
                    "StringNode",
                    "IntegerNode",
                    "FloatNode",
                    "BooleanNode",
                    "BytesNode",
                    "PathNode",
                    "EnumNode",
                ),
            ),
            ("pyannote.audio.core.model", ("Introspection",)),
            ("pyannote.audio.core.task", ("Specifications", "Problem", "Resolution", "Task")),
            ("pyannote.core", ("Segment", "Timeline", "Annotation", "SlidingWindow", "SlidingWindowFeature")),
        ):
            try:
                mod = importlib.import_module(mod_name)
                for attr in attr_names:
                    obj = getattr(mod, attr, None)
                    if obj is not None:
                        safe_globals.append(obj)
            except Exception:
                pass

        try:
            add_safe_globals(safe_globals)
        except Exception:
            pass

    # 2. Wrap lightning_fabric checkpoint loader with trusted local fallback if an unlisted
    #    Pyannote/Fairseq class still triggers PyTorch 2.6+ WeightsUnpickler on local model files
    try:
        import lightning_fabric.utilities.cloud_io as lf_cloud_io  # type: ignore

        orig_lf_load = lf_cloud_io._load
        if not getattr(orig_lf_load, "_bss_safe_patched", False):
            def _is_trusted_local_checkpoint(path_or_url: Any) -> bool:
                if not isinstance(path_or_url, (str, Path)):
                    return False
                try:
                    resolved = Path(path_or_url).resolve()
                except Exception:
                    return False
                if not resolved.is_file():
                    return False
                trusted_roots = [MODELS_ROOT.resolve()]
                try:
                    import whisperx as _wx  # type: ignore
                    trusted_roots.append((Path(_wx.__file__).resolve().parent / "assets").resolve())
                except Exception:
                    pass
                return any(resolved.is_relative_to(root) for root in trusted_roots)

            def _compat_lf_load(
                path_or_url: Any,
                map_location: Any = None,
                weights_only: bool | None = None,
            ) -> Any:
                try:
                    return orig_lf_load(path_or_url, map_location=map_location, weights_only=weights_only)
                except pickle.UnpicklingError as exc:
                    if weights_only is None and "Weights only load failed" in str(exc) and _is_trusted_local_checkpoint(path_or_url):
                        return orig_lf_load(path_or_url, map_location=map_location, weights_only=False)
                    raise

            _compat_lf_load._bss_safe_patched = True  # type: ignore[attr-defined]
            lf_cloud_io._load = _compat_lf_load  # type: ignore[assignment]
            pa_model_mod = sys.modules.get("pyannote.audio.core.model")
            if pa_model_mod is not None and hasattr(pa_model_mod, "pl_load"):
                pa_model_mod.pl_load = _compat_lf_load  # type: ignore[attr-defined]
    except Exception:
        pass

    # 3. Harden WhisperX NLTK sentence tokenizer against offline/blocked punkt_tab downloads
    #    and cache the tokenizer so WhisperX doesn't reload disk files on every segment.
    try:
        import nltk  # type: ignore
        import whisperx.alignment as wx_alignment  # type: ignore
        from nltk.tokenize.punkt import PunktSentenceTokenizer  # type: ignore

        local_nltk_dir = str((MODELS_ROOT / "nltk_data").resolve())
        if local_nltk_dir not in nltk.data.path:
            nltk.data.path.insert(0, local_nltk_dir)

        orig_nltk_load = wx_alignment.nltk_load
        if not getattr(orig_nltk_load, "_bss_safe_patched", False):
            splitter_cache: dict[str, Any] = {}

            def _safe_nltk_load(resource_url: str, *args: Any, **kwargs: Any) -> Any:
                if not args and not kwargs and resource_url in splitter_cache:
                    return splitter_cache[resource_url]
                try:
                    tok = orig_nltk_load(resource_url, *args, **kwargs)
                except Exception:
                    tok = PunktSentenceTokenizer()
                if not args and not kwargs:
                    splitter_cache[resource_url] = tok
                return tok

            _safe_nltk_load._bss_safe_patched = True  # type: ignore[attr-defined]
            wx_alignment.nltk_load = _safe_nltk_load  # type: ignore[attr-defined]
    except Exception:
        pass

    # 4. Fix SpeechBrain LazyModule infinite recursion on Windows Embeddable Python (python312.zip):
    #    When stdlib inspect.py lives inside python312.zip, inspect.getframeinfo() falls back to
    #    inspect.getmodule(), which iterates sys.modules and touches LazyModule.__file__, re-entering
    #    LazyModule.ensure_module() -> inspect.getframeinfo() infinitely. Reading f_code.co_filename
    #    directly from sys._getframe() avoids the recursive inspect.getframeinfo() call completely.
    try:
        import speechbrain.utils.importutils as sb_importutils  # type: ignore

        lazy_cls = getattr(sb_importutils, "LazyModule", None)
        orig_ensure = getattr(lazy_cls, "ensure_module", None) if lazy_cls is not None else None
        if lazy_cls is not None and callable(orig_ensure) and not getattr(orig_ensure, "_bss_safe_patched", False):
            def _safe_ensure_module(self: Any, stacklevel: int) -> Any:
                try:
                    caller_filename = sys._getframe(stacklevel + 1).f_code.co_filename
                except (ValueError, AttributeError):
                    caller_filename = ""
                if os.path.basename(caller_filename) == "inspect.py":
                    raise AttributeError()

                if self.lazy_module is None:
                    try:
                        if self.package is None:
                            self.lazy_module = importlib.import_module(self.target)
                        else:
                            self.lazy_module = importlib.import_module(f".{self.target}", self.package)
                    except Exception as e:
                        raise ImportError(f"Lazy import of {repr(self)} failed") from e

                return self.lazy_module

            _safe_ensure_module._bss_safe_patched = True  # type: ignore[attr-defined]
            lazy_cls.ensure_module = _safe_ensure_module  # type: ignore[assignment]
    except Exception:
        pass


def _format_hf_download_error(exc: Exception, endpoint: str) -> str:
    raw = _strip_ansi(str(exc))
    cause = exc.__cause__ or exc.__context__
    if cause is not None:
        cause_text = _strip_ansi(f"{type(cause).__name__}: {cause}")
        if cause_text not in raw:
            raw = f"{raw}（底层原因：{cause_text}）"
    if not _is_network_or_ssl_error(exc):
        return raw
    if "huggingface.co" in endpoint.lower():
        hint = "（提示：检测到 SSL/网络连接中断。请检查代理/VPN 节点是否稳定，或尝试切换代理节点/开启 TUN 模式后重试。）"
    else:
        hint = f"（提示：通过镜像 {endpoint} 连接发生 SSL/网络中断。若本机已开启代理/VPN，请清空“HuggingFace 下载镜像”改用官方源重试；若未开代理，请检查系统代理设置后重试。）"
    return f"{raw}\n{hint}"


def start_model_download_job(
    tier: str,
    hf_endpoint: str = "https://hf-mirror.com",
    include_align_model: bool = True,
) -> str:
    """Spawn a background job to download a WhisperX tier into models/whisperx/<tier>/."""
    ensure_directories()
    tier_dir = get_tier_dir(tier)
    tier_meta = next(t for t in WHISPERX_MODEL_TIERS if t["id"] == tier)

    # Reuse an active download job for the same tier to prevent duplicate concurrent downloads
    with _JOBS_LOCK:
        for existing in _JOBS.values():
            if (
                existing.get("type") == "download"
                and existing.get("tier") == tier
                and existing.get("status") in ("queued", "running")
            ):
                return str(existing["job_id"])

    job_id = f"dl_{uuid.uuid4().hex[:10]}"
    with _JOBS_LOCK:
        _JOBS[job_id] = {
            "job_id": job_id,
            "type": "download",
            "tier": tier,
            "status": "queued",
            "progress": 0,
            "message": f"准备下载 WhisperX {tier} 模型至 {tier_dir} ...",
            "error": None,
            "result": None,
            "created_at": time.time(),
            "updated_at": time.time(),
        }

    def _worker() -> None:
        resolved_endpoint = _normalize_hf_endpoint(hf_endpoint)
        try:
            # Always disable hf_xet during managed HTTP downloads so hf-mirror.com is honored
            # reliably and byte-level progress streams directly via httpx/tqdm.
            with _hf_endpoint_context(hf_endpoint, disable_xet=True) as active_endpoint:
                resolved_endpoint = active_endpoint
                _update_job(
                    job_id,
                    status="running",
                    progress=8,
                    message=f"正在连接 {active_endpoint} 获取 {tier_meta['hf_repo']} 文件清单...",
                )

                try:
                    from huggingface_hub import snapshot_download  # type: ignore
                except ImportError as exc:
                    raise RuntimeError(
                        "未检测到 huggingface_hub / whisperx 依赖，请先运行 scripts/setup_env.ps1 安装本地 WhisperX 环境。"
                    ) from exc

                # Ensure huggingface_hub.constants.ENDPOINT & HF_HUB_DISABLE_XET are synced after lazy import
                _sync_hf_hub_endpoint(active_endpoint, disable_xet=True)

                endpoints_to_try = [active_endpoint]
                if active_endpoint.lower() != _DEFAULT_HF_ENDPOINT:
                    endpoints_to_try.append(_DEFAULT_HF_ENDPOINT)

                last_exc: Exception | None = None
                working_endpoint = active_endpoint
                for ep_idx, candidate_ep in enumerate(endpoints_to_try):
                    resolved_endpoint = candidate_ep
                    os.environ["HF_ENDPOINT"] = candidate_ep
                    os.environ["HF_HUB_DISABLE_XET"] = "1"
                    _sync_hf_hub_endpoint(candidate_ep, disable_xet=True)
                    if ep_idx > 0:
                        _update_job(
                            job_id,
                            progress=12,
                            message=f"镜像源 {endpoints_to_try[0]} 不可用或连接中断，自动切换官方源 {candidate_ep} 下载 {tier_meta['hf_repo']} ...",
                        )
                    else:
                        _update_job(
                            job_id,
                            progress=10,
                            message=f"正在从 {candidate_ep} 下载 {tier_meta['hf_repo']} 到 models/whisperx/{tier}/ ...",
                        )

                    max_attempts = 2 if ep_idx == len(endpoints_to_try) - 1 else 1
                    for attempt in range(1, max_attempts + 1):
                        try:
                            progress_tqdm = _make_snapshot_tqdm_class(
                                job_id=job_id,
                                repo_id=tier_meta["hf_repo"],
                                endpoint=candidate_ep,
                                start_pct=12,
                                end_pct=68,
                            )
                            snapshot_download(
                                repo_id=tier_meta["hf_repo"],
                                local_dir=str(tier_dir),
                                endpoint=candidate_ep,
                                max_workers=2,
                                etag_timeout=30,
                                tqdm_class=progress_tqdm,
                            )
                            last_exc = None
                            working_endpoint = candidate_ep
                            break
                        except Exception as exc:
                            last_exc = exc
                            if attempt < max_attempts and _is_network_or_ssl_error(exc):
                                _update_job(
                                    job_id,
                                    progress=15,
                                    message=f"网络连接波动，正在第 {attempt + 1}/{max_attempts} 次重试下载 {tier_meta['hf_repo']} ({candidate_ep}) ...",
                                )
                                time.sleep(2.0)
                                continue
                            break

                    if last_exc is None:
                        break
                    if not _is_network_or_ssl_error(last_exc):
                        break

                if last_exc is not None:
                    raise last_exc

                _update_job(
                    job_id,
                    progress=70,
                    message=f"模型 {tier} 权重已就绪（models/whisperx/{tier}/）。",
                )

                align_warning: str | None = None
                if include_align_model:
                    if is_align_model_ready() and _dir_size_bytes(ALIGN_MODEL_DIR) >= 10 * 1024 * 1024:
                        _update_job(
                            job_id,
                            progress=95,
                            message="英文 Wav2Vec2 对齐模型已就绪，跳过重复下载。",
                        )
                    else:
                        _update_job(
                            job_id,
                            progress=74,
                            message="正在下载英文 Wav2Vec2 对齐模型（约 360 MB）到 models/whisperx/align/ ...",
                        )
                        stop_align_watch = threading.Event()
                        align_expected_bytes = 377_664_473

                        def _watch_align_dir() -> None:
                            start_ts = time.monotonic()
                            base_size = _dir_size_bytes(ALIGN_MODEL_DIR)
                            while not stop_align_watch.wait(0.5):
                                cur_size = _dir_size_bytes(ALIGN_MODEL_DIR)
                                if cur_size > base_size:
                                    ratio = min(1.0, cur_size / align_expected_bytes)
                                    pct = 75 + int(round(21 * ratio))
                                    speed = max(0.0, (cur_size - base_size) / max(0.2, time.monotonic() - start_ts))
                                    _update_job(
                                        job_id,
                                        progress=min(96, pct),
                                        message=(
                                            f"正在下载英文 Wav2Vec2 对齐模型："
                                            f"{_format_bytes(cur_size)} / {_format_bytes(align_expected_bytes)} "
                                            f"（{ratio * 100:.1f}%，{_format_bytes(int(speed))}/s）..."
                                        ),
                                    )

                        watcher = threading.Thread(target=_watch_align_dir, daemon=True)
                        watcher.start()
                        try:
                            import torch  # type: ignore
                            _patch_whisperx_runtime_compat()
                            import whisperx  # type: ignore

                            _sync_hf_hub_endpoint(working_endpoint, disable_xet=True)
                            device = "cuda" if torch.cuda.is_available() else "cpu"
                            whisperx.load_align_model(
                                language_code="en",
                                device=device,
                                model_dir=str(ALIGN_MODEL_DIR),
                            )
                        except ImportError:
                            # Allow CTranslate2 weight download even if whisperx isn't installed yet
                            pass
                        except Exception as align_exc:
                            align_warning = f"主模型 {tier} 已下载完成，但 Wav2Vec2 对齐模型准备失败（可稍后重试或首次对齐时自动下载）：{align_exc}"
                        finally:
                            stop_align_watch.set()

                if align_warning:
                    _update_job(
                        job_id,
                        status="completed",
                        progress=100,
                        message=align_warning,
                        result={"tier": tier, "folder_path": str(tier_dir), "align_warning": align_warning},
                    )
                else:
                    _update_job(
                        job_id,
                        status="completed",
                        progress=100,
                        message=f"WhisperX {tier} 本地部署完成！保存路径：{tier_dir}",
                        result={"tier": tier, "folder_path": str(tier_dir)},
                    )
        except Exception as exc:
            err_msg = _format_hf_download_error(exc, resolved_endpoint)
            _update_job(
                job_id,
                status="failed",
                error=err_msg,
                message=f"下载失败：{err_msg}",
            )

    threading.Thread(target=_worker, daemon=True).start()
    return job_id


def start_alignment_job(media_path: Path, lines: list[str], cfg: WhisperXConfig) -> str:
    """Spawn a background WhisperX alignment job that converts Step-3 English lines into an SRT."""
    ensure_directories()
    tier_dir = get_tier_dir(cfg.model_tier)
    clean_lines = [ln.strip() for ln in lines if ln.strip()]
    if not clean_lines:
        raise ValueError("断句列表为空，请先完成第三步英文断句。")
    if not media_path.exists():
        raise ValueError("找不到已上传的媒体文件，请重新上传 MP4/MP3。")

    job_id = f"align_{uuid.uuid4().hex[:10]}"
    with _JOBS_LOCK:
        _JOBS[job_id] = {
            "job_id": job_id,
            "type": "align",
            "tier": cfg.model_tier,
            "status": "queued",
            "progress": 0,
            "message": "任务已创建，正在检查本地 WhisperX 环境...",
            "error": None,
            "result": None,
            "created_at": time.time(),
            "updated_at": time.time(),
        }

    def _worker() -> None:
        resolved_endpoint = _normalize_hf_endpoint(cfg.hf_endpoint)
        try:
            with _hf_endpoint_context(cfg.hf_endpoint, disable_xet=True) as active_ep:
                resolved_endpoint = active_ep
                try:
                    import torch  # type: ignore
                    _patch_whisperx_runtime_compat()
                    import whisperx  # type: ignore
                except ImportError as exc:
                    raise RuntimeError(
                        "当前 Python 环境尚未安装 whisperx。请先在项目目录运行 scripts\\setup_env.ps1 完成本地 WhisperX 环境安装。"
                    ) from exc

                _sync_hf_hub_endpoint(resolved_endpoint, disable_xet=True)

                device, compute_type = _resolve_device_and_compute(cfg)
                _update_job(
                    job_id,
                    status="running",
                    progress=8,
                    message=f"正在通过 FFmpeg 加载音频（设备：{device.upper()}，精度：{compute_type}）...",
                )

                audio = whisperx.load_audio(str(media_path))
                total_duration = float(len(audio)) / 16000.0 if len(audio) > 0 else (get_media_duration_seconds(media_path) or 0.0)

                local_model_dir = find_local_ct2_model_dir(tier_dir)
                model_arg = str(local_model_dir) if local_model_dir else cfg.model_tier
                source_note = f"本地目录 models/whisperx/{cfg.model_tier}/" if local_model_dir else f"下载至 models/whisperx/{cfg.model_tier}/"

                _update_job(
                    job_id,
                    progress=20,
                    message=f"正在加载 WhisperX [{cfg.model_tier}] 模型（{source_note}）...",
                )
                asr_model = whisperx.load_model(
                    model_arg,
                    device=device,
                    compute_type=compute_type,
                    download_root=str(tier_dir),
                    language="en",
                )

                _update_job(
                    job_id,
                    progress=40,
                    message=f"正在使用 WhisperX [{cfg.model_tier}] 识别音频时间轴（音频时长 {total_duration:.1f}s）...",
                )
                asr_result = asr_model.transcribe(audio, batch_size=cfg.batch_size, language="en")

                _update_job(
                    job_id,
                    progress=65,
                    message="正在加载英文 Wav2Vec2 对齐模型（models/whisperx/align/）进行词级时间戳精确对齐...",
                )
                align_model, align_metadata = whisperx.load_align_model(
                    language_code="en",
                    device=device,
                    model_dir=str(ALIGN_MODEL_DIR),
                )
                aligned_asr = whisperx.align(
                    asr_result["segments"],
                    align_model,
                    align_metadata,
                    audio,
                    device,
                    return_char_alignments=False,
                )

                # Collect all aligned words from WhisperX
                all_words: list[dict[str, Any]] = []
                for seg in aligned_asr.get("segments", []):
                    for w in seg.get("words", []):
                        all_words.append(w)

                _update_job(
                    job_id,
                    progress=82,
                    message=f"正在将 {len(all_words)} 个词级时间戳映射到第三步的 {len(clean_lines)} 条英文断句...",
                )
                cues = map_lines_to_word_timestamps(clean_lines, all_words, total_duration)

                # Optional 2nd-pass wav2vec2 refinement directly on the exact Step-3 segmented lines
                if cfg.refine_with_wav2vec2 and cues:
                    _update_job(
                        job_id,
                        progress=90,
                        message="正在使用 Wav2Vec2 对第三步精确文本执行二次边界精修...",
                    )
                    try:
                        coarse_segments = [
                            {
                                "text": c["en"],
                                "start": max(0.0, c["start"] - 0.15),
                                "end": min(total_duration, c["end"] + 0.15) if total_duration > 0 else c["end"] + 0.15,
                            }
                            for c in cues
                        ]
                        refined = whisperx.align(
                            coarse_segments,
                            align_model,
                            align_metadata,
                            audio,
                            device,
                            return_char_alignments=False,
                        )
                        refined_segs = refined.get("segments", [])
                        if len(refined_segs) == len(cues):
                            prev_end = 0.0
                            for idx, rseg in enumerate(refined_segs):
                                r_start = rseg.get("start")
                                r_end = rseg.get("end")
                                if r_start is not None and r_end is not None and float(r_end) > float(r_start):
                                    st = max(prev_end, float(r_start))
                                    ed = max(st + 0.2, float(r_end))
                                    cues[idx]["start"] = round(st, 3)
                                    cues[idx]["end"] = round(ed, 3)
                                prev_end = cues[idx]["end"]
                    except Exception:
                        # Keep 1st-pass DP aligned timestamps if 2nd-pass hits edge cases
                        pass

                # Release GPU/RAM promptly
                del asr_model
                del align_model
                if device == "cuda":
                    try:
                        torch.cuda.empty_cache()
                    except Exception:
                        pass

                _update_job(
                    job_id,
                    status="completed",
                    progress=100,
                    message=f"对齐完成！共生成 {len(cues)} 条精确英文字幕（模型：{cfg.model_tier}，设备：{device.upper()}）。",
                    result={
                        "cues": cues,
                        "duration": round(total_duration, 3),
                        "aligned_word_count": len(all_words),
                        "device": device,
                        "compute_type": compute_type,
                        "model_tier": cfg.model_tier,
                    },
                )
        except Exception as exc:
            err_msg = _format_hf_download_error(exc, resolved_endpoint)
            _update_job(
                job_id,
                status="failed",
                error=err_msg,
                message=f"WhisperX 对齐失败：{err_msg}",
            )

    threading.Thread(target=_worker, daemon=True).start()
    return job_id


_EMBEDDABLE_SITECUSTOMIZE_MARKER = "# BSS_EMBEDDABLE_PIP_BUILD_ENV_BRIDGE"
_EMBEDDABLE_SITECUSTOMIZE_BLOCK = """# BSS_EMBEDDABLE_PIP_BUILD_ENV_BRIDGE
# Windows Embeddable Python uses a ._pth file which ignores PYTHONPATH at startup,
# preventing pip's isolated build-env sitecustomize.py from loading when building sdists (e.g. docopt).
import os as _bss_os
import sys as _bss_sys

_bss_pypath = _bss_os.environ.get("PYTHONPATH", "")
if _bss_pypath:
    _bss_exe_dir = _bss_os.path.dirname(_bss_os.path.abspath(_bss_sys.executable))
    for _bss_entry in _bss_pypath.split(_bss_os.pathsep):
        _bss_entry = _bss_entry.strip()
        if not _bss_entry or "pip-build-env-" not in _bss_entry.lower():
            continue
        _bss_pip_sc = _bss_os.path.join(_bss_entry, "sitecustomize.py")
        if _bss_os.path.isfile(_bss_pip_sc):
            try:
                with open(_bss_pip_sc, "r", encoding="utf-8") as _bss_fp:
                    _bss_code = _bss_fp.read()
                exec(
                    compile(_bss_code, _bss_pip_sc, "exec"),
                    {"__name__": "sitecustomize", "__file__": _bss_pip_sc},
                )
            except Exception:
                if _bss_entry not in _bss_sys.path:
                    _bss_sys.path.insert(0, _bss_entry)
            # Embeddable Python stores stdlib .pyd extensions directly beside python.exe (no DLLs/ folder);
            # pip's sitecustomize.py drops sys.prefix via site.getsitepackages(), so restore it at the end.
            if (
                _bss_os.path.isdir(_bss_exe_dir)
                and not _bss_os.path.isdir(_bss_os.path.join(_bss_exe_dir, "DLLs"))
                and not any(_bss_os.path.normcase(p) == _bss_os.path.normcase(_bss_exe_dir) for p in _bss_sys.path)
            ):
                _bss_sys.path.append(_bss_exe_dir)
        elif _bss_os.path.isdir(_bss_entry) and _bss_entry not in _bss_sys.path:
            _bss_sys.path.insert(0, _bss_entry)
"""


def _ensure_embeddable_pip_build_env() -> bool:
    """
    Detect Windows Embeddable Python (presence of python*._pth next to python.exe) and
    ensure Lib/site-packages/sitecustomize.py bridges pip's PEP 517 isolated build env.
    Returns True if sitecustomize.py was created or updated.
    """
    exe_dir = Path(sys.executable).resolve().parent
    if not any(exe_dir.glob("python*._pth")):
        return False

    site_pkgs = exe_dir / "Lib" / "site-packages"
    site_pkgs.mkdir(parents=True, exist_ok=True)
    sc_path = site_pkgs / "sitecustomize.py"

    if sc_path.is_file():
        existing = sc_path.read_text(encoding="utf-8", errors="ignore")
        if _EMBEDDABLE_SITECUSTOMIZE_MARKER in existing:
            return False
        updated = existing.rstrip() + "\n\n" + _EMBEDDABLE_SITECUSTOMIZE_BLOCK
        sc_path.write_text(updated, encoding="utf-8")
        return True

    sc_path.write_text(_EMBEDDABLE_SITECUSTOMIZE_BLOCK, encoding="utf-8")
    return True


def _pip_supports_raw_progress() -> bool:
    """Return True if installed pip supports `--progress-bar raw` (pip >= 23.1)."""
    try:
        ver = importlib.metadata.version("pip")
        nums = [int(p) for p in re.findall(r"\d+", ver)[:2]]
        return tuple(nums) >= (23, 1)
    except Exception:
        return True


_PIP_DOWNLOADING_RE = re.compile(r"^\s*Downloading\s+(\S+)")
_PIP_RAW_PROGRESS_RE = re.compile(r"^\s*Progress\s+(\d+)\s+of\s+(\d+)\s*$")
_PIP_COLLECTING_RE = re.compile(r"^\s*Collecting\s+([A-Za-z0-9_.-]+)")
_PIP_BUILDING_RE = re.compile(r"^\s*Building wheel for\s+([A-Za-z0-9_.-]+)")
_PIP_INSTALLING_RE = re.compile(r"^\s*Installing collected packages:\s*(.+)$")


def _format_pip_artifact_label(raw_target: str) -> str:
    base = raw_target.rsplit("/", 1)[-1].split("#", 1)[0].split("?", 1)[0]
    if base.endswith(".metadata"):
        base = base[: -len(".metadata")]
    if base.endswith(".whl"):
        parts = base[:-4].split("-")
        if len(parts) >= 2:
            return f"{parts[0]}-{parts[1]}"
    return base if len(base) <= 40 else (base[:37] + "...")


def _get_active_site_packages_dir() -> Path | None:
    exe_dir = Path(sys.executable).resolve().parent
    candidates: list[Path] = []
    if any(exe_dir.glob("python*._pth")):
        candidates.append(exe_dir / "Lib" / "site-packages")
    purelib = sysconfig.get_paths().get("purelib")
    if purelib:
        candidates.append(Path(purelib))
    candidates.append(exe_dir / "Lib" / "site-packages")
    candidates.append(exe_dir.parent / "Lib" / "site-packages")
    for c in candidates:
        if c.is_dir():
            return c
    return None


def _snapshot_dist_info_dirs(site_pkgs: Path | None) -> dict[str, float]:
    """Return {dist_info_name: mtime} for all *.dist-info directories in site-packages."""
    if site_pkgs is None or not site_pkgs.is_dir():
        return {}
    result: dict[str, float] = {}
    try:
        with os.scandir(site_pkgs) as it:
            for entry in it:
                if entry.name.endswith(".dist-info") and entry.is_dir(follow_symlinks=False):
                    try:
                        result[entry.name] = entry.stat(follow_symlinks=False).st_mtime
                    except OSError:
                        pass
    except OSError:
        pass
    return result


def start_env_install_job(mode: str = "cpu", pip_mirror: str = "") -> str:
    """Install PyTorch + WhisperX dependencies directly into the active Python environment."""
    with _JOBS_LOCK:
        for existing in _JOBS.values():
            if existing.get("type") == "install_env" and existing.get("status") in ("queued", "running"):
                return str(existing["job_id"])

    job_id = f"env_{uuid.uuid4().hex[:10]}"
    with _JOBS_LOCK:
        _JOBS[job_id] = {
            "job_id": job_id,
            "type": "install_env",
            "tier": mode,
            "status": "queued",
            "progress": 0,
            "message": f"准备在当前虚拟环境中一键安装 PyTorch ({mode.upper()}) 与 WhisperX 依赖...",
            "stage": "preparing",
            "speed_display": None,
            "logs": [],
            "error": None,
            "result": None,
            "created_at": time.time(),
            "updated_at": time.time(),
        }

    def _append_log(line: str) -> None:
        clean = line.rstrip("\r\n")
        if not clean:
            return
        with _JOBS_LOCK:
            job = _JOBS.get(job_id)
            if job is not None:
                logs = job.setdefault("logs", [])
                logs.append(clean)
                if len(logs) > 120:
                    del logs[: len(logs) - 120]
                job["updated_at"] = time.time()

    def _run_pip(cmd: list[str], start_pct: int, end_pct: int, step_label: str) -> None:
        use_raw_bar = _pip_supports_raw_progress()
        run_cmd = list(cmd)
        if use_raw_bar and "--progress-bar" not in run_cmd:
            run_cmd.extend(["--progress-bar", "raw"])

        _update_job(
            job_id,
            status="running",
            progress=start_pct,
            message=step_label,
            stage="resolving",
            speed_display=None,
        )
        _append_log(f"> {' '.join(cmd)}")
        env_vars = os.environ.copy()
        env_vars["PYTHONIOENCODING"] = "utf-8"
        env_vars["PYTHONUNBUFFERED"] = "1"
        env_vars["PIP_DISABLE_PIP_VERSION_CHECK"] = "1"

        site_pkgs = _get_active_site_packages_dir()
        initial_dists = _snapshot_dist_info_dirs(site_pkgs)

        span = max(1, end_pct - start_pct)
        resolve_end = start_pct + int(span * 0.17)
        download_end = start_pct + int(span * 0.65)
        build_end = start_pct + int(span * 0.72)
        install_end = max(build_end, end_pct - 1)

        state_lock = threading.Lock()
        state: dict[str, Any] = {
            "pct": start_pct,
            "collected_count": 0,
            "downloaded_count": 0,
            "current_dl_name": "",
            "current_dl_started": 0.0,
            "current_dl_last_ts": 0.0,
            "current_dl_last_bytes": 0,
            "current_dl_speed_bps": 0.0,
            "last_emit_ts": 0.0,
            "install_phase": False,
            "install_total": 0,
            "install_base_pct": build_end,
            "install_started_wall": 0.0,
        }

        stop_watcher = threading.Event()

        def _watch_unpack_progress() -> None:
            while not stop_watcher.wait(0.8):
                with state_lock:
                    if not state["install_phase"] or state["install_total"] <= 0:
                        continue
                    total_pkgs = int(state["install_total"])
                    base_pct = int(state["install_base_pct"])
                    started_wall = float(state["install_started_wall"])
                    cur_pct = int(state["pct"])

                cur_dists = _snapshot_dist_info_dirs(site_pkgs)
                completed: list[tuple[float, str]] = []
                for name, mtime in cur_dists.items():
                    prev_mtime = initial_dists.get(name)
                    if prev_mtime is None or mtime > max(prev_mtime, started_wall - 1.0):
                        completed.append((mtime, name[: -len(".dist-info")]))

                done_cnt = min(total_pkgs, len(completed))
                ratio = done_cnt / max(1, total_pkgs)
                new_pct = max(cur_pct, min(install_end, base_pct + int((install_end - base_pct) * ratio)))
                with state_lock:
                    if not state["install_phase"]:
                        continue
                    state["pct"] = new_pct

                if done_cnt > 0:
                    completed.sort(key=lambda item: item[0], reverse=True)
                    latest_pkg = completed[0][1]
                    msg = f"正在解压并安装依赖组件：{done_cnt} / {total_pkgs}（最新：{latest_pkg}，磁盘写入中...）"
                else:
                    msg = f"正在解压并写入大体积组件（共 {total_pkgs} 个包，磁盘写入与杀软扫描需 1-3 分钟，请勿关闭）..."

                _update_job(
                    job_id,
                    progress=new_pct,
                    message=msg,
                    stage="installing",
                    speed_display=f"{done_cnt}/{total_pkgs} 组件",
                )

        watcher_thread = threading.Thread(target=_watch_unpack_progress, daemon=True)
        watcher_thread.start()

        proc = subprocess.Popen(
            run_cmd,
            cwd=str(PROJECT_ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env_vars,
        )
        try:
            assert proc.stdout is not None
            for line in proc.stdout:
                stripped = line.strip()

                # Intercept pip `--progress-bar raw` lines without spamming the terminal log
                raw_m = _PIP_RAW_PROGRESS_RE.match(stripped)
                if raw_m:
                    done_bytes = int(raw_m.group(1))
                    total_bytes = int(raw_m.group(2))
                    now = time.monotonic()
                    with state_lock:
                        dl_name = state["current_dl_name"] or "依赖包"
                        if state["current_dl_started"] <= 0.0:
                            state["current_dl_started"] = now
                            state["current_dl_last_ts"] = now
                            state["current_dl_last_bytes"] = done_bytes
                        dt = now - state["current_dl_last_ts"]
                        if dt >= 0.25 and done_bytes >= state["current_dl_last_bytes"]:
                            inst_bps = (done_bytes - state["current_dl_last_bytes"]) / dt
                            prev_bps = state["current_dl_speed_bps"]
                            state["current_dl_speed_bps"] = (
                                inst_bps if prev_bps <= 0 else (prev_bps * 0.65 + inst_bps * 0.35)
                            )
                            state["current_dl_last_ts"] = now
                            state["current_dl_last_bytes"] = done_bytes
                        speed_bps = state["current_dl_speed_bps"]
                        if speed_bps <= 0 and done_bytes > 0:
                            speed_bps = done_bytes / max(0.1, now - state["current_dl_started"])

                        file_frac = (min(done_bytes, total_bytes) / total_bytes) if total_bytes > 0 else 0.0
                        eff = state["downloaded_count"] + file_frac
                        dl_ratio = eff / (eff + 28.0)
                        new_pct = max(
                            state["pct"],
                            min(download_end, resolve_end + int((download_end - resolve_end) * dl_ratio)),
                        )
                        state["pct"] = new_pct
                        should_emit = (now - state["last_emit_ts"] >= 0.35) or (
                            total_bytes > 0 and done_bytes >= total_bytes
                        )
                        if should_emit:
                            state["last_emit_ts"] = now

                    if should_emit:
                        speed_str = f"{_format_bytes(int(speed_bps))}/s" if speed_bps > 0 else "计算中..."
                        if total_bytes > 0:
                            pct_str = f"{min(100.0, done_bytes * 100.0 / total_bytes):.1f}%"
                            msg = (
                                f"正在下载 {dl_name}："
                                f"{_format_bytes(min(done_bytes, total_bytes))} / {_format_bytes(total_bytes)} "
                                f"（{pct_str}，{speed_str}）"
                            )
                        else:
                            msg = f"正在下载 {dl_name}：已接收 {_format_bytes(done_bytes)}（{speed_str}）"
                        _update_job(
                            job_id,
                            progress=new_pct,
                            message=msg,
                            stage="downloading",
                            speed_display=speed_str,
                        )
                    continue

                _append_log(line)

                col_m = _PIP_COLLECTING_RE.match(line)
                if col_m:
                    pkg_name = col_m.group(1)
                    with state_lock:
                        state["collected_count"] += 1
                        cnt = state["collected_count"]
                        r = cnt / (cnt + 35.0)
                        new_pct = max(state["pct"], min(resolve_end, start_pct + int((resolve_end - start_pct) * r)))
                        state["pct"] = new_pct
                    _update_job(
                        job_id,
                        progress=new_pct,
                        message=f"正在解析依赖：{pkg_name}（已分析 {cnt} 个依赖项）...",
                        stage="resolving",
                        speed_display=None,
                    )
                    continue

                dl_m = _PIP_DOWNLOADING_RE.match(line)
                if dl_m:
                    artifact = _format_pip_artifact_label(dl_m.group(1))
                    now = time.monotonic()
                    with state_lock:
                        if state["current_dl_name"]:
                            state["downloaded_count"] += 1
                        state["current_dl_name"] = artifact
                        state["current_dl_started"] = now
                        state["current_dl_last_ts"] = now
                        state["current_dl_last_bytes"] = 0
                        state["current_dl_speed_bps"] = 0.0
                        eff = state["downloaded_count"]
                        dl_ratio = eff / (eff + 28.0)
                        new_pct = max(
                            state["pct"],
                            min(download_end, resolve_end + int((download_end - resolve_end) * dl_ratio)),
                        )
                        state["pct"] = new_pct
                    _update_job(
                        job_id,
                        progress=new_pct,
                        message=f"正在下载 {artifact}...",
                        stage="downloading",
                        speed_display=None,
                    )
                    continue

                if stripped.startswith("Using cached "):
                    with state_lock:
                        state["downloaded_count"] += 1
                        eff = state["downloaded_count"]
                        dl_ratio = eff / (eff + 28.0)
                        new_pct = max(
                            state["pct"],
                            min(download_end, resolve_end + int((download_end - resolve_end) * dl_ratio)),
                        )
                        state["pct"] = new_pct
                    _update_job(job_id, progress=new_pct, stage="downloading")
                    continue

                bld_m = _PIP_BUILDING_RE.match(line)
                if bld_m:
                    pkg_name = bld_m.group(1)
                    with state_lock:
                        new_pct = max(state["pct"], min(build_end, download_end + max(1, (build_end - download_end) // 2)))
                        state["pct"] = new_pct
                    _update_job(
                        job_id,
                        progress=new_pct,
                        message=f"正在从源码编译依赖包：{pkg_name}...",
                        stage="building",
                        speed_display="编译中",
                    )
                    continue

                inst_m = _PIP_INSTALLING_RE.match(line)
                if inst_m:
                    pkgs = [p.strip() for p in inst_m.group(1).split(",") if p.strip()]
                    total_pkgs = len(pkgs)
                    with state_lock:
                        base_pct = max(state["pct"], build_end)
                        state["pct"] = base_pct
                        state["install_phase"] = True
                        state["install_total"] = total_pkgs
                        state["install_base_pct"] = base_pct
                        state["install_started_wall"] = time.time()
                    _update_job(
                        job_id,
                        progress=base_pct,
                        message=f"正在解压并安装 {total_pkgs} 个依赖组件到本地环境（磁盘写入中，请耐心等待）...",
                        stage="installing",
                        speed_display=f"0/{total_pkgs} 组件",
                    )
                    continue

                if stripped.startswith("Successfully installed "):
                    with state_lock:
                        state["install_phase"] = False
                        state["pct"] = end_pct
                    _update_job(
                        job_id,
                        progress=end_pct,
                        message="依赖包已全部解压安装完成，准备执行运行校验...",
                        stage="installed",
                        speed_display=None,
                    )

            code = proc.wait()
        finally:
            stop_watcher.set()
            watcher_thread.join(timeout=2.0)

        if code != 0:
            raise RuntimeError(f"pip 安装命令退出码 {code}，请查看下方安装日志排查网络或依赖问题。")
        _update_job(job_id, progress=end_pct, speed_display=None)

    def _cleanup_broken_dists() -> None:
        candidates: list[Path] = []
        purelib = sysconfig.get_paths().get("purelib")
        if purelib:
            candidates.append(Path(purelib))
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "Lib" / "site-packages")
        candidates.append(exe_dir.parent / "Lib" / "site-packages")

        seen: set[Path] = set()
        for site_pkgs in candidates:
            resolved = site_pkgs.resolve()
            if resolved in seen or not resolved.is_dir():
                continue
            seen.add(resolved)
            for item in resolved.glob("~*"):
                try:
                    if item.is_dir():
                        shutil.rmtree(item, ignore_errors=True)
                    else:
                        item.unlink(missing_ok=True)
                except Exception:
                    pass

    def _worker() -> None:
        try:
            py = sys.executable
            mirror = (pip_mirror or "").strip()
            req_file = PROJECT_ROOT / "backend" / "requirements-whisperx.txt"

            _cleanup_broken_dists()
            if _ensure_embeddable_pip_build_env():
                _append_log("已为便携版 Python 写入 pip PEP 517 隔离构建兼容桥接 (sitecustomize.py)。")

            # Ensure setuptools & wheel are installed (Python 3.12+ does not bundle them,
            # and sdists like docopt require setuptools.build_meta to build wheels).
            missing_build_deps: list[str] = []
            for pkg in ("setuptools", "wheel"):
                try:
                    importlib.metadata.version(pkg)
                except importlib.metadata.PackageNotFoundError:
                    missing_build_deps.append(pkg)
            if missing_build_deps:
                prep_cmd = [
                    py,
                    "-m",
                    "pip",
                    "install",
                    "--no-warn-script-location",
                    *missing_build_deps,
                ]
                if mirror:
                    prep_cmd.extend(["-i", mirror])
                _run_pip(
                    prep_cmd,
                    3,
                    8,
                    f"准备构建工具：正在安装 {', '.join(missing_build_deps)}...",
                )

            # Single-pass pip install so PyTorch + torchaudio + whisperx resolve compatible versions together
            # (prevents installing torch 2.15 first and then downgrading to 2.8 for whisperx/pyannote-audio)
            if mode == "cuda":
                install_cmd = [
                    py,
                    "-m",
                    "pip",
                    "install",
                    "torch",
                    "torchaudio",
                    "-r",
                    str(req_file),
                    "--extra-index-url",
                    "https://download.pytorch.org/whl/cu121",
                ]
                if mirror:
                    install_cmd.extend(["-i", mirror])
                _run_pip(
                    install_cmd,
                    8,
                    92,
                    "步骤 1/2：正在统一解析并安装 PyTorch (CUDA 12.1) 与 WhisperX 全部依赖（体积较大，请耐心等待）...",
                )
            else:
                install_cmd = [
                    py,
                    "-m",
                    "pip",
                    "install",
                    "torch",
                    "torchaudio",
                    "-r",
                    str(req_file),
                ]
                if mirror:
                    install_cmd.extend(["-i", mirror])
                else:
                    install_cmd.extend(["--extra-index-url", "https://download.pytorch.org/whl/cpu"])
                _run_pip(
                    install_cmd,
                    8,
                    92,
                    "步骤 1/2：正在统一解析并安装 PyTorch (CPU) 与 WhisperX 全部依赖（首次安装约需 1-3 分钟）...",
                )

            # Step 2: Verify import in subprocess & refresh metadata caches
            _update_job(
                job_id,
                progress=95,
                message="步骤 2/2：正在首次加载并校验 PyTorch 与 WhisperX 原生库（首次加载通常需 10-30 秒）...",
                stage="verifying",
                speed_display="校验中",
            )
            importlib.invalidate_caches()
            verify = subprocess.run(
                [
                    py,
                    "-c",
                    "from backend.whisperx_service import _patch_whisperx_runtime_compat; "
                    "_patch_whisperx_runtime_compat(); "
                    "import torch, torchaudio, whisperx; "
                    "print('PyTorch:', torch.__version__, 'torchaudio:', torchaudio.__version__, 'CUDA:', torch.cuda.is_available())",
                ],
                capture_output=True,
                text=True,
                timeout=120,
            )
            if verify.stdout:
                _append_log(verify.stdout.strip())
            if verify.returncode != 0:
                if verify.stderr:
                    _append_log(verify.stderr.strip())
                raise RuntimeError("依赖已安装，但导入校验失败，请检查下方日志或重启工作台。")

            env_info = check_runtime_environment()
            _update_job(
                job_id,
                status="completed",
                progress=100,
                message="环境安装成功！PyTorch 与 WhisperX 已就绪，可直接执行第四步本地对齐。",
                stage="completed",
                speed_display=None,
                result={"env": env_info},
            )
        except Exception as exc:
            _update_job(
                job_id,
                status="failed",
                stage="failed",
                speed_display=None,
                error=str(exc),
                message=f"环境安装失败：{exc}",
            )

    threading.Thread(target=_worker, daemon=True).start()
    return job_id

