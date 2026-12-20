import * as THREE from 'three';
import { TERRAIN_FIELD_GLSL, fieldUniforms } from './terrainFieldGLSL';

/**
 * Creates a matte cool silver-white valley snow typography projection texture
 * (matching reference frames f_242 & f_282: BOTH BAR 03 and BAR 04 use matte silver-white "D MINOR · Ib").
 */
export function createValleyLabelTexture(
  initialBar = 'BAR 03',
  initialSub = 'D MINOR · Ib'
): {
  texture: THREE.CanvasTexture;
  update: (barText: string, subText: string) => void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 16;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  let lastKey = '';

  const update = (barText: string, subText: string) => {
    const key = `${barText}|${subText}`;
    if (key === lastKey) return;
    lastKey = key;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!barText) {
      texture.needsUpdate = true;
      return;
    }

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Crisp matte alpine silver-white headline (no emissive yellow bloom)
    ctx.fillStyle = 'rgba(226, 234, 245, 0.90)';
    ctx.font = '800 208px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
    ctx.fillText(barText, canvas.width * 0.5, canvas.height * 0.40, 980);

    // Subtle matte hairline divider
    ctx.fillStyle = 'rgba(202, 214, 230, 0.46)';
    ctx.fillRect(canvas.width * 0.25, canvas.height * 0.615, canvas.width * 0.50, 3.5);

    // Matte cool silver-white subtitle ("D MINOR · Ib")
    ctx.fillStyle = 'rgba(206, 218, 234, 0.84)';
    ctx.font = '700 70px "Barlow Condensed", "JetBrains Mono", sans-serif';
    ctx.fillText(subText, canvas.width * 0.5, canvas.height * 0.765, 920);
    ctx.restore();

    texture.needsUpdate = true;
  };

  update(initialBar, initialSub);
  return { texture, update };
}

/**
 * Glacial Obsidian & Alpine Snow Terrain Shader:
 *  - Smooth finite-difference geometric normals (ZERO crumpled aluminum-foil triangle facets!)
 *  - Flow-aligned downhill rock striations & slope/concavity snow masks
 *  - Layered misty slate-blue distant mountain massifs (NO black void gaps)
 *  - Dual independent world-space BAR 03 / BAR 04 snow projections (ZERO mid-valley teleport!)
 *  - Strict luminance ceiling below Bloom threshold so snow & typography stay razor-crisp
 */
export function createMountainTerrainMaterial(
  bar1Tex: THREE.CanvasTexture,
  bar2Tex: THREE.CanvasTexture,
  melody: THREE.DataTexture
) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...fieldUniforms(melody),
      uBar1Tex: { value: bar1Tex },
      uBar1Center: { value: new THREE.Vector2(8.0, -5.4) },
      uBar1Opacity: { value: 0 },
      uBar2Tex: { value: bar2Tex },
      uBar2Center: { value: new THREE.Vector2(8.0, -5.4) },
      uBar2Opacity: { value: 0 },
      uHeadWorldPos: { value: new THREE.Vector3(2.15, -1.05, 0.86) },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    vertexShader:
      TERRAIN_FIELD_GLSL +
      /* glsl */ `
      varying vec3 vPos;
      varying vec3 vGeomNormal;
      varying vec2 vSlopeGrad;
      varying float vConcavity;

      void main() {
        float x = position.x;
        float d = 0.86 - position.z;
        float yC = visibleLandY(x, d);

        // Smooth analytical-style finite-difference normal from the exact heightfield
        float epsX = mix(0.065, 0.24, smoothstep(1.8, 14.0, abs(d)));
        float epsD = mix(0.065, 0.26, smoothstep(1.8, 14.0, abs(d)));
        float yL = visibleLandY(x - epsX, d);
        float yR = visibleLandY(x + epsX, d);
        float yF = visibleLandY(x, d - epsD); // +z direction
        float yB = visibleLandY(x, d + epsD); // -z direction

        float dydx = (yR - yL) / (2.0 * epsX);
        float dydz = (yF - yB) / (2.0 * epsD);
        float dydd = -dydz;

        vGeomNormal = normalize(vec3(-dydx, 1.0, -dydz));
        vSlopeGrad = vec2(dydx, dydd);
        vConcavity = (yL + yR + yF + yB) * 0.25 - yC;

        vPos = vec3(x, yC, position.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
      }
      `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uRock, uBar1Tex, uBar2Tex;
      uniform vec3 uHeadWorldPos;
      uniform vec2 uBar1Center, uBar2Center;
      uniform float uBar1Opacity, uBar2Opacity, uScrollX, uMountainBlend;

      varying vec3 vPos;
      varying vec3 vGeomNormal;
      varying vec2 vSlopeGrad;
      varying float vConcavity;

      vec4 sampleBarProjection(sampler2D tex, vec2 center) {
        float along = center.y - vPos.z;
        vec2 uv = vec2((vPos.x - center.x - 0.54 * along) / 8.8, along / 7.8) + 0.5;
        if (uv.x <= 0.01 || uv.x >= 0.99 || uv.y <= 0.01 || uv.y >= 0.99) {
          return vec4(0.0);
        }
        return texture2D(tex, uv);
      }

      void main() {
        float d = 0.86 - vPos.z;
        // Match the exact depth-parallax scroll speed of terrainFieldGLSL (1.0x near/valley, 0.42x far ranges)
        float parallaxScroll = mix(uScrollX, uScrollX * 0.42, smoothstep(8.2, 15.2, max(0.0, d)));
        vec2 p = vec2(vPos.x + parallaxScroll, d);
        vec3 geomN = normalize(vGeomNormal);
        float distFade = smoothstep(5.5, 17.5, d);

        // Triplanar blend for steep obsidian cliffs: eliminates vertical UV stretching on steep peaks (f346/f373/f415)!
        float steepness = smoothstep(0.25, 0.82, 1.0 - geomN.y);
        vec2 flowVec = normalize(vSlopeGrad + vec2(-0.42, 0.24) + vec2(1e-4));
        vec2 planarUV = p * vec2(0.18, 0.14) + flowVec * 0.10;
        vec2 wallUV = vec2(p.x * 0.22 + d * 0.12, vPos.y * 0.26 - d * 0.08);

        vec4 rockMacro = texture2D(uRock, p * vec2(0.095, 0.088));
        vec4 rockPlanar = texture2D(uRock, planarUV);
        vec4 rockWall = texture2D(uRock, wallUV);
        vec4 rockGully = mix(rockPlanar, rockWall, steepness);

        vec4 rockMedPlanar = texture2D(uRock, p * 0.56 + flowVec * 0.04);
        vec4 rockMedWall = texture2D(uRock, vec2(p.x * 0.58 + d * 0.20, vPos.y * 0.62));
        vec4 rockMed = mix(rockMedPlanar, rockMedWall, steepness);
        vec4 rockFine = texture2D(uRock, mix(p * 1.95, vec2(p.x * 1.85, vPos.y * 1.85), steepness));

        // Detail normal perturbation attenuated cleanly with distance so far mountains never buzz
        float detailWeight = mix(1.0, 0.18, distFade);
        vec2 microGrad =
          ((rockGully.gb - 0.5) * 0.82 +
           (rockMed.gb - 0.5) * 0.48 +
           (rockFine.gb - 0.5) * 0.22) * detailWeight;
        vec3 n = normalize(geomN + vec3(-microGrad.x, 0.0, microGrad.y));

        // Oblique cold moonlight key + grazing rim light
        vec3 moonDir = normalize(vec3(-0.58, 0.54, -0.61));
        vec3 rimDir = normalize(vec3(0.72, 0.34, 0.22));
        float ndl = max(0.0, dot(n, moonDir));
        float softSun = smoothstep(0.04, 0.90, ndl);
        float rimLight = pow(max(0.0, dot(n, rimDir)), 2.6);

        // Geological snow/glacial-ice accumulation mask: concentrated in the mid-valley basin & upper shelves;
        // distant ranges (d > 9.5) and steep near obsidian faces stay deep moody volcanic black!
        float slopeFlat = smoothstep(0.42, 0.88, geomN.y);
        float pocketSnow = smoothstep(-0.04, 0.16, vConcavity);
        float valleyZone = smoothstep(0.85, 2.9, d) * (1.0 - smoothstep(8.2, 11.8, d));
        float farDarken = smoothstep(8.8, 13.5, d);
        float snowNoise = rockMacro.r * 0.52 + rockGully.r * 0.48;
        float snowMask = clamp(
          (slopeFlat * (0.40 + 0.60 * snowNoise) +
           pocketSnow * 0.26 +
           valleyZone * 0.48) * (1.0 - farDarken * 0.86) -
          (1.0 - smoothstep(0.02, 0.85, d)) * 0.98,
          0.0,
          1.0
        );

        // Monumental jet-black obsidian basalt on foreground peaks & steep cliff faces (matching f_242 & f_346)
        vec3 obsidianDark = vec3(0.0035, 0.0055, 0.010);
        vec3 obsidianMid = vec3(0.014, 0.021, 0.036);
        float rockFacet = clamp(0.22 + 0.78 * softSun, 0.0, 1.0);
        vec3 rockCol = mix(obsidianDark, obsidianMid, rockFacet * (0.36 + 0.64 * rockGully.r));

        // Crisp cold moonlight glaze concentrated on upper obsidian shoulders & windward ridges (NOT washing out lower walls!)
        float nearFace = 1.0 - smoothstep(-0.10, 1.8, d);
        float shoulderBand = smoothstep(-0.8, 1.4, vPos.y) * smoothstep(-1.4, 0.25, d);
        float ridgeFrost = pow(clamp(rockGully.r * 0.58 + rockMed.r * 0.42, 0.0, 1.0), 3.4);
        rockCol += nearFace * shoulderBand * vec3(0.16, 0.22, 0.34) * (rimLight * 0.65 + ridgeFrost * softSun * 0.48);

        // Glacial valley black-ice & frosted snow crust (dark slate rock undertones + crisp moonlight specular veins)
        vec3 snowShadow = vec3(0.032, 0.046, 0.072);
        vec3 snowLit = vec3(0.27, 0.34, 0.46);
        float iceVein = pow(clamp(rockGully.r * 0.55 + rockMed.r * 0.45, 0.0, 1.0), 2.0);
        float snowSparkle = pow(ndl, 2.8) * (0.22 + 0.52 * rockMed.r + 0.38 * rockFine.a) * detailWeight;
        vec3 snowCol = mix(snowShadow, snowLit, clamp(softSun * (0.58 + 0.42 * iceVein) + 0.08, 0.0, 1.0));
        snowCol += vec3(0.32, 0.40, 0.54) * snowSparkle * mix(1.0, 0.08, distFade);

        vec3 col = mix(rockCol, snowCol, snowMask);

        // Independent world-space BAR 03 & BAR 04 snow projections (receive moonlight & snow grain)
        float snowLightMod = 0.68 + 0.28 * softSun + 0.08 * rockMed.r;
        if (uBar1Opacity > 0.004) {
          vec4 ink1 = sampleBarProjection(uBar1Tex, uBar1Center);
          col = mix(col, ink1.rgb * snowLightMod, ink1.a * uBar1Opacity * smoothstep(1.2, 2.8, d));
        }
        if (uBar2Opacity > 0.004) {
          vec4 ink2 = sampleBarProjection(uBar2Tex, uBar2Center);
          col = mix(col, ink2.rgb * snowLightMod, ink2.a * uBar2Opacity * smoothstep(1.2, 2.8, d));
        }

        // Layered atmospheric perspective on distant ranges (deep misty slate-indigo, matching f_242/f_346)
        float farRangeMask = smoothstep(8.6, 19.5, d);
        vec3 valleyMist = vec3(0.036, 0.054, 0.088);
        vec3 farAlpineMist = vec3(0.018, 0.028, 0.048);
        float valleyFogBand = exp(-0.16 * (d - 9.2) * (d - 9.2)) * smoothstep(1.8, -1.0, vPos.y);
        col = mix(col, valleyMist, clamp(valleyFogBand * 0.52 + distFade * 0.26, 0.0, 0.62));
        col = mix(col, farAlpineMist, farRangeMask * 0.72);
        // Subtle moonlight silhouette rim on distant dark peaks
        float farCrestRim = smoothstep(8.5, 13.5, d) * smoothstep(-0.1, 3.2, vPos.y) * smoothstep(0.30, 0.88, softSun);
        col += vec3(0.062, 0.088, 0.135) * farCrestRim * (1.0 - smoothstep(20.0, 29.0, d));

        // Gentle fade into horizon at extreme far edge
        col *= 1.0 - 0.68 * smoothstep(19.0, 30.0, d);

        // Tight warm amber light spill cast by the laser head onto nearby obsidian rock
        vec3 toHead = uHeadWorldPos - vPos;
        float headDist = length(toHead);
        float headFacing = 0.25 + 0.75 * max(0.0, dot(n, toHead / max(0.001, headDist)));
        col += vec3(0.95, 0.64, 0.24) * 0.15 * headFacing * exp(-2.7 * headDist);

        // Two-stage opacity fade matching S02->S03 emergence
        float alpha = smoothstep(0.0, 0.38, uMountainBlend);
        gl_FragColor = vec4(col, alpha);
      }
      `,
  });
}
