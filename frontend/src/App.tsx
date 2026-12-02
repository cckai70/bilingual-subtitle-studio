import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSettings,
  getWhisperXStatus,
  listHistory,
  saveHistoryRecord,
  saveSettings,
} from './api';
import { Header } from './components/Header';
import { HistoryModal } from './components/HistoryModal';
import { ModelManagerModal } from './components/ModelManagerModal';
import { SettingsModal } from './components/SettingsModal';
import { Step1Upload } from './components/Step1Upload';
import { Step2Translate } from './components/Step2Translate';
import { Step3Segment } from './components/Step3Segment';
import { Step4Align } from './components/Step4Align';
import { Step5Bilingual } from './components/Step5Bilingual';
import { Stepper } from './components/Stepper';
import type {
  AppSettings,
  BilingualVerification,
  CleanOptions,
  CleanStats,
  HistoryRecordDetail,
  HistorySavePayload,
  LLMConfig,
  MediaInfo,
  SegmentationMetrics,
  SubtitleCue,
  ThemeMode,
  WhisperXConfig,
  WhisperXEnvInfo,
  WhisperXTierInfo,
} from './types';

const THEME_STORAGE_KEY = 'subforge_theme_mode';

const DEFAULT_SETTINGS: AppSettings = {
  llm: {
    base_url: 'https://api.openai.com/v1',
    api_key: '',
    model: 'gpt-4o-mini',
    temperature: 0.3,
  },
  whisperx: {
    model_tier: 'medium',
    device: 'auto',
    compute_type: 'auto',
    batch_size: 8,
    hf_endpoint: 'https://hf-mirror.com',
    refine_with_wav2vec2: true,
  },
};

const DEFAULT_CLEAN_OPTIONS: CleanOptions = {
  remove_chevrons: true,
  remove_bracket_tags: true,
  remove_paren_sound_cues: true,
  remove_music_symbols: true,
  remove_timestamps: true,
  remove_speaker_labels: false,
  normalize_whitespace: true,
};

export default function App() {
  // Theme: defaults to 'dark'
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Global settings & WhisperX local model status
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [whisperxEnv, setWhisperxEnv] = useState<WhisperXEnvInfo | null>(null);
  const [whisperxTiers, setWhisperxTiers] = useState<WhisperXTierInfo[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyCount, setHistoryCount] = useState(0);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const persistHistoryRef = useRef<
    (overrides?: Partial<HistorySavePayload>) => Promise<unknown>
  >(async () => undefined);

  // Current active step (1..5)
  const [currentStep, setCurrentStep] = useState(1);

  // Step 1 state
  const [txtFilename, setTxtFilename] = useState('');
  const [rawEnglish, setRawEnglish] = useState('');
  const [cleanedEnglish, setCleanedEnglish] = useState('');
  const [cleanOptions, setCleanOptions] = useState<CleanOptions>(DEFAULT_CLEAN_OPTIONS);
  const [cleanStats, setCleanStats] = useState<CleanStats | null>(null);
  const [media, setMedia] = useState<MediaInfo | null>(null);

  // Step 2 state
  const [chineseText, setChineseText] = useState('');
  const [styleHint, setStyleHint] = useState('视频口语自然流畅，准确传神，避免生硬机翻');
  const [glossary, setGlossary] = useState('');

  // Step 3 state
  const [segMode, setSegMode] = useState<'portrait' | 'landscape' | 'custom'>('landscape');
  const [minChars, setMinChars] = useState(30);
  const [maxChars, setMaxChars] = useState(80);
  const [segmentedLines, setSegmentedLines] = useState<string[]>([]);
  const [segMetrics, setSegMetrics] = useState<SegmentationMetrics | null>(null);

  // Step 4 & 5 state
  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [verification, setVerification] = useState<BilingualVerification | null>(null);

  useEffect(() => {
    getSettings()
      .then((s) => setSettings(s))
      .catch(() => {});
    getWhisperXStatus()
      .then((res) => {
        setWhisperxEnv(res.env);
        setWhisperxTiers(res.tiers);
      })
      .catch(() => {});
    listHistory()
      .then((res) => setHistoryCount(res.items.length))
      .catch(() => {});
  }, []);

  const persistHistorySnapshot = useCallback(
    async (overrides?: Partial<HistorySavePayload>) => {
      const payload: HistorySavePayload = {
        id: activeHistoryId,
        txt_filename: txtFilename,
        raw_english: rawEnglish,
        cleaned_english: cleanedEnglish,
        clean_options: cleanOptions,
        clean_stats: cleanStats,
        media,
        chinese_text: chineseText,
        style_hint: styleHint,
        glossary,
        seg_mode: segMode,
        min_chars: minChars,
        max_chars: maxChars,
        segmented_lines: segmentedLines,
        seg_metrics: segMetrics,
        cues,
        verification,
        ...overrides,
      };
      const res = await saveHistoryRecord(payload);
      setActiveHistoryId(res.item.id);
      listHistory()
        .then((listRes) => setHistoryCount(listRes.items.length))
        .catch(() => {});
      return res.item;
    },
    [
      activeHistoryId,
      txtFilename,
      rawEnglish,
      cleanedEnglish,
      cleanOptions,
      cleanStats,
      media,
      chineseText,
      styleHint,
      glossary,
      segMode,
      minChars,
      maxChars,
      segmentedLines,
      segMetrics,
      cues,
      verification,
    ],
  );

  persistHistoryRef.current = persistHistorySnapshot;

  const cancelScheduledAutoSave = () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  };

  const scheduleAutoSave = () => {
    cancelScheduledAutoSave();
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      persistHistoryRef.current().catch(() => {});
    }, 1200);
  };

  useEffect(() => {
    return () => cancelScheduledAutoSave();
  }, []);

  const handleRestoreHistory = (record: HistoryRecordDetail) => {
    cancelScheduledAutoSave();
    setTxtFilename(record.txt_filename || '');
    setRawEnglish(record.raw_english || '');
    setCleanedEnglish(record.cleaned_english || '');
    setCleanOptions({ ...DEFAULT_CLEAN_OPTIONS, ...(record.clean_options || {}) });
    setCleanStats(record.clean_stats || null);
    setMedia(record.media || null);
    setChineseText(record.chinese_text || '');
    setStyleHint(record.style_hint || '视频口语自然流畅，准确传神，避免生硬机翻');
    setGlossary(record.glossary || '');
    setSegMode(record.seg_mode || 'landscape');
    setMinChars(record.min_chars || 30);
    setMaxChars(record.max_chars || 80);
    setSegmentedLines(record.segmented_lines || []);
    setSegMetrics(record.seg_metrics || null);
    setCues(record.cues || []);
    setVerification(record.verification || null);
    setActiveHistoryId(record.id);
    setCurrentStep(5);
  };

  const handleAllHistoryCleared = () => {
    cancelScheduledAutoSave();
    setActiveHistoryId(null);
    setHistoryCount(0);
    setMedia(null);
  };

  const handleSaveLLM = async (llm: LLMConfig) => {
    const saved = await saveSettings({ llm });
    setSettings(saved);
  };

  const handleSaveWhisperX = async (whisperx: WhisperXConfig) => {
    const saved = await saveSettings({ whisperx });
    setSettings(saved);
  };

  const steps = useMemo(
    () => [
      {
        id: 1,
        title: '第一步 · 上传与清洗',
        desc: '英文 TXT + MP4/MP3 去标记',
        done: Boolean(cleanedEnglish.trim() && media),
      },
      {
        id: 2,
        title: '第二步 · 全文翻译',
        desc: '大模型生成中英双文稿',
        done: Boolean(chineseText.trim()),
      },
      {
        id: 3,
        title: '第三步 · 智能断句',
        desc:
          segMode === 'portrait'
            ? '竖屏 1-50 (+20%)'
            : segMode === 'landscape'
              ? '横屏 30-80 (+20%)'
              : `自定义 ${minChars}-${maxChars} (+20%)`,
        done: segmentedLines.filter((l) => l.trim()).length > 0,
      },
      {
        id: 4,
        title: '第四步 · WhisperX 对齐',
        desc: `本地 ${settings.whisperx.model_tier} 生成英文 SRT`,
        done: cues.length > 0,
      },
      {
        id: 5,
        title: '第五步 · 双语 SRT',
        desc: '倒装调序 · 严格条数匹配',
        done: cues.length > 0 && cues.every((c) => c.zh.trim().length > 0),
      },
    ],
    [cleanedEnglish, media, chineseText, segMode, minChars, maxChars, segmentedLines, settings.whisperx.model_tier, cues],
  );

  return (
    <div className="app-shell">
      <Header
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        settings={settings}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenModels={() => setModelsOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
        historyCount={historyCount}
        whisperxInstalled={Boolean(whisperxEnv?.whisperx_installed)}
      />

      <main className="main-container">
        <Stepper steps={steps} currentStep={currentStep} onSelectStep={setCurrentStep} />

        {currentStep === 1 && (
          <Step1Upload
            txtFilename={txtFilename}
            rawEnglish={rawEnglish}
            cleanedEnglish={cleanedEnglish}
            cleanOptions={cleanOptions}
            cleanStats={cleanStats}
            media={media}
            onTxtLoaded={({ filename, raw, cleaned, stats }) => {
              setTxtFilename(filename);
              setRawEnglish(raw);
              setCleanedEnglish(cleaned);
              setCleanStats(stats);
            }}
            onRawChange={setRawEnglish}
            onCleanedChange={setCleanedEnglish}
            onOptionsChange={setCleanOptions}
            onMediaLoaded={(nextMedia) => {
              if (nextMedia && media?.media_id && nextMedia.media_id !== media.media_id) {
                setActiveHistoryId(null);
              }
              setMedia(nextMedia);
            }}
            onNext={() => setCurrentStep(2)}
          />
        )}

        {currentStep === 2 && (
          <Step2Translate
            llm={settings.llm}
            cleanedEnglish={cleanedEnglish}
            chineseText={chineseText}
            styleHint={styleHint}
            glossary={glossary}
            onCleanedEnglishChange={setCleanedEnglish}
            onChineseChange={setChineseText}
            onStyleHintChange={setStyleHint}
            onGlossaryChange={setGlossary}
            onOpenSettings={() => setSettingsOpen(true)}
            onPrev={() => setCurrentStep(1)}
            onNext={() => setCurrentStep(3)}
          />
        )}

        {currentStep === 3 && (
          <Step3Segment
            llm={settings.llm}
            cleanedEnglish={cleanedEnglish}
            mode={segMode}
            minChars={minChars}
            maxChars={maxChars}
            lines={segmentedLines}
            metrics={segMetrics}
            onModeChange={(m, min, max) => {
              setSegMode(m);
              setMinChars(min);
              setMaxChars(max);
            }}
            onLinesChange={(nextLines, nextMetrics) => {
              setSegmentedLines(nextLines);
              setSegMetrics(nextMetrics);
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onPrev={() => setCurrentStep(2)}
            onNext={() => setCurrentStep(4)}
          />
        )}

        {currentStep === 4 && (
          <Step4Align
            media={media}
            lines={segmentedLines}
            cues={cues}
            whisperxConfig={settings.whisperx}
            whisperxEnv={whisperxEnv}
            whisperxTiers={whisperxTiers}
            onWhisperxConfigChange={(cfg) => {
              setSettings((prev) => ({ ...prev, whisperx: cfg }));
              saveSettings({ whisperx: cfg }).catch(() => {});
            }}
            onCuesChange={(nextCues) => {
              setCues(nextCues);
              if (nextCues.length > 0) scheduleAutoSave();
            }}
            onAlignCompleted={(nextCues) => {
              cancelScheduledAutoSave();
              persistHistorySnapshot({ cues: nextCues }).catch(() => {});
            }}
            onOpenModels={() => setModelsOpen(true)}
            onPrev={() => setCurrentStep(3)}
            onNext={() => setCurrentStep(5)}
          />
        )}

        {currentStep === 5 && (
          <Step5Bilingual
            llm={settings.llm}
            media={media}
            chineseText={chineseText}
            cues={cues}
            verification={verification}
            onCuesChange={(nextCues) => {
              setCues(nextCues);
              if (nextCues.length > 0) scheduleAutoSave();
            }}
            onVerificationChange={setVerification}
            onBilingualGenerated={(nextCues, nextVerification) => {
              cancelScheduledAutoSave();
              persistHistorySnapshot({
                cues: nextCues,
                verification: nextVerification,
              }).catch(() => {});
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onPrev={() => setCurrentStep(4)}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        llm={settings.llm}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveLLM}
      />

      <ModelManagerModal
        open={modelsOpen}
        config={settings.whisperx}
        onClose={() => setModelsOpen(false)}
        onSaveConfig={handleSaveWhisperX}
        onStatusRefreshed={(env, tiers) => {
          setWhisperxEnv(env);
          setWhisperxTiers(tiers);
        }}
      />

      <HistoryModal
        open={historyOpen}
        activeHistoryId={activeHistoryId}
        activeMediaId={media?.media_id || null}
        canSaveCurrent={Boolean(cues.length > 0 || cleanedEnglish.trim() || media)}
        onClose={() => setHistoryOpen(false)}
        onSaveCurrent={async () => {
          await persistHistorySnapshot();
        }}
        onRestoreRecord={handleRestoreHistory}
        onReleaseMedia={(mediaId) => {
          if (!mediaId || media?.media_id === mediaId) {
            setMedia(null);
          }
        }}
        onRecordDeleted={(deletedId, remainingCount, deletedMediaId) => {
          setHistoryCount(remainingCount);
          if (deletedId === activeHistoryId) {
            setActiveHistoryId(null);
          }
          if (deletedMediaId && media?.media_id === deletedMediaId) {
            setMedia(null);
          }
        }}
        onAllCleared={handleAllHistoryCleared}
        onCountChange={setHistoryCount}
      />
    </div>
  );
}
