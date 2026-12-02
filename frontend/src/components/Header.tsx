import React from 'react';
import { Cpu, History, Moon, Settings2, Subtitles, Sun } from 'lucide-react';
import type { AppSettings, ThemeMode } from '../types';

interface HeaderProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  settings: AppSettings;
  onOpenSettings: () => void;
  onOpenModels: () => void;
  onOpenHistory: () => void;
  historyCount: number;
  whisperxInstalled: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  theme,
  onToggleTheme,
  settings,
  onOpenSettings,
  onOpenModels,
  onOpenHistory,
  historyCount,
  whisperxInstalled,
}) => {
  const hasKey = Boolean(settings.llm.api_key?.trim());

  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand-logo">
          <Subtitles size={20} />
        </div>
        <div>
          <div className="brand-title">双语字幕工作台 · Bilingual Subtitle Studio</div>
          <div className="brand-subtitle">
            英文文稿清洗 · 大模型全文翻译与智能断句 · WhisperX 本地对齐 · 严格条数双语 SRT
          </div>
        </div>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="btn"
          onClick={onOpenSettings}
          title="配置 OpenAI 兼容 API（Base URL / API Key / Model）"
        >
          <Settings2 size={15} />
          <span>LLM API</span>
          <span className={`pill ${hasKey ? 'pill-success' : 'pill-warning'}`} style={{ padding: '1px 7px', fontSize: 11 }}>
            {hasKey ? settings.llm.model || '已配置' : '待配置'}
          </span>
        </button>

        <button
          type="button"
          className="btn"
          onClick={onOpenModels}
          title="管理本地 WhisperX 分级模型目录与部署"
        >
          <Cpu size={15} />
          <span>WhisperX: {settings.whisperx.model_tier}</span>
          <span
            className={`pill ${whisperxInstalled ? 'pill-cyan' : 'pill-warning'}`}
            style={{ padding: '1px 7px', fontSize: 11 }}
          >
            {whisperxInstalled ? '本地就绪' : '需安装'}
          </span>
        </button>

        <button
          type="button"
          className="btn"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换至浅色模式' : '切换至深色模式'}
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          <span>{theme === 'dark' ? '浅色模式' : '深色模式'}</span>
        </button>

        <button
          type="button"
          className="btn"
          onClick={onOpenHistory}
          title="查看历史工作记录、恢复至第五步或清空缓存"
        >
          <History size={15} />
          <span>历史记录</span>
          {historyCount > 0 && (
            <span className="pill pill-accent" style={{ padding: '1px 7px', fontSize: 11 }}>
              {historyCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};
