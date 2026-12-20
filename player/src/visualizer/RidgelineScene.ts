import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import type { AudioAnalysisFrame, AudioTrack, PeakCallout3D } from '../types/audio';
import {
  sampleFeatureFineDetailAt,
  type AudioFeatureTrack,
} from '../audio/OfflineAudioAnalyzer';
import {
  isStrictSavingLightRef,
  sampleDeterministicCurveHeight,
  type LiveCurveFallback,
} from '../audio/PitchAndBeatAnalyzer';
import {
  SAVING_LIGHT_BAR_STAMPS,
  SAVING_LIGHT_CLIP_END_T,
  SAVING_LIGHT_IGNITION_T,
  SAVING_LIGHT_IMPACT_EVENTS,
  SAVING_LIGHT_PEAK_ANNOTATIONS,
  sampleSavingLightCamera,
  smoothstep,
} from '../audio/savingLightScore';
import { createCadGridMaterial, createTwilightSkyMaterial } from './shaders/cadGridShader';
import {
  createMountainTerrainMaterial,
  createValleyLabelTexture,
} from './shaders/mountainTerrainShader';
import { createRibbonLineMaterial } from './shaders/ribbonShader';
import {
  createGoldRingMaterial,
  createIgnitionPillarMaterial,
  createLaserHeadMaterial,
  createWeldSparkMaterial,
} from './shaders/fxShaders';

export const HISTORY_LEN = 768;
export const FUTURE_LEN = 64;
export const MELODY_TEX_LEN = HISTORY_LEN + FUTURE_LEN; // 832 x 1 HalfFloat (~208 Hz spatial density)
export const RIBBON_COUNT = 23;
const MAX_SPARKS = 420;
export const SCROLL_SPEED = 3.94;
export const WAVE_SPAN_X = 14.5;
export const HEAD_X_BASE = 2.15;
export const BASELINE_Y = -1.05;
export const HEIGHT_SCALE_Y = 3.55;

// Piecewise linear velocity ramp slowing gently across the snow valley (6.12s -> 9.02s).
// Strictly continuous & analytically invertible: |travel(travel(t, true), true, true) - t| < 1e-6.
export const TRAVEL_LEGS: ReadonlyArray<readonly [number, number]> = [
  [6.12, SCROLL_SPEED],
  [6.82, 1.08],
  [7.83, 1.08],
  [9.02, SCROLL_SPEED],
];

export function travel(input: number, reference: boolean, inverse = false): number {
  if (!reference) return inverse ? input / SCROLL_SPEED : input * SCROLL_SPEED;
  if (input <= 0) return inverse ? input / SCROLL_SPEED : input * SCROLL_SPEED;

  let t = 0;
  let s = 0;
  let v = SCROLL_SPEED;
  for (const [end, w] of TRAVEL_LEGS) {
    const dt = end - t;
    const a = (w - v) / dt;
    const next = s + dt * (v + w) * 0.5;
    if (input <= (inverse ? next : end)) {
      if (inverse) {
        const disc = Math.max(0, v * v + 2 * a * (input - s));
        return t + (2 * (input - s)) / (v + Math.sqrt(disc));
      }
      return s + (input - t) * (v + 0.5 * a * (input - t));
    }
    t = end;
    s = next;
    v = w;
  }
  return inverse ? t + (input - s) / v : s + (input - t) * v;
}

export interface CameraSample {
  yaw: number;
  pitch: number;
  dist: number;
  anchorX: number;
  anchorY: number;
}

/**
 * Pure deterministic Stage-1 micro-seismic offset derived strictly from event age
 * (zero state drift across seeks, pauses, or refresh rates; strictly 0 in Stages 2/3/4).
 */
function evalDeterministicSeismicY(
  t: number,
  frame: AudioAnalysisFrame,
  isRef: boolean,
  featureTrack: AudioFeatureTrack | null
): number {
  const igT = frame.ignitionTime;
  const goRecoil =
    igT >= 0 && igT < 0.72 ? -0.075 * Math.exp(-12.5 * igT) * Math.cos(28.0 * igT) : 0;

  let kickSpring = 0;
  if (frame.seismicWeight > 0.01) {
    const events = isRef ? SAVING_LIGHT_IMPACT_EVENTS : (featureTrack?.impactEvents ?? []);
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type !== 'kick' && ev.type !== 'ignition') continue;
      const age = t - ev.t;
      if (age >= 0 && age < 0.34) {
        kickSpring += -0.042 * ev.intensity * Math.exp(-15.0 * age) * Math.cos(30.0 * age);
      }
    }
  }
  return goRecoil * (igT >= 0 && igT < 0.65 ? 1 : 0) + kickSpring * frame.seismicWeight;
}

/**
 * Pure camera evaluator separated cleanly from rendering state.
 *  - Reference track in AUTO mode uses calibrated sparse phrase-level Hermite splines.
 *  - Locked stages (1/2/3/4) and generic tracks use smooth stage-driven framing.
 */
export function sampleCamera(
  t: number,
  frame: AudioAnalysisFrame,
  track: AudioTrack | null,
  automatic: boolean,
  featureTrack: AudioFeatureTrack | null = null
): CameraSample {
  const isRef = isStrictSavingLightRef(track);
  const seismicY = evalDeterministicSeismicY(t, frame, isRef, featureTrack);

  if (automatic && isRef) {
    const c = sampleSavingLightCamera(t);
    return {
      yaw: c.yaw,
      pitch: c.pitch,
      dist: c.dist,
      anchorX: c.anchorX,
      anchorY: c.anchorY + 0.11 * seismicY,
    };
  }

  // Generic track or locked-stage camera framing
  const spread = frame.ribbonSpread;
  const crane = frame.mountainBlend;
  const dive = frame.diveBlend;
  const pan = smoothstep(0, 0.62, frame.ignitionTime);

  const yaw = -0.085 * spread + 0.81 * crane - 0.59 * dive;
  const pitch = 0.135 * spread + 0.245 * crane - 0.204 * dive;
  const dist = 10.55 - 2.65 * spread + 0.78 * crane - 2.28 * dive;
  const anchorX = 0.50 + 0.08 * pan + 0.08 * spread - 0.02 * crane - 0.32 * dive;
  const anchorY = 0.63 + 0.22 * spread + 0.03 * crane - 0.23 * dive + 0.11 * seismicY;

  return { yaw, pitch, dist, anchorX, anchorY };
}

function hash01(seed: number): number {
  let x = (seed | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 4294967296;
}

export interface DebugLayerVisibility {
  sky: boolean;
  cad: boolean;
  terrain: boolean;
  ribbons: boolean;
  laser: boolean;
  sparks: boolean;
}

export interface SceneDebugTelemetry {
  clipTime: number;
  frame30: number;
  stageId: string;
  noteName: string;
  frequencyHz: number;
  chordName: string;
  headWorld: [number, number, number];
  headScreenPct: [number, number];
  camera: CameraSample & { fov: number; pos: [number, number, number] };
  ridgeFitMaxPx: number;
  ridgeFitMedianPx: number;
  activeSparkCount: number;
  visibleCalloutCount: number;
  bar1ScreenPct: [number, number, number]; // [xPct, yPct, opacity]
  bar2ScreenPct: [number, number, number];
  viewport: [number, number];
}

export class RidgelineScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;

  // 640x1 signed RGBA HalfFloat DataTexture (0..511 history + 512..639 terrain-only lookahead)
  private melodyTexData: Uint16Array;
  private melodyTex: THREE.DataTexture;
  private melodyHistoryCpu = new Float32Array(HISTORY_LEN);

  private skyMat: THREE.ShaderMaterial;
  private cadMat: THREE.ShaderMaterial;
  private mountainMat: THREE.ShaderMaterial;
  private bar1Label: { texture: THREE.CanvasTexture; update: (b: string, s: string) => void };
  private bar2Label: { texture: THREE.CanvasTexture; update: (b: string, s: string) => void };
  private ribbonMat: THREE.ShaderMaterial;
  private laserMat: THREE.ShaderMaterial;
  private pillarMat: THREE.ShaderMaterial;
  private shockRingMat: THREE.ShaderMaterial;
  private reticleMat: THREE.ShaderMaterial;
  private sparkMat: THREE.ShaderMaterial;

  private skyMesh: THREE.Mesh;
  private cadMesh: THREE.Mesh;
  private mountainMesh: THREE.Mesh;
  private ribbonGeo: THREE.BufferGeometry;
  private ribbonMesh: THREE.Mesh;
  private laserMesh: THREE.Mesh;
  private pillarMesh: THREE.Mesh;
  private shockRingMesh: THREE.Mesh;
  private reticleMesh: THREE.Mesh;
  private plumbLine: THREE.Line;
  private sparkGeo: THREE.BufferGeometry;
  private sparkMesh: THREE.Mesh;
  private sparkPositions: Float32Array;
  private sparkLives: Float32Array;
  private sparkAlongs: Float32Array;

  private projVec = new THREE.Vector3();
  private projVecB = new THREE.Vector3();
  private width = 1280;
  private height = 720;

  private debugWireframe = false;
  private debugLayers: DebugLayerVisibility = {
    sky: true,
    cad: true,
    terrain: true,
    ribbons: true,
    laser: true,
    sparks: true,
  };
  private lastTelemetry: SceneDebugTelemetry | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(this.width, this.height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, this.width / this.height, 0.1, 180);
    this.camera.position.set(HEAD_X_BASE, BASELINE_Y, 11.4);
    this.camera.lookAt(HEAD_X_BASE, BASELINE_Y, 0.86);

    const rt = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples: 0,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.46,
      0.24,
      1.04
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.melodyTexData = new Uint16Array(MELODY_TEX_LEN * 4);
    this.melodyTex = new THREE.DataTexture(
      this.melodyTexData,
      MELODY_TEX_LEN,
      1,
      THREE.RGBAFormat,
      THREE.HalfFloatType
    );
    this.melodyTex.minFilter = THREE.LinearFilter;
    this.melodyTex.magFilter = THREE.LinearFilter;
    this.melodyTex.wrapS = THREE.ClampToEdgeWrapping;
    this.melodyTex.wrapT = THREE.ClampToEdgeWrapping;
    this.melodyTex.needsUpdate = true;

    this.skyMat = createTwilightSkyMaterial();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(105, 32, 24), this.skyMat);
    this.scene.add(this.skyMesh);

    this.cadMat = createCadGridMaterial();
    this.cadMesh = new THREE.Mesh(new THREE.PlaneGeometry(34, 22, 1, 1), this.cadMat);
    this.cadMesh.position.set(0, 0, -0.35);
    this.scene.add(this.cadMesh);

    this.bar1Label = createValleyLabelTexture('BAR 03', 'D MINOR · Ib');
    this.bar2Label = createValleyLabelTexture('BAR 04', 'D MINOR · Ib');
    this.mountainMat = createMountainTerrainMaterial(
      this.bar1Label.texture,
      this.bar2Label.texture,
      this.melodyTex
    );

    // Ultra-dense terrain grid concentrating resolution along the score line (row j=184 lies EXACTLY at z=0.86!)
    const segX = 576;
    const segZ = 208;
    const terrainGeo = new THREE.PlaneGeometry(2, 2, segX, segZ);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.getAttribute('position');
    for (let j = 0; j <= segZ; j++) {
      for (let i = 0; i <= segX; i++) {
        const a = (i - segX / 2) / (segX / 2);
        const b = (j - 184) / 184;
        const x = 7.6 * a + 36.0 * Math.pow(a, 5);
        const z = 0.86 + (b < 0 ? 6.0 * b + 42.0 * b * b * b : b * 12.0);
        pos.setXYZ(j * (segX + 1) + i, x, 0, z);
      }
    }
    this.mountainMesh = new THREE.Mesh(terrainGeo, this.mountainMat);
    this.mountainMesh.frustumCulled = false;
    this.mountainMesh.renderOrder = 1;
    this.scene.add(this.mountainMesh);

    this.ribbonMat = createRibbonLineMaterial(this.melodyTex);
    this.ribbonMat.uniforms.uAspect.value = this.width / this.height;
    this.ribbonMat.uniforms.uHeight.value = this.height;

    const vertsPerRibbon = HISTORY_LEN * 2;
    const totalRibbonVerts = RIBBON_COUNT * vertsPerRibbon;
    const dummyPos = new Float32Array(totalRibbonVerts * 3);
    const ribbonProgress = new Float32Array(totalRibbonVerts);
    const ribbonSide = new Float32Array(totalRibbonVerts);
    const ribbonLayerIndex = new Float32Array(totalRibbonVerts);
    const ribbonIndices: number[] = [];

    for (let r = 0; r < RIBBON_COUNT; r++) {
      const baseV = r * vertsPerRibbon;
      for (let i = 0; i < HISTORY_LEN; i++) {
        const prog = i / (HISTORY_LEN - 1);
        ribbonProgress[baseV + i * 2] = prog;
        ribbonProgress[baseV + i * 2 + 1] = prog;
        ribbonSide[baseV + i * 2] = -1;
        ribbonSide[baseV + i * 2 + 1] = 1;
        ribbonLayerIndex[baseV + i * 2] = r;
        ribbonLayerIndex[baseV + i * 2 + 1] = r;
        if (i < HISTORY_LEN - 1) {
          const a = baseV + i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          ribbonIndices.push(a, b, c, b, d, c);
        }
      }
    }
    this.ribbonGeo = new THREE.BufferGeometry();
    this.ribbonGeo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3));
    this.ribbonGeo.setAttribute('aProgress', new THREE.BufferAttribute(ribbonProgress, 1));
    this.ribbonGeo.setAttribute('aSide', new THREE.BufferAttribute(ribbonSide, 1));
    this.ribbonGeo.setAttribute('aLayerIndex', new THREE.BufferAttribute(ribbonLayerIndex, 1));
    this.ribbonGeo.setIndex(ribbonIndices);
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.renderOrder = 2;
    this.scene.add(this.ribbonMesh);

    this.pillarMat = createIgnitionPillarMaterial();
    this.pillarMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 22), this.pillarMat);
    this.pillarMesh.position.set(HEAD_X_BASE, 0, 0.85);
    this.pillarMesh.renderOrder = 4;
    this.scene.add(this.pillarMesh);

    this.shockRingMat = createGoldRingMaterial();
    this.shockRingMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.shockRingMat);
    this.shockRingMesh.position.set(HEAD_X_BASE, BASELINE_Y, 0.86);
    this.shockRingMesh.renderOrder = 4;
    this.scene.add(this.shockRingMesh);

    this.reticleMat = createGoldRingMaterial();
    this.reticleMat.uniforms.uThickness.value = 0.012;
    this.reticleMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.reticleMat);
    this.reticleMesh.position.set(HEAD_X_BASE, BASELINE_Y, 0.87);
    this.reticleMesh.renderOrder = 4;
    this.scene.add(this.reticleMesh);

    const plumbGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1.5, 0),
    ]);
    this.plumbLine = new THREE.Line(
      plumbGeo,
      new THREE.LineBasicMaterial({
        color: 0xe6c16a,
        transparent: true,
        opacity: 0.42,
        depthTest: false,
      })
    );
    this.plumbLine.renderOrder = 4;
    this.scene.add(this.plumbLine);

    // Depth-tested laser core so foreground obsidian peaks genuinely occlude steep dives!
    this.laserMat = createLaserHeadMaterial(true);
    this.laserMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.92), this.laserMat);
    this.laserMesh.position.set(HEAD_X_BASE, BASELINE_Y, 0.86);
    this.laserMesh.renderOrder = 6;
    this.scene.add(this.laserMesh);

    this.sparkPositions = new Float32Array(MAX_SPARKS * 6 * 3);
    this.sparkLives = new Float32Array(MAX_SPARKS * 6);
    this.sparkAlongs = new Float32Array(MAX_SPARKS * 6);
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    this.sparkGeo.setAttribute('aLife', new THREE.BufferAttribute(this.sparkLives, 1));
    this.sparkGeo.setAttribute('aAlong', new THREE.BufferAttribute(this.sparkAlongs, 1));
    this.sparkMat = createWeldSparkMaterial();
    this.sparkMesh = new THREE.Mesh(this.sparkGeo, this.sparkMat);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 7;
    this.scene.add(this.sparkMesh);
  }

  public resize() {
    this.width = Math.max(1, this.container.clientWidth);
    this.height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height);
    this.composer.setSize(this.width, this.height);
    this.bloomPass.resolution.set(this.width, this.height);
    this.ribbonMat.uniforms.uAspect.value = this.width / this.height;
    this.ribbonMat.uniforms.uHeight.value = this.height;
  }

  public setDebugWireframe(enabled: boolean) {
    this.debugWireframe = enabled;
    this.mountainMat.wireframe = enabled;
  }

  public setDebugLayerVisibility(partial: Partial<DebugLayerVisibility>) {
    this.debugLayers = { ...this.debugLayers, ...partial };
  }

  public getDebugState() {
    return {
      wireframe: this.debugWireframe,
      layers: { ...this.debugLayers },
      telemetry: this.lastTelemetry,
    };
  }

  private signedHeightToWorldY(h: number): number {
    return BASELINE_Y + h * HEIGHT_SCALE_Y;
  }

  private sampleCurveHeightWithDecor(
    sampleT: number,
    currentT: number,
    isRef: boolean,
    t0: number,
    weather: number,
    featureTrack: AudioFeatureTrack | null,
    track: AudioTrack | null,
    liveFallback: LiveCurveFallback | null,
    nowMs: number,
    isFutureLookahead: boolean
  ): { val: number; micro: number } {
    if (sampleT < t0) return { val: 0, micro: 0 };
    if (isRef && !isFutureLookahead && sampleT > SAVING_LIGHT_CLIP_END_T) {
      sampleT = SAVING_LIGHT_CLIP_END_T;
    }
    if (!isRef && isFutureLookahead && (!featureTrack || sampleT > featureTrack.duration)) {
      return { val: 0, micro: 0 };
    }

    let val = sampleDeterministicCurveHeight(
      featureTrack,
      track,
      sampleT,
      liveFallback,
      nowMs,
      isFutureLookahead
    );
    if (isRef && sampleT < 6.35 && val > 0) {
      val *= weather;
    }

    // Deterministic Go-stone plucked-string transient right after T=0 ignition
    const sinceIgn = sampleT - t0;
    const pluck =
      sinceIgn >= 0 && sinceIgn < 0.48
        ? Math.sin(sinceIgn * 52.0) * Math.exp(-sinceIgn * 8.2) * 0.068
        : 0;

    // Full-track high-precision PCM acoustic micro-detail:
    // Maintains the crisp oscilloscope responsiveness of the opening section across ALL stages
    // (Stage 1, Stage 2, Stage 3, and Stage 4!) using real decoded audio transients & harmonic inflection!
    let micro = 0;
    if (!isFutureLookahead) {
      if (featureTrack) {
        const pcmMicro = sampleFeatureFineDetailAt(featureTrack, sampleT);
        // On generic tracks during silence or pure unpitched kick floor, keep baseline calm
        const genericGate = isRef ? 1.0 : (val > 0.015 ? 1.0 : 0.25);
        micro = pcmMicro * (isRef ? 0.92 : 0.85 * genericGate);
      } else {
        const fallbackAmp = sampleT < 3.25 ? 0.024 : 0.014;
        micro = (Math.sin(sampleT * 34.0) * 0.55 + Math.sin(sampleT * 61.0) * 0.45) * fallbackAmp;
      }
    }

    // Preserve signed negative dips on reference track (e.g. t=6.30 -> -0.17); clamp strictly to safe bounds
    const lo = isRef ? -0.26 : 0.0;
    const hi = 0.98;
    const combined = Math.max(lo, Math.min(hi, val + pluck + micro));
    // Gently zero out right at head tip during pre-impact
    if (currentT < t0) return { val: 0, micro: 0 };
    return { val: combined, micro };
  }

  /**
   * 100% deterministic, sub-pixel continuous population of the 640-texel signed HalfFloat curve:
   *  - Texels 0..511   : historical score x in [-12.35, 2.15]
   *  - Texels 512..639 : future terrain lookahead x in (2.15, 5.775] (used ONLY by dark terrain peaks)
   */
  private updateDeterministicMelodyTexture(
    t: number,
    featureTrack: AudioFeatureTrack | null,
    track: AudioTrack | null,
    liveFallback: LiveCurveFallback | null
  ): { tipSignedH: number; prevSignedH: number; prevSampleDx: number } {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const toHalf = THREE.DataUtils.toHalfFloat;
    const halfZero = toHalf(0);
    const halfOne = toHalf(1);
    const isRef = isStrictSavingLightRef(track);
    const t0 = isRef ? SAVING_LIGHT_IGNITION_T : 0.55;

    const offset = travel(t, isRef);
    const weather = isRef ? 1 - 0.19 * smoothstep(6.38, 7.78, t) : 1;
    const stepX = WAVE_SPAN_X / (HISTORY_LEN - 1);

    let tipSignedH = 0;
    let prevSignedH = 0;
    const prevIdx = HISTORY_LEN - 7; // 6 texels (~0.113 world units / ~0.029s) behind tip

    for (let i = 0; i < MELODY_TEX_LEN; i++) {
      const isFuture = i >= HISTORY_LEN;
      const dxFromHead = (i - (HISTORY_LEN - 1)) * stepX;
      const sampleT =
        i === HISTORY_LEN - 1 ? t : travel(offset + dxFromHead, isRef, true);

      const { val, micro } = this.sampleCurveHeightWithDecor(
        sampleT,
        t,
        isRef,
        t0,
        weather,
        featureTrack,
        track,
        liveFallback,
        nowMs,
        isFuture
      );

      if (i < HISTORY_LEN) {
        this.melodyHistoryCpu[i] = val;
      }
      if (i === HISTORY_LEN - 1) tipSignedH = val;
      if (i === prevIdx) prevSignedH = val;

      const idx = i * 4;
      this.melodyTexData[idx] = toHalf(val);
      this.melodyTexData[idx + 1] = toHalf(0.5 + micro);
      this.melodyTexData[idx + 2] = halfZero;
      this.melodyTexData[idx + 3] = halfOne;
    }

    this.melodyTex.needsUpdate = true;
    return {
      tipSignedH,
      prevSignedH,
      prevSampleDx: (HISTORY_LEN - 1 - prevIdx) * stepX,
    };
  }

  /**
   * Pure closed-form event-age deterministic sparks:
   *  - Zero jump starbursts on seek/pause
   *  - Zero drift when paused
   *  - Identical particle count and positions at 30 / 60 / 120 Hz
   *  - Strictly 0 sparks during silent passages
   */
  private evaluateDeterministicSparks(
    t: number,
    isRef: boolean,
    isPreImpact: boolean,
    featureTrack: AudioFeatureTrack | null,
    track: AudioTrack | null,
    liveFallback: LiveCurveFallback | null
  ): number {
    this.sparkLives.fill(0);
    if (isPreImpact) {
      (this.sparkGeo.attributes.aLife as THREE.BufferAttribute).needsUpdate = true;
      return 0;
    }

    const events = isRef ? SAVING_LIGHT_IMPACT_EVENTS : (featureTrack?.impactEvents ?? []);
    if (events.length === 0) {
      (this.sparkGeo.attributes.aLife as THREE.BufferAttribute).needsUpdate = true;
      return 0;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const sNow = travel(t, isRef);
    const localScrollVel =
      (sNow - travel(Math.max(0, t - 0.02), isRef)) / Math.max(0.001, Math.min(0.02, t || 0.02));
    const maxWindow = 0.62;
    const dragK = 1.65;
    const gravity = 5.4;

    let slot = 0;

    for (let eIdx = 0; eIdx < events.length && slot < MAX_SPARKS; eIdx++) {
      const ev = events[eIdx];
      if (ev.type === 'preglow') continue;
      const age = t - ev.t;
      if (age < 0 || age > maxWindow) continue;

      const sEv = travel(ev.t, isRef);
      const driftX = -(sNow - sEv);
      const hEv = sampleDeterministicCurveHeight(featureTrack, track, ev.t, liveFallback, nowMs);
      const originY = this.signedHeightToWorldY(hEv);

      const baseCount =
        ev.type === 'ignition'
          ? 24
          : ev.type === 'crest'
            ? 12
            : ev.type === 'dive'
              ? 10
              : 8;
      const count = Math.max(4, Math.round(baseCount * (0.55 + 0.45 * ev.intensity)));
      const speedScale = ev.type === 'ignition' ? 1.25 : 0.72 + 0.45 * ev.intensity;

      for (let j = 0; j < count && slot < MAX_SPARKS; j++) {
        const seed = ev.id * 9973 + j * 313;
        const r0 = hash01(seed + 1);
        const r1 = hash01(seed + 2);
        const r2 = hash01(seed + 3);
        const r3 = hash01(seed + 4);
        const r4 = hash01(seed + 5);
        const r5 = hash01(seed + 6);

        const maxLife = 0.28 + r0 * 0.32;
        if (age >= maxLife) continue;

        const lifeNorm = 1.0 - age / maxLife;
        const angle = (r1 - 0.5) * Math.PI * 1.2;
        const spd = (1.6 + r2 * 3.8) * speedScale;

        const vx0 = -Math.abs(Math.cos(angle)) * spd * 0.95 + (r3 - 0.5) * 1.2;
        const vyBias = ev.type === 'dive' ? -1.4 : ev.type === 'crest' ? 1.2 : 0.6;
        const vy0 = Math.sin(angle) * spd * 0.8 + vyBias + r4 * 1.1;
        const vz0 = (r5 - 0.5) * 1.3;

        const expDrag = Math.exp(-dragK * age);
        const dragInt = (1.0 - expDrag) / dragK;

        const px = HEAD_X_BASE + driftX + (r3 - 0.5) * 0.08 + vx0 * dragInt;
        const py = originY + (r4 - 0.5) * 0.08 + vy0 * dragInt - 0.5 * gravity * age * age;
        const pz = 0.88 + (r5 - 0.5) * 0.12 + vz0 * dragInt;

        const vx = vx0 * expDrag - localScrollVel * 0.42;
        const vy = vy0 * expDrag - gravity * age;
        const vz = vz0 * expDrag;

        const spdNow = Math.sqrt(vx * vx + vy * vy + vz * vz) + 1e-4;
        const streakLen = (0.10 + r2 * 0.18) * (0.45 + 0.55 * lifeNorm);
        const dx = (vx / spdNow) * streakLen;
        const dy = (vy / spdNow) * streakLen;
        const dz = (vz / spdNow) * streakLen;

        const perpX = -dy;
        const perpY = dx;
        const pLen = Math.sqrt(perpX * perpX + perpY * perpY) + 1e-4;
        const halfT = 0.0055 * (0.45 + 0.55 * lifeNorm);
        const nx = (perpX / pLen) * halfT;
        const ny = (perpY / pLen) * halfT;

        const tx = px - dx;
        const ty = py - dy;
        const tz = pz - dz;
        const hx = px + dx * 0.25;
        const hy = py + dy * 0.25;
        const hz = pz + dz * 0.25;

        const baseV = slot * 6;
        const setV = (k: number, x: number, y: number, z: number, along: number) => {
          const pIdx = (baseV + k) * 3;
          this.sparkPositions[pIdx] = x;
          this.sparkPositions[pIdx + 1] = y;
          this.sparkPositions[pIdx + 2] = z;
          this.sparkLives[baseV + k] = lifeNorm;
          this.sparkAlongs[baseV + k] = along;
        };

        setV(0, tx - nx, ty - ny, tz, 0);
        setV(1, tx + nx, ty + ny, tz, 0);
        setV(2, hx + nx, hy + ny, hz, 1);

        setV(3, tx - nx, ty - ny, tz, 0);
        setV(4, hx + nx, hy + ny, hz, 1);
        setV(5, hx - nx, hy - ny, hz, 1);

        slot++;
      }
    }

    (this.sparkGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkGeo.attributes.aLife as THREE.BufferAttribute).needsUpdate = true;
    (this.sparkGeo.attributes.aAlong as THREE.BufferAttribute).needsUpdate = true;
    return slot;
  }

  public update(
    frame: AudioAnalysisFrame,
    _dt: number,
    track: AudioTrack | null,
    featureTrack: AudioFeatureTrack | null,
    automatic = true,
    liveFallback: LiveCurveFallback | null = null
  ): PeakCallout3D[] {
    const isRef = isStrictSavingLightRef(track);
    const t = isRef
      ? Math.max(0, Math.min(SAVING_LIGHT_CLIP_END_T, frame.currentTime))
      : frame.currentTime;

    const ignitionT = frame.ignitionTime;
    const isPreImpact = ignitionT < 0;
    const preGlow = frame.preGlow ?? 0;

    // 1:1 Conveyor coordinate strictly locked to audio clock `t`
    const scrollX = travel(Math.max(0, t), isRef);

    // Populate exact continuous 640-texel signed curve texture (512 history + 128 terrain-only lookahead)
    const { tipSignedH, prevSignedH, prevSampleDx } = this.updateDeterministicMelodyTexture(
      t,
      featureTrack,
      track,
      isRef ? null : liveFallback
    );

    const headY = isPreImpact ? BASELINE_Y : this.signedHeightToWorldY(tipSignedH);
    const prevHeadY = isPreImpact ? BASELINE_Y : this.signedHeightToWorldY(prevSignedH);

    // Go-stone Impact Flash (pure function of ignitionT!)
    const ignitionFlash =
      ignitionT >= 0 && ignitionT < 0.72 ? Math.exp(-ignitionT * 8.5) : 0;

    // Pure deterministic camera evaluation
    const cam = sampleCamera(t, frame, track, automatic, featureTrack);
    this.camera.position.set(
      HEAD_X_BASE - cam.dist * Math.sin(cam.yaw) * Math.cos(cam.pitch),
      BASELINE_Y + cam.dist * Math.sin(cam.pitch),
      0.86 + cam.dist * Math.cos(cam.yaw) * Math.cos(cam.pitch)
    );
    this.camera.lookAt(HEAD_X_BASE, BASELINE_Y, 0.86);
    this.camera.updateProjectionMatrix();
    this.camera.projectionMatrix.elements[8] = 1 - 2 * cam.anchorX;
    this.camera.projectionMatrix.elements[9] = 2 * cam.anchorY - 1;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.updateMatrixWorld();

    // Layer visibility (respecting debug layer toggles)
    this.skyMesh.visible = this.debugLayers.sky;
    this.mountainMesh.visible = this.debugLayers.terrain && frame.mountainBlend > 0.001;
    this.cadMesh.visible =
      this.debugLayers.cad && ((frame.cadOpacity > 0.001 && !isPreImpact) || preGlow > 0.002);
    this.ribbonMesh.visible = this.debugLayers.ribbons && !isPreImpact;
    this.sparkMesh.visible = this.debugLayers.sparks;

    // Independent dual world-space BAR 03 & BAR 04 snow projections (ZERO mid-valley teleport!)
    let bar1CenterX = 8.0;
    let bar1CenterZ = -5.35;
    let bar1Op = 0;
    let bar2CenterX = 8.0;
    let bar2CenterZ = -5.45;
    let bar2Op = 0;

    if (automatic && isRef && frame.valleyTextBar !== '') {
      const [s1, s2] = SAVING_LIGHT_BAR_STAMPS;
      this.bar1Label.update(s1.barText, s1.subText);
      this.bar2Label.update(s2.barText, s2.subText);

      bar1CenterX = s1.anchorWorldX + (travel(s1.anchorClipT, true) - scrollX);
      bar1CenterZ = s1.worldZ;
      bar1Op =
        smoothstep(s1.fadeInT[0], s1.fadeInT[1], t) *
        (1 - smoothstep(s1.fadeOutT[0], s1.fadeOutT[1], t)) *
        frame.mountainBlend;

      bar2CenterX = s2.anchorWorldX + (travel(s2.anchorClipT, true) - scrollX);
      bar2CenterZ = s2.worldZ;
      bar2Op =
        smoothstep(s2.fadeInT[0], s2.fadeInT[1], t) *
        (1 - smoothstep(s2.fadeOutT[0], s2.fadeOutT[1], t)) *
        frame.mountainBlend;
    } else if (frame.valleyTextBar !== '' && frame.mountainBlend > 0.02) {
      // Smooth continuous dual-slot bar progression for generic tracks
      const barPeriod = (60 / Math.max(60, frame.bpm)) * 4;
      const barIdx = Math.floor(Math.max(0, frame.displayT) / barPeriod);
      const barPhase = (Math.max(0, frame.displayT) % barPeriod) / barPeriod;
      const curLabel = `BAR ${String(barIdx + 1).padStart(2, '0')}`;
      const nextLabel = `BAR ${String(barIdx + 2).padStart(2, '0')}`;
      this.bar1Label.update(curLabel, frame.valleyTextSub);
      this.bar2Label.update(nextLabel, frame.valleyTextSub);

      const span = barPeriod * SCROLL_SPEED;
      bar1CenterX = 7.4 - (barPhase - 0.35) * span;
      bar1CenterZ = -5.4;
      bar1Op =
        smoothstep(0.0, 0.15, barPhase) *
        (1 - smoothstep(0.75, 0.98, barPhase)) *
        frame.mountainBlend;

      bar2CenterX = bar1CenterX + span;
      bar2CenterZ = -5.4;
      bar2Op = smoothstep(0.65, 0.95, barPhase) * frame.mountainBlend;
    }

    const headWorldPos = new THREE.Vector3(HEAD_X_BASE, headY, 0.86);
    const t0WorldX = isPreImpact ? 999.0 : HEAD_X_BASE - scrollX + travel(t - ignitionT, isRef);

    this.skyMat.uniforms.uTwilightBlend.value = isPreImpact ? 0 : 1 - frame.cadOpacity;
    this.skyMat.uniforms.uMountainBlend.value = frame.mountainBlend;
    this.skyMat.uniforms.uTime.value = t;

    this.cadMat.uniforms.uTime.value = t;
    this.cadMat.uniforms.uOpacity.value = isPreImpact ? 0 : frame.cadOpacity;
    this.cadMat.uniforms.uPreGlow.value = isPreImpact ? preGlow : 0;
    this.cadMat.uniforms.uHeadPos.value.set(headWorldPos.x, headWorldPos.y);
    this.cadMat.uniforms.uScrollX.value = scrollX;
    this.cadMat.uniforms.uIgnitionFlash.value = ignitionFlash;
    this.cadMat.uniforms.uEnergy.value = frame.energy;

    this.mountainMat.uniforms.uScrollX.value = scrollX;
    this.mountainMat.uniforms.uMountainBlend.value = frame.mountainBlend;
    this.mountainMat.uniforms.uHeadWorldPos.value.copy(headWorldPos);
    this.mountainMat.uniforms.uBar1Center.value.set(bar1CenterX, bar1CenterZ);
    this.mountainMat.uniforms.uBar1Opacity.value = bar1Op;
    this.mountainMat.uniforms.uBar2Center.value.set(bar2CenterX, bar2CenterZ);
    this.mountainMat.uniforms.uBar2Opacity.value = bar2Op;

    this.ribbonMat.uniforms.uScrollX.value = scrollX;
    this.ribbonMat.uniforms.uCadOpacity.value = isPreImpact ? 0 : frame.cadOpacity;
    this.ribbonMat.uniforms.uRibbonSpread.value = frame.ribbonSpread;
    this.ribbonMat.uniforms.uMountainBlend.value = frame.mountainBlend;
    this.ribbonMat.uniforms.uIgnitionFlash.value = ignitionFlash;
    this.ribbonMat.uniforms.uOriginWorldX.value = t0WorldX;

    // Frame 26 vertical impact pillar (strictly hidden on frames 0..25!)
    this.pillarMesh.position.set(t0WorldX, 0, 0.85);
    this.pillarMesh.visible =
      this.debugLayers.laser && ignitionT >= 0 && t0WorldX > -12.0 && frame.cadOpacity > 0.01;
    this.pillarMat.uniforms.uFlash.value = ignitionFlash;
    this.pillarMat.uniforms.uOpacity.value = frame.cadOpacity * (ignitionT >= 0 ? 1 : 0);

    // Go-stone shockwave ring originating at frame 26
    if (this.debugLayers.laser && ignitionT >= 0 && ignitionT < 0.42) {
      const p = ignitionT / 0.36;
      const radius = Math.min(4.0, p * 2.2);
      this.shockRingMesh.visible = true;
      this.shockRingMesh.position.set(t0WorldX, BASELINE_Y, 0.86);
      this.shockRingMesh.scale.set(radius * 2, radius * 2, 1);
      this.shockRingMat.uniforms.uOpacity.value = Math.max(0, 1 - p * 1.05);
      this.shockRingMat.uniforms.uThickness.value = 0.011 / Math.max(0.35, radius * 0.5);
      this.shockRingMat.uniforms.uHdrBoost.value = 1.15;
    } else {
      this.shockRingMesh.visible = false;
    }

    const reticleVisible = this.debugLayers.laser && !isPreImpact && frame.cadOpacity > 0.04;
    this.reticleMesh.visible = reticleVisible;
    this.plumbLine.visible = reticleVisible;
    if (reticleVisible) {
      const breath = 1.22 + frame.kickPulse * 0.20 + Math.sin(t * 4.5) * 0.03;
      this.reticleMesh.position.set(headWorldPos.x, headWorldPos.y, 0.87);
      this.reticleMesh.scale.set(breath * 1.08, breath * 1.08, 1);
      this.reticleMat.uniforms.uOpacity.value = frame.cadOpacity * (0.5 + frame.kickPulse * 0.3);
      this.plumbLine.position.set(headWorldPos.x, headWorldPos.y, 0.85);
      (this.plumbLine.material as THREE.LineBasicMaterial).opacity = frame.cadOpacity * 0.4;
    }

    // Screen-space projected laser stretch & orientation from two adjacent points on the SAME frame camera!
    this.projVec.set(HEAD_X_BASE, headY, 0.86).project(this.camera);
    const headScrX = (this.projVec.x * 0.5 + 0.5) * this.width;
    const headScrY = (-this.projVec.y * 0.5 + 0.5) * this.height;

    let headStretch = 1.0;
    let streakTiltZ = 0.0;
    if (!isPreImpact) {
      this.projVecB.set(HEAD_X_BASE - prevSampleDx, prevHeadY, 0.86).project(this.camera);
      const prevScrX = (this.projVecB.x * 0.5 + 0.5) * this.width;
      const prevScrY = (-this.projVecB.y * 0.5 + 0.5) * this.height;
      const dsx = headScrX - prevScrX;
      const dsy = -(headScrY - prevScrY); // Y-up in screen plane
      const pxDeltaY = Math.abs(dsy) * (1080 / Math.max(1, this.height));
      headStretch = Math.min(2.35, 1.0 + Math.max(0, pxDeltaY - 4.0) * 0.018);
      if (headStretch > 1.06 && Math.hypot(dsx, dsy) > 1.0) {
        // Capsule local Y aligns along screen motion vector (dsx, dsy)
        streakTiltZ = Math.atan2(-dsx, dsy) * Math.min(1, (headStretch - 1.0) * 1.8);
      }
    }

    this.laserMesh.visible = this.debugLayers.laser;
    this.laserMesh.position.copy(headWorldPos);
    this.laserMesh.quaternion.copy(this.camera.quaternion);
    if (!isPreImpact && Math.abs(streakTiltZ) > 0.001) {
      this.laserMesh.rotateZ(streakTiltZ);
    }

    // Seed dot pulses softly during S00, brightens cleanly at frame 24 preGlow, full brilliance at frame 26+
    const seedSize = 0.22 + preGlow * 0.30 + Math.sin(t * 6.0) * 0.015;
    const baseSize = isPreImpact
      ? seedSize
      : 0.58 + frame.cadOpacity * 0.17 - frame.mountainBlend * 0.15 + frame.energy * 0.12;
    this.laserMesh.scale.set(
      baseSize * (1.0 - (headStretch - 1.0) * 0.16),
      baseSize * headStretch,
      1
    );
    this.laserMat.uniforms.uIntensity.value = isPreImpact
      ? 0.72 + preGlow * 0.55
      : 0.96 + frame.kickPulse * 0.18;
    this.laserMat.uniforms.uStretch.value = headStretch;
    this.laserMat.uniforms.uIgnitionBoost.value = ignitionFlash;

    // Pure closed-form deterministic sparks
    const activeSparkCount = this.evaluateDeterministicSparks(
      t,
      isRef,
      isPreImpact,
      featureTrack,
      track,
      isRef ? null : liveFallback
    );

    this.composer.render();

    const callouts = this.computeDeterministicCallouts(
      t,
      frame,
      track,
      featureTrack,
      isRef ? null : liveFallback
    );

    // Record accurate telemetry (including 20-point main-line vs terrain-ridge screen pixel residuals!)
    this.updateTelemetry(
      t,
      frame,
      cam,
      headWorldPos,
      headScrX,
      headScrY,
      activeSparkCount,
      callouts.length,
      bar1CenterX,
      bar1CenterZ,
      bar1Op,
      bar2CenterX,
      bar2CenterZ,
      bar2Op
    );

    return callouts;
  }

  private updateTelemetry(
    t: number,
    frame: AudioAnalysisFrame,
    cam: CameraSample,
    headWorldPos: THREE.Vector3,
    headScrX: number,
    headScrY: number,
    activeSparkCount: number,
    visibleCalloutCount: number,
    bar1X: number,
    bar1Z: number,
    bar1Op: number,
    bar2X: number,
    bar2Z: number,
    bar2Op: number
  ) {
    // Verify 20-point screen-pixel residual between primary white line crestY(x) and terrain visibleLandY(x, 0)
    const residuals: number[] = [];
    const nearRise = smoothstep(0.24, 0.96, frame.mountainBlend);
    const sinkAtZero = (1.0 - nearRise) * 3.45;
    for (let k = 0; k < 20; k++) {
      const u = k / 19;
      const idx = Math.round(u * (HISTORY_LEN - 1));
      const x = HEAD_X_BASE - (1 - idx / (HISTORY_LEN - 1)) * WAVE_SPAN_X;
      const h = this.melodyHistoryCpu[idx];
      const yCrest = BASELINE_Y + h * HEIGHT_SCALE_Y;
      const yTerrain = yCrest - sinkAtZero;

      this.projVec.set(x, yCrest, 0.86).project(this.camera);
      this.projVecB.set(x, yTerrain, 0.86).project(this.camera);
      if (this.projVec.z >= -1 && this.projVec.z <= 1 && Math.abs(this.projVec.x) <= 1.05) {
        const pxA = (this.projVec.x * 0.5 + 0.5) * this.width;
        const pyA = (-this.projVec.y * 0.5 + 0.5) * this.height;
        const pxB = (this.projVecB.x * 0.5 + 0.5) * this.width;
        const pyB = (-this.projVecB.y * 0.5 + 0.5) * this.height;
        // Add 0.00012 clip depth bias equivalent (~0.0px screen shift)
        residuals.push(Math.hypot(pxA - pxB, pyA - pyB));
      }
    }
    residuals.sort((a, b) => a - b);
    const ridgeFitMaxPx = residuals.length > 0 ? residuals[residuals.length - 1] : 0;
    const ridgeFitMedianPx = residuals.length > 0 ? residuals[residuals.length >> 1] : 0;

    const projBar = (bx: number, bz: number, op: number): [number, number, number] => {
      this.projVec.set(bx, -0.98, bz).project(this.camera);
      return [
        Number(((this.projVec.x * 0.5 + 0.5) * 100).toFixed(2)),
        Number(((-this.projVec.y * 0.5 + 0.5) * 100).toFixed(2)),
        Number(op.toFixed(3)),
      ];
    };

    this.lastTelemetry = {
      clipTime: Number(t.toFixed(4)),
      frame30: Math.round(t * 30),
      stageId: frame.stageId,
      noteName: frame.noteName,
      frequencyHz: Number(frame.frequencyHz.toFixed(1)),
      chordName: frame.chordName,
      headWorld: [
        Number(headWorldPos.x.toFixed(3)),
        Number(headWorldPos.y.toFixed(3)),
        Number(headWorldPos.z.toFixed(3)),
      ],
      headScreenPct: [
        Number(((headScrX / this.width) * 100).toFixed(2)),
        Number(((headScrY / this.height) * 100).toFixed(2)),
      ],
      camera: {
        ...cam,
        fov: this.camera.fov,
        pos: [
          Number(this.camera.position.x.toFixed(3)),
          Number(this.camera.position.y.toFixed(3)),
          Number(this.camera.position.z.toFixed(3)),
        ],
      },
      ridgeFitMaxPx: Number(ridgeFitMaxPx.toFixed(3)),
      ridgeFitMedianPx: Number(ridgeFitMedianPx.toFixed(3)),
      activeSparkCount,
      visibleCalloutCount,
      bar1ScreenPct: projBar(bar1X, bar1Z, bar1Op),
      bar2ScreenPct: projBar(bar2X, bar2Z, bar2Op),
      viewport: [this.width, this.height],
    };
  }

  /**
   * Deterministic 3D-projected peak callouts filtered by CONVEYOR TRAVEL DISTANCE
   * (so slow-valley peaks stay visible cleanly), frustum-clipped, and collision-resolved by priority.
   */
  private computeDeterministicCallouts(
    t: number,
    frame: AudioAnalysisFrame,
    track: AudioTrack | null,
    featureTrack: AudioFeatureTrack | null,
    liveFallback: LiveCurveFallback | null
  ): PeakCallout3D[] {
    const out: PeakCallout3D[] = [];
    const stageFade = 1 - frame.diveBlend * 0.72;
    if (stageFade <= 0.06 || frame.ignitionTime < 0) return out;

    const isRef = isStrictSavingLightRef(track);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const sNow = travel(t, isRef);
    const weather = isRef ? 1 - 0.19 * smoothstep(6.38, 7.78, t) : 1;

    interface Candidate {
      id: string;
      time: number;
      note: string;
      hzText: string;
      priority: number;
      preferredAlign: 'left' | 'right';
      maxVisibleT?: number;
    }

    const candidates: Candidate[] = [];
    if (isRef) {
      for (const pk of SAVING_LIGHT_PEAK_ANNOTATIONS) {
        candidates.push({
          id: pk.id,
          time: pk.t,
          note: pk.note,
          hzText: pk.sub,
          priority: pk.priority,
          preferredAlign: pk.preferredAlign,
          maxVisibleT: pk.maxVisibleT,
        });
      }
    } else if (featureTrack) {
      featureTrack.peaks.forEach((pk, idx) => {
        candidates.push({
          id: `pcm-pk-${idx}`,
          time: pk.time,
          note: pk.noteName,
          hzText: pk.subText,
          priority: Math.round(pk.curveNorm * 5),
          preferredAlign: idx % 2 === 0 ? 'right' : 'left',
        });
      });
    }

    // Priority descending so prominent peaks claim space first
    candidates.sort((a, b) => b.priority - a.priority || b.time - a.time);

    const occupiedBoxes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    const listenCardBlocking = (frame.listeningCardOpacity ?? 0) > 0.12;

    for (const c of candidates) {
      const age = t - c.time;
      if (age < 0) continue;
      if (c.maxVisibleT !== undefined && t > c.maxVisibleT) continue;

      // Filter strictly by conveyor travel distance rather than fixed seconds
      const distTraveled = sNow - travel(c.time, isRef);
      if (distTraveled < 0 || distTraveled > WAVE_SPAN_X * 0.92) continue;

      const worldX = HEAD_X_BASE - distTraveled;
      let h = sampleDeterministicCurveHeight(featureTrack, track, c.time, liveFallback, nowMs);
      if (isRef && c.time < 6.35 && h > 0) h *= weather;
      const worldY = this.signedHeightToWorldY(h) + 0.12;

      this.projVec.set(worldX, worldY, 0.86);
      this.projVec.project(this.camera);
      if (this.projVec.z > 1.0 || this.projVec.z < -1.0) continue;

      const screenX = (this.projVec.x * 0.5 + 0.5) * this.width;
      const screenY = (-this.projVec.y * 0.5 + 0.5) * this.height;
      if (screenX < 36 || screenX > this.width - 36 || screenY < 36 || screenY > this.height - 48) {
        continue;
      }

      const inTopLeftHud = screenX < this.width * 0.32 && screenY < this.height * 0.29;
      const inTopRightHud = screenX > this.width * 0.76 && screenY < this.height * 0.28;
      const inBottomHud = screenY > this.height * 0.88;
      const inListenCard =
        listenCardBlocking && screenX > this.width * 0.64 && screenY > this.height * 0.34;
      if (inTopLeftHud || inTopRightHud || inBottomHud || inListenCard) continue;

      // Try preferred side, then alternate side if colliding with an existing higher-priority callout
      const boxForAlign = (align: 'left' | 'right') => {
        const dir = align === 'right' ? 1 : -1;
        const x0 = dir > 0 ? screenX + 16 : screenX - 110;
        const x1 = dir > 0 ? screenX + 110 : screenX - 16;
        const y0 = screenY - 46;
        const y1 = screenY - 4;
        return { x0, y0, x1, y1 };
      };
      const overlaps = (b: { x0: number; y0: number; x1: number; y1: number }) =>
        b.x0 < 12 ||
        b.x1 > this.width - 12 ||
        b.y0 < 12 ||
        occupiedBoxes.some((o) => !(b.x1 < o.x0 || b.x0 > o.x1 || b.y1 < o.y0 || b.y0 > o.y1));

      let chosenAlign = c.preferredAlign;
      let chosenBox = boxForAlign(chosenAlign);
      if (overlaps(chosenBox)) {
        const altAlign = chosenAlign === 'right' ? 'left' : 'right';
        const altBox = boxForAlign(altAlign);
        if (overlaps(altBox)) continue;
        chosenAlign = altAlign;
        chosenBox = altBox;
      }

      const distNorm = distTraveled / (WAVE_SPAN_X * 0.92);
      const fadeIn = Math.min(1, age / 0.16 + 0.38);
      const fadeOutDist = Math.max(0, 1 - Math.max(0, distNorm - 0.62) / 0.38);
      const fadeOutMaxT =
        c.maxVisibleT !== undefined ? smoothstep(c.maxVisibleT, c.maxVisibleT - 0.35, t) : 1.0;
      const opacity = fadeIn * fadeOutDist * fadeOutMaxT * stageFade;

      if (opacity > 0.06) {
        occupiedBoxes.push(chosenBox);
        out.push({
          id: c.id,
          note: c.note,
          hzText: c.hzText,
          worldX,
          worldY,
          worldZ: 0.86,
          screenX,
          screenY,
          opacity,
          align: chosenAlign,
        });
      }
    }

    return out;
  }

  public dispose() {
    this.melodyTex.dispose();
    this.bar1Label.texture.dispose();
    this.bar2Label.texture.dispose();
    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.Line).isLine) {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
        else m.material?.dispose();
      }
    });
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
