/**
 * Synthesizes an atmospheric, dynamic 42-second electronic-cinematic demo track
 * ("Ridgeline Nocturne · 96 BPM · Dm") into an offline WAV Blob URL so users can
 * immediately test a full-length 5-stage + symmetric outro progression offline.
 */
let sharedShowcaseUrl: string | null = null;

export function getSharedSynthShowcaseUrl(): string {
  if (!sharedShowcaseUrl) {
    sharedShowcaseUrl = createSynthShowcaseUrl();
  }
  return sharedShowcaseUrl;
}

export function createSynthShowcaseUrl(): string {
  const sampleRate = 44100;
  const bpm = 96;
  const beatDur = 60 / bpm; // 0.625s
  const totalBeats = 68; // 42.5 seconds (17 bars)
  const duration = totalBeats * beatDur;
  const numSamples = Math.floor(sampleRate * duration);
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  const noteHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

  // D minor melodic phrase (D4=62, F4=65, A4=69, D5=74, E5=76, F5=77, G5=79, A5=81)
  const melodyEvents: Array<{ beat: number; len: number; midi: number; amp: number }> = [
    // Intro CAD beats (bars 1-3)
    { beat: 1.0, len: 1.5, midi: 62, amp: 0.32 },
    { beat: 3.0, len: 0.75, midi: 74, amp: 0.42 },
    { beat: 4.0, len: 1.5, midi: 62, amp: 0.30 },
    { beat: 6.5, len: 0.75, midi: 77, amp: 0.44 },
    { beat: 8.0, len: 1.5, midi: 62, amp: 0.30 },
    // 3D Ribbon wave swells (bars 4-7)
    { beat: 12.0, len: 1.0, midi: 81, amp: 0.48 },
    { beat: 14.0, len: 1.0, midi: 76, amp: 0.44 },
    { beat: 16.0, len: 1.25, midi: 77, amp: 0.46 },
    { beat: 18.0, len: 1.25, midi: 79, amp: 0.50 },
    { beat: 20.0, len: 2.0, midi: 69, amp: 0.38 },
    // Glacial Valley pedal bass calm (bars 8-10)
    { beat: 24.0, len: 3.5, midi: 62, amp: 0.26 },
    { beat: 28.0, len: 3.5, midi: 62, amp: 0.28 },
    // Lone Peak dramatic leaps (bars 11-14)
    { beat: 34.0, len: 1.0, midi: 79, amp: 0.52 },
    { beat: 36.0, len: 0.8, midi: 77, amp: 0.48 },
    { beat: 37.5, len: 1.5, midi: 81, amp: 0.56 },
    { beat: 40.0, len: 1.0, midi: 74, amp: 0.46 },
    { beat: 42.0, len: 1.0, midi: 79, amp: 0.50 },
    { beat: 44.0, len: 1.5, midi: 81, amp: 0.54 },
    { beat: 46.0, len: 1.5, midi: 76, amp: 0.44 },
    // Symmetric outro return (bars 15-17)
    { beat: 50.0, len: 2.0, midi: 74, amp: 0.36 },
    { beat: 54.0, len: 2.5, midi: 69, amp: 0.30 },
    { beat: 58.0, len: 3.5, midi: 62, amp: 0.25 },
    { beat: 62.0, len: 4.0, midi: 62, amp: 0.18 },
  ];

  // Deterministic pseudo-random for crisp hi-hat/snare noise
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  // Add kick + snare + hihat + deep D2 sub bass
  for (let b = 1; b < totalBeats - 2; b++) {
    const t0 = b * beatDur;
    const s0 = Math.floor(t0 * sampleRate);
    const barPos = b % 4;
    const outroAtten = b > 54 ? Math.max(0.15, 1 - (b - 54) / 14) : 1;

    // Kick on beat 0 and 2 (and heavy sub impact on beat 1)
    if (barPos === 0 || barPos === 2 || b === 1) {
      const len = Math.floor(0.32 * sampleRate);
      const gain = (b === 1 ? 0.85 : 0.62) * outroAtten;
      for (let i = 0; i < len && s0 + i < numSamples; i++) {
        const dt = i / sampleRate;
        const freq = 42 + 120 * Math.exp(-dt * 28);
        const env = Math.exp(-dt * 11);
        const val = Math.sin(2 * Math.PI * freq * dt) * env * gain;
        left[s0 + i] += val;
        right[s0 + i] += val;
      }
    }

    // Snare on beat 1 and 3 after intro
    if (b >= 3 && (barPos === 1 || barPos === 3) && b < 58) {
      const len = Math.floor(0.22 * sampleRate);
      const gain = 0.36 * outroAtten;
      for (let i = 0; i < len && s0 + i < numSamples; i++) {
        const dt = i / sampleRate;
        const env = Math.exp(-dt * 18);
        const body = Math.sin(2 * Math.PI * 195 * dt) * Math.exp(-dt * 24) * 0.55;
        const noise = rand() * 0.45;
        const val = (body + noise) * env * gain;
        left[s0 + i] += val * 0.96;
        right[s0 + i] += val * 1.04;
      }
    }

    // Crisp 8th-note hi-hats
    for (let sub = 0; sub < 2; sub++) {
      if (b < 2 || b > 56) continue;
      const hs = s0 + Math.floor(sub * 0.5 * beatDur * sampleRate);
      const hlen = Math.floor(0.055 * sampleRate);
      const hgain = (sub === 0 ? 0.11 : 0.08) * outroAtten;
      let prev = 0;
      for (let i = 0; i < hlen && hs + i < numSamples; i++) {
        const dt = i / sampleRate;
        const n = rand();
        const hp = n - prev * 0.85;
        prev = n;
        const env = Math.exp(-dt * 65);
        left[hs + i] += hp * env * hgain * (sub === 0 ? 1.1 : 0.85);
        right[hs + i] += hp * env * hgain * (sub === 0 ? 0.85 : 1.1);
      }
    }
  }

  // Deep D2/C2/Bb1 sub pad
  const chordRoots = [38, 38, 36, 34, 38, 36, 34, 38]; // D2, D2, C2, Bb1...
  for (let i = Math.floor(beatDur * sampleRate); i < numSamples; i++) {
    const t = i / sampleRate;
    const barIdx = Math.floor(t / (beatDur * 4)) % chordRoots.length;
    const f0 = noteHz(chordRoots[barIdx]);
    const fadeIn = Math.min(1, (t - beatDur) / 0.8);
    const fadeOut = Math.min(1, Math.max(0, (duration - t) / 3.5));
    const padEnv = fadeIn * fadeOut * 0.22;
    const p1 = Math.sin(2 * Math.PI * f0 * t) * 0.7;
    const p2 = Math.sin(2 * Math.PI * (f0 * 2.003) * t) * 0.2;
    const p3 = Math.sin(2 * Math.PI * (f0 * 3.0) * t) * 0.1;
    left[i] += (p1 + p2 + p3) * padEnv;
    right[i] += (p1 + Math.sin(2 * Math.PI * (f0 * 1.997) * t) * 0.2 + p3) * padEnv;
  }

  // Crystalline lead melody notes with stereo shimmer
  for (const ev of melodyEvents) {
    const s0 = Math.floor(ev.beat * beatDur * sampleRate);
    const len = Math.floor((ev.len + 0.9) * beatDur * sampleRate);
    const f = noteHz(ev.midi);
    for (let i = 0; i < len && s0 + i < numSamples; i++) {
      const dt = i / sampleRate;
      const attack = Math.min(1, dt / 0.015);
      const decay = Math.exp(-dt * (2.6 / Math.max(0.5, ev.len)));
      const env = attack * decay * ev.amp;
      const sL =
        Math.sin(2 * Math.PI * f * dt) * 0.65 +
        Math.sin(2 * Math.PI * f * 2 * dt) * 0.22 * Math.exp(-dt * 4) +
        Math.sin(2 * Math.PI * f * 3 * dt) * 0.1 * Math.exp(-dt * 7);
      const sR =
        Math.sin(2 * Math.PI * (f * 1.0018) * dt) * 0.65 +
        Math.sin(2 * Math.PI * (f * 2.002) * dt) * 0.22 * Math.exp(-dt * 4);
      left[s0 + i] += sL * env;
      right[s0 + i] += sR * env;
    }
  }

  // Encode 16-bit PCM WAV
  const buffer = new ArrayBuffer(44 + numSamples * 4);
  const view = new DataView(buffer);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 4, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 4, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, Math.tanh(left[i] * 1.15)));
    const r = Math.max(-1, Math.min(1, Math.tanh(right[i] * 1.15)));
    view.setInt16(offset, Math.round(l * 32767), true);
    view.setInt16(offset + 2, Math.round(r * 32767), true);
    offset += 4;
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}
