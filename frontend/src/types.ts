export type ThemeMode = 'dark' | 'light';

export interface LLMConfig {
  base_url: string;
  api_key: string;
  model: string;
  temperature: number;
}

export interface WhisperXConfig {
  model_tier: string;
  device: 'auto' | 'cpu' | 'cuda';
  compute_type: 'auto' | 'int8' | 'float16' | 'float32';
  batch_size: number;
  hf_endpoint: string;
  refine_with_wav2vec2: boolean;
}

export interface AppSettings {
  llm: LLMConfig;
  whisperx: WhisperXConfig;
}

export interface CleanOptions {
  remove_chevrons: boolean;
  remove_bracket_tags: boolean;
  remove_paren_sound_cues: boolean;
  remove_music_symbols: boolean;
  remove_timestamps: boolean;
  remove_speaker_labels: boolean;
  normalize_whitespace: boolean;
}

export interface CleanStats {
  raw_chars: number;
  cleaned_chars: number;
  raw_words: number;
  cleaned_words: number;
  total_removed: number;
  removed_breakdown: Record<string, number>;
  removed_examples: string[];
}

export interface MediaInfo {
  media_id: string;
  filename: string;
  ext: string;
  media_type: 'video' | 'audio';
  size_bytes: number;
  duration: number | null;
  url: string;
}

export interface SegmentationMetrics {
  total_lines: number;
  min_chars: number;
  max_chars: number;
  soft_max_chars: number;
  in_range: number;
  within_overflow: number;
  over_limit: number;
  under_min: number;
  word_fidelity_pct: number;
  orig_word_count: number;
  segmented_word_count: number;
}

export interface SubtitleCue {
  index: number;
  start: number;
  end: number;
  en: string;
  zh: string;
}

export interface BilingualVerification {
  en_count: number;
  zh_non_empty_count: number;
  strict_match: boolean;
  empty_indices: number[];
  batches: number;
  repair_passes: number;
}

export interface WhisperXEnvInfo {
  whisperx_installed: boolean;
  whisperx_version: string | null;
  torch_installed: boolean;
  torch_version: string | null;
  cuda_available: boolean;
  cuda_device_name: string | null;
  nvidia_gpu_detected?: boolean;
  ffmpeg_available: boolean;
  ffmpeg_path: string | null;
  models_root: string;
  align_dir: string;
  align_model_ready: boolean;
  align_dir_size: string;
}

export interface WhisperXTierInfo {
  id: string;
  label: string;
  params: string;
  disk_hint: string;
  speed: string;
  accuracy: string;
  recommended: string;
  hf_repo: string;
  folder_path: string;
  ready: boolean;
  local_model_path: string | null;
  size_bytes: number;
  size_display: string;
}

export interface JobStatus {
  job_id: string;
  type: 'align' | 'download' | 'install_env';
  tier: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  message: string;
  logs?: string[];
  error: string | null;
  result: any;
  created_at?: number;
  updated_at?: number;
  stage?: string;
  speed_display?: string | null;
}

export interface HistoryRecordSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  txt_filename: string;
  media_id: string;
  media_filename: string;
  media_type: 'video' | 'audio' | '';
  media_exists: boolean;
  cue_count: number;
  zh_filled_count: number;
  strict_match: boolean;
  seg_mode: 'portrait' | 'landscape' | 'custom';
  min_chars: number;
  max_chars: number;
  duration: number | null;
}

export interface HistoryRecordDetail extends HistoryRecordSummary {
  raw_english: string;
  cleaned_english: string;
  clean_options: Partial<CleanOptions>;
  clean_stats: CleanStats | null;
  media: MediaInfo | null;
  chinese_text: string;
  style_hint: string;
  glossary: string;
  segmented_lines: string[];
  seg_metrics: SegmentationMetrics | null;
  cues: SubtitleCue[];
  verification: BilingualVerification | null;
}

export interface HistorySavePayload {
  id?: string | null;
  title?: string;
  txt_filename: string;
  raw_english: string;
  cleaned_english: string;
  clean_options: CleanOptions;
  clean_stats: CleanStats | null;
  media: MediaInfo | null;
  chinese_text: string;
  style_hint: string;
  glossary: string;
  seg_mode: 'portrait' | 'landscape' | 'custom';
  min_chars: number;
  max_chars: number;
  segmented_lines: string[];
  seg_metrics: SegmentationMetrics | null;
  cues: SubtitleCue[];
  verification: BilingualVerification | null;
}
