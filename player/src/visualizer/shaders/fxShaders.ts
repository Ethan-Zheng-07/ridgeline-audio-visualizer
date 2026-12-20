import * as THREE from 'three';

/**
 * Tight, jewel-sharp glowing white-gold laser core & compact warm halo.
 * Depth-tested so foreground obsidian peaks genuinely occlude the dot during steep dives (t=12.1s, 12.9s)!
 */
export function createLaserHeadMaterial(depthTest = true): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uIntensity: { value: 1.0 },
      uStretch: { value: 1.0 },
      uIgnitionBoost: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 pos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // Tiny forward bias so the core never z-fights with the exact ridge crest it sits on,
        // while still cleanly hiding behind nearer foreground mountain mass!
        pos.z -= 0.00025 * pos.w;
        gl_Position = pos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform float uIntensity;
      uniform float uStretch;
      uniform float uIgnitionBoost;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;

        float halfSeg = clamp((uStretch - 1.0) * 0.10, 0.0, 0.28);
        vec2 q = vec2(p.x * (1.35 + halfSeg * 1.4), max(0.0, abs(p.y) - halfSeg));
        float d = length(q);

        float hotCore = exp(-d * d * 88.0);
        float midGlow = exp(-d * d * 19.0);
        float outerAura = exp(-d * 6.0);

        vec3 coreCol = vec3(2.30, 2.12, 1.52);
        vec3 goldCol = vec3(1.28, 0.82, 0.24);
        vec3 auraCol = vec3(0.48, 0.27, 0.07);

        vec3 col = coreCol * hotCore + goldCol * midGlow * 0.76 + auraCol * outerAura * 0.32;
        col *= (uIntensity + uIgnitionBoost * 0.85);

        float alpha = clamp(hotCore + midGlow * 0.72 + outerAura * 0.34, 0.0, 1.0);
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Full-height vertical white-gold impact pillar at T=0 that cleanly splits the screen
 * on Go-stone touchdown (frame 26), then rapidly cools down into a crisp 1px gold calibration hairline.
 */
export function createIgnitionPillarMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uFlash: { value: 0 },
      uOpacity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform float uFlash;
      uniform float uOpacity;

      void main() {
        if (uOpacity <= 0.002) discard;
        float dx = abs(vUv.x - 0.5) * 2.0;

        float thinLine = exp(-dx * dx * 4800.0);
        float wideBeam = exp(-dx * dx * mix(900.0, 48.0, uFlash)) * uFlash;
        float softHalo = exp(-dx * 11.0) * uFlash * 0.45;

        float vFade = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);

        vec3 lineCol = vec3(0.85, 0.68, 0.34) * thinLine * 0.82;
        vec3 flashCol = vec3(2.4, 2.1, 1.4) * wideBeam + vec3(1.1, 0.78, 0.26) * softHalo;

        vec3 col = (lineCol + flashCol) * vFade * uOpacity;
        float alpha = clamp((thinLine * 0.72 + wideBeam + softHalo) * vFade * uOpacity, 0.0, 1.0);
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Crisp 1px golden circle ring for Go-stone impact shockwave ripple & Stage 1 aiming reticle.
 */
export function createGoldRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: { value: 0 },
      uThickness: { value: 0.012 },
      uHdrBoost: { value: 0.95 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform float uOpacity;
      uniform float uThickness;
      uniform float uHdrBoost;

      void main() {
        if (uOpacity <= 0.002) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float ringDist = abs(r - 0.92);

        float sharp = 1.0 - smoothstep(uThickness * 0.35, uThickness * 1.35, ringDist);
        float glow = exp(-ringDist * 42.0) * 0.25;

        vec3 col = vec3(1.05, 0.86, 0.44) * (sharp + glow) * uHdrBoost;
        float alpha = clamp((sharp + glow * 0.5) * uOpacity, 0.0, 1.0);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Crisp directional metallic weld-spark streaks (white-gold core -> amber tail, depth-tested against terrain!).
 */
export function createWeldSparkMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      precision highp float;
      attribute float aLife;
      attribute float aAlong;
      varying float vLife;
      varying float vAlong;

      void main() {
        vLife = aLife;
        vAlong = aAlong;
        vec4 pos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        pos.z -= 0.00018 * pos.w;
        gl_Position = pos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying float vLife;
      varying float vAlong;

      void main() {
        if (vLife <= 0.01) discard;
        float taper = smoothstep(0.0, 0.85, vAlong);
        vec3 hotWhite = vec3(2.3, 2.05, 1.40);
        vec3 ember = vec3(1.30, 0.74, 0.20);
        vec3 col = mix(ember, hotWhite, clamp(vLife * 0.7 + vAlong * 0.5, 0.0, 1.0));
        float alpha = pow(vLife, 1.15) * taper;
        gl_FragColor = vec4(col * (0.72 + vLife * 0.62), alpha);
      }
    `,
  });
}
