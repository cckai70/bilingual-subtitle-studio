import type {
  AppSettings,
  BilingualVerification,
  CleanOptions,
  CleanStats,
  HistoryRecordDetail,
  HistoryRecordSummary,
  HistorySavePayload,
  JobStatus,
  LLMConfig,
  MediaInfo,
  SegmentationMetrics,
  SubtitleCue,
  WhisperXConfig,
  WhisperXEnvInfo,
  WhisperXTierInfo,
} from './types';

async function parseError(resp: Response): Promise<string> {
  try {
    const data = await resp.json();
    if (data?.detail) return String(data.detail);
    return JSON.stringify(data);
  } catch {
    return (await resp.text()) || `HTTP ${resp.status}`;
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!resp.ok) {
    throw new Error(await parseError(resp));
  }
  return resp.json() as Promise<T>;
}

export function getSettings(): Promise<AppSettings> {
  return apiJson<AppSettings>('/api/settings');
}

export function saveSettings(payload: Partial<AppSettings>): Promise<AppSettings> {
  return apiJson<AppSettings>('/api/settings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listHistory(): Promise<{
  items: HistoryRecordSummary[];
  cache_size_bytes: number;
  upload_file_count: number;
}> {
  return apiJson('/api/history');
}

export function getHistoryRecord(recordId: string): Promise<HistoryRecordDetail> {
  return apiJson(`/api/history/${encodeURIComponent(recordId)}`);
}

export function saveHistoryRecord(payload: HistorySavePayload): Promise<{
  item: HistoryRecordSummary;
  cache_size_bytes: number;
  upload_file_count: number;
}> {
  return apiJson('/api/history', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteHistoryRecord(recordId: string): Promise<{
  deleted: boolean;
  deleted_media_id?: string;
  deleted_uploads: number;
  failed_uploads: string[];
  cache_size_bytes: number;
  upload_file_count: number;
}> {
  return apiJson(`/api/history/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
  });
}

export function clearAllHistory(): Promise<{
  deleted_records: number;
  deleted_uploads: number;
  failed_uploads: string[];
  cache_size_bytes: number;
  upload_file_count: number;
}> {
  return apiJson('/api/history', {
    method: 'DELETE',
  });
}

export async function uploadTxt(file: File): Promise<{
  filename: string;
  raw_text: string;
  cleaned_text: string;
  stats: CleanStats;
}> {
  const form = new FormData();
  form.append('file', file);
  const resp = await fetch('/api/upload/txt', { method: 'POST', body: form });
  if (!resp.ok) throw new Error(await parseError(resp));
  return resp.json();
}

export function cleanText(
  raw_text: string,
  options: CleanOptions,
): Promise<{ cleaned_text: string; stats: CleanStats }> {
  return apiJson('/api/clean-text', {
    method: 'POST',
    body: JSON.stringify({ raw_text, options }),
  });
}

export async function uploadMedia(file: File): Promise<MediaInfo> {
  const form = new FormData();
  form.append('file', file);
  const resp = await fetch('/api/upload/media', { method: 'POST', body: form });
  if (!resp.ok) throw new Error(await parseError(resp));
  return resp.json();
}

export function testLlm(llm: LLMConfig): Promise<{ ok: boolean; reply: string }> {
  return apiJson('/api/llm/test', {
    method: 'POST',
    body: JSON.stringify({ llm }),
  });
}

export function fetchLlmModels(llm: LLMConfig): Promise<{ models: string[] }> {
  return apiJson('/api/llm/models', {
    method: 'POST',
    body: JSON.stringify({ llm }),
  });
}

export function translateFullText(params: {
  llm: LLMConfig;
  english_text: string;
  style_hint: string;
  glossary: string;
}): Promise<{ chinese_text: string; chunks_processed: number; char_count: number }> {
  return apiJson('/api/step2/translate', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function segmentEnglish(params: {
  llm: LLMConfig;
  english_text: string;
  mode: 'portrait' | 'landscape' | 'custom';
  min_chars: number;
  max_chars: number;
  overflow_ratio: number;
}): Promise<{ lines: string[]; metrics: SegmentationMetrics }> {
  return apiJson('/api/step3/segment', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function getWhisperXStatus(): Promise<{
  env: WhisperXEnvInfo;
  tiers: WhisperXTierInfo[];
  active_install_job?: JobStatus | null;
  active_download_job?: JobStatus | null;
}> {
  return apiJson('/api/whisperx/status');
}

export function startInstallEnv(params: {
  mode: 'cpu' | 'cuda';
  pip_mirror: string;
}): Promise<{ job_id: string }> {
  return apiJson('/api/whisperx/install-env', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function startModelDownload(params: {
  tier: string;
  hf_endpoint: string;
  include_align_model: boolean;
}): Promise<{ job_id: string }> {
  return apiJson('/api/whisperx/download', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function startWhisperXAlign(params: {
  media_id: string;
  lines: string[];
  whisperx: WhisperXConfig;
}): Promise<{ job_id: string }> {
  return apiJson('/api/step4/align', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function getJobStatus(job_id: string): Promise<JobStatus> {
  return apiJson(`/api/jobs/${job_id}`);
}

export function alignBilingualChinese(params: {
  llm: LLMConfig;
  chinese_text: string;
  cues: SubtitleCue[];
  strip_trailing_punctuation: boolean;
  style_hint: string;
}): Promise<{ cues: SubtitleCue[]; verification: BilingualVerification }> {
  return apiJson('/api/step5/bilingual', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function exportSrtFile(params: {
  cues: SubtitleCue[];
  layout: 'zh_en' | 'en_zh' | 'en_only' | 'zh_only';
  utf8_bom: boolean;
  filename: string;
}): Promise<{ savedRelativePath: string | null }> {
  const resp = await fetch('/api/export/srt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!resp.ok) throw new Error(await parseError(resp));
  const savedHeader = resp.headers.get('X-Saved-Filename');
  const savedName = savedHeader ? decodeURIComponent(savedHeader) : null;
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = params.filename.endsWith('.srt') ? params.filename : `${params.filename}.srt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { savedRelativePath: savedName ? `outputs/${savedName}` : null };
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function parseSrtTime(str: string): number | null {
  const m = str.trim().match(/^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const mi = parseInt(m[2], 10);
  const s = parseInt(m[3], 10);
  const ms = parseInt(m[4].padEnd(3, '0'), 10);
  return h * 3600 + mi * 60 + s + ms / 1000;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${i === 0 ? n : n.toFixed(1)} ${units[i]}`;
}
