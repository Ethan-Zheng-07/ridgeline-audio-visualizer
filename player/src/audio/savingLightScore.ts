import type { ListeningCardItem, VisualStageId } from '../types/audio';

/**
 * Decoupled 5-Track Reference Specification for 《Saving Light》 (3.0s ~ 17.0s)
 * Clip clock t = frame / 30 (frame 0..419 => t = 0..13.9667s; source_s = t + 3.0).
 *
 * Track separation guarantees:
 *  - Editing HUD note strings (`displayEvents`) never shifts mountain/curve geometry.
 *  - Adjusting macro camera (`cameraKeys`) never alters pitch curves or HUD notes.
 *  - Sparks & ignition transients (`impactEvents`) evaluate purely by event age (t - ev.t).
 */

export const SAVING_LIGHT_BPM = 95.7;
export const SAVING_LIGHT_PREGLOW_T = 0.7995;    // Frame 24 (0.800s): HUD + seed + local grid patch
export const SAVING_LIGHT_IGNITION_T = 0.8662;   // Frame 26 (0.8667s): vertical beam + recoil + shockwave
export const SAVING_LIGHT_CLIP_END_T = 13.9667;  // Frame 419: hold last valid state past MP3 padding

// ============================================================================
// 1. HEIGHT TRACK (Signed curve elevation relative to D4 baseline = 0.0)
// ============================================================================
export interface HeightKey {
  t: number;
  h: number; // D4 ≈ 0.00, A4 ≈ 0.28, D5 ≈ 0.53, E5 ≈ 0.68, F5 ≈ 0.74, G5 ≈ 0.85, A5 ≈ 0.92; dips < 0 allowed
  tangent?: number;
}

export const SAVING_LIGHT_HEIGHT_KEYS: readonly HeightKey[] = [
  { t: 0.00, h: 0.00 },
  { t: 0.86, h: 0.00 },
  { t: 0.91, h: 0.14 },
  { t: 1.16, h: 0.04 },
  { t: 1.50, h: 0.02 },
  { t: 1.78, h: 0.01 },
  { t: 1.97, h: 0.53 }, // D5 narrow crest
  { t: 2.22, h: 0.05 },
  { t: 2.88, h: 0.04 },
  { t: 3.18, h: 0.09 },
  { t: 3.30, h: 0.08 },
  { t: 3.49, h: 0.72 }, // A5 Stage-2 launch crest
  { t: 3.68, h: 0.24 },
  { t: 3.86, h: 0.00 },
  { t: 4.42, h: 0.02 },
  { t: 4.68, h: 0.68 }, // E5 wave crest
  { t: 4.80, h: 0.44 },
  { t: 5.05, h: 0.02 },
  { t: 5.23, h: -0.10 }, // Frame 157 momentary bottom graze (y≈95.5%)
  { t: 5.46, h: 0.00 },
  { t: 5.60, h: 0.28 }, // F5 climb
  { t: 5.71, h: 0.60 },
  { t: 5.81, h: 0.78 }, // G5 summit
  { t: 5.92, h: 0.29 },
  { t: 6.08, h: 0.22 }, // A4 shoulder as dark peak rises underneath
  { t: 6.30, h: -0.17 }, // Frame 189 momentary deep trough dip (y≈97.8%)
  { t: 6.44, h: -0.07 },
  { t: 6.68, h: 0.00 },
  { t: 7.65, h: 0.00 },
  { t: 8.07, h: 0.02 }, // Protected anchor f242
  { t: 9.40, h: 0.00 },
  { t: 9.80, h: 0.06 }, // Subtle E4 inflection
  { t: 10.12, h: 0.02 },
  { t: 10.45, h: 0.06 },
  { t: 10.60, h: 0.44 }, // A4 steep climb start
  { t: 10.70, h: 0.87 }, // G5 fast rise (matches f321 y≈35.5%)
  { t: 10.81, h: 0.90 }, // G5 peak (f324 y≈32.0%)
  { t: 10.99, h: 0.80 }, // F5 high shoulder (f330)
  { t: 11.10, h: 0.55 }, // E5 descent start (f333)
  { t: 11.21, h: 0.22 }, // E5 plunge (f336)
  { t: 11.35, h: 0.06 },
  { t: 11.53, h: 0.00 }, // f346 valley trough (y≈85.0%)
  { t: 11.72, h: 0.00 }, // D4 trough floor
  { t: 11.83, h: 0.17 },
  { t: 11.92, h: 0.42 }, // A4 ascent
  { t: 12.03, h: 0.53 }, // f361 (y≈35.3%)
  { t: 12.12, h: 0.94 }, // f363 A5 summit near top edge
  { t: 12.23, h: 0.48 }, // f367 rapid drop (y≈38.1%)
  { t: 12.31, h: 0.18 }, // f369 (y≈56.8%)
  { t: 12.43, h: 0.05 }, // f373 low re-emergence (y≈60.9%)
  { t: 12.60, h: 0.06 },
  { t: 12.78, h: 0.14 }, // Stay low cleanly through f384 (12.80s)
  { t: 12.92, h: 0.80 }, // f387 F5 cliff ascent
  { t: 13.12, h: 0.32 }, // f394 descent
  { t: 13.35, h: 0.34 },
  { t: 13.56, h: 0.59 }, // f405-408 A4 upper arch (y≈37–38%)
  { t: 13.70, h: 0.20 }, // f411 brief dip (y≈54.7%)
  { t: 13.84, h: 0.62 }, // f415 D5 launch (y≈32.7%)
  { t: 13.97, h: 0.78 }, // f419 final climb — never returns to D4!
  // Natural continuation past clip end ONLY for terrain lookahead (prevents flat mesa artifact at f415-419)
  { t: 14.08, h: 0.86 },
  { t: 14.28, h: 0.34 },
  { t: 14.56, h: 0.04 },
  { t: 15.10, h: 0.00 },
];

// ============================================================================
// 2. HUD DISPLAY TRACK (Step-switched note / Hz / chord verified vs f_024..f_419)
// ============================================================================
export interface DisplayEvent {
  t: number;
  note: string;
  hz: number; // Matches video 440*2^((midi-69)/12) rounded to 0.1 Hz
  chord: string;
}

export const SAVING_LIGHT_DISPLAY_EVENTS: readonly DisplayEvent[] = [
  { t: 0.00, note: 'D4', hz: 293.7, chord: '—' },
  { t: 0.866, note: 'D4', hz: 293.7, chord: 'Dm' },
  { t: 1.92, note: 'D5', hz: 587.3, chord: 'Dm' },
  { t: 2.15, note: 'D4', hz: 293.7, chord: 'Dm' },
  { t: 3.15, note: 'D4', hz: 293.7, chord: 'Cm' },
  { t: 3.42, note: 'A5', hz: 880.0, chord: 'Cm' },
  { t: 3.70, note: 'A4', hz: 440.0, chord: 'Cm' },
  { t: 3.95, note: 'D4', hz: 293.7, chord: 'C' },
  { t: 4.63, note: 'E5', hz: 659.3, chord: 'C' },
  { t: 5.53, note: 'F5', hz: 698.5, chord: 'C' },
  { t: 5.75, note: 'G5', hz: 784.0, chord: 'C' },
  { t: 5.96, note: 'A4', hz: 440.0, chord: 'A#' },
  { t: 6.55, note: 'D4', hz: 293.7, chord: 'A#' },
  { t: 9.74, note: 'E4', hz: 329.6, chord: 'C' },
  { t: 10.06, note: 'D4', hz: 293.7, chord: 'C' },
  { t: 10.54, note: 'A4', hz: 440.0, chord: 'C' },  // f318: A4 440.0 Hz
  { t: 10.67, note: 'G5', hz: 784.0, chord: 'C' },  // f321-324: G5 784.0 Hz
  { t: 10.96, note: 'F5', hz: 698.5, chord: 'Dm' }, // f330: F5 698.5 Hz
  { t: 11.07, note: 'E5', hz: 659.3, chord: 'Dm' }, // f333-345: E5 659.3 Hz
  { t: 11.52, note: 'D4', hz: 293.7, chord: 'Dm' }, // f346-354: D4 293.7 Hz
  { t: 11.87, note: 'A4', hz: 440.0, chord: 'Dm' }, // f357-361: A4 440.0 Hz
  { t: 12.06, note: 'A5', hz: 880.0, chord: 'Dm' }, // f363-366: A5 880.0 Hz
  { t: 12.27, note: 'D4', hz: 293.7, chord: 'Dm' }, // f369-384: D4 293.7 Hz
  { t: 12.86, note: 'F5', hz: 698.5, chord: 'Dm' }, // f387-402: F5 698.5 Hz
  { t: 13.45, note: 'A4', hz: 440.0, chord: 'Cm' }, // f405-414: A4 440.0 Hz
  { t: 13.84, note: 'D5', hz: 587.3, chord: 'Cm' }, // f417-419: D5 587.3 Hz
];

// ============================================================================
// 3. IMPACT & SPARK EVENT TRACK (Pure event-age physics, framerate-independent)
// ============================================================================
export interface ImpactEvent {
  id: number;
  t: number;
  intensity: number;
  type: 'preglow' | 'ignition' | 'kick' | 'snare' | 'crest' | 'dive';
}

export const SAVING_LIGHT_IMPACT_EVENTS: readonly ImpactEvent[] = [
  { id: 1, t: 0.800, intensity: 0.45, type: 'preglow' },
  { id: 2, t: 0.867, intensity: 1.00, type: 'ignition' },
  { id: 3, t: 1.494, intensity: 0.55, type: 'kick' },
  { id: 4, t: 1.970, intensity: 0.72, type: 'crest' },
  { id: 5, t: 2.121, intensity: 0.62, type: 'snare' },
  { id: 6, t: 2.748, intensity: 0.55, type: 'kick' },
  { id: 7, t: 3.375, intensity: 0.60, type: 'snare' },
  { id: 8, t: 3.490, intensity: 0.92, type: 'crest' },
  { id: 9, t: 3.680, intensity: 0.65, type: 'dive' },
  { id: 10, t: 4.002, intensity: 0.58, type: 'kick' },
  { id: 11, t: 4.680, intensity: 0.88, type: 'crest' },
  { id: 12, t: 4.860, intensity: 0.70, type: 'dive' },
  { id: 13, t: 5.256, intensity: 0.52, type: 'kick' },
  { id: 14, t: 5.650, intensity: 0.65, type: 'crest' },
  { id: 15, t: 5.810, intensity: 0.94, type: 'crest' },
  { id: 16, t: 5.950, intensity: 0.78, type: 'dive' },
  { id: 17, t: 6.260, intensity: 0.68, type: 'dive' },
  { id: 18, t: 7.136, intensity: 0.36, type: 'kick' },
  { id: 19, t: 8.060, intensity: 0.34, type: 'snare' },
  { id: 20, t: 9.017, intensity: 0.36, type: 'kick' },
  { id: 21, t: 10.620, intensity: 0.78, type: 'crest' },
  { id: 22, t: 10.810, intensity: 0.95, type: 'crest' },
  { id: 23, t: 11.120, intensity: 0.84, type: 'dive' },
  { id: 24, t: 11.500, intensity: 0.62, type: 'snare' },
  { id: 25, t: 11.950, intensity: 0.75, type: 'crest' },
  { id: 26, t: 12.120, intensity: 1.00, type: 'crest' },
  { id: 27, t: 12.260, intensity: 0.86, type: 'dive' },
  { id: 28, t: 12.480, intensity: 0.54, type: 'kick' },
  { id: 29, t: 12.920, intensity: 0.92, type: 'crest' },
  { id: 30, t: 13.100, intensity: 0.78, type: 'dive' },
  { id: 31, t: 13.550, intensity: 0.74, type: 'crest' },
  { id: 32, t: 13.840, intensity: 0.88, type: 'crest' },
];

// ============================================================================
// 4. CAMERA TRACK (Sparse phrase-level shared-tangent Hermite macro composition)
// ============================================================================
export interface ScalarKey {
  t: number;
  v: number;
}

export const SAVING_LIGHT_CAMERA_KEYS = {
  yaw: [
    { t: 0.00, v: 0.0 },
    { t: 3.20, v: 0.0 },
    { t: 4.80, v: -0.085 },
    { t: 5.87, v: -0.085 },
    { t: 7.64, v: 0.725 },
    { t: 10.45, v: 0.725 },
    { t: 12.35, v: 0.135 },
    { t: 14.00, v: 0.135 },
  ] as readonly ScalarKey[],
  pitch: [
    { t: 0.00, v: 0.0 },
    { t: 3.20, v: 0.0 },
    { t: 4.80, v: 0.135 },
    { t: 5.87, v: 0.135 },
    { t: 7.64, v: 0.380 },
    { t: 10.45, v: 0.380 },
    { t: 12.35, v: 0.176 },
    { t: 14.00, v: 0.176 },
  ] as readonly ScalarKey[],
  dist: [
    { t: 0.00, v: 10.55 },
    { t: 3.20, v: 10.55 },
    { t: 4.80, v: 7.90 },
    { t: 5.87, v: 7.90 },
    { t: 7.64, v: 8.68 },
    { t: 10.45, v: 8.68 },
    { t: 12.25, v: 6.40 },
    { t: 13.85, v: 9.45 },
    { t: 14.00, v: 9.50 },
  ] as readonly ScalarKey[],
  // Horizontal framing: holds x≈0.654 across valley & G5 climb, sweeps left 0.65→0.30 across 11.1–12.1s,
  // subtly rebounds right to 0.335 around 12.6s, then pushes cleanly left to 0.27 at 13.97s.
  anchorX: [
    { t: 0.00, v: 0.500 },
    { t: 0.86, v: 0.500 },
    { t: 2.20, v: 0.592 },
    { t: 3.45, v: 0.640 },
    { t: 4.70, v: 0.625 },
    { t: 5.40, v: 0.690 },
    { t: 6.00, v: 0.690 },
    { t: 6.95, v: 0.654 },
    { t: 10.45, v: 0.653 },
    { t: 11.08, v: 0.646 },
    { t: 11.53, v: 0.525 },
    { t: 11.80, v: 0.395 },
    { t: 12.06, v: 0.302 },
    { t: 12.23, v: 0.298 },
    { t: 12.58, v: 0.335 },
    { t: 13.45, v: 0.330 },
    { t: 13.85, v: 0.280 },
    { t: 14.00, v: 0.268 },
  ] as readonly ScalarKey[],
  // Vertical baseline anchor: smooth crane rise in S02->S03, delayed lift until after 11.53s trough!
  anchorY: [
    { t: 0.00, v: 0.642 },
    { t: 0.86, v: 0.642 },
    { t: 3.30, v: 0.626 },
    { t: 4.75, v: 0.855 },
    { t: 5.50, v: 0.902 },
    { t: 6.40, v: 0.892 },
    { t: 8.07, v: 0.882 },
    { t: 10.45, v: 0.870 },
    { t: 11.53, v: 0.855 },
    { t: 12.10, v: 0.728 },
    { t: 12.43, v: 0.648 },
    { t: 13.50, v: 0.648 },
    { t: 14.00, v: 0.642 },
  ] as readonly ScalarKey[],
};

// ============================================================================
// 5. ANNOTATION TRACK (Peak callouts, Editorial LISTEN card, Independent BAR 03/04)
// ============================================================================
export interface PeakAnnotationEvent {
  id: string;
  t: number;
  note: string;
  sub: string;
  priority: number;
  preferredAlign: 'left' | 'right';
  maxVisibleT?: number;
}

export const SAVING_LIGHT_PEAK_ANNOTATIONS: readonly PeakAnnotationEvent[] = [
  { id: 'pk-d4-0', t: 0.91, note: 'D4', sub: '294Hz · v1.00', priority: 1, preferredAlign: 'right', maxVisibleT: 3.25 },
  { id: 'pk-d5-1', t: 1.97, note: 'D5', sub: '587.3 Hz', priority: 3, preferredAlign: 'right', maxVisibleT: 4.20 },
  { id: 'pk-a5-2', t: 3.49, note: 'A5', sub: '880.0 Hz', priority: 4, preferredAlign: 'right', maxVisibleT: 5.30 },
  { id: 'pk-e5-3', t: 4.68, note: 'E5', sub: '659.3 Hz', priority: 4, preferredAlign: 'left', maxVisibleT: 6.95 },
  { id: 'pk-g5-4', t: 5.81, note: 'G5', sub: '784.0 Hz', priority: 5, preferredAlign: 'left', maxVisibleT: 8.35 },
  { id: 'pk-g5-5', t: 10.81, note: 'G5', sub: '784.0 Hz', priority: 5, preferredAlign: 'right', maxVisibleT: 11.45 },
  { id: 'pk-a5-6', t: 12.12, note: 'A5', sub: '880.0 Hz', priority: 5, preferredAlign: 'right', maxVisibleT: 12.75 },
];

export const SAVING_LIGHT_LISTENING_LINES: readonly Omit<ListeningCardItem, 'visible' | 'opacity'>[] = [
  {
    id: 'sl-1',
    headline: '低音一直踩在 D4',
    subline: 'PEDAL · D4 · 293.7 Hz',
    appearAt: 9.72,
  },
  {
    id: 'sl-2',
    headline: '旋律开始往上跳',
    subline: 'D4 → G5 · 784.0 Hz · +17 半音',
    appearAt: 10.68,
  },
  {
    id: 'sl-3',
    headline: '跳到全曲最高音',
    subline: 'A5 · 880.0 Hz',
    appearAt: 12.06,
  },
  {
    id: 'sl-4',
    headline: '和弦转暗',
    subline: 'Dm → Cm · BAR 06',
    appearAt: 13.28,
  },
];

// Independent world-space valley BAR stamps (verified against f_242 & f_282: BOTH carry "D MINOR · Ib")
export interface ValleyBarStamp {
  id: string;
  barText: string;
  subText: string;
  anchorClipT: number; // Clip time when centered at anchorWorldX
  anchorWorldX: number;
  worldZ: number;
  fadeInT: [number, number];
  fadeOutT: [number, number];
}

export const SAVING_LIGHT_BAR_STAMPS: readonly ValleyBarStamp[] = [
  {
    id: 'bar-03',
    barText: 'BAR 03',
    subText: 'D MINOR · Ib',
    anchorClipT: 7.95,
    anchorWorldX: 8.35,
    worldZ: -5.95,
    fadeInT: [6.80, 7.35],
    fadeOutT: [8.65, 9.25],
  },
  {
    id: 'bar-04',
    barText: 'BAR 04',
    subText: 'D MINOR · Ib',
    anchorClipT: 9.35,
    anchorWorldX: 6.95,
    worldZ: -5.85,
    fadeInT: [8.45, 9.00],
    fadeOutT: [9.95, 10.55],
  },
];

// ============================================================================
// Pure Mathematical Evaluators (Monotone Fritsch-Carlson Hermite Spline)
// ============================================================================
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function evalHermiteScalar(keys: readonly ScalarKey[], t: number): number {
  const n = keys.length;
  if (n === 0) return 0;
  if (t <= keys[0].t) return keys[0].v;
  if (t >= keys[n - 1].t) return keys[n - 1].v;

  let i = 0;
  while (i < n - 2 && t >= keys[i + 1].t) i++;

  const slopeAt = (idx: number) => {
    if (idx <= 0) return (keys[1].v - keys[0].v) / Math.max(1e-5, keys[1].t - keys[0].t);
    if (idx >= n - 1) return (keys[n - 1].v - keys[n - 2].v) / Math.max(1e-5, keys[n - 1].t - keys[n - 2].t);
    const d0 = (keys[idx].v - keys[idx - 1].v) / Math.max(1e-5, keys[idx].t - keys[idx - 1].t);
    const d1 = (keys[idx + 1].v - keys[idx].v) / Math.max(1e-5, keys[idx + 1].t - keys[idx].t);
    if (d0 * d1 <= 0) return 0;
    return (2 * d0 * d1) / (d0 + d1);
  };

  const k0 = keys[i];
  const k1 = keys[i + 1];
  const h = Math.max(1e-5, k1.t - k0.t);
  const m0 = slopeAt(i);
  const m1 = slopeAt(i + 1);
  const s = (t - k0.t) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * k0.v +
    (s3 - 2 * s2 + s) * h * m0 +
    (-2 * s3 + 3 * s2) * k1.v +
    (s3 - s2) * h * m1
  );
}

export function sampleSavingLightHeight(clipTime: number, allowLookahead = false): number {
  const maxT = allowLookahead ? 15.10 : SAVING_LIGHT_CLIP_END_T;
  const t = Math.max(0, Math.min(maxT, clipTime));
  if (t < SAVING_LIGHT_IGNITION_T) return 0;
  const keys = SAVING_LIGHT_HEIGHT_KEYS;
  const n = keys.length;
  if (t <= keys[0].t) return keys[0].h;
  if (t >= keys[n - 1].t) return keys[n - 1].h;

  let i = 0;
  while (i < n - 2 && t >= keys[i + 1].t) i++;

  const slopeAt = (idx: number) => {
    if (keys[idx].tangent !== undefined) return keys[idx].tangent!;
    if (idx <= 0) return (keys[1].h - keys[0].h) / Math.max(1e-5, keys[1].t - keys[0].t);
    if (idx >= n - 1) return (keys[n - 1].h - keys[n - 2].h) / Math.max(1e-5, keys[n - 1].t - keys[n - 2].t);
    const d0 = (keys[idx].h - keys[idx - 1].h) / Math.max(1e-5, keys[idx].t - keys[idx - 1].t);
    const d1 = (keys[idx + 1].h - keys[idx].h) / Math.max(1e-5, keys[idx + 1].t - keys[idx].t);
    if (d0 * d1 <= 0) return 0;
    return (2 * d0 * d1) / (d0 + d1);
  };

  const k0 = keys[i];
  const k1 = keys[i + 1];
  const h = Math.max(1e-5, k1.t - k0.t);
  const m0 = slopeAt(i);
  const m1 = slopeAt(i + 1);
  const s = (t - k0.t) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * k0.h +
    (s3 - 2 * s2 + s) * h * m0 +
    (-2 * s3 + 3 * s2) * k1.h +
    (s3 - s2) * h * m1
  );
}

export function sampleSavingLightDisplay(clipTime: number): DisplayEvent {
  const t = Math.max(0, Math.min(SAVING_LIGHT_CLIP_END_T, clipTime));
  const evs = SAVING_LIGHT_DISPLAY_EVENTS;
  let active = evs[0];
  for (let i = 0; i < evs.length; i++) {
    if (t >= evs[i].t) active = evs[i];
    else break;
  }
  return active;
}

export function sampleSavingLightCamera(clipTime: number) {
  const t = Math.max(0, Math.min(SAVING_LIGHT_CLIP_END_T, clipTime));
  return {
    yaw: evalHermiteScalar(SAVING_LIGHT_CAMERA_KEYS.yaw, t),
    pitch: evalHermiteScalar(SAVING_LIGHT_CAMERA_KEYS.pitch, t),
    dist: evalHermiteScalar(SAVING_LIGHT_CAMERA_KEYS.dist, t),
    anchorX: evalHermiteScalar(SAVING_LIGHT_CAMERA_KEYS.anchorX, t),
    anchorY: evalHermiteScalar(SAVING_LIGHT_CAMERA_KEYS.anchorY, t),
  };
}

export function sampleSavingLightScore(clipTime: number) {
  // Hold final valid frame past 13.9667s (prevents MP3 14.04s tail from resetting or flickering)
  const t = Math.max(0, Math.min(SAVING_LIGHT_CLIP_END_T, clipTime));
  const disp = sampleSavingLightDisplay(t);
  const signedHeight = sampleSavingLightHeight(t);

  // 3-stage ignition: preGlow at frame 24 (0.80s), main impact at frame 26 (0.8667s)
  const preGlow =
    t >= SAVING_LIGHT_PREGLOW_T
      ? smoothstep(SAVING_LIGHT_PREGLOW_T - 0.015, SAVING_LIGHT_PREGLOW_T + 0.02, t) *
        (1 - smoothstep(SAVING_LIGHT_IGNITION_T, SAVING_LIGHT_IGNITION_T + 0.12, t))
      : 0;

  const cadOpacity =
    t < SAVING_LIGHT_IGNITION_T
      ? 0
      : 1 - smoothstep(3.05, 3.55, t);

  const ribbonSpread = smoothstep(3.20, 4.78, t);
  // Terrain emergence window: far snow ground begins ~5.82s, foreground dark peak completes by ~6.38s
  const mountainBlend = smoothstep(5.82, 6.38, t);
  const diveBlend = smoothstep(10.45, 12.35, t);
  const seismicWeight = t < SAVING_LIGHT_IGNITION_T ? 0 : 1 - smoothstep(2.95, 3.35, t);

  let stageId: VisualStageId = 'S01_CAD';
  let stageTitle = 'S01 // CAD OSCILLOSCOPE';
  if (t < SAVING_LIGHT_IGNITION_T) {
    stageId = 'S00_SEED';
    stageTitle = 'S00 // SEED IGNITION';
  } else if (t < 3.30) {
    stageId = 'S01_CAD';
    stageTitle = 'S01 // CAD OSCILLOSCOPE';
  } else if (t < 5.90) {
    stageId = 'S02_RIBBON';
    stageTitle = 'S02 // 3D WAVE FIELD';
  } else if (t < 10.40) {
    stageId = 'S03_GLACIER';
    stageTitle = 'S03 // GLACIAL RIDGELINE';
  } else {
    stageId = 'S04_DIVE';
    stageTitle = 'S04 // PEAK FLYBY';
  }

  const valleyTextBar = t < 8.75 ? 'BAR 03' : 'BAR 04';
  const valleyTextSub = 'D MINOR · Ib';

  // Pure audio-time deterministic opacity for editorial LISTEN card (instant & accurate on paused seek!)
  const listeningCardOpacity = smoothstep(9.60, 9.92, t);
  const listeningItems: ListeningCardItem[] = SAVING_LIGHT_LISTENING_LINES.map((item) => {
    const op = smoothstep(item.appearAt, item.appearAt + 0.28, t);
    return {
      ...item,
      visible: op > 0.01,
      opacity: op,
    };
  });

  return {
    noteName: disp.note,
    frequencyHz: disp.hz,
    pitchNorm: signedHeight,
    chordName: disp.chord,
    stageId,
    stageTitle,
    preGlow,
    cadOpacity,
    ribbonSpread,
    mountainBlend,
    diveBlend,
    seismicWeight,
    valleyTextBar,
    valleyTextSub,
    listeningCardVisible: listeningCardOpacity > 0.01,
    listeningCardOpacity,
    listeningCardTitle: 'LISTEN // BAR 04 – 06',
    listeningItems,
  };
}
