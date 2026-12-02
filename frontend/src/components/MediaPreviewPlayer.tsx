import React from 'react';
import { Film, Music, Volume2 } from 'lucide-react';
import { formatSrtTime } from '../api';
import type { MediaInfo, SubtitleCue } from '../types';

interface MediaPreviewPlayerProps {
  media: MediaInfo | null;
  mediaRef: React.RefObject<HTMLVideoElement & HTMLAudioElement>;
  currentTime: number;
  onTimeUpdate: (time: number) => void;
  activeCue: SubtitleCue | null;
  layout?: 'zh_en' | 'en_zh' | 'en_only' | 'zh_only';
}

export const MediaPreviewPlayer: React.FC<MediaPreviewPlayerProps> = ({
  media,
  mediaRef,
  currentTime,
  onTimeUpdate,
  activeCue,
  layout = 'en_zh',
}) => {
  if (!media) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: '36px 20px' }}>
        <Film size={32} style={{ color: 'var(--text-muted)', marginBottom: 8 }} />
        <div className="secondary">尚未上传 MP4 / MP3 媒体文件</div>
        <div className="muted" style={{ marginTop: 4 }}>
          请先在第一步上传视频或音频文件以启用时间轴试听与字幕同步预览
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: 14 }}>
      <div className="row-between" style={{ marginBottom: 10 }}>
        <div className="row" style={{ gap: 6, minWidth: 0 }}>
          {media.media_type === 'video' ? <Film size={15} /> : <Music size={15} />}
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: 250,
            }}
            title={media.filename}
          >
            {media.filename}
          </span>
        </div>
        <span className="pill mono" style={{ fontSize: 11 }}>
          {formatSrtTime(currentTime)}
        </span>
      </div>

      <div className="player-stage">
        {media.media_type === 'video' ? (
          <video
            ref={mediaRef as React.RefObject<HTMLVideoElement>}
            src={media.url}
            controls
            onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
          />
        ) : (
          <div className="audio-stage">
            <div className="row" style={{ gap: 10 }}>
              <Volume2 size={22} color="#22d3ee" />
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{media.filename}</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  MP3 音频轨道 {media.duration ? `· ${formatSrtTime(media.duration)}` : ''}
                </div>
              </div>
            </div>
            <audio
              ref={mediaRef as React.RefObject<HTMLAudioElement>}
              src={media.url}
              controls
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
            />
          </div>
        )}
      </div>

      {/* Live Synced Subtitle Overlay Box */}
      <div className="subtitle-overlay-box">
        {activeCue ? (
          layout === 'en_only' ? (
            <div className="subtitle-overlay-zh" style={{ fontSize: 14 }}>
              {activeCue.en}
            </div>
          ) : layout === 'zh_only' ? (
            <div className="subtitle-overlay-zh">{activeCue.zh || '（暂无中文字幕）'}</div>
          ) : layout === 'en_zh' ? (
            <>
              <div className="subtitle-overlay-zh" style={{ fontSize: 15 }}>
                {activeCue.en}
              </div>
              {activeCue.zh && <div className="subtitle-overlay-en" style={{ fontSize: 14 }}>{activeCue.zh}</div>}
            </>
          ) : (
            <>
              {activeCue.zh && <div className="subtitle-overlay-zh">{activeCue.zh}</div>}
              <div className="subtitle-overlay-en">{activeCue.en}</div>
            </>
          )
        ) : (
          <span style={{ fontSize: 12, color: '#64748b' }}>播放或点击右侧字幕行，即可在此同步预览字幕效果</span>
        )}
      </div>
    </div>
  );
};
