import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Upload } from 'lucide-react';
import { AudioEngine, type AudioEngineSnapshot } from './audio/AudioEngine';
import { parseLrcLyrics } from './audio/lyrics';
import { NeteaseAdapter } from './auth/adapters';
import { musicAuthManager, type AuthManagerState } from './auth/AuthManager';
import type { CloudTrack } from './auth/types';
import { AccountLoginModal } from './components/AccountLoginModal';
import { EngineeringHUD } from './components/EngineeringHUD';
import { PlaylistDrawer } from './components/PlaylistDrawer';
import { TransportDock } from './components/TransportDock';
import type {
  AudioAnalysisFrame,
  LyricLine,
  PeakCallout3D,
  StageModePreference,
} from './types/audio';
import {
  RidgelineScene,
  type DebugLayerVisibility,
  type SceneDebugTelemetry,
} from './visualizer/RidgelineScene';
import { runInAppQaSuite } from './debug/qaSuite';

declare global {
  interface Window {
    __SAVING_LIGHT_DEBUG__?: {
      enterPlayer: () => void;
      seekTime: (seconds: number) => SceneDebugTelemetry | null;
      seekFrame: (frame30: number) => SceneDebugTelemetry | null;
      setStagePref: (pref: StageModePreference) => void;
      setHideControls: (hide: boolean) => void;
      setWireframe: (enabled: boolean) => void;
      setLayerVisibility: (partial: Partial<DebugLayerVisibility>) => void;
      selectTrack: (index: number, autoPlay?: boolean) => void;
      loadLocalFile: (name: string, bytes: Uint8Array, mimeType?: string) => void;
      setLyrics: (lines: LyricLine[]) => void;
      getTelemetry: () => {
        scene: SceneDebugTelemetry | null;
        frame: {
          currentTime: number;
          displayT: number;
          stageId: string;
          noteName: string;
          frequencyHz: number;
          chordName: string;
          pitchNorm: number;
          pitchConfidence: number;
          rmsDb: number;
          preGlow: number;
          listeningCardOpacity: number;
          listeningVisibleCount: number;
          kickActive: boolean;
          snareActive: boolean;
          subActive: boolean;
        };
        featureTrackReady: boolean;
        trackId: string | null;
      };
      getEngineSnapshot: () => AudioEngineSnapshot;
    };
  }
}

const DEBUG_PRIORITY_PRESETS = [
  { label: '0.80 (f24)', frame: 24 },
  { label: '0.87 (f26)', frame: 26 },
  { label: '6.00 (f180)', frame: 180 },
  { label: '6.30 (f189)', frame: 189 },
  { label: '7.67 (f230)', frame: 230 },
  { label: '8.07 (f242)', frame: 242 },
  { label: '9.40 (f282)', frame: 282 },
  { label: '11.53 (f346)', frame: 346 },
  { label: '12.43 (f373)', frame: 373 },
  { label: '13.97 (f419)', frame: 419 },
];

function fmtCoverTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function createInitialFrame(): AudioAnalysisFrame {
  return {
    currentTime: 0,
    duration: 14,
    displayT: 0,
    bpm: 95.7,
    barNumber: 1,
    beatInBar: 1,
    barFloat: '1.1',
    frameIndex: 0,
    noteName: 'D4',
    frequencyHz: 293.7,
    centsOffset: 0,
    pitchNorm: 0,
    pitchConfidence: 1,
    chordName: '—',
    actLabel: 'ACT I · ELECTRONIC PULSE',
    events: {
      kick: 0.08,
      snare: 0.12,
      hihat: 0.05,
      harmonicF0: 0.42,
      subImpact: 0.06,
    },
    dominantEvent: 'harmonicF0',
    kickPulse: 0,
    snarePulse: 0,
    subImpactPulse: 0,
    spectralBands: new Float32Array(28),
    spectralCentroidHz: 518,
    rmsDb: -24.0,
    energy: 0,
    stageId: 'S01_CAD',
    stageTitle: 'S01 // CAD OSCILLOSCOPE',
    ignitionTime: 0.5,
    preGlow: 0,
    cadOpacity: 1,
    ribbonSpread: 0,
    mountainBlend: 0,
    diveBlend: 0,
    seismicWeight: 1,
    valleyTextBar: 'BAR 03',
    valleyTextSub: 'D MINOR · Ib',
    listeningCardTitle: 'LISTEN // BAR 04 – 06',
    listeningCardVisible: false,
    listeningCardOpacity: 0,
    listeningItems: [],
    waveformEnergy: 0,
    isPlaying: false,
  };
}

export const App: React.FC = () => {
  const urlParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isDebugMode = urlParams?.get('debug') === '1';
  const initialDebugFrame = isDebugMode && urlParams?.has('frame') ? Number(urlParams.get('frame')) : null;
  const initialDebugClean = isDebugMode && urlParams?.get('clean') === '1';
  const initialRunQa = isDebugMode && urlParams?.get('qa') === '1';

  const mountRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const sceneRef = useRef<RidgelineScene | null>(null);
  const stagePrefRef = useRef<StageModePreference>('AUTO');
  const lastFrameRef = useRef<AudioAnalysisFrame>(createInitialFrame());
  const renderNonceRef = useRef(0);

  const [engineState, setEngineState] = useState<AudioEngineSnapshot>({
    tracks: [],
    currentTrack: null,
    currentIndex: 0,
    queueLabel: '内置与本地曲库',
    isCloudPlaylistMode: false,
    hasResumableSession: false,
    isPlaying: false,
    currentTime: 0,
    duration: 14,
    volume: 0.85,
    isMuted: false,
    repeatMode: 'all',
    errorMessage: null,
  });
  const [authState, setAuthState] = useState<AuthManagerState>(() =>
    musicAuthManager.getState()
  );
  const [hudFrame, setHudFrame] = useState<AudioAnalysisFrame>(createInitialFrame);
  const [peakCallouts, setPeakCallouts] = useState<PeakCallout3D[]>([]);
  const [stagePref, setStagePref] = useState<StageModePreference>('AUTO');
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [lyricsEnabled, setLyricsEnabled] = useState(true);
  const lyricsCacheRef = useRef<Map<string, LyricLine[]>>(new Map());

  const [accountOpen, setAccountOpen] = useState(false);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  // Debug UI states (active ONLY when ?debug=1)
  const [debugHideControls, setDebugHideControls] = useState(initialDebugClean);
  const [debugWireframe, setDebugWireframe] = useState(false);
  const [qaReportJson, setQaReportJson] = useState<string | null>(null);
  const [debugLayers, setDebugLayers] = useState<DebugLayerVisibility>({
    sky: true,
    cad: true,
    terrain: true,
    ribbons: true,
    laser: true,
    sparks: true,
  });
  const [debugTelemetry, setDebugTelemetry] = useState<SceneDebugTelemetry | null>(null);

  const coverRef = useRef(true);
  useEffect(() => {
    coverRef.current = !hasStartedOnce;
    renderNonceRef.current++;
  }, [hasStartedOnce]);
  const idleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    stagePrefRef.current = stagePref;
    renderNonceRef.current++;
  }, [stagePref]);

  // Mount AudioEngine, MusicAuthManager subscription, and Three.js RidgelineScene
  useEffect(() => {
    const engine = new AudioEngine({ disablePersistence: isDebugMode });
    engine.setStreamResolver((track) => musicAuthManager.resolveTrackStream(track as CloudTrack));
    engineRef.current = engine;
    const unsubEngine = engine.subscribe((snap) => {
      setEngineState(snap);
      if (snap.isPlaying) setHasStartedOnce(true);
      if (engine.getCurrentFeatureTrack()) {
        document.body.dataset.featureReady = 'true';
      } else {
        document.body.dataset.featureReady = 'false';
      }
      renderNonceRef.current++;
    });
    const unsubAuth = musicAuthManager.subscribe(setAuthState);

    let scene: RidgelineScene | null = null;
    if (mountRef.current) {
      scene = new RidgelineScene(mountRef.current);
      sceneRef.current = scene;
    }

    const renderNow = (dt = 1 / 60): SceneDebugTelemetry | null => {
      const frame = engine.sampleFrame(dt, stagePrefRef.current);
      lastFrameRef.current = frame;
      const snap = engine.getSnapshot();
      const featureTrack = engine.getCurrentFeatureTrack();
      const liveFallback = engine.getLiveCurveFallback();

      if (coverRef.current && !snap.isPlaying) {
        scene?.update(
          {
            ...frame,
            currentTime: 7.49,
            ignitionTime: 6.63,
            preGlow: 0,
            cadOpacity: 0,
            seismicWeight: 0,
            ribbonSpread: 1,
            mountainBlend: 1,
            diveBlend: 0,
            valleyTextBar: '',
            valleyTextSub: '',
          },
          dt,
          snap.currentTrack,
          featureTrack,
          true,
          liveFallback
        );
        return scene?.getDebugState().telemetry ?? null;
      }

      const callouts = scene
        ? scene.update(
            frame,
            dt,
            snap.currentTrack,
            featureTrack,
            stagePrefRef.current === 'AUTO',
            liveFallback
          )
        : [];
      const tel = scene?.getDebugState().telemetry ?? null;
      setHudFrame({
        ...frame,
        spectralBands: new Float32Array(frame.spectralBands),
      });
      setPeakCallouts(callouts);
      if (isDebugMode) {
        setDebugTelemetry(tel);
      }
      return tel;
    };

    if (isDebugMode) {
      window.__SAVING_LIGHT_DEBUG__ = {
        enterPlayer: () => {
          coverRef.current = false;
          setHasStartedOnce(true);
          renderNonceRef.current++;
          renderNow();
        },
        seekTime: (seconds: number) => {
          coverRef.current = false;
          setHasStartedOnce(true);
          engine.pause();
          engine.seek(seconds);
          renderNonceRef.current++;
          return renderNow();
        },
        seekFrame: (frame30: number) => {
          coverRef.current = false;
          setHasStartedOnce(true);
          engine.pause();
          engine.seek(frame30 / 30);
          renderNonceRef.current++;
          return renderNow();
        },
        setStagePref: (pref: StageModePreference) => {
          stagePrefRef.current = pref;
          setStagePref(pref);
          renderNonceRef.current++;
          renderNow();
        },
        setHideControls: (hide: boolean) => {
          setDebugHideControls(hide);
        },
        setWireframe: (enabled: boolean) => {
          setDebugWireframe(enabled);
          scene?.setDebugWireframe(enabled);
          renderNonceRef.current++;
          renderNow();
        },
        setLayerVisibility: (partial: Partial<DebugLayerVisibility>) => {
          scene?.setDebugLayerVisibility(partial);
          setDebugLayers((prev) => ({ ...prev, ...partial }));
          renderNonceRef.current++;
          renderNow();
        },
        selectTrack: (index: number, autoPlay = false) => {
          coverRef.current = false;
          setHasStartedOnce(true);
          engine.selectTrack(index, autoPlay);
          renderNonceRef.current++;
          renderNow();
        },
        loadLocalFile: (name: string, bytes: Uint8Array, mimeType = 'audio/wav') => {
          coverRef.current = false;
          setHasStartedOnce(true);
          const safeCopy = new Uint8Array(bytes.byteLength);
          safeCopy.set(bytes);
          const file = new File([safeCopy.buffer], name, { type: mimeType });
          engine.addLocalFiles([file], false);
          renderNonceRef.current++;
        },
        setLyrics: (lines: LyricLine[]) => {
          setLyrics(lines);
          setLyricsEnabled(true);
        },
        getTelemetry: () => {
          const f = lastFrameRef.current;
          const snap = engine.getSnapshot();
          const ft = engine.getCurrentFeatureTrack();
          return {
            scene: scene?.getDebugState().telemetry ?? null,
            frame: {
              currentTime: f.currentTime,
              displayT: f.displayT,
              stageId: f.stageId,
              noteName: f.noteName,
              frequencyHz: f.frequencyHz,
              chordName: f.chordName,
              pitchNorm: f.pitchNorm,
              pitchConfidence: f.pitchConfidence ?? 0,
              rmsDb: f.rmsDb,
              preGlow: f.preGlow ?? 0,
              listeningCardOpacity: f.listeningCardOpacity ?? 0,
              listeningVisibleCount: f.listeningItems.filter((it) => (it.opacity ?? 0) > 0.05).length,
              kickActive: f.kickPulse > 0.24 || f.events.kick > 0.55,
              snareActive: f.snarePulse > 0.22 || f.events.snare > 0.52,
              subActive: f.subImpactPulse > 0.24 || f.events.subImpact > 0.58,
            },
            featureTrackReady: Boolean(ft),
            trackId: snap.currentTrack?.id ?? null,
          };
        },
        getEngineSnapshot: () => engine.getSnapshot(),
      };

      if (initialDebugFrame !== null && Number.isFinite(initialDebugFrame)) {
        window.__SAVING_LIGHT_DEBUG__.seekFrame(initialDebugFrame);
      }
      if (urlParams?.get('lyrics') === 'demo') {
        setLyrics([
          { time: 1.0, text: '风掠过雪线尽头', translation: 'Wind sweeps past the edge of the snowline' },
          { time: 4.0, text: '回声在山谷间起伏', translation: 'Echoes rise and fall across the valley' },
          { time: 6.5, text: '微光点亮沉睡的群峰', translation: 'Faint light awakens the sleeping ridges' },
          { time: 8.8, text: '在黑夜尽头守望黎明', translation: 'Watching for dawn at the edge of night' },
          { time: 11.2, text: '让心跳与频率共振', translation: 'Let heartbeats resonate with the frequency' },
          { time: 13.0, text: '穿过云海奔赴远方', translation: 'Crossing the sea of clouds toward the horizon' },
        ]);
        setLyricsEnabled(true);
      }
      if (initialRunQa) {
        void runInAppQaSuite()
          .then((res) => setQaReportJson(JSON.stringify(res, null, 2)))
          .catch((err) => setQaReportJson(JSON.stringify({ error: String(err) })));
      }
    }

    let prevKey = '';
    const onResize = () => {
      prevKey = '';
      scene?.resize();
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let lastTs = performance.now();
    let hudSyncAccum = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const frame = engine.sampleFrame(dt, stagePrefRef.current);
      const snap = engine.getSnapshot();
      const featureTrack = engine.getCurrentFeatureTrack();
      const liveFallback = engine.getLiveCurveFallback();

      const key = [
        frame.currentTime.toFixed(5),
        snap.currentTrack?.id,
        stagePrefRef.current,
        coverRef.current,
        Boolean(featureTrack),
        renderNonceRef.current,
      ].join('/');

      if (!snap.isPlaying && key === prevKey) return;
      prevKey = key;
      lastFrameRef.current = frame;

      if (coverRef.current && !snap.isPlaying) {
        scene?.update(
          {
            ...frame,
            currentTime: 7.49,
            ignitionTime: 6.63,
            preGlow: 0,
            cadOpacity: 0,
            seismicWeight: 0,
            ribbonSpread: 1,
            mountainBlend: 1,
            diveBlend: 0,
            valleyTextBar: '',
            valleyTextSub: '',
          },
          dt,
          snap.currentTrack,
          featureTrack,
          true,
          liveFallback
        );
        return;
      }

      const callouts = scene
        ? scene.update(
            frame,
            dt,
            snap.currentTrack,
            featureTrack,
            stagePrefRef.current === 'AUTO',
            liveFallback
          )
        : [];

      // Keep HUD crisp & super-responsive (~32fps React commit while WebGL renders full 60fps+)
      hudSyncAccum += dt;
      if (!snap.isPlaying || hudSyncAccum >= 1 / 32) {
        hudSyncAccum = 0;
        setHudFrame({
          ...frame,
          spectralBands: new Float32Array(frame.spectralBands),
        });
        setPeakCallouts(callouts);
        if (isDebugMode) {
          setDebugTelemetry(scene?.getDebugState().telemetry ?? null);
        }
        setEngineState((prev) =>
          Math.abs(prev.currentTime - frame.currentTime) > 0.04
            ? { ...prev, currentTime: frame.currentTime, duration: frame.duration }
            : prev
        );
      }
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      if (isDebugMode) {
        delete window.__SAVING_LIGHT_DEBUG__;
      }
      unsubEngine();
      unsubAuth();
      scene?.dispose();
      engine.dispose();
    };
  }, [isDebugMode]);

  // Synced lyrics fetcher & cache for logged-in NetEase tracks
  const currentTrackId = engineState.currentTrack?.id;
  const currentTrackRemoteId = engineState.currentTrack?.remoteId;
  const currentTrackSource = engineState.currentTrack?.source;
  const currentTrackPlatform = engineState.currentTrack?.platformId;
  const neteaseSession = authState.sessions.netease;

  useEffect(() => {
    if (isDebugMode && urlParams?.get('lyrics') === 'demo') return;
    if (
      currentTrackSource !== 'cloud' ||
      currentTrackPlatform !== 'netease' ||
      !neteaseSession
    ) {
      setLyrics([]);
      return;
    }
    const songId =
      currentTrackRemoteId ||
      (currentTrackId?.startsWith('netease-') ? currentTrackId.slice('netease-'.length) : '');
    if (!songId) {
      setLyrics([]);
      return;
    }

    const cached = lyricsCacheRef.current.get(songId);
    if (cached) {
      setLyrics(cached);
      return;
    }

    const adapter = musicAuthManager.getAdapter('netease');
    if (!(adapter instanceof NeteaseAdapter)) {
      setLyrics([]);
      return;
    }

    let cancelled = false;
    setLyrics([]);
    void adapter
      .fetchLyrics(neteaseSession, songId)
      .then((res) => {
        if (cancelled) return;
        const parsed = res ? parseLrcLyrics(res.lrc, res.tlyric) : [];
        lyricsCacheRef.current.set(songId, parsed);
        setLyrics(parsed);
      })
      .catch(() => {
        if (!cancelled) setLyrics([]);
      });

    return () => {
      cancelled = true;
    };
  }, [currentTrackId, currentTrackRemoteId, currentTrackSource, currentTrackPlatform, neteaseSession]);

  // Auto-hide transport dock after 3.2s idle during playback for pure cinema framing
  const bumpActivity = useCallback(() => {
    setControlsVisible(true);
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      if (engineRef.current?.getSnapshot().isPlaying && !accountOpen && !playlistOpen) {
        setControlsVisible(false);
      }
    }, 3200);
  }, [accountOpen, playlistOpen]);

  useEffect(() => {
    if (!engineState.isPlaying || accountOpen || playlistOpen) {
      setControlsVisible(true);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    } else {
      bumpActivity();
    }
  }, [engineState.isPlaying, accountOpen, playlistOpen, bumpActivity]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      const engine = engineRef.current;
      if (!engine) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (coverRef.current) {
          setHasStartedOnce(true);
          if (engine.getSnapshot().hasResumableSession) {
            void engine.resumeLastSession();
          } else {
            engine.seek(0);
            void engine.play();
          }
        } else {
          void engine.togglePlay();
        }
        bumpActivity();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        engine.seek(engine.getSnapshot().currentTime + (isDebugMode && e.shiftKey ? 1 / 30 : 2.0));
        bumpActivity();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        engine.seek(engine.getSnapshot().currentTime - (isDebugMode && e.shiftKey ? 1 / 30 : 2.0));
        bumpActivity();
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        engine.setVolume(engine.getSnapshot().volume + 0.08);
        bumpActivity();
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        engine.setVolume(engine.getSnapshot().volume - 0.08);
        bumpActivity();
      } else if (e.key.toLowerCase() === 'm') {
        engine.toggleMute();
        bumpActivity();
      } else if (e.key.toLowerCase() === 'l') {
        setLyricsEnabled((prev) => !prev);
        bumpActivity();
      } else if (e.key.toLowerCase() === 'f') {
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen?.();
        } else {
          void document.exitFullscreen?.();
        }
      } else if (e.key === '0') {
        setStagePref('AUTO');
      } else if (e.key === '1') {
        setStagePref('S01_CAD');
      } else if (e.key === '2') {
        setStagePref('S02_RIBBON');
      } else if (e.key === '3') {
        setStagePref('S03_GLACIER');
      } else if (e.key === '4') {
        setStagePref('S04_DIVE');
      } else if (isDebugMode && e.key.toLowerCase() === 'h') {
        setDebugHideControls((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bumpActivity, isDebugMode]);

  const handlePrimaryStart = () => {
    setHasStartedOnce(true);
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.getSnapshot().hasResumableSession) {
      void engine.resumeLastSession();
    } else {
      engine.seek(0);
      void engine.play();
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      engineRef.current?.addLocalFiles(e.target.files);
      setHasStartedOnce(true);
      e.target.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      engineRef.current?.addLocalFiles(e.dataTransfer.files);
      setHasStartedOnce(true);
    }
  };

  const handlePlayCloudTrack = (track: CloudTrack) => {
    setHasStartedOnce(true);
    engineRef.current?.addOrPlayCloudTrack(track, true);
    setPlaylistOpen(false);
  };

  const handlePlayCloudPlaylist = (
    playlistName: string,
    playlistTracks: CloudTrack[],
    startIndex: number
  ) => {
    setHasStartedOnce(true);
    engineRef.current?.playCloudPlaylist(playlistName, playlistTracks, startIndex);
    setPlaylistOpen(false);
  };

  const handleRestoreBuiltinQueue = () => {
    engineRef.current?.restoreBuiltinQueue(true);
  };

  const toggleDebugLayer = (key: keyof DebugLayerVisibility) => {
    const next = !debugLayers[key];
    setDebugLayers((prev) => ({ ...prev, [key]: next }));
    sceneRef.current?.setDebugLayerVisibility({ [key]: next });
    renderNonceRef.current++;
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-[#06070a]"
      onMouseMove={bumpActivity}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden local audio picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,video/mp4,.mp3,.wav,.flac,.ogg,.m4a,.aac"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Fullscreen Three.js 5-Stage WebGL Canvas */}
      <div
        ref={mountRef}
        className="fixed inset-0 z-0 h-full w-full"
        onClick={() => {
          if (hasStartedOnce && !accountOpen && !playlistOpen) {
            bumpActivity();
          }
        }}
      />

      {/* Subtle cinematic edge vignette */}
      <div className="cinema-vignette pointer-events-none fixed inset-0 z-10" />

      {/* 100%-Locked Four-Corner Engineering HUD + Scrolling Lyrics + 3D Peak Callouts + LISTEN Card */}
      {hasStartedOnce && (
        <EngineeringHUD
          frame={hudFrame}
          callouts={peakCallouts}
          lyrics={lyrics}
          lyricsEnabled={lyricsEnabled}
          hideRightCard={playlistOpen}
          onSeekLyric={(sec) => {
            engineRef.current?.seek(sec);
            bumpActivity();
          }}
        />
      )}

      {!hasStartedOnce && (
        <div className="cover">
          <header>
            <svg viewBox="0 0 45 24" width="46" height="25" aria-hidden="true">
              <path
                d="M0 20H6L14 8L22 20H29L42 20M12 20L24 2L36 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              />
            </svg>
            RIDGELINE
          </header>
          <main>
            <div className="cover-kicker">01　/　音频可视化</div>
            <h1>Saving Light</h1>
            <div className="cover-actions">
              <button className="listen" onClick={handlePrimaryStart}>
                <Play size={15} fill="currentColor" />
                {engineState.hasResumableSession ? '继续聆听' : '播放示例'}
              </button>
              <button onClick={() => fileInputRef.current?.click()}>
                <Upload size={16} />
                导入音乐
              </button>
            </div>
          </main>
          <footer>
            {engineState.hasResumableSession && engineState.currentTrack ? (
              <>
                上次进度：{engineState.currentTrack.title}
                <span>
                  {fmtCoverTime(engineState.currentTime)}
                  {engineState.isCloudPlaylistMode ? ` · ${engineState.queueLabel}` : ''}
                </span>
              </>
            ) : (
              <>
                拖入本地音频即可播放 <span>MP3　 WAV　 FLAC　 M4A</span>
              </>
            )}
          </footer>
        </div>
      )}

      {/* Optional ?debug=1 Verification Strip (NEVER rendered in normal mode) */}
      {isDebugMode && !debugHideControls && (
        <div className="font-mono-tech fixed left-1/2 top-2 z-40 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center gap-1.5 border border-[#ebd07b]/50 bg-[#070b12]/90 px-2.5 py-1.5 text-[10px] text-white/85 backdrop-blur-md">
          <span className="font-bold text-[#ebd07b]">DEBUG</span>
          <button
            onClick={() => window.__SAVING_LIGHT_DEBUG__?.seekFrame(Math.max(0, (debugTelemetry?.frame30 ?? 0) - 1))}
            className="border border-white/20 px-1.5 py-0.5 hover:border-[#ebd07b]"
          >
            -1f
          </button>
          <span className="min-w-[110px] text-center text-[#ebd07b]">
            f{String(debugTelemetry?.frame30 ?? 0).padStart(3, '0')} · {(debugTelemetry?.clipTime ?? 0).toFixed(3)}s
          </span>
          <button
            onClick={() => window.__SAVING_LIGHT_DEBUG__?.seekFrame((debugTelemetry?.frame30 ?? 0) + 1)}
            className="border border-white/20 px-1.5 py-0.5 hover:border-[#ebd07b]"
          >
            +1f
          </button>
          <span className="text-white/40">|</span>
          <span>
            DOT ({debugTelemetry?.headScreenPct[0].toFixed(1) ?? '--'}%,{' '}
            {debugTelemetry?.headScreenPct[1].toFixed(1) ?? '--'}%)
          </span>
          <span>FIT max:{debugTelemetry?.ridgeFitMaxPx.toFixed(2) ?? '--'}px</span>
          <span>SPK:{debugTelemetry?.activeSparkCount ?? 0}</span>
          <span className="text-white/40">|</span>
          <button
            onClick={() => window.__SAVING_LIGHT_DEBUG__?.setWireframe(!debugWireframe)}
            className={`border px-1.5 py-0.5 ${debugWireframe ? 'border-[#ebd07b] bg-[#ebd07b]/20 text-[#ebd07b]' : 'border-white/20'}`}
          >
            WIRE
          </button>
          {(['terrain', 'ribbons', 'cad', 'laser', 'sparks'] as const).map((lk) => (
            <button
              key={lk}
              onClick={() => toggleDebugLayer(lk)}
              className={`border px-1 py-0.5 uppercase ${debugLayers[lk] ? 'border-emerald-400/50 text-emerald-300' : 'border-white/15 text-white/35'}`}
            >
              {lk.slice(0, 3)}
            </button>
          ))}
          <button
            onClick={() => setDebugHideControls(true)}
            className="border border-[#ebd07b]/50 bg-[#ebd07b]/15 px-1.5 py-0.5 text-[#ebd07b]"
            title="Shortcut: H"
          >
            HIDE UI (H)
          </button>
          <button
            onClick={() => {
              setQaReportJson('RUNNING...');
              void runInAppQaSuite()
                .then((res) => setQaReportJson(JSON.stringify(res, null, 2)))
                .catch((err) => setQaReportJson(JSON.stringify({ error: String(err) })));
            }}
            className="border border-sky-400/50 bg-sky-500/15 px-1.5 py-0.5 text-sky-300"
          >
            RUN QA
          </button>
          <div className="flex w-full flex-wrap gap-1 border-t border-white/10 pt-1">
            {DEBUG_PRIORITY_PRESETS.map((p) => (
              <button
                key={p.frame}
                onClick={() => window.__SAVING_LIGHT_DEBUG__?.seekFrame(p.frame)}
                className="border border-white/15 bg-white/5 px-1.5 py-0.5 text-[9.5px] hover:border-[#ebd07b] hover:text-[#ebd07b]"
              >
                {p.label}
              </button>
            ))}
          </div>
          {qaReportJson && (
            <pre
              id="qa-json"
              className="cad-scroll mt-1 max-h-[45vh] w-full overflow-auto border border-white/15 bg-black/90 p-2 text-[9px] leading-tight text-emerald-200 select-text"
            >
              {qaReportJson}
            </pre>
          )}
        </div>
      )}

      {/* Auto-Hiding Top Utility Pills & Bottom Transport Dock */}
      <TransportDock
        visible={controlsVisible && hasStartedOnce && !debugHideControls}
        engineState={engineState}
        authState={authState}
        stagePref={stagePref}
        lyricsEnabled={lyricsEnabled}
        hasLyrics={lyrics.length > 0}
        onTogglePlay={() => {
          setHasStartedOnce(true);
          void engineRef.current?.togglePlay();
        }}
        onPrev={() => engineRef.current?.prev()}
        onNext={() => engineRef.current?.next()}
        onSeek={(sec) => engineRef.current?.seek(sec)}
        onVolumeChange={(v) => engineRef.current?.setVolume(v)}
        onToggleMute={() => engineRef.current?.toggleMute()}
        onToggleRepeat={() => engineRef.current?.toggleRepeatMode()}
        onToggleLyrics={() => setLyricsEnabled((prev) => !prev)}
        onStagePrefChange={setStagePref}
        onImportFiles={() => fileInputRef.current?.click()}
        onOpenPlaylist={() => setPlaylistOpen(true)}
        onOpenAccount={() => setAccountOpen(true)}
        onToggleFullscreen={() => {
          if (!document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.();
          } else {
            void document.exitFullscreen?.();
          }
        }}
      />

      {/* Slide-out Playlist & Cloud Account Sync Drawer */}
      <PlaylistDrawer
        open={playlistOpen}
        tracks={engineState.tracks}
        currentIndex={engineState.currentIndex}
        queueLabel={engineState.queueLabel}
        isCloudPlaylistMode={engineState.isCloudPlaylistMode}
        isPlaying={engineState.isPlaying}
        authState={authState}
        onClose={() => setPlaylistOpen(false)}
        onSelectTrack={(idx) => {
          setHasStartedOnce(true);
          engineRef.current?.selectTrack(idx, true);
        }}
        onRemoveTrack={(id) => engineRef.current?.removeTrack(id)}
        onRestoreBuiltinQueue={handleRestoreBuiltinQueue}
        onImportFiles={() => fileInputRef.current?.click()}
        onPlayCloudTrack={handlePlayCloudTrack}
        onPlayCloudPlaylist={handlePlayCloudPlaylist}
        onOpenAccountModal={() => {
          setPlaylistOpen(false);
          setAccountOpen(true);
        }}
      />

      {/* Pluggable Music Software Account Login Interface Modal */}
      <AccountLoginModal
        open={accountOpen}
        authState={authState}
        onClose={() => setAccountOpen(false)}
        onLoggedIn={() => {
          // Keep modal open briefly or let user see confirmation
        }}
      />

      {/* Drag & Drop Audio File Overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-[#ebd07b] bg-[#060910]/85 backdrop-blur-md">
          <div className="text-center">
            <Upload className="mx-auto h-10 w-10 text-[#ebd07b]" />
            <div className="mt-3 text-[18px] font-bold tracking-wider text-white">
              松开鼠标，立即载入声画引擎播放
            </div>
            <div className="font-mono-tech mt-1 text-[11px] text-[#ebd07b]/80">
              MP3 · FLAC · WAV · M4A · OGG · MP4
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
