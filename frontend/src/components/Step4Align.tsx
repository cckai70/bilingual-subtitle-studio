import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Cpu,
  Download,
  Loader2,
  Play,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  exportSrtFile,
  formatSrtTime,
  getJobStatus,
  parseSrtTime,
  startWhisperXAlign,
} from '../api';
import type {
  JobStatus,
  MediaInfo,
  SubtitleCue,
  WhisperXConfig,
  WhisperXEnvInfo,
  WhisperXTierInfo,
} from '../types';
import { MediaPreviewPlayer } from './MediaPreviewPlayer';

interface Step4AlignProps {
  media: MediaInfo | null;
  lines: string[];
  cues: SubtitleCue[];
  whisperxConfig: WhisperXConfig;
  whisperxEnv: WhisperXEnvInfo | null;
  whisperxTiers: WhisperXTierInfo[];
  onWhisperxConfigChange: (cfg: WhisperXConfig) => void;
  onCuesChange: (cues: SubtitleCue[]) => void;
  onAlignCompleted?: (cues: SubtitleCue[]) => void;
  onOpenModels: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export const Step4Align: React.FC<Step4AlignProps> = ({
  media,
  lines,
  cues,
  whisperxConfig,
  whisperxEnv,
  whisperxTiers,
  onWhisperxConfigChange,
  onCuesChange,
  onAlignCompleted,
  onOpenModels,
  onPrev,
  onNext,
}) => {
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [job, setJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const selectedTierInfo = whisperxTiers.find((t) => t.id === whisperxConfig.model_tier);
  const nonEmptyLines = useMemo(() => lines.map((l) => l.trim()).filter(Boolean), [lines]);

  // Poll alignment job
  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed') return;
    let consecutiveErrors = 0;
    const timer = window.setInterval(async () => {
      try {
        const updated = await getJobStatus(job.job_id);
        consecutiveErrors = 0;
        setJob(updated);
        if (updated.status === 'completed' && Array.isArray(updated.result?.cues)) {
          setError(null);
          onCuesChange(updated.result.cues);
          onAlignCompleted?.(updated.result.cues);
          window.clearInterval(timer);
        } else if (updated.status === 'failed') {
          setError(null);
          window.clearInterval(timer);
        }
      } catch (err: any) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          setError(err.message || '查询对齐任务状态连续失败，请检查后端服务是否正常运行。');
          window.clearInterval(timer);
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [job?.job_id, job?.status]);

  const activeCue = useMemo(
    () => cues.find((c) => currentTime >= c.start && currentTime <= c.end) || null,
    [cues, currentTime],
  );

  const handleStartAlign = async () => {
    setError(null);
    if (!media) {
      setError('尚未上传 MP4 或 MP3 媒体文件，请先返回第一步上传。');
      return;
    }
    if (nonEmptyLines.length === 0) {
      setError('第三步的英文断句列表为空，请先完成第三步。');
      return;
    }
    try {
      const { job_id } = await startWhisperXAlign({
        media_id: media.media_id,
        lines: nonEmptyLines,
        whisperx: whisperxConfig,
      });
      const initial = await getJobStatus(job_id);
      setJob(initial);
    } catch (err: any) {
      setError(err.message || '启动 WhisperX 对齐任务失败');
    }
  };

  const seekTo = (sec: number) => {
    if (mediaRef.current) {
      mediaRef.current.currentTime = Math.max(0, sec);
      mediaRef.current.play().catch(() => {});
    }
  };

  const updateCueTime = (idx: number, field: 'start' | 'end', rawStr: string) => {
    const parsed = parseSrtTime(rawStr);
    if (parsed === null) return;
    const next = cues.map((c, i) => (i === idx ? { ...c, [field]: Number(parsed.toFixed(3)) } : c));
    onCuesChange(next);
  };

  const updateCueEn = (idx: number, en: string) => {
    const next = cues.map((c, i) => (i === idx ? { ...c, en } : c));
    onCuesChange(next);
  };

  const handleExportEnSrt = async () => {
    if (!cues.length) return;
    setError(null);
    const base = media?.filename ? media.filename.replace(/\.[^.]+$/, '') : 'english';
    try {
      const res = await exportSrtFile({
        cues,
        layout: 'en_only',
        utf8_bom: true,
        filename: `${base}.en.srt`,
      });
      if (res.savedRelativePath) {
        setExportNotice(`已下载并自动备份至项目目录：${res.savedRelativePath}`);
      }
    } catch (err: any) {
      setError(err.message || '导出英文 SRT 失败');
    }
  };

  const isRunning = job?.status === 'queued' || job?.status === 'running';

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Cpu size={16} /> 第四步：调用本地 WhisperX 模型对齐并生成英文 SRT
          </h3>
          <div className="row">
            <select
              className="select"
              style={{ width: 210 }}
              value={whisperxConfig.model_tier}
              onChange={(e) => onWhisperxConfigChange({ ...whisperxConfig, model_tier: e.target.value })}
              disabled={isRunning}
            >
              {(whisperxTiers.length
                ? whisperxTiers
                : [
                    { id: 'tiny', label: 'Tiny', ready: false },
                    { id: 'base', label: 'Base', ready: false },
                    { id: 'small', label: 'Small', ready: false },
                    { id: 'medium', label: 'Medium', ready: false },
                    { id: 'large-v2', label: 'Large-v2', ready: false },
                    { id: 'large-v3', label: 'Large-v3', ready: false },
                    { id: 'large-v3-turbo', label: 'Large-v3-Turbo', ready: false },
                  ]
              ).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} ({t.id}/) {t.ready ? '✓ 本地已就绪' : '· 首次自动下载'}
                </option>
              ))}
            </select>

            <button type="button" className="btn" onClick={onOpenModels}>
              <Cpu size={14} /> 管理模型目录
            </button>

            <button
              type="button"
              className="btn btn-primary"
              disabled={isRunning || !media || nonEmptyLines.length === 0}
              onClick={handleStartAlign}
            >
              {isRunning ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
              <span>{isRunning ? 'WhisperX 对齐中...' : cues.length ? '重新 WhisperX 对齐' : '开始本地 WhisperX 对齐'}</span>
            </button>
          </div>
        </div>

        {/* Status pills */}
        <div className="row" style={{ marginBottom: 14 }}>
          <span className="pill">待对齐英文断句：{nonEmptyLines.length} 条</span>
          <span className="pill mono">
            模型目录：models/whisperx/{whisperxConfig.model_tier}/
          </span>
          {selectedTierInfo && (
            <span className={`pill ${selectedTierInfo.ready ? 'pill-success' : 'pill-warning'}`}>
              {selectedTierInfo.ready
                ? `本地权重已就绪 (${selectedTierInfo.size_display})`
                : '本地未缓存（执行时自动下载至该分级目录）'}
            </span>
          )}
          {whisperxEnv && (
            <span className={`pill ${whisperxEnv.cuda_available ? 'pill-cyan' : ''}`}>
              运行设备：{whisperxEnv.cuda_available ? `CUDA (${whisperxEnv.cuda_device_name})` : 'CPU'}
            </span>
          )}
        </div>

        {whisperxEnv && !whisperxEnv.whisperx_installed && (
          <div className="alert alert-warning row-between" style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1 }}>
              <Terminal size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>尚未安装本地 WhisperX：</strong>点击右侧按钮打开模型管理即可<strong>一键安装所需环境</strong>（或手动运行{' '}
                <code className="mono">.\scripts\setup_env.ps1 -WithWhisperX</code>）。
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenModels}>
              <Cpu size={14} /> 一键安装所需环境
            </button>
          </div>
        )}

        {job && (
          <div
            className={`alert ${
              job.status === 'failed'
                ? 'alert-danger'
                : job.status === 'completed'
                  ? 'alert-success'
                  : 'alert-info'
            }`}
            style={{ marginBottom: 14 }}
          >
            <div style={{ width: '100%' }}>
              <div className="row-between" style={{ marginBottom: 6 }}>
                <strong>WhisperX 本地对齐任务：{job.progress}%</strong>
                <span className="muted mono">{job.job_id}</span>
              </div>
              <div className="progress-track" style={{ marginBottom: 6 }}>
                <div className="progress-fill" style={{ width: `${job.progress}%` }} />
              </div>
              <div style={{ fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{job.message}</div>
            </div>
          </div>
        )}

        {error && (
          <div className="alert alert-danger" style={{ marginBottom: 14, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {error}
          </div>
        )}

        {exportNotice && (
          <div className="alert alert-success" style={{ marginBottom: 14 }}>
            <span className="mono">{exportNotice}</span>
          </div>
        )}

        <div className="grid-split-player">
          {/* Left: Synced Media Player */}
          <MediaPreviewPlayer
            media={media}
            mediaRef={mediaRef}
            currentTime={currentTime}
            onTimeUpdate={setCurrentTime}
            activeCue={activeCue}
            layout="en_only"
          />

          {/* Right: English SRT Timeline */}
          <div className="card" style={{ padding: 14 }}>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 14 }}>英文字幕时间轴（共 {cues.length} 条）</strong>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!cues.length}
                onClick={handleExportEnSrt}
              >
                <Download size={13} /> 导出英文 SRT
              </button>
            </div>

            {cues.length === 0 ? (
              <div className="alert alert-info" style={{ padding: '28px 16px' }}>
                点击上方「开始本地 WhisperX 对齐」，系统将使用 <code className="mono">models/whisperx/{whisperxConfig.model_tier}/</code> 模型识别音轨词级时间戳，并精确映射到第三步的 {nonEmptyLines.length} 条英文断句上。
              </div>
            ) : (
              <div className="cue-list">
                {cues.map((cue, idx) => {
                  const isActive = activeCue?.index === cue.index;
                  return (
                    <div
                      key={cue.index}
                      className={`cue-row ${isActive ? 'active-cue' : ''}`}
                    >
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <div className="row" style={{ gap: 6 }}>
                          <span className="pill mono" style={{ padding: '1px 7px', fontSize: 11 }}>
                            #{cue.index}
                          </span>
                          <input
                            className="input mono"
                            style={{ width: 112, padding: '3px 7px', fontSize: 12 }}
                            defaultValue={formatSrtTime(cue.start)}
                            key={`s-${cue.index}-${cue.start}`}
                            onBlur={(e) => updateCueTime(idx, 'start', e.target.value)}
                          />
                          <span className="muted">→</span>
                          <input
                            className="input mono"
                            style={{ width: 112, padding: '3px 7px', fontSize: 12 }}
                            defaultValue={formatSrtTime(cue.end)}
                            key={`e-${cue.index}-${cue.end}`}
                            onBlur={(e) => updateCueTime(idx, 'end', e.target.value)}
                          />
                          <span className="muted mono">
                            ({(cue.end - cue.start).toFixed(2)}s)
                          </span>
                        </div>

                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => seekTo(cue.start)}
                          title="从此处试听"
                        >
                          <Play size={12} /> 试听
                        </button>
                      </div>

                      <input
                        className="input"
                        value={cue.en}
                        onChange={(e) => updateCueEn(idx, e.target.value)}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="step-footer">
          <button type="button" className="btn" onClick={onPrev}>
            <ArrowLeft size={15} /> 上一步：智能断句
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={cues.length === 0}
            onClick={onNext}
          >
            <span>下一步：拆分中文并生成双语 SRT</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
