import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Languages, Loader2, Settings2, Sparkles } from 'lucide-react';
import { translateFullText } from '../api';
import type { LLMConfig } from '../types';

interface Step2TranslateProps {
  llm: LLMConfig;
  cleanedEnglish: string;
  chineseText: string;
  styleHint: string;
  glossary: string;
  onCleanedEnglishChange: (val: string) => void;
  onChineseChange: (val: string) => void;
  onStyleHintChange: (val: string) => void;
  onGlossaryChange: (val: string) => void;
  onOpenSettings: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export const Step2Translate: React.FC<Step2TranslateProps> = ({
  llm,
  cleanedEnglish,
  chineseText,
  styleHint,
  glossary,
  onCleanedEnglishChange,
  onChineseChange,
  onStyleHintChange,
  onGlossaryChange,
  onOpenSettings,
  onPrev,
  onNext,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<string | null>(null);

  const handleTranslate = async () => {
    if (!cleanedEnglish.trim()) {
      setError('英文文稿为空，请先完成第一步。');
      return;
    }
    if (!llm.base_url.trim() || !llm.model.trim()) {
      setError('请先配置大模型的 Base URL、API Key 与模型名称。');
      onOpenSettings();
      return;
    }
    setLoading(true);
    setError(null);
    setMeta(null);
    try {
      const res = await translateFullText({
        llm,
        english_text: cleanedEnglish,
        style_hint: styleHint,
        glossary,
      });
      onChineseChange(res.chinese_text);
      setMeta(`全文翻译完成：共处理 ${res.chunks_processed} 段，输出 ${res.char_count} 个中文字符。`);
    } catch (err: any) {
      setError(err.message || '调用大模型翻译失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Languages size={16} /> 第二步：大模型全文翻译（生成英文 & 中文双文稿）
          </h3>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              <Settings2 size={13} /> 当前模型：{llm.model || '未配置'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || !cleanedEnglish.trim()}
              onClick={handleTranslate}
            >
              {loading ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
              <span>{loading ? '大模型翻译中...' : chineseText ? '重新全文翻译' : '开始全文翻译'}</span>
            </button>
          </div>
        </div>

        <div className="grid-2" style={{ marginBottom: 14 }}>
          <div className="field">
            <label>翻译风格要求</label>
            <input
              className="input"
              value={styleHint}
              onChange={(e) => onStyleHintChange(e.target.value)}
              placeholder="例如：视频口语自然流畅，准确传神，避免生硬机翻"
            />
          </div>
          <div className="field">
            <label>专有名词 / 术语表（可选，每行一个，如 WhisperX = WhisperX）</label>
            <input
              className="input"
              value={glossary}
              onChange={(e) => onGlossaryChange(e.target.value)}
              placeholder="可选：固定人名、产品名或专业词汇译法"
            />
          </div>
        </div>

        {error && (
          <div className="alert alert-danger" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}
        {meta && (
          <div className="alert alert-success" style={{ marginBottom: 14 }}>
            {meta}
          </div>
        )}

        <div className="grid-2">
          <div className="field">
            <div className="row-between">
              <label>英文全文稿（已清洗）</label>
              <span className="muted">{cleanedEnglish.length} 字符</span>
            </div>
            <textarea
              className="textarea"
              rows={16}
              value={cleanedEnglish}
              onChange={(e) => onCleanedEnglishChange(e.target.value)}
              placeholder="清洗后的英文文稿..."
            />
          </div>

          <div className="field">
            <div className="row-between">
              <label>中文全文稿（可自由润色，第五步拆分中文时将以此为参考）</label>
              <span className="muted">{chineseText.length} 字符</span>
            </div>
            <textarea
              className="textarea"
              rows={16}
              value={chineseText}
              onChange={(e) => onChineseChange(e.target.value)}
              placeholder="点击上方「开始全文翻译」由大模型生成完整中文译稿，您也可以直接在此润色修改..."
            />
          </div>
        </div>

        <div className="step-footer">
          <button type="button" className="btn" onClick={onPrev}>
            <ArrowLeft size={15} /> 上一步：上传与清洗
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!cleanedEnglish.trim()}
            onClick={onNext}
          >
            <span>下一步：大模型智能断句</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
