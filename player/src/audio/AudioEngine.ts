import type { AudioAnalysisFrame, AudioTrack, StageModePreference } from '../types/audio';
import { wrapDesktopProxyUrl } from '../auth/adapters';
import {
  analyzeAudioBufferDeterministically,
  type AudioFeatureTrack,
} from './OfflineAudioAnalyzer';
import { LiveCurveFallback, PitchAndBeatAnalyzer } from './PitchAndBeatAnalyzer';
import { createSynthShowcaseUrl } from './synthShowcase';

export type RepeatMode = 'all' | 'one';

const PLAYBACK_STORAGE_KEY = 'saving_light_playback_state_v1';

interface PersistedTrackMeta {
  id: string;
  remoteId?: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  source: 'builtin' | 'cloud';
  platformId?: string;
  isSavingLightRef?: boolean;
  bpmHint?: number;
  keyHint?: string;
  coverAccent?: string;
}

interface PersistedPlaybackState {
  version: 1;
  savedAt: number;
  isCloudPlaylistMode: boolean;
  queueLabel: string;
  tracks: PersistedTrackMeta[];
  currentIndex: number;
  currentTrackId: string;
  currentTime: number;
  repeatMode: RepeatMode;
  volume: number;
  isMuted: boolean;
}

export interface AudioEngineOptions {
  disablePersistence?: boolean;
}

export interface AudioEngineSnapshot {
  tracks: AudioTrack[];
  currentTrack: AudioTrack | null;
  currentIndex: number;
  queueLabel: string;
  isCloudPlaylistMode: boolean;
  hasResumableSession: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  repeatMode: RepeatMode;
  errorMessage: string | null;
}

export class AudioEngine {
  private audioEl: HTMLAudioElement;
  private audioCtx: AudioContext | null = null;
  private decodeCtx: OfflineAudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private analyzer = new PitchAndBeatAnalyzer(4096);

  // Deterministic pre-analyzed acoustic feature cache keyed by track.id
  private featureCache = new Map<string, AudioFeatureTrack>();
  private decodeTokens = new Map<string, number>();
  private nextDecodeToken = 1;
  private selectionSeq = 0;
  private streamResolver: ((track: AudioTrack) => Promise<string>) | null = null;
  private retriedStreamUrlIds = new Set<string>();

  // Instant exact paused-seek clock mirror & deferred seek for freshly loaded remote streams
  private pausedTimeOverride: number | null = null;
  private pendingSeekAfterLoad: number | null = null;

  // Cross-restart playback progress persistence
  private disablePersistence: boolean;
  private hasResumableSession = false;
  private hasUserInteracted = false;
  private lastPersistMs = 0;
  private onFlushLifecycle: () => void;
  private onVisibilityFlush: () => void;

  private builtinTracks: AudioTrack[] = [];
  private tracks: AudioTrack[] = [];
  private queueLabel = '内置与本地曲库';
  private isCloudPlaylistMode = false;
  private currentIndex = 0;
  private repeatMode: RepeatMode = 'all';
  private volume = 0.85;
  private isMuted = false;
  private errorMessage: string | null = null;
  private listeners = new Set<(snap: AudioEngineSnapshot) => void>();

  constructor(options?: AudioEngineOptions) {
    this.disablePersistence = Boolean(options?.disablePersistence);
    this.audioEl = new Audio();
    this.audioEl.crossOrigin = 'anonymous';
    this.audioEl.preload = 'auto';

    const synthUrl = createSynthShowcaseUrl();
    this.builtinTracks = [
      {
        id: 'builtin-ridgeline-nocturne',
        title: 'Ridgeline Nocturne (全五段+尾声原创合成演示)',
        artist: 'Ridgeline Synth Engine',
        album: 'Offline 42s Full-Arc Demo',
        duration: 42.5,
        url: synthUrl,
        source: 'builtin',
        isSavingLightRef: false,
        bpmHint: 96.0,
        keyHint: 'D Minor',
        coverAccent: '#ebd07b',
      },
    ];
    this.tracks = [...this.builtinTracks];

    if (!this.disablePersistence) {
      this.restorePersistedState();
    }

    const activeTrack = this.tracks[this.currentIndex];
    if (activeTrack && activeTrack.source !== 'cloud' && activeTrack.url) {
      this.audioEl.src = activeTrack.url;
      // Pre-analyze builtin active track on startup
      void this.ensureTrackAnalyzed(activeTrack);
    }
    this.audioEl.volume = this.volume;
    this.audioEl.muted = this.isMuted;

    const applyPendingSeek = () => {
      if (this.pendingSeekAfterLoad === null || this.audioEl.readyState < 1) return;
      const target = this.pendingSeekAfterLoad;
      const dur =
        Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
          ? this.audioEl.duration
          : target + 1;
      const clamped = Math.max(0, Math.min(Math.max(0, dur - 0.5), target));
      this.pendingSeekAfterLoad = null;
      this.pausedTimeOverride = null;
      try {
        this.audioEl.currentTime = clamped;
      } catch {
        // ignore
      }
    };

    this.audioEl.addEventListener('play', () => {
      this.hasUserInteracted = true;
      if (this.pendingSeekAfterLoad !== null) {
        applyPendingSeek();
      } else if (this.pausedTimeOverride !== null) {
        if (this.audioEl.readyState >= 1) {
          try {
            this.audioEl.currentTime = this.pausedTimeOverride;
          } catch {
            // ignore
          }
          this.pausedTimeOverride = null;
        } else {
          this.pendingSeekAfterLoad = this.pausedTimeOverride;
        }
      }
      this.persistState(true);
      this.emit();
    });
    this.audioEl.addEventListener('pause', () => {
      if (this.hasUserInteracted) this.persistState(true);
      this.emit();
    });
    this.audioEl.addEventListener('loadedmetadata', () => {
      const t = this.tracks[this.currentIndex];
      if (t) {
        this.retriedStreamUrlIds.delete(t.id);
        if (Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
          t.duration = this.audioEl.duration;
        }
      }
      if (this.pendingSeekAfterLoad !== null) {
        applyPendingSeek();
      } else if (this.pausedTimeOverride !== null && this.audioEl.paused) {
        try {
          this.audioEl.currentTime = Math.max(
            0,
            Math.min(this.audioEl.duration || 14, this.pausedTimeOverride)
          );
        } catch {
          // ignore
        }
      }
      this.errorMessage = null;
      this.emit();
    });
    this.audioEl.addEventListener('canplay', () => {
      applyPendingSeek();
    });
    this.audioEl.addEventListener('ended', () => {
      if (this.repeatMode === 'one') {
        this.audioEl.currentTime = 0;
        void this.play();
      } else {
        this.next();
      }
    });
    this.audioEl.addEventListener('error', () => {
      if (!this.audioEl.getAttribute('src')) return;
      const t = this.tracks[this.currentIndex];
      // Auto-refresh expired cloud CDN stream URL once before reporting an error
      if (
        t &&
        t.source === 'cloud' &&
        t.remoteId &&
        this.streamResolver &&
        !this.retriedStreamUrlIds.has(t.id)
      ) {
        this.retriedStreamUrlIds.add(t.id);
        const resumeAt = this.pendingSeekAfterLoad ?? this.audioEl.currentTime ?? 0;
        t.url = '';
        t.requiresStreamResolve = true;
        this.selectTrack(this.currentIndex, true, 0, 1, resumeAt);
        return;
      }
      this.errorMessage = '该音轨音频源暂时无法加载（可能需先配置音乐服务接口或受跨域限制）';
      this.emit();
    });

    this.onFlushLifecycle = () => {
      this.persistState(true);
    };
    this.onVisibilityFlush = () => {
      if (document.visibilityState === 'hidden') {
        this.persistState(true);
      }
    };
    if (typeof window !== 'undefined' && !this.disablePersistence) {
      window.addEventListener('beforeunload', this.onFlushLifecycle);
      window.addEventListener('pagehide', this.onFlushLifecycle);
      document.addEventListener('visibilitychange', this.onVisibilityFlush);
    }
  }

  private restorePersistedState() {
    try {
      const raw = localStorage.getItem(PLAYBACK_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<PersistedPlaybackState>;
      if (!saved || saved.version !== 1 || !Array.isArray(saved.tracks) || saved.tracks.length === 0) {
        return;
      }

      if (typeof saved.volume === 'number' && Number.isFinite(saved.volume)) {
        this.volume = Math.max(0, Math.min(1, saved.volume));
      }
      if (typeof saved.isMuted === 'boolean') {
        this.isMuted = saved.isMuted;
      }
      if (saved.repeatMode === 'all' || saved.repeatMode === 'one') {
        this.repeatMode = saved.repeatMode;
      }

      const builtinById = new Map(this.builtinTracks.map((b) => [b.id, b]));
      const restoredTracks: AudioTrack[] = [];

      if (saved.isCloudPlaylistMode) {
        for (const meta of saved.tracks.slice(0, 200)) {
          if (meta && meta.source === 'cloud' && meta.id && meta.title) {
            restoredTracks.push({
              id: meta.id,
              remoteId: meta.remoteId,
              title: meta.title,
              artist: meta.artist || '未知艺人',
              album: meta.album,
              duration: typeof meta.duration === 'number' && meta.duration > 0 ? meta.duration : 0,
              url: '',
              source: 'cloud',
              platformId: meta.platformId,
              requiresStreamResolve: true,
              isSavingLightRef: false,
            });
          }
        }
        if (restoredTracks.length === 0) return;
        this.tracks = restoredTracks;
        this.isCloudPlaylistMode = true;
        this.queueLabel =
          typeof saved.queueLabel === 'string' && saved.queueLabel.trim()
            ? saved.queueLabel
            : '上次歌单';
      } else {
        restoredTracks.push(...this.builtinTracks);
        for (const meta of saved.tracks.slice(0, 200)) {
          if (!meta || !meta.id || builtinById.has(meta.id)) continue;
          if (meta.source === 'cloud' && meta.title) {
            restoredTracks.push({
              id: meta.id,
              remoteId: meta.remoteId,
              title: meta.title,
              artist: meta.artist || '未知艺人',
              album: meta.album,
              duration: typeof meta.duration === 'number' && meta.duration > 0 ? meta.duration : 0,
              url: '',
              source: 'cloud',
              platformId: meta.platformId,
              requiresStreamResolve: true,
              isSavingLightRef: false,
            });
          }
        }
        this.tracks = restoredTracks;
        this.isCloudPlaylistMode = false;
        this.queueLabel = '内置与本地曲库';
      }

      let idx = -1;
      if (typeof saved.currentTrackId === 'string') {
        idx = this.tracks.findIndex((t) => t.id === saved.currentTrackId);
      }
      if (idx < 0 && typeof saved.currentIndex === 'number' && Number.isFinite(saved.currentIndex)) {
        idx = Math.max(0, Math.min(this.tracks.length - 1, Math.floor(saved.currentIndex)));
      }
      if (idx < 0) idx = 0;

      this.currentIndex = idx;
      const active = this.tracks[idx];
      const rawTime =
        typeof saved.currentTime === 'number' && Number.isFinite(saved.currentTime)
          ? Math.max(0, saved.currentTime)
          : 0;
      const safeTime =
        active && active.duration > 3 && rawTime >= active.duration - 1.5 ? 0 : rawTime;

      this.pausedTimeOverride = safeTime;
      this.pendingSeekAfterLoad = safeTime > 0.2 ? safeTime : null;
      this.hasResumableSession = true;
    } catch {
      // Ignore malformed persistence payloads
    }
  }

  private persistState(force = false) {
    if (this.disablePersistence || !this.hasUserInteracted) return;
    const now = Date.now();
    if (!force && now - this.lastPersistMs < 1500) return;

    const current = this.tracks[this.currentIndex];
    if (!current || current.source === 'local') return;

    const serializableTracks: PersistedTrackMeta[] = [];
    for (const tr of this.tracks.slice(0, 200)) {
      if (tr.source === 'local') continue;
      serializableTracks.push({
        id: tr.id,
        remoteId: tr.remoteId,
        title: tr.title,
        artist: tr.artist,
        album: tr.album,
        duration: tr.duration,
        source: tr.source,
        platformId: tr.platformId,
        isSavingLightRef: tr.isSavingLightRef,
        bpmHint: tr.bpmHint,
        keyHint: tr.keyHint,
        coverAccent: tr.coverAccent,
      });
    }
    if (serializableTracks.length === 0) return;

    const persistedIndex = Math.max(
      0,
      serializableTracks.findIndex((t) => t.id === current.id)
    );
    const payload: PersistedPlaybackState = {
      version: 1,
      savedAt: now,
      isCloudPlaylistMode: this.isCloudPlaylistMode,
      queueLabel: this.queueLabel,
      tracks: serializableTracks,
      currentIndex: persistedIndex,
      currentTrackId: current.id,
      currentTime: this.getEffectiveTime(),
      repeatMode: this.repeatMode,
      volume: this.volume,
      isMuted: this.isMuted,
    };

    try {
      localStorage.setItem(PLAYBACK_STORAGE_KEY, JSON.stringify(payload));
      this.lastPersistMs = now;
      this.hasResumableSession = true;
    } catch {
      // Ignore storage quota errors
    }
  }

  private getDecodeContext(): BaseAudioContext {
    if (!this.decodeCtx) {
      const OfflineCtx =
        window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
          .webkitOfflineAudioContext;
      this.decodeCtx = new OfflineCtx(1, 1, 44100);
    }
    return this.decodeCtx;
  }

  private async ensureTrackAnalyzed(track: AudioTrack, rawBuffer?: ArrayBuffer): Promise<void> {
    if (!track.url || this.featureCache.has(track.id) || this.decodeTokens.has(track.id)) {
      return;
    }
    const token = this.nextDecodeToken++;
    this.decodeTokens.set(track.id, token);
    const isCancelled = () =>
      this.decodeTokens.get(track.id) !== token ||
      !this.tracks.some((item) => item.id === track.id);

    try {
      const fetchUrl =
        track.source === 'cloud' ? wrapDesktopProxyUrl(track.url) : track.url;
      const buf = rawBuffer ?? (await (await fetch(fetchUrl)).arrayBuffer());
      if (isCancelled()) return;
      const ft = await analyzeAudioBufferDeterministically(
        this.getDecodeContext(),
        buf,
        track.id,
        { bpmHint: track.bpmHint, isCancelled }
      );
      if (isCancelled()) return;
      this.featureCache.set(track.id, ft);
      if (ft.duration > 0) track.duration = ft.duration;
      this.emit();
    } catch {
      // Aborted stale decode or remote non-CORS audio URLs silently fall back to live AnalyserNode
    } finally {
      if (this.decodeTokens.get(track.id) === token) {
        this.decodeTokens.delete(track.id);
      }
    }
  }

  public getCurrentFeatureTrack(): AudioFeatureTrack | null {
    const t = this.tracks[this.currentIndex];
    if (!t) return null;
    return this.featureCache.get(t.id) ?? null;
  }

  public getLiveCurveFallback(): LiveCurveFallback {
    return this.analyzer.liveFallback;
  }

  private ensureWebAudioGraph() {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      return;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new Ctx();
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.62;

    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = this.isMuted ? 0 : this.volume;

    this.sourceNode = this.audioCtx.createMediaElementSource(this.audioEl);
    this.sourceNode.connect(this.analyser);
    this.analyser.connect(this.gainNode);
    this.gainNode.connect(this.audioCtx.destination);
  }

  public subscribe(fn: (snap: AudioEngineSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => this.listeners.delete(fn);
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  private getEffectiveTime(): number {
    if (this.pendingSeekAfterLoad !== null) {
      return this.pendingSeekAfterLoad;
    }
    const isPlaying = !this.audioEl.paused && !this.audioEl.ended;
    if (!isPlaying && this.pausedTimeOverride !== null) {
      return this.pausedTimeOverride;
    }
    return this.audioEl.currentTime || 0;
  }

  public setStreamResolver(resolver: (track: AudioTrack) => Promise<string>) {
    this.streamResolver = resolver;
  }

  public getSnapshot(): AudioEngineSnapshot {
    const currentTrack = this.tracks[this.currentIndex] ?? null;
    return {
      tracks: [...this.tracks],
      currentTrack,
      currentIndex: this.currentIndex,
      queueLabel: this.queueLabel,
      isCloudPlaylistMode: this.isCloudPlaylistMode,
      hasResumableSession: this.hasResumableSession,
      isPlaying: !this.audioEl.paused && !this.audioEl.ended,
      currentTime: this.getEffectiveTime(),
      duration:
        Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
          ? this.audioEl.duration
          : currentTrack?.duration ?? 14,
      volume: this.volume,
      isMuted: this.isMuted,
      repeatMode: this.repeatMode,
      errorMessage: this.errorMessage,
    };
  }

  /**
   * Resumes playback from the persisted track & timestamp (resolving fresh cloud stream URL if needed).
   */
  public async resumeLastSession() {
    this.hasUserInteracted = true;
    const resumeTime = this.getEffectiveTime();
    const current = this.tracks[this.currentIndex];
    if (
      current &&
      current.source === 'cloud' &&
      (!current.url || current.requiresStreamResolve) &&
      this.streamResolver
    ) {
      this.selectTrack(this.currentIndex, true, 0, 1, resumeTime);
      return;
    }
    if (resumeTime > 0.1 && this.audioEl.readyState < 1) {
      this.pendingSeekAfterLoad = resumeTime;
      this.pausedTimeOverride = resumeTime;
    }
    await this.play();
  }

  public async play() {
    this.ensureWebAudioGraph();
    this.hasUserInteracted = true;
    this.errorMessage = null;
    const current = this.tracks[this.currentIndex];
    if (
      current &&
      current.source === 'cloud' &&
      (!current.url || current.requiresStreamResolve) &&
      this.streamResolver
    ) {
      const targetTime = this.pendingSeekAfterLoad ?? this.pausedTimeOverride ?? 0;
      this.selectTrack(this.currentIndex, true, 0, 1, targetTime);
      return;
    }
    if (current) void this.ensureTrackAnalyzed(current);
    if (this.pendingSeekAfterLoad !== null) {
      if (this.audioEl.readyState >= 1) {
        const dur =
          Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
            ? this.audioEl.duration
            : this.pendingSeekAfterLoad + 1;
        const clamped = Math.max(0, Math.min(Math.max(0, dur - 0.5), this.pendingSeekAfterLoad));
        this.pendingSeekAfterLoad = null;
        this.pausedTimeOverride = null;
        try {
          this.audioEl.currentTime = clamped;
        } catch {
          // ignore
        }
      }
    } else if (this.pausedTimeOverride !== null) {
      if (this.audioEl.readyState >= 1) {
        try {
          this.audioEl.currentTime = this.pausedTimeOverride;
        } catch {
          // ignore
        }
        this.pausedTimeOverride = null;
      } else {
        this.pendingSeekAfterLoad = this.pausedTimeOverride;
      }
    }
    try {
      await this.audioEl.play();
      this.persistState(true);
      this.emit();
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : '浏览器阻止了自动播放，请再次点击播放';
      this.emit();
    }
  }

  public pause() {
    this.audioEl.pause();
    this.pausedTimeOverride = this.pendingSeekAfterLoad ?? this.audioEl.currentTime ?? this.pausedTimeOverride ?? 0;
    this.persistState(true);
    this.emit();
  }

  public async togglePlay() {
    if (this.audioEl.paused) {
      await this.play();
    } else {
      this.pause();
    }
  }

  public seek(seconds: number) {
    this.hasUserInteracted = true;
    const dur = this.getSnapshot().duration;
    const clamped = Math.max(0, Math.min(dur, seconds));
    if (this.audioEl.readyState < 1) {
      this.pendingSeekAfterLoad = clamped;
      this.pausedTimeOverride = clamped;
    } else {
      this.pendingSeekAfterLoad = null;
      if (this.audioEl.paused || this.audioEl.ended) {
        this.pausedTimeOverride = clamped;
      } else {
        this.pausedTimeOverride = null;
      }
      try {
        this.audioEl.currentTime = clamped;
      } catch {
        // Will sync on loadedmetadata or play
      }
    }
    this.persistState(true);
    this.emit();
  }

  public selectTrack(
    index: number,
    autoPlay = true,
    skipBudget = 0,
    skipDir: 1 | -1 = 1,
    initialSeekSec = 0
  ) {
    if (index < 0 || index >= this.tracks.length) return;
    this.hasUserInteracted = true;
    const seq = ++this.selectionSeq;
    this.currentIndex = index;
    const track = this.tracks[index];
    this.errorMessage = null;
    const safeSeek = Number.isFinite(initialSeekSec) && initialSeekSec > 0.1 ? initialSeekSec : 0;
    this.pendingSeekAfterLoad = safeSeek > 0 ? safeSeek : null;
    this.pausedTimeOverride = safeSeek > 0 ? safeSeek : autoPlay ? null : 0;
    this.analyzer.resetForTrack(track.id);

    const needsResolve =
      track.source === 'cloud' &&
      (!track.url || track.requiresStreamResolve) &&
      this.streamResolver !== null;

    if (needsResolve && this.streamResolver) {
      this.audioEl.pause();
      this.audioEl.removeAttribute('src');
      this.persistState(true);
      this.emit();

      void this.streamResolver(track)
        .then((rawUrl) => {
          if (this.selectionSeq !== seq) return;
          const proxied = wrapDesktopProxyUrl(rawUrl);
          track.url = proxied;
          track.requiresStreamResolve = false;
          this.audioEl.src = proxied;
          if (safeSeek <= 0) {
            this.audioEl.currentTime = 0;
          }
          void this.ensureTrackAnalyzed(track);
          this.emit();
          if (autoPlay) {
            void this.play();
          }
        })
        .catch((err) => {
          if (this.selectionSeq !== seq) return;
          this.pendingSeekAfterLoad = null;
          this.errorMessage =
            err instanceof Error ? `${track.title}：${err.message}` : `无法解析「${track.title}」音源`;
          this.emit();
          // Auto-skip copyright/VIP-locked track cleanly within the playlist (bounded guard)
          if (autoPlay && this.tracks.length > 1 && skipBudget < Math.min(5, this.tracks.length - 1)) {
            const nextIdx = (index + skipDir + this.tracks.length) % this.tracks.length;
            setTimeout(() => {
              if (this.selectionSeq === seq) {
                this.selectTrack(nextIdx, true, skipBudget + 1, skipDir, 0);
              }
            }, 650);
          }
        });
      return;
    }

    this.audioEl.src = track.url;
    if (safeSeek <= 0) {
      this.audioEl.currentTime = 0;
    }
    void this.ensureTrackAnalyzed(track);
    this.persistState(true);
    this.emit();
    if (autoPlay) {
      void this.play();
    }
  }

  /**
   * Switches the active playback queue strictly to the selected cloud playlist so
   * Next / Prev / auto-advance stay 100% inside this playlist instead of cycling local demos.
   */
  public playCloudPlaylist(playlistName: string, playlistTracks: AudioTrack[], startIndex = 0) {
    if (playlistTracks.length === 0) return;
    this.hasUserInteracted = true;
    const safeList: AudioTrack[] = playlistTracks.map((t) => ({
      ...t,
      url: t.url ? wrapDesktopProxyUrl(t.url) : '',
      isSavingLightRef: false,
    }));
    this.tracks = safeList;
    this.queueLabel = `歌单 · ${playlistName}`;
    this.isCloudPlaylistMode = true;
    this.repeatMode = 'all'; // Playlist sequential auto-advance
    const safeStart = Math.max(0, Math.min(safeList.length - 1, startIndex));
    this.selectTrack(safeStart, true);
  }

  public restoreBuiltinQueue(autoPlay = false) {
    this.hasUserInteracted = true;
    this.tracks = [...this.builtinTracks];
    this.queueLabel = '内置与本地曲库';
    this.isCloudPlaylistMode = false;
    this.repeatMode = 'all';
    this.selectTrack(0, autoPlay);
  }

  public next() {
    if (this.tracks.length === 0) return;
    this.selectTrack((this.currentIndex + 1) % this.tracks.length, true, 0, 1);
  }

  public prev() {
    if (this.tracks.length === 0) return;
    if (this.getEffectiveTime() > 3) {
      this.seek(0);
      return;
    }
    this.selectTrack((this.currentIndex - 1 + this.tracks.length) % this.tracks.length, true, 0, -1);
  }

  public setVolume(v: number) {
    this.volume = Math.max(0, Math.min(1, v));
    this.isMuted = this.volume === 0;
    this.audioEl.volume = this.volume;
    if (this.gainNode) {
      this.gainNode.gain.value = this.isMuted ? 0 : this.volume;
    }
    this.persistState(true);
    this.emit();
  }

  public toggleMute() {
    this.isMuted = !this.isMuted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.isMuted ? 0 : this.volume;
    }
    this.audioEl.muted = this.isMuted;
    this.persistState(true);
    this.emit();
  }

  public toggleRepeatMode() {
    this.repeatMode = this.repeatMode === 'one' ? 'all' : 'one';
    this.persistState(true);
    this.emit();
  }

  public addLocalFiles(files: FileList | File[], autoPlay = true): AudioTrack[] {
    const list = Array.from(files).filter(
      (f) =>
        /\.(mp3|wav|flac|ogg|m4a|aac|webm|opus|mp4)$/i.test(f.name) ||
        f.type.startsWith('audio/') ||
        f.type.startsWith('video/')
    );
    if (list.length === 0) return [];

    const added: AudioTrack[] = [];
    const firstNewIdx = this.tracks.length;
    for (const file of list) {
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const parts = cleanName.split(/\s*[-–—]\s*/);
      const artist = parts.length >= 2 ? parts[0].trim() : '本地音频文件';
      const title = parts.length >= 2 ? parts.slice(1).join(' - ').trim() : cleanName;
      const url = URL.createObjectURL(file);
      const track: AudioTrack = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        artist,
        album: 'Local Library',
        duration: 0,
        url,
        source: 'local',
        isSavingLightRef: false, // Strictly isolated from Saving Light reference preset!
      };
      this.tracks.push(track);
      added.push(track);
      void file.arrayBuffer().then((ab) => this.ensureTrackAnalyzed(track, ab));
    }
    this.selectTrack(firstNewIdx, autoPlay);
    return added;
  }

  public addOrPlayCloudTrack(track: AudioTrack, autoPlay = true) {
    const resolvedUrl = wrapDesktopProxyUrl(track.url);
    const safeTrack: AudioTrack = { ...track, url: resolvedUrl, isSavingLightRef: false };
    const existingIdx = this.tracks.findIndex((t) => t.id === safeTrack.id);
    if (existingIdx >= 0) {
      this.tracks[existingIdx] = safeTrack;
      this.selectTrack(existingIdx, autoPlay);
      return;
    }
    this.tracks.push(safeTrack);
    this.selectTrack(this.tracks.length - 1, autoPlay);
  }

  public removeTrack(id: string) {
    const idx = this.tracks.findIndex((t) => t.id === id);
    if (idx < 0 || this.tracks[idx].source === 'builtin') return;
    if (this.tracks[idx].source === 'local') {
      URL.revokeObjectURL(this.tracks[idx].url);
    }
    // Cancel any in-flight decode for this track
    this.decodeTokens.delete(id);
    this.featureCache.delete(id);
    this.tracks.splice(idx, 1);
    if (this.tracks.length === 0) {
      this.restoreBuiltinQueue(false);
      return;
    }
    if (this.currentIndex >= this.tracks.length) {
      this.currentIndex = Math.max(0, this.tracks.length - 1);
      this.selectTrack(this.currentIndex, false);
    } else if (idx === this.currentIndex) {
      this.selectTrack(this.currentIndex, false);
    } else if (idx < this.currentIndex) {
      this.currentIndex--;
    }
    this.persistState(true);
    this.emit();
  }

  public sampleFrame(dt: number, stagePref: StageModePreference): AudioAnalysisFrame {
    const currentTrack = this.tracks[this.currentIndex] ?? null;
    const featureTrack = this.getCurrentFeatureTrack();
    const isPlaying = !this.audioEl.paused && !this.audioEl.ended;
    if (isPlaying) {
      this.persistState(false);
    }
    const dur =
      Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
        ? this.audioEl.duration
        : featureTrack?.duration ?? currentTrack?.duration ?? 14;
    const sr = this.audioCtx?.sampleRate ?? 44100;
    return this.analyzer.analyze(
      featureTrack,
      this.analyser,
      sr,
      currentTrack,
      this.getEffectiveTime(),
      dur,
      isPlaying,
      dt,
      stagePref
    );
  }

  public dispose() {
    this.persistState(true);
    if (typeof window !== 'undefined' && !this.disablePersistence) {
      window.removeEventListener('beforeunload', this.onFlushLifecycle);
      window.removeEventListener('pagehide', this.onFlushLifecycle);
      document.removeEventListener('visibilitychange', this.onVisibilityFlush);
    }
    this.decodeTokens.clear();
    this.audioEl.pause();
    this.audioEl.src = '';
    for (const tr of [...this.tracks, ...this.builtinTracks]) {
      if (tr.source === 'local' || tr.id === 'builtin-ridgeline-nocturne') {
        URL.revokeObjectURL(tr.url);
      }
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
    }
  }
}
