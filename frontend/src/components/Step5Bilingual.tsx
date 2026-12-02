import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Loader2,
  Play,
  Sparkles,
  Subtitles,
} from 'lucide-react';
import { alignBilingualChinese, exportSrtFile, formatSrtTime } from '../api';
import type { BilingualVerification, LLMConfig, MediaInfo, SubtitleCue } from '../types';
import { MediaPreviewPlayer } from './MediaPreviewPlayer';

interface Step5BilingualProps {
  llm: LLMConfig;
  media: MediaInfo | null;
  chineseText: string;
  cues: SubtitleCue[];
  verification: BilingualVerification | null;
  onCuesChange: (cues: SubtitleCue[]) => void;
  onVerificationChange: (v: BilingualVerification | null) => void;
  onBilingualGenerated?: (cues: SubtitleCue[], verification: BilingualVerification) => void;
  onOpenSettings: () => void;
  onPrev: () => void;
}

export const Step5Bilingual: React.FC<Step5BilingualProps> = ({
  llm,
  media,
  chineseText,
  cues,
  verification,
  onCuesChange,
  onVerificationChange,
  onBilingualGenerated,
  onOpenSettings,
  onPrev,
}) => {
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [layout, setLayout] = useState<'zh_en' | 'en_zh' | 'en_only' | 'zh_only'>('en_zh');
  const [stripPunct, setStripPunct] = useState(true);
  const [utf8Bom, setUtf8Bom] = useState(true);
  const [extraHint, setExtraHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const activeCue = useMemo(
    () => cues.find((c) => currentTime >= c.start && currentTime <= c.end) || null,
    [cues, currentTime],
  );

  const previewCue = useMemo(
    () => activeCue || (currentTime === 0 && cues.length > 0 ? cues[0] : null),
    [activeCue, currentTime, cues],
  );

  const liveCounts = useMemo(() => {
    const enCount = cues.length;
    const zhFilled = cues.filter((c) => c.zh.trim().length > 0).length;
    return {
      enCount,
      zhFilled,
      strictMatch: enCount > 0 && zhFilled === enCount,
    };
  }, [cues]);

  const handleGenerateBilingual = async () => {
    setError(null);
    if (!cues.length) {
      setError('英文字幕为空，请先完成第四步 WhisperX 对齐。');
      return;
    }
    if (!llm.base_url.trim() || !llm.model.trim()) {
      setError('请先配置大模型 API。');
      onOpenSettings();
      return;
    }
    setLoading(true);
    try {
      const res = await alignBilingualChinese({
        llm,
        chinese_text: chineseText,
        cues,
        strip_trailing_punctuation: stripPunct,
        style_hint: extraHint,
      });
      onCuesChange(res.cues);
      onVerificationChange(res.verification);
      onBilingualGenerated?.(res.cues, res.verification);
    } catch (err: any) {
      setError(err.message || '拆分中文并匹配双语字幕失败');
    } finally {
      setLoading(false);
    }
  };

  const updateCueField = (idx: number, field: 'zh' | 'en', value: string) => {
    const next = cues.map((c, i) => (i === idx ? { ...c, [field]: value } : c));
    onCuesChange(next);
  };

  const seekTo = (sec: number) => {
    if (mediaRef.current) {
      mediaRef.current.currentTime = Math.max(0, sec);
      mediaRef.current.play().catch(() => {});
    }
  };

  const handleExport = async (exportLayout: 'zh_en' | 'en_zh' | 'en_only' | 'zh_only') => {
    setError(null);
    const base = media?.filename ? media.filename.replace(/\.[^.]+$/, '') : 'subtitles';
    const suffix =
      exportLayout === 'en_only'
        ? '.en.srt'
        : exportLayout === 'zh_only'
          ? '.zh.srt'
          : exportLayout === 'en_zh'
            ? '.en-zh.srt'
            : '.zh-en.srt';
    try {
      const res = await exportSrtFile({
        cues,
        layout: exportLayout,
        utf8_bom: utf8Bom,
        filename: `${base}${suffix}`,
      });
      if (res.savedRelativePath) {
        setExportNotice(`已下载并自动备份至项目目录：${res.savedRelativePath}`);
      }
    } catch (err: any) {
      setError(err.message || '导出 SRT 失败');
    }
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Subtitles size={16} /> 第五步：拆分中文并匹配英文字幕，生成双语 SRT
          </h3>
          <button
            type="button"
            className="btn btn-primary"
            disabled={loading || cues.length === 0}
            onClick={handleGenerateBilingual}
          >
            {loading ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
            <span>
              {loading
                ? '正在拆分中文并严格校验条数...'
                : liveCounts.zhFilled > 0
                  ? '重新智能拆分匹配'
                  : '一键拆分中文并生成双语字幕'}
            </span>
          </button>
        </div>

        <div className="alert alert-info" style={{ marginBottom: 14 }}>
          <Sparkles size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>倒装句自然表达 + 字幕条数严格一一对应：</strong>
            大模型会参考第二步的中文全文稿，遇到英文倒装句或长从句时自动调整相邻字幕的中文语序，保证观众阅读流畅；同时系统内置<strong>严格条数校验与自动补全机制</strong>，确保每一条英文字幕（1 ~ {cues.length}）都有对应中文字幕，绝不漏条、错条。
          </div>
        </div>

        {/* Options bar */}
        <div className="row" style={{ marginBottom: 14 }}>
          <label className={`check-chip ${stripPunct ? 'checked' : ''}`}>
            <input type="checkbox" checked={stripPunct} onChange={(e) => setStripPunct(e.target.checked)} />
            <span>去除中文字幕行末句号/逗号（保留问号感叹号）</span>
          </label>

          <label className={`check-chip ${utf8Bom ? 'checked' : ''}`}>
            <input type="checkbox" checked={utf8Bom} onChange={(e) => setUtf8Bom(e.target.checked)} />
            <span>导出带 UTF-8 BOM（剪映 / Premiere 兼容无乱码）</span>
          </label>

          <input
            className="input"
            style={{ flex: 1, minWidth: 200 }}
            value={extraHint}
            onChange={(e) => setExtraHint(e.target.value)}
            placeholder="可选附加要求（如：口语精炼、每行不超过 18 个汉字）"
          />
        </div>

        {/* Strict count verification badge + export toolbar */}
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div className="row">
            {liveCounts.strictMatch ? (
              <span className="pill pill-success">
                <CheckCircle2 size={13} /> 字幕条数严格一致：{liveCounts.zhFilled} / {liveCounts.enCount}
              </span>
            ) : (
              <span className="pill pill-warning">
                <AlertTriangle size={13} /> 当前已匹配中文字幕：{liveCounts.zhFilled} / {liveCounts.enCount}
              </span>
            )}
            {verification && verification.repair_passes > 0 && (
              <span className="pill pill-cyan">
                已自动触发 {verification.repair_passes} 次缺条补全校验
              </span>
            )}
          </div>

          <div className="row">
            <select
              className="select"
              style={{ width: 'auto', minWidth: 220 }}
              value={layout}
              onChange={(e) => setLayout(e.target.value as any)}
            >
              <option value="en_zh">双语：英文在上 / 中文在下</option>
              <option value="zh_en">双语：中文在上 / 英文在下</option>
              <option value="zh_only">仅预览/导出中文</option>
              <option value="en_only">仅预览/导出英文</option>
            </select>

            <button
              type="button"
              className="btn btn-success"
              disabled={!cues.length}
              onClick={() => handleExport(layout)}
            >
              <Download size={14} />{' '}
              {layout === 'zh_only'
                ? '导出当前中文 SRT'
                : layout === 'en_only'
                  ? '导出当前英文 SRT'
                  : '导出当前双语 SRT'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={!cues.length}
              onClick={() => handleExport('zh_only')}
            >
              <Download size={13} /> 仅中文 SRT
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-danger" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        {exportNotice && (
          <div className="alert alert-success" style={{ marginBottom: 14 }}>
            <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span className="mono">{exportNotice}</span>
          </div>
        )}

        <div className="grid-split-player">
          {/* Left: Live Bilingual Preview Player */}
          <MediaPreviewPlayer
            media={media}
            mediaRef={mediaRef}
            currentTime={currentTime}
            onTimeUpdate={setCurrentTime}
            activeCue={previewCue}
            layout={layout}
          />

          {/* Right: Bilingual Cue Editor */}
          <div className="card" style={{ padding: 14 }}>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 14 }}>双语字幕精修列表（共 {cues.length} 条）</strong>
              <span className="muted">点击任意条目的「试听」可立即在左侧同步核对画面</span>
            </div>

            {cues.length === 0 ? (
              <div className="alert alert-info">请先完成第四步 WhisperX 对齐。</div>
            ) : (
              <div className="cue-list">
                {cues.map((cue, idx) => {
                  const isActive = activeCue?.index === cue.index;
                  const missingZh = liveCounts.zhFilled > 0 && !cue.zh.trim();
                  return (
                    <div
                      key={cue.index}
                      className={`cue-row ${isActive ? 'active-cue' : ''} ${missingZh ? 'missing-zh' : ''}`}
                    >
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="pill mono" style={{ padding: '1px 7px', fontSize: 11 }}>
                            #{cue.index}
                          </span>
                          <span className="mono muted">
                            {formatSrtTime(cue.start)} → {formatSrtTime(cue.end)}
                          </span>
                          <span className="muted">{cue.zh.trim().length} 字</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => seekTo(cue.start)}
                        >
                          <Play size={12} /> 试听
                        </button>
                      </div>

                      <div className="stack" style={{ gap: 6 }}>
                        {layout === 'en_only' ? (
                          <input
                            className="input"
                            value={cue.en}
                            onChange={(e) => updateCueField(idx, 'en', e.target.value)}
                            placeholder="英文字幕..."
                            style={{ fontWeight: 550 }}
                          />
                        ) : layout === 'zh_only' ? (
                          <input
                            className="input"
                            value={cue.zh}
                            onChange={(e) => updateCueField(idx, 'zh', e.target.value)}
                            placeholder="中文字幕（点击上方一键拆分生成，或在此手动精修）..."
                            style={{ fontWeight: 550 }}
                          />
                        ) : layout === 'en_zh' ? (
                          <>
                            <input
                              className="input"
                              value={cue.en}
                              onChange={(e) => updateCueField(idx, 'en', e.target.value)}
                              placeholder="英文字幕..."
                              style={{ fontWeight: 550 }}
                            />
                            <input
                              className="input"
                              value={cue.zh}
                              onChange={(e) => updateCueField(idx, 'zh', e.target.value)}
                              placeholder="中文字幕（点击上方一键拆分生成，或在此手动精修）..."
                              style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}
                            />
                          </>
                        ) : (
                          <>
                            <input
                              className="input"
                              value={cue.zh}
                              onChange={(e) => updateCueField(idx, 'zh', e.target.value)}
                              placeholder="中文字幕（点击上方一键拆分生成，或在此手动精修）..."
                              style={{ fontWeight: 550 }}
                            />
                            <input
                              className="input"
                              value={cue.en}
                              onChange={(e) => updateCueField(idx, 'en', e.target.value)}
                              placeholder="英文字幕..."
                              style={{ fontSize: 12, color: 'var(--text-secondary)' }}
                            />
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="step-footer">
          <button type="button" className="btn" onClick={onPrev}>
            <ArrowLeft size={15} /> 上一步：WhisperX 对齐
          </button>
          <button
            type="button"
            className="btn btn-success"
            disabled={!liveCounts.strictMatch}
            onClick={() => handleExport(layout === 'zh_en' ? 'zh_en' : 'en_zh')}
          >
            <Download size={15} /> 下载最终中英双语 SRT
          </button>
        </div>
      </div>
    </div>
  );
};
