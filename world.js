// world.js — 陰霾奇幻天空 + 薩爾達血月天氣切換 + 地圖載入 + 程序化草叢與小石頭
import { isStage2MapActive } from './stage2_map.js';

// ==========================================
// 天氣狀態控制（正常陰霾暴風前夕 <-> 血月降臨）
// ==========================================
const weatherState = {
  isBloodMoon: false,
  blend: 0, // 0 = 陰霾暴風前夕, 1 = 血月降臨
  lastVisualBlend: -1,
  skyUniforms: null,
  particles: null,
  particleMat: null,
  particleSpeeds: null,
  particlePhases: null,
  vignetteEl: null,
  bannerEl: null,
  bannerTimer: null
};

const SKY_PALETTE = {
  day: {
    sunDir: new THREE.Vector3(80, 140, 60).normalize(),
    zenith: new THREE.Color(0x0f1622),      // 深鉛灰夜空頂
    midSky: new THREE.Color(0x222e3f),      // 陰雲冷灰藍
    horizon: new THREE.Color(0x3b4859),     // 霧霾地平線
    sun: new THREE.Color(0x8ea6c4),         // 雲層後的微弱冷光
    cloud: new THREE.Color(0x455366),       // 厚重烏雲亮面
    cloudShadow: new THREE.Color(0x161d26), // 烏雲暗部
    fogColor: new THREE.Color(0x2d3746),    // 遺跡陰霧
    fogDensity: 0.0056,
    hemiSky: new THREE.Color(0x4b5c73),
    hemiGround: new THREE.Color(0x181d22),
    hemiIntensity: 0.50,
    dirColor: new THREE.Color(0x889cb8),
    dirIntensity: 0.62,
    particleColor: new THREE.Color(0x7a8ca6)
  },
  bloodMoon: {
    sunDir: new THREE.Vector3(0, 58, -135).normalize(), // 血月懸掛在 Boss 巢穴上方
    zenith: new THREE.Color(0x090104),
    midSky: new THREE.Color(0x26040c),
    horizon: new THREE.Color(0x4d0815),
    sun: new THREE.Color(0xff1a2e),
    cloud: new THREE.Color(0x3b0812),
    cloudShadow: new THREE.Color(0x120205),
    fogColor: new THREE.Color(0x21040a),
    fogDensity: 0.0064,
    hemiSky: new THREE.Color(0x590b1b),
    hemiGround: new THREE.Color(0x140608),
    hemiIntensity: 0.42,
    dirColor: new THREE.Color(0xff2438),
    dirIntensity: 0.95,
    particleColor: new THREE.Color(0xff1e38)
  }
};

/**
 * 快捷鍵切換天氣（供 game.js 按 M 鍵或第 5 波自動呼叫）
 */
export function toggleBloodMoon() {
  weatherState.isBloodMoon = !weatherState.isBloodMoon;

  if (weatherState.isBloodMoon && weatherState.bannerEl) {
    weatherState.bannerEl.style.opacity = '1';
    weatherState.bannerEl.style.transform = 'translate(-50%, -50%) scale(1.05)';
    if (weatherState.bannerTimer) clearTimeout(weatherState.bannerTimer);
    weatherState.bannerTimer = setTimeout(() => {
      if (weatherState.bannerEl) {
        weatherState.bannerEl.style.opacity = '0';
        weatherState.bannerEl.style.transform = 'translate(-50%, -50%) scale(0.95)';
      }
    }, 3200);
  }

  return weatherState.isBloodMoon;
}

/**
 * 每幀平滑更新天空著色器、光影、霧氣與環境粒子（供 game.js animate 呼叫）
 */
export function updateWorldWeather(scene, player, hemiLight, dirLight, dt, elapsed) {
  // Stage 2 虛空空間啟用時，避免原本的天氣系統每幀覆蓋深淵霧氣與背景
  if (isStage2MapActive()) {
    if (weatherState.particles && weatherState.particles.visible) {
      weatherState.particles.visible = false;
    }
    if (weatherState.vignetteEl && weatherState.vignetteEl.style.opacity !== '0') {
      weatherState.vignetteEl.style.opacity = '0';
    }
    weatherState.lastVisualBlend = -1;
    return;
  }

  const target = weatherState.isBloodMoon ? 1 : 0;
  const blendDiff = target - weatherState.blend;
  if (Math.abs(blendDiff) > 0.0005) {
    weatherState.blend += blendDiff * Math.min(dt * 1.8, 1);
  } else {
    weatherState.blend = target;
  }
  const b = weatherState.blend;
  const visualDirty = Math.abs(b - weatherState.lastVisualBlend) > 0.003;

  if (visualDirty) {
    weatherState.lastVisualBlend = b;

    // 1. 更新天空 Shader 顏色與血月形態
    const u = weatherState.skyUniforms;
    if (u) {
      u.uBloodMoon.value = b;
      u.uSunDir.value.lerpVectors(SKY_PALETTE.day.sunDir, SKY_PALETTE.bloodMoon.sunDir, b).normalize();
      u.uZenithColor.value.lerpColors(SKY_PALETTE.day.zenith, SKY_PALETTE.bloodMoon.zenith, b);
      u.uMidSkyColor.value.lerpColors(SKY_PALETTE.day.midSky, SKY_PALETTE.bloodMoon.midSky, b);
      u.uHorizonColor.value.lerpColors(SKY_PALETTE.day.horizon, SKY_PALETTE.bloodMoon.horizon, b);
      u.uSunColor.value.lerpColors(SKY_PALETTE.day.sun, SKY_PALETTE.bloodMoon.sun, b);
      u.uCloudColor.value.lerpColors(SKY_PALETTE.day.cloud, SKY_PALETTE.bloodMoon.cloud, b);
      u.uCloudShadow.value.lerpColors(SKY_PALETTE.day.cloudShadow, SKY_PALETTE.bloodMoon.cloudShadow, b);
    }

    // 2. 更新霧氣與背景
    if (scene.background && scene.background.isColor) {
      scene.background.lerpColors(SKY_PALETTE.day.fogColor, SKY_PALETTE.bloodMoon.fogColor, b);
    }
    if (scene.fog) {
      scene.fog.color.lerpColors(SKY_PALETTE.day.fogColor, SKY_PALETTE.bloodMoon.fogColor, b);
      scene.fog.density = THREE.MathUtils.lerp(
        SKY_PALETTE.day.fogDensity,
        SKY_PALETTE.bloodMoon.fogDensity,
        b
      );
    }

    // 3. 更新環境光與主光源
    if (hemiLight) {
      hemiLight.color.lerpColors(SKY_PALETTE.day.hemiSky, SKY_PALETTE.bloodMoon.hemiSky, b);
      hemiLight.groundColor.lerpColors(SKY_PALETTE.day.hemiGround, SKY_PALETTE.bloodMoon.hemiGround, b);
      hemiLight.intensity = THREE.MathUtils.lerp(
        SKY_PALETTE.day.hemiIntensity,
        SKY_PALETTE.bloodMoon.hemiIntensity,
        b
      );
    }

    if (dirLight) {
      dirLight.color.lerpColors(SKY_PALETTE.day.dirColor, SKY_PALETTE.bloodMoon.dirColor, b);
      dirLight.intensity = THREE.MathUtils.lerp(
        SKY_PALETTE.day.dirIntensity,
        SKY_PALETTE.bloodMoon.dirIntensity,
        b
      );
    }

    if (weatherState.particleMat) {
      weatherState.particleMat.color.lerpColors(
        SKY_PALETTE.day.particleColor,
        SKY_PALETTE.bloodMoon.particleColor,
        b
      );
      weatherState.particleMat.opacity = THREE.MathUtils.lerp(0.36, 0.88, b);
    }

    // 只在血月過渡期間更新全螢幕暗角 CSS，避免每幀強制重繪
    if (weatherState.vignetteEl) {
      weatherState.vignetteEl.style.opacity = '1';
      const edgeAlpha = THREE.MathUtils.lerp(0.45, 0.72, b).toFixed(2);
      const r = Math.round(THREE.MathUtils.lerp(8, 95, b));
      const g = Math.round(THREE.MathUtils.lerp(12, 0, b));
      const bl = Math.round(THREE.MathUtils.lerp(20, 18, b));
      weatherState.vignetteEl.style.background = `radial-gradient(circle, rgba(0,0,0,0) 48%, rgba(${r}, ${g}, ${bl}, ${edgeAlpha}) 100%)`;
    }
  }

  // 4. 更新常駐環境灰燼粒子（平時緩慢飄浮，血月時轉紅並加速上升）
  if (weatherState.particles && weatherState.particleMat) {
    weatherState.particles.visible = true;

    const posAttr = weatherState.particles.geometry.attributes.position;
    const arr = posAttr.array;
    const speeds = weatherState.particleSpeeds;
    const phases = weatherState.particlePhases;
    const count = speeds.length;
    const speedFactor = THREE.MathUtils.lerp(0.32, 1.0, b);

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      arr[idx + 1] += speeds[i] * speedFactor * dt;
      arr[idx] += Math.sin(elapsed * 1.4 + phases[i]) * 0.9 * dt;

      if (
        arr[idx + 1] > player.position.y + 30 ||
        Math.abs(arr[idx] - player.position.x) > 55 ||
        Math.abs(arr[idx + 2] - player.position.z) > 55
      ) {
        arr[idx] = player.position.x + (Math.random() - 0.5) * 95;
        arr[idx + 1] = player.position.y - 1;
        arr[idx + 2] = player.position.z + (Math.random() - 0.5) * 95;
      }
    }
    posAttr.needsUpdate = true;
  }
}

// ==========================================
// 程序化 PBR 貼圖工廠（高質感艾爾登暗黑遺跡：石磚 / 苔原 / 雕刻石柱 / 金色法陣）
// ==========================================
function createStoneTileTextures() {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const ctx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  // 縫隙底色（深黑灰＋微苔綠）
  ctx.fillStyle = '#14191e';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#181818';
  bCtx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset + 3;
      const y = r * rowH + 3;
      const w = colW - 6;
      const h = rowH - 6;

      const shade = 48 + Math.floor(Math.random() * 24);
      const warm = Math.floor(Math.random() * 10);
      ctx.fillStyle = `rgb(${shade + warm}, ${shade + 6}, ${shade + 12})`;
      ctx.fillRect(x, y, w, h);

      const bVal = 155 + Math.floor(Math.random() * 55);
      bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bCtx.fillRect(x, y, w, h);

      // 邊緣高光與風化斑點
      ctx.strokeStyle = 'rgba(205, 195, 175, 0.14)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

      // 隨機微細裂痕
      if (Math.random() < 0.35) {
        ctx.strokeStyle = 'rgba(12, 16, 20, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const cx = x + Math.random() * w;
        const cy = y + Math.random() * h;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (Math.random() - 0.5) * 34, cy + (Math.random() - 0.5) * 26);
        ctx.stroke();
      }
    }
  }

  // 苔蘚與細微石粒質感
  for (let i = 0; i < 1600; i++) {
    const px = Math.random() * size;
    const py = Math.random() * size;
    const isMoss = Math.random() < 0.18;
    ctx.fillStyle = isMoss ? 'rgba(46, 76, 44, 0.28)' : 'rgba(255, 255, 255, 0.04)';
    ctx.fillRect(px, py, isMoss ? 4 : 2, isMoss ? 3 : 2);
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(18, 18);
  map.encoding = THREE.sRGBEncoding;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(18, 18);

  return { map, bumpMap };
}

function createOuterEarthTextures() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#1c261f';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 2 + Math.random() * 14;
    const pick = Math.random();
    if (pick < 0.45) ctx.fillStyle = 'rgba(34, 52, 34, 0.25)';
    else if (pick < 0.8) ctx.fillStyle = 'rgba(24, 28, 24, 0.28)';
    else ctx.fillStyle = 'rgba(72, 82, 54, 0.16)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(24, 24);
  map.encoding = THREE.sRGBEncoding;
  map.anisotropy = 4;
  return map;
}

function createCarvedMasonryTextures() {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const ctx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#202020';
  bCtx.fillRect(0, 0, size, size);

  for (let r = 0; r < 8; r++) {
    const y = r * 64;
    const offset = (r % 2) * 64;
    for (let c = -1; c <= 4; c++) {
      const x = c * 128 + offset;
      const g = 58 + Math.floor(Math.random() * 26);
      ctx.fillStyle = `rgb(${g + 6}, ${g + 4}, ${g + 10})`;
      ctx.fillRect(x + 3, y + 3, 122, 58);

      const bv = 160 + Math.floor(Math.random() * 55);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(x + 3, y + 3, 122, 58);

      // 古建築浮雕細金紋（低調暗金色）
      if (r === 1 || r === 6) {
        ctx.fillStyle = 'rgba(197, 160, 89, 0.24)';
        ctx.fillRect(x + 6, y + 28, 116, 4);
      }
    }
  }

  // 風化與暗色垂漬
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(10, 12, 16, 0.22)' : 'rgba(190, 185, 175, 0.06)';
    ctx.fillRect(Math.random() * size, Math.random() * size, 3, 10 + Math.random() * 20);
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.encoding = THREE.sRGBEncoding;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

function createGoldenAltarTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, 250);
  bg.addColorStop(0, 'rgba(223, 193, 125, 0.26)');
  bg.addColorStop(0.55, 'rgba(30, 36, 46, 0.92)');
  bg.addColorStop(1, 'rgba(18, 22, 28, 0.98)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(223, 193, 125, 0.88)';
  ctx.lineWidth = 4;
  [234, 212, 162, 118, 54].forEach((r, i) => {
    ctx.lineWidth = i === 0 || i === 2 ? 4 : 2;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(223, 193, 125, 0.85)' : 'rgba(56, 189, 248, 0.65)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 內接正六邊形與矩陣幾何線條
  ctx.strokeStyle = 'rgba(223, 193, 125, 0.72)';
  ctx.lineWidth = 2.5;
  for (let rot = 0; rot < 2; rot++) {
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * Math.PI * 2 + rot * (Math.PI / 6);
      const px = cx + Math.cos(a) * 162;
      const py = cy + Math.sin(a) * 162;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // 外環刻度符文
  ctx.strokeStyle = 'rgba(245, 215, 145, 0.78)';
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 212, cy + Math.sin(a) * 212);
    ctx.lineTo(cx + Math.cos(a) * 234, cy + Math.sin(a) * 234);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

function createBrazierGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  g.addColorStop(0, 'rgba(255, 250, 220, 1)');
  g.addColorStop(0.3, 'rgba(255, 160, 45, 0.85)');
  g.addColorStop(0.7, 'rgba(220, 50, 15, 0.3)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

// ==========================================
// 建構高質感程序化「艾爾登暗黑遺跡要塞競技場」（大尺度＋全封閉高牆＋五座專屬大門：3 小怪洞口 + 1 菁英大門 + 1 巨型 Boss 王座大門）
// 註：原 worldmap.glb 仍保留在資料夾內作為備份
// ==========================================
export function buildGiantRuinsWorld(scene, gltfLoader, obstacles, groundMeshes, caveSpawners, onPlayerSpawn) {
  // 0. 建立純程式碼程序化陰霾奇幻天空（支援血月變身）
  createFantasySky(scene, new THREE.Vector3(80, 140, 60));
  initBloodMoonEffects(scene);

  groundMeshes.length = 0;
  obstacles.length = 0;

  const arenaRoot = new THREE.Group();
  arenaRoot.name = 'EldenRuinsArena';

  const stoneTex = createStoneTileTextures();
  stoneTex.map.repeat.set(28, 28);
  stoneTex.bumpMap.repeat.set(28, 28);

  const outerEarthMap = createOuterEarthTextures();
  outerEarthMap.repeat.set(34, 34);

  const masonryTex = createCarvedMasonryTextures();
  const altarTex = createGoldenAltarTexture();
  const glowTex = createBrazierGlowTexture();

  const stonePaveMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    bumpMap: stoneTex.bumpMap,
    bumpScale: 0.16,
    roughness: 0.82,
    metalness: 0.08
  });

  const outerEarthMat = new THREE.MeshStandardMaterial({
    map: outerEarthMap,
    roughness: 0.96,
    metalness: 0.02
  });

  const masonryMat = new THREE.MeshStandardMaterial({
    map: masonryTex.map,
    bumpMap: masonryTex.bumpMap,
    bumpScale: 0.24,
    roughness: 0.80,
    metalness: 0.12
  });

  const obsidianMat = new THREE.MeshStandardMaterial({
    color: 0x222633,
    map: masonryTex.map,
    bumpMap: masonryTex.bumpMap,
    bumpScale: 0.28,
    roughness: 0.58,
    metalness: 0.34
  });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x1b1f26,
    roughness: 0.45,
    metalness: 0.85
  });

  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd4af62,
    emissive: 0x6b4c16,
    emissiveIntensity: 0.52,
    roughness: 0.32,
    metalness: 0.86
  });

  const crimsonTrimMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0x991b1b,
    emissiveIntensity: 0.72,
    roughness: 0.35,
    metalness: 0.55
  });

  const cryptVoidMat = new THREE.MeshBasicMaterial({ color: 0x040508 });

  const ARENA_WALL_RADIUS = 126;
  const PLAZA_RADIUS = 92;
  scene.userData.arenaBoundaryRadius = ARENA_WALL_RADIUS - 4.5;

  // 1. 外圈苔原大地 + 超大圓形古石磚競技廣場（半徑 92m）
  const outerGround = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), outerEarthMat);
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = 0;
  outerGround.receiveShadow = true;
  outerGround.matrixAutoUpdate = false;
  outerGround.updateMatrix();
  arenaRoot.add(outerGround);
  groundMeshes.push(outerGround);

  const innerPlaza = new THREE.Mesh(new THREE.CylinderGeometry(PLAZA_RADIUS, PLAZA_RADIUS + 2.0, 0.14, 72), stonePaveMat);
  innerPlaza.position.y = -0.02;
  innerPlaza.receiveShadow = true;
  innerPlaza.matrixAutoUpdate = false;
  innerPlaza.updateMatrix();
  arenaRoot.add(innerPlaza);
  groundMeshes.push(innerPlaza);

  // 廣場雙層鑲金石環邊界（r = 92m 與中環 r = 52m）
  const outerCurb = new THREE.Mesh(new THREE.TorusGeometry(PLAZA_RADIUS + 0.3, 0.7, 8, 96), masonryMat);
  outerCurb.rotation.x = Math.PI / 2;
  outerCurb.position.y = 0.08;
  outerCurb.receiveShadow = true;
  outerCurb.matrixAutoUpdate = false;
  outerCurb.updateMatrix();
  arenaRoot.add(outerCurb);

  const midRingGold = new THREE.Mesh(new THREE.TorusGeometry(52, 0.22, 6, 84), goldTrimMat);
  midRingGold.rotation.x = Math.PI / 2;
  midRingGold.position.y = 0.07;
  midRingGold.matrixAutoUpdate = false;
  midRingGold.updateMatrix();
  arenaRoot.add(midRingGold);

  // 三向主石大道（嚴格對齊正北 Boss 門、正東菁英門、正西小怪門；移除無大門的南向多餘道路）
  [
    { x: 0, z: -60, w: 12, l: 108, rot: 0, isBossRoad: true },
    { x: 58, z: 0, w: 9, l: 100, rot: Math.PI / 2, isBossRoad: false },
    { x: -58, z: 0, w: 9, l: 100, rot: Math.PI / 2, isBossRoad: false }
  ].forEach((rd) => {
    const roadMesh = new THREE.Mesh(new THREE.BoxGeometry(rd.w, 0.08, rd.l), rd.isBossRoad ? obsidianMat : masonryMat);
    roadMesh.position.set(rd.x, 0.04, rd.z);
    roadMesh.rotation.y = rd.rot;
    roadMesh.receiveShadow = true;
    roadMesh.matrixAutoUpdate = false;
    roadMesh.updateMatrix();
    arenaRoot.add(roadMesh);

    // 道路兩側細金／紅金邊條
    [-rd.w * 0.48, rd.w * 0.48].forEach((side) => {
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.1, rd.l),
        rd.isBossRoad ? crimsonTrimMat : goldTrimMat
      );
      if (rd.rot === 0) trim.position.set(rd.x + side, 0.055, rd.z);
      else trim.position.set(rd.x, 0.055, rd.z + side);
      trim.rotation.y = rd.rot;
      trim.matrixAutoUpdate = false;
      trim.updateMatrix();
      arenaRoot.add(trim);
    });
  });

  // 2. 中央雙層艾爾登出生聖壇（spawn5）
  const altarLower = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 10.8, 0.18, 16), masonryMat);
  altarLower.position.y = 0.09;
  altarLower.receiveShadow = true;
  altarLower.matrixAutoUpdate = false;
  altarLower.updateMatrix();
  arenaRoot.add(altarLower);
  groundMeshes.push(altarLower);

  const altarUpper = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 8.2, 0.16, 16), obsidianMat);
  altarUpper.position.y = 0.24;
  altarUpper.receiveShadow = true;
  altarUpper.matrixAutoUpdate = false;
  altarUpper.updateMatrix();
  arenaRoot.add(altarUpper);
  groundMeshes.push(altarUpper);

  const altarSigil = new THREE.Mesh(
    new THREE.CircleGeometry(7.0, 48),
    new THREE.MeshBasicMaterial({ map: altarTex, transparent: true, opacity: 0.96 })
  );
  altarSigil.rotation.x = -Math.PI / 2;
  altarSigil.position.y = 0.335;
  altarSigil.matrixAutoUpdate = false;
  altarSigil.updateMatrix();
  arenaRoot.add(altarSigil);

  const altarRim = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.14, 8, 48), goldTrimMat);
  altarRim.rotation.x = Math.PI / 2;
  altarRim.position.y = 0.34;
  altarRim.matrixAutoUpdate = false;
  altarRim.updateMatrix();
  arenaRoot.add(altarRim);

  // 嚴格左右鏡像對稱的 6 座主符文巨石柱（統一高度、全數避開三向石大道）
  // 其中 3 座水晶柱（北西、北東、正南中軸）本身也構成嚴格左右對稱的正三角形！
  const monoBaseGeo = new THREE.BoxGeometry(2.8, 1.1, 2.8);
  const monoShaftGeo = new THREE.CylinderGeometry(0.95, 1.2, 8.4, 8);
  const monoCapGeo = new THREE.BoxGeometry(2.5, 0.65, 2.5);
  const monoRingGeo = new THREE.TorusGeometry(1.15, 0.12, 6, 12);
  const monoShardGeo = new THREE.OctahedronGeometry(0.55, 0);

  const symmetricPillarLayout = [
    { x: -26, z: -26, isCrystal: true },  // 北西（與北東對稱夾住北方 Boss 大道）-> 轉化 b1 紅水晶
    { x:  26, z: -26, isCrystal: true },  // 北東（與北西嚴格鏡像）-> 轉化 b2 綠水晶
    { x:   0, z:  38, isCrystal: true },  // 正南中軸（與北西、北東構成嚴格對稱大三角）-> 轉化 b3 藍水晶
    { x: -36, z:  18, isCrystal: false }, // 南西石柱（避開西側大道）
    { x:  36, z:  18, isCrystal: false }, // 南東石柱（與南西嚴格鏡像）
    { x:   0, z:  64, isCrystal: false }  // 正南遠哨石柱（錨定南方中軸對稱構圖）
  ];

  const bossCrystalPillars = [];
  symmetricPillarLayout.forEach((cfg) => {
    const px = cfg.x;
    const pz = cfg.z;
    const topY = 1.1 + 8.4;

    const pillarGroup = new THREE.Group();
    pillarGroup.position.set(px, 0, pz);

    const base = new THREE.Mesh(monoBaseGeo, obsidianMat);
    base.position.y = 0.55;
    base.receiveShadow = true;
    pillarGroup.add(base);

    const shaft = new THREE.Mesh(monoShaftGeo, masonryMat);
    shaft.position.y = 1.1 + 4.2;
    shaft.receiveShadow = true;
    pillarGroup.add(shaft);

    const cap = new THREE.Mesh(monoCapGeo, obsidianMat);
    cap.position.y = topY + 0.25;
    pillarGroup.add(cap);

    const ring = new THREE.Mesh(monoRingGeo, goldTrimMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 2.4;
    pillarGroup.add(ring);

    const shard = new THREE.Mesh(monoShardGeo, goldTrimMat);
    shard.position.y = topY + 1.45;
    pillarGroup.add(shard);

    arenaRoot.add(pillarGroup);

    if (cfg.isCrystal) {
      bossCrystalPillars.push({
        group: pillarGroup,
        pos: new THREE.Vector3(px, 0, pz)
      });
    }

    obstacles.push(
      new THREE.Box3(
        new THREE.Vector3(px - 1.4, 0, pz - 1.4),
        new THREE.Vector3(px + 1.4, topY + 1.6, pz + 1.4)
      )
    );
  });
  scene.userData.bossCrystalPillars = bossCrystalPillars;

  // 輔助函式：建立精緻火盆（底座＋火盆碗＋火焰核心＋光暈）
  function addBrazierTo(parent, x, y, z, s, flameColor) {
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.85 * s, 1.1 * s, 1.5 * s, 8), obsidianMat);
    ped.position.set(x, y + 0.75 * s, z);
    parent.add(ped);

    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.35 * s, 0.72 * s, 0.95 * s, 8), ironMat);
    bowl.position.set(x, y + 1.85 * s, z);
    parent.add(bowl);

    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.75 * s, 1.9 * s, 6),
      new THREE.MeshBasicMaterial({ color: flameColor })
    );
    flame.position.set(x, y + 3.05 * s, z);
    parent.add(flame);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: flameColor,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    halo.position.set(x, y + 3.2 * s, z);
    halo.scale.setScalar(6.2 * s);
    parent.add(halo);
  }

  // 嚴格沿三向古石大道兩側對稱排列的引導火盆（整齊不雜亂）
  [
    // 北方 Boss 大道兩側對稱火盆
    { x: -8.5, z: -18, color: 0xff7722 },
    { x:  8.5, z: -18, color: 0xff7722 },
    { x: -8.5, z: -48, color: 0xff5522 },
    { x:  8.5, z: -48, color: 0xff5522 },
    // 東方菁英大道兩側對稱火盆
    { x:  20, z: -7.5, color: 0xff8822 },
    { x:  20, z:  7.5, color: 0xff8822 },
    // 西方小怪大道兩側對稱火盆
    { x: -20, z: -7.5, color: 0xffaa33 },
    { x: -20, z:  7.5, color: 0xffaa33 }
  ].forEach((b) => {
    addBrazierTo(arenaRoot, b.x, 0, b.z, 0.82, b.color);
  });

  // 3. 五座專屬哥德式大門：
  //    - spawn1 ~ spawn3（西側）：3 座小怪地窖門
  //    - spawn4（東側）：菁英怪專屬紅焰黑曜石大門（1.75x）
  //    - spawn_boss（正北）：最終 Boss 巨型黑曜石王座大門（2.65x，高達 32 公尺！）
  const gateDefs = [
    { name: 'spawn1', isCaveSpawner: true, pos: new THREE.Vector3(-96, 0, -56), scale: 1.08, tier: 'minion' },
    { name: 'spawn2', isCaveSpawner: true, pos: new THREE.Vector3(-112, 0, 0), scale: 1.08, tier: 'minion' },
    { name: 'spawn3', isCaveSpawner: true, pos: new THREE.Vector3(-96, 0, 56), scale: 1.08, tier: 'minion' },
    { name: 'spawn4', isCaveSpawner: true, pos: new THREE.Vector3(112, 0, 0), scale: 1.75, tier: 'elite' },
    { name: 'spawn_boss', isCaveSpawner: false, pos: new THREE.Vector3(0, 0, -114), scale: 2.65, tier: 'boss' }
  ];

  caveSpawners.length = 0;

  gateDefs.forEach(({ name, isCaveSpawner, pos, scale, tier }) => {
    if (isCaveSpawner) {
      caveSpawners.push(pos.clone());
    }

    const anchor = new THREE.Object3D();
    anchor.name = name;
    anchor.position.copy(pos);
    anchor.visible = false;
    arenaRoot.add(anchor);

    const gateGroup = new THREE.Group();
    gateGroup.position.copy(pos);
    gateGroup.rotation.y = Math.atan2(-pos.x, -pos.z);

    const isBoss = tier === 'boss';
    const isElite = tier === 'elite';
    const mat = isBoss || isElite ? obsidianMat : masonryMat;
    const trimMat = isBoss ? crimsonTrimMat : goldTrimMat;
    const flameColor = isBoss ? 0xff2233 : isElite ? 0xff5511 : 0xffa022;

    // 兩側厚重階梯石柱＋扶壁（Buttress）
    const pierGeo = new THREE.BoxGeometry(3.2 * scale, 11.2 * scale, 4.8 * scale);
    const buttressGeo = new THREE.BoxGeometry(1.8 * scale, 7.6 * scale, 6.2 * scale);
    const spireGeo = new THREE.ConeGeometry(1.9 * scale, 4.6 * scale, 4);

    [-4.8 * scale, 4.8 * scale].forEach((sideX) => {
      const pier = new THREE.Mesh(pierGeo, mat);
      pier.position.set(sideX, 5.6 * scale, 0);
      pier.receiveShadow = true;
      gateGroup.add(pier);

      const buttress = new THREE.Mesh(buttressGeo, masonryMat);
      buttress.position.set(sideX + Math.sign(sideX) * 1.9 * scale, 3.8 * scale, 0.4 * scale);
      gateGroup.add(buttress);

      // 頂部哥德尖塔
      const spire = new THREE.Mesh(spireGeo, mat);
      spire.position.set(sideX, 13.5 * scale, 0);
      spire.rotation.y = Math.PI / 4;
      gateGroup.add(spire);

      // 門前大型火盆（Boss 門改為前後雙排共 4 座巨型火盆）
      addBrazierTo(gateGroup, sideX * 0.92, 0, 3.8 * scale, scale * 0.82, flameColor);
      if (isBoss) {
        addBrazierTo(gateGroup, sideX * 1.15, 0, 8.8 * scale, scale * 0.65, 0xffaa22);
      }
    });

    // 頂部雙層巨石橫樑＋拱門徽飾＋半拉起鐵柵欄（Portcullis）
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(14.8 * scale, 2.8 * scale, 5.4 * scale), mat);
    lintel.position.set(0, 12.2 * scale, 0);
    gateGroup.add(lintel);

    const upperCrown = new THREE.Mesh(new THREE.BoxGeometry(11.6 * scale, 1.8 * scale, 4.2 * scale), masonryMat);
    upperCrown.position.set(0, 14.3 * scale, 0);
    gateGroup.add(upperCrown);

    const archCrest = new THREE.Mesh(new THREE.TorusGeometry(3.5 * scale, 0.26 * scale, 8, 22, Math.PI), trimMat);
    archCrest.position.set(0, 12.8 * scale, 2.75 * scale);
    gateGroup.add(archCrest);

    if (isBoss || isElite) {
      // Boss / 菁英門專屬幾何矩陣徽章
      const emblem = new THREE.Mesh(new THREE.OctahedronGeometry(1.55 * scale, 0), trimMat);
      emblem.position.set(0, 15.2 * scale, 2.4 * scale);
      gateGroup.add(emblem);
    }

    // 半拉起的鐵製吊閘門齒（視覺細節超加分）
    const barGeo = new THREE.CylinderGeometry(0.11 * scale, 0.11 * scale, 3.4 * scale, 6);
    for (let b = -3; b <= 3; b++) {
      const bar = new THREE.Mesh(barGeo, ironMat);
      bar.position.set(b * 0.95 * scale, 9.2 * scale, 1.8 * scale);
      gateGroup.add(bar);
    }
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(7.2 * scale, 0.25 * scale, 0.28 * scale), ironMat);
    crossBar.position.set(0, 8.2 * scale, 1.8 * scale);
    gateGroup.add(crossBar);

    // 洞口後方漆黑深淵暗室＋實體封閉背牆（防止玩家鑽進門後跑出地圖）
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(10.5 * scale, 12.0 * scale, 2.4 * scale), cryptVoidMat);
    backWall.position.set(0, 6.0 * scale, -3.2 * scale);
    gateGroup.add(backWall);

    gateGroup.updateMatrixWorld(true);
    arenaRoot.add(gateGroup);

    // 兩側石柱與背牆碰撞箱（洞口正中央暢通，但玩家無法穿透門後逃出地圖）
    [-4.8 * scale, 4.8 * scale].forEach((sideX) => {
      const wp = new THREE.Vector3(sideX, 0, 0).applyMatrix4(gateGroup.matrixWorld);
      obstacles.push(
        new THREE.Box3(
          new THREE.Vector3(wp.x - 2.0 * scale, 0, wp.z - 2.0 * scale),
          new THREE.Vector3(wp.x + 2.0 * scale, 12 * scale, wp.z + 2.0 * scale)
        )
      );
    });
    const backWp = new THREE.Vector3(0, 0, -3.2 * scale).applyMatrix4(gateGroup.matrixWorld);
    obstacles.push(
      new THREE.Box3(
        new THREE.Vector3(backWp.x - 4.5 * scale, 0, backWp.z - 4.5 * scale),
        new THREE.Vector3(backWp.x + 4.5 * scale, 12 * scale, backWp.z + 4.5 * scale)
      )
    );
  });

  // （已移除中環 12 根多餘斷柱，保留場地開闊度，讓場內視覺聚焦於 6 座主符文巨石柱與五座大門）

  // 5. 全封閉 360° 高聳哥德要塞城牆＋扶壁塔柱（r = 126m，高度 14m，完全杜絕玩家跑出地圖！）
  const dummy = new THREE.Object3D();
  const wallSegCount = 56;
  const segArcLen = (2 * Math.PI * ARENA_WALL_RADIUS) / wallSegCount + 1.6;
  const fortWallGeo = new THREE.BoxGeometry(segArcLen, 13.5, 3.6);
  const fortWallInst = new THREE.InstancedMesh(fortWallGeo, masonryMat, wallSegCount);

  const parapetGeo = new THREE.BoxGeometry(segArcLen * 0.42, 2.2, 4.0);
  const parapetInst = new THREE.InstancedMesh(parapetGeo, obsidianMat, wallSegCount);

  const towerGeo = new THREE.BoxGeometry(4.8, 17.5, 5.2);
  const towerInst = new THREE.InstancedMesh(towerGeo, obsidianMat, Math.ceil(wallSegCount / 2));

  let wIdx = 0;
  let tIdx = 0;
  for (let i = 0; i < wallSegCount; i++) {
    const ang = (i / wallSegCount) * Math.PI * 2;
    const wx = Math.cos(ang) * ARENA_WALL_RADIUS;
    const wz = Math.sin(ang) * ARENA_WALL_RADIUS;

    dummy.position.set(wx, 6.75, wz);
    dummy.rotation.set(0, -ang + Math.PI / 2, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fortWallInst.setMatrixAt(wIdx, dummy.matrix);

    // 城垛鋸齒（Crenellation）
    dummy.position.set(wx, 14.5, wz);
    dummy.updateMatrix();
    parapetInst.setMatrixAt(wIdx, dummy.matrix);
    wIdx++;

    // 每隔一段立一座高聳要塞扶壁塔柱
    if (i % 2 === 0 && tIdx < towerInst.count) {
      const tx = Math.cos(ang) * (ARENA_WALL_RADIUS - 1.2);
      const tz = Math.sin(ang) * (ARENA_WALL_RADIUS - 1.2);
      dummy.position.set(tx, 8.75, tz);
      dummy.rotation.set(0, -ang + Math.PI / 2, 0);
      dummy.scale.set(1, 0.92 + (i % 3) * 0.08, 1);
      dummy.updateMatrix();
      towerInst.setMatrixAt(tIdx++, dummy.matrix);
    }
  }
  fortWallInst.count = wIdx;
  parapetInst.count = wIdx;
  towerInst.count = tIdx;
  fortWallInst.instanceMatrix.needsUpdate = true;
  parapetInst.instanceMatrix.needsUpdate = true;
  towerInst.instanceMatrix.needsUpdate = true;
  arenaRoot.add(fortWallInst, parapetInst, towerInst);

  // 6. 城牆外末日感雙層崎嶇火山山脈群（多段稜線雕塑＋焦黑玄武岩與熔岩裂紋頂點色＋地平線紅焰光暈）
  function createApocalypticMountainGeo(radius, height, radSegs, hSegs, seedOffset = 0) {
    const geo = new THREE.ConeGeometry(radius, height, radSegs, hSegs, true);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cBase = new THREE.Color(0x0c0f15);
    const cMid = new THREE.Color(0x1b1d26);
    const cPeak = new THREE.Color(0x2d2428);
    const cLava = new THREE.Color(0x8c2318);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const normY = (y + height * 0.5) / height; // 0 = 山腳, 1 = 山巔
      const ang = Math.atan2(z, x);

      // 崎嶇山脊與斷裂岩壁位移（保留山腳穩固、山腰與稜線呈銳利末日鋸齒）
      const ridge1 = Math.sin(ang * 5 + seedOffset + normY * 3.2) * 0.24;
      const ridge2 = Math.cos(ang * 9 - seedOffset * 1.7 + normY * 6.5) * 0.14;
      const crag = (1 - Math.abs(normY - 0.55) * 1.3) * (ridge1 + ridge2);
      const radialScale = 1 + Math.max(-0.35, crag);

      x *= radialScale;
      z *= radialScale;
      // 山巔略微歪斜成猙獰尖峰
      if (normY > 0.72) {
        const tipBias = (normY - 0.72) / 0.28;
        x += Math.cos(seedOffset) * radius * 0.22 * tipBias;
        z += Math.sin(seedOffset) * radius * 0.22 * tipBias;
      }
      pos.setXYZ(i, x, y, z);

      // 頂點色：焦黑山腳 -> 深灰岩壁 -> 暗紅火山裂縫（凹槽處透出餘燼紅光）
      tmpCol.copy(cBase).lerp(cMid, Math.min(1, normY * 1.35));
      if (normY > 0.55) {
        tmpCol.lerp(cPeak, (normY - 0.55) / 0.45);
      }
      if (normY > 0.12 && normY < 0.78 && ridge1 + ridge2 < -0.18) {
        tmpCol.lerp(cLava, 0.55);
      }
      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  const mountainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.06,
    flatShading: true,
    emissive: 0x2a0808,
    emissiveIntensity: 0.38
  });

  // 內環猙獰火山岩嶺（28 座）
  const innerMtnGeo = createApocalypticMountainGeo(36, 98, 10, 6, 1.3);
  const innerMtnCount = 28;
  const innerMtnInst = new THREE.InstancedMesh(innerMtnGeo, mountainMat, innerMtnCount);
  for (let i = 0; i < innerMtnCount; i++) {
    const ang = (i / innerMtnCount) * Math.PI * 2 + (i % 2) * 0.05;
    const dist = 192 + (i % 4) * 18;
    const sx = 0.95 + (i % 3) * 0.42;
    const sy = 0.72 + ((i * 5) % 7) * 0.18;
    dummy.position.set(Math.cos(ang) * dist, 42 * sy - 10, Math.sin(ang) * dist);
    dummy.rotation.set(0, ang + i * 0.7, (i % 3 - 1) * 0.06);
    dummy.scale.set(sx, sy, sx * 0.82);
    dummy.updateMatrix();
    innerMtnInst.setMatrixAt(i, dummy.matrix);
  }
  innerMtnInst.instanceMatrix.needsUpdate = true;
  arenaRoot.add(innerMtnInst);

  // 外環巨型末日黑曜石尖峰群（22 座，更高更遠形成層疊剪影）
  const outerMtnGeo = createApocalypticMountainGeo(54, 165, 11, 7, 4.1);
  const outerMtnCount = 22;
  const outerMtnInst = new THREE.InstancedMesh(outerMtnGeo, mountainMat, outerMtnCount);
  for (let i = 0; i < outerMtnCount; i++) {
    const ang = (i / outerMtnCount) * Math.PI * 2 + 0.14;
    const dist = 275 + (i % 3) * 28;
    const sx = 1.15 + (i % 4) * 0.35;
    const sy = 0.9 + ((i * 3) % 5) * 0.22;
    dummy.position.set(Math.cos(ang) * dist, 68 * sy - 16, Math.sin(ang) * dist);
    dummy.rotation.set(0, ang * 1.4, ((i + 1) % 3 - 1) * 0.05);
    dummy.scale.set(sx, sy, sx * 0.9);
    dummy.updateMatrix();
    outerMtnInst.setMatrixAt(i, dummy.matrix);
  }
  outerMtnInst.instanceMatrix.needsUpdate = true;
  arenaRoot.add(outerMtnInst);

  // 遠方地平線暗紅餘燼霧帶（烘托火山末日壓迫感）
  const horizonGlowGeo = new THREE.CylinderGeometry(230, 230, 34, 48, 1, true);
  const horizonGlowMat = new THREE.MeshBasicMaterial({
    color: 0x7f1d1d,
    transparent: true,
    opacity: 0.16,
    side: THREE.BackSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const horizonGlow = new THREE.Mesh(horizonGlowGeo, horizonGlowMat);
  horizonGlow.position.y = 14;
  arenaRoot.add(horizonGlow);

  // 7. 外環古松／枯木林（城牆內側 r = 98m..118m，避開五座大門）
  const trunkGeo = new THREE.CylinderGeometry(0.32, 0.85, 11.5, 7);
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x26201c, flatShading: true });
  const canopyGeo = new THREE.DodecahedronGeometry(4.2, 0);
  const canopyMat = new THREE.MeshLambertMaterial({ color: 0x1c2d23, flatShading: true });
  const treeCount = 46;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
  let placedTrees = 0;
  for (let i = 0; i < treeCount; i++) {
    const ang = (i / treeCount) * Math.PI * 2 + 0.04;
    const r = 99 + (i % 4) * 5.2;
    const tx = Math.cos(ang) * r;
    const tz = Math.sin(ang) * r;

    let nearGate = false;
    for (let g = 0; g < gateDefs.length; g++) {
      const clearR = gateDefs[g].tier === 'boss' ? 32 : 20;
      if (Math.hypot(tx - gateDefs[g].pos.x, tz - gateDefs[g].pos.z) < clearR) {
        nearGate = true;
        break;
      }
    }
    if (nearGate) continue;

    const s = 0.88 + (i % 4) * 0.24;
    dummy.position.set(tx, 5.75 * s, tz);
    dummy.rotation.set(((i % 3) - 1) * 0.05, ang, (((i + 1) % 3) - 1) * 0.05);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(placedTrees, dummy.matrix);

    dummy.position.set(tx, 11.2 * s, tz);
    dummy.scale.set(s * 1.15, s * 0.72, s * 1.15);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(placedTrees, dummy.matrix);
    placedTrees++;
  }
  trunkInst.count = placedTrees;
  canopyInst.count = placedTrees;
  trunkInst.instanceMatrix.needsUpdate = true;
  canopyInst.instanceMatrix.needsUpdate = true;
  arenaRoot.add(trunkInst, canopyInst);

  // 8. 出生點定位錨點 spawn5
  const playerSpawnPos = new THREE.Vector3(0, 0.34, 0);
  scene.userData.playerSpawn = playerSpawnPos.clone();
  const anchor5 = new THREE.Object3D();
  anchor5.name = 'spawn5';
  anchor5.position.copy(playerSpawnPos);
  anchor5.visible = false;
  arenaRoot.add(anchor5);

  scene.add(arenaRoot);
  arenaRoot.updateMatrixWorld(true);

  if (typeof onPlayerSpawn === 'function') {
    onPlayerSpawn(playerSpawnPos);
  }

  // 9. 在外環苔原與石磚縫散佈豐富草叢與苔石（全部歸入 arenaRoot，進二階段自動隱藏）
  scatterArenaGrassAndStones(arenaRoot, obstacles);

  return null;
}

function scatterArenaGrassAndStones(parentGroup, obstacles) {
  const GRASS_COUNT = 580;
  const STONE_COUNT = 160;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const grassGeo = createGrassTuftGeometry();
  const grassMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, GRASS_COUNT);
  const grassTints = [0x4c7a34, 0x5c8c3e, 0x3b6229, 0x6b9445];

  for (let i = 0; i < GRASS_COUNT; i++) {
    const ang = Math.random() * Math.PI * 2;
    const r = 93 + Math.random() * 29;
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;
    const s = 0.95 + Math.random() * 1.15;

    dummy.position.set(x, 0, z);
    dummy.rotation.set((Math.random() - 0.5) * 0.14, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.14);
    dummy.scale.set(s, s * (0.9 + Math.random() * 0.6), s);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    color.setHex(grassTints[i % grassTints.length]);
    grassInst.setColorAt(i, color);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  parentGroup.add(grassInst);

  const stoneGeo = new THREE.DodecahedronGeometry(0.62, 0);
  const stoneMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const stoneInst = new THREE.InstancedMesh(stoneGeo, stoneMat, STONE_COUNT);
  const stoneTints = [0x5a626b, 0x6e6a62, 0x484e55, 0x7a746a];

  for (let i = 0; i < STONE_COUNT; i++) {
    const ang = Math.random() * Math.PI * 2;
    const r = 20 + Math.random() * 98;
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;
    const s = 0.55 + Math.random() * 1.45;

    dummy.position.set(x, 0.05, z);
    dummy.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    dummy.scale.set(s * 1.15, s * 0.52, s);
    dummy.updateMatrix();
    stoneInst.setMatrixAt(i, dummy.matrix);
    color.setHex(stoneTints[i % stoneTints.length]);
    stoneInst.setColorAt(i, color);
  }
  stoneInst.instanceMatrix.needsUpdate = true;
  if (stoneInst.instanceColor) stoneInst.instanceColor.needsUpdate = true;
  parentGroup.add(stoneInst);
}

// ==========================================
// 環境灰燼 / 血月災厄粒子與畫面暗角初始化
// ==========================================
function initBloodMoonEffects(scene) {
  const count = 240;
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 100;
    positions[i * 3 + 1] = Math.random() * 30;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 100;
    speeds[i] = 2.0 + Math.random() * 3.2;
    phases[i] = Math.random() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    color: SKY_PALETTE.day.particleColor.clone(),
    size: 0.68,
    transparent: true,
    opacity: 0.36,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const points = new THREE.Points(geo, mat);
  points.visible = true;
  points.frustumCulled = false;
  scene.add(points);

  weatherState.particles = points;
  weatherState.particleMat = mat;
  weatherState.particleSpeeds = speeds;
  weatherState.particlePhases = phases;

  if (!document.getElementById('blood-moon-vignette')) {
    const vignette = document.createElement('div');
    vignette.id = 'blood-moon-vignette';
    Object.assign(vignette.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      background: 'radial-gradient(circle, rgba(0,0,0,0) 48%, rgba(8, 12, 20, 0.45) 100%)',
      opacity: '1',
      transition: 'opacity 0.5s ease',
      zIndex: '5'
    });
    document.body.appendChild(vignette);
    weatherState.vignetteEl = vignette;
  }

  if (!document.getElementById('blood-moon-banner')) {
    const banner = document.createElement('div');
    banner.id = 'blood-moon-banner';
    banner.textContent = '血月升起⋯';
    Object.assign(banner.style, {
      position: 'fixed',
      top: '18%',
      left: '50%',
      transform: 'translate(-50%, -50%) scale(0.95)',
      color: '#ff3b4e',
      fontSize: '30px',
      fontWeight: 'bold',
      letterSpacing: '8px',
      textShadow: '0 0 18px #ff001e, 0 2px 6px #000',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity 0.8s ease, transform 0.8s ease',
      zIndex: '6'
    });
    document.body.appendChild(banner);
    weatherState.bannerEl = banner;
  }
}

// ==========================================
// 程序化散佈草叢與小石頭（修正世界法線與地圖中心偏移）
// ==========================================
function scatterGrassAndStones(scene, mapModel, groundMeshes, obstacles, altarCenter) {
  const GRASS_COUNT = 360;
  const STONE_COUNT = 100;

  const mapBounds = new THREE.Box3().setFromObject(mapModel);
  const mapCenter = new THREE.Vector3();
  const mapSize = new THREE.Vector3();
  mapBounds.getCenter(mapCenter);
  mapBounds.getSize(mapSize);

  const minX = mapCenter.x - mapSize.x * 0.42;
  const maxX = mapCenter.x + mapSize.x * 0.42;
  const minZ = mapCenter.z - mapSize.z * 0.42;
  const maxZ = mapCenter.z + mapSize.z * 0.42;

  const excludeCenter = altarCenter ? altarCenter.clone() : mapCenter.clone();

  const raycaster = new THREE.Raycaster();
  const downDir = new THREE.Vector3(0, -1, 0);
  const rayOrigin = new THREE.Vector3();
  const testPoint = new THREE.Vector3();
  const worldNormal = new THREE.Vector3();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  function findValidGroundSpot(excludeRadius) {
    for (let attempt = 0; attempt < 15; attempt++) {
      const x = THREE.MathUtils.lerp(minX, maxX, Math.random());
      const z = THREE.MathUtils.lerp(minZ, maxZ, Math.random());

      const dx = x - excludeCenter.x;
      const dz = z - excludeCenter.z;
      if (dx * dx + dz * dz < excludeRadius * excludeRadius) continue;

      rayOrigin.set(x, mapBounds.max.y + 20, z);
      raycaster.set(rayOrigin, downDir);
      const hits = raycaster.intersectObjects(groundMeshes, true);
      if (hits.length === 0) continue;

      const hit = hits[0];

      if (hit.face) {
        worldNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
        if (worldNormal.y < 0.8) continue;
      }

      testPoint.set(x, hit.point.y + 0.5, z);
      let insideWall = false;
      for (let i = 0; i < obstacles.length; i++) {
        if (obstacles[i].containsPoint(testPoint)) {
          insideWall = true;
          break;
        }
      }
      if (!insideWall) return hit.point;
    }
    return null;
  }

  // --- 1. 建立 3 葉立體草叢（使用輕量 Lambert 材質＋關閉陰影接收以穩定 60FPS） ---
  const grassGeo = createGrassTuftGeometry();
  const grassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide
  });
  const grassInstanced = new THREE.InstancedMesh(grassGeo, grassMat, GRASS_COUNT);
  grassInstanced.receiveShadow = false;
  grassInstanced.castShadow = false;

  const grassTints = [0x9ee048, 0xb8e968, 0x84cc3c, 0xc9f07a];
  let placedGrass = 0;

  for (let i = 0; i < GRASS_COUNT; i++) {
    const pos = findValidGroundSpot(26);
    if (!pos) continue;

    dummy.position.copy(pos);
    dummy.rotation.set(
      (Math.random() - 0.5) * 0.15,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.15
    );
    const s = 0.85 + Math.random() * 0.9;
    dummy.scale.set(s, s * (0.85 + Math.random() * 0.5), s);
    dummy.updateMatrix();

    grassInstanced.setMatrixAt(placedGrass, dummy.matrix);
    color.setHex(grassTints[i % grassTints.length]);
    grassInstanced.setColorAt(placedGrass, color);
    placedGrass++;
  }
  grassInstanced.count = placedGrass;
  grassInstanced.instanceMatrix.needsUpdate = true;
  if (grassInstanced.instanceColor) grassInstanced.instanceColor.needsUpdate = true;
  scene.add(grassInstanced);

  // --- 2. 建立低面數扁平小石頭（輕量 Lambert 材質） ---
  const stoneGeo = new THREE.DodecahedronGeometry(0.45, 0);
  const stoneMat = new THREE.MeshLambertMaterial({
    flatShading: true
  });
  const stoneInstanced = new THREE.InstancedMesh(stoneGeo, stoneMat, STONE_COUNT);
  stoneInstanced.receiveShadow = false;
  stoneInstanced.castShadow = false;

  const stoneTints = [0x8c9196, 0x9e988e, 0x73787d, 0xa8a399];
  let placedStones = 0;

  for (let i = 0; i < STONE_COUNT; i++) {
    const pos = findValidGroundSpot(22);
    if (!pos) continue;

    dummy.position.set(pos.x, pos.y + 0.05, pos.z);
    dummy.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    const baseScale = 0.6 + Math.random() * 1.1;
    dummy.scale.set(baseScale * (0.9 + Math.random() * 0.4), baseScale * 0.55, baseScale);
    dummy.updateMatrix();

    stoneInstanced.setMatrixAt(placedStones, dummy.matrix);
    color.setHex(stoneTints[i % stoneTints.length]);
    stoneInstanced.setColorAt(placedStones, color);
    placedStones++;
  }
  stoneInstanced.count = placedStones;
  stoneInstanced.instanceMatrix.needsUpdate = true;
  if (stoneInstanced.instanceColor) stoneInstanced.instanceColor.needsUpdate = true;
  scene.add(stoneInstanced);

  console.log(`植被生成完成：草叢 ${placedGrass} 叢、小石頭 ${placedStones} 顆`);
}

function createGrassTuftGeometry() {
  const positions = [];
  const colors = [];
  const bottomCol = new THREE.Color(0x284a19);
  const topCol = new THREE.Color(0x76a834);

  const blades = [
    { angle: 0, tilt: 0.24, height: 1.05, width: 0.18, offset: [0, 0] },
    { angle: (Math.PI * 2) / 3, tilt: 0.3, height: 0.85, width: 0.16, offset: [0.12, 0.08] },
    { angle: (Math.PI * 4) / 3, tilt: 0.26, height: 0.92, width: 0.17, offset: [-0.1, 0.1] }
  ];

  blades.forEach((b) => {
    const cos = Math.cos(b.angle);
    const sin = Math.sin(b.angle);
    const hw = b.width * 0.5;

    const lx = b.offset[0] - sin * hw;
    const lz = b.offset[1] + cos * hw;
    const rx = b.offset[0] + sin * hw;
    const rz = b.offset[1] - cos * hw;

    const tx = b.offset[0] + cos * b.tilt;
    const ty = b.height;
    const tz = b.offset[1] + sin * b.tilt;

    positions.push(lx, 0, lz, rx, 0, rz, tx, ty, tz);
    colors.push(
      bottomCol.r, bottomCol.g, bottomCol.b,
      bottomCol.r, bottomCol.g, bottomCol.b,
      topCol.r, topCol.g, topCol.b
    );
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

// ==========================================
// 輕量化程序化陰霾奇幻天空（整合薩爾達血月著色器）
// ==========================================
function createFantasySky(scene, sunPosition) {
  const skyUniforms = {
    uTime: { value: 0 },
    uBloodMoon: { value: 0 },
    uSunDir: { value: sunPosition.clone().normalize() },
    uZenithColor: { value: SKY_PALETTE.day.zenith.clone() },
    uMidSkyColor: { value: SKY_PALETTE.day.midSky.clone() },
    uHorizonColor: { value: SKY_PALETTE.day.horizon.clone() },
    uSunColor: { value: SKY_PALETTE.day.sun.clone() },
    uCloudColor: { value: SKY_PALETTE.day.cloud.clone() },
    uCloudShadow: { value: SKY_PALETTE.day.cloudShadow.clone() }
  };

  weatherState.skyUniforms = skyUniforms;

  const vertexShader = `
    varying vec3 vWorldDir;
    void main() {
      vWorldDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = `
    uniform float uTime;
    uniform float uBloodMoon;
    uniform vec3 uSunDir;
    uniform vec3 uZenithColor;
    uniform vec3 uMidSkyColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uSunColor;
    uniform vec3 uCloudColor;
    uniform vec3 uCloudShadow;

    varying vec3 vWorldDir;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm(vec2 p) {
      float value = 0.0;
      float amp = 0.5;
      mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
      for (int i = 0; i < 2; i++) {
        value += amp * noise(p);
        p = rot * p * 2.05;
        amp *= 0.5;
      }
      return value;
    }

    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, 0.0, 1.0);

      vec3 skyCol = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.28, h));
      skyCol = mix(skyCol, uZenithColor, smoothstep(0.22, 0.85, h));

      float sunAmt = max(dot(dir, normalize(uSunDir)), 0.0);
      float sunHalo = pow(sunAmt, mix(6.0, 5.0, uBloodMoon)) * mix(0.14, 0.45, uBloodMoon);
      float sunCorona = pow(sunAmt, mix(48.0, 26.0, uBloodMoon)) * mix(0.22, 0.85, uBloodMoon);

      // 平時天體遮隱於厚雲後，血月狀態下放大成巨大血月並帶月面暗紋
      float discInner = mix(0.9985, 0.9912, uBloodMoon);
      float discOuter = mix(0.9995, 0.9932, uBloodMoon);
      float sunDisc = smoothstep(discInner, discOuter, sunAmt);

      float discShade = 0.35;
      if (sunDisc > 0.001) {
        float moonCrater = fbm(dir.xy * 26.0 + vec2(3.1, 7.4));
        discShade = mix(0.35, 1.15 - moonCrater * 0.52, uBloodMoon);
      }

      skyCol += uSunColor * (sunHalo + sunCorona + sunDisc * discShade);

      if (dir.y > 0.01) {
        vec2 cloudUV = dir.xz / (dir.y + 0.18);
        vec2 wind1 = vec2(uTime * 0.022, uTime * 0.010);
        vec2 wind2 = vec2(uTime * 0.036, -uTime * 0.014);

        float n1 = fbm(cloudUV * 1.15 + wind1);
        float n2 = fbm(cloudUV * 2.4 - wind2 + n1 * 0.6);

        // 正常天氣下雲層更厚重陰沉（閾值 0.34~0.76）
        float cloudLow = mix(0.34, 0.44, uBloodMoon);
        float cloudHigh = mix(0.76, 0.82, uBloodMoon);
        float cloudDensity = smoothstep(cloudLow, cloudHigh, n1 * 0.68 + n2 * 0.32);

        cloudDensity *= smoothstep(0.01, 0.20, dir.y) * 0.92;

        vec3 litCloud = mix(uCloudShadow, uCloudColor, smoothstep(0.25, 0.85, n2 + sunAmt * 0.2));
        litCloud += uSunColor * pow(sunAmt, 8.0) * mix(0.12, 0.35, uBloodMoon);

        skyCol = mix(skyCol, litCloud, cloudDensity);
      }

      if (dir.y < 0.0) {
        skyCol = mix(uHorizonColor, uCloudShadow, clamp(-dir.y * 4.0, 0.0, 1.0));
      }

      gl_FragColor = vec4(skyCol, 1.0);
    }
  `;

  const skyMesh = new THREE.Mesh(
    new THREE.SphereGeometry(480, 24, 16),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    })
  );

  skyMesh.renderOrder = -1;
  skyMesh.frustumCulled = false;
  skyMesh.onBeforeRender = (_renderer, _scene, cam) => {
    skyUniforms.uTime.value = performance.now() * 0.001;
    skyMesh.position.copy(cam.position);
    skyMesh.updateMatrixWorld();
  };

  scene.add(skyMesh);
  scene.fog = new THREE.FogExp2(SKY_PALETTE.day.fogColor.getHex(), SKY_PALETTE.day.fogDensity);
}