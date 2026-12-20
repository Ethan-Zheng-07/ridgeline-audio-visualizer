import type {
  AudioAnalysisFrame,
  AudioTrack,
  ListeningCardItem,
  StageModePreference,
  VisualStageId,
} from '../types/audio';
import {
  CHORD_NAMES,
  midiToNoteName,
  sampleFeatureCurveAt,
  type AudioFeatureTrack,
} from './OfflineAudioAnalyzer';
import {
  SAVING_LIGHT_BPM,
  SAVING_LIGHT_CLIP_END_T,
  SAVING_LIGHT_IGNITION_T,
  sampleSavingLightHeight,
  sampleSavingLightScore,
} from './savingLightScore';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Timestamped live curve ring buffer used ONLY while a generic/local track is still
 * decoding offline or when a remote non-CORS stream prevents ArrayBuffer access.
 * Once offline `AudioFeatureTrack` arrives, smoothly crossfades over 0.4s.
 */
export class LiveCurveFallback {
  private times: Float64Array;
  private values: Float32Array;
  private count = 0;
  private capacity: number;
  private featureReadyAtWallMs: number | null = null;
  private hadLiveSamples = false;

  constructor(capacity = 600) {
    this.capacity = capacity;
    this.times = new Float64Array(capacity);
    this.values = new Float32Array(capacity);
  }

  public reset() {
    this.count = 0;
    this.featureReadyAtWallMs = null;
    this.hadLiveSamples = false;
  }

  public markFeatureReady(nowMs: number) {
    if (this.featureReadyAtWallMs === null) {
      this.featureReadyAtWallMs = nowMs;
    }
  }

  public getFeatureBlendWeight(nowMs: number): number {
    if (!this.hadLiveSamples || this.featureReadyAtWallMs === null) return 1.0;
    const elapsedSec = Math.max(0, (nowMs - this.featureReadyAtWallMs) / 1000);
    return smoothstep(0.0, 0.4, elapsedSec);
  }

  public push(t: number, val: number) {
    this.hadLiveSamples = true;
    // If user jumped backwards, clear future timestamps
    if (this.count > 0 && t < this.times[this.count - 1] - 0.15) {
      this.count = 0;
    }
    if (this.count > 0 && Math.abs(t - this.times[this.count - 1]) < 0.008) {
      this.values[this.count - 1] = val;
      return;
    }
    if (this.count < this.capacity) {
      this.times[this.count] = t;
      this.values[this.count] = val;
      this.count++;
    } else {
      // Shift left by 64 slots amortized
      const shift = 64;
      this.times.copyWithin(0, shift);
      this.values.copyWithin(0, shift);
      this.count -= shift;
      this.times[this.count] = t;
      this.values[this.count] = val;
      this.count++;
    }
  }

  public sample(t: number): number {
    if (this.count === 0) return 0;
    if (t <= this.times[0]) return this.times[0] - t > 0.35 ? 0 : this.values[0];
    if (t >= this.times[this.count - 1]) {
      return t - this.times[this.count - 1] > 0.35 ? 0 : this.values[this.count - 1];
    }
    let lo = 0;
    let hi = this.count - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.times[mid] <= t) lo = mid;
      else hi = mid;
    }
    const dt = Math.max(1e-5, this.times[hi] - this.times[lo]);
    const frac = (t - this.times[lo]) / dt;
    return this.values[lo] + (this.values[hi] - this.values[lo]) * frac;
  }
}

export function isStrictSavingLightRef(track: AudioTrack | null): boolean {
  return Boolean(track && track.id === 'builtin-saving-light' && track.isSavingLightRef);
}

/**
 * Pure deterministic curve sampler at exact continuous timestamp `t` (seconds).
 *  - Reference track returns exact SIGNED elevation relative to D4 baseline (`[-0.20, 0.96]`).
 *  - Generic tracks return strictly bounded `[0, 0.92]` from decoded PCM features,
 *    with optional timestamped live ring-buffer fallback and 0.4s smooth handoff.
 */
export function sampleDeterministicCurveHeight(
  featureTrack: AudioFeatureTrack | null,
  track: AudioTrack | null,
  t: number,
  liveFallback?: LiveCurveFallback | null,
  nowMs = 0,
  allowLookahead = false
): number {
  if (isStrictSavingLightRef(track)) {
    if (t < SAVING_LIGHT_IGNITION_T) return 0.0;
    return sampleSavingLightHeight(t, allowLookahead);
  }

  if (t < 0.55) return 0.0;

  if (featureTrack) {
    const det = Math.max(0, Math.min(0.92, sampleFeatureCurveAt(featureTrack, t)));
    if (liveFallback) {
      const w = liveFallback.getFeatureBlendWeight(nowMs);
      if (w < 0.999) {
        const liveV = Math.max(0, Math.min(0.92, liveFallback.sample(t)));
        return liveV * (1 - w) + det * w;
      }
    }
    return det;
  }

  if (liveFallback) {
    return Math.max(0, Math.min(0.92, liveFallback.sample(t)));
  }

  return 0.0;
}

export class PitchAndBeatAnalyzer {
  private freqData: Uint8Array;
  private timeData: Float32Array;
  private spectralBands = new Float32Array(28);
  public readonly liveFallback = new LiveCurveFallback(720);

  private smoothFallbackPitch = 293.7;
  private smoothFallbackNorm = 0.0;

  constructor(fftSize = 4096) {
    this.freqData = new Uint8Array(fftSize / 2);
    this.timeData = new Float32Array(fftSize);
  }

  public resetForTrack(_trackId: string) {
    this.spectralBands.fill(0);
    this.liveFallback.reset();
    this.smoothFallbackPitch = 293.7;
    this.smoothFallbackNorm = 0.0;
  }

  /**
   * 100% deterministic acoustic frame readout at exact `currentTime` when `featureTrack` is decoded.
   * For generic tracks still decoding (or non-CORS streams), falls back seamlessly to timestamped live FFT.
   */
  public analyze(
    featureTrack: AudioFeatureTrack | null,
    analyser: AnalyserNode | null,
    sampleRate: number,
    track: AudioTrack | null,
    currentTime: number,
    duration: number,
    isPlaying: boolean,
    dt: number,
    stagePref: StageModePreference
  ): AudioAnalysisFrame {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const isRef = isStrictSavingLightRef(track);
    const safeDur = Math.max(1, duration || featureTrack?.duration || track?.duration || 14);
    const tClamped = isRef
      ? Math.max(0, Math.min(SAVING_LIGHT_CLIP_END_T, currentTime))
      : Math.max(0, Math.min(safeDur, currentTime));

    let rmsDb = -48;
    let energy = 0;
    let spectralCentroidHz = 640;
    let kickProb = 0;
    let snareProb = 0;
    let hihatProb = 0;
    let harmonicProb = 0;
    let subProb = 0;
    let kickPulse = 0;
    let snarePulse = 0;
    let subPulse = 0;
    let liveFreqHz = 0;
    let liveCents = 0;
    let liveNoteName = '--';
    let liveChordName = '—';
    let pitchConfidence = 0;

    if (featureTrack) {
      this.liveFallback.markFeatureReady(nowMs);
      const fFloat = tClamped * featureTrack.fps;
      const i0 = Math.max(0, Math.min(featureTrack.frameCount - 1, Math.floor(fFloat)));
      const i1 = Math.min(featureTrack.frameCount - 1, i0 + 1);
      const frac = fFloat - i0;
      const lerpArr = (arr: Float32Array) => arr[i0] + (arr[i1] - arr[i0]) * frac;

      rmsDb = lerpArr(featureTrack.rmsDb);
      energy = lerpArr(featureTrack.energy);
      spectralCentroidHz = Math.round(lerpArr(featureTrack.centroidHz));
      kickProb = lerpArr(featureTrack.kickProb);
      snareProb = lerpArr(featureTrack.snareProb);
      hihatProb = lerpArr(featureTrack.hihatProb);
      harmonicProb = lerpArr(featureTrack.harmonicProb);
      subProb = lerpArr(featureTrack.subProb);
      kickPulse = lerpArr(featureTrack.kickPulse);
      snarePulse = lerpArr(featureTrack.snarePulse);
      subPulse = lerpArr(featureTrack.subPulse);
      pitchConfidence = lerpArr(featureTrack.pitchConfidence);

      if (rmsDb > -40 && pitchConfidence >= 0.24) {
        liveFreqHz = lerpArr(featureTrack.freqHz);
        liveCents = Math.round(lerpArr(featureTrack.centsOffset));
        liveNoteName = midiToNoteName(featureTrack.noteMidi[i0]);
      } else {
        liveFreqHz = 0;
        liveCents = 0;
        liveNoteName = '--';
      }

      const cIdx = featureTrack.chordIndex[i0];
      liveChordName = cIdx === 255 ? '—' : (CHORD_NAMES[cIdx] ?? '—');

      const base0 = i0 * 28;
      const base1 = i1 * 28;
      for (let b = 0; b < 28; b++) {
        this.spectralBands[b] =
          featureTrack.spectral28[base0 + b] +
          (featureTrack.spectral28[base1 + b] - featureTrack.spectral28[base0 + b]) * frac;
      }
    } else if (analyser && isPlaying) {
      // Live FFT fallback while offline decode is running or on non-CORS stream
      analyser.getByteFrequencyData(this.freqData as Uint8Array<ArrayBuffer>);
      analyser.getFloatTimeDomainData(this.timeData as Float32Array<ArrayBuffer>);
      let sumSq = 0;
      for (let i = 0; i < this.timeData.length; i += 2) {
        sumSq += this.timeData[i] * this.timeData[i];
      }
      const rms = Math.sqrt(sumSq / (this.timeData.length / 2));
      rmsDb = rms > 1e-5 ? Math.max(-48, Math.min(0, 20 * Math.log10(rms * 2.2))) : -48;
      energy = Math.min(1, rms * 3.8);

      const hzPerBin = (sampleRate / 2) / this.freqData.length;
      const minLog = Math.log(38);
      const maxLog = Math.log(14000);
      for (let b = 0; b < 28; b++) {
        const f0 = Math.exp(minLog + (b / 28) * (maxLog - minLog));
        const f1 = Math.exp(minLog + ((b + 1) / 28) * (maxLog - minLog));
        const b0 = Math.max(1, Math.floor(f0 / hzPerBin));
        const b1 = Math.min(this.freqData.length - 1, Math.max(b0, Math.ceil(f1 / hzPerBin)));
        let pk = 0;
        for (let i = b0; i <= b1; i++) pk = Math.max(pk, this.freqData[i] / 255);
        this.spectralBands[b] = pk;
      }

      // Simple live harmonic pitch estimate in 85..1000 Hz
      const minB = Math.max(4, Math.floor(85 / hzPerBin));
      const maxB = Math.min(Math.floor(this.freqData.length / 3) - 2, Math.floor(1000 / hzPerBin));
      let bestB = minB;
      let bestS = 0;
      let sumS = 0;
      for (let i = minB; i <= maxB; i++) {
        const m1 = this.freqData[i] / 255;
        const m2 = this.freqData[i * 2] / 255;
        const m3 = this.freqData[i * 3] / 255;
        const sc = m1 * (0.45 + m2 * 2.8 + m3 * 1.8);
        sumS += sc;
        if (sc > bestS) {
          bestS = sc;
          bestB = i;
        }
      }
      const avgS = sumS / Math.max(1, maxB - minB + 1);
      pitchConfidence = avgS > 1e-4 && rmsDb > -39 ? Math.min(1, bestS / (avgS * 8.5)) : 0;

      if (rmsDb > -39 && pitchConfidence > 0.28) {
        const candHz = bestB * hzPerBin;
        this.smoothFallbackPitch += (candHz - this.smoothFallbackPitch) * Math.min(1, safeDt * 10);
        const midiF = 69 + 12 * Math.log2(Math.max(70, this.smoothFallbackPitch) / 440);
        const m = Math.max(36, Math.min(96, Math.round(midiF)));
        liveFreqHz = this.smoothFallbackPitch;
        liveNoteName = midiToNoteName(m);
        liveCents = Math.max(-50, Math.min(50, Math.round((midiF - m) * 100)));
        const pitchNormLive = Math.max(0, Math.min(0.88, (midiF - 52) / 30)) * smoothstep(-40, -26, rmsDb);
        this.smoothFallbackNorm += (pitchNormLive - this.smoothFallbackNorm) * Math.min(1, safeDt * 9);
      } else {
        this.smoothFallbackNorm += (0 - this.smoothFallbackNorm) * Math.min(1, safeDt * 6);
      }

      if (!isRef) {
        this.liveFallback.push(tClamped, this.smoothFallbackNorm);
      }
      harmonicProb = Math.min(0.95, pitchConfidence * 0.85);
      kickProb = Math.min(0.95, (this.spectralBands[1] + this.spectralBands[2]) * 0.5);
      snareProb = Math.min(0.95, (this.spectralBands[10] + this.spectralBands[12]) * 0.5);
      hihatProb = Math.min(0.95, (this.spectralBands[22] + this.spectralBands[25]) * 0.5);
      subProb = Math.min(0.95, this.spectralBands[0]);
    } else {
      this.spectralBands.fill(0);
    }

    const bpm = track?.bpmHint ?? featureTrack?.bpm ?? (isRef ? SAVING_LIGHT_BPM : 96.0);
    const beatDur = 60 / bpm;

    const pitchNorm = sampleDeterministicCurveHeight(
      featureTrack,
      track,
      tClamped,
      isRef ? null : this.liveFallback,
      nowMs
    );

    let displayT = tClamped;
    let ignitionTime = tClamped - 0.55;
    let preGlow = 0;
    let noteName = liveNoteName;
    let frequencyHz = liveFreqHz;
    let centsOffset = liveCents;
    let chordName = liveChordName;
    let stageId: VisualStageId = 'S01_CAD';
    let stageTitle = 'S01 // CAD OSCILLOSCOPE';
    let cadOpacity = 1;
    let ribbonSpread = 0;
    let mountainBlend = 0;
    let diveBlend = 0;
    let seismicWeight = 1;
    let valleyTextBar = 'BAR 03';
    let valleyTextSub = `${chordName === '—' ? 'LIVE' : chordName.toUpperCase()} · ${Math.round(bpm)} BPM`;
    let listeningCardVisible = false;
    let listeningCardOpacity = 0;
    let listeningCardTitle = 'LISTEN // LIVE ANALYSIS';
    let listeningItems: ListeningCardItem[] = [];

    if (isRef) {
      const ref = sampleSavingLightScore(tClamped);
      displayT = Math.max(0, tClamped - SAVING_LIGHT_IGNITION_T);
      ignitionTime = tClamped - SAVING_LIGHT_IGNITION_T;
      preGlow = ref.preGlow;
      noteName = ref.noteName;
      frequencyHz = ref.frequencyHz;
      centsOffset = 0;
      pitchConfidence = 1.0;
      chordName = ref.chordName;
      stageId = ref.stageId;
      stageTitle = ref.stageTitle;
      cadOpacity = ref.cadOpacity;
      ribbonSpread = ref.ribbonSpread;
      mountainBlend = ref.mountainBlend;
      diveBlend = ref.diveBlend;
      seismicWeight = ref.seismicWeight;
      valleyTextBar = ref.valleyTextBar;
      valleyTextSub = ref.valleyTextSub;
      listeningCardVisible = ref.listeningCardVisible;
      listeningCardOpacity = ref.listeningCardOpacity;
      listeningCardTitle = ref.listeningCardTitle;
      listeningItems = ref.listeningItems;

      // Exact frame-26 (t=0.8667) tri-indicator impact flash (hollow at frame 24-25, solid gold at frame 26)
      if (ignitionTime >= 0 && ignitionTime < 0.22) {
        const imp = 1 - ignitionTime / 0.22;
        subPulse = Math.max(subPulse, imp);
        kickPulse = Math.max(kickPulse, 0.92 * imp);
        snarePulse = Math.max(snarePulse, 0.85 * imp);
      } else if (ignitionTime < 0) {
        // Pre-ignition silence: keep KICK/SNARE/SUB cleanly hollow at frames 0..25
        kickPulse = 0;
        snarePulse = 0;
        subPulse = 0;
        kickProb *= 0.2;
        snareProb *= 0.2;
        subProb *= 0.2;
      }
    } else {
      ignitionTime = tClamped - 0.55;
      displayT = Math.max(0, ignitionTime);
      preGlow =
        tClamped >= 0.44
          ? smoothstep(0.44, 0.52, tClamped) * (1 - smoothstep(0.55, 0.68, tClamped))
          : 0;

      if (ignitionTime >= 0 && ignitionTime < 0.22 && rmsDb > -38) {
        subPulse = Math.max(subPulse, 1 - ignitionTime / 0.22);
      }

      const sb = featureTrack?.stageBoundaries ?? {
        tCadEnd: Math.min(14, safeDur * 0.22),
        tRibbonEnd: safeDur < 12 ? safeDur + 5 : Math.min(28, safeDur * 0.42),
        tDiveStart: safeDur < 15 ? safeDur + 10 : safeDur * 0.66,
        tOutroStart: safeDur >= 26 ? safeDur * 0.85 : safeDur + 10,
        hasOutro: safeDur >= 26,
        allowGlacier: safeDur >= 9,
        allowDive: safeDur >= 15,
      };

      if (tClamped < 0.55) {
        stageId = 'S00_SEED';
        stageTitle = 'S00 // SEED IGNITION';
        cadOpacity = 0;
        ribbonSpread = 0;
        mountainBlend = 0;
        diveBlend = 0;
        seismicWeight = 0;
      } else if (!sb.hasOutro || tClamped < sb.tOutroStart) {
        cadOpacity = 1 - smoothstep(sb.tCadEnd - 0.8, sb.tCadEnd + 0.6, tClamped);
        ribbonSpread = smoothstep(sb.tCadEnd - 0.5, sb.tCadEnd + 1.8, tClamped);
        mountainBlend = sb.allowGlacier
          ? smoothstep(sb.tRibbonEnd - 0.8, sb.tRibbonEnd + 1.6, tClamped)
          : 0;
        diveBlend = sb.allowDive
          ? smoothstep(sb.tDiveStart, sb.tDiveStart + 2.2, tClamped)
          : 0;
        seismicWeight = 1 - smoothstep(sb.tCadEnd - 0.9, sb.tCadEnd - 0.1, tClamped);

        if (tClamped < sb.tCadEnd) {
          stageId = 'S01_CAD';
          stageTitle = 'S01 // CAD OSCILLOSCOPE';
        } else if (!sb.allowGlacier || tClamped < sb.tRibbonEnd) {
          stageId = 'S02_RIBBON';
          stageTitle = 'S02 // 3D WAVE FIELD';
        } else if (!sb.allowDive || tClamped < sb.tDiveStart) {
          stageId = 'S03_GLACIER';
          stageTitle = 'S03 // GLACIAL RIDGELINE';
        } else {
          stageId = 'S04_DIVE';
          stageTitle = 'S04 // PEAK FLYBY';
        }
      } else {
        const outP = (tClamped - sb.tOutroStart) / Math.max(1, safeDur - sb.tOutroStart);
        diveBlend = Math.max(0, 1 - smoothstep(0, 0.25, outP));
        mountainBlend = 1 - smoothstep(0.15, 0.55, outP);
        ribbonSpread = 1 - smoothstep(0.45, 0.82, outP);
        cadOpacity = smoothstep(0.68, 0.92, outP);
        seismicWeight = smoothstep(0.75, 0.95, outP) * 0.45;
        stageId = outP < 0.5 ? 'S03_GLACIER' : outP < 0.8 ? 'S02_RIBBON' : 'S01_CAD';
        stageTitle = outP < 0.5 ? 'OUTRO // GLACIAL FADE' : 'OUTRO // CAD RETURN';
      }

      const barNumLive = Math.floor(displayT / (beatDur * 4)) + 1;
      valleyTextBar = `BAR ${String(barNumLive).padStart(2, '0')}`;
      const keyStr = track?.keyHint ? track.keyHint.toUpperCase() : chordName !== '—' ? chordName.toUpperCase() : 'SPECTRUM';
      valleyTextSub = `${keyStr} · ${Math.round(bpm)} BPM`;

      // Factual, confidence-gated listening notes for generic tracks (no fabricated "最高音" or false chords!)
      if (featureTrack && featureTrack.peaks.length > 0 && mountainBlend > 0.6) {
        const confidentPeaks = featureTrack.peaks
          .filter((p) => p.time >= sb.tRibbonEnd * 0.9 && p.confidence >= 0.34)
          .slice(0, 4);
        listeningItems = confidentPeaks.map((pk, idx) => {
          const op = smoothstep(pk.time, pk.time + 0.3, tClamped);
          return {
            id: `det-pk-${idx}`,
            headline:
              idx === 0
                ? `主声部抬升 · ${pk.noteName}`
                : idx === 1
                  ? `乐段高能峰 · ${pk.noteName}`
                  : idx === 2
                    ? `高频轮廓峰 · ${pk.noteName}`
                    : `乐句过渡峰 · ${pk.noteName}`,
            subline: `PEAK · ${pk.noteName} · ${pk.hz.toFixed(1)} Hz · T=${pk.time.toFixed(1)}s`,
            appearAt: pk.time,
            visible: op > 0.01,
            opacity: op,
          };
        });
        listeningCardOpacity = listeningItems.reduce((m, it) => Math.max(m, it.opacity ?? 0), 0);
        listeningCardVisible = listeningCardOpacity > 0.01;
        listeningCardTitle = `LISTEN // BAR ${String(Math.max(1, barNumLive - 1)).padStart(2, '0')} – ${String(barNumLive + 1).padStart(2, '0')}`;
      }
    }

    if (stagePref !== 'AUTO') {
      if (stagePref === 'S01_CAD') {
        stageId = 'S01_CAD';
        stageTitle = 'S01 // CAD OSCILLOSCOPE [LOCK]';
        cadOpacity = 1;
        ribbonSpread = 0;
        mountainBlend = 0;
        diveBlend = 0;
        seismicWeight = 1;
      } else if (stagePref === 'S02_RIBBON') {
        stageId = 'S02_RIBBON';
        stageTitle = 'S02 // 3D WAVE FIELD [LOCK]';
        cadOpacity = 0;
        ribbonSpread = 1;
        mountainBlend = 0;
        diveBlend = 0;
        seismicWeight = 0;
      } else if (stagePref === 'S03_GLACIER') {
        stageId = 'S03_GLACIER';
        stageTitle = 'S03 // GLACIAL RIDGELINE [LOCK]';
        cadOpacity = 0;
        ribbonSpread = 1;
        mountainBlend = 1;
        diveBlend = 0;
        seismicWeight = 0;
      } else if (stagePref === 'S04_DIVE') {
        stageId = 'S04_DIVE';
        stageTitle = 'S04 // PEAK FLYBY [LOCK]';
        cadOpacity = 0;
        ribbonSpread = 1;
        mountainBlend = 1;
        diveBlend = 1;
        seismicWeight = 0;
      }
    }

    const totalBeats = Math.max(0, displayT) / beatDur;
    const barNumber = Math.floor(totalBeats / 4) + 1;
    const beatInBar = Math.floor(totalBeats % 4) + 1;
    const barFloat = `${barNumber}.${beatInBar}`;

    const evs = {
      kick: Number(kickProb.toFixed(2)),
      snare: Number(snareProb.toFixed(2)),
      hihat: Number(hihatProb.toFixed(2)),
      harmonicF0: Number(harmonicProb.toFixed(2)),
      subImpact: Number(subProb.toFixed(2)),
    };

    const pairs: Array<[AudioAnalysisFrame['dominantEvent'], number]> = [
      ['kick', evs.kick],
      ['snare', evs.snare],
      ['hihat', evs.hihat],
      ['harmonicF0', evs.harmonicF0],
      ['subImpact', evs.subImpact],
    ];
    pairs.sort((a, b) => b[1] - a[1]);

    return {
      currentTime: tClamped,
      duration: safeDur,
      displayT,
      bpm,
      barNumber,
      beatInBar,
      barFloat,
      frameIndex: Math.floor(displayT * 60),
      noteName,
      frequencyHz,
      centsOffset,
      pitchNorm,
      pitchConfidence,
      chordName,
      actLabel: isRef ? 'ACT I · ELECTRONIC PULSE' : 'PCM · DETERMINISTIC ENGINE',
      events: evs,
      dominantEvent: pairs[0][0],
      kickPulse,
      snarePulse,
      subImpactPulse: subPulse,
      spectralBands: this.spectralBands,
      spectralCentroidHz,
      rmsDb,
      energy,
      stageId,
      stageTitle,
      ignitionTime,
      preGlow,
      cadOpacity,
      ribbonSpread,
      mountainBlend,
      diveBlend,
      seismicWeight,
      valleyTextBar,
      valleyTextSub,
      listeningCardTitle,
      listeningCardVisible,
      listeningCardOpacity,
      listeningItems,
      waveformEnergy: energy,
      isPlaying,
    };
  }
}
