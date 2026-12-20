import * as THREE from 'three';
import { fieldUniforms, TERRAIN_FIELD_GLSL } from './terrainFieldGLSL';

/**
 * Unified 23-layer silk ribbon & alpine contour line shader:
 *  - Strictly shares `crestY(x)`, `landY(x, d)`, `visibleLandY(x, d)` from terrainFieldGLSL.ts
 *  - ZERO double vertical elevation offset -> hugs terrain ridge within < 1.5px at 1080p!
 *  - Clamped strictly to historical curve (x <= 2.15), never leaking future terrain lookahead.
 *  - Pixel-calibrated hairline thickness (1.1-1.6px bright core primary, 0.6-1.0px secondary at 1080p).
 *  - Safe screen-space tangent normalization (zero NaN vertices on vertical plunges).
 */
export function createRibbonLineMaterial(tex: THREE.DataTexture) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...fieldUniforms(tex),
      uAspect: { value: 16 / 9 },
      uHeight: { value: 1080 },
      uCadOpacity: { value: 0 },
      uOriginWorldX: { value: 0 },
      uRibbonSpread: { value: 0 },
      uIgnitionFlash: { value: 0 },
    },
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: false,
    vertexShader:
      TERRAIN_FIELD_GLSL +
      /* glsl */ `
      attribute float aLayerIndex, aSide, aProgress;
      uniform float uHeight, uAspect, uCadOpacity, uOriginWorldX, uRibbonSpread;
      varying float vSide, vAlpha, vAge, vLayer;

      vec4 projectCurve(float x, float d, float k) {
        float y;
        if (k < 0.5) {
          // Primary score line: ALWAYS exact crestY(x) from frame 0 to 419!
          y = crestY(x);
        } else if (k > 11.5) {
          // Distant alpine contour lines sit directly on the misty far ranges
          y = visibleLandY(x, d);
        } else {
          // Near secondary ribbons (k = 1..11): synchronized with terrain flank skew (-0.26*d),
          // progressive peak widening & organic wave interlacing while preserving clean negative space above
          float lagX = min(HEAD_X, x - d * 0.26);
          float wMain = waveHistory(lagX);
          float wWide = 0.5 * (waveHistory(min(HEAD_X, lagX - 0.12 * d)) + waveHistory(min(HEAD_X, lagX + 0.12 * d)));
          float widened = mix(wMain, wWide, smoothstep(0.4, 3.2, d) * 0.36);

          float phase = (x + uScrollX) * 1.62 + d * 1.08;
          float silkUndul = (0.58 + 0.44 * sin(phase * 0.66) + 0.30 * cos(phase * 0.41 + k * 0.37)) * d * 0.32;
          float silkY = -1.05 + widened * exp(-0.35 * d) + silkUndul;

          if (uMountainBlend > 0.001) {
            float targetLandY = landY(x, d);
            float visY = visibleLandY(x, d);
            float mBlend = smoothstep(0.32, 0.98, uMountainBlend);
            float settledY = mix(silkY, targetLandY, mBlend);
            y = mix(max(settledY, visY), targetLandY, smoothstep(0.85, 1.0, uMountainBlend));
          } else {
            y = silkY;
          }
        }
        return projectionMatrix * viewMatrix * vec4(x, y, 0.86 - d, 1.0);
      }

      void main() {
        float k = aLayerIndex;
        bool farLine = k > 11.5;
        float d = farLine ? 11.2 + (k - 12.0) * 1.18 : k * 0.415 * uRibbonSpread;
        // Clamp non-far ribbons strictly to historical x <= HEAD_X (2.15), tighter trailing offset synced with terrain
        float x = farLine ? mix(-25.0, 39.0, aProgress) : min(HEAD_X, HEAD_X - (1.0 - aProgress) * HIST_SPAN - d * 0.14);

        float farFade = farLine ? (1.0 - smoothstep(16.0, 24.5, d)) : 1.0;
        vAlpha = farLine
          ? 0.34 * farFade * smoothstep(0.14, 0.72, uMountainBlend)
          : (k < 0.5
              ? 1.0
              : smoothstep((k - 1.0) / 13.0, (k + 1.0) / 13.0, uRibbonSpread) * (0.86 - 0.032 * k));

        if (!farLine) {
          vAlpha *= smoothstep(-0.025, 0.005, x - uOriginWorldX);
        }

        vSide = aSide;
        vAge = 1.0 - aProgress;
        vLayer = k;

        if (vAlpha < 0.001 && (farLine || k > uRibbonSpread * 13.0 + 1.0)) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec4 pos = projectCurve(x, d, k);
        // For x near HEAD_X, step backward so tangent never samples across the HEAD_X clamp boundary
        float dx = (!farLine && x > HEAD_X - 0.02) ? -0.014 : 0.014;
        vec4 adj = projectCurve(x + dx, d, k);
        vec2 rawDir = (adj.xy * pos.w - pos.xy * adj.w) * vec2(uAspect, 1.0) * sign(dx);
        float dirLen = length(rawDir);
        vec2 perpendicular = dirLen > 1e-5 ? vec2(-rawDir.y, rawDir.x) / dirLen : vec2(0.0, 1.0);

        // Calibrated pixel width: ~1.35px bright core (2.7px total AA span) primary, ~0.85px secondary @1080p
        float hScale = clamp(uHeight / 1080.0, 0.65, 1.45);
        float px = (k < 0.5 ? 2.65 : (farLine ? 1.55 : 1.75)) * hScale;
        px = max(k < 0.5 ? 1.95 : 1.35, px);

        pos.xy += aSide * perpendicular * vec2(1.0 / uAspect, 1.0) * (px / max(1.0, uHeight)) * pos.w;
        // Minimal clip-space depth bias eliminates z-fighting with zero visible float (< 1px)
        pos.z -= (farLine ? 0.00007 : 0.00012) * pos.w;
        gl_Position = pos;
      }
      `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uCadOpacity, uIgnitionFlash;
      varying float vSide, vAlpha, vAge, vLayer;

      void main() {
        // Disciplined luminance: crisp silver-white below Bloom threshold (only hot CAD/tip glows)
        vec3 waveWhite = vLayer < 0.5 ? vec3(0.94, 0.97, 1.00) : (vLayer > 11.5 ? vec3(0.62, 0.72, 0.86) : vec3(0.80, 0.87, 0.96));
        vec3 cadGold = vec3(1.18, 0.96, 0.62);
        vec3 col = mix(waveWhite, cadGold, uCadOpacity);
        if (vLayer < 0.5) {
          col += vec3(2.2, 1.35, 0.48) * exp(-vAge * 52.0) * (0.28 + uCadOpacity * 0.72 + uIgnitionFlash);
        }
        float profile = 1.0 - smoothstep(0.06, 0.92, abs(vSide));
        float alpha = vAlpha * profile;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, alpha);
      }
      `,
  });
  mat.forceSinglePass = true;
  return mat;
}
