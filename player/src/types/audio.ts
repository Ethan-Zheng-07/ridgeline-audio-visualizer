export type VisualStageId = 'S00_SEED' | 'S01_CAD' | 'S02_RIBBON' | 'S03_GLACIER' | 'S04_DIVE';

export type StageModePreference = 'AUTO' | 'S01_CAD' | 'S02_RIBBON' | 'S03_GLACIER' | 'S04_DIVE';

export type TrackSourceType = 'builtin' | 'local' | 'cloud';

export interface AudioTrack {
  id: string;
  remoteId?: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  url: string;
  source: TrackSourceType;
  platformId?: string;
  requiresStreamResolve?: boolean;
  isSavingLightRef?: boolean;
  bpmHint?: number;
  keyHint?: string;
  coverAccent?: string;
}

export interface LyricLine {
  time: number;
  text: string;
  translation?: string;
}

export interface ListeningCardItem {
  id: string;
  headline: string;
  subline: string;
  appearAt: number;
  visible: boolean;
  opacity?: number; // Audio-time deterministic 0..1 opacity for instant paused-seek accuracy
}

export interface PeakCallout3D {
  id: string;
  note: string;
  hzText: string;
  worldX: number;
  worldY: number;
  worldZ: number;
  screenX: number;
  screenY: number;
  opacity: number;
  align: 'left' | 'right';
}

export interface AudioAnalysisFrame {
  // Timing & musical grid
  currentTime: number;
  duration: number;
  displayT: number;
  bpm: number;
  barNumber: number;
  beatInBar: number;
  barFloat: string;
  frameIndex: number;

  // Pitch & harmony
  noteName: string; // e.g. "D4", "A5", or "--" when silent/low-confidence
  frequencyHz: number;
  centsOffset: number;
  pitchNorm: number; // Signed musical elevation relative to baseline (typically [-0.2, 1.0])
  pitchConfidence?: number; // 0..1 confidence for generic songs
  chordName: string;
  actLabel: string;

  // 5-band event classifier probabilities (0..1)
  events: {
    kick: number;
    snare: number;
    hihat: number;
    harmonicF0: number;
    subImpact: number;
  };
  dominantEvent: 'kick' | 'snare' | 'hihat' | 'harmonicF0' | 'subImpact';

  // Impact impulse triggers (0..1)
  kickPulse: number;
  snarePulse: number;
  subImpactPulse: number;

  // Spectral telemetry
  spectralBands: Float32Array;
  spectralCentroidHz: number;
  rmsDb: number;
  energy: number;

  // 5-stage visual choreography parameters
  stageId: VisualStageId;
  stageTitle: string;
  ignitionTime: number; // seconds since main vertical-beam impact (t=0.8667 for ref)
  preGlow: number;      // 0..1 pre-ignition local grid & HUD reveal (frame 24..25)
  cadOpacity: number;
  ribbonSpread: number;
  mountainBlend: number;
  diveBlend: number;
  seismicWeight: number;
  valleyTextBar: string;
  valleyTextSub: string;

  // Listening card state
  listeningCardTitle: string;
  listeningCardVisible: boolean;
  listeningCardOpacity?: number;
  listeningItems: ListeningCardItem[];

  waveformEnergy: number;
  isPlaying: boolean;
}
