import React from 'react';
import {
  FolderPlus,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  SkipBack,
  SkipForward,
  UserCircle2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AudioEngineSnapshot } from '../audio/AudioEngine';
import type { AuthManagerState } from '../auth/AuthManager';
import type { StageModePreference } from '../types/audio';

interface TransportDockProps {
  visible: boolean;
  engineState: AudioEngineSnapshot;
  authState: AuthManagerState;
  stagePref: StageModePreference;
  lyricsEnabled: boolean;
  hasLyrics: boolean;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  onToggleRepeat: () => void;
  onToggleLyrics: () => void;
  onStagePrefChange: (pref: StageModePreference) => void;
  onImportFiles: () => void;
  onOpenPlaylist: () => void;
  onOpenAccount: () => void;
  onToggleFullscreen: () => void;
}

const STAGE_OPTIONS: Array<{ id: StageModePreference; label: string }> = [
  { id: 'AUTO', label: 'AUTO' },
  { id: 'S01_CAD', label: 'S01 CAD' },
  { id: 'S02_RIBBON', label: 'S02 波带' },
  { id: 'S03_GLACIER', label: 'S03 雪山' },
  { id: 'S04_DIVE', label: 'S04 俯冲' },
];

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const TransportDock: React.FC<TransportDockProps> = ({
  visible,
  engineState,
  authState,
  stagePref,
  lyricsEnabled,
  hasLyrics,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleRepeat,
  onToggleLyrics,
  onStagePrefChange,
  onImportFiles,
  onOpenPlaylist,
  onOpenAccount,
  onToggleFullscreen,
}) => {
  const activeSession = authState.activePlatform
    ? authState.sessions[authState.activePlatform]
    : null;

  const progressPct =
    engineState.duration > 0
      ? Math.min(100, (engineState.currentTime / engineState.duration) * 100)
      : 0;

  return (
    <>
      {/* Top-Center Ultra-Compact Single-Line Utility Strip (Zero collision with 4-corner HUD!) */}
      <div
        className={`fixed left-[54%] top-6 z-30 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap transition-all duration-500 ${
          visible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none -translate-y-3 opacity-0'
        }`}
      >
        {/* Music Software Account Login Interface Pill */}
        <button
          onClick={onOpenAccount}
          className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border px-3 text-[11px] backdrop-blur-md transition ${
            activeSession
              ? 'border-[#ebd07b]/55 bg-[#0a0f18]/85 text-[#ebd07b] hover:bg-[#ebd07b]/15'
              : 'border-white/18 bg-[#080c14]/82 text-white/85 hover:border-[#ebd07b]/60 hover:text-[#ebd07b]'
          }`}
        >
          <UserCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-[115px] truncate font-medium">
            {activeSession ? activeSession.nickname : '音乐账号登录'}
          </span>
          {activeSession && (
            <span className="font-mono-tech shrink-0 rounded bg-[#ebd07b]/20 px-1 text-[8.5px] text-[#ebd07b]">
              {activeSession.mode === 'live' ? 'API' : 'DEMO'}
            </span>
          )}
        </button>

        {/* Local File Import */}
        <button
          onClick={onImportFiles}
          title="导入本地音乐 (也支持直接拖拽音频文件到窗口)"
          className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border border-white/15 bg-[#080c14]/82 px-2.5 text-[11px] text-white/80 backdrop-blur-md transition hover:border-[#ebd07b]/60 hover:text-[#ebd07b]"
        >
          <FolderPlus className="h-3.5 w-3.5 shrink-0" />
          <span>本地音乐</span>
        </button>

        {/* Playlist Toggle */}
        <button
          onClick={onOpenPlaylist}
          title={`当前队列：${engineState.queueLabel} (${engineState.tracks.length} 首)`}
          className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border px-2.5 text-[11px] backdrop-blur-md transition ${
            engineState.isCloudPlaylistMode
              ? 'border-[#ebd07b]/50 bg-[#0a0f18]/85 text-[#ebd07b] hover:bg-[#ebd07b]/15'
              : 'border-white/15 bg-[#080c14]/82 text-white/80 hover:border-[#ebd07b]/60 hover:text-[#ebd07b]'
          }`}
        >
          <ListMusic className="h-3.5 w-3.5 shrink-0" />
          <span className="font-mono-tech text-[10.5px]">{engineState.tracks.length}</span>
        </button>
      </div>

      {/* Bottom-Center Compact Transport Dock (includes Stage Switcher neatly above seek bar!) */}
      <div
        className={`fixed bottom-6 left-1/2 z-30 w-[92vw] max-w-[508px] -translate-x-1/2 border border-white/14 bg-[#080c14]/84 px-4 py-2.5 shadow-[0_14px_50px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-all duration-500 ${
          visible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none translate-y-4 opacity-0'
        }`}
      >
        {/* Track title + Stage Pills + Time */}
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-semibold text-[#f3f6fb]">
              {engineState.currentTrack?.title || '未选择音轨'}
            </div>
            <div className="truncate text-[10px] text-white/48">
              {engineState.currentTrack?.artist || '拖入任意音频文件即可开始'}
              {engineState.isCloudPlaylistMode && (
                <span className="text-[#ebd07b]/75"> · {engineState.queueLabel}</span>
              )}
            </div>
          </div>

          <div className="hidden shrink-0 items-center border border-white/10 bg-black/45 p-0.5 sm:flex">
            {STAGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                onClick={() => onStagePrefChange(opt.id)}
                className={`font-mono-tech whitespace-nowrap px-1.5 py-0.5 text-[9px] tracking-wider transition ${
                  stagePref === opt.id
                    ? 'bg-[#ebd07b] font-bold text-[#090c12]'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="font-mono-tech shrink-0 text-[10px] text-white/60">
            <span className="text-[#ebd07b]">{fmtTime(engineState.currentTime)}</span>
            <span className="mx-0.5 text-white/30">/</span>
            <span>{fmtTime(engineState.duration)}</span>
          </div>
        </div>

        {/* Interactive Seek Bar with Stage Tick Markers */}
        <div className="relative mb-2 flex items-center">
          <div className="pointer-events-none absolute left-0 top-1/2 h-[3px] w-full -translate-y-1/2 bg-white/14">
            <div
              className="h-full bg-gradient-to-r from-[#c79a43] to-[#f4dc8f]"
              style={{ width: `${progressPct}%` }}
            />
            {engineState.currentTrack?.isSavingLightRef && (
              <>
                <span className="absolute left-[5.5%] top-[-3px] h-[9px] w-[1px] bg-[#ebd07b]/70" />
                <span className="absolute left-[23.5%] top-[-3px] h-[9px] w-[1px] bg-white/40" />
                <span className="absolute left-[41.5%] top-[-3px] h-[9px] w-[1px] bg-white/40" />
                <span className="absolute left-[74%] top-[-3px] h-[9px] w-[1px] bg-white/40" />
              </>
            )}
          </div>
          <input
            type="range"
            min={0}
            max={engineState.duration || 14}
            step={0.02}
            value={engineState.currentTime}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="播放进度"
            className="cad-slider relative z-10 w-full"
          />
        </div>

        {/* Playback buttons & volume */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <button
              onClick={onToggleRepeat}
              title={
                engineState.repeatMode === 'one'
                  ? '当前：单曲循环（点击切回自动连播下一首）'
                  : '当前：顺序连播（放完自动切下一首）'
              }
              className="flex h-7 w-7 items-center justify-center text-white/55 transition hover:text-[#ebd07b]"
            >
              {engineState.repeatMode === 'one' ? (
                <Repeat1 className="h-3.5 w-3.5 text-[#ebd07b]" />
              ) : (
                <Repeat className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              onClick={onToggleLyrics}
              title={lyricsEnabled ? '隐藏左侧滚动歌词 (L)' : '显示左侧滚动歌词 (L)'}
              className={`flex h-6 items-center justify-center border px-1.5 text-[10.5px] font-semibold transition ${
                lyricsEnabled && hasLyrics
                  ? 'border-[#ebd07b]/65 bg-[#ebd07b]/16 text-[#ebd07b]'
                  : lyricsEnabled
                    ? 'border-white/20 text-white/55 hover:border-[#ebd07b]/50 hover:text-[#ebd07b]'
                    : 'border-white/10 text-white/28 hover:border-white/30 hover:text-white/65'
              }`}
            >
              词
            </button>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={onPrev}
              title="上一首"
              className="flex h-7 w-7 items-center justify-center text-white/75 transition hover:text-white"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>

            <button
              onClick={onTogglePlay}
              title={engineState.isPlaying ? '暂停 (Space)' : '播放 (Space)'}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ebd07b] text-[#080a0e] shadow-[0_0_20px_rgba(235,208,123,0.45)] transition hover:scale-105 hover:bg-[#f6df96]"
            >
              {engineState.isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="ml-0.5 h-4 w-4 fill-current" />
              )}
            </button>

            <button
              onClick={onNext}
              title="下一首"
              className="flex h-7 w-7 items-center justify-center text-white/75 transition hover:text-white"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onToggleMute}
              title="静音 (M)"
              className="text-white/65 hover:text-[#ebd07b]"
            >
              {engineState.isMuted || engineState.volume === 0 ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={engineState.isMuted ? 0 : engineState.volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="音量"
              className="cad-slider hidden w-16 sm:block"
            />
            <button
              onClick={onToggleFullscreen}
              title="全屏沉浸模式 (F)"
              className="ml-0.5 text-white/55 transition hover:text-[#ebd07b]"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {engineState.errorMessage && (
          <div className="mt-2 border border-red-400/35 bg-red-500/12 px-2.5 py-1 text-[10.5px] text-red-200">
            {engineState.errorMessage}
          </div>
        )}
      </div>
    </>
  );
};
