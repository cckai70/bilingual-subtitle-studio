import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  PackagePlus,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';
import { getJobStatus, getWhisperXStatus, startInstallEnv, startModelDownload } from '../api';
import type { JobStatus, WhisperXConfig, WhisperXEnvInfo, WhisperXTierInfo } from '../types';

interface ModelManagerModalProps {
  open: boolean;
  config: WhisperXConfig;
  onClose: () => void;
  onSaveConfig: (cfg: WhisperXConfig) => Promise<void>;
  onStatusRefreshed?: (env: WhisperXEnvInfo, tiers: WhisperXTierInfo[]) => void;
}

export const ModelManagerModal: React.FC<ModelManagerModalProps> = ({
  open,
  config,
  onClose,
  onSaveConfig,
  onStatusRefreshed,
}) => {
  const [draft, setDraft] = useState<WhisperXConfig>(config);
  const [env, setEnv] = useState<WhisperXEnvInfo | null>(null);
  const [tiers, setTiers] = useState<WhisperXTierInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeJob, setActiveJob] = useState<JobStatus | null>(null);
  const [installJob, setInstallJob] = useState<JobStatus | null>(null);
  const [installMode, setInstallMode] = useState<'cpu' | 'cuda'>('cpu');
  const [useCnPipMirror, setUseCnPipMirror] = useState(true);
  const [startingInstall, setStartingInstall] = useState(false);
  const logBoxRef = useRef<HTMLPreElement>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [nowSec, setNowSec] = useState<number>(() => Date.now() / 1000);

  const isAnyJobActive =
    installJob?.status === 'queued' ||
    installJob?.status === 'running' ||
    activeJob?.status === 'queued' ||
    activeJob?.status === 'running';

  useEffect(() => {
    if (!isAnyJobActive) return;
    setNowSec(Date.now() / 1000);
    const timer = window.setInterval(() => {
      setNowSec(Date.now() / 1000);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isAnyJobActive]);

  const formatJobElapsed = (job: JobStatus): string => {
    if (!job.created_at) return '00:00';
    const endTs =
      job.status === 'completed' || job.status === 'failed'
        ? (job.updated_at || nowSec)
        : nowSec;
    const total = Math.max(0, Math.floor(endTs - job.created_at));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${String(hrs).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
  };

  const refreshStatus = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getWhisperXStatus();
      setEnv(data.env);
      setTiers(data.tiers);
      if (data.env.nvidia_gpu_detected) {
        setInstallMode('cuda');
      }
      if (data.active_install_job && (data.active_install_job.status === 'queued' || data.active_install_job.status === 'running')) {
        setInstallJob(data.active_install_job);
      }
      if (data.active_download_job && (data.active_download_job.status === 'queued' || data.active_download_job.status === 'running')) {
        setActiveJob(data.active_download_job);
      }
      onStatusRefreshed?.(data.env, data.tiers);
    } catch (err: any) {
      setErrorMsg(err.message || '刷新模型目录状态失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setDraft(config);
      refreshStatus();
    }
  }, [open, config]);

  // Poll active download job (with transient error retries instead of silently freezing)
  useEffect(() => {
    if (!activeJob || activeJob.status === 'completed' || activeJob.status === 'failed') return;
    let consecutiveErrors = 0;
    const timer = window.setInterval(async () => {
      try {
        const updated = await getJobStatus(activeJob.job_id);
        consecutiveErrors = 0;
        setActiveJob(updated);
        if (updated.status === 'completed' || updated.status === 'failed') {
          window.clearInterval(timer);
          refreshStatus();
        }
      } catch (err: any) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          window.clearInterval(timer);
          setErrorMsg(
            `轮询模型下载进度连续失败（${err?.message || '与后端连接中断'}），请点击右上角「刷新状态」检查实际状态。`,
          );
        }
      }
    }, 800);
    return () => window.clearInterval(timer);
  }, [activeJob?.job_id, activeJob?.status]);

  // Poll active env install job
  useEffect(() => {
    if (!installJob || installJob.status === 'completed' || installJob.status === 'failed') return;
    let consecutiveErrors = 0;
    const timer = window.setInterval(async () => {
      try {
        const updated = await getJobStatus(installJob.job_id);
        consecutiveErrors = 0;
        setInstallJob(updated);
        if (updated.status === 'completed' || updated.status === 'failed') {
          window.clearInterval(timer);
          refreshStatus();
        }
      } catch (err: any) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          window.clearInterval(timer);
          setErrorMsg(
            `轮询环境安装进度连续失败（${err?.message || '与后端连接中断'}），请点击右上角「刷新状态」检查实际状态。`,
          );
        }
      }
    }, 700);
    return () => window.clearInterval(timer);
  }, [installJob?.job_id, installJob?.status]);

  const lastLogLine = installJob?.logs?.length ? installJob.logs[installJob.logs.length - 1] : '';
  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [installJob?.logs?.length, lastLogLine, installJob?.status]);

  if (!open) return null;

  const handleInstallEnv = async () => {
    setErrorMsg(null);
    setStartingInstall(true);
    try {
      const { job_id } = await startInstallEnv({
        mode: installMode,
        pip_mirror: useCnPipMirror ? 'https://pypi.tuna.tsinghua.edu.cn/simple' : '',
      });
      const initial = await getJobStatus(job_id);
      setInstallJob(initial);
    } catch (err: any) {
      setErrorMsg(err.message || '启动一键安装失败');
    } finally {
      setStartingInstall(false);
    }
  };

  const isInstallingEnv =
    startingInstall || installJob?.status === 'queued' || installJob?.status === 'running';

  const handleDownloadTier = async (tierId: string) => {
    setErrorMsg(null);
    try {
      const { job_id } = await startModelDownload({
        tier: tierId,
        hf_endpoint: draft.hf_endpoint,
        include_align_model: true,
      });
      const initial = await getJobStatus(job_id);
      setActiveJob(initial);
    } catch (err: any) {
      setErrorMsg(err.message || '启动模型下载失败');
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveConfig(draft);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || '保存配置失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Cpu size={18} /> 本地 WhisperX 分级模型管理与部署
          </h2>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={refreshStatus} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
              <span>刷新状态</span>
            </button>
            <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="stack">
          {/* Environment Diagnostics */}
          {env && (
            <div className="card" style={{ padding: '12px 14px', background: 'var(--bg-surface-2)' }}>
              <div className="row-between" style={{ marginBottom: 8 }}>
                <strong style={{ fontSize: 13 }}>本地运行环境检测</strong>
                <span className="muted mono">根目录：{env.models_root}</span>
              </div>
              <div className="row">
                <span className={`pill ${env.whisperx_installed ? 'pill-success' : 'pill-warning'}`}>
                  WhisperX：{env.whisperx_installed ? env.whisperx_version || '已安装' : '未安装'}
                </span>
                <span className={`pill ${env.torch_installed ? 'pill-success' : 'pill-warning'}`}>
                  PyTorch：{env.torch_installed ? env.torch_version : '未安装'}
                </span>
                <span className={`pill ${env.cuda_available ? 'pill-cyan' : ''}`}>
                  计算设备：{env.cuda_available ? `CUDA (${env.cuda_device_name})` : 'CPU'}
                </span>
                <span className={`pill ${env.ffmpeg_available ? 'pill-success' : 'pill-danger'}`}>
                  FFmpeg：{env.ffmpeg_available ? '可用' : '未找到'}
                </span>
                <span className={`pill ${env.align_model_ready ? 'pill-success' : ''}`}>
                  Wav2Vec2 对齐目录 (align/)：{env.align_model_ready ? `已就绪 (${env.align_dir_size})` : '首次对齐自动下载'}
                </span>
              </div>
              {(!env.whisperx_installed || installJob) && (
                <div
                  className={`alert ${
                    installJob?.status === 'completed'
                      ? 'alert-success'
                      : installJob?.status === 'failed'
                        ? 'alert-danger'
                        : 'alert-warning'
                  }`}
                  style={{ marginTop: 10, flexDirection: 'column', gap: 10 }}
                >
                  <div className="row-between" style={{ width: '100%', alignItems: 'flex-start' }}>
                    <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', flex: 1, minWidth: 260 }}>
                      <Terminal size={16} style={{ flexShrink: 0, marginTop: 3 }} />
                      <div>
                        <strong>
                          {env.whisperx_installed ? 'WhisperX 运行环境已安装就绪：' : '尚未安装 WhisperX 依赖：'}
                        </strong>
                        {env.whisperx_installed ? (
                          <span>可直接下载模型并执行第四步本地对齐。</span>
                        ) : (
                          <span>
                            点击右侧按钮即可自动安装 PyTorch 与 WhisperX（也可手动运行{' '}
                            <code className="mono">.\scripts\setup_env.ps1 -WithWhisperX</code>）。
                          </span>
                        )}
                      </div>
                    </div>

                    {!env.whisperx_installed && (
                      <div className="row" style={{ gap: 8, flexShrink: 0 }}>
                        <select
                          className="select"
                          style={{ width: 132, padding: '6px 8px', fontSize: 12 }}
                          value={installMode}
                          onChange={(e) => setInstallMode(e.target.value as 'cpu' | 'cuda')}
                          disabled={isInstallingEnv}
                          title="选择安装 CPU 版或 NVIDIA CUDA 显卡加速版"
                        >
                          <option value="cpu">CPU 轻量版</option>
                          <option value="cuda">CUDA 显卡版</option>
                        </select>

                        <label
                          className={`check-chip ${useCnPipMirror ? 'checked' : ''}`}
                          style={{ padding: '5px 8px' }}
                          title="使用清华大学 PyPI 镜像源加快国内下载速度"
                        >
                          <input
                            type="checkbox"
                            checked={useCnPipMirror}
                            disabled={isInstallingEnv}
                            onChange={(e) => setUseCnPipMirror(e.target.checked)}
                          />
                          <span>清华镜像</span>
                        </label>

                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={isInstallingEnv}
                          onClick={handleInstallEnv}
                        >
                          {isInstallingEnv ? (
                            <Loader2 size={14} className="spin" />
                          ) : (
                            <PackagePlus size={14} />
                          )}
                          <span>{isInstallingEnv ? '正在安装环境...' : '一键安装所需环境'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {installJob && (
                    <div style={{ width: '100%' }}>
                      <div className="row-between" style={{ marginBottom: 6, gap: 10, alignItems: 'center' }}>
                        <span style={{ fontSize: 12, fontWeight: 600, flex: 1, minWidth: 0 }}>
                          安装进度：{installJob.progress}% · {installJob.message}
                        </span>
                        <div className="row" style={{ gap: 8, flexShrink: 0 }}>
                          {installJob.speed_display &&
                            (installJob.status === 'queued' || installJob.status === 'running') && (
                              <span className="pill pill-cyan mono" style={{ padding: '1px 8px', fontSize: 11 }}>
                                {installJob.speed_display}
                              </span>
                            )}
                          {installJob.status === 'queued' || installJob.status === 'running' ? (
                            <span className="live-status mono">
                              <span className="live-dot" />
                              运行中 · {formatJobElapsed(installJob)}
                            </span>
                          ) : (
                            <span className="muted mono">
                              {installJob.status === 'completed' ? '已完成' : '已失败'} · 用时{' '}
                              {formatJobElapsed(installJob)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="progress-track">
                        <div
                          className={`progress-fill ${
                            installJob.status === 'queued' || installJob.status === 'running'
                              ? 'progress-fill-active'
                              : ''
                          }`}
                          style={{ width: `${installJob.progress}%` }}
                        />
                      </div>
                      {installJob.logs && installJob.logs.length > 0 && (
                        <pre ref={logBoxRef} className="terminal-log mono">
                          {installJob.logs.join('\n')}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Runtime Settings */}
          <div className="grid-2">
            <div className="field">
              <label>推理设备（Device）</label>
              <select
                className="select"
                value={draft.device}
                onChange={(e) => setDraft({ ...draft, device: e.target.value as any })}
              >
                <option value="auto">自动检测（有 CUDA 用 GPU，否则 CPU）</option>
                <option value="cpu">强制 CPU</option>
                <option value="cuda">强制 CUDA (NVIDIA GPU)</option>
              </select>
            </div>
            <div className="field">
              <label>计算精度（Compute Type）</label>
              <select
                className="select"
                value={draft.compute_type}
                onChange={(e) => setDraft({ ...draft, compute_type: e.target.value as any })}
              >
                <option value="auto">自动（GPU 用 float16，CPU 用 int8）</option>
                <option value="int8">int8（CPU 推荐，内存占用最低）</option>
                <option value="float16">float16（GPU 推荐，速度快精度高）</option>
                <option value="float32">float32（最高精度，内存占用高）</option>
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>HuggingFace 下载镜像（默认国内 hf-mirror，留空使用官方）</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  value={draft.hf_endpoint}
                  onChange={(e) => setDraft({ ...draft, hf_endpoint: e.target.value })}
                  placeholder="留空使用官方，默认 https://hf-mirror.com"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setDraft({ ...draft, hf_endpoint: 'https://hf-mirror.com' })}
                >
                  国内镜像
                </button>
              </div>
            </div>

            <div className="field">
              <label>批大小（Batch Size）与精修选项</label>
              <div className="row" style={{ marginTop: 2 }}>
                <input
                  className="input mono"
                  type="number"
                  min={1}
                  max={64}
                  value={draft.batch_size}
                  onChange={(e) => setDraft({ ...draft, batch_size: Math.max(1, parseInt(e.target.value || '8', 10)) })}
                  style={{ width: 90 }}
                />
                <label className={`check-chip ${draft.refine_with_wav2vec2 ? 'checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={draft.refine_with_wav2vec2}
                    onChange={(e) => setDraft({ ...draft, refine_with_wav2vec2: e.target.checked })}
                  />
                  <span>Wav2Vec2 二次边界精修</span>
                </label>
              </div>
            </div>
          </div>

          {/* Active Download Progress */}
          {activeJob && (
            <div className={`alert ${activeJob.status === 'failed' ? 'alert-danger' : activeJob.status === 'completed' ? 'alert-success' : 'alert-info'}`}>
              <div style={{ width: '100%' }}>
                <div className="row-between" style={{ marginBottom: 6 }}>
                  <strong>
                    模型 [{activeJob.tier}] 部署进度：{activeJob.progress}%
                  </strong>
                  {activeJob.status === 'queued' || activeJob.status === 'running' ? (
                    <span className="live-status mono">
                      <span className="live-dot" />
                      运行中 · {formatJobElapsed(activeJob)}
                    </span>
                  ) : (
                    <span className="muted mono">
                      {activeJob.status === 'completed' ? '已完成' : '已失败'} · 用时 {formatJobElapsed(activeJob)}
                    </span>
                  )}
                </div>
                <div className="progress-track" style={{ marginBottom: 6 }}>
                  <div
                    className={`progress-fill ${
                      activeJob.status === 'queued' || activeJob.status === 'running' ? 'progress-fill-active' : ''
                    }`}
                    style={{ width: `${activeJob.progress}%` }}
                  />
                </div>
                <div style={{ fontSize: 12 }}>{activeJob.message}</div>
              </div>
            </div>
          )}

          {errorMsg && <div className="alert alert-danger">{errorMsg}</div>}

          {/* Per-tier folder list */}
          <div>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>
                按模型等级独立建文件夹（models/whisperx/&lt;tier&gt;/）
              </strong>
              <span className="muted">也可将离线 CTranslate2 权重直接放入对应文件夹</span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              {tiers.map((t) => {
                const isSelected = draft.model_tier === t.id;
                const isDownloading =
                  activeJob?.tier === t.id && (activeJob.status === 'queued' || activeJob.status === 'running');
                return (
                  <div
                    key={t.id}
                    className={`cue-row ${isSelected ? 'active-cue' : ''}`}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
                  >
                    <div style={{ flex: 1, minWidth: 240 }}>
                      <div className="row" style={{ gap: 8 }}>
                        <strong style={{ fontSize: 14 }}>{t.label}</strong>
                        <span className="pill mono" style={{ padding: '1px 7px', fontSize: 11 }}>
                          {t.id}/
                        </span>
                        <span className="muted">
                          {t.params} · {t.disk_hint} · 速度:{t.speed} · 精度:{t.accuracy}
                        </span>
                        {t.ready ? (
                          <span className="pill pill-success" style={{ padding: '1px 7px', fontSize: 11 }}>
                            <HardDrive size={11} /> 已就绪 ({t.size_display})
                          </span>
                        ) : (
                          <span className="pill" style={{ padding: '1px 7px', fontSize: 11 }}>
                            未下载
                          </span>
                        )}
                      </div>
                      <div className="muted mono" style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <FolderOpen size={12} /> {t.folder_path}
                      </div>
                      <div className="muted" style={{ marginTop: 2 }}>
                        适用场景：{t.recommended} · HF 仓库：{t.hf_repo}
                      </div>
                    </div>

                    <div className="row">
                      <button
                        type="button"
                        className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                        onClick={() => setDraft({ ...draft, model_tier: t.id })}
                      >
                        {isSelected ? <CheckCircle2 size={13} /> : null}
                        <span>{isSelected ? '当前使用' : '选用此等级'}</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isDownloading}
                        onClick={() => handleDownloadTier(t.id)}
                      >
                        {isDownloading ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                        <span>{t.ready ? '重新校验' : '下载至目录'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="row-between" style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <span className="muted">当前选用模型目录：models/whisperx/{draft.model_tier}/</span>
            <div className="row">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                取消
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? <Loader2 size={14} className="spin" /> : null}
                <span>保存模型配置</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
