import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, RefreshCw, Settings2, X, Zap } from 'lucide-react';
import { fetchLlmModels, testLlm } from '../api';
import type { LLMConfig } from '../types';

interface SettingsModalProps {
  open: boolean;
  llm: LLMConfig;
  onClose: () => void;
  onSave: (llm: LLMConfig) => Promise<void>;
}

const PROVIDER_PRESETS = [
  { label: 'OpenAI 官方', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'SiliconFlow', base_url: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  { label: 'Moonshot (Kimi)', base_url: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { label: 'Ollama 本地', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, llm, onClose, onSave }) => {
  const [draft, setDraft] = useState<LLMConfig>(llm);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  React.useEffect(() => {
    if (open) {
      setDraft(llm);
      setStatusMsg(null);
    }
  }, [open, llm]);

  if (!open) return null;

  const handleTest = async () => {
    setTesting(true);
    setStatusMsg(null);
    try {
      const res = await testLlm(draft);
      setStatusMsg({ type: 'success', text: `连接成功！模型响应：${res.reply}` });
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '连接测试失败' });
    } finally {
      setTesting(false);
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setStatusMsg(null);
    try {
      const res = await fetchLlmModels(draft);
      setRemoteModels(res.models);
      setStatusMsg({ type: 'success', text: `已拉取 ${res.models.length} 个可用模型。` });
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '获取模型列表失败' });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSave(draft);
      onClose();
    } catch (err: any) {
      setStatusMsg({ type: 'danger', text: err.message || '保存配置失败' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            <Settings2 size={18} /> OpenAI 兼容大模型 API 配置
          </h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="stack">
          <div>
            <div className="muted" style={{ marginBottom: 8 }}>
              常用服务商快速填充：
            </div>
            <div className="row">
              {PROVIDER_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setDraft((prev) => ({ ...prev, base_url: p.base_url, model: p.model }))}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Base URL（OpenAI 兼容接口地址，通常以 /v1 结尾）</label>
            <input
              className="input mono"
              value={draft.base_url}
              onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
              placeholder="https://api.openai.com/v1"
            />
          </div>

          <div className="field">
            <label>API Key</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input mono"
                type={showKey ? 'text' : 'password'}
                value={draft.api_key}
                onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
                placeholder="sk-..."
              />
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => setShowKey((s) => !s)}
                title={showKey ? '隐藏 Key' : '显示 Key'}
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="grid-2">
            <div className="field">
              <label>模型名称（Model）</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono"
                  list="remote-model-datalist"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="gpt-4o-mini / deepseek-chat ..."
                />
                <datalist id="remote-model-datalist">
                  {remoteModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleFetchModels}
                  disabled={fetchingModels}
                  title="从 /models 接口拉取模型列表"
                >
                  {fetchingModels ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                  <span>拉取</span>
                </button>
              </div>
            </div>

            <div className="field">
              <label>温度（Temperature：{draft.temperature.toFixed(2)}）</label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={draft.temperature}
                onChange={(e) => setDraft({ ...draft, temperature: parseFloat(e.target.value) })}
                style={{ width: '100%', accentColor: 'var(--accent)', marginTop: 8 }}
              />
              <span className="muted">建议 0.2 ~ 0.4，兼顾翻译自然度与断句/条数稳定性</span>
            </div>
          </div>

          {remoteModels.length > 0 && (
            <div className="field">
              <label>已获取的远端模型（点击直接选用）：</label>
              <select
                className="select mono"
                value={remoteModels.includes(draft.model) ? draft.model : ''}
                onChange={(e) => e.target.value && setDraft({ ...draft, model: e.target.value })}
              >
                <option value="">-- 选择模型（共 {remoteModels.length} 个）--</option>
                {remoteModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}

          {statusMsg && (
            <div className={`alert ${statusMsg.type === 'success' ? 'alert-success' : 'alert-danger'}`}>
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{statusMsg.text}</span>
            </div>
          )}

          <div className="row-between" style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <button type="button" className="btn" onClick={handleTest} disabled={testing}>
              {testing ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
              <span>测试连接</span>
            </button>

            <div className="row">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                取消
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? <Loader2 size={14} className="spin" /> : null}
                <span>保存配置</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
