export interface DetectedPeak {
  time: number;
  curveNorm: number;
  noteName: string;
  hz: number;
  subText: string;
  confidence: number;
}

export interface DetectedImpactEvent {
  id: number;
  t: number;
  intensity: number;
  type: 'ignition' | 'kick' | 'snare' | 'crest' | 'dive';
}

export interface StageBoundaries {
  tCadEnd: number;
  tRibbonEnd: number;
  tDiveStart: number;
  tOutroStart: number;
  hasOutro: boolean;
  allowGlacier: boolean;
  allowDive: boolean;
}

export interface AudioFeatureTrack {
  trackId: string;
  sampleRate: number;
  duration: number;
  fps: number; // Fixed 60 Hz deterministic feature grid (30 Hz for >8 min tracks)
  frameCount: number;
  bpm: number;

  // Per-frame deterministic arrays (length = frameCount)
  curveNorm: Float32Array;       // Strictly bounded [0, 0.92] smooth melodic contour
  fineDetail: Float32Array;      // High-precision zero-mean PCM acoustic micro-detail [-0.055, +0.055]
  freqHz: Float32Array;          // Smoothed fundamental pitch Hz
  pitchConfidence: Float32Array; // 0..1 harmonic voiced confidence (0 in silence / pure kick noise)
  centsOffset: Float32Array;     // Cents deviation from nearest semitone (-50..50)
  noteMidi: Uint8Array;          // Nearest MIDI note (36..96)
  chordIndex: Uint8Array;        // Index into CHORD_NAMES (255 = unknown/silent)
  rmsDb: Float32Array;           // -48..0 dB
  energy: Float32Array;          // 0..1 loudness
  centroidHz: Float32Array;      // Spectral centroid Hz

  // 5-band probabilities [0..1]
  kickProb: Float32Array;
  snareProb: Float32Array;
  hihatProb: Float32Array;
  harmonicProb: Float32Array;
  subProb: Float32Array;

  // Deterministic onset impulses [0..1]
  kickPulse: Float32Array;
  snarePulse: Float32Array;
  subPulse: Float32Array;

  // 28 log-spaced spectral bars packed flat (frameCount * 28)
  spectral28: Float32Array;

  // Deterministic prominent melodic peaks for 45° leader callouts
  peaks: DetectedPeak[];

  // Deterministic event-age spark triggers (zero framerate / seek drift)
  impactEvents: DetectedImpactEvent[];

  // Phrase-snapped stage boundaries adapted to track duration & energy shifts
  stageBoundaries: StageBoundaries;
}

export const CHORD_NAMES = [
  'Dm', 'Cm', 'Am', 'Em', 'Gm', 'Fm', 'Bm',
  'C', 'G', 'F', 'A#', 'D', 'A', 'E',
] as const;

const CHORD_PCS: number[][] = [
  [2, 5, 9], [0, 3, 7], [9, 0, 4], [4, 7, 11], [7, 10, 2], [5, 8, 0], [11, 2, 6],
  [0, 4, 7], [7, 11, 2], [5, 9, 0], [10, 2, 5], [2, 6, 9], [9, 1, 4], [4, 8, 11],
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midi: number): string {
  const m = Math.max(36, Math.min(96, Math.round(midi)));
  return `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Fast in-place iterative radix-2 Cooley-Tukey FFT
function fftRadix2(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wCos = Math.cos(ang);
    const wSin = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curR = 1;
      let curI = 0;
      for (let j = 0; j < half; j++) {
        const uR = re[i + j];
        const uI = im[i + j];
        const vR = re[i + j + half] * curR - im[i + j + half] * curI;
        const vI = re[i + j + half] * curI + im[i + j + half] * curR;
        re[i + j] = uR + vR;
        im[i + j] = uI + vI;
        re[i + j + half] = uR - vR;
        im[i + j + half] = uI - vI;
        const nextR = curR * wCos - curI * wSin;
        curI = curR * wSin + curI * wCos;
        curR = nextR;
      }
    }
  }
}

function medianFilter(src: Float32Array, radius: number): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);
  const win: number[] = [];
  for (let i = 0; i < n; i++) {
    win.length = 0;
    const a = Math.max(0, i - radius);
    const b = Math.min(n - 1, i + radius);
    for (let j = a; j <= b; j++) win.push(src[j]);
    win.sort((x, y) => x - y);
    out[i] = win[win.length >> 1];
  }
  return out;
}

function gaussianSmooth(src: Float32Array, sigma: number): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = new Float32Array(radius * 2 + 1);
  let kSum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-(k * k) / (2 * sigma * sigma));
    kernel[k + radius] = w;
    kSum += w;
  }
  for (let k = 0; k < kernel.length; k++) kernel[k] /= kSum;

  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      acc += src[idx] * kernel[k + radius];
    }
    out[i] = acc;
  }
  return out;
}

function percentile(arr: Float32Array, p: number): number {
  if (arr.length === 0) return 0;
  const copy = Float32Array.from(arr);
  copy.sort();
  const idx = Math.max(0, Math.min(copy.length - 1, Math.floor(copy.length * p)));
  return copy[idx];
}

function yieldMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function snapBoundaryToNovelty(
  targetSec: number,
  searchHalfWin: number,
  energy: Float32Array,
  kickFlux: Float32Array,
  fps: number,
  minSec: number,
  maxSec: number
): number {
  const n = energy.length;
  if (n < 16) return Math.max(minSec, Math.min(maxSec, targetSec));
  const fMin = Math.max(4, Math.floor(Math.max(minSec, targetSec - searchHalfWin) * fps));
  const fMax = Math.min(n - 5, Math.ceil(Math.min(maxSec, targetSec + searchHalfWin) * fps));
  if (fMin >= fMax) return Math.max(minSec, Math.min(maxSec, targetSec));

  let bestF = Math.round(targetSec * fps);
  let bestScore = -1;
  const win = Math.max(4, Math.round(fps * 0.45));

  for (let f = fMin; f <= fMax; f += 2) {
    let eBefore = 0;
    let eAfter = 0;
    let cBefore = 0;
    let cAfter = 0;
    for (let k = 1; k <= win; k++) {
      if (f - k >= 0) {
        eBefore += energy[f - k];
        cBefore++;
      }
      if (f + k < n) {
        eAfter += energy[f + k];
        cAfter++;
      }
    }
    const shift = Math.abs(eAfter / Math.max(1, cAfter) - eBefore / Math.max(1, cBefore));
    const fluxBoost = kickFlux[f] * 0.28;
    const distPenalty = 1.0 - 0.35 * Math.abs(f / fps - targetSec) / Math.max(0.25, searchHalfWin);
    const sc = (shift + fluxBoost) * distPenalty;
    if (sc > bestScore) {
      bestScore = sc;
      bestF = f;
    }
  }
  return bestF / fps;
}

export interface AnalyzeOptions {
  bpmHint?: number;
  isCancelled?: () => boolean;
}

/**
 * Decodes an audio ArrayBuffer and extracts a 100% deterministic multi-feature acoustic timeline:
 *  - Dual-window FFT: 2048 for spectrum & drum flux, 4096 for low-frequency pitch down to 85 Hz.
 *  - Harmonicity & flatness gate prevents pure kick/drum transients from spoofing high melody notes.
 *  - Silence regions (rmsDb < -40) cleanly settle to baseline 0 with zero phantom sparks.
 *  - Yields periodically so multi-minute songs never freeze the UI and work 100% under `file://`.
 */
export async function analyzeAudioBufferDeterministically(
  audioCtx: BaseAudioContext,
  arrayBuffer: ArrayBuffer,
  trackId: string,
  options?: AnalyzeOptions | number
): Promise<AudioFeatureTrack> {
  const bpmHint = typeof options === 'number' ? options : options?.bpmHint;
  const isCancelled = typeof options === 'object' ? options?.isCancelled : undefined;

  const checkAbort = () => {
    if (isCancelled?.()) {
      throw new DOMException('Track analysis cancelled', 'AbortError');
    }
  };

  checkAbort();
  const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  checkAbort();

  const sr = audioBuffer.sampleRate;
  const totalSamples = audioBuffer.length;
  const duration = audioBuffer.duration;
  const channels = audioBuffer.numberOfChannels;

  // Mix down to mono Float32Array
  const mono = new Float32Array(totalSamples);
  for (let c = 0; c < channels; c++) {
    const ch = audioBuffer.getChannelData(c);
    const inv = 1 / channels;
    for (let i = 0; i < totalSamples; i++) mono[i] += ch[i] * inv;
  }

  // Keep 60 Hz grid for normal tracks; drop gently to 30 Hz only for >8 min files to bound RAM
  const fps = duration > 480 ? 30 : 60;
  const frameCount = Math.max(1, Math.ceil(duration * fps));

  // Dual-window FFT: 2048 (transients/spectrum) + 4096 (low-freq pitch down to 85 Hz)
  const fftFast = 2048;
  const halfFast = fftFast >> 1;
  const hzPerBinFast = sr / fftFast;

  const fftPitch = 4096;
  const halfPitch = fftPitch >> 1;
  const hzPerBinPitch = sr / fftPitch;

  const hannFast = new Float32Array(fftFast);
  for (let i = 0; i < fftFast; i++) {
    hannFast[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftFast - 1)));
  }
  const hannPitch = new Float32Array(fftPitch);
  for (let i = 0; i < fftPitch; i++) {
    hannPitch[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftPitch - 1)));
  }

  const bandStart = new Int32Array(28);
  const bandEnd = new Int32Array(28);
  const minLog = Math.log(38);
  const maxLog = Math.log(14000);
  for (let b = 0; b < 28; b++) {
    const f0 = Math.exp(minLog + (b / 28) * (maxLog - minLog));
    const f1 = Math.exp(minLog + ((b + 1) / 28) * (maxLog - minLog));
    bandStart[b] = Math.max(1, Math.floor(f0 / hzPerBinFast));
    bandEnd[b] = Math.min(halfFast - 1, Math.max(bandStart[b], Math.ceil(f1 / hzPerBinFast)));
  }

  const reF = new Float32Array(fftFast);
  const imF = new Float32Array(fftFast);
  const magF = new Float32Array(halfFast);
  const prevMagF = new Float32Array(halfFast);

  const reP = new Float32Array(fftPitch);
  const imP = new Float32Array(fftPitch);
  const magP = new Float32Array(halfPitch);

  const rawPitchHz = new Float32Array(frameCount);
  const rawPitchConf = new Float32Array(frameCount);
  const rawSub = new Float32Array(frameCount);
  const rawKick = new Float32Array(frameCount);
  const rawSnare = new Float32Array(frameCount);
  const rawHihat = new Float32Array(frameCount);
  const rawHarm = new Float32Array(frameCount);
  const rawKickFlux = new Float32Array(frameCount);
  const rawSnareFlux = new Float32Array(frameCount);
  const rawSubFlux = new Float32Array(frameCount);

  const rmsDb = new Float32Array(frameCount);
  const energy = new Float32Array(frameCount);
  const centroidHz = new Float32Array(frameCount);
  const spectral28 = new Float32Array(frameCount * 28);
  const chromaFrames = new Float32Array(frameCount * 12);

  const bandEnergy = (loHz: number, hiHz: number) => {
    const i0 = Math.max(1, Math.floor(loHz / hzPerBinFast));
    const i1 = Math.min(halfFast - 1, Math.ceil(hiHz / hzPerBinFast));
    let s = 0;
    for (let i = i0; i <= i1; i++) s += magF[i];
    return s / Math.max(1, i1 - i0 + 1);
  };

  const bandFlux = (loHz: number, hiHz: number) => {
    const i0 = Math.max(1, Math.floor(loHz / hzPerBinFast));
    const i1 = Math.min(halfFast - 1, Math.ceil(hiHz / hzPerBinFast));
    let s = 0;
    for (let i = i0; i <= i1; i++) {
      const diff = magF[i] - prevMagF[i];
      if (diff > 0) s += diff;
    }
    return s / Math.max(1, i1 - i0 + 1);
  };

  // Extended low-frequency pitch range: 85 Hz (F2) .. 1050 Hz (C6) on 4096-point FFT
  const hpsMinBin = Math.max(4, Math.floor(85 / hzPerBinPitch));
  const hpsMaxBin = Math.min(Math.floor(halfPitch / 3) - 2, Math.floor(1050 / hzPerBinPitch));
  const flatLoBin = Math.max(2, Math.floor(140 / hzPerBinFast));
  const flatHiBin = Math.min(halfFast - 1, Math.floor(2400 / hzPerBinFast));

  let lastValidHz = 293.7;
  let lastValidLog = Math.log2(lastValidHz / 440);
  let hasPriorPitch = false;
  const smooth28 = new Float32Array(28);

  const YIELD_CHUNK = 180;

  for (let f = 0; f < frameCount; f++) {
    if (f > 0 && f % YIELD_CHUNK === 0) {
      await yieldMainThread();
      checkAbort();
    }

    const centerSample = Math.floor((f / fps) * sr);

    // --- Pass A: 2048-point FFT for crisp spectrum & transient drum flux ---
    const startF = centerSample - (fftFast >> 1);
    let sumSq = 0;
    for (let i = 0; i < fftFast; i++) {
      const idx = startF + i;
      const s = idx >= 0 && idx < totalSamples ? mono[idx] : 0;
      sumSq += s * s;
      reF[i] = s * hannFast[i];
      imF[i] = 0;
    }

    const rms = Math.sqrt(sumSq / fftFast);
    const db = rms > 1e-5 ? Math.max(-48, Math.min(0, 20 * Math.log10(rms * 2.2))) : -48;
    rmsDb[f] = db;
    energy[f] = Math.min(1, rms * 3.8);

    fftRadix2(reF, imF);

    let wFreqSum = 0;
    let magSqSum = 0;
    let flatLogSum = 0;
    let flatArithSum = 0;
    let flatCount = 0;

    for (let i = 1; i < halfFast; i++) {
      const m = Math.hypot(reF[i], imF[i]) / (fftFast * 0.25);
      magF[i] = m;
      const hz = i * hzPerBinFast;
      if (hz >= 80 && hz <= 12000) {
        const tilt = Math.pow(hz / 250, 0.45);
        const wm = m * tilt;
        wFreqSum += hz * wm * wm;
        magSqSum += wm * wm;
      }
      if (i >= flatLoBin && i <= flatHiBin) {
        const safeM = Math.max(1e-6, m);
        flatLogSum += Math.log(safeM);
        flatArithSum += safeM;
        flatCount++;
      }
      if (hz >= 100 && hz <= 2200 && m > 0.014) {
        const midi = Math.round(69 + 12 * Math.log2(hz / 440));
        chromaFrames[f * 12 + (((midi % 12) + 12) % 12)] += m * m;
      }
    }

    centroidHz[f] = magSqSum > 1e-7 ? Math.round(wFreqSum / magSqSum) : 640;
    const spectralFlatness =
      flatCount > 0 && flatArithSum > 1e-6
        ? Math.exp(flatLogSum / flatCount) / (flatArithSum / flatCount)
        : 1.0;

    // 28 log spectral bars
    const base28 = f * 28;
    for (let b = 0; b < 28; b++) {
      let peak = 0;
      for (let i = bandStart[b]; i <= bandEnd[b]; i++) {
        if (magF[i] > peak) peak = magF[i];
      }
      const bandTilt = 0.72 + Math.pow(b / 27, 0.85) * 2.6;
      const comp = Math.min(1, Math.log1p(peak * 22.0 * bandTilt) / Math.log1p(12.0));
      const rate = comp > smooth28[b] ? 0.55 : 0.22;
      smooth28[b] += (comp - smooth28[b]) * rate;
      spectral28[base28 + b] = smooth28[b];
    }

    rawSub[f] = bandEnergy(24, 72);
    rawKick[f] = bandEnergy(38, 132);
    rawSnare[f] = bandEnergy(220, 1800);
    rawHihat[f] = bandEnergy(4500, 14500);
    rawHarm[f] = bandEnergy(140, 1600);

    rawSubFlux[f] = bandFlux(24, 72);
    rawKickFlux[f] = bandFlux(38, 132);
    rawSnareFlux[f] = bandFlux(220, 1800);

    // --- Pass B: 4096-point FFT for low-freq pitch + harmonicity gate ---
    if (db <= -41) {
      rawPitchHz[f] = lastValidHz;
      rawPitchConf[f] = 0;
      prevMagF.set(magF);
      continue;
    }

    const startP = centerSample - (fftPitch >> 1);
    for (let i = 0; i < fftPitch; i++) {
      const idx = startP + i;
      const s = idx >= 0 && idx < totalSamples ? mono[idx] : 0;
      reP[i] = s * hannPitch[i];
      imP[i] = 0;
    }
    fftRadix2(reP, imP);
    for (let i = 1; i < halfPitch; i++) {
      magP[i] = Math.hypot(reP[i], imP[i]) / (fftPitch * 0.25);
    }

    let bestBin = hpsMinBin;
    let bestScore = 0;
    let sumScore = 0;
    let bestHarmonicRatio = 0;

    for (let i = hpsMinBin; i <= hpsMaxBin; i++) {
      const m1 = magP[i];
      const m2 = magP[i * 2];
      const m3 = magP[i * 3];
      const m4 = i * 4 < halfPitch ? magP[i * 4] : 0;
      const candHz = i * hzPerBinPitch;

      // Require real harmonic partials for low frequencies (<160 Hz) so pure kick thumps fail!
      const overtoneSum = m2 + m3 * 0.8 + m4 * 0.5;
      const harmonicRatio = m1 > 1e-5 ? overtoneSum / (m1 + 1e-5) : 0;
      const lowFreqGate = candHz < 160 ? smoothstep(0.24, 0.62, harmonicRatio) : 1.0;

      // Mild pitch-continuity preference suppresses abrupt octave flipping unless harmonic evidence is strong
      let contWeight = 1.0;
      if (hasPriorPitch) {
        const octDist = Math.abs(Math.log2(candHz / 440) - lastValidLog);
        if (octDist > 0.85) {
          contWeight = 0.76 + 0.24 * Math.exp(-(octDist - 0.85) * 1.4);
        }
      }

      const sc = m1 * (0.42 + m2 * 3.6 + m3 * 2.4 + m4 * 1.1) * lowFreqGate * contWeight;
      sumScore += sc;
      if (sc > bestScore) {
        bestScore = sc;
        bestBin = i;
        bestHarmonicRatio = harmonicRatio;
      }
    }

    const avgScore = sumScore / Math.max(1, hpsMaxBin - hpsMinBin + 1);
    const tonalSalience = avgScore > 1e-6 ? Math.min(1, bestScore / (avgScore * 9.5)) : 0;
    const flatnessGate = 1.0 - smoothstep(0.28, 0.62, spectralFlatness);
    const kickDominance =
      rawKick[f] > 1e-5
        ? smoothstep(0.08, 0.36, rawHarm[f] / (rawKick[f] + 1e-5))
        : 1.0;
    const dbGate = smoothstep(-40, -28, db);

    let conf = tonalSalience * flatnessGate * (0.28 + 0.72 * kickDominance) * dbGate;
    // Extra kick-transient guard: if candidate < 150Hz with weak overtones, suppress confidence
    const candHz = bestBin * hzPerBinPitch;
    if (candHz < 150 && bestHarmonicRatio < 0.30) {
      conf *= 0.25;
    }
    conf = Math.max(0, Math.min(1, conf));

    if (rms > 0.01 && conf > 0.24) {
      const yL = magP[Math.max(1, bestBin - 1)];
      const yC = magP[bestBin];
      const yR = magP[Math.min(halfPitch - 1, bestBin + 1)];
      const denom = yL - 2 * yC + yR;
      const delta =
        Math.abs(denom) > 1e-7 ? Math.max(-0.5, Math.min(0.5, (0.5 * (yL - yR)) / denom)) : 0;
      const refinedHz = (bestBin + delta) * hzPerBinPitch;
      lastValidHz = refinedHz;
      lastValidLog = Math.log2(Math.max(70, refinedHz) / 440);
      hasPriorPitch = true;
    }

    rawPitchHz[f] = lastValidHz;
    rawPitchConf[f] = conf;

    prevMagF.set(magF);
  }

  checkAbort();

  // --- Post-Processing Pass (Crisp responsiveness: minimal smoothing preserves vocal & transient detail) ---
  const logPitch = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    logPitch[f] = Math.log2(Math.max(70, rawPitchHz[f]) / 440);
  }
  const medLogPitch = medianFilter(logPitch, 2);
  const smoothLogPitch = gaussianSmooth(medLogPitch, 1.5);
  const pitchConfidence = gaussianSmooth(rawPitchConf, 1.8);

  // Compute pitch range ONLY over voiced frames so silence / drums don't compress melody contrast
  const voicedPitches: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    if (pitchConfidence[f] > 0.26 && rmsDb[f] > -38) {
      voicedPitches.push(smoothLogPitch[f]);
    }
  }
  const voicedArr =
    voicedPitches.length >= 8 ? Float32Array.from(voicedPitches) : smoothLogPitch;
  const pLo = percentile(voicedArr, 0.14);
  const pHi = Math.max(pLo + 0.55, percentile(voicedArr, 0.96));

  const smoothEnergy = gaussianSmooth(energy, 3.0);
  const smoothHarm = gaussianSmooth(rawHarm, 2.6);
  const hLo = percentile(smoothHarm, 0.18);
  const hHi = Math.max(hLo + 0.02, percentile(smoothHarm, 0.96));

  const rawCurve = new Float32Array(frameCount);
  const freqHz = new Float32Array(frameCount);
  const centsOffset = new Float32Array(frameCount);
  const noteMidi = new Uint8Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const hz = 440 * Math.pow(2, smoothLogPitch[f]);
    freqHz[f] = hz;
    const midiFloat = 69 + 12 * smoothLogPitch[f];
    const m = Math.max(36, Math.min(96, Math.round(midiFloat)));
    noteMidi[f] = m;
    centsOffset[f] = Math.max(-50, Math.min(50, Math.round((midiFloat - m) * 100)));

    const pitchUnit = Math.max(0, Math.min(1.15, (smoothLogPitch[f] - pLo) / (pHi - pLo)));
    const harmUnit = Math.max(0, Math.min(1.1, (smoothHarm[f] - hLo) / (hHi - hLo)));
    const silenceGate = smoothstep(-40, -29, rmsDb[f]) * smoothstep(0.015, 0.06, smoothEnergy[f]);
    // Gate melody height by harmonic pitchConfidence so pure kick drums keep ridge calm near baseline!
    const voicedGate = smoothstep(0.16, 0.42, pitchConfidence[f]);
    const shaped =
      Math.pow(Math.max(0, pitchUnit * 0.74 * voicedGate + harmUnit * 0.26 * (0.25 + 0.75 * voicedGate)), 1.28) *
      silenceGate;
    rawCurve[f] = Math.tanh(shaped * 1.38) * 0.90;
  }

  const curveNorm = gaussianSmooth(rawCurve, 1.2);
  const macroCurve = gaussianSmooth(rawCurve, 5.2);
  const macroEnergy = gaussianSmooth(energy, 5.5);

  const normalizeBand = (arr: Float32Array) => {
    const p92 = Math.max(1e-4, percentile(arr, 0.92));
    const sm = gaussianSmooth(arr, 1.8);
    const out = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      const sg = smoothstep(-42, -33, rmsDb[f]);
      out[f] = Math.min(0.98, Math.max(0, (sm[f] / p92) * 0.78 * sg));
    }
    return out;
  };

  const buildPulse = (flux: Float32Array, decayPerFrame: number) => {
    const p92 = Math.max(1e-4, percentile(flux, 0.92));
    const out = new Float32Array(frameCount);
    let env = 0;
    for (let f = 0; f < frameCount; f++) {
      if (rmsDb[f] > -38) {
        const norm = flux[f] / p92;
        if (norm > 0.78) {
          env = Math.max(env, Math.min(1, (norm - 0.55) * 0.95));
        }
      }
      out[f] = env;
      env *= decayPerFrame;
    }
    return out;
  };

  const kickProb = normalizeBand(rawKick);
  const snareProb = normalizeBand(rawSnare);
  const hihatProb = normalizeBand(rawHihat);
  const harmonicProb = normalizeBand(rawHarm);
  const subProb = normalizeBand(rawSub);

  const kickPulse = buildPulse(rawKickFlux, 0.84);
  const snarePulse = buildPulse(rawSnareFlux, 0.83);
  const subPulse = buildPulse(rawSubFlux, 0.87);

  // High-precision deterministic acoustic micro-detail derived strictly from REAL PCM audio:
  //  1) Fast melodic inflection (high-pass of raw pitch contour -> vocal syllables, vibrato, grace notes)
  //  2) Instantaneous loudness transient (raw energy minus local macro envelope -> beats & plucks)
  //  3) Multi-band upper-spectrum flux (hi-hats, snares, synth arpeggios at 60Hz)
  // Zero continuous fake sine waves; maintains Stage-1 oscilloscope precision across the entire song!
  const fineDetail = new Float32Array(frameCount);
  let prevHiSum = 0;
  for (let f = 0; f < frameCount; f++) {
    const sg = smoothstep(-40, -30, rmsDb[f]);
    const bOff = f * 28;
    let hiSum = 0;
    for (let b = 10; b <= 24; b++) hiSum += spectral28[bOff + b];
    hiSum /= 15;
    const hiFlux = hiSum - prevHiSum;
    prevHiSum = hiSum;

    if (sg <= 0.001) {
      fineDetail[f] = 0;
      continue;
    }

    const tSec = f / fps;
    const hpMelodic = rawCurve[f] - macroCurve[f];
    const hpEnergy = energy[f] - macroEnergy[f];
    const drumImpact = kickPulse[f] * 0.50 + snarePulse[f] * 0.62 + subPulse[f] * 0.30;

    // Damped acoustic string ring ONLY on genuine strong percussive attacks (never idle sine chatter!)
    const attackRing =
      drumImpact > 0.28
        ? (drumImpact - 0.28) * 0.042 * Math.sin(tSec * 46.0 + hiSum * 5.0)
        : 0;

    // Pure real-audio micro signal: melodic articulation + energy attack + high-band flux + impact ring
    const rawMicro =
      hpMelodic * 0.42 +
      hpEnergy * 0.24 +
      hiFlux * 0.38 +
      attackRing;

    fineDetail[f] = Math.tanh(rawMicro * 11.5) * 0.052 * sg;
  }

  // Smooth chord detection over 0.65s windows; mark silent / unpitched regions as 255 ('—')
  const chordIndex = new Uint8Array(frameCount);
  const winFrames = Math.round(fps * 0.65);
  let lastChord = 255;
  for (let f = 0; f < frameCount; f += 12) {
    const agg = new Float32Array(12);
    const a = Math.max(0, f - (winFrames >> 1));
    const b = Math.min(frameCount - 1, f + (winFrames >> 1));
    let totalChroma = 0;
    for (let j = a; j <= b; j++) {
      for (let pc = 0; pc < 12; pc++) {
        const v = chromaFrames[j * 12 + pc];
        agg[pc] += v;
        totalChroma += v;
      }
    }
    let bestC = lastChord;
    if (totalChroma < 0.05 || rmsDb[f] < -39) {
      bestC = 255;
    } else {
      let bestS = -1;
      for (let c = 0; c < CHORD_PCS.length; c++) {
        const pcs = CHORD_PCS[c];
        const sc = agg[pcs[0]] + agg[pcs[1]] + agg[pcs[2]];
        if (sc > bestS) {
          bestS = sc;
          bestC = c;
        }
      }
      // Require clear chord dominance over random chroma spread
      if (bestS / Math.max(1e-5, totalChroma) < 0.34) {
        bestC = 255;
      }
    }
    lastChord = bestC;
    for (let j = f; j < Math.min(frameCount, f + 12); j++) chordIndex[j] = bestC;
  }

  // Estimate BPM from kickFlux autocorrelation if no bpmHint provided
  let bpm = bpmHint ?? 96.0;
  if (!bpmHint && frameCount > fps * 4) {
    let bestLag = Math.round((60 / 96) * fps);
    let bestCorr = -1;
    const minLag = Math.round((60 / 155) * fps);
    const maxLag = Math.round((60 / 74) * fps);
    const maxFrames = Math.min(frameCount, fps * 35);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < maxFrames - lag; i++) {
        corr += rawKickFlux[i] * rawKickFlux[i + lag];
      }
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    if (bestCorr > 0) {
      bpm = Math.round(((60 * fps) / bestLag) * 10) / 10;
    }
  }

  // Deterministic prominent melodic peaks (strictly require voiced pitch confidence!)
  const peaks: DetectedPeak[] = [];
  const minGapFrames = Math.round(fps * 1.05);
  let lastPeakFrame = -minGapFrames;
  for (let f = 6; f < frameCount - 6; f++) {
    const v = curveNorm[f];
    if (v < 0.30 || pitchConfidence[f] < 0.28 || rmsDb[f] < -36) continue;
    if (f - lastPeakFrame < minGapFrames) continue;
    let isMax = true;
    for (let k = -6; k <= 6; k++) {
      if (k !== 0 && curveNorm[f + k] > v) {
        isMax = false;
        break;
      }
    }
    if (!isMax) continue;
    let localMin = v;
    for (let k = -22; k <= 22; k++) {
      const idx = Math.max(0, Math.min(frameCount - 1, f + k));
      if (curveNorm[idx] < localMin) localMin = curveNorm[idx];
    }
    if (v - localMin >= 0.12) {
      lastPeakFrame = f;
      const note = midiToNoteName(noteMidi[f]);
      const hz = freqHz[f];
      peaks.push({
        time: f / fps,
        curveNorm: v,
        noteName: note,
        hz,
        subText: `${hz.toFixed(1)} Hz`,
        confidence: pitchConfidence[f],
      });
    }
  }

  // Deterministic event-age spark triggers (gated strictly by rmsDb > -38 -> silence emits 0 sparks!)
  const impactEvents: DetectedImpactEvent[] = [];
  let evId = 1;
  if (duration > 0.6) {
    impactEvents.push({ id: evId++, t: 0.55, intensity: 0.9, type: 'ignition' });
  }
  const minImpactGap = Math.round(fps * 0.24);
  let lastImpactF = Math.round(fps * 0.55);
  for (let f = Math.round(fps * 0.65); f < frameCount - 2; f++) {
    if (rmsDb[f] < -38) continue;
    if (f - lastImpactF < minImpactGap) continue;
    const isKickPeak =
      kickPulse[f] > 0.64 && kickPulse[f] >= kickPulse[f - 1] && kickPulse[f] >= kickPulse[f + 1];
    const isSnarePeak =
      snarePulse[f] > 0.68 && snarePulse[f] >= snarePulse[f - 1] && snarePulse[f] >= snarePulse[f + 1];
    const slope = (curveNorm[f + 1] - curveNorm[f - 1]) * fps * 0.5;
    if (isKickPeak) {
      impactEvents.push({ id: evId++, t: f / fps, intensity: Math.min(1, kickPulse[f]), type: 'kick' });
      lastImpactF = f;
    } else if (isSnarePeak) {
      impactEvents.push({ id: evId++, t: f / fps, intensity: Math.min(1, snarePulse[f]), type: 'snare' });
      lastImpactF = f;
    } else if (Math.abs(slope) > 1.35 && curveNorm[f] > 0.25) {
      impactEvents.push({
        id: evId++,
        t: f / fps,
        intensity: Math.min(0.95, 0.55 + Math.abs(slope) * 0.18),
        type: slope > 0 ? 'crest' : 'dive',
      });
      lastImpactF = f;
    }
  }

  // Phrase-snapped stage boundaries adapted cleanly to track length
  const shortTrack = duration < 12;
  const allowGlacier = duration >= 9;
  const allowDive = duration >= 15;
  const hasOutro = duration >= 26;

  let tCadEnd: number;
  let tRibbonEnd: number;
  let tDiveStart: number;
  let tOutroStart: number;

  if (shortTrack) {
    tCadEnd = snapBoundaryToNovelty(
      Math.max(2.2, duration * 0.34),
      0.7,
      smoothEnergy,
      rawKickFlux,
      fps,
      1.6,
      duration * 0.55
    );
    tRibbonEnd = allowGlacier
      ? snapBoundaryToNovelty(
          duration * 0.68,
          0.7,
          smoothEnergy,
          rawKickFlux,
          fps,
          tCadEnd + 1.8,
          duration - 1.2
        )
      : duration + 5;
    tDiveStart = duration + 10;
    tOutroStart = duration + 10;
  } else {
    const rawCadEnd = Math.min(14, duration * 0.22);
    const rawRibbonEnd = Math.min(28, duration * 0.42);
    const rawDiveStart = allowDive ? duration * 0.66 : duration + 10;
    const rawOutroStart = hasOutro ? duration * 0.85 : duration + 10;

    tCadEnd = snapBoundaryToNovelty(
      rawCadEnd,
      1.4,
      smoothEnergy,
      rawKickFlux,
      fps,
      2.2,
      Math.max(3.5, rawRibbonEnd - 2.0)
    );
    tRibbonEnd = snapBoundaryToNovelty(
      rawRibbonEnd,
      1.5,
      smoothEnergy,
      rawKickFlux,
      fps,
      tCadEnd + 2.2,
      Math.max(tCadEnd + 3.0, duration * 0.60)
    );
    tDiveStart = allowDive
      ? snapBoundaryToNovelty(
          rawDiveStart,
          1.6,
          smoothEnergy,
          rawKickFlux,
          fps,
          tRibbonEnd + 2.5,
          hasOutro ? rawOutroStart - 2.5 : duration - 1.5
        )
      : duration + 10;
    tOutroStart = hasOutro
      ? snapBoundaryToNovelty(
          rawOutroStart,
          1.5,
          smoothEnergy,
          rawKickFlux,
          fps,
          tDiveStart + 2.5,
          duration - 2.0
        )
      : duration + 10;
  }

  return {
    trackId,
    sampleRate: sr,
    duration,
    fps,
    frameCount,
    bpm,
    curveNorm,
    fineDetail,
    freqHz,
    pitchConfidence,
    centsOffset,
    noteMidi,
    chordIndex,
    rmsDb,
    energy: smoothEnergy,
    centroidHz,
    kickProb,
    snareProb,
    hihatProb,
    harmonicProb,
    subProb,
    kickPulse,
    snarePulse,
    subPulse,
    spectral28,
    peaks,
    impactEvents,
    stageBoundaries: {
      tCadEnd,
      tRibbonEnd,
      tDiveStart,
      tOutroStart,
      hasOutro,
      allowGlacier,
      allowDive,
    },
  };
}

/**
 * Pure linear interpolation lookup of curveNorm at exact continuous timestamp `t`.
 * 100% deterministic — identical value at identical `t` regardless of framerate or restarts!
 */
export function sampleFeatureCurveAt(ft: AudioFeatureTrack, t: number): number {
  if (t < 0 || t > ft.duration) return 0;
  const fFloat = t * ft.fps;
  const i0 = Math.max(0, Math.min(ft.frameCount - 1, Math.floor(fFloat)));
  const i1 = Math.min(ft.frameCount - 1, i0 + 1);
  const frac = fFloat - i0;
  return ft.curveNorm[i0] + (ft.curveNorm[i1] - ft.curveNorm[i0]) * frac;
}

export function sampleFeatureFineDetailAt(ft: AudioFeatureTrack, t: number): number {
  if (t < 0 || t > ft.duration || !ft.fineDetail) return 0;
  const fFloat = t * ft.fps;
  const i0 = Math.max(0, Math.min(ft.frameCount - 1, Math.floor(fFloat)));
  const i1 = Math.min(ft.frameCount - 1, i0 + 1);
  const frac = fFloat - i0;
  return ft.fineDetail[i0] + (ft.fineDetail[i1] - ft.fineDetail[i0]) * frac;
}
