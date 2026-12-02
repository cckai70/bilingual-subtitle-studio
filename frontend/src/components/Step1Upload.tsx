import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileAudio,
  FileText,
  Film,
  Loader2,
  Sparkles,
  Upload,
} from 'lucide-react';
import { cleanText, formatBytes, formatSrtTime, uploadMedia, uploadTxt } from '../api';
import type { CleanOptions, CleanStats, MediaInfo } from '../types';

interface Step1UploadProps {
  txtFilename: string;
  rawEnglish: string;
  cleanedEnglish: string;
  cleanOptions: CleanOptions;
  cleanStats: CleanStats | null;
  media: MediaInfo | null;
  onTxtLoaded: (data: {
    filename: string;
    raw: string;
    cleaned: string;
    stats: CleanStats;
  }) => void;
  onRawChange: (raw: string) => void;
  onCleanedChange: (cleaned: string) => void;
  onOptionsChange: (opts: CleanOptions) => void;
  onMediaLoaded: (media: MediaInfo) => void;
  onNext: () => void;
}

const SAMPLE_TXT = `>>> [music] Welcome back to the channel, everyone!
[applause] Today we're going to explore something truly extraordinary.
>>> Never have I seen a technology transform video editing this fast.
(laughter) Wait until you see what happens when we align every single word automatically.
[soft music] Because we want our bilingual subtitles to feel completely natural, we'll break sentences by meaning rather than rigid character counts.`;

export const Step1Upload: React.FC<Step1UploadProps> = ({
  txtFilename,
  rawEnglish,
  cleanedEnglish,
  cleanOptions,
  cleanStats,
  media,
  onTxtLoaded,
  onRawChange,
  onCleanedChange,
  onOptionsChange,
  onMediaLoaded,
  onNext,
}) => {
  const txtInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [uploadingTxt, setUploadingTxt] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [dragTxt, setDragTxt] = useState(false);
  const [dragMedia, setDragMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runClean = async (sourceText: string, opts: CleanOptions) => {
    setCleaning(true);
    setError(null);
    try {
      const res = await cleanText(sourceText, opts);
      onTxtLoaded({
        filename: txtFilename || '手动输入文稿.txt',
        raw: sourceText,
        cleaned: res.cleaned_text,
        stats: res.stats,
      });
    } catch (err: any) {
      setError(err.message || '清洗文本失败');
    } finally {
      setCleaning(false);
    }
  };

  const handleTxtFile = async (file: File) => {
    setUploadingTxt(true);
    setError(null);
    try {
      const res = await uploadTxt(file);
      // Re-run with current user options if customized
      const cleanedRes = await cleanText(res.raw_text, cleanOptions);
      onTxtLoaded({
        filename: res.filename,
        raw: res.raw_text,
        cleaned: cleanedRes.cleaned_text,
        stats: cleanedRes.stats,
      });
    } catch (err: any) {
      setError(err.message || '上传英文 TXT 失败');
    } finally {
      setUploadingTxt(false);
    }
  };

  const handleMediaFile = async (file: File) => {
    setUploadingMedia(true);
    setError(null);
    try {
      const info = await uploadMedia(file);
      onMediaLoaded(info);
    } catch (err: any) {
      setError(err.message || '上传媒体文件失败');
    } finally {
      setUploadingMedia(false);
    }
  };

  const toggleOption = async (key: keyof CleanOptions) => {
    const next = { ...cleanOptions, [key]: !cleanOptions[key] };
    onOptionsChange(next);
    if (rawEnglish.trim()) {
      await runClean(rawEnglish, next);
    }
  };

  const handleLoadSample = async () => {
    onRawChange(SAMPLE_TXT);
    await runClean(SAMPLE_TXT, cleanOptions);
  };

  const canProceed = Boolean(cleanedEnglish.trim());

  return (
    <div className="stack">
      {error && <div className="alert alert-danger">{error}</div>}

      {/* Upload row: TXT & Media */}
      <div className="grid-2">
        {/* Upload English TXT */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <FileText size={16} /> 1A. 上传英文文稿（TXT）
            </h3>
            <button type="button" className="btn btn-sm" onClick={handleLoadSample}>
              <Sparkles size={13} /> 填入示例文稿
            </button>
          </div>

          <input
            ref={txtInputRef}
            type="file"
            accept=".txt,.md,.srt,.vtt"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleTxtFile(f);
              e.target.value = '';
            }}
          />

          <div
            className={`dropzone ${dragTxt ? 'drag-over' : ''}`}
            onClick={() => txtInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragTxt(true);
            }}
            onDragLeave={() => setDragTxt(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragTxt(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleTxtFile(f);
            }}
          >
            <div className="dropzone-icon">
              {uploadingTxt ? <Loader2 size={22} className="spin" /> : <Upload size={20} />}
            </div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {txtFilename ? `已加载：${txtFilename}` : '点击或拖拽上传英文 TXT 文稿'}
            </div>
            <div className="muted">自动清除 &gt;&gt;&gt;、[music]、[applause]、♪ 等非语音标记</div>
          </div>
        </div>

        {/* Upload MP4 / MP3 */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Film size={16} /> 1B. 上传媒体文件（MP4 / MP3）
            </h3>
            {media && (
              <span className="pill pill-success">
                <CheckCircle2 size={12} /> 已就绪
              </span>
            )}
          </div>

          <input
            ref={mediaInputRef}
            type="file"
            accept=".mp4,.mp3,video/mp4,audio/mpeg"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleMediaFile(f);
              e.target.value = '';
            }}
          />

          <div
            className={`dropzone ${dragMedia ? 'drag-over' : ''}`}
            onClick={() => mediaInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragMedia(true);
            }}
            onDragLeave={() => setDragMedia(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragMedia(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleMediaFile(f);
            }}
          >
            <div className="dropzone-icon">
              {uploadingMedia ? (
                <Loader2 size={22} className="spin" />
              ) : media?.media_type === 'audio' ? (
                <FileAudio size={20} />
              ) : (
                <Film size={20} />
              )}
            </div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {media ? media.filename : '点击或拖拽上传视频（MP4）或音频（MP3）'}
            </div>
            <div className="muted">
              {media
                ? `${media.media_type === 'video' ? 'MP4 视频' : 'MP3 音频'} · ${formatBytes(media.size_bytes)}${
                    media.duration ? ` · 时长 ${formatSrtTime(media.duration)}` : ''
                  }`
                : '用于第四步 WhisperX 本地时间轴对齐与实时字幕预览'}
            </div>
          </div>
        </div>
      </div>

      {/* Cleaning Rules & Stats */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Sparkles size={16} /> 自动文本清洗规则（去除 &gt;&gt;&gt;、[music] 等标记）
          </h3>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!rawEnglish.trim() || cleaning}
            onClick={() => runClean(rawEnglish, cleanOptions)}
          >
            {cleaning ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
            <span>重新执行清洗</span>
          </button>
        </div>

        <div className="row" style={{ marginBottom: 14 }}>
          {(
            [
              ['remove_chevrons', '去掉 >>> / >> / > 提示符'],
              ['remove_bracket_tags', '去掉 [music] / [applause] 等方括号标记'],
              ['remove_paren_sound_cues', '去掉 (music) / (laughter) 等音效标记'],
              ['remove_music_symbols', '去掉 ♪ ♫ 音乐符号'],
              ['remove_timestamps', '去掉残留时间戳'],
              ['remove_speaker_labels', '去掉说话人前缀 (SPEAKER:)'],
              ['normalize_whitespace', '规范空格与段落'],
            ] as [keyof CleanOptions, string][]
          ).map(([key, label]) => (
            <label key={key} className={`check-chip ${cleanOptions[key] ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={cleanOptions[key]}
                onChange={() => toggleOption(key)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {cleanStats && (
          <div className="row" style={{ marginBottom: 14 }}>
            <span className="pill pill-accent">
              已清除标记：{cleanStats.total_removed} 处
            </span>
            <span className="pill">
              清洗后词数：{cleanStats.cleaned_words} 词（{cleanStats.cleaned_chars} 字符）
            </span>
            {Object.entries(cleanStats.removed_breakdown).map(([k, v]) => (
              <span key={k} className="pill pill-cyan">
                {k}: {v}
              </span>
            ))}
            {cleanStats.removed_examples.length > 0 && (
              <span className="muted mono">
                示例：{cleanStats.removed_examples.slice(0, 6).join('  ')}
              </span>
            )}
          </div>
        )}

        <div className="grid-2">
          <div className="field">
            <label>原始英文文本（支持直接粘贴）</label>
            <textarea
              className="textarea mono"
              rows={11}
              value={rawEnglish}
              onChange={(e) => onRawChange(e.target.value)}
              onBlur={() => {
                if (rawEnglish.trim() && !cleanedEnglish.trim()) {
                  runClean(rawEnglish, cleanOptions);
                }
              }}
              placeholder="在此上传或直接粘贴原始英文文稿（可包含 >>>、[music] 等标记）..."
            />
          </div>

          <div className="field">
            <label>清洗后的纯净英文文稿（可直接微调，将用于第二步翻译与第三步断句）</label>
            <textarea
              className="textarea"
              rows={11}
              value={cleanedEnglish}
              onChange={(e) => onCleanedChange(e.target.value)}
              placeholder="清洗后的纯净英文文稿将显示在此处..."
            />
          </div>
        </div>

        <div className="step-footer">
          <div className="muted">
            {!media
              ? '提示：可以先进入第二步翻译与第三步断句，第四步对齐前上传 MP4/MP3 即可。'
              : `媒体已就绪：${media.filename}`}
          </div>
          <button type="button" className="btn btn-primary" disabled={!canProceed} onClick={onNext}>
            <span>下一步：大模型全文翻译</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
