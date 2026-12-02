from __future__ import annotations

import html
import re
from collections import Counter
from typing import Any

from .models_schema import CleanOptions

# Common parenthetical non-speech sound cues (avoid removing genuine prose in parentheses)
PAREN_SOUND_CUE_PATTERN = re.compile(
    r"\(\s*(?:"
    r"music|soft music|upbeat music|background music|dramatic music|theme music|instrumental|"
    r"applause|clapping|cheering|cheers|laughter|laughing|laughs|chuckles|giggles|"
    r"sighs?|gasps?|coughs?|clears throat|sniffs?|groans?|crying|sobbing|"
    r"inaudible|unintelligible|crosstalk|overlapping speech|silence|pause|beep|bell|chime|"
    r"sound effect|sfx|static|noise|wind|rain|thunder|door closes?|footsteps?|phone rings?|"
    r"speaking foreign language|foreign language|singing|humming|whistling"
    r")[^)]{0,30}\)",
    flags=re.IGNORECASE,
)

# Bracketed cues like [music], [Music], [APPLAUSE], [laughter], [00:01:23], [inaudible]
BRACKET_TAG_PATTERN = re.compile(r"\[[^\]\n]{1,60}\]")

# Leading or inline chevron markers such as >>>, >>, >
CHEVRON_PATTERN = re.compile(r"(?:^|\s)>{1,4}\s*", flags=re.MULTILINE)

# Music note symbols and enclosed lyrics markers
MUSIC_SYMBOL_PATTERN = re.compile(r"[♪♫♬♩]+")

# Inline or leading timestamps like 00:01:23, 01:23.450, 00:01:23,450 --> 00:01:26,000
TIMESTAMP_LINE_PATTERN = re.compile(
    r"^\s*\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\s*(?:-->\s*\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)?\s*$",
    flags=re.MULTILINE,
)
INLINE_TIMESTAMP_PATTERN = re.compile(r"\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d{1,3})?\b")

# Speaker labels at line start like "SPEAKER 1:", "Host:", "John Doe:"
SPEAKER_LABEL_PATTERN = re.compile(r"^[ \t]*[A-Z][A-Za-z0-9 _.-]{0,24}:\s+", flags=re.MULTILINE)


def clean_english_transcript(raw_text: str, options: CleanOptions | None = None) -> dict[str, Any]:
    """Clean uploaded English transcript by removing >>>, [music], sound cues, etc."""
    opts = options or CleanOptions()
    removed_counts: Counter[str] = Counter()
    removed_examples: list[str] = []

    def _record(label: str, match: re.Match[str]) -> str:
        token = match.group(0).strip()
        removed_counts[label] += 1
        if token and len(removed_examples) < 25 and token not in removed_examples:
            removed_examples.append(token)
        return " "

    # Normalize BOM, zero-width chars, HTML entities (&gt;&gt;&gt; -> >>>), line endings
    text = raw_text.lstrip("\ufeff")
    text = text.replace("\u200b", "").replace("\u200c", "").replace("\u200d", "").replace("\xa0", " ")
    text = html.unescape(text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")

    if opts.remove_timestamps:
        text = TIMESTAMP_LINE_PATTERN.sub(lambda m: _record("时间戳行", m), text)
        text = INLINE_TIMESTAMP_PATTERN.sub(lambda m: _record("行内时间戳", m), text)

    if opts.remove_bracket_tags:
        text = BRACKET_TAG_PATTERN.sub(lambda m: _record("方括号标记 [..]", m), text)

    if opts.remove_paren_sound_cues:
        text = PAREN_SOUND_CUE_PATTERN.sub(lambda m: _record("音效标记 (..)", m), text)

    if opts.remove_music_symbols:
        text = MUSIC_SYMBOL_PATTERN.sub(lambda m: _record("音乐符号 ♪", m), text)

    if opts.remove_chevrons:
        # Handle consecutive >>> anywhere (both line-start and mid-line YouTube auto-caption style)
        text = re.sub(r">{2,}", lambda m: _record("对话提示符 >>>", m), text)
        text = CHEVRON_PATTERN.sub(
            lambda m: ("\n" if m.group(0).startswith("\n") else " ") if _record("对话提示符 >", m) else " ",
            text,
        )

    if opts.remove_speaker_labels:
        text = SPEAKER_LABEL_PATTERN.sub(lambda m: _record("说话人标签", m), text)

    if opts.normalize_whitespace:
        # Clean spaces around punctuation and collapse excess blank lines
        lines = []
        for raw_line in text.split("\n"):
            line = re.sub(r"[ \t]+", " ", raw_line).strip()
            line = re.sub(r"\s+([,.!?;:])", r"\1", line)
            lines.append(line)
        # Preserve paragraph breaks while removing empty clutter
        cleaned_paragraphs: list[str] = []
        current_para: list[str] = []
        for line in lines:
            if not line:
                if current_para:
                    cleaned_paragraphs.append(" ".join(current_para))
                    current_para = []
            else:
                current_para.append(line)
        if current_para:
            cleaned_paragraphs.append(" ".join(current_para))
        text = "\n\n".join(cleaned_paragraphs).strip()
    else:
        text = text.strip()

    raw_words = len(re.findall(r"[A-Za-z0-9']+", raw_text))
    cleaned_words = len(re.findall(r"[A-Za-z0-9']+", text))

    return {
        "cleaned_text": text,
        "stats": {
            "raw_chars": len(raw_text),
            "cleaned_chars": len(text),
            "raw_words": raw_words,
            "cleaned_words": cleaned_words,
            "total_removed": sum(removed_counts.values()),
            "removed_breakdown": dict(removed_counts),
            "removed_examples": removed_examples,
        },
    }
