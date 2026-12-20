import * as THREE from 'three';

/**
 * Dual-scale warm-gold CAD Oscilloscope blueprint shader + faint drifting topographic contours
 * + Stage 0 pre-glow local illumination patch (frames 24-25) + radial molten-amber flash (frame 26).
 */
export function createCadGridMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uPreGlow: { value: 0 },
      uHeadPos: { value: new THREE.Vector2(0.8, -0.6) },
      uScrollX: { value: 0 },
      uIgnitionFlash: { value: 0 },
      uEnergy: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vWorldXY;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldXY = wp.xy;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vWorldXY;

      uniform float uTime;
      uniform float uOpacity;
      uniform float uPreGlow;
      uniform vec2 uHeadPos;
      uniform float uScrollX;
      uniform float uIgnitionFlash;
      uniform float uEnergy;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = rot * p * 2.02;
          a *= 0.5;
        }
        return v;
      }

      float gridLine(vec2 coord, float stepSize, float thickness) {
        vec2 p = coord / stepSize;
        vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
        float line = min(g.x, g.y);
        return 1.0 - smoothstep(thickness * 0.5, thickness * 1.4, line);
      }

      void main() {
        float activeVis = max(uOpacity, uPreGlow);
        if (activeVis <= 0.002) discard;

        vec2 gp = vWorldXY + vec2(uScrollX * 0.08, 0.0);
        float major = gridLine(gp, 1.6, 1.05);
        float minor = gridLine(gp, 0.4, 0.75);

        vec2 tp = vWorldXY * 0.23 + vec2(uScrollX * 0.06, uTime * 0.025);
        float field = fbm(tp);
        float contourVal = abs(fract(field * 11.0) - 0.5) / max(0.001, fwidth(field * 11.0));
        float contourLine = 1.0 - smoothstep(0.4, 1.45, contourVal);

        float dHead = length(vWorldXY - uHeadPos);
        float localWarm = exp(-dHead * dHead * 0.14);
        float tightPrePatch = exp(-dHead * dHead * 0.48);
        float wideWarm = exp(-dHead * 0.28);

        float baseDist = abs(vWorldXY.y + 1.05);
        float dash = step(0.42, fract(vWorldXY.x * 0.85));
        float baseline = (1.0 - smoothstep(0.004, 0.018, baseDist)) * dash * 0.25;

        vec3 baseGridCol = vec3(0.32, 0.27, 0.17);
        vec3 warmGoldCol = vec3(0.86, 0.67, 0.30);
        vec3 contourCol = mix(vec3(0.18, 0.20, 0.24), vec3(0.62, 0.48, 0.24), localWarm * 0.75 + uIgnitionFlash * 0.5);

        // Full Stage 1 grid contribution
        float gridIntensity =
          major * (0.16 + wideWarm * 0.34 + localWarm * 0.48 + uIgnitionFlash * 0.55) +
          minor * (0.045 + localWarm * 0.16 + uIgnitionFlash * 0.22);

        vec3 fullCol = mix(baseGridCol, warmGoldCol, clamp(localWarm * 0.9 + uIgnitionFlash * 0.7, 0.0, 1.0)) * gridIntensity;
        fullCol += contourCol * contourLine * (0.14 + wideWarm * 0.24 + uIgnitionFlash * 0.25);
        fullCol += vec3(0.65, 0.52, 0.26) * baseline * (0.5 + wideWarm);
        fullCol += vec3(0.55, 0.36, 0.12) * exp(-dHead * dHead * 0.32) * (0.18 + uEnergy * 0.12 + uIgnitionFlash * 0.45);

        // Stage 0 pre-glow (frames 24-25): ONLY a tight local warm patch on the grid around the seed dot
        float preGrid = (major * 0.65 + minor * 0.24) * tightPrePatch;
        vec3 preCol = warmGoldCol * preGrid + vec3(0.48, 0.32, 0.10) * tightPrePatch * 0.32;

        float vig = 1.0 - smoothstep(6.5, 16.0, length(vWorldXY * vec2(0.7, 1.05)));
        float fullAlpha = clamp((gridIntensity + contourLine * 0.24 + localWarm * 0.35 + uIgnitionFlash * 0.4) * vig, 0.0, 0.96) * uOpacity;
        float preAlpha = clamp((preGrid + tightPrePatch * 0.35) * uPreGlow, 0.0, 0.88);

        vec3 col = fullCol * uOpacity + preCol * uPreGlow * (1.0 - uOpacity);
        float alpha = max(fullAlpha, preAlpha);
        gl_FragColor = vec4(col * 0.46, alpha);
      }
    `,
  });
}

/**
 * Deep twilight atmospheric sky dome transitioning seamlessly from pure obsidian (CAD stage)
 * to cold moonlight slate-indigo alpine horizon mist (3D Wave & Glacial Mountain stages).
 */
export function createTwilightSkyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTwilightBlend: { value: 0 },
      uMountainBlend: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec3 vDir;
      uniform float uTwilightBlend;
      uniform float uMountainBlend;
      uniform float uTime;

      void main() {
        float y = vDir.y;

        // Stage 0/1: deep warm obsidian charcoal
        vec3 cadBg = vec3(0.010, 0.009, 0.009);

        // Stage 2/3/4: cold blue-slate twilight sky-sea (rich horizon contrast behind alpine ranges, below bloom)
        vec3 zenith = vec3(0.011, 0.017, 0.030);
        vec3 horizon = mix(vec3(0.072, 0.108, 0.165), vec3(0.095, 0.136, 0.195), uMountainBlend);
        vec3 nadir = vec3(0.012, 0.019, 0.034);

        float horBand = exp(-abs(y - 0.05) * 5.2);
        vec3 twilight = mix(nadir, zenith, smoothstep(-0.25, 0.45, y));
        twilight = mix(twilight, horizon, horBand * 0.90);

        vec3 moonDir = normalize(vec3(-0.55, 0.34, -0.75));
        float moonGlow = pow(max(0.0, dot(normalize(vDir), moonDir)), 5.5) * 0.085 * uTwilightBlend;
        twilight += vec3(0.45, 0.58, 0.78) * moonGlow;

        float mist = exp(-pow((y - 0.045) * 10.5, 2.0)) * 0.065 * uTwilightBlend;
        twilight += vec3(0.32, 0.45, 0.64) * mist;

        vec3 col = mix(cadBg, twilight, uTwilightBlend);
        gl_FragColor = vec4(col * mix(0.42, 0.18, uMountainBlend), 1.0);
      }
    `,
  });
}
