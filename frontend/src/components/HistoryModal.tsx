import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Film,
  History,
  Loader2,
  Music,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearAllHistory,
  deleteHistoryRecord,
  formatBytes,
  getHistoryRecord,
  listHistory,
} from '../api';
import type { HistoryRecordDetail, HistoryRecordSummary } from '../types';

interface HistoryModalProps {
  open: boolean;
  activeHistoryId: string | null;
  activeMediaId: string | null;
  canSaveCurrent: boolean;
  onClose: () => void;
  onSaveCurrent: () => Promise<void>;
  onRestoreRecord: (record: HistoryRecordDetail) => void;
  onReleaseMedia: (mediaId?: string) => void;
  onRecordDeleted: (recordId: string, remainingCount: number, deletedMediaId?: string) => void;
  onAllCleared: () => void;
  onCountChange: (count: number) => void;
}

function formatDateTime(iso: string): string {
  if (!iso) return '未知时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const HistoryModal: React.FC<HistoryModalProps> = ({
  open,
  activeHistoryId,
  activeMediaId,
  canSaveCurrent,
  onClose,
  onSaveCurrent,
  onRestoreRecord,
  onReleaseMedia,
  onRecordDeleted,
  onAllCleared,
  onCountChange,
}) => {
  const [items, setItems] = useState<HistoryRecordSummary[]>([]);
  const [cacheSizeBytes, setCacheSizeBytes] = useState(0);
  const [uploadFileCount, setUploadFileCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [savingCurrent, setSavingCurrent] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);

  const [pendingLoad, setPendingLoad] = useState<HistoryRecordSummary | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listHistory();
      setItems(res.items);
      setCacheSizeBytes(res.cache_size_bytes);
      setUploadFileCount(res.upload_file_count);
      onCountChange(res.items.length);
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '加载历史记录列表失败' });
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    if (open) {
      setPendingLoad(null);
      setConfirmClearAll(false);
      setStatusMsg(null);
      fetchList();
    }
  }, [open, fetchList]);

  if (!open) return null;

  const handleManualSave = async () => {
    setSavingCurrent(true);
    setStatusMsg(null);
    try {
      await onSaveCurrent();
      await fetchList();
      setStatusMsg({ type: 'success', text: '已将当前页面工作进度保存至历史记录。' });
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '保存当前进度失败' });
    } finally {
      setSavingCurrent(false);
    }
  };

  const handleConfirmLoad = async () => {
    if (!pendingLoad) return;
    setLoadingDetailId(pendingLoad.id);
    setStatusMsg(null);
    try {
      const detail = await getHistoryRecord(pendingLoad.id);
      setPendingLoad(null);
      onRestoreRecord(detail);
      onClose();
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '读取历史记录失败' });
    } finally {
      setLoadingDetailId(null);
    }
  };

  const handleDeleteOne = async (e: React.MouseEvent, item: HistoryRecordSummary) => {
    e.stopPropagation();
    setDeletingId(item.id);
    setStatusMsg(null);
    if (pendingLoad?.id === item.id) {
      setPendingLoad(null);
    }
    try {
      // If the video/audio being deleted is currently mounted in the player, release it first so Windows unlocks the file
      if (item.media_id && activeMediaId && item.media_id === activeMediaId) {
        onReleaseMedia(item.media_id);
        await new Promise((resolve) => window.setTimeout(resolve, 150));
      }
      const res = await deleteHistoryRecord(item.id);
      const nextItems = items.filter((x) => x.id !== item.id);
      setItems(nextItems);
      setCacheSizeBytes(res.cache_size_bytes);
      setUploadFileCount(res.upload_file_count);
      onRecordDeleted(item.id, nextItems.length, res.deleted_media_id || item.media_id);
      if (res.failed_uploads?.length) {
        setStatusMsg({
          type: 'danger',
          text: `已删除历史记录「${item.title}」，但部分视频文件被占用未能删除：${res.failed_uploads.join(', ')}`,
        });
      } else {
        setStatusMsg({
          type: 'success',
          text:
            res.deleted_uploads > 0
              ? `已删除历史记录「${item.title}」，并同步删除了 data/uploads 中对应的媒体文件。`
              : `已删除历史记录「${item.title}」。`,
        });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '删除记录失败' });
    } finally {
      setDeletingId(null);
    }
  };

  const handleConfirmClearAll = async () => {
    setClearingAll(true);
    setStatusMsg(null);
    try {
      // Unmount current media player first so Windows releases any open file handle in data/uploads
      if (activeMediaId) {
        onReleaseMedia();
        await new Promise((resolve) => window.setTimeout(resolve, 180));
      }
      const res = await clearAllHistory();
      setItems([]);
      setCacheSizeBytes(res.cache_size_bytes);
      setUploadFileCount(res.upload_file_count);
      setConfirmClearAll(false);
      setPendingLoad(null);
      onAllCleared();
      if (res.failed_uploads?.length) {
        setStatusMsg({
          type: 'danger',
          text: `已清理 ${res.deleted_records} 条记录与 ${res.deleted_uploads} 个媒体文件，以下文件因被占用未删除：${res.failed_uploads.join(', ')}`,
        });
      } else {
        setStatusMsg({
          type: 'success',
          text: `已清空全部历史记录（${res.deleted_records} 条）并清空 data/uploads 文件夹（共删除 ${res.deleted_uploads} 个文件）。`,
        });
      }
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '清空缓存失败' });
    } finally {
      setClearingAll(false);
    }
  };

  const hasAnyCache = items.length > 0 || uploadFileCount > 0 || cacheSizeBytes > 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <History size={18} /> 历史记录与缓存管理
          </h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="stack">
          {/* Summary & Toolbar */}
          <div className="row-between">
            <div className="row" style={{ gap: 8 }}>
              <span className="pill pill-accent">共 {items.length} 条记录</span>
              <span className="pill mono">
                缓存占用：{formatBytes(cacheSizeBytes)}（{uploadFileCount} 个媒体文件）
              </span>
            </div>

            <div className="row" style={{ gap: 8 }}>
              {canSaveCurrent && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleManualSave}
                  disabled={savingCurrent || loading}
                  title="立即将当前工作区进度保存到历史记录"
                >
                  {savingCurrent ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
                  <span>保存当前进度</span>
                </button>
              )}

              <button
                type="button"
                className="btn btn-sm"
                onClick={fetchList}
                disabled={loading}
                title="刷新列表"
              >
                <RefreshCw size={13} className={loading ? 'spin' : ''} />
                <span>刷新</span>
              </button>

              <button
                type="button"
                className="btn btn-sm btn-danger-soft"
                disabled={!hasAnyCache || clearingAll}
                onClick={() => {
                  setPendingLoad(null);
                  setConfirmClearAll(true);
                }}
                title="删除全部历史记录并清空已上传的媒体缓存"
              >
                <Trash2 size={13} />
                <span>一键清空缓存</span>
              </button>
            </div>
          </div>

          {/* Warning confirmation: Load history item */}
          {pendingLoad && (
            <div className="alert alert-warning" style={{ flexDirection: 'column', gap: 10 }}>
              <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                <AlertTriangle size={18} color="var(--warning)" style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>警告：加载历史记录将清空当前页面信息</strong>
                  <div className="secondary" style={{ marginTop: 4 }}>
                    确定要清空当前页面的所有内容，并载入「<strong>{pendingLoad.title}</strong>」吗？确认后将直接跳转至<strong>第五步</strong>复现该记录的工作结果。
                  </div>
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', width: '100%' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setPendingLoad(null)}
                  disabled={Boolean(loadingDetailId)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={handleConfirmLoad}
                  disabled={Boolean(loadingDetailId)}
                >
                  {loadingDetailId ? <Loader2 size={13} className="spin" /> : null}
                  <span>确认清空并跳转第五步</span>
                </button>
              </div>
            </div>
          )}

          {/* Danger confirmation: Clear all cache */}
          {confirmClearAll && (
            <div className="alert alert-danger" style={{ flexDirection: 'column', gap: 10 }}>
              <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>确认一键清空整个缓存？</strong>
                  <div style={{ marginTop: 4, fontSize: 12.5, opacity: 0.92 }}>
                    将永久删除全部 {items.length} 条历史记录与 {uploadFileCount} 个缓存媒体文件（共{' '}
                    {formatBytes(cacheSizeBytes)}）。不会删除 LLM API 配置与本地 WhisperX 模型权重。
                  </div>
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', width: '100%' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setConfirmClearAll(false)}
                  disabled={clearingAll}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger-soft"
                  onClick={handleConfirmClearAll}
                  disabled={clearingAll}
                >
                  {clearingAll ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                  <span>确认清空全部缓存</span>
                </button>
              </div>
            </div>
          )}

          {statusMsg && (
            <div className={`alert ${statusMsg.type === 'success' ? 'alert-success' : 'alert-danger'}`}>
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* History list */}
          {loading && items.length === 0 ? (
            <div className="alert alert-info" style={{ justifyContent: 'center', padding: '28px 16px' }}>
              <Loader2 size={16} className="spin" />
              <span>正在加载历史记录...</span>
            </div>
          ) : items.length === 0 ? (
            <div
              className="alert alert-info"
              style={{ justifyContent: 'center', padding: '32px 18px', textAlign: 'center', flexDirection: 'column', alignItems: 'center' }}
            >
              <strong>暂无历史记录</strong>
              <span className="secondary">
                在第四步完成对齐或第五步生成双语字幕后会自动保存记录；也可以在有内容时点击上方「保存当前进度」手动存档。
              </span>
            </div>
          ) : (
            <div className="history-list">
              {items.map((item) => {
                const isCurrent = item.id === activeHistoryId;
                const isSelected = pendingLoad?.id === item.id;
                const segLabel =
                  item.seg_mode === 'portrait'
                    ? '竖屏 1-50'
                    : item.seg_mode === 'landscape'
                      ? '横屏 30-80'
                      : `自定义 ${item.min_chars}-${item.max_chars}`;
                const durStr = formatDuration(item.duration);

                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    className={`history-item ${isSelected ? 'selected' : ''} ${isCurrent ? 'current' : ''}`}
                    onClick={() => {
                      setConfirmClearAll(false);
                      setPendingLoad(item);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setConfirmClearAll(false);
                        setPendingLoad(item);
                      }
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row" style={{ gap: 8, marginBottom: 6 }}>
                        <strong
                          style={{
                            fontSize: 14,
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: '100%',
                          }}
                          title={item.title}
                        >
                          {item.title}
                        </strong>
                        {isCurrent && (
                          <span className="pill pill-accent" style={{ padding: '1px 7px', fontSize: 11 }}>
                            当前会话
                          </span>
                        )}
                      </div>

                      <div className="row" style={{ gap: 6 }}>
                        <span className="pill mono" style={{ padding: '2px 8px', fontSize: 11 }}>
                          <Clock size={11} /> {formatDateTime(item.updated_at || item.created_at)}
                        </span>

                        {item.strict_match ? (
                          <span className="pill pill-success" style={{ padding: '2px 8px', fontSize: 11 }}>
                            双语完成 {item.zh_filled_count}/{item.cue_count} 条
                          </span>
                        ) : item.cue_count > 0 ? (
                          <span className="pill pill-warning" style={{ padding: '2px 8px', fontSize: 11 }}>
                            已对齐 {item.cue_count} 条（中文 {item.zh_filled_count}）
                          </span>
                        ) : (
                          <span className="pill" style={{ padding: '2px 8px', fontSize: 11 }}>
                            草稿
                          </span>
                        )}

                        <span className="pill" style={{ padding: '2px 8px', fontSize: 11 }}>
                          {segLabel}
                        </span>

                        {item.media_filename && (
                          <span
                            className={`pill ${item.media_exists ? 'pill-cyan' : ''}`}
                            style={{ padding: '2px 8px', fontSize: 11 }}
                            title={item.media_exists ? '本地媒体缓存可用' : '媒体缓存文件不存在，仅恢复字幕文本'}
                          >
                            {item.media_type === 'audio' ? <Music size={11} /> : <Film size={11} />}
                            <span>
                              {item.media_filename}
                              {durStr ? ` (${durStr})` : ''}
                              {!item.media_exists ? ' · 缓存已清理' : ''}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm btn-danger-soft"
                      style={{ flexShrink: 0 }}
                      disabled={deletingId === item.id}
                      onClick={(e) => handleDeleteOne(e, item)}
                      title="删除此条历史记录"
                    >
                      {deletingId === item.id ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Trash2 size={13} />
                      )}
                      <span>删除</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="muted">
            提示：点击任意历史记录可恢复工作结果并跳转至第五步；删除单条记录会同步清理该记录独享的媒体缓存文件。
          </div>
        </div>
      </div>
    </div>
  );
};
