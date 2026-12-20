import * as THREE from 'three';

// Periodic ridged multifractal relief tile shared by both terrain and ribbons.
let rock: THREE.DataTexture | undefined;
function relief() {
  if (rock) return rock;
  const N = 512;
  const h = new Float32Array(N * N);
  const bytes = new Uint8Array(4 * N * N);
  let state = 8731;
  const random = () => (((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 0) / 4294967296);
  const a = Float32Array.from({ length: 65536 }, random);

  function noise(x: number, y: number, n: number) {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const m = n - 1;
    let u = x - i;
    let v = y - j;
    u *= u * (3 - 2 * u);
    v *= v * (3 - 2 * v);
    const p = i & m;
    const q = (i + 1) & m;
    const r = (j & m) * 256;
    const s = ((j + 1) & m) * 256;
    return (1 - v) * (a[r + p] * (1 - u) + a[r + q] * u) + v * (a[s + p] * (1 - u) + a[s + q] * u);
  }

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = i / N;
      const y = j / N;
      const u = x + 0.105 * noise(x * 4, y * 4, 4) + 0.018 * noise(x * 16, y * 16, 16);
      const v = y + 0.092 * noise(x * 4 + 2, y * 4, 4) + 0.020 * noise(x * 16 + 6, y * 16, 16);
      let sum = 0;
      let w = 0.48;
      let gain = 1;
      for (let n = 4; n <= 256; n *= 2) {
        const ridge = 1 - Math.abs(2 * noise(n * u, n * v, n) - 1);
        sum += w * gain * ridge * ridge;
        gain = 0.45 + 0.55 * ridge;
        w *= 0.562;
      }
      h[j * N + i] = sum;
    }
  }

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      bytes[k * 4] = Math.min(255, Math.max(0, h[k] * 255));
      bytes[k * 4 + 1] = 127 + 115 * Math.tanh((h[j * N + ((i + 1) % N)] - h[j * N + ((i + N - 1) % N)]) * 14);
      bytes[k * 4 + 2] = 127 + 115 * Math.tanh((h[((j + 1) % N) * N + i] - h[((j + N - 1) % N) * N + i]) * 14);
      bytes[k * 4 + 3] = random() * 255;
    }
  }

  rock = new THREE.DataTexture(bytes, N, N);
  rock.wrapS = rock.wrapT = THREE.RepeatWrapping;
  rock.magFilter = THREE.LinearFilter;
  rock.minFilter = THREE.LinearMipmapLinearFilter;
  rock.generateMipmaps = true;
  rock.needsUpdate = true;
  return rock;
}

export function fieldUniforms(melody: THREE.DataTexture) {
  return {
    uMelody: { value: melody },
    uRock: { value: relief() },
    uScrollX: { value: 0 },
    uMountainBlend: { value: 0 },
  };
}

/**
 * Unified terrain & curve heightfield shared verbatim by BOTH mountainTerrainShader and ribbonShader.
 *
 * Melody texture layout (832 x 1 signed HalfFloat for ultra-crisp oscilloscope fidelity):
 *  - Texels 0..767   : historical score x in [-12.35, 2.15] (span 14.5, ~208 Hz spatial density)
 *  - Texels 767..831 : tight pen-synchronized leading slope x in [2.15, 3.36] (span 1.21, ~0.30s)
 *                      tapered smoothly right ahead of the laser pen so terrain NEVER runs ahead of the line!
 *
 * Depth parallax:
 *  - Near ridges & valley snow (d <= 8.5): 1.0x uScrollX (strictly 1:1 locked with audio & white line!)
 *  - Distant alpine ranges (d >= 14.5)  : 0.42x uScrollX (true slow atmospheric parallax, never racing past line!)
 */
export const TERRAIN_FIELD_GLSL = /* glsl */ `
uniform sampler2D uMelody, uRock;
uniform float uScrollX, uMountainBlend;

const float HEAD_X = 2.15;
const float HIST_SPAN = 14.5;
const float TEX_LEN = 832.0;
const float HIST_MAX_IDX = 767.0;

float sampleMelodyTex(float idx) {
  return texture2D(uMelody, vec2((clamp(idx, 0.0, TEX_LEN - 1.0) + 0.5) / TEX_LEN, 0.5)).r * 3.55;
}

float waveHistory(float x) {
  float idx = clamp(HIST_MAX_IDX + (x - HEAD_X) * (HIST_MAX_IDX / HIST_SPAN), 0.0, HIST_MAX_IDX);
  return sampleMelodyTex(idx);
}

// Pen-synchronized terrain ridge sampler:
//  - Strictly identical to waveHistory(x) for x <= HEAD_X (0.000px crest lock!)
//  - Gently tapers leading foot across just 0.52 world units (~0.13s) ahead of the pen so terrain
//    grows in tight visual lockstep with the audio & white line rather than rushing ahead!
//  - Smooths high-frequency audio micro-ripples slightly on deeper back flanks (r > 0.35) while
//    preserving 100% razor-crisp acoustic detail right on the score ridge (r == 0).
float waveTerrainSmooth(float x, float r) {
  float rawIdx = HIST_MAX_IDX + (x - HEAD_X) * (HIST_MAX_IDX / HIST_SPAN);
  float forwardEnv = 1.0 - smoothstep(HEAD_X + 0.02, HEAD_X + 0.56, x);
  float c = sampleMelodyTex(rawIdx);
  float blurW = smoothstep(0.08, 0.65, r);
  if (blurW > 0.001) {
    float l1 = sampleMelodyTex(rawIdx - 3.5);
    float r1 = sampleMelodyTex(rawIdx + 3.5);
    float l2 = sampleMelodyTex(rawIdx - 7.5);
    float r2 = sampleMelodyTex(rawIdx + 7.5);
    float smoothed = c * 0.36 + (l1 + r1) * 0.22 + (l2 + r2) * 0.10;
    c = mix(c, smoothed, blurW);
  }
  return c * forwardEnv;
}

float crestY(float x) {
  return -1.05 + waveHistory(x);
}

float landY(float x, float d) {
  float r = max(0.0, d);
  float face = max(0.0, -d);

  // Near ridges & snow valley stay 1:1 locked to uScrollX; distant alpine massifs glide slower (0.42x parallax)
  vec2 pNear = vec2(x + uScrollX, d);
  vec2 pFar = vec2(x + uScrollX * 0.42, d);

  float broad = textureLod(uRock, pNear * vec2(0.042, 0.050), 2.2).r;
  float med = texture2D(uRock, pNear * vec2(0.105, 0.095)).r;
  float fine = texture2D(uRock, pNear * vec2(0.24, 0.19)).r;

  // Tightly synchronized ridge flank (reduced skew -0.26*r keeps back slope visually locked to white ribbons!)
  float path = x - 0.26 * r + 0.10 * sin(r * 1.48 + pNear.x * 0.46) * smoothstep(0.0, 1.15, r);
  float ridgeAmp = waveTerrainSmooth(path, r) * exp(-0.34 * r);

  // Broad glacial valley snow floor (d in 3..9) locked 1:1 to uScrollX
  float valleyMask = smoothstep(2.6, 5.2, r) * (1.0 - smoothstep(7.8, 10.6, r));
  float floorY = -1.03 + (broad - 0.36) * 0.40 + (med - 0.40) * 0.14;

  // Layered distant alpine mountain massifs (d in 8.5..28) with slow atmospheric parallax (0.42x)
  float rangeMask = smoothstep(8.2, 15.2, r);
  float alpineMacro = textureLod(uRock, pFar * vec2(0.028, 0.034), 2.8).r;
  float alpineRidge = textureLod(uRock, pFar * vec2(0.068, 0.058), 1.6).r;
  float backMass = rangeMask * (1.15 + 3.85 * alpineMacro + 0.95 * alpineRidge + 0.24 * sin(pFar.x * 0.42 + r * 0.25));

  // Secondary shoulder undulation behind near peaks, strictly zeroed at r == 0
  float shoulderNoise = ((broad - 0.38) * 0.68 + (med - 0.40) * 0.22) * exp(-0.27 * r) * smoothstep(0.0, 0.55, r);
  float spurWave = 0.13 * sin(pNear.x * 0.95 + r * 0.72) * (1.0 - smoothstep(1.1, 3.0, abs(r - 2.1))) * smoothstep(0.0, 0.6, r);

  float backY = floorY + backMass + ridgeAmp + shoulderNoise + spurWave;

  // Blend smoothly from exact crestY at r == 0 to full geological terrain behind
  float y = mix(-1.05 + ridgeAmp, backY, smoothstep(0.0, 1.55, r));

  // Flatten the snow valley corridor gently so BAR 03 / BAR 04 project legibly onto snow topography
  float smoothValley = -0.99 + (broad - 0.38) * 0.24 + (fine - 0.42) * 0.04;
  y = mix(y, mix(smoothValley, y, 0.42), valleyMask);

  // Foreground dark obsidian mountain face (d < 0): sculpted craggy volcanic buttresses descending organically,
  // smoothly attenuated to exactly 0 at face == 0 so landY(x, 0.0) === crestY(x) always!
  if (face > 0.0) {
    float cragWarp = sin(pNear.x * 1.15 + broad * 4.2) * 0.26 + (broad - 0.36) * 0.96 + (med - 0.38) * 0.34;
    float drop = face * (1.58 + 0.88 * broad + 0.56 * face);
    y -= drop;
    y += smoothstep(0.0, 0.48, face) * cragWarp * (0.56 + 0.40 * smoothstep(0.0, 1.8, face));
  }

  return y;
}

float terrainRiseMask(float d) {
  float farWeight = smoothstep(0.8, 4.0, d);
  float farRise = smoothstep(0.02, 0.54, uMountainBlend);
  float nearRise = smoothstep(0.24, 0.96, uMountainBlend);
  return mix(nearRise, farRise, farWeight);
}

float visibleLandY(float x, float d) {
  float y = landY(x, d);
  float rise = terrainRiseMask(d);
  float sink = mix(3.45, 1.65, smoothstep(0.0, 6.0, max(0.0, d)));
  return y - (1.0 - rise) * sink;
}
`;
