from __future__ import annotations

import re
from typing import Iterable

from .models_schema import SubtitleCue


def format_srt_timestamp(seconds: float) -> str:
    """Format float seconds into SRT timestamp HH:MM:SS,mmm."""
    safe = max(0.0, float(seconds))
    total_ms = int(round(safe * 1000))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def parse_srt_timestamp(ts: str) -> float:
    m = re.match(r"^\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*$", ts)
    if not m:
        raise ValueError(f"Invalid SRT timestamp: {ts}")
    h, mi, s, ms = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4).ljust(3, "0"))
    return h * 3600 + mi * 60 + s + ms / 1000.0


def build_srt(
    cues: Iterable[SubtitleCue],
    layout: str = "en_zh",
) -> str:
    """Render cues into standard SRT text."""
    blocks: list[str] = []
    for idx, cue in enumerate(cues, start=1):
        start_ts = format_srt_timestamp(cue.start)
        end_ts = format_srt_timestamp(max(cue.end, cue.start + 0.1))
        en_line = (cue.en or "").strip()
        zh_line = (cue.zh or "").strip()

        if layout == "en_only":
            body = en_line
        elif layout == "zh_only":
            body = zh_line
        elif layout == "zh_en":
            body = f"{zh_line}\n{en_line}" if zh_line else en_line
        else:  # en_zh (default bilingual: English on top, Chinese below)
            body = f"{en_line}\n{zh_line}" if zh_line else en_line

        blocks.append(f"{idx}\n{start_ts} --> {end_ts}\n{body}")
    return "\n\n".join(blocks) + ("\n" if blocks else "")
