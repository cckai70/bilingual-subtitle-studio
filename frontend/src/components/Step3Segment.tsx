import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Merge,
  Monitor,
  Plus,
  Scissors,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { segmentEnglish } from '../api';
import type { LLMConfig, SegmentationMetrics } from '../types';

interface Step3SegmentProps {
  llm: LLMConfig;
  cleanedEnglish: string;
  mode: 'portrait' | 'landscape' | 'custom';
  minChars: number;
  maxChars: number;
  lines: string[];
  metrics: SegmentationMetrics | null;
  onModeChange: (mode: 'portrait' | 'landscape' | 'custom', min: number, max: number) => void;
  onLinesChange: (lines: string[], metrics: SegmentationMetrics | null) => void;
  onOpenSettings: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export const Step3Segment: React.FC<Step3SegmentProps> = ({
  llm,
  cleanedEnglish,
  mode,
  minChars,
  maxChars,
  lines,
  metrics,
  onModeChange,
  onLinesChange,
  onOpenSettings,
  onPrev,
  onNext,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const softMax = Math.ceil(maxChars * 1.2);

  const liveStats = useMemo(() => {
    let inRange = 0;
    let withinOverflow = 0;
    let overLimit = 0;
    let underMin = 0;
    for (const line of lines) {
      const len = line.length;
      if (len < minChars) underMin++;
      else if (len <= maxChars) inRange++;
      else if (len <= softMax) withinOverflow++;
      else overLimit++;
    }
    return { inRange, withinOverflow, overLimit, underMin };
  }, [lines, minChars, maxChars, softMax]);

  const handleRunSegment = async () => {
    if (!cleanedEnglish.trim()) {
      setError('英文文稿为空，请先完成第一步。');
      return;
    }
    if (!llm.base_url.trim() || !llm.model.trim()) {
      setError('请先配置大模型 API。');
      onOpenSettings();
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await segmentEnglish({
        llm,
        english_text: cleanedEnglish,
        mode,
        min_chars: minChars,
        max_chars: maxChars,
        overflow_ratio: 0.2,
      });
      onLinesChange(res.lines, res.metrics);
    } catch (err: any) {
      setError(err.message || '智能断句失败');
    } finally {
      setLoading(false);
    }
  };

  const updateLine = (idx: number, val: string) => {
    const next = [...lines];
    next[idx] = val;
    onLinesChange(next, metrics);
  };

  const mergeWithNext = (idx: number) => {
    if (idx >= lines.length - 1) return;
    const next = [...lines];
    next[idx] = `${next[idx].trim()} ${next[idx + 1].trim()}`.trim();
    next.splice(idx + 1, 1);
    onLinesChange(next, metrics);
  };

  const splitLineAtMiddle = (idx: number) => {
    const text = lines[idx].trim();
    const words = text.split(/\s+/);
    if (words.length < 2) return;
    const mid = Math.ceil(words.length / 2);
    const left = words.slice(0, mid).join(' ');
    const right = words.slice(mid).join(' ');
    const next = [...lines];
    next.splice(idx, 1, left, right);
    onLinesChange(next, metrics);
  };

  const insertAfter = (idx: number) => {
    const next = [...lines];
    next.splice(idx + 1, 0, '');
    onLinesChange(next, metrics);
  };

  const deleteLine = (idx: number) => {
    const next = lines.filter((_, i) => i !== idx);
    onLinesChange(next, metrics);
  };

  const badgeClassForLen = (len: number) => {
    if (len === 0) return 'pill-danger';
    if (len <= maxChars && len >= minChars) return 'pill-success';
    if (len > maxChars && len <= softMax) return 'pill-warning';
    if (len > softMax) return 'pill-danger';
    return '';
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Scissors size={16} /> 第三步：大模型语义智能断句（竖屏 / 横屏可选）
          </h3>
          <button
            type="button"
            className="btn btn-primary"
            disabled={loading || !cleanedEnglish.trim()}
            onClick={handleRunSegment}
          >
            {loading ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
            <span>{loading ? '大模型智能断句中...' : lines.length ? '重新智能断句' : '开始智能断句'}</span>
          </button>
        </div>

        {/* Mode Presets */}
        <div className="row" style={{ marginBottom: 14, alignItems: 'stretch' }}>
          <button
            type="button"
            className={`mode-card ${mode === 'portrait' ? 'active' : ''}`}
            onClick={() => onModeChange('portrait', 1, 50)}
          >
            <div className="row" style={{ marginBottom: 6 }}>
              <Smartphone size={17} color="var(--accent)" />
              <strong style={{ fontSize: 14 }}>竖屏模式（9:16 短视频）</strong>
            </div>
            <div className="secondary">目标长度：1 – 50 英文字符</div>
            <div className="muted" style={{ marginTop: 3 }}>
              弹性上限 +20%（最高 60 字符），保证句型与语义连贯
            </div>
          </button>

          <button
            type="button"
            className={`mode-card ${mode === 'landscape' ? 'active' : ''}`}
            onClick={() => onModeChange('landscape', 30, 80)}
          >
            <div className="row" style={{ marginBottom: 6 }}>
              <Monitor size={17} color="var(--cyan)" />
              <strong style={{ fontSize: 14 }}>横屏模式（16:9 常规视频）</strong>
            </div>
            <div className="secondary">目标长度：30 – 80 英文字符</div>
            <div className="muted" style={{ marginTop: 3 }}>
              弹性上限 +20%（最高 96 字符），自然停顿不割裂意群
            </div>
          </button>

          <div
            className={`mode-card ${mode === 'custom' ? 'active' : ''}`}
            onClick={() => mode !== 'custom' && onModeChange('custom', minChars, maxChars)}
          >
            <div className="row" style={{ marginBottom: 6 }}>
              <Scissors size={16} />
              <strong style={{ fontSize: 14 }}>自定义字符范围</strong>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input mono"
                type="number"
                min={1}
                max={150}
                value={minChars}
                onChange={(e) => onModeChange('custom', Math.max(1, parseInt(e.target.value || '1', 10)), maxChars)}
                style={{ width: 74, padding: '5px 8px' }}
              />
              <span className="muted">至</span>
              <input
                className="input mono"
                type="number"
                min={10}
                max={200}
                value={maxChars}
                onChange={(e) => onModeChange('custom', minChars, Math.max(10, parseInt(e.target.value || '50', 10)))}
                style={{ width: 74, padding: '5px 8px' }}
              />
              <span className="muted">字符（+20% ≤ {softMax}）</span>
            </div>
          </div>
        </div>

        {error && (
          <div className="alert alert-danger" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        {/* Metrics Summary */}
        {lines.length > 0 && (
          <div className="row" style={{ marginBottom: 14 }}>
            <span className="pill pill-accent">总断句条数：{lines.length} 条</span>
            <span className="pill pill-success">
              目标区间 ({minChars}-{maxChars})：{liveStats.inRange}
            </span>
            <span className="pill pill-warning">
              +20% 弹性区间 ({maxChars + 1}-{softMax})：{liveStats.withinOverflow}
            </span>
            {liveStats.overLimit > 0 && (
              <span className="pill pill-danger">超出弹性上限 (&gt;{softMax})：{liveStats.overLimit}</span>
            )}
            {(minChars > 1 || liveStats.underMin > 0) && (
              <span className="pill">短句 (&lt;{minChars})：{liveStats.underMin}</span>
            )}
            {metrics && (
              <span
                className={`pill ${metrics.word_fidelity_pct >= 96 ? 'pill-success' : 'pill-warning'}`}
                title="断句结果与原始清洗英文文稿的逐词一致率（高一致率有助于 WhisperX 精准对齐）"
              >
                原文词保真度：{metrics.word_fidelity_pct}%（{metrics.segmented_word_count}/{metrics.orig_word_count} 词）
              </span>
            )}
          </div>
        )}

        {/* Editable Segmented Lines */}
        {lines.length === 0 ? (
          <div
            className="alert alert-info"
            style={{ justifyContent: 'center', padding: '32px 18px', textAlign: 'center' }}
          >
            选择「竖屏模式（1-50字符）」或「横屏模式（30-80字符）」，点击右上角「开始智能断句」，大模型将按语义与句型自然切分英文。
          </div>
        ) : (
          <div className="cue-list">
            {lines.map((line, idx) => {
              const len = line.length;
              return (
                <div
                  key={idx}
                  className="cue-row"
                  style={{ display: 'flex', alignItems: 'center', gap: 10 }}
                >
                  <span
                    className="mono muted"
                    style={{ width: 34, textAlign: 'right', flexShrink: 0, fontWeight: 600 }}
                  >
                    #{idx + 1}
                  </span>

                  <input
                    className="input"
                    value={line}
                    onChange={(e) => updateLine(idx, e.target.value)}
                    placeholder="输入或编辑该条英文字幕..."
                    style={{ flex: 1 }}
                  />

                  <span
                    className={`pill mono ${badgeClassForLen(len)}`}
                    style={{ minWidth: 68, justifyContent: 'center', flexShrink: 0 }}
                    title={`当前 ${len} 英文字符（目标 ${minChars}-${maxChars}，弹性上限 ${softMax}）`}
                  >
                    {len} ch
                  </span>

                  <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="从此行中间拆分"
                      onClick={() => splitLineAtMiddle(idx)}
                    >
                      <Scissors size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="与下一行合并"
                      disabled={idx >= lines.length - 1}
                      onClick={() => mergeWithNext(idx)}
                    >
                      <Merge size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="在下方插入一行"
                      onClick={() => insertAfter(idx)}
                    >
                      <Plus size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      title="删除此行"
                      onClick={() => deleteLine(idx)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="step-footer">
          <button type="button" className="btn" onClick={onPrev}>
            <ArrowLeft size={15} /> 上一步：全文翻译
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={lines.filter((l) => l.trim()).length === 0}
            onClick={onNext}
          >
            <span>下一步：WhisperX 本地对齐生成英文 SRT</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
