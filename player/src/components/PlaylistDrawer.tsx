import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Disc3,
  FolderOpen,
  Music2,
  Play,
  Trash2,
  UserCircle2,
  X,
} from 'lucide-react';
import type { AudioTrack } from '../types/audio';
import { musicAuthManager, type AuthManagerState } from '../auth/AuthManager';
import { NeteaseAdapter } from '../auth/adapters';
import type { CloudPlaylist, CloudTrack } from '../auth/types';

interface PlaylistDrawerProps {
  open: boolean;
  tracks: AudioTrack[];
  currentIndex: number;
  queueLabel: string;
  isCloudPlaylistMode: boolean;
  isPlaying: boolean;
  authState: AuthManagerState;
  onClose: () => void;
  onSelectTrack: (idx: number) => void;
  onRemoveTrack: (id: string) => void;
  onRestoreBuiltinQueue: () => void;
  onImportFiles: () => void;
  onPlayCloudTrack: (track: CloudTrack) => void;
  onPlayCloudPlaylist: (playlistName: string, tracks: CloudTrack[], startIndex: number) => void;
  onOpenAccountModal: () => void;
}

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const PlaylistDrawer: React.FC<PlaylistDrawerProps> = ({
  open,
  tracks,
  currentIndex,
  queueLabel,
  isCloudPlaylistMode,
  isPlaying,
  authState,
  onClose,
  onSelectTrack,
  onRemoveTrack,
  onRestoreBuiltinQueue,
  onImportFiles,
  onPlayCloudTrack,
  onPlayCloudPlaylist,
  onOpenAccountModal,
}) => {
  const [cloudPlaylists, setCloudPlaylists] = useState<CloudPlaylist[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<CloudPlaylist | null>(null);
  const [cloudTracks, setCloudTracks] = useState<CloudTrack[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [cloudError, setCloudError] = useState<string | null>(null);
  const lastPlaylistIdRef = useRef<string | null>(null);

  const activeSession = authState.activePlatform
    ? authState.sessions[authState.activePlatform]
    : null;
  const activeTrackId = tracks[currentIndex]?.id ?? null;

  useEffect(() => {
    if (!open || !activeSession) {
      setCloudPlaylists([]);
      setSelectedPlaylist(null);
      setCloudTracks([]);
      return;
    }
    let cancelled = false;
    setLoadingCloud(true);
    musicAuthManager
      .fetchActivePlaylists()
      .then((pls) => {
        if (cancelled) return;
        setCloudPlaylists(pls);
        if (pls.length > 0) {
          const target =
            pls.find((p) => p.id === lastPlaylistIdRef.current) ||
            pls.find((p) => isCloudPlaylistMode && queueLabel === `歌单 · ${p.name}`) ||
            pls[0];
          lastPlaylistIdRef.current = target.id;
          setSelectedPlaylist(target);
          return musicAuthManager.fetchPlaylistTracks(target).then((trks) => {
            if (!cancelled) setCloudTracks(trks);
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCloud(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeSession]);

  const handleSelectCloudPlaylist = async (pl: CloudPlaylist) => {
    lastPlaylistIdRef.current = pl.id;
    setSelectedPlaylist(pl);
    setCloudError(null);
    setLoadingCloud(true);
    try {
      const trks = await musicAuthManager.fetchPlaylistTracks(pl);
      setCloudTracks(trks);
    } finally {
      setLoadingCloud(false);
    }
  };

  const handleCloudSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || !searchQuery.trim()) return;
    const adapter = musicAuthManager.getAdapter(activeSession.platformId);
    if (!(adapter instanceof NeteaseAdapter)) return;
    setCloudError(null);
    setLoadingCloud(true);
    try {
      const results = await adapter.searchSongs(activeSession, searchQuery.trim());
      setSelectedPlaylist(null);
      setCloudTracks(results);
      if (results.length === 0) setCloudError('未搜到相关曲目');
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : '云端搜索失败');
    } finally {
      setLoadingCloud(false);
    }
  };

  const handleCloudTrackClick = async (trk: CloudTrack, indexInList: number) => {
    setCloudError(null);
    // When clicking inside a selected cloud playlist, lock the entire playback queue to this playlist!
    if (selectedPlaylist && cloudTracks.length > 0) {
      onPlayCloudPlaylist(selectedPlaylist.name, cloudTracks, indexInList);
      return;
    }
    try {
      const resolvedUrl = trk.requiresStreamResolve
        ? await musicAuthManager.resolveTrackStream(trk)
        : trk.url;
      onPlayCloudTrack({ ...trk, url: resolvedUrl });
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : '无法解析该曲目音源');
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/45 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="cad-scroll flex h-full w-full max-w-[390px] flex-col overflow-y-auto border-l border-[#ebd07b]/30 bg-[#080c13]/95 p-5 shadow-[-24px_0_70px_rgba(0,0,0,0.8)] backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
          <div>
            <div className="font-mono-tech text-[9.5px] tracking-[0.2em] text-[#ebd07b]">
              TRACK QUEUE // AUDIO LIBRARY
            </div>
            <h2 className="mt-0.5 text-[16px] font-bold text-white">播放列表与曲库</h2>
          </div>
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center border border-white/15 bg-white/5 text-white/65 hover:border-[#ebd07b] hover:text-[#ebd07b]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Local File Import */}
        <button
          onClick={onImportFiles}
          className="mt-4 flex w-full items-center justify-center gap-2 border border-dashed border-[#ebd07b]/45 bg-[#ebd07b]/8 py-2.5 text-[12px] font-medium text-[#ebd07b] transition hover:border-[#ebd07b] hover:bg-[#ebd07b]/16"
        >
          <FolderOpen className="h-4 w-4" />
          导入本地音频 (MP3 / FLAC / WAV / M4A)
        </button>

        {/* Active Queue (either Cloud Playlist or Local/Builtin) */}
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="font-mono-tech truncate text-[9.5px] tracking-[0.14em] text-white/55">
              {queueLabel} ({tracks.length})
            </div>
            {isCloudPlaylistMode && (
              <button
                onClick={onRestoreBuiltinQueue}
                className="shrink-0 border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] text-white/65 hover:border-[#ebd07b]/60 hover:text-[#ebd07b]"
              >
                切回内置演示
              </button>
            )}
          </div>
          <div className="cad-scroll max-h-[260px] space-y-1.5 overflow-y-auto pr-0.5">
            {tracks.map((track, idx) => {
              const active = idx === currentIndex;
              return (
                <div
                  key={track.id}
                  onClick={() => onSelectTrack(idx)}
                  className={`group flex cursor-pointer items-center justify-between gap-2.5 border px-3 py-2.5 transition ${
                    active
                      ? 'border-[#ebd07b]/60 bg-[#ebd07b]/12'
                      : 'border-white/8 bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center border text-[11px] ${
                        active
                          ? 'border-[#ebd07b] bg-[#ebd07b] text-[#080a0e]'
                          : 'border-white/15 text-white/55'
                      }`}
                    >
                      {active && isPlaying ? (
                        <Disc3 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3 fill-current" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`truncate text-[12.5px] font-medium ${
                          active ? 'text-[#ebd07b]' : 'text-[#eef2f8]'
                        }`}
                      >
                        {track.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 truncate text-[10.5px] text-white/48">
                        <span className="truncate">{track.artist}</span>
                        {track.isSavingLightRef && (
                          <span className="font-mono-tech shrink-0 border border-[#ebd07b]/40 px-1 text-[8.5px] text-[#ebd07b]">
                            REF SYNC
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono-tech text-[10px] text-white/45">
                      {fmtDuration(track.duration)}
                    </span>
                    {track.source !== 'builtin' && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveTrack(track.id);
                        }}
                        title="移出列表"
                        className="opacity-0 transition group-hover:opacity-100 text-white/40 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Cloud Music Account Section */}
        <div className="mt-6 border-t border-white/10 pt-4">
          <div className="mb-2.5 flex items-center justify-between">
            <div className="font-mono-tech flex items-center gap-1.5 text-[9.5px] tracking-[0.16em] text-white/50">
              <Cloud className="h-3.5 w-3.5 text-[#ebd07b]" />
              CLOUD ACCOUNT SYNC
            </div>
            <button
              onClick={onOpenAccountModal}
              className="text-[11px] text-[#ebd07b] hover:underline"
            >
              {activeSession ? '管理 / 切换账号' : '接入音乐账号'}
            </button>
          </div>

          {!activeSession ? (
            <div className="border border-white/10 bg-white/[0.02] p-3.5 text-center">
              <UserCircle2 className="mx-auto h-7 w-7 text-white/30" />
              <div className="mt-1.5 text-[12px] text-white/75">尚未连接音乐软件账号</div>
              <p className="mt-1 text-[10.5px] text-white/45">
                支持网易云音乐、QQ 音乐、Spotify 及自建 Navidrome/Subsonic
              </p>
              <button
                onClick={onOpenAccountModal}
                className="mt-3 border border-[#ebd07b]/50 bg-[#ebd07b]/12 px-3.5 py-1.5 text-[11.5px] font-medium text-[#ebd07b] hover:bg-[#ebd07b]/25"
              >
                打开音乐账号登录接口
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between border border-[#ebd07b]/30 bg-[#ebd07b]/8 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-semibold text-white">
                    {activeSession.nickname}
                  </div>
                  <div className="font-mono-tech text-[9.5px] text-[#ebd07b]/80">
                    {activeSession.platformName} · {activeSession.mode.toUpperCase()}
                  </div>
                </div>
                <span className="font-mono-tech rounded bg-black/40 px-1.5 py-0.5 text-[9px] text-white/60">
                  {activeSession.vipTag || 'CONNECTED'}
                </span>
              </div>

              {activeSession.platformId === 'netease' && activeSession.mode === 'live' && (
                <form onSubmit={handleCloudSearch} className="flex gap-1.5">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索网易云歌曲 / 歌手…"
                    className="flex-1 border border-white/15 bg-black/50 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-[#ebd07b]"
                  />
                  <button
                    type="submit"
                    className="border border-[#ebd07b]/50 bg-[#ebd07b]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#ebd07b] hover:bg-[#ebd07b]/25"
                  >
                    搜索
                  </button>
                </form>
              )}

              {cloudError && (
                <div className="border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {cloudError}
                </div>
              )}

              {loadingCloud ? (
                <div className="py-4 text-center text-[11px] text-white/45">
                  正在拉取云端歌单…
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {cloudPlaylists.map((pl) => (
                      <button
                        key={pl.id}
                        onClick={() => handleSelectCloudPlaylist(pl)}
                        className={`border px-2.5 py-1 text-[11px] transition ${
                          selectedPlaylist?.id === pl.id
                            ? 'border-[#ebd07b] bg-[#ebd07b]/15 text-[#ebd07b]'
                            : 'border-white/12 bg-white/[0.02] text-white/65 hover:text-white'
                        }`}
                      >
                        {pl.name}
                      </button>
                    ))}
                  </div>

                  {selectedPlaylist?.description && (
                    <div className="text-[10.5px] leading-relaxed text-white/45">
                      {selectedPlaylist.description}
                    </div>
                  )}

                  {selectedPlaylist && cloudTracks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onPlayCloudPlaylist(selectedPlaylist.name, cloudTracks, 0)}
                      className="flex w-full items-center justify-center gap-2 border border-[#ebd07b]/55 bg-[#ebd07b]/14 py-1.5 text-[11.5px] font-semibold text-[#ebd07b] transition hover:bg-[#ebd07b]/25"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      按此歌单顺序播放全部 ({cloudTracks.length} 首)
                    </button>
                  )}

                  <div className="space-y-1.5">
                    {cloudTracks.map((trk, trkIdx) => {
                      const isCurrent = trk.id === activeTrackId;
                      return (
                        <button
                          key={trk.id}
                          onClick={() => handleCloudTrackClick(trk, trkIdx)}
                          className={`flex w-full items-center justify-between border px-3 py-2 text-left transition ${
                            isCurrent
                              ? 'border-[#ebd07b]/65 bg-[#ebd07b]/14'
                              : 'border-white/8 bg-white/[0.025] hover:border-[#ebd07b]/50 hover:bg-[#ebd07b]/10'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <Music2 className="h-3.5 w-3.5 shrink-0 text-[#ebd07b]" />
                            <div className="min-w-0">
                              <div
                                className={`truncate text-[12px] ${
                                  isCurrent ? 'font-semibold text-[#ebd07b]' : 'text-white/90'
                                }`}
                              >
                                {trk.title}
                              </div>
                              <div className="truncate text-[10px] text-white/45">{trk.artist}</div>
                            </div>
                          </div>
                          <span className="font-mono-tech shrink-0 text-[9.5px] text-[#ebd07b]/80">
                            {isCurrent ? '播放中' : '播放'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
