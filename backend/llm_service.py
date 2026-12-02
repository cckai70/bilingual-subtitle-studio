from __future__ import annotations

import difflib
import json
import math
import re
from typing import Any

import httpx

from .models_schema import LLMConfig, SubtitleCue


def _normalize_base_url(base_url: str) -> str:
    url = (base_url or "").strip().rstrip("/")
    if not url:
        raise ValueError("请先在设置中填写 OpenAI 兼容的 Base URL。")
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    return url


def _build_headers(api_key: str) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    key = (api_key or "").strip()
    if key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


def _extract_json_block(text: str) -> Any:
    """Robustly parse JSON object/array from an LLM response (handles markdown code fences)."""
    raw = (text or "").strip()
    if not raw:
        raise ValueError("大模型返回内容为空。")

    # Strip <think>...</think> reasoning tags if returned by reasoning models (e.g. DeepSeek-R1)
    raw = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE).strip()

    # Try direct parse first
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        pass

    # Try fenced ```json ... ```
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw, flags=re.IGNORECASE)
    if fence_match:
        try:
            return json.loads(fence_match.group(1).strip())
        except json.JSONDecodeError:
            pass

    # Try outermost { ... } or [ ... ]
    first_obj = raw.find("{")
    first_arr = raw.find("[")
    starts = [i for i in (first_obj, first_arr) if i != -1]
    if starts:
        start = min(starts)
        open_ch = raw[start]
        close_ch = "}" if open_ch == "{" else "]"
        end = raw.rfind(close_ch)
        if end > start:
            candidate = raw[start : end + 1]
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                pass

    raise ValueError(f"无法解析模型返回的 JSON 格式。原始输出前 300 字符：{raw[:300]}")


async def chat_completion(
    llm: LLMConfig,
    messages: list[dict[str, str]],
    temperature: float | None = None,
    json_mode: bool = False,
    timeout: float = 180.0,
) -> str:
    base_url = _normalize_base_url(llm.base_url)
    if not (llm.model or "").strip():
        raise ValueError("请先填写模型名称（Model）。")

    endpoint = f"{base_url}/chat/completions"
    payload: dict[str, Any] = {
        "model": llm.model.strip(),
        "messages": messages,
        "temperature": llm.temperature if temperature is None else temperature,
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(endpoint, headers=_build_headers(llm.api_key), json=payload)
        # Fallback if a custom OpenAI-compatible provider rejects response_format
        if resp.status_code == 400 and json_mode:
            payload.pop("response_format", None)
            resp = await client.post(endpoint, headers=_build_headers(llm.api_key), json=payload)

        if resp.status_code >= 400:
            detail = resp.text[:600]
            raise RuntimeError(f"大模型 API 调用失败 (HTTP {resp.status_code}): {detail}")

        data = resp.json()
        choices = data.get("choices") or []
        if not choices:
            raise RuntimeError(f"大模型未返回 choices: {str(data)[:400]}")
        content = choices[0].get("message", {}).get("content", "")
        if isinstance(content, list):
            # Handle multi-part content blocks
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        return str(content).strip()


async def list_remote_models(llm: LLMConfig) -> list[str]:
    base_url = _normalize_base_url(llm.base_url)
    endpoint = f"{base_url}/models"
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(endpoint, headers=_build_headers(llm.api_key))
        if resp.status_code >= 400:
            raise RuntimeError(f"获取模型列表失败 (HTTP {resp.status_code}): {resp.text[:400]}")
        data = resp.json()
        models = [item["id"] for item in data.get("data", []) if isinstance(item, dict) and item.get("id")]
        return sorted(set(models))


async def test_llm_connection(llm: LLMConfig) -> dict[str, Any]:
    reply = await chat_completion(
        llm=llm,
        messages=[
            {"role": "system", "content": "You are a concise connectivity probe."},
            {"role": "user", "content": "Reply with exactly: OK"},
        ],
        temperature=0.0,
        timeout=30.0,
    )
    return {"ok": True, "reply": reply[:100]}


def _split_text_into_chunks(text: str, max_chars: int = 3800) -> list[str]:
    """Split long English text into paragraph/sentence-safe chunks."""
    clean = text.strip()
    if len(clean) <= max_chars:
        return [clean] if clean else []

    paragraphs = [p.strip() for p in re.split(r"\n{2,}", clean) if p.strip()]
    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0

    for para in paragraphs:
        if len(para) > max_chars:
            # Flush current buffer first
            if buf:
                chunks.append("\n\n".join(buf))
                buf, buf_len = [], 0
            # Split long paragraph by sentence boundaries
            sentences = re.split(r"(?<=[.!?])\s+", para)
            s_buf: list[str] = []
            s_len = 0
            for sent in sentences:
                if s_buf and s_len + len(sent) + 1 > max_chars:
                    chunks.append(" ".join(s_buf))
                    s_buf, s_len = [sent], len(sent)
                else:
                    s_len += len(sent) + (1 if s_buf else 0)
                    s_buf.append(sent)
            if s_buf:
                chunks.append(" ".join(s_buf))
            continue

        if buf and buf_len + len(para) + 2 > max_chars:
            chunks.append("\n\n".join(buf))
            buf, buf_len = [para], len(para)
        else:
            buf.append(para)
            buf_len += len(para) + 2

    if buf:
        chunks.append("\n\n".join(buf))
    return chunks


# ==========================
# STEP 2: Full-Text Translation
# ==========================
async def translate_full_text(
    llm: LLMConfig,
    english_text: str,
    style_hint: str = "",
    glossary: str = "",
) -> dict[str, Any]:
    text = (english_text or "").strip()
    if not text:
        raise ValueError("英文文稿为空，请先在第一步上传并清洗英文文本。")

    chunks = _split_text_into_chunks(text, max_chars=4000)
    translated_parts: list[str] = []
    prev_en_tail = ""
    prev_zh_tail = ""

    style_block = style_hint.strip() or "视频口语自然流畅，准确传神，避免生硬机翻"
    glossary_block = f"\n专有名词/术语表（请严格遵守）：\n{glossary.strip()}\n" if glossary.strip() else ""

    system_prompt = (
        "你是一位资深英译中影视字幕与视频文案翻译专家。\n"
        "任务：将用户提供的英文视频文稿完整翻译为自然、地道、口语化的简体中文全文。\n"
        "要求：\n"
        "1. 忠实传达原意、情绪与语气，不要遗漏任何内容，也不要自行添加解释说明或标题。\n"
        "2. 翻译风格：" + style_block + "。\n"
        "3. 根据中文表达习惯合理调整长难句或倒装句的语序，使中文读起来流畅自然。\n"
        "4. 保持合理的段落划分，直接输出中文译文，不要输出 Markdown 代码块或任何额外前后缀。"
        + glossary_block
    )

    for idx, chunk in enumerate(chunks):
        context_note = ""
        if idx > 0 and prev_en_tail and prev_zh_tail:
            context_note = (
                "【前文衔接参考（仅供保持上下文连贯和术语一致，请勿重复翻译）】\n"
                f"前文英文结尾：{prev_en_tail}\n"
                f"前文中文结尾：{prev_zh_tail}\n\n"
                "【请仅翻译以下当前段落】\n"
            )
        user_prompt = f"{context_note}{chunk}"
        zh_chunk = await chat_completion(
            llm=llm,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=llm.temperature,
        )
        # Strip reasoning blocks if any
        zh_chunk = re.sub(r"<think>[\s\S]*?</think>", "", zh_chunk, flags=re.IGNORECASE).strip()
        translated_parts.append(zh_chunk)
        prev_en_tail = chunk[-300:]
        prev_zh_tail = zh_chunk[-200:]

    full_zh = "\n\n".join(translated_parts).strip()
    return {
        "chinese_text": full_zh,
        "chunks_processed": len(chunks),
        "char_count": len(full_zh),
    }


# ==========================
# STEP 3: Semantic English Segmentation
# ==========================
def _word_tokens(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", text.lower())


def compute_segmentation_metrics(
    original_english: str,
    lines: list[str],
    min_chars: int,
    max_chars: int,
    overflow_ratio: float = 0.20,
) -> dict[str, Any]:
    soft_max = int(math.ceil(max_chars * (1.0 + overflow_ratio)))
    in_range = 0
    within_overflow = 0
    over_limit = 0
    under_min = 0

    for line in lines:
        n = len(line)
        if n < min_chars:
            under_min += 1
        elif n <= max_chars:
            in_range += 1
        elif n <= soft_max:
            within_overflow += 1
        else:
            over_limit += 1

    orig_tokens = _word_tokens(original_english)
    seg_tokens = _word_tokens(" ".join(lines))
    matcher = difflib.SequenceMatcher(None, orig_tokens, seg_tokens, autojunk=False)
    fidelity = round(matcher.ratio() * 100.0, 2) if orig_tokens else 100.0

    return {
        "total_lines": len(lines),
        "min_chars": min_chars,
        "max_chars": max_chars,
        "soft_max_chars": soft_max,
        "in_range": in_range,
        "within_overflow": within_overflow,
        "over_limit": over_limit,
        "under_min": under_min,
        "word_fidelity_pct": fidelity,
        "orig_word_count": len(orig_tokens),
        "segmented_word_count": len(seg_tokens),
    }


async def segment_english_text(
    llm: LLMConfig,
    english_text: str,
    mode: str = "landscape",
    min_chars: int = 30,
    max_chars: int = 80,
    overflow_ratio: float = 0.20,
) -> dict[str, Any]:
    text = (english_text or "").strip()
    if not text:
        raise ValueError("英文文稿为空，请先完成第一步。")

    if mode == "portrait":
        min_chars, max_chars = 1, 50
    elif mode == "landscape":
        min_chars, max_chars = 30, 80

    soft_max = int(math.ceil(max_chars * (1.0 + overflow_ratio)))
    mode_label = "竖屏" if mode == "portrait" else ("横屏" if mode == "landscape" else "自定义")

    system_prompt = (
        "你是一位专业英文字幕时间轴断句师。\n"
        "任务：将输入的完整英文文稿切分为适合视频字幕逐条展示的英文句子/意群列表。\n"
        f"当前屏幕模式：{mode_label}字幕。\n"
        f"目标单条长度：{min_chars}–{max_chars} 个英文字符（含空格与标点）。\n"
        f"弹性上限规则：为保证语义完整与句型自然，上限可以灵活打破，超出 20% 以内（即最多约 {soft_max} 个字符）都是完全允许的；内容连贯与自然断句比死板卡字数更重要！\n"
        "核心断句原则：\n"
        "1. 优先在句号、问号、感叹号、分号、逗号或从句引导词（that/which/who/because/when/while/if/and/but/so）处自然断开。\n"
        "2. 严禁把紧密短语强行拆开（例如不要把冠词/介词/助动词与紧随其后的核心词拆到两行，如 'in the / morning' 或 'want to / go'）。\n"
        "3. 优先尊重自然停顿与完整语义：独立短句可直接成行，不要硬拼不相关的下一句；如果是被截断的零散碎片（非完整意群），则优先与相邻同义意群合并。\n"
        "4. 【严格保真】逐词保留原文的所有英文单词和顺序，绝对不要改写、增删、总结或纠错替换原词，否则后续 WhisperX 音频强制对齐会失准！\n"
        '5. 输出格式：必须严格输出 JSON 对象，格式为 {"lines": ["第一条英文", "第二条英文", ...]}，不要输出任何额外说明。'
    )

    chunks = _split_text_into_chunks(text, max_chars=2800)
    all_lines: list[str] = []

    for chunk in chunks:
        raw = await chat_completion(
            llm=llm,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"请对以下英文文稿进行自然字幕断句：\n\n{chunk}"},
            ],
            temperature=min(llm.temperature, 0.25),
            json_mode=True,
        )

        parsed_lines: list[str] = []
        try:
            obj = _extract_json_block(raw)
            if isinstance(obj, dict) and isinstance(obj.get("lines"), list):
                parsed_lines = [str(x).strip() for x in obj["lines"] if str(x).strip()]
            elif isinstance(obj, list):
                parsed_lines = [str(x).strip() for x in obj if str(x).strip()]
        except ValueError:
            # Fallback: parse non-empty lines if provider returned plain text
            cleaned_raw = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE).strip()
            for line in cleaned_raw.splitlines():
                s = re.sub(r"^\s*\d+[\.\)、]\s*", "", line).strip()
                if s:
                    parsed_lines.append(s)

        if not parsed_lines:
            raise RuntimeError("模型未返回有效的断句结果，请重试或更换模型。")

        all_lines.extend(parsed_lines)

    metrics = compute_segmentation_metrics(text, all_lines, min_chars, max_chars, overflow_ratio)
    return {
        "lines": all_lines,
        "metrics": metrics,
    }


# ==========================
# STEP 5: Strict Cue-Count-Matched Bilingual Chinese Splitting
# ==========================
def _clean_zh_subtitle_line(line: str, strip_trailing_punctuation: bool) -> str:
    s = re.sub(r"\s+", " ", (line or "").strip())
    if strip_trailing_punctuation:
        # Remove trailing Chinese/English period or comma (keep ? ! … —)
        s = re.sub(r"[。，,.、；;]+$", "", s).strip()
    return s


def _parse_indexed_zh_map(raw: str, expected_indices: list[int]) -> dict[int, str]:
    obj = _extract_json_block(raw)
    result: dict[int, str] = {}

    if isinstance(obj, dict):
        items = obj.get("items") or obj.get("subtitles") or obj.get("cues") or obj.get("lines")
        if isinstance(items, list):
            if items and isinstance(items[0], dict):
                for item in items:
                    idx = item.get("index", item.get("id"))
                    zh = item.get("zh", item.get("chinese", item.get("text", "")))
                    if idx is not None:
                        try:
                            result[int(idx)] = str(zh).strip()
                        except (TypeError, ValueError):
                            pass
            else:
                for pos, val in enumerate(items):
                    if pos < len(expected_indices):
                        result[expected_indices[pos]] = str(val).strip()
        else:
            # Dict mapping "1": "...", "2": "..."
            for k, v in obj.items():
                try:
                    result[int(k)] = str(v).strip()
                except (TypeError, ValueError):
                    pass
    elif isinstance(obj, list):
        if obj and isinstance(obj[0], dict):
            for item in obj:
                idx = item.get("index", item.get("id"))
                zh = item.get("zh", item.get("chinese", item.get("text", "")))
                if idx is not None:
                    try:
                        result[int(idx)] = str(zh).strip()
                    except (TypeError, ValueError):
                        pass
        else:
            for pos, val in enumerate(obj):
                if pos < len(expected_indices):
                    result[expected_indices[pos]] = str(val).strip()

    return result


def _group_cues_into_batches(cues: list[SubtitleCue], max_batch_size: int = 45) -> list[list[SubtitleCue]]:
    """Split cues into batches near sentence boundaries so inversions/clauses stay together."""
    if len(cues) <= max_batch_size:
        return [cues]

    batches: list[list[SubtitleCue]] = []
    start = 0
    n = len(cues)
    while start < n:
        end = min(start + max_batch_size, n)
        if end < n:
            # Look backward up to 10 cues for a sentence-ending punctuation mark
            best = end
            for probe in range(end, max(start + 15, end - 12), -1):
                if re.search(r'[.!?]["\')\]]?$', cues[probe - 1].en.strip()):
                    best = probe
                    break
            end = best
        batches.append(cues[start:end])
        start = end
    return batches


async def align_bilingual_chinese(
    llm: LLMConfig,
    chinese_text: str,
    cues: list[SubtitleCue],
    strip_trailing_punctuation: bool = True,
    style_hint: str = "",
) -> dict[str, Any]:
    if not cues:
        raise ValueError("英文字幕条数为 0，请先完成第四步生成英文 SRT。")

    zh_manuscript = (chinese_text or "").strip()
    batches = _group_cues_into_batches(cues, max_batch_size=45)
    total_cues = len(cues)

    # Slice Chinese reference proportionally with generous overlap when batched
    zh_len = len(zh_manuscript)
    all_zh_by_index: dict[int, str] = {}
    repair_count = 0

    style_extra = f"\n额外风格要求：{style_hint.strip()}\n" if style_hint.strip() else ""
    punct_rule = (
        "5. 字幕排版习惯：去掉中文字幕行末的句号和逗号，保留问号、感叹号、省略号。"
        if strip_trailing_punctuation
        else "5. 保留自然的中文标点。"
    )

    system_prompt = (
        "你是一位顶级影视双语字幕匹配与拆句专家。\n"
        "任务：结合参考的中文全文译稿，为每一条带编号的英文字幕拆分并生成对应的中文字幕。\n"
        "核心铁律（务必严格遵守）：\n"
        "1. 【字幕条数严格一一对应】输入提供了哪些编号（index），输出就必须完整包含完全相同的全部编号，一条不能多、一条不能少、不能合并、不能留空！\n"
        "2. 【优先保证中文表达顺畅（支持倒装句调序）】如果英文使用了倒装句、后置定语、长状语从句等结构，导致逐条机械对应会让中文生硬拗口，允许在相邻的几条字幕之间调整中文语序和切分位置，确保观众按时间顺序看中文时自然顺滑，不需要每条与英文逐词严格语义对应，但最终字幕条数必须严格对应。\n"
        "3. 尽量复用和保持【中文全文参考稿】中的高质量措辞与统一术语，使全文风格一致。\n"
        "4. 每条中文字幕长度应与对应英文大致协调，适合单行屏幕阅读。\n"
        + punct_rule
        + style_extra
        + '\n输出格式：必须严格返回 JSON 对象：{"items": [{"index": 1, "zh": "第一条中文"}, {"index": 2, "zh": "第二条中文"}]}，不要输出其他任何内容。'
    )

    processed_so_far = 0
    for batch_idx, batch in enumerate(batches):
        expected_indices = [c.index for c in batch]
        en_listing = "\n".join(f"{c.index}. {c.en.strip()}" for c in batch)

        # Provide full Chinese text if short, or overlapping slice if very long
        if zh_len <= 5000 or len(batches) == 1:
            zh_ref = zh_manuscript
        else:
            start_ratio = max(0.0, (processed_so_far / total_cues) - 0.12)
            end_ratio = min(1.0, ((processed_so_far + len(batch)) / total_cues) + 0.12)
            zh_ref = zh_manuscript[int(zh_len * start_ratio) : int(zh_len * end_ratio)]

        user_prompt = (
            f"【中文全文参考稿】\n{zh_ref or '（未提供参考稿，请直接高质量翻译并匹配）'}\n\n"
            f"【英文字幕列表（本批次共 {len(batch)} 条，编号 {expected_indices[0]} 到 {expected_indices[-1]}）】\n"
            f"{en_listing}\n\n"
            f"请严格输出上述全部 {len(batch)} 个编号对应的中文字幕 JSON。"
        )

        raw = await chat_completion(
            llm=llm,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=min(llm.temperature, 0.3),
            json_mode=True,
        )

        mapped = _parse_indexed_zh_map(raw, expected_indices)
        missing = [idx for idx in expected_indices if not mapped.get(idx, "").strip()]

        # Automatic repair pass if any cue index was missed or left empty
        if missing:
            repair_count += 1
            missing_listing = "\n".join(
                f"{c.index}. {c.en.strip()}" for c in batch if c.index in missing
            )
            context_neighbors = "\n".join(
                f"{c.index}. EN: {c.en.strip()} | ZH: {mapped.get(c.index, '[待补齐]')}"
                for c in batch
            )
            repair_prompt = (
                f"刚才的输出缺少或留空了以下 {len(missing)} 个编号：{missing}。\n"
                "以下是当前批次完整上下文：\n"
                f"{context_neighbors}\n\n"
                "请仅补齐缺失编号的中文字幕，确保与上下文衔接顺畅，严格返回 JSON："
                '{"items": [{"index": 编号, "zh": "对应中文"}]}\n'
                f"需要补齐的英文字幕：\n{missing_listing}"
            )
            repair_raw = await chat_completion(
                llm=llm,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": repair_prompt},
                ],
                temperature=0.2,
                json_mode=True,
            )
            repaired_map = _parse_indexed_zh_map(repair_raw, missing)
            for idx in missing:
                if repaired_map.get(idx, "").strip():
                    mapped[idx] = repaired_map[idx]

        for idx in expected_indices:
            all_zh_by_index[idx] = _clean_zh_subtitle_line(
                mapped.get(idx, ""), strip_trailing_punctuation
            )

        processed_so_far += len(batch)

    updated_cues: list[dict[str, Any]] = []
    empty_indices: list[int] = []
    for cue in cues:
        zh_val = all_zh_by_index.get(cue.index, "")
        if not zh_val:
            empty_indices.append(cue.index)
        updated_cues.append(
            {
                "index": cue.index,
                "start": cue.start,
                "end": cue.end,
                "en": cue.en,
                "zh": zh_val,
            }
        )

    return {
        "cues": updated_cues,
        "verification": {
            "en_count": len(cues),
            "zh_non_empty_count": len(cues) - len(empty_indices),
            "strict_match": len(empty_indices) == 0 and len(updated_cues) == len(cues),
            "empty_indices": empty_indices,
            "batches": len(batches),
            "repair_passes": repair_count,
        },
    }
