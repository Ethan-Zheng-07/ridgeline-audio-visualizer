import type { StageModePreference } from '../types/audio';

const ESTIMATE_ANCHORS: ReadonlyArray<readonly [number, number, number, number, string]> = [
  [24, 0.8, 49.9, 64.2, 'D4'],
  [59, 1.9667, 57.6, 41.5, 'D5'],
  [66, 2.2, 59.3, 60.6, ''],
  [99, 3.3, 63.5, 58.4, 'D4'],
  [105, 3.5, 64.3, 33.9, 'A5'],
  [115, 3.8333, 62.6, 67.8, ''],
  [141, 4.7, 62.0, 46.0, 'E5'],
  [144, 4.8, 63.3, 60.4, ''],
  [157, 5.2333, 68.4, 95.5, 'E5'],
  [168, 5.6, 69.0, 74.7, 'F5'],
  [174, 5.8, 69.1, 43.2, 'G5'],
  [177, 5.9, 69.5, 69.4, 'G5'],
  [180, 6.0, 69.3, 75.9, 'A4'],
  [183, 6.1, 68.1, 75.8, 'A4'],
  [189, 6.3, 66.8, 97.8, 'A4'],
  [192, 6.4, 66.0, 93.9, 'A4'],
  [210, 7.0, 65.2, 89.9, 'D4'],
  [225, 7.5, 65.4, 86.6, 'D4'],
  [230, 7.6667, 65.3, 89.2, ''],
  [240, 8.0, 65.5, 88.4, ''],
  [242, 8.0667, 65.4, 86.8, ''],
  [252, 8.4, 65.4, 90.2, 'D4'],
  [267, 8.9, 65.4, 91.9, 'D4'],
  [282, 9.4, 65.4, 89.4, 'D4'],
  [294, 9.8, 65.3, 84.6, 'E4'],
  [303, 10.1, 65.3, 86.7, ''],
  [312, 10.4, 65.4, 83.9, 'D4'],
  [315, 10.5, 65.1, 81.6, 'D4'],
  [318, 10.6, 64.9, 61.7, 'A4'],
  [321, 10.7, 65.0, 35.5, 'G5'],
  [324, 10.8, 65.0, 32.0, 'G5'],
  [326, 10.8667, 65.1, 36.6, ''],
  [330, 11.0, 65.0, 38.2, 'F5'],
  [333, 11.1, 64.6, 51.8, 'E5'],
  [336, 11.2, 63.5, 74.1, 'E5'],
  [339, 11.3, 61.1, 80.6, 'E5'],
  [342, 11.4, 57.9, 84.1, 'E5'],
  [345, 11.5, 54.0, 87.0, 'E5'],
  [346, 11.5333, 52.5, 85.0, ''],
  [348, 11.6, 49.5, 82.4, 'D4'],
  [351, 11.7, 44.7, 82.7, 'D4'],
  [353, 11.7667, 41.3, 78.0, ''],
  [354, 11.8, 39.5, 71.8, 'D4'],
  [357, 11.9, 34.7, 49.5, 'A4'],
  [360, 12.0, 31.3, 41.5, 'A4'],
  [361, 12.0333, 30.4, 35.3, ''],
  [367, 12.2333, 29.8, 38.1, ''],
  [369, 12.3, 30.8, 56.8, 'D4'],
  [372, 12.4, 32.0, 62.4, 'D4'],
  [373, 12.4333, 32.4, 60.9, ''],
  [375, 12.5, 33.1, 59.1, 'D4'],
  [378, 12.6, 33.6, 61.3, 'D4'],
  [380, 12.6667, 33.5, 55.3, ''],
  [381, 12.7, 33.4, 55.7, 'D4'],
  [384, 12.8, 33.4, 55.8, 'D4'],
  [393, 13.1, 33.3, 42.1, 'F5'],
  [394, 13.1333, 33.4, 50.7, ''],
  [396, 13.2, 33.2, 48.3, 'F5'],
  [399, 13.3, 33.2, 48.5, 'F5'],
  [402, 13.4, 33.2, 46.1, 'F5'],
  [405, 13.5, 32.7, 38.2, 'A4'],
  [408, 13.6, 31.9, 37.0, 'A4'],
  [411, 13.7, 30.7, 54.7, 'A4'],
  [414, 13.8, 28.8, 44.7, 'A4'],
  [415, 13.8333, 28.1, 32.7, ''],
];

function encodeWav16(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const buf = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  let off = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 32768 : s * 32767, true);
    off += 2;
  }
  return new Uint8Array(buf);
}

function makeDrumOnlyWav(sr = 22050, dur = 3.0): Uint8Array {
  const n = Math.floor(sr * dur);
  const out = new Float32Array(n);
  for (let hitT = 0.25; hitT < dur - 0.1; hitT += 0.5) {
    const start = Math.floor(hitT * sr);
    const len = Math.floor(0.18 * sr);
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / sr;
      // Pure 58Hz sine kick pitch-drop (no harmonic overtone series)
      const f = 54 + 65 * Math.exp(-t * 38);
      out[start + i] += Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 22) * 0.85;
    }
  }
  return encodeWav16(out, sr);
}

function makeMelodyWav(sr = 22050, dur = 4.0): Uint8Array {
  const n = Math.floor(sr * dur);
  const out = new Float32Array(n);
  const freqs = [110.0, 220.0, 440.0, 659.25]; // A2, A3, A4, E5
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const seg = Math.min(3, Math.floor(t));
    const f = freqs[seg];
    out[i] =
      (Math.sin(2 * Math.PI * f * t) * 0.52 +
        Math.sin(2 * Math.PI * 2 * f * t) * 0.28 +
        Math.sin(2 * Math.PI * 3 * f * t) * 0.14) *
      0.8;
  }
  return encodeWav16(out, sr);
}

function makeSilenceGapWav(sr = 22050, dur = 4.5): Uint8Array {
  const n = Math.floor(sr * dur);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (t < 1.4 || t > 3.1) {
      out[i] =
        (Math.sin(2 * Math.PI * 440 * t) * 0.5 +
          Math.sin(2 * Math.PI * 880 * t) * 0.25 +
          Math.sin(2 * Math.PI * 1320 * t) * 0.12) *
        0.75;
    }
  }
  return encodeWav16(out, sr);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runInAppQaSuite(): Promise<Record<string, unknown>> {
  const dbg = window.__SAVING_LIGHT_DEBUG__;
  if (!dbg) throw new Error('Debug API not available');

  // Wait for reference track offline features
  for (let i = 0; i < 60 && !dbg.getTelemetry().featureTrackReady; i++) {
    await sleep(100);
  }

  dbg.selectTrack(0, false);
  dbg.setStagePref('AUTO');
  await sleep(60);

  const dxs: number[] = [];
  const dys: number[] = [];
  const prioritySet = new Set([189, 230, 242, 282, 346, 373]);
  const priorityRows: Record<string, unknown> = {};
  const noteMismatches: Array<{ frame: number; got: string; want: string }> = [];
  let maxRidgeFitAfter195 = 0;
  let maxAbsDx = 0;
  let maxAbsDy = 0;

  for (const [fr, clipS, rx, ry, obsNote] of ESTIMATE_ANCHORS) {
    dbg.seekFrame(fr);
    const tel = dbg.getTelemetry();
    const sx = tel.scene?.headScreenPct[0] ?? 0;
    const sy = tel.scene?.headScreenPct[1] ?? 0;
    const dx = Number((sx - rx).toFixed(2));
    const dy = Number((sy - ry).toFixed(2));
    dxs.push(Math.abs(dx));
    dys.push(Math.abs(dy));
    maxAbsDx = Math.max(maxAbsDx, Math.abs(dx));
    maxAbsDy = Math.max(maxAbsDy, Math.abs(dy));

    if (fr >= 195 && tel.scene) {
      maxRidgeFitAfter195 = Math.max(maxRidgeFitAfter195, tel.scene.ridgeFitMaxPx);
    }
    if (obsNote && tel.frame.noteName !== obsNote) {
      noteMismatches.push({ frame: fr, got: tel.frame.noteName, want: obsNote });
    }
    if (prioritySet.has(fr)) {
      priorityRows[`f${fr}`] = {
        clipS,
        pred: [sx, sy],
        ref: [rx, ry],
        err: [dx, dy],
        note: tel.frame.noteName,
        chord: tel.frame.chordName,
        ridgeFitMaxPx: tel.scene?.ridgeFitMaxPx,
        sparks: tel.scene?.activeSparkCount,
        bar1: tel.scene?.bar1ScreenPct,
        bar2: tel.scene?.bar2ScreenPct,
      };
    }
  }

  dxs.sort((a, b) => a - b);
  dys.sort((a, b) => a - b);

  // Ignition f24 vs f26 & end f419
  dbg.seekFrame(24);
  const f24 = dbg.getTelemetry().frame;
  dbg.seekFrame(26);
  const f26 = dbg.getTelemetry().frame;
  dbg.seekFrame(419);
  const f419 = dbg.getTelemetry();

  // Pause & Seek determinism at f346
  dbg.seekFrame(346);
  const t1 = dbg.getTelemetry();
  await sleep(600);
  const t2 = dbg.getTelemetry();
  dbg.seekFrame(242);
  dbg.seekFrame(346);
  const t3 = dbg.getTelemetry();
  const pauseSeekIdentical =
    JSON.stringify(t1.scene?.headScreenPct) === JSON.stringify(t2.scene?.headScreenPct) &&
    JSON.stringify(t1.scene?.headScreenPct) === JSON.stringify(t3.scene?.headScreenPct) &&
    t1.scene?.activeSparkCount === t2.scene?.activeSparkCount &&
    t1.scene?.activeSparkCount === t3.scene?.activeSparkCount &&
    t1.frame.listeningCardOpacity === t3.frame.listeningCardOpacity;

  // Stage locks at f242
  dbg.seekFrame(242);
  const lockResults: Record<string, string> = {};
  for (const mode of ['S01_CAD', 'S02_RIBBON', 'S03_GLACIER', 'S04_DIVE', 'AUTO'] as StageModePreference[]) {
    dbg.setStagePref(mode);
    lockResults[mode] = dbg.getTelemetry().frame.stageId;
  }

  // Generic local WAV tests
  const waitFeature = async (name: string, bytes: Uint8Array) => {
    dbg.loadLocalFile(name, bytes, 'audio/wav');
    for (let i = 0; i < 60; i++) {
      await sleep(80);
      if (dbg.getTelemetry().featureTrackReady) break;
    }
  };

  await waitFeature('qa-drum-only.wav', makeDrumOnlyWav());
  const drumSamples = [1.05, 1.55, 2.05].map((sec) => {
    dbg.seekTime(sec);
    const f = dbg.getTelemetry().frame;
    return { t: sec, pitchNorm: Number(f.pitchNorm.toFixed(3)), note: f.noteName, conf: Number(f.pitchConfidence.toFixed(3)) };
  });

  await waitFeature('qa-melody.wav', makeMelodyWav());
  const melodySamples = [0.65, 1.5, 2.5, 3.5].map((sec) => {
    dbg.seekTime(sec);
    const f = dbg.getTelemetry().frame;
    return { t: sec, note: f.noteName, hz: Number(f.frequencyHz.toFixed(1)), pitchNorm: Number(f.pitchNorm.toFixed(3)), conf: Number(f.pitchConfidence.toFixed(3)) };
  });

  await waitFeature('qa-silence.wav', makeSilenceGapWav());
  dbg.seekTime(2.25);
  const silenceMid = dbg.getTelemetry();

  // Restore built-in track 0
  dbg.selectTrack(0, false);
  dbg.setStagePref('AUTO');
  dbg.seekFrame(242);

  return {
    viewport: t1.scene?.viewport,
    anchorsSummary: {
      count: ESTIMATE_ANCHORS.length,
      medianAbsDx: dxs[dxs.length >> 1],
      medianAbsDy: dys[dys.length >> 1],
      maxAbsDx: Number(maxAbsDx.toFixed(2)),
      maxAbsDy: Number(maxAbsDy.toFixed(2)),
      maxRidgeFitPxAfter195: Number(maxRidgeFitAfter195.toFixed(3)),
      noteMismatches,
    },
    priorityRows,
    ignition: {
      f24: { preGlow: Number(f24.preGlow.toFixed(3)), chord: f24.chordName, note: f24.noteName, kick: f24.kickActive, snare: f24.snareActive, sub: f24.subActive },
      f26: { chord: f26.chordName, note: f26.noteName, kick: f26.kickActive, snare: f26.snareActive, sub: f26.subActive },
      f419: { note: f419.frame.noteName, chord: f419.frame.chordName, dot: f419.scene?.headScreenPct, listenCount: f419.frame.listeningVisibleCount },
    },
    pauseSeekDeterminism: {
      identical: pauseSeekIdentical,
      f346Sparks: [t1.scene?.activeSparkCount, t2.scene?.activeSparkCount, t3.scene?.activeSparkCount],
      f346ListenOp: [Number(t1.frame.listeningCardOpacity.toFixed(3)), Number(t3.frame.listeningCardOpacity.toFixed(3))],
    },
    stageLocks: lockResults,
    genericAudio: {
      drumOnly: drumSamples,
      melodyLowToHigh: melodySamples,
      silenceMid: {
        rmsDb: Number(silenceMid.frame.rmsDb.toFixed(1)),
        note: silenceMid.frame.noteName,
        pitchNorm: Number(silenceMid.frame.pitchNorm.toFixed(3)),
        sparks: silenceMid.scene?.activeSparkCount,
      },
    },
  };
}
