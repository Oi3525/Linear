// stage2_map.js — Stage 2 & Stage 3 線性代數空間變換系統（紫線 A、藍箭頭 B，支援 Stage 3 隱藏藍線與固定矩陣鎖定）

export const SHEAR_PRESETS = [
  { name: '水平右傾 Shear(+0.8)', k: 0.8 },
  { name: '水平左傾 Shear(-0.8)', k: -0.8 },
  { name: '輕度右傾 Shear(+0.4)', k: 0.4 },
  { name: '強效右傾 Shear(+1.2)', k: 1.2 }
];

export const MATRIX_PRESETS = {
  IDENTITY: {
    name: '單位矩陣 I（空間正常）',
    matrix: [1, 0, 0, 1],
    inverseHint: 'I'
  },
  SHEAR_X: {
    name: '水平右傾 Shear(+0.8)',
    matrix: [1, 0.8, 0, 1],
    inverseHint: '連按 2 次 [E]'
  },
  SHEAR_Z: {
    name: '水平左傾 Shear(-0.8)',
    matrix: [1, -0.8, 0, 1],
    inverseHint: '連按 2 次 [Q]'
  },
  STRETCH_ANISO: {
    name: '非均勻縮放 Stretch',
    matrix: [1.4, 0, 0, 0.7],
    inverseHint: '按 [F] 對齊'
  },
  ROTATE_45: {
    name: '空間旋轉 Rot(45°)',
    matrix: [0.70710678, -0.70710678, 0.70710678, 0.70710678],
    inverseHint: '按 1 次 [R]'
  },
  ROTATE_90: {
    name: '空間正交旋轉 Rot(90°)',
    matrix: [0, -1, 1, 0],
    inverseHint: '連按 2 次 [R]'
  }
};

const mapState = {
  initialized: false,
  visible: false,
  center: { x: 0, y: 0, z: 0 },

  // Boss 空間扭曲矩陣 A（控制紫線網格）
  currentMatrixA: [1, 0, 0, 1],
  targetMatrixA: [1, 0, 0, 1],
  bossShearK: 0,

  // 玩家基底校準矩陣 B（Stage 2 控制藍線箭頭；Stage 3 鎖定為 I）
  currentMatrixB: [1, 0, 0, 1],
  targetMatrixB: [1, 0, 0, 1],
  playerShearK: 0,

  // 彈道殘餘變換矩陣 netMatrix = B⁻¹ * A（Stage 3 時 B = I，故 netMatrix = A）
  compositeMatrixBA: [1, 0, 0, 1],

  lerpSpeed: 5.5,
  currentPresetName: MATRIX_PRESETS.IDENTITY.name,

  // Stage 3 專用控制
  showBlueArrows: true,
  gridScale: 1.0,
  stage3Locked: false
};

let mapGroup = null;
let floorMesh = null;
let floorUniforms = null;
let skyDomeMesh = null;
let skyUniforms = null;
let voidDustPoints = null;
let voidDustData = [];
const monoliths = [];

const hiddenWorldObjects = [];
const disabledCollisionObjects = [];
const disabledColliderArrays = [];
let savedBackground = null;
let savedFog = null;
let worldHidden = false;

// ==========================================
// 0. 2x2 矩陣基礎運算工具
// ==========================================
export function multiply2x2(B, A) {
  return [
    B[0] * A[0] + B[1] * A[2],
    B[0] * A[1] + B[1] * A[3],
    B[2] * A[0] + B[3] * A[2],
    B[2] * A[1] + B[3] * A[3]
  ];
}

export function determinant2x2(M) {
  return M[0] * M[3] - M[1] * M[2];
}

export function inverse2x2(M) {
  const det = determinant2x2(M);
  if (Math.abs(det) < 1e-6) return null;
  return [M[3] / det, -M[1] / det, -M[2] / det, M[0] / det];
}

export function isNearIdentity(M, eps = 0.08) {
  return (
    Math.abs(M[0] - 1) < eps &&
    Math.abs(M[1]) < eps &&
    Math.abs(M[2]) < eps &&
    Math.abs(M[3] - 1) < eps
  );
}

function computeNetDeflectionMatrix(matB, matA) {
  const invB = inverse2x2(matB) || [1, 0, 0, 1];
  return multiply2x2(invB, matA);
}

// ==========================================
// 0.5 隱藏原本場景地圖 + 暫停原地圖碰撞箱
// ==========================================
function objectContainsAny(root, keepSet) {
  if (!root) return false;
  if (keepSet.has(root)) return true;
  if (root.children && root.children.length > 0) {
    for (let i = 0; i < root.children.length; i++) {
      if (objectContainsAny(root.children[i], keepSet)) {
        return true;
      }
    }
  }
  return false;
}

export function registerStage2Colliders(...arrays) {
  for (let i = 0; i < arrays.length; i++) {
    const arr = arrays[i];
    if (!Array.isArray(arr)) continue;
    if (disabledColliderArrays.some((entry) => entry.array === arr)) continue;
    disabledColliderArrays.push({
      array: arr,
      backup: [...arr]
    });
    if (worldHidden) {
      arr.length = 0;
    }
  }
}

function clearRegisteredColliders() {
  for (let i = 0; i < disabledColliderArrays.length; i++) {
    const entry = disabledColliderArrays[i];
    if (entry.backup.length === 0 && entry.array.length > 0) {
      entry.backup = [...entry.array];
    }
    entry.array.length = 0;
  }
}

function restoreRegisteredColliders() {
  for (let i = 0; i < disabledColliderArrays.length; i++) {
    const entry = disabledColliderArrays[i];
    entry.array.length = 0;
    entry.array.push(...entry.backup);
    entry.backup = [];
  }
  disabledColliderArrays.length = 0;
}

export function hideOriginalWorld(scene, keepObjects = [], colliders = null) {
  if (!scene || worldHidden) return;
  worldHidden = true;

  savedBackground = scene.background;
  savedFog = scene.fog;

  scene.background = new THREE.Color(0x04020a);
  scene.fog = new THREE.FogExp2(0x04020a, 0.0036);

  const keepSet = new Set();
  for (let i = 0; i < keepObjects.length; i++) {
    if (keepObjects[i]) keepSet.add(keepObjects[i]);
  }
  if (mapGroup) keepSet.add(mapGroup);

  hiddenWorldObjects.length = 0;
  disabledCollisionObjects.length = 0;

  for (let i = 0; i < scene.children.length; i++) {
    const child = scene.children[i];
    if (!child || !child.visible) continue;
    if (child.isLight || child.isCamera) continue;
    if (objectContainsAny(child, keepSet)) continue;
    if (child.userData && child.userData.keepInStage2) continue;

    hiddenWorldObjects.push(child);
    child.visible = false;

    child.traverse((node) => {
      node.userData._stage2DisabledCollision = true;
      disabledCollisionObjects.push(node);
    });
  }

  if (colliders) {
    if (Array.isArray(colliders) && colliders.length > 0 && Array.isArray(colliders[0])) {
      registerStage2Colliders(...colliders);
    } else if (Array.isArray(colliders)) {
      registerStage2Colliders(colliders);
    }
  }
  clearRegisteredColliders();
}

export function restoreOriginalWorld(scene) {
  if (!scene || !worldHidden) return;
  worldHidden = false;

  scene.background = savedBackground;
  scene.fog = savedFog;

  for (let i = 0; i < hiddenWorldObjects.length; i++) {
    if (hiddenWorldObjects[i]) {
      hiddenWorldObjects[i].visible = true;
    }
  }
  hiddenWorldObjects.length = 0;

  for (let i = 0; i < disabledCollisionObjects.length; i++) {
    if (disabledCollisionObjects[i] && disabledCollisionObjects[i].userData) {
      delete disabledCollisionObjects[i].userData._stage2DisabledCollision;
    }
  }
  disabledCollisionObjects.length = 0;

  restoreRegisteredColliders();
}

// ==========================================
// 1. 初始化變換地板（紫線 = Boss 矩陣 A，格子中央藍箭頭 = 玩家矩陣 B）
// ==========================================
export function initStage2Map(scene, centerPos, options = {}) {
  if (mapState.initialized) {
    disposeStage2Map(scene, false);
  }

  const cx = centerPos ? centerPos.x : 0;
  const cy = centerPos ? centerPos.y : 0;
  const cz = centerPos ? centerPos.z : 0;

  mapState.center = { x: cx, y: cy, z: cz };
  mapState.currentMatrixA = [1, 0, 0, 1];
  mapState.targetMatrixA = [1, 0, 0, 1];
  mapState.bossShearK = 0;

  mapState.currentMatrixB = [1, 0, 0, 1];
  mapState.targetMatrixB = [1, 0, 0, 1];
  mapState.playerShearK = 0;

  mapState.compositeMatrixBA = [1, 0, 0, 1];
  mapState.currentPresetName = MATRIX_PRESETS.IDENTITY.name;
  mapState.showBlueArrows = true;
  mapState.gridScale = 1.0;
  mapState.stage3Locked = false;

  mapGroup = new THREE.Group();
  mapGroup.userData.keepInStage2 = true;
  mapGroup.position.set(cx, cy + 0.04, cz);

  const floorSize = Math.max(options.floorSize || 0, 2400);
  const fadeRadius = Math.max(options.fadeRadius || 0, 960);

  const floorGeo = new THREE.PlaneGeometry(floorSize, floorSize, 1, 1);
  floorGeo.rotateX(-Math.PI / 2);

  floorUniforms = {
    uMatrixA: { value: new THREE.Vector4(1, 0, 0, 1) },
    uInvA: { value: new THREE.Vector4(1, 0, 0, 1) },
    uMatrixB: { value: new THREE.Vector4(1, 0, 0, 1) },
    uPlayerPos: { value: new THREE.Vector2(0, 0) },
    uTime: { value: 0 },
    uCalibrated: { value: 0 },
    uShowArrows: { value: 1.0 },
    uGridScale: { value: 1.0 },
    uFadeRadius: { value: fadeRadius },
    uExpandRadius: { value: 0.0 },
    uBgColor: { value: new THREE.Color(0x04020a) },
    uFloorColor: { value: new THREE.Color(0x090514) },
    uMinorColor: { value: new THREE.Color(0x3b0764) },
    uMajorColor: { value: new THREE.Color(0x9333ea) },
    uMacroColor: { value: new THREE.Color(0xd946ef) },
    uArrowIColor: { value: new THREE.Color(0x38bdf8) },
    uArrowJColor: { value: new THREE.Color(0x3b82f6) }
  };

  const floorMat = new THREE.ShaderMaterial({
    uniforms: floorUniforms,
    extensions: { derivatives: true },
    vertexShader: `
      uniform vec2 uPlayerPos;
      varying vec2 vMapPos;
      varying vec2 vRelPlayerPos;
      void main() {
        vRelPlayerPos = position.xz;
        vMapPos = position.xz + uPlayerPos;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
fragmentShader: `
      uniform vec4 uMatrixA;
      uniform vec4 uInvA;
      uniform vec4 uMatrixB;
      uniform vec2 uPlayerPos;
      uniform float uTime;
      uniform float uCalibrated;
      uniform float uShowArrows;
      uniform float uGridScale;
      uniform float uFadeRadius;
      uniform float uExpandRadius;
      uniform vec3 uBgColor;
      uniform vec3 uFloorColor;
      uniform vec3 uMinorColor;
      uniform vec3 uMajorColor;
      uniform vec3 uMacroColor;
      uniform vec3 uArrowIColor;
      uniform vec3 uArrowJColor;

      varying vec2 vMapPos;
      varying vec2 vRelPlayerPos;

      float gridFactor(vec2 coord, float cellSize, float lineWidth) {
        vec2 p = coord / cellSize;
        vec2 grid = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
        float line = min(grid.x, grid.y);
        return 1.0 - smoothstep(0.0, lineWidth, line);
      }

      float sdSegment(vec2 p, vec2 a, vec2 b) {
        vec2 pa = p - a, ba = b - a;
        float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0);
        return length(pa - ba * h);
      }

      float sdTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
        vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
        vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
        vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / max(dot(e0, e0), 0.00001), 0.0, 1.0);
        vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / max(dot(e1, e1), 0.00001), 0.0, 1.0);
        vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / max(dot(e2, e2), 0.00001), 0.0, 1.0);
        float s = sign(e0.x * e2.y - e0.y * e2.x);
        vec2 d = min(min(
          vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
          vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
          vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
        return -sqrt(d.x) * sign(d.y);
      }

      float drawArrowBody(vec2 p, vec2 startP, vec2 vecDir, float arrowLen, float pad, float widthScale, float aa) {
        float vLen = length(vecDir);
        if (vLen < 0.001) return 0.0;
        vec2 dir = vecDir / vLen;
        vec2 perp = vec2(-dir.y, dir.x);
        float totalLen = arrowLen * vLen;
        vec2 endP = startP + dir * totalLen;

        float headLen = min(0.95 * widthScale, totalLen * 0.42);
        float headHalfW = 0.38 * widthScale + pad;
        vec2 headBase = endP - dir * headLen;

        float shaftDist = sdSegment(p, startP, headBase + dir * 0.08) - (0.105 * widthScale + pad);
        float headDist = sdTriangle(p, endP + dir * pad, headBase + perp * headHalfW, headBase - perp * headHalfW);
        float d = min(shaftDist, headDist);
        return 1.0 - smoothstep(-aa, aa, d);
      }

      void main() {
        vec2 p = vMapPos;
        float distToPlayer = length(vRelPlayerPos);

        // 1) 紫線網格完全由怪物矩陣 A（透過 uInvA）決定
        vec2 warpedA = vec2(
          uInvA.x * p.x + uInvA.y * p.y,
          uInvA.z * p.x + uInvA.w * p.y
        ) * uGridScale;

        float cellSize = 10.0;
        vec2 pMajor = warpedA / cellSize;

        float minorGrid = gridFactor(warpedA, 2.0, 1.05);
        float majorGrid = gridFactor(warpedA, cellSize, 1.65);
        float macroGrid = gridFactor(warpedA, 50.0, 2.15);

        float nearFade = 1.0 - smoothstep(65.0, 210.0, distToPlayer);
        float midFade = 1.0 - smoothstep(340.0, 540.0, distToPlayer);
        float farFade = 1.0 - smoothstep(uFadeRadius * 0.55, uFadeRadius, distToPlayer);

        vec3 col = uFloorColor;
        col = mix(col, uMinorColor, minorGrid * 0.42 * nearFade);
        col = mix(col, uMajorColor, majorGrid * 0.85 * midFade);
        col = mix(col, uMacroColor * 1.15, macroGrid * 0.9 * farFade);

       // 1.5) 每個大格紫線中點的小型正向箭頭（沿 +e1 與 +e2 方向指）
        float aaGrid = max(length(fwidth(pMajor)) * 0.75, 0.004);

        // +e1 方向小箭頭（位於水平紫線中點，指向 +x）
        vec2 uvE1 = vec2(fract(pMajor.x) - 0.5, fract(pMajor.y + 0.5) - 0.5);
        float triE1 = 1.0 - smoothstep(-aaGrid, aaGrid,
          sdTriangle(uvE1, vec2(0.042, 0.0), vec2(-0.022, 0.026), vec2(-0.022, -0.026))
        );

        // +e2 方向小箭頭（位於垂直紫線中點，指向 +y）
        vec2 uvE2 = vec2(fract(pMajor.x + 0.5) - 0.5, fract(pMajor.y) - 0.5);
        float triE2 = 1.0 - smoothstep(-aaGrid, aaGrid,
          sdTriangle(uvE2, vec2(0.0, 0.042), vec2(-0.026, -0.022), vec2(0.026, -0.022))
        );

        float gridArrowMask = max(triE1, triE2) * midFade;
        col = mix(col, uMacroColor, gridArrowMask * 0.45);
        // 2) 藍色基底箭頭（Stage 3 會將 uShowArrows 設為 0.0）
        float arrowFade = (1.0 - smoothstep(340.0, 520.0, distToPlayer)) * uShowArrows;
        if (arrowFade > 0.01) {
          vec2 cellPos = pMajor;
          vec2 baseCell = floor(cellPos);

          vec2 basisI = vec2(uMatrixB.x, uMatrixB.z);
          vec2 basisJ = vec2(uMatrixB.y, uMatrixB.w);

          float aa = max(length(fwidth(p)) * 0.75, 0.02);
          float widthScale = 1.0 + smoothstep(60.0, 340.0, distToPlayer) * 1.35;
          float haloI = 0.0;
          float haloJ = 0.0;
          float maskI = 0.0;
          float maskJ = 0.0;
          float maskDot = 0.0;

          for (int ox = -1; ox <= 1; ox++) {
            for (int oy = -1; oy <= 1; oy++) {
              vec2 cIdx = baseCell + vec2(float(ox), float(oy));
              vec2 anchorWarped = ((cIdx + vec2(0.5, 0.5)) * cellSize) / max(uGridScale, 0.001);
              vec2 anchorWorld = vec2(
                uMatrixA.x * anchorWarped.x + uMatrixA.y * anchorWarped.y,
                uMatrixA.z * anchorWarped.x + uMatrixA.w * anchorWarped.y
              );

              haloI = max(haloI, drawArrowBody(p, anchorWorld, basisI, 4.2, 0.10, widthScale, aa));
              haloJ = max(haloJ, drawArrowBody(p, anchorWorld, basisJ, 4.2, 0.10, widthScale, aa));

              maskI = max(maskI, drawArrowBody(p, anchorWorld, basisI, 4.2, 0.0, widthScale, aa));
              maskJ = max(maskJ, drawArrowBody(p, anchorWorld, basisJ, 4.2, 0.0, widthScale, aa));

              float dotDist = length(p - anchorWorld) - 0.22 * widthScale;
              maskDot = max(maskDot, 1.0 - smoothstep(-aa, aa, dotDist));
            }
          }

          float haloMask = max(haloI, haloJ);
          col = mix(col, uFloorColor, haloMask * 0.88 * arrowFade);

          float glowBoost = mix(1.0, 1.35, uCalibrated);
          col = mix(col, uArrowJColor * glowBoost, maskJ * 0.96 * arrowFade);
          col = mix(col, uArrowIColor * glowBoost, maskI * 0.98 * arrowFade);
          col = mix(col, vec3(0.9, 0.98, 1.0), maskDot * 0.96 * arrowFade);
        }

        col = mix(uBgColor, col, farFade);

        // 無限空間遠距脈衝光波（沿著原點無限向外層層擴散，強化無邊際景深）
        float distFromOrigin = length(vMapPos);
        float infPulse = pow(0.5 + 0.5 * sin(distFromOrigin * 0.05 - uTime * 1.6), 10.0) * farFade;
        col += vec3(0.45, 0.15, 0.85) * infPulse * 0.16;

        // 階段轉換「原點向外延伸成矩陣空間」展開波前動畫（Domain Expansion）
        if (uExpandRadius < 980.0) {
          float expandMask = 1.0 - smoothstep(uExpandRadius - 12.0, uExpandRadius + 3.0, distFromOrigin);
          float waveEdge = exp(-abs(distFromOrigin - uExpandRadius) * 0.13) * step(0.5, uExpandRadius);
          float coreLine = exp(-abs(distFromOrigin - uExpandRadius) * 0.55) * step(0.5, uExpandRadius);
          col += vec3(0.72, 0.28, 1.0) * waveEdge * 2.4 + vec3(0.35, 0.92, 1.0) * coreLine * 2.2;
          if (expandMask < 0.01 && waveEdge < 0.02) discard;
          gl_FragColor = vec4(col, clamp(expandMask + waveEdge, 0.0, 1.0));
        } else {
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
    transparent: true,
    side: THREE.FrontSide
  });

  floorMesh = new THREE.Mesh(floorGeo, floorMat);
  mapGroup.add(floorMesh);

  // 2) 無限深淵宇宙穹頂（星海＋垂直經緯光柱＋極光地平線＋天頂鏡像微光）
  const skyGeo = new THREE.SphereGeometry(1280, 32, 24);
  skyUniforms = {
    uTime: { value: 0 },
    uHorizonColor: { value: new THREE.Color(0x581c87) },
    uZenithColor: { value: new THREE.Color(0x030108) },
    uAccentColor: { value: new THREE.Color(0xc084fc) }
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uHorizonColor;
      uniform vec3 uZenithColor;
      uniform vec3 uAccentColor;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        float yAbs = abs(vWorldDir.y);
        float horizonBand = exp(-yAbs * 11.0);
        float razorLine = exp(-yAbs * 60.0);

        float angle = atan(vWorldDir.z, vWorldDir.x);
        float aurora = 0.5 + 0.5 * sin(angle * 5.0 + uTime * 0.35) * cos(angle * 3.0 - uTime * 0.22);

        // 無限延伸的垂直空間經緯光絲
        float meridians = pow(abs(cos(angle * 16.0)), 42.0) * smoothstep(0.0, 0.35, vWorldDir.y) * (1.0 - smoothstep(0.45, 0.92, vWorldDir.y));

        vec3 col = mix(uZenithColor, uHorizonColor * (0.58 + 0.40 * aurora), horizonBand);
        col += uAccentColor * razorLine * 0.52;
        col += vec3(0.55, 0.28, 0.95) * meridians * 0.32;

        // 宇宙無盡星海（上半球細碎閃爍星塵）
        if (vWorldDir.y > 0.04) {
          vec2 skyUv = vWorldDir.xz / (vWorldDir.y + 0.32);
          vec2 starCell = floor(skyUv * 42.0);
          float starSeed = hash21(starCell);
          if (starSeed > 0.965) {
            vec2 f = fract(skyUv * 42.0) - 0.5;
            float starGlow = smoothstep(0.24, 0.0, length(f));
            float twinkle = 0.55 + 0.45 * sin(uTime * (2.0 + starSeed * 6.0) + starSeed * 60.0);
            col += mix(vec3(0.75, 0.88, 1.0), vec3(0.92, 0.65, 1.0), fract(starSeed * 19.0)) * starGlow * twinkle * smoothstep(0.04, 0.28, vWorldDir.y);
          }

          // 遠處天頂隱約可見的「倒映無限矩陣天網」
          vec2 ceilGrid = abs(fract(skyUv * 3.5 - 0.5) - 0.5);
          float cLine = 1.0 - smoothstep(0.0, 0.035, min(ceilGrid.x, ceilGrid.y));
          col += vec3(0.58, 0.22, 0.92) * cLine * 0.14 * smoothstep(0.22, 0.72, vWorldDir.y);
        }

        if (vWorldDir.y < 0.0) {
          col = mix(col, uZenithColor, clamp(-vWorldDir.y * 8.0, 0.0, 1.0));
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  skyDomeMesh = new THREE.Mesh(skyGeo, skyMat);
  mapGroup.add(skyDomeMesh);

  // 2.5) 三層巨型高空天體幾何光環（營造無限維度星環景深）
  const cosmicRingGroup = new THREE.Group();
  cosmicRingGroup.name = 'Stage2CosmicRings';
  [
    { r: 280, tube: 0.7, color: 0xa855f7, opacity: 0.26, rx: 1.28, ry: 0.25, y: 120 },
    { r: 430, tube: 1.0, color: 0x38bdf8, opacity: 0.18, rx: 1.72, ry: -0.4, y: 165 },
    { r: 620, tube: 1.3, color: 0xe879f9, opacity: 0.14, rx: 1.45, ry: 0.65, y: 210 }
  ].forEach((rc) => {
    const rMesh = new THREE.Mesh(
      new THREE.TorusGeometry(rc.r, rc.tube, 8, 96),
      new THREE.MeshBasicMaterial({
        color: rc.color,
        transparent: true,
        opacity: rc.opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    rMesh.position.y = rc.y;
    rMesh.rotation.set(rc.rx, rc.ry, 0);
    cosmicRingGroup.add(rMesh);
  });
  skyDomeMesh.add(cosmicRingGroup);
  skyDomeMesh.userData.cosmicRingGroup = cosmicRingGroup;

  // 3) 三層景深矩陣聯動巨石碑群（近環 / 中環 / 極遠巨型剪影碑，強化無限空間視差）
  monoliths.length = 0;
  const monolithBodyMat = new THREE.MeshBasicMaterial({ color: 0x0b0618 });
  const monolithEdgeMat = new THREE.MeshBasicMaterial({
    color: 0xa855f7,
    wireframe: true,
    transparent: true,
    opacity: 0.32
  });
  const monolithSlitMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const monolithCount = 42;
  for (let i = 0; i < monolithCount; i++) {
    const tier = i % 3; // 0: 近環 120~190m, 1: 中環 240~340m, 2: 極遠巨碑 440~560m
    const angle = (i / monolithCount) * Math.PI * 2 + (tier === 1 ? 0.08 : tier === 2 ? -0.06 : 0.02);
    const radius =
      tier === 0 ? 118 + (i % 5) * 18 :
      tier === 1 ? 245 + (i % 4) * 26 :
                   435 + (i % 4) * 38;
    const baseX = Math.cos(angle) * radius;
    const baseZ = Math.sin(angle) * radius;

    const width = tier === 2 ? 9.5 + (i % 3) * 3.5 : 3.6 + (i % 4) * 1.8;
    const height = tier === 2 ? 135 + (i % 4) * 32 : 44 + (i % 5) * 22;

    const group = new THREE.Group();
    group.position.set(baseX, height * 0.5 - 2, baseZ);

    const bodyGeo = new THREE.BoxGeometry(width, height, width);
    group.add(new THREE.Mesh(bodyGeo, monolithBodyMat));

    const edge = new THREE.Mesh(bodyGeo, monolithEdgeMat);
    edge.scale.set(1.01, 1.005, 1.01);
    group.add(edge);

    const slitGeo = new THREE.PlaneGeometry(width * 0.16, height * 0.82);
    const slit = new THREE.Mesh(slitGeo, monolithSlitMat);
    slit.position.z = width * 0.52;
    group.add(slit);

    group.lookAt(0, group.position.y, 0);
    mapGroup.add(group);

    monoliths.push({
      group,
      bodyGeo,
      slitGeo,
      baseX,
      baseZ,
      baseY: height * 0.5 - 2,
      bobPhase: i * 0.9
    });
  }

  // 4) 空間視差虛空微粒
  const dustCount = 240;
  const dustPos = new Float32Array(dustCount * 3);
  voidDustData = [];
  for (let i = 0; i < dustCount; i++) {
    const r = 18 + Math.random() * 210;
    const a = Math.random() * Math.PI * 2;
    const y = Math.random() * 55;
    dustPos[i * 3] = Math.cos(a) * r;
    dustPos[i * 3 + 1] = y;
    dustPos[i * 3 + 2] = Math.sin(a) * r;
    voidDustData.push({ speedY: 0.45 + Math.random() * 1.1, maxH: 55 });
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xd8b4fe,
    size: 0.65,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  voidDustPoints = new THREE.Points(dustGeo, dustMat);
  mapGroup.add(voidDustPoints);

  scene.add(mapGroup);
  mapState.initialized = true;
  mapState.visible = true;

  // 啟動「從原點向外延伸為矩陣空間」的領域展開過場動畫（放慢節奏至 3.6 秒，讓玩家清楚看見紫青波前吞沒全場）
  mapState.expandAnim = {
    active: true,
    timer: 0,
    duration: 3.6,
    worldHidden: false,
    sceneRef: scene,
    shouldHideWorld: options.hideWorld !== false,
    keepObjects: options.keepObjects || [],
    colliders: options.colliders || null
  };

  // 展開期間讓矩陣地板略高於遺跡地磚，肉眼可見紫青網格從原點掃過覆蓋全場
  mapGroup.position.y = cy + 0.38;
  if (skyDomeMesh) skyDomeMesh.visible = false;
  monoliths.forEach((m) => {
    m.group.scale.set(1, 0.01, 1);
  });

  applyMatricesToVisuals();
}

// ==========================================
// 2. Boss 空間變換 A、玩家矩陣 B 與 Stage 3 鎖定介面
// ==========================================

export function isStage2MapActive() {
  return mapState.initialized && mapState.visible;
}

export function getStage2FloorY() {
  if (mapGroup) return mapGroup.position.y;
  return mapState.center.y + 0.04;
}

export function setStage2ArrowsVisible(visible) {
  mapState.showBlueArrows = !!visible;
  if (floorUniforms) {
    floorUniforms.uShowArrows.value = mapState.showBlueArrows ? 1.0 : 0.0;
  }
}

export function setStage2GridScale(scale = 1.0) {
  mapState.gridScale = Math.max(0.25, scale);
  if (floorUniforms) {
    floorUniforms.uGridScale.value = mapState.gridScale;
  }
}

// Stage 3 專用：鎖定固定最終矩陣 A、隱藏藍線箭頭、歸零玩家矩陣 B = I
export function enterStage3MapMode(matrix2x2 = [3, 1, 1, 3], label = '最終特徵矩陣 A', gridScale = 2.6) {
  mapState.stage3Locked = true;
  mapState.showBlueArrows = false;
  mapState.gridScale = gridScale;

  mapState.targetMatrixA = [...matrix2x2];
  mapState.currentMatrixA = [...matrix2x2]; // 立即就位，避免測試時矩陣還在插值漂移
  mapState.targetMatrixB = [1, 0, 0, 1];
  mapState.currentMatrixB = [1, 0, 0, 1];
  mapState.playerShearK = 0;
  mapState.currentPresetName = label;

  if (floorUniforms) {
    floorUniforms.uShowArrows.value = 0.0;
    floorUniforms.uGridScale.value = gridScale;
  }
  if (skyUniforms) {
    skyUniforms.uHorizonColor.value.setHex(0x7c2d12);
    skyUniforms.uAccentColor.value.setHex(0xf97316);
  }

  applyMatricesToVisuals();
}

export function exitStage3MapMode() {
  mapState.stage3Locked = false;
  setStage2ArrowsVisible(true);
  setStage2GridScale(1.0);
}

export function setBossShearA(k = 0.8, label = null) {
  if (mapState.stage3Locked) return;
  mapState.bossShearK = k;
  mapState.targetMatrixA = [1, k, 0, 1];
  mapState.currentPresetName = label || '二維水平剪切空間';
}

let shearCycleIdx = -1;
export function cycleBossShearTest() {
  if (mapState.stage3Locked) return null;
  shearCycleIdx = (shearCycleIdx + 1) % SHEAR_PRESETS.length;
  const preset = SHEAR_PRESETS[shearCycleIdx];
  setBossShearA(preset.k, preset.name);
  return preset;
}

export function setPlayerShearB(kB) {
  if (mapState.stage3Locked) return;
  mapState.playerShearK = kB;
  mapState.targetMatrixB = [1, kB, 0, 1];
}

export function resetPlayerMatrixB() {
  if (mapState.stage3Locked) return;
  mapState.playerShearK = 0;
  mapState.targetMatrixB = [1, 0, 0, 1];
}

export function setMapMatrix(matrix2x2, label = '自訂矩陣 T') {
  if (mapState.stage3Locked) return;
  mapState.targetMatrixA = [...matrix2x2];
  mapState.bossShearK =
    Math.abs(matrix2x2[0] - 1) < 1e-4 &&
    Math.abs(matrix2x2[2]) < 1e-4 &&
    Math.abs(matrix2x2[3] - 1) < 1e-4
      ? matrix2x2[1]
      : 0;
  mapState.currentPresetName = label;
}

export function setPresetTransformation(presetKey) {
  if (mapState.stage3Locked) return;
  const preset = MATRIX_PRESETS[presetKey];
  if (!preset) return;
  setMapMatrix(preset.matrix, preset.name);
}

export function triggerRandomMapWarp() {
  if (mapState.stage3Locked) return null;
  const keys = Object.keys(MATRIX_PRESETS).filter((k) => k !== 'IDENTITY');
  const pick = keys[Math.floor(Math.random() * keys.length)];
  setPresetTransformation(pick);
  return MATRIX_PRESETS[pick];
}

export function applyPlayerMatrixTransform(M) {
  if (mapState.stage3Locked) return false;
  mapState.targetMatrixB = multiply2x2(M, mapState.targetMatrixB);
  const nextNet = computeNetDeflectionMatrix(mapState.targetMatrixB, mapState.targetMatrixA);
  if (isNearIdentity(nextNet, 0.08)) {
    mapState.targetMatrixB = [...mapState.targetMatrixA];
    return true;
  }
  return false;
}

export function resetMapToIdentity() {
  mapState.stage3Locked = false;
  mapState.showBlueArrows = true;
  mapState.gridScale = 1.0;
  mapState.bossShearK = 0;
  mapState.targetMatrixA = [1, 0, 0, 1];
  mapState.playerShearK = 0;
  mapState.targetMatrixB = [1, 0, 0, 1];
  mapState.currentPresetName = MATRIX_PRESETS.IDENTITY.name;
  if (floorUniforms) {
    floorUniforms.uShowArrows.value = 1.0;
    floorUniforms.uGridScale.value = 1.0;
  }
}

export function setStage2MapVisible(visible) {
  mapState.visible = visible;
  if (mapGroup) mapGroup.visible = visible;
}

export function getStage2MapState() {
  const net = mapState.compositeMatrixBA;
  const targetNet = computeNetDeflectionMatrix(mapState.targetMatrixB, mapState.targetMatrixA);
  const calibrated = !mapState.stage3Locked && isNearIdentity(net, 0.08);
  return {
    matrixA: [...mapState.currentMatrixA],
    matrixB: [...mapState.currentMatrixB],
    matrixBA: [...net],
    bossShearK: mapState.bossShearK,
    playerShearK: mapState.playerShearK,
    isCalibrated: calibrated,
    presetName: mapState.currentPresetName,
    stage3Locked: mapState.stage3Locked,

    currentMatrix: [...net],
    targetMatrix: targetNet,
    det: determinant2x2(net),
    isRestored: calibrated,
    inverseMatrix: inverse2x2(mapState.targetMatrixA)
  };
}

// ==========================================
// 3. 彈道與座標矩陣運算介面（Stage 2: B⁻¹*A*v，Stage 3: A*v）
// ==========================================
export function transformBulletDirXZ(dirX, dirZ) {
  const net = mapState.compositeMatrixBA;
  const tx = net[0] * dirX + net[1] * dirZ;
  const tz = net[2] * dirX + net[3] * dirZ;
  const len = Math.hypot(tx, tz) || 1;
  return {
    x: tx / len,
    z: tz / len
  };
}

export function transformLocalXZ(lx, lz, matrix = mapState.compositeMatrixBA) {
  return {
    x: matrix[0] * lx + matrix[1] * lz,
    z: matrix[2] * lx + matrix[3] * lz
  };
}

export function transformWorldXZ(wx, wz, matrix = mapState.compositeMatrixBA) {
  const lx = wx - mapState.center.x;
  const lz = wz - mapState.center.z;
  const t = transformLocalXZ(lx, lz, matrix);
  return {
    x: mapState.center.x + t.x,
    z: mapState.center.z + t.z
  };
}

// ==========================================
// 4. 內部幾何與 Shader 更新
// ==========================================
function applyMatricesToVisuals() {
  const A = mapState.currentMatrixA;
  const B = mapState.currentMatrixB;
  const net = computeNetDeflectionMatrix(B, A);
  mapState.compositeMatrixBA = net;

  if (floorUniforms) {
    const invA = inverse2x2(A) || [1, 0, 0, 1];
    floorUniforms.uMatrixA.value.set(A[0], A[1], A[2], A[3]);
    floorUniforms.uInvA.value.set(invA[0], invA[1], invA[2], invA[3]);
    floorUniforms.uMatrixB.value.set(B[0], B[1], B[2], B[3]);
    floorUniforms.uCalibrated.value = !mapState.stage3Locked && isNearIdentity(net, 0.08) ? 1.0 : 0.0;
    floorUniforms.uShowArrows.value = mapState.showBlueArrows ? 1.0 : 0.0;
    floorUniforms.uGridScale.value = mapState.gridScale;
  }

  // 遠景巨石碑依矩陣 A 變形，並對高行列式矩陣做溫和正規化以免飛出穹頂邊界
  const [a, b, c, d] = A;
  const scaleNorm = Math.min(2.4, Math.max(1.0, Math.sqrt(Math.max(0.25, Math.abs(determinant2x2(A))))));
  for (let i = 0; i < monoliths.length; i++) {
    const m = monoliths[i];
    m.group.position.x = (a * m.baseX + b * m.baseZ) / scaleNorm;
    m.group.position.z = (c * m.baseX + d * m.baseZ) / scaleNorm;
    m.group.lookAt(0, m.group.position.y, 0);
  }
}

export function updateStage2Map(dt, elapsed, playerPos = null) {
  if (!mapState.initialized || !mapState.visible) return;

  const time = elapsed || 0;

  // 處理「從原點向外展開成矩陣地圖」轉場動畫（放慢節奏，清楚呈現領域展開波前）
  if (mapState.expandAnim && mapState.expandAnim.active) {
    const ea = mapState.expandAnim;
    ea.timer += dt;
    const p = Math.min(1, ea.timer / ea.duration);
    // 前 2.4 秒（p: 0 -> 0.67）以清晰可見的速度從原點平滑展開至 142m 城牆，後 1.2 秒加速延展至無限地平線 1050m
    const curRadius = p < 0.67
      ? Math.pow(p / 0.67, 1.25) * 142
      : 142 + Math.pow((p - 0.67) / 0.33, 1.6) * 908;

    if (floorUniforms) {
      floorUniforms.uExpandRadius.value = curRadius;
    }

    // 展開波前吞沒要塞城牆瞬間（約第 2.35 秒）：隱藏原遺跡世界、開啟深淵星空、地板貼回標準高度
    if (!ea.worldHidden && curRadius >= 136) {
      ea.worldHidden = true;
      if (ea.shouldHideWorld && ea.sceneRef) {
        hideOriginalWorld(ea.sceneRef, ea.keepObjects, ea.colliders);
      }
      if (skyDomeMesh) skyDomeMesh.visible = true;
      if (mapGroup) mapGroup.position.y = mapState.center.y + 0.04;
    }

    // 虛空巨石柱隨展開節奏緩慢威嚴升起
    const monoRise = Math.min(1, Math.max(0.01, (p - 0.32) / 0.58));
    const monoEase = 1 - Math.pow(1 - monoRise, 3);
    for (let i = 0; i < monoliths.length; i++) {
      monoliths[i].group.scale.set(1, Math.max(0.01, monoEase), 1);
    }

    if (p >= 1) {
      ea.active = false;
      if (floorUniforms) floorUniforms.uExpandRadius.value = 1200.0;
      if (floorMesh && floorMesh.material) floorMesh.material.transparent = false;
      for (let i = 0; i < monoliths.length; i++) {
        monoliths[i].group.scale.set(1, 1, 1);
      }
    }
  }

  if (floorUniforms) {
    floorUniforms.uTime.value = time;
    if (playerPos) {
      const px = playerPos.x - mapState.center.x;
      const pz = playerPos.z - mapState.center.z;
      floorUniforms.uPlayerPos.value.set(px, pz);
      if (floorMesh) {
        floorMesh.position.set(px, 0, pz);
      }
      if (skyDomeMesh) {
        skyDomeMesh.position.set(px, 0, pz);
      }
    }
  }
  if (skyUniforms) skyUniforms.uTime.value = time;
  if (skyDomeMesh?.userData?.cosmicRingGroup) {
    const crg = skyDomeMesh.userData.cosmicRingGroup;
    crg.children.forEach((ring, idx) => {
      ring.rotation.z += (idx % 2 === 0 ? 0.045 : -0.032) * dt;
      ring.rotation.y += (idx % 2 === 0 ? 0.018 : -0.014) * dt;
    });
  }

  for (let i = 0; i < monoliths.length; i++) {
    const m = monoliths[i];
    m.group.position.y = m.baseY + Math.sin(time * 0.7 + m.bobPhase) * 1.4;
  }

  if (voidDustPoints) {
    const posAttr = voidDustPoints.geometry.getAttribute('position');
    for (let i = 0; i < voidDustData.length; i++) {
      let y = posAttr.getY(i) + voidDustData[i].speedY * dt;
      if (y > voidDustData[i].maxH) y = 0.5;
      posAttr.setY(i, y);
    }
    posAttr.needsUpdate = true;
  }

  const t = Math.min(1, mapState.lerpSpeed * dt);
  let changed = false;

  for (let i = 0; i < 4; i++) {
    const diffA = mapState.targetMatrixA[i] - mapState.currentMatrixA[i];
    if (Math.abs(diffA) > 1e-4) {
      mapState.currentMatrixA[i] += diffA * t;
      changed = true;
    } else {
      mapState.currentMatrixA[i] = mapState.targetMatrixA[i];
    }

    const diffB = mapState.targetMatrixB[i] - mapState.currentMatrixB[i];
    if (Math.abs(diffB) > 1e-4) {
      mapState.currentMatrixB[i] += diffB * t;
      changed = true;
    } else {
      mapState.currentMatrixB[i] = mapState.targetMatrixB[i];
    }
  }

  if (changed) {
    applyMatricesToVisuals();
  }
}

export function disposeStage2Map(scene, restoreWorld = true) {
  if (restoreWorld && scene) {
    restoreOriginalWorld(scene);
  }
  if (!mapGroup) return;
  if (scene) scene.remove(mapGroup);

  if (floorMesh) {
    floorMesh.geometry.dispose();
    floorMesh.material.dispose();
  }
  if (skyDomeMesh) {
    skyDomeMesh.geometry.dispose();
    skyDomeMesh.material.dispose();
  }
  if (voidDustPoints) {
    voidDustPoints.geometry.dispose();
    voidDustPoints.material.dispose();
  }
  for (let i = 0; i < monoliths.length; i++) {
    monoliths[i].bodyGeo.dispose();
    monoliths[i].slitGeo.dispose();
  }
  monoliths.length = 0;

  mapGroup = null;
  floorMesh = null;
  floorUniforms = null;
  skyDomeMesh = null;
  skyUniforms = null;
  voidDustPoints = null;
  mapState.initialized = false;
  mapState.visible = false;
  mapState.stage3Locked = false;
}