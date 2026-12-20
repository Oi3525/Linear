// lolo.js — 四波次進攻系統 + 艾爾登風格 2 秒波次字幕 + 全怪物 1.5 倍移速 + 第4波清場觸發 Boss 出場
// 死靈法師：冥界相位瞬移 + 幽影蛇行飄移 + 召喚持刀骷髏
// 菁英哥布林：隕星跳劈砸地 + 扇形熔岩地火波 + 半血戰吼狂暴
// 普攻單發嚴格鎖定 10 傷害；控制技能僅套用 skills.js 傳入的原始數值

import { damagePlayerFromProjectile } from './boss_battle.js';
import {
  playHitSound,
  playMinionMeleeAttackSound,
  playSlimeAttackSound,
  playSkeletonArrowSound,
  playEliteCleaveSound,
  playEliteLeapSlamSound,
  playEliteNecroCastSound
} from './audio.js';

const MONSTER_SCALE = 1.5;
const GRASS_EDGE_Z = 135;

const PLAYER_BULLET_DAMAGE = 10;
const NECRO_SUMMON_INTERVAL = 20.0;
const NECRO_MAX_SKELETON_MINIONS = 2;

// 波次間隔與第四波清場後 Boss 出場延遲（秒）
const WAVE_CLEAR_DELAY = 2.5;
const BOSS_SPAWN_DELAY = 2.5;
const WAVE_BANNER_HOLD_SECONDS = 2.0;

const ENEMY_DAMAGE = {
  slime: 8,
  goblin: 12,
  skeleton_swordsman: 12,
  skeleton_arrow: 10,
  necromancer_orb: 14,
  magma_spark: 12,
  magma_wave: 16,
  berserk_cleave: 20,
  berserk_leap_slam: 24
};

// 四波怪物配置表
const WAVE_CONFIGS = [
  {
    wave: 1,
    bannerTitle: '第一波・荒野蠢動',
    bannerSub: 'WAVE I',
    leftSlime: 2,
    rightSlime: 2,
    cave123: [
      { subtype: 'goblin', count: 2 }
    ],
    cave4: []
  },
  {
    wave: 2,
    bannerTitle: '第二波・骨箭齊鳴',
    bannerSub: 'WAVE II',
    leftSlime: 2,
    rightSlime: 1,
    cave123: [
      { subtype: 'goblin', count: 3 },
      { subtype: 'skeleton', count: 2 }
    ],
    cave4: []
  },
  {
    wave: 3,
    bannerTitle: '第三波・熔岩狂戰',
    bannerSub: 'WAVE III',
    leftSlime: 1,
    rightSlime: 1,
    cave123: [
      { subtype: 'goblin', count: 3 },
      { subtype: 'skeleton', count: 2 }
    ],
    cave4: [
      { subtype: 'berserk_goblin', count: 1 }
    ]
  },
  {
    wave: 4,
    bannerTitle: '第四波・冥界降臨',
    bannerSub: 'FINAL WAVE',
    leftSlime: 1,
    rightSlime: 1,
    cave123: [
      { subtype: 'goblin', count: 2 },
      { subtype: 'skeleton', count: 2 }
    ],
    cave4: [
      { subtype: 'berserk_goblin', count: 1 },
      { subtype: 'necromancer', count: 1 }
    ]
  }
];

const FALLBACK_SPAWNS = [
  new THREE.Vector3(-18, 0, -18),
  new THREE.Vector3(0, 0, -28),
  new THREE.Vector3(18, 0, -18),
  new THREE.Vector3(0, 0, -38)
];

let slimeSideSpawns = [
  new THREE.Vector3(0, 0, -GRASS_EDGE_Z),
  new THREE.Vector3(0, 0, GRASS_EDGE_Z)
];

let slimeMarkers = [];
const summonVfxList = [];
const bulletHitVfxList = [];
const blinkVfxList = [];
const shockwaveVfxList = [];
const magmaWaveList = [];
const trackedBulletMap = new Map();

const _toPlayer = new THREE.Vector3();
const _sepVec = new THREE.Vector3();
const _projSpawnPos = new THREE.Vector3();
const _projTargetPos = new THREE.Vector3();
const _projDir = new THREE.Vector3();
const _summonPos = new THREE.Vector3();
const _hitImpactPos = new THREE.Vector3();
const _bulletWorldPos = new THREE.Vector3();

let spawnCounter = 0;
let goblinSpawnToggle = 0;
let slimeSpawnToggle = 0;

// ==========================================
// 艾爾登法環風格波次字幕系統（完整停留 2 秒）
// ==========================================
const bannerState = {
  active: false,
  timer: 0,
  fadeIn: 0.3,
  hold: WAVE_BANNER_HOLD_SECONDS,
  fadeOut: 0.45,
  containerEl: null,
  titleEl: null,
  subEl: null
};

function ensureEldenBannerDOM() {
  if (typeof document === 'undefined') return null;
  if (bannerState.containerEl && document.body.contains(bannerState.containerEl)) {
    return bannerState.containerEl;
  }

  if (!document.getElementById('lolo-elden-banner-style')) {
    const style = document.createElement('style');
    style.id = 'lolo-elden-banner-style';
    style.textContent = `
      #lolo-elden-banner {
        position: fixed;
        top: 23%;
        left: 0;
        width: 100%;
        padding: 20px 16px 18px;
        display: none;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        pointer-events: none;
        user-select: none;
        z-index: 9999;
        opacity: 0;
        background: linear-gradient(
          90deg,
          rgba(0, 0, 0, 0) 0%,
          rgba(10, 8, 6, 0.58) 18%,
          rgba(10, 8, 6, 0.84) 50%,
          rgba(10, 8, 6, 0.58) 82%,
          rgba(0, 0, 0, 0) 100%
        );
      }
      #lolo-elden-banner::before,
      #lolo-elden-banner::after {
        content: '';
        position: absolute;
        left: 12%;
        right: 12%;
        height: 1px;
        background: linear-gradient(
          90deg,
          rgba(212, 175, 55, 0) 0%,
          rgba(218, 180, 92, 0.62) 50%,
          rgba(212, 175, 55, 0) 100%
        );
      }
      #lolo-elden-banner::before {
        top: 0;
      }
      #lolo-elden-banner::after {
        bottom: 0;
      }
      #lolo-elden-banner-title {
        font-family: 'Cinzel', 'Noto Serif TC', 'PMingLiU', 'Songti TC', Georgia, serif;
        font-size: clamp(28px, 3.6vw, 46px);
        font-weight: 600;
        color: #dfc17d;
        letter-spacing: 0.24em;
        padding-left: 0.24em;
        text-align: center;
        text-shadow:
          0 0 22px rgba(218, 165, 32, 0.65),
          0 0 42px rgba(180, 120, 20, 0.35),
          0 2px 8px rgba(0, 0, 0, 0.96);
        transform: scale(0.97);
        will-change: letter-spacing, transform;
      }
      #lolo-elden-banner-sub {
        margin-top: 6px;
        font-family: 'Cinzel', 'Noto Serif TC', Georgia, serif;
        font-size: clamp(11px, 1.15vw, 14px);
        font-weight: 500;
        color: #a99672;
        letter-spacing: 0.48em;
        padding-left: 0.48em;
        text-transform: uppercase;
        text-shadow: 0 1px 6px rgba(0, 0, 0, 0.95);
      }
    `;
    document.head.appendChild(style);
  }

  const container = document.createElement('div');
  container.id = 'lolo-elden-banner';

  const titleEl = document.createElement('div');
  titleEl.id = 'lolo-elden-banner-title';

  const subEl = document.createElement('div');
  subEl.id = 'lolo-elden-banner-sub';

  container.appendChild(titleEl);
  container.appendChild(subEl);
  document.body.appendChild(container);

  bannerState.containerEl = container;
  bannerState.titleEl = titleEl;
  bannerState.subEl = subEl;
  return container;
}

export function showEldenWaveBanner(title, subtitle = '', holdSeconds = WAVE_BANNER_HOLD_SECONDS) {
  const container = ensureEldenBannerDOM();
  if (!container) return;

  bannerState.titleEl.textContent = title || '';
  bannerState.subEl.textContent = subtitle || '';
  bannerState.subEl.style.display = subtitle ? 'block' : 'none';

  bannerState.active = true;
  bannerState.timer = 0;
  bannerState.hold = Math.max(0.5, holdSeconds);

  container.style.display = 'flex';
  container.style.opacity = '0';
  bannerState.titleEl.style.letterSpacing = '0.24em';
  bannerState.titleEl.style.paddingLeft = '0.24em';
  bannerState.titleEl.style.transform = 'scale(0.97)';
}

function hideEldenWaveBanner() {
  bannerState.active = false;
  bannerState.timer = 0;
  if (bannerState.containerEl) {
    bannerState.containerEl.style.display = 'none';
    bannerState.containerEl.style.opacity = '0';
  }
}

function updateEldenWaveBanner(dt) {
  if (!bannerState.active || !bannerState.containerEl) return;

  bannerState.timer += dt;
  const { fadeIn, hold, fadeOut } = bannerState;
  const totalDuration = fadeIn + hold + fadeOut;

  if (bannerState.timer >= totalDuration) {
    hideEldenWaveBanner();
    return;
  }

  let opacity = 1;
  if (bannerState.timer < fadeIn) {
    const t = bannerState.timer / fadeIn;
    opacity = 1 - Math.pow(1 - t, 2);
  } else if (bannerState.timer > fadeIn + hold) {
    const t = (bannerState.timer - fadeIn - hold) / fadeOut;
    opacity = Math.max(0, 1 - t * t);
  }

  const progress = Math.min(1, bannerState.timer / totalDuration);
  const tracking = (0.24 + progress * 0.11).toFixed(3);
  const scale = (0.97 + progress * 0.045).toFixed(4);

  bannerState.containerEl.style.opacity = opacity.toFixed(3);
  bannerState.titleEl.style.letterSpacing = `${tracking}em`;
  bannerState.titleEl.style.paddingLeft = `${tracking}em`;
  bannerState.titleEl.style.transform = `scale(${scale})`;
}

// ==========================================
// 波次狀態機
// ==========================================
const waveState = {
  currentWave: 0, // 0 = 尚未開始；1~4 = 進行中波次
  betweenWaveTimer: 0,
  isWaitingNextWave: false,
  isAllWavesCleared: false,
  isBossReady: false,
  bossTriggered: false
};

let onAllWavesClearedCallback = null;

export function setOnAllWavesCleared(callback) {
  onAllWavesClearedCallback = typeof callback === 'function' ? callback : null;
}

export function getWaveStatus() {
  return {
    currentWave: waveState.currentWave,
    totalWaves: WAVE_CONFIGS.length,
    isWaitingNextWave: waveState.isWaitingNextWave,
    isAllWavesCleared: waveState.isAllWavesCleared,
    isBossReady: waveState.isBossReady
  };
}

export function resetLoloWaves() {
  waveState.currentWave = 0;
  waveState.betweenWaveTimer = 0;
  waveState.isWaitingNextWave = false;
  waveState.isAllWavesCleared = false;
  waveState.isBossReady = false;
  waveState.bossTriggered = false;
  hideEldenWaveBanner();
}

/**
 * 進入第 5 波 Boss 戰時呼叫：徹底清除所有 Lolo 小怪、投射物、警告圈與殘留特效
 */
export function clearAllLoloEntities(scene, minions) {
  if (Array.isArray(minions)) {
    for (let i = minions.length - 1; i >= 0; i--) {
      const m = minions[i];
      if (!m || (m.userData && m.userData.type === 'lolo')) {
        removeLolo(scene, minions, i);
      }
    }
  }

  for (let i = enemyProjectiles.length - 1; i >= 0; i--) {
    if (scene && enemyProjectiles[i]) scene.remove(enemyProjectiles[i]);
  }
  enemyProjectiles.length = 0;

  for (let i = magmaWaveList.length - 1; i >= 0; i--) {
    const w = magmaWaveList[i];
    if (scene && w.group) scene.remove(w.group);
    w.baseMat?.dispose();
    w.glowMat?.dispose();
  }
  magmaWaveList.length = 0;

  for (let i = summonVfxList.length - 1; i >= 0; i--) {
    const v = summonVfxList[i];
    if (scene && v.mesh) scene.remove(v.mesh);
    v.geo?.dispose();
    v.mat?.dispose();
  }
  summonVfxList.length = 0;

  for (let i = blinkVfxList.length - 1; i >= 0; i--) {
    const v = blinkVfxList[i];
    if (scene && v.group) scene.remove(v.group);
    v.sigilGeo?.dispose();
    v.sigilMat?.dispose();
    v.pillarGeo?.dispose();
    v.pillarMat?.dispose();
  }
  blinkVfxList.length = 0;

  for (let i = shockwaveVfxList.length - 1; i >= 0; i--) {
    const v = shockwaveVfxList[i];
    if (scene && v.mesh) scene.remove(v.mesh);
    v.geo?.dispose();
    v.mat?.dispose();
  }
  shockwaveVfxList.length = 0;

  for (let i = bulletHitVfxList.length - 1; i >= 0; i--) {
    const v = bulletHitVfxList[i];
    if (scene && v.mesh) scene.remove(v.mesh);
    v.mat?.dispose();
  }
  bulletHitVfxList.length = 0;

  trackedBulletMap.clear();
  waveState.isWaitingNextWave = false;
  waveState.betweenWaveTimer = 0;
  waveState.isAllWavesCleared = true;
  waveState.isBossReady = true;
  waveState.bossTriggered = true;
}

export function skipToNextLoloWave(scene, caveSpawners, minions, onAllWavesCleared = null) {
  for (let i = minions.length - 1; i >= 0; i--) {
    const m = minions[i];
    if (m && m.userData && m.userData.type === 'lolo') {
      removeLolo(scene, minions, i);
    }
  }

  waveState.isWaitingNextWave = false;
  waveState.betweenWaveTimer = 0;

  if (waveState.currentWave < WAVE_CONFIGS.length) {
    const nextIdx = waveState.currentWave;
    waveState.currentWave += 1;
    spawnWave(nextIdx, scene, caveSpawners, minions);
  } else {
    clearAllLoloEntities(scene, minions);
    showEldenWaveBanner('深淵霸主・降臨', 'BOSS ENCOUNTER', WAVE_BANNER_HOLD_SECONDS);
    const notifyFn = typeof onAllWavesCleared === 'function'
      ? onAllWavesCleared
      : onAllWavesClearedCallback;
    if (notifyFn) notifyFn();
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('lolo:bossReady', { detail: { wave: WAVE_CONFIGS.length } }));
    }
  }
}

// ==========================================
// 程式化高精細貼圖生成器（快取共用，不耗效能）
// ==========================================
let cachedTextures = null;

function getProceduralTextures() {
  if (cachedTextures) return cachedTextures;

  const armorCanvas = document.createElement('canvas');
  armorCanvas.width = 256;
  armorCanvas.height = 256;
  const aCtx = armorCanvas.getContext('2d');
  aCtx.fillStyle = '#1e293b';
  aCtx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 600; i++) {
    aCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.12)';
    aCtx.fillRect(Math.random() * 256, Math.random() * 256, 3, 2);
  }
  aCtx.strokeStyle = '#0f172a';
  aCtx.lineWidth = 4;
  aCtx.strokeRect(8, 8, 240, 240);

  const magmaEmissiveCanvas = document.createElement('canvas');
  magmaEmissiveCanvas.width = 256;
  magmaEmissiveCanvas.height = 256;
  const mCtx = magmaEmissiveCanvas.getContext('2d');
  mCtx.fillStyle = '#000000';
  mCtx.fillRect(0, 0, 256, 256);

  mCtx.strokeStyle = '#ff4500';
  mCtx.lineWidth = 3;
  mCtx.shadowColor = '#ff2200';
  mCtx.shadowBlur = 8;
  const veins = [
    [[20, 40], [85, 95], [130, 80], [210, 140]],
    [[85, 95], [70, 175], [120, 230]],
    [[230, 30], [165, 110], [185, 195], [240, 240]],
    [[30, 210], [110, 155], [165, 110]]
  ];
  veins.forEach((path) => {
    mCtx.beginPath();
    path.forEach(([x, y], idx) => (idx === 0 ? mCtx.moveTo(x, y) : mCtx.lineTo(x, y)));
    mCtx.stroke();
  });

  const robeCanvas = document.createElement('canvas');
  robeCanvas.width = 256;
  robeCanvas.height = 256;
  const rCtx = robeCanvas.getContext('2d');
  const rGrad = rCtx.createLinearGradient(0, 0, 0, 256);
  rGrad.addColorStop(0, '#2e1065');
  rGrad.addColorStop(0.7, '#1e0938');
  rGrad.addColorStop(1, '#0f051d');
  rCtx.fillStyle = rGrad;
  rCtx.fillRect(0, 0, 256, 256);

  for (let x = 0; x < 256; x += 16) {
    rCtx.fillStyle = x % 32 === 0 ? 'rgba(168,85,247,0.08)' : 'rgba(0,0,0,0.22)';
    rCtx.fillRect(x, 0, 8, 256);
  }
  rCtx.strokeStyle = '#c084fc';
  rCtx.lineWidth = 3;
  rCtx.strokeRect(10, 180, 236, 54);
  rCtx.beginPath();
  for (let x = 24; x < 236; x += 28) {
    rCtx.moveTo(x, 207);
    rCtx.lineTo(x + 10, 190);
    rCtx.lineTo(x + 20, 207);
    rCtx.lineTo(x + 10, 224);
    rCtx.closePath();
  }
  rCtx.stroke();

  const sigilCanvas = document.createElement('canvas');
  sigilCanvas.width = 512;
  sigilCanvas.height = 512;
  const sCtx = sigilCanvas.getContext('2d');
  sCtx.clearRect(0, 0, 512, 512);
  sCtx.translate(256, 256);

  sCtx.strokeStyle = '#e879f9';
  sCtx.shadowColor = '#a855f7';
  sCtx.shadowBlur = 14;

  sCtx.lineWidth = 6;
  sCtx.beginPath();
  sCtx.arc(0, 0, 232, 0, Math.PI * 2);
  sCtx.stroke();

  sCtx.lineWidth = 3;
  sCtx.beginPath();
  sCtx.arc(0, 0, 204, 0, Math.PI * 2);
  sCtx.stroke();

  for (let t = 0; t < 2; t++) {
    sCtx.save();
    sCtx.rotate((t * Math.PI) / 3);
    sCtx.lineWidth = 4;
    sCtx.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3 - Math.PI / 2;
      const px = Math.cos(a) * 200;
      const py = Math.sin(a) * 200;
      k === 0 ? sCtx.moveTo(px, py) : sCtx.lineTo(px, py);
    }
    sCtx.closePath();
    sCtx.stroke();
    sCtx.restore();
  }

  sCtx.lineWidth = 3;
  sCtx.beginPath();
  sCtx.arc(0, 0, 112, 0, Math.PI * 2);
  sCtx.stroke();

  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    sCtx.beginPath();
    sCtx.moveTo(Math.cos(a) * 204, Math.sin(a) * 204);
    sCtx.lineTo(Math.cos(a) * 232, Math.sin(a) * 232);
    sCtx.stroke();
  }

  const laneCanvas = document.createElement('canvas');
  laneCanvas.width = 128;
  laneCanvas.height = 512;
  const lCtx = laneCanvas.getContext('2d');
  lCtx.clearRect(0, 0, 128, 512);
  const lGrad = lCtx.createLinearGradient(0, 0, 0, 512);
  lGrad.addColorStop(0, 'rgba(255, 30, 60, 0.55)');
  lGrad.addColorStop(1, 'rgba(255, 30, 60, 0.05)');
  lCtx.fillStyle = lGrad;
  lCtx.fillRect(12, 0, 104, 512);

  lCtx.strokeStyle = 'rgba(255, 90, 110, 0.9)';
  lCtx.lineWidth = 6;
  for (let y = 40; y < 480; y += 64) {
    lCtx.beginPath();
    lCtx.moveTo(24, y);
    lCtx.lineTo(64, y + 32);
    lCtx.lineTo(104, y);
    lCtx.stroke();
  }

  cachedTextures = {
    armorMap: new THREE.CanvasTexture(armorCanvas),
    magmaEmissiveMap: new THREE.CanvasTexture(magmaEmissiveCanvas),
    robeMap: new THREE.CanvasTexture(robeCanvas),
    sigilMap: new THREE.CanvasTexture(sigilCanvas),
    laneMap: new THREE.CanvasTexture(laneCanvas)
  };
  return cachedTextures;
}

function getSpawnPointBySubtype(subtype, caveSpawners) {
  const sp1 = (caveSpawners && caveSpawners[0]) || FALLBACK_SPAWNS[0];
  const sp2 = (caveSpawners && caveSpawners[1]) || FALLBACK_SPAWNS[1];
  const sp3 = (caveSpawners && caveSpawners[2]) || FALLBACK_SPAWNS[2];
  const sp4 = (caveSpawners && caveSpawners[3]) || FALLBACK_SPAWNS[3];

  if (subtype === 'berserk_goblin' || subtype === 'necromancer') {
    return sp4;
  }
  if (subtype === 'goblin') {
    const sp = goblinSpawnToggle % 2 === 0 ? sp1 : sp3;
    goblinSpawnToggle++;
    return sp;
  }
  if (subtype === 'skeleton' || subtype === 'skeleton_swordsman') {
    return sp2;
  }
  if (subtype === 'slime') {
    const sp = slimeSideSpawns[slimeSpawnToggle % slimeSideSpawns.length];
    slimeSpawnToggle++;
    return sp;
  }
  return sp1;
}

function ensureSlimeMarkers(scene) {
  if (slimeMarkers.length > 0) return;
  const beaconGeo = new THREE.CylinderGeometry(0.6, 1.8, 35, 10, 1, true);
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x00ff88,
    transparent: true,
    opacity: 0.25,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  slimeSideSpawns.forEach((sp) => {
    const marker = new THREE.Mesh(beaconGeo, beaconMat);
    marker.position.set(sp.x, sp.y + 17.5, sp.z);
    marker.userData._isLoloManaged = true;
    scene.add(marker);
    slimeMarkers.push(marker);
  });
}

function computeCaveExitTarget(scene, spawnPos, exitDist = 20) {
  const center = scene?.userData?.playerSpawn || new THREE.Vector3(0, 0, 0);
  const toCenterX = center.x - spawnPos.x;
  const toCenterZ = center.z - spawnPos.z;
  const toCenterLen = Math.hypot(toCenterX, toCenterZ) || 1;
  const radX = toCenterX / toCenterLen;
  const radZ = toCenterZ / toCenterLen;

  const candidates = [
    { x: radX, z: radZ },
    { x: 1, z: 0 },
    { x: -1, z: 0 },
    { x: 0, z: 1 },
    { x: 0, z: -1 }
  ];

  const obstacles = scene?.userData?.obstacles || [];
  let bestDir = { x: radX, z: radZ };
  let bestScore = -Infinity;

  for (const dir of candidates) {
    const align = dir.x * radX + dir.z * radZ;
    if (align < 0.15) continue;

    let clearance = 0;
    for (let t = 2; t <= exitDist + 8; t += 2) {
      const px = spawnPos.x + dir.x * t;
      const pz = spawnPos.z + dir.z * t;
      let blocked = false;
      for (let b = 0; b < obstacles.length; b++) {
        const box = obstacles[b];
        if (px >= box.min.x - 0.8 && px <= box.max.x + 0.8 && pz >= box.min.z - 0.8 && pz <= box.max.z + 0.8) {
          blocked = true;
          break;
        }
      }
      if (blocked) break;
      clearance = t;
    }

    const score = clearance * 10 + align * 5;
    if (score > bestScore) {
      bestScore = score;
      bestDir = dir;
    }
  }

  return new THREE.Vector3(
    spawnPos.x + bestDir.x * exitDist,
    spawnPos.y,
    spawnPos.z + bestDir.z * exitDist
  );
}

function spawnWave(waveIndex, scene, caveSpawners, minions) {
  const cfg = WAVE_CONFIGS[waveIndex];
  if (!cfg) return;

  showEldenWaveBanner(cfg.bannerTitle, cfg.bannerSub, WAVE_BANNER_HOLD_SECONDS);

  const leftSlimePoint = slimeSideSpawns[0];
  const rightSlimePoint = slimeSideSpawns[1];

  const cave123Points = [
    (caveSpawners && caveSpawners[0]) || FALLBACK_SPAWNS[0],
    (caveSpawners && caveSpawners[1]) || FALLBACK_SPAWNS[1],
    (caveSpawners && caveSpawners[2]) || FALLBACK_SPAWNS[2]
  ];
  const cave4Point = (caveSpawners && caveSpawners[3]) || FALLBACK_SPAWNS[3];

  // 1. 左側史萊姆點
  for (let i = 0; i < cfg.leftSlime; i++) {
    const pos = new THREE.Vector3(
      leftSlimePoint.x + (Math.random() - 0.5) * 4,
      leftSlimePoint.y,
      leftSlimePoint.z + (Math.random() - 0.5) * 4
    );
    spawnLolo(scene, caveSpawners, minions, 'slime', pos);
  }

  // 2. 右側史萊姆點
  for (let i = 0; i < cfg.rightSlime; i++) {
    const pos = new THREE.Vector3(
      rightSlimePoint.x + (Math.random() - 0.5) * 4,
      rightSlimePoint.y,
      rightSlimePoint.z + (Math.random() - 0.5) * 4
    );
    spawnLolo(scene, caveSpawners, minions, 'slime', pos);
  }

  // 3. 一二三出生點（強制先朝洞口走出）
  let cave123Cursor = 0;
  for (const entry of cfg.cave123) {
    for (let i = 0; i < entry.count; i++) {
      const sp = cave123Points[cave123Cursor % cave123Points.length];
      cave123Cursor++;
      const pos = new THREE.Vector3(
        sp.x + (Math.random() - 0.5) * 3.0,
        sp.y,
        sp.z + (Math.random() - 0.5) * 3.0
      );
      const exitTarget = computeCaveExitTarget(scene, sp, 22);
      spawnLolo(scene, caveSpawners, minions, entry.subtype, pos, exitTarget);
    }
  }

  // 4. 第四出生點（菁英怪 -> spawn4，強制先朝洞口走出）
  const cave4ExitTarget = computeCaveExitTarget(scene, cave4Point, 24);
  for (let idx = 0; idx < cfg.cave4.length; idx++) {
    const entry = cfg.cave4[idx];
    for (let i = 0; i < entry.count; i++) {
      const lateralOffset = (idx - (cfg.cave4.length - 1) * 0.5) * 3.6;
      const pos = new THREE.Vector3(
        cave4Point.x + lateralOffset + (Math.random() - 0.5) * 1.5,
        cave4Point.y,
        cave4Point.z + (Math.random() - 0.5) * 1.5
      );
      spawnLolo(scene, caveSpawners, minions, entry.subtype, pos, cave4ExitTarget.clone());
    }
  }
}

export function initLoloSpawns(playerSpawnPos, caveSpawners, minions) {
  slimeSideSpawns = [
    new THREE.Vector3(playerSpawnPos.x, playerSpawnPos.y, -GRASS_EDGE_Z),
    new THREE.Vector3(playerSpawnPos.x, playerSpawnPos.y, GRASS_EDGE_Z)
  ];

  slimeMarkers.forEach((marker, idx) => {
    const sp = slimeSideSpawns[idx];
    if (sp) marker.position.set(sp.x, sp.y + 17.5, sp.z);
  });

  goblinSpawnToggle = 0;
  slimeSpawnToggle = 0;
  resetLoloWaves();

  for (let i = minions.length - 1; i >= 0; i--) {
    const m = minions[i];
    if (m && m.userData && m.userData.type === 'lolo') {
      if (m.parent) m.parent.remove(m);
      minions.splice(i, 1);
    }
  }
}

// ==========================================
// 普攻子彈追蹤與 3D 膠囊掃掠碰撞偵測（不干擾控制技能）
// ==========================================
const hitSparkGeo = new THREE.SphereGeometry(0.38, 8, 8);

function spawnBulletHitVfx(scene, pos, colorHex = 0x38bdf8) {
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(hitSparkGeo, mat);
  mesh.position.copy(pos);
  mesh.scale.setScalar(0.5);
  mesh.userData._isLoloManaged = true;
  scene.add(mesh);
  bulletHitVfxList.push({ mesh, mat, life: 0.22, maxLife: 0.22 });
}

function updateBulletHitVfx(scene, dt) {
  for (let i = bulletHitVfxList.length - 1; i >= 0; i--) {
    const v = bulletHitVfxList[i];
    v.life -= dt;
    const t = 1 - Math.max(0, v.life) / v.maxLife;
    v.mesh.scale.setScalar(0.5 + t * 1.9);
    v.mat.opacity = 0.95 * (1 - t);
    if (v.life <= 0) {
      scene.remove(v.mesh);
      v.mat.dispose();
      bulletHitVfxList.splice(i, 1);
    }
  }
}

function segmentToVerticalCapsuleDistSq(x0, y0, z0, x1, y1, z1, mx, yMin, yMax, mz) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;

  function distSqAt(s) {
    const px = x0 + s * dx;
    const py = y0 + s * dy;
    const pz = z0 + s * dz;
    const clampedY = py < yMin ? yMin : py > yMax ? yMax : py;
    const ex = px - mx;
    const ey = py - clampedY;
    const ez = pz - mz;
    return ex * ex + ey * ey + ez * ez;
  }

  let best = Math.min(distSqAt(0), distSqAt(1));

  const xzLenSq = dx * dx + dz * dz;
  if (xzLenSq > 1e-6) {
    const sXz = -((x0 - mx) * dx + (z0 - mz) * dz) / xzLenSq;
    if (sXz > 0 && sXz < 1) {
      const d = distSqAt(sXz);
      if (d < best) best = d;
    }
  }

  if (Math.abs(dy) > 1e-5) {
    const sMin = (yMin - y0) / dy;
    if (sMin > 0 && sMin < 1) {
      const d = distSqAt(sMin);
      if (d < best) best = d;
    }
    const sMax = (yMax - y0) / dy;
    if (sMax > 0 && sMax < 1) {
      const d = distSqAt(sMax);
      if (d < best) best = d;
    }
    const sMid = ((yMin + yMax) * 0.5 - y0) / dy;
    if (sMid > 0 && sMid < 1) {
      const d = distSqAt(sMid);
      if (d < best) best = d;
    }
  }

  return best;
}

function consumeBulletObject(obj) {
  if (!obj) return;
  trackedBulletMap.delete(obj);
  obj.traverse((node) => {
    if (!node.userData) node.userData = {};
    node.userData._bulletConsumed = true;
    node.userData.damage = 0;
  });
  obj.visible = false;
  if (obj.parent) obj.parent.remove(obj);
}

function testBulletSegmentAgainstMinions(scene, obj, x0, y0, z0, x1, y1, z1, minions) {
  let hitTarget = null;
  let bestDistSq = Infinity;

  for (let j = 0; j < minions.length; j++) {
    const m = minions[j];
    const mData = m && m.userData;
    if (!m || !m.visible || !mData || mData.type !== 'lolo' || mData.isDead || mData.hp <= 0) continue;

    const scaleFactor = m.scale ? m.scale.x : 1.5;
    const yMin = m.position.y - 0.8;
    const yMax = m.position.y + 3.6 * scaleFactor;
    const hitRadius = 2.4 * (scaleFactor / 1.5);

    const distSq = segmentToVerticalCapsuleDistSq(
      x0, y0, z0,
      x1, y1, z1,
      m.position.x, yMin, yMax, m.position.z
    );

    if (distSq <= hitRadius * hitRadius && distSq < bestDistSq) {
      bestDistSq = distSq;
      hitTarget = m;
    }
  }

  if (!hitTarget) return false;

  consumeBulletObject(obj);

  const mData = hitTarget.userData;
  if ((mData.bulletHitLockTimer || 0) <= 0) {
    mData.takeDamage(PLAYER_BULLET_DAMAGE, false);

    // 1. 擊退位移（一般怪 0.8 碼、菁英怪 0.25 碼，定身狀態下不位移）
    const ud = obj.userData || {};
    let dirX = x1 - x0;
    let dirZ = z1 - z0;
    let dirLen = Math.hypot(dirX, dirZ);
    if (dirLen <= 1e-5 && typeof ud.vx === 'number' && typeof ud.vz === 'number') {
      dirX = ud.vx;
      dirZ = ud.vz;
      dirLen = Math.hypot(dirX, dirZ);
    }
    if (dirLen > 1e-5 && (mData.rootTimer || 0) <= 0) {
      const isElite = mData.subtype === 'berserk_goblin' || mData.subtype === 'necromancer';
      const knockbackDist = isElite ? 0.25 : 0.8;
      hitTarget.position.x += (dirX / dirLen) * knockbackDist;
      hitTarget.position.z += (dirZ / dirLen) * knockbackDist;
    }

    // 2. 播放普攻命中音效
    playHitSound(false);

    // 3. 命中火花特效（同步 Stage 2 校準狀態色碼）
    const sparkColor = ud.isCalibrated ? 0x38bdf8 : 0x34d399;
    _hitImpactPos.set(
      x1,
      Math.max(hitTarget.position.y + 1.4, Math.min(y1, hitTarget.position.y + 3.2)),
      z1
    );
    spawnBulletHitVfx(scene, _hitImpactPos, sparkColor);
  }
  return true;
}

function isCandidateObject(obj, player) {
  if (!obj || obj === player) return false;
  if (obj.isLight || obj.isCamera || obj.isPoints || obj.isLine) return false;

  const ud = obj.userData || {};
  if (
    ud.type === 'lolo' ||
    ud._isLoloManaged ||
    ud._isSkillVfx ||
    ud.isSkill ||
    ud.keepInStage2 ||
    ud._bulletConsumed
  ) {
    return false;
  }

  if (/ground|floor|terrain|sky|sun|wall|cave|rock|tree|grass|pillar|map|stage|boss|skill/i.test(obj.name || '')) {
    return false;
  }
  return true;
}

function registerCandidateBullet(obj, player, depth = 0) {
  if (!isCandidateObject(obj, player) || depth > 2) return;
  if (trackedBulletMap.has(obj)) return;

  const ud = obj.userData || {};
  const isExplicitBullet =
    ud.type === 'bullet' ||
    ud.isBullet === true ||
    /bullet|proj|laser|bolt|shot/i.test(obj.name || '');

  obj.getWorldPosition(_bulletWorldPos);
  trackedBulletMap.set(obj, {
    x: _bulletWorldPos.x,
    y: _bulletWorldPos.y,
    z: _bulletWorldPos.z,
    age: 0,
    checkedSpawnSweep: false
  });

  if (obj.isGroup && obj.children.length > 0 && !isExplicitBullet) {
    for (let i = 0; i < obj.children.length; i++) {
      registerCandidateBullet(obj.children[i], player, depth + 1);
    }
  }
}

function hookSceneAdd(scene, player) {
  if (!scene || scene._loloAddHooked) return;
  scene._loloAddHooked = true;
  const origAdd = scene.add.bind(scene);
  scene.add = function (...objs) {
    const res = origAdd(...objs);
    for (let i = 0; i < objs.length; i++) {
      registerCandidateBullet(objs[i], player, 0);
    }
    return res;
  };
}

function scanAndTrackBullets(scene, player, minions, dt) {
  if (!scene || !Array.isArray(minions) || minions.length === 0) return;

  hookSceneAdd(scene, player);

  const children = scene.children;
  for (let i = children.length - 1; i >= 0; i--) {
    const obj = children[i];
    if (!obj || !obj.visible) continue;
    registerCandidateBullet(obj, player, 0);
    if (obj.isGroup && obj.children.length > 0 && isCandidateObject(obj, player)) {
      for (let k = obj.children.length - 1; k >= 0; k--) {
        registerCandidateBullet(obj.children[k], player, 1);
      }
    }
  }

  for (const [obj, state] of trackedBulletMap.entries()) {
    state.age += dt;
    const ud = obj.userData || {};
    if (ud._bulletConsumed || ud._isSkillVfx || ud.isSkill || state.age > 6.0) {
      trackedBulletMap.delete(obj);
      continue;
    }

    obj.getWorldPosition(_bulletWorldPos);
    const bx = _bulletWorldPos.x;
    const by = _bulletWorldPos.y;
    const bz = _bulletWorldPos.z;

    const isExplicitBullet =
      ud.type === 'bullet' ||
      ud.isBullet === true ||
      /bullet|proj|laser|bolt|shot/i.test(obj.name || '');

    if (!state.checkedSpawnSweep && player && (isExplicitBullet || obj.isMesh)) {
      state.checkedSpawnSweep = true;
      const distToPlayer = Math.hypot(bx - player.position.x, bz - player.position.z);
      if (distToPlayer > 0.15 && distToPlayer < 15) {
        const hitSpawn = testBulletSegmentAgainstMinions(
          scene,
          obj,
          player.position.x,
          by,
          player.position.z,
          bx,
          by,
          bz,
          minions
        );
        if (hitSpawn) continue;
      }
    }

    const moveDist = Math.hypot(bx - state.x, by - state.y, bz - state.z);
    const speed = moveDist / Math.max(dt, 0.001);
    const removedByMainGame = !obj.parent || !obj.visible;

    if (isExplicitBullet || speed > 8 || (removedByMainGame && moveDist > 0.08)) {
      const hit = testBulletSegmentAgainstMinions(
        scene,
        obj,
        state.x,
        state.y,
        state.z,
        bx,
        by,
        bz,
        minions
      );
      if (hit) continue;
    }

    if (removedByMainGame) {
      trackedBulletMap.delete(obj);
      continue;
    }

    state.x = bx;
    state.y = by;
    state.z = bz;
  }
}

export function applyBulletDamageToMinions(hitObjectOrPos, minions, _ignoredDamage = PLAYER_BULLET_DAMAGE, hitRadius = 2.4) {
  if (!hitObjectOrPos || !Array.isArray(minions)) return false;

  if (hitObjectOrPos.isObject3D) {
    let curr = hitObjectOrPos;
    while (curr) {
      if (curr.userData && typeof curr.userData.takeDamage === 'function') {
        curr.userData.takeDamage(PLAYER_BULLET_DAMAGE, false);
        return true;
      }
      curr = curr.parent;
    }
    return false;
  }

  if (typeof hitObjectOrPos.x === 'number' && typeof hitObjectOrPos.z === 'number') {
    let closest = null;
    let closestDist = Infinity;

    for (let i = 0; i < minions.length; i++) {
      const m = minions[i];
      const data = m && m.userData;
      if (!m || !m.visible || !data || data.isDead || typeof data.takeDamage !== 'function') continue;

      const scaleFactor = m.scale ? m.scale.x : 1.5;
      const bodyHeight = 3.6 * scaleFactor;
      const dy = hitObjectOrPos.y - m.position.y;
      if (dy < -0.8 || dy > bodyHeight) continue;

      const horizDist = Math.hypot(
        hitObjectOrPos.x - m.position.x,
        hitObjectOrPos.z - m.position.z
      );
      const effectiveRadius = hitRadius * (scaleFactor / 1.5);
      if (horizDist <= effectiveRadius && horizDist < closestDist) {
        closest = data;
        closestDist = horizDist;
      }
    }

    if (closest) {
      closest.takeDamage(PLAYER_BULLET_DAMAGE, false);
      return true;
    }
  }

  return false;
}

// ==========================================
// 特效系統：召喚法陣 / 冥界相位瞬移 / 震盪波 / 熔岩裂地波
// ==========================================
function spawnSummonSigilVfx(scene, pos) {
  const tex = getProceduralTextures();
  const geo = new THREE.PlaneGeometry(3.2, 3.2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: tex.sigilMap,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos.x, pos.y + 0.14, pos.z);
  mesh.scale.setScalar(0.25);
  mesh.userData._isLoloManaged = true;
  scene.add(mesh);
  summonVfxList.push({ mesh, geo, mat, life: 0.9, maxLife: 0.9 });
}

function updateSummonVfx(scene, dt) {
  for (let i = summonVfxList.length - 1; i >= 0; i--) {
    const v = summonVfxList[i];
    v.life -= dt;
    const t = 1 - Math.max(0, v.life) / v.maxLife;
    v.mesh.scale.setScalar(0.25 + t * 1.15);
    v.mesh.rotation.y += dt * 4.5;
    v.mat.opacity = 0.95 * (1 - t);
    if (v.life <= 0) {
      scene.remove(v.mesh);
      v.geo.dispose();
      v.mat.dispose();
      summonVfxList.splice(i, 1);
    }
  }
}

function spawnNetherBlinkVfx(scene, pos, isArrival = false) {
  const tex = getProceduralTextures();
  const group = new THREE.Group();
  group.position.set(pos.x, pos.y + 0.15, pos.z);
  group.userData._isLoloManaged = true;

  const sigilGeo = new THREE.PlaneGeometry(4.2, 4.2);
  sigilGeo.rotateX(-Math.PI / 2);
  const sigilMat = new THREE.MeshBasicMaterial({
    map: tex.sigilMap,
    color: isArrival ? 0xf0abfc : 0x9333ea,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);

  const pillarGeo = new THREE.CylinderGeometry(0.95, 1.45, 4.6, 14, 1, true);
  const pillarMat = new THREE.MeshBasicMaterial({
    color: isArrival ? 0xe879f9 : 0x6b21a8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const pillarMesh = new THREE.Mesh(pillarGeo, pillarMat);
  pillarMesh.position.y = 2.2;

  group.add(sigilMesh, pillarMesh);
  scene.add(group);

  blinkVfxList.push({
    group,
    sigilMesh,
    pillarMesh,
    sigilGeo,
    sigilMat,
    pillarGeo,
    pillarMat,
    isArrival,
    life: 0.55,
    maxLife: 0.55
  });
}

function updateNetherBlinkVfx(scene, dt) {
  for (let i = blinkVfxList.length - 1; i >= 0; i--) {
    const v = blinkVfxList[i];
    v.life -= dt;
    const t = 1 - Math.max(0, v.life) / v.maxLife;

    if (v.isArrival) {
      v.sigilMesh.scale.setScalar(0.35 + t * 1.15);
      v.pillarMesh.scale.set(1.25 - t * 0.85, 0.4 + t * 0.9, 1.25 - t * 0.85);
    } else {
      v.sigilMesh.scale.setScalar(1.2 - t * 0.95);
      v.pillarMesh.scale.set(1.1 - t * 0.85, 1.0 + t * 0.7, 1.1 - t * 0.85);
    }
    v.sigilMesh.rotation.y += dt * 7.5;
    v.pillarMesh.rotation.y -= dt * 5.0;
    v.sigilMat.opacity = 0.95 * (1 - t);
    v.pillarMat.opacity = 0.65 * (1 - t);

    if (v.life <= 0) {
      scene.remove(v.group);
      v.sigilGeo.dispose();
      v.sigilMat.dispose();
      v.pillarGeo.dispose();
      v.pillarMat.dispose();
      blinkVfxList.splice(i, 1);
    }
  }
}

function spawnShockwaveVfx(scene, pos, colorHex = 0xff4500, maxRadius = 7.0) {
  const geo = new THREE.RingGeometry(0.45, 1.0, 28);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos.x, pos.y + 0.16, pos.z);
  mesh.scale.setScalar(0.4);
  mesh.userData._isLoloManaged = true;
  scene.add(mesh);
  shockwaveVfxList.push({ mesh, geo, mat, maxRadius, life: 0.48, maxLife: 0.48 });
}

function updateShockwaveVfx(scene, dt) {
  for (let i = shockwaveVfxList.length - 1; i >= 0; i--) {
    const v = shockwaveVfxList[i];
    v.life -= dt;
    const t = 1 - Math.max(0, v.life) / v.maxLife;
    const ease = 1 - Math.pow(1 - t, 2);
    v.mesh.scale.setScalar(0.4 + ease * v.maxRadius);
    v.mat.opacity = 0.95 * (1 - t);
    if (v.life <= 0) {
      scene.remove(v.mesh);
      v.geo.dispose();
      v.mat.dispose();
      shockwaveVfxList.splice(i, 1);
    }
  }
}

const magmaSlabGeo = new THREE.BoxGeometry(1.15, 0.55, 1.85);
const magmaCoreSpikeGeo = new THREE.ConeGeometry(0.48, 1.35, 5);

function spawnMagmaWave(scene, pos, dirX, dirZ, speed = 26, damage = ENEMY_DAMAGE.magma_wave) {
  const group = new THREE.Group();
  group.position.set(pos.x, pos.y + 0.25, pos.z);
  group.rotation.y = Math.atan2(dirX, dirZ);
  group.userData._isLoloManaged = true;

  const baseMat = new THREE.MeshBasicMaterial({
    color: 0xff3b00,
    transparent: true,
    opacity: 0.9
  });
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const slab = new THREE.Mesh(magmaSlabGeo, baseMat);
  const spike = new THREE.Mesh(magmaCoreSpikeGeo, glowMat);
  spike.position.y = 0.55;
  group.add(slab, spike);

  scene.add(group);
  magmaWaveList.push({
    group,
    baseMat,
    glowMat,
    vx: dirX * speed,
    vz: dirZ * speed,
    damage,
    hasHitPlayer: false,
    life: 0.78,
    maxLife: 0.78
  });
}

function updateMagmaWaves(scene, player, dt) {
  for (let i = magmaWaveList.length - 1; i >= 0; i--) {
    const w = magmaWaveList[i];
    w.life -= dt;
    w.group.position.x += w.vx * dt;
    w.group.position.z += w.vz * dt;

    const pulse = 1 + Math.sin((1 - w.life / w.maxLife) * Math.PI) * 0.45;
    w.group.scale.set(pulse, pulse * 1.2, pulse);

    if (player && !w.hasHitPlayer) {
      const dx = player.position.x - w.group.position.x;
      const dz = player.position.z - w.group.position.z;
      const dy = Math.abs(player.position.y - (w.group.position.y - 0.25));
      if (dx * dx + dz * dz <= 1.5 * 1.5 && dy < 1.6) {
        w.hasHitPlayer = true;
        damagePlayerFromProjectile(w.damage ?? ENEMY_DAMAGE.magma_wave);
      }
    }

    if (w.life <= 0) {
      scene.remove(w.group);
      w.baseMat.dispose();
      w.glowMat.dispose();
      magmaWaveList.splice(i, 1);
    }
  }
}

// ==========================================
// 怪物頭頂 3D 血條（一般小怪精簡血條 + 菁英怪金邊血條）
// ==========================================
function createMonsterHpBar(yOffset, barColorHex = 0x22c55e) {
  const barGroup = new THREE.Group();
  barGroup.position.set(0, yOffset, 0);
  barGroup.userData.noHitFlash = true;

  const borderMat = new THREE.MeshBasicMaterial({ color: 0x334155, side: THREE.DoubleSide });
  const border = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.17), borderMat);
  border.position.z = -0.004;
  border.userData.noHitFlash = true;
  barGroup.add(border);

  const bgMat = new THREE.MeshBasicMaterial({ color: 0x090d16, side: THREE.DoubleSide });
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.13), bgMat);
  bg.userData.noHitFlash = true;
  barGroup.add(bg);

  const fillGeo = new THREE.PlaneGeometry(1.14, 0.095);
  fillGeo.translate(0.57, 0, 0);
  const fillMat = new THREE.MeshBasicMaterial({ color: barColorHex, side: THREE.DoubleSide });
  const fill = new THREE.Mesh(fillGeo, fillMat);
  fill.position.set(-0.57, 0, 0.006);
  fill.userData.noHitFlash = true;
  barGroup.add(fill);

  return { barGroup, fill };
}

function createEliteHpBar(yOffset, barColorHex) {
  const barGroup = new THREE.Group();
  barGroup.position.set(0, yOffset, 0);
  barGroup.userData.noHitFlash = true;

  const frameMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide });
  const frame = new THREE.Mesh(new THREE.PlaneGeometry(1.86, 0.25), frameMat);
  frame.position.z = -0.005;
  frame.userData.noHitFlash = true;
  barGroup.add(frame);

  const bgMat = new THREE.MeshBasicMaterial({ color: 0x090d16, side: THREE.DoubleSide });
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(1.78, 0.19), bgMat);
  bg.userData.noHitFlash = true;
  barGroup.add(bg);

  const fillGeo = new THREE.PlaneGeometry(1.72, 0.14);
  fillGeo.translate(0.86, 0, 0);
  const fillMat = new THREE.MeshBasicMaterial({ color: barColorHex, side: THREE.DoubleSide });
  const fill = new THREE.Mesh(fillGeo, fillMat);
  fill.position.set(-0.86, 0, 0.008);
  fill.userData.noHitFlash = true;
  barGroup.add(fill);

  return { barGroup, fill };
}

// ==========================================
// 敵方投射物系統（箭矢 + 亡靈大法師暗紫法球 + 熔岩火球）
// ==========================================
const enemyProjectiles = [];
const arrowShaftGeo = new THREE.CylinderGeometry(0.03, 0.03, 1.35, 6);
arrowShaftGeo.rotateX(Math.PI / 2);
const arrowTipGeo = new THREE.ConeGeometry(0.08, 0.28, 5);
arrowTipGeo.rotateX(Math.PI / 2);
const arrowFeatherGeo = new THREE.BoxGeometry(0.18, 0.02, 0.25);
const magicOrbGeo = new THREE.SphereGeometry(0.32, 10, 10);

const arrowWoodMat = new THREE.MeshStandardMaterial({ color: 0x7a4f2b, roughness: 0.85 });
const arrowIronMat = new THREE.MeshStandardMaterial({ color: 0xd0d7de, metalness: 0.8, roughness: 0.25 });
const arrowFeatherMat = new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: 0.9 });
const magicOrbMat = new THREE.MeshBasicMaterial({ color: 0xf5d0fe });
const magicOrbHaloMat = new THREE.MeshBasicMaterial({
  color: 0x9333ea,
  transparent: true,
  opacity: 0.55,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});
const magmaSparkMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
const magmaSparkHaloMat = new THREE.MeshBasicMaterial({
  color: 0xf97316,
  transparent: true,
  opacity: 0.72,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});

function createArrowMesh() {
  const arrow = new THREE.Group();
  const shaft = new THREE.Mesh(arrowShaftGeo, arrowWoodMat);
  const tip = new THREE.Mesh(arrowTipGeo, arrowIronMat);
  tip.position.z = 0.78;

  const f1 = new THREE.Mesh(arrowFeatherGeo, arrowFeatherMat);
  f1.position.z = -0.56;
  const f2 = new THREE.Mesh(arrowFeatherGeo, arrowFeatherMat);
  f2.position.z = -0.56;
  f2.rotation.z = Math.PI / 2;

  arrow.add(shaft, tip, f1, f2);
  arrow.scale.setScalar(1.25);
  return arrow;
}

function shootSkeletonArrow(scene, skeleton, player) {
  const arrow = createArrowMesh();
  skeleton.userData.parts.bow.getWorldPosition(_projSpawnPos);
  arrow.position.copy(_projSpawnPos);

  const effectiveYaw = skeleton.rotation.y + (skeleton.userData.deformYawOffset || 0);
  const horizDist = Math.max(
    1,
    Math.hypot(player.position.x - _projSpawnPos.x, player.position.z - _projSpawnPos.z)
  );
  const dy = (player.position.y + 1.5) - _projSpawnPos.y;
  _projDir
    .set(Math.sin(effectiveYaw) * horizDist, dy, Math.cos(effectiveYaw) * horizDist)
    .normalize();

  _projTargetPos.copy(_projSpawnPos).add(_projDir);
  arrow.lookAt(_projTargetPos);
  arrow.userData = {
    _isLoloManaged: true,
    velocity: _projDir.clone().multiplyScalar(28),
    gravity: 3.2,
    hitRadiusSq: 1.69,
    damage: ENEMY_DAMAGE.skeleton_arrow,
    life: 3.0
  };

  scene.add(arrow);
  enemyProjectiles.push(arrow);
}

function shootNecromancerVolley(scene, necro, player) {
  necro.userData.parts.staffTip.getWorldPosition(_projSpawnPos);

  const effectiveYaw = necro.rotation.y + (necro.userData.deformYawOffset || 0);
  const horizDist = Math.max(
    1,
    Math.hypot(player.position.x - _projSpawnPos.x, player.position.z - _projSpawnPos.z)
  );
  const dy = (player.position.y + 1.4) - _projSpawnPos.y;
  _projDir
    .set(Math.sin(effectiveYaw) * horizDist, dy, Math.cos(effectiveYaw) * horizDist)
    .normalize();

  const spreadAngles = [-0.34, -0.17, 0, 0.17, 0.34];
  spreadAngles.forEach((ang) => {
    const orbGroup = new THREE.Group();
    const core = new THREE.Mesh(magicOrbGeo, magicOrbMat);
    const halo = new THREE.Mesh(magicOrbGeo, magicOrbHaloMat);
    halo.scale.setScalar(1.85);
    orbGroup.add(core, halo);
    orbGroup.position.copy(_projSpawnPos);

    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const vx = _projDir.x * cos - _projDir.z * sin;
    const vz = _projDir.x * sin + _projDir.z * cos;

    orbGroup.userData = {
      _isLoloManaged: true,
      velocity: new THREE.Vector3(vx, _projDir.y, vz).normalize().multiplyScalar(25),
      gravity: 0,
      hitRadiusSq: 2.25,
      damage: ENEMY_DAMAGE.necromancer_orb,
      life: 3.6
    };

    scene.add(orbGroup);
    enemyProjectiles.push(orbGroup);
  });
}

function spawnMagmaRadialSparks(scene, originPos, count = 8) {
  for (let i = 0; i < count; i++) {
    const ang = (i * Math.PI * 2) / count;
    const orbGroup = new THREE.Group();
    const core = new THREE.Mesh(magicOrbGeo, magmaSparkMat);
    const halo = new THREE.Mesh(magicOrbGeo, magmaSparkHaloMat);
    halo.scale.setScalar(1.9);
    orbGroup.add(core, halo);
    orbGroup.position.set(originPos.x, originPos.y + 0.95, originPos.z);

    orbGroup.userData = {
      _isLoloManaged: true,
      velocity: new THREE.Vector3(Math.sin(ang) * 21, 1.2, Math.cos(ang) * 21),
      gravity: 4.5,
      hitRadiusSq: 2.1,
      damage: ENEMY_DAMAGE.magma_spark,
      life: 1.4
    };

    scene.add(orbGroup);
    enemyProjectiles.push(orbGroup);
  }
}

function updateEnemyProjectiles(scene, player, dt) {
  for (let i = enemyProjectiles.length - 1; i >= 0; i--) {
    const proj = enemyProjectiles[i];
    const data = proj.userData;
    data.life -= dt;
    if (data.gravity) data.velocity.y -= data.gravity * dt;

    proj.position.addScaledVector(data.velocity, dt);
    if (data.gravity) {
      _projTargetPos.copy(proj.position).add(data.velocity);
      proj.lookAt(_projTargetPos);
    }

    const dx = proj.position.x - player.position.x;
    const dy = proj.position.y - (player.position.y + 1.3);
    const dz = proj.position.z - player.position.z;
    const hitPlayer = (dx * dx + dy * dy + dz * dz) < data.hitRadiusSq;

    if (hitPlayer) {
      damagePlayerFromProjectile(data.damage ?? 10);
    }

    if (hitPlayer || data.life <= 0 || proj.position.y < player.position.y - 2) {
      scene.remove(proj);
      enemyProjectiles.splice(i, 1);
    }
  }
}

function registerMaterials(group) {
  const mats = [];
  const baseColors = [];
  group.traverse((child) => {
    if (child.userData && child.userData.noHitFlash) return;
    if (child.isMesh && child.material) {
      const mList = Array.isArray(child.material) ? child.material : [child.material];
      mList.forEach((mat) => {
        if (mat === arrowWoodMat || mat === arrowIronMat || mat === arrowFeatherMat) return;
        if (mat.blending === THREE.AdditiveBlending) return;
        if (!mats.includes(mat)) {
          mats.push(mat);
          baseColors.push(mat.color ? mat.color.getHex() : 0xffffff);
        }
      });
    }
  });
  return { mats, baseColors };
}

// ==========================================
// 1. 哥布林（HP: 35，走路速度 1.5x = 12.3）
// ==========================================
function createGoblin() {
  const group = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: 0x4d8a3c, roughness: 0.75 });
  const armorMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.9 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffcc00, emissive: 0xff6600, emissiveIntensity: 0.9 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.7, roughness: 0.3 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.95, 0.6), armorMat);
  body.position.y = 1.0;
  body.rotation.x = 0.15;
  body.castShadow = true;
  group.add(body);

  const head = new THREE.Group();
  head.position.set(0, 1.68, 0.12);
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 0.65), skinMat);
  skull.castShadow = true;
  head.add(skull);

  const earGeo = new THREE.ConeGeometry(0.14, 0.55, 5);
  const leftEar = new THREE.Mesh(earGeo, skinMat);
  leftEar.position.set(-0.46, 0.08, 0);
  leftEar.rotation.z = 1.15;
  const rightEar = new THREE.Mesh(earGeo, skinMat);
  rightEar.position.set(0.46, 0.08, 0);
  rightEar.rotation.z = -1.15;
  head.add(leftEar, rightEar);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 4), skinMat);
  nose.position.set(0, -0.02, 0.4);
  nose.rotation.x = Math.PI / 2;
  const eyeGeo = new THREE.BoxGeometry(0.14, 0.1, 0.08);
  const lEye = new THREE.Mesh(eyeGeo, eyeMat);
  lEye.position.set(-0.16, 0.08, 0.32);
  const rEye = new THREE.Mesh(eyeGeo, eyeMat);
  rEye.position.set(0.16, 0.08, 0.32);
  head.add(nose, lEye, rEye);
  group.add(head);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.55, 1.38, 0.05);
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.24), skinMat);
  leftArm.position.y = -0.32;
  leftArmPivot.add(leftArm);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.55, 1.38, 0.05);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.24), skinMat);
  rightArm.position.y = -0.32;
  rightArmPivot.add(rightArm);

  const clubGroup = new THREE.Group();
  clubGroup.position.set(0, -0.62, 0.25);
  clubGroup.rotation.x = Math.PI / 2.4;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.9, 6), woodMat);
  const clubHead = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.11, 0.55, 7), woodMat);
  clubHead.position.y = 0.55;
  clubGroup.add(handle, clubHead);
  for (let s = 0; s < 4; s++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.16, 4), ironMat);
    const ang = (s * Math.PI) / 2;
    spike.position.set(Math.cos(ang) * 0.18, 0.62, Math.sin(ang) * 0.18);
    spike.rotation.z = -Math.cos(ang) * (Math.PI / 2);
    spike.rotation.x = Math.sin(ang) * (Math.PI / 2);
    clubGroup.add(spike);
  }
  rightArmPivot.add(clubGroup);
  group.add(rightArmPivot);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.24, 0.6, 0);
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.6, 0.26), skinMat);
  leftLeg.position.y = -0.3;
  leftLegPivot.add(leftLeg);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.24, 0.6, 0);
  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.6, 0.26), skinMat);
  rightLeg.position.y = -0.3;
  rightLegPivot.add(rightLeg);
  group.add(leftLegPivot, rightLegPivot);

  const hpBar = createMonsterHpBar(2.38, 0x22c55e);
  group.add(hpBar.barGroup);

  return {
    group,
    subtype: 'goblin',
    scaleMult: 1.0,
    hp: 35,
    speed: 12.3,
    detectRange: Infinity,
    attackRange: 3.4,
    keepDistance: 0,
    attackDuration: 0.6,
    attackCooldownTime: 1.0,
    parts: {
      body,
      head,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      hpBarGroup: hpBar.barGroup,
      hpBarFill: hpBar.fill
    }
  };
}

// ==========================================
// 2. 史萊姆（HP: 20，走路速度 1.5x = 6.9）
// ==========================================
function createSlime() {
  const group = new THREE.Group();
  const jellyMat = new THREE.MeshStandardMaterial({
    color: 0x22dd88,
    roughness: 0.15,
    metalness: 0.05,
    transparent: true,
    opacity: 0.78
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x00ffaa,
    emissive: 0x00aa66,
    emissiveIntensity: 0.7
  });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });

  const visual = new THREE.Group();
  group.add(visual);

  const bodyGeo = new THREE.SphereGeometry(0.95, 16, 12);
  bodyGeo.scale(1.05, 0.78, 1.05);
  const jelly = new THREE.Mesh(bodyGeo, jellyMat);
  jelly.position.y = 0.68;
  jelly.castShadow = true;
  visual.add(jelly);

  const core = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), coreMat);
  core.position.y = 0.65;
  visual.add(core);

  const eyeGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const lEye = new THREE.Mesh(eyeGeo, eyeMat);
  lEye.position.set(-0.28, 0.78, 0.85);
  const rEye = new THREE.Mesh(eyeGeo, eyeMat);
  rEye.position.set(0.28, 0.78, 0.85);
  visual.add(lEye, rEye);

  const hpBar = createMonsterHpBar(1.82, 0x10b981);
  group.add(hpBar.barGroup);

  return {
    group,
    subtype: 'slime',
    scaleMult: 1.0,
    hp: 20,
    speed: 6.9,
    detectRange: Infinity,
    attackRange: 4.2,
    keepDistance: 0,
    attackDuration: 0.75,
    attackCooldownTime: 1.35,
    parts: {
      visual,
      core,
      hpBarGroup: hpBar.barGroup,
      hpBarFill: hpBar.fill
    }
  };
}

// ==========================================
// 3. 骷髏射手（HP: 25，走路速度 1.5x = 8.25）
// ==========================================
function createSkeleton() {
  const group = new THREE.Group();
  const boneMat = new THREE.MeshStandardMaterial({ color: 0xe8e4d5, roughness: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff0000, emissiveIntensity: 1.2 });
  const bowWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c4a21, roughness: 0.72 });
  const gripLeatherMat = new THREE.MeshStandardMaterial({ color: 0x3b1e0e, roughness: 0.95 });
  const stringMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.5 });
  const quiverMat = new THREE.MeshStandardMaterial({ color: 0x4e342e, roughness: 0.9 });

  const torso = new THREE.Group();
  torso.position.y = 1.05;
  torso.add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 6), boneMat));
  for (let r = 0; r < 3; r++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.68 - r * 0.08, 0.1, 0.36), boneMat);
    rib.position.y = 0.28 - r * 0.22;
    torso.add(rib);
  }
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.18, 0.32), boneMat);
  pelvis.position.y = -0.38;
  torso.add(pelvis);

  const quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.72, 7), quiverMat);
  quiver.position.set(-0.18, 0.18, -0.26);
  quiver.rotation.z = -0.35;
  torso.add(quiver);
  group.add(torso);

  const head = new THREE.Group();
  head.position.set(0, 1.82, 0.02);
  head.add(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.52, 0.56), boneMat));
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.42), boneMat);
  jaw.position.set(0, -0.3, 0.06);
  head.add(jaw);

  const socketGeo = new THREE.BoxGeometry(0.16, 0.14, 0.06);
  const lSocket = new THREE.Mesh(socketGeo, darkMat);
  lSocket.position.set(-0.14, 0.02, 0.27);
  const rSocket = new THREE.Mesh(socketGeo, darkMat);
  rSocket.position.set(0.14, 0.02, 0.27);
  const pupilGeo = new THREE.BoxGeometry(0.07, 0.07, 0.08);
  const lPupil = new THREE.Mesh(pupilGeo, eyeMat);
  lPupil.position.set(-0.14, 0.02, 0.28);
  const rPupil = new THREE.Mesh(pupilGeo, eyeMat);
  rPupil.position.set(0.14, 0.02, 0.28);
  head.add(lSocket, rSocket, lPupil, rPupil);
  group.add(head);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.46, 1.48, 0);
  const lBone = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.78, 6), boneMat);
  lBone.position.y = -0.36;
  leftArmPivot.add(lBone);

  const bow = new THREE.Group();
  bow.position.set(0, -0.72, 0.08);

  const bowCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.72, -0.28),
    new THREE.Vector3(0, 0.46, -0.14),
    new THREE.Vector3(0, 0.18, -0.02),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -0.18, -0.02),
    new THREE.Vector3(0, -0.46, -0.14),
    new THREE.Vector3(0, -0.72, -0.28)
  ]);
  const bowLimbs = new THREE.Mesh(
    new THREE.TubeGeometry(bowCurve, 18, 0.042, 6, false),
    bowWoodMat
  );
  const bowGrip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.052, 0.052, 0.24, 8),
    gripLeatherMat
  );
  bow.add(bowLimbs, bowGrip);

  const upperString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.72, 4),
    stringMat
  );
  upperString.position.set(0, 0.36, -0.28);

  const lowerString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.72, 4),
    stringMat
  );
  lowerString.position.set(0, -0.36, -0.28);
  bow.add(upperString, lowerString);

  const nockedArrow = createArrowMesh();
  nockedArrow.scale.setScalar(0.85);
  nockedArrow.position.set(0.04, 0, 0.28);
  nockedArrow.visible = false;
  bow.add(nockedArrow);

  leftArmPivot.add(bow);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.46, 1.48, 0);
  const rBone = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.78, 6), boneMat);
  rBone.position.y = -0.36;
  rightArmPivot.add(rBone);
  group.add(rightArmPivot);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.2, 0.68, 0);
  const lLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 6), boneMat);
  lLeg.position.y = -0.34;
  leftLegPivot.add(lLeg);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.2, 0.68, 0);
  const rLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 6), boneMat);
  rLeg.position.y = -0.34;
  rightLegPivot.add(rLeg);
  group.add(leftLegPivot, rightLegPivot);

  const hpBar = createMonsterHpBar(2.48, 0xf59e0b);
  group.add(hpBar.barGroup);

  return {
    group,
    subtype: 'skeleton',
    scaleMult: 1.0,
    hp: 25,
    speed: 8.25,
    detectRange: Infinity,
    attackRange: 22,
    keepDistance: 10,
    attackDuration: 1.05,
    attackCooldownTime: 1.6,
    parts: {
      torso,
      head,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      bow,
      upperString,
      lowerString,
      nockedArrow,
      hpBarGroup: hpBar.barGroup,
      hpBarFill: hpBar.fill
    }
  };
}

// ==========================================
// 3.5 亡靈召喚物：持刀骷髏小兵（HP: 25，走路速度 1.5x = 10.2）
// ==========================================
function createSkeletonSwordsman() {
  const group = new THREE.Group();
  const boneMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 });
  const darkIronMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.85, roughness: 0.25 });
  const necromancyClothMat = new THREE.MeshStandardMaterial({ color: 0x3b0764, roughness: 0.85 });
  const soulEyeMat = new THREE.MeshStandardMaterial({
    color: 0xe879f9,
    emissive: 0xa855f7,
    emissiveIntensity: 1.4
  });
  const swordBladeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    emissive: 0x581c87,
    emissiveIntensity: 0.45,
    metalness: 0.9,
    roughness: 0.2
  });
  const hiltMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.8, roughness: 0.3 });

  const body = new THREE.Group();
  body.position.y = 1.05;
  body.add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 6), boneMat));
  for (let r = 0; r < 3; r++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.68 - r * 0.08, 0.1, 0.36), boneMat);
    rib.position.y = 0.28 - r * 0.22;
    body.add(rib);
  }
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.18, 0.32), boneMat);
  pelvis.position.y = -0.38;
  const loincloth = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.46, 0.38), necromancyClothMat);
  loincloth.position.y = -0.54;
  body.add(pelvis, loincloth);
  group.add(body);

  const head = new THREE.Group();
  head.position.set(0, 1.82, 0.04);
  head.add(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.52, 0.56), boneMat));
  const browBand = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.11, 0.6), darkIronMat);
  browBand.position.y = 0.16;
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.42), boneMat);
  jaw.position.set(0, -0.3, 0.06);
  const lEye = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.08), soulEyeMat);
  lEye.position.set(-0.14, 0.02, 0.28);
  const rEye = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.08), soulEyeMat);
  rEye.position.set(0.14, 0.02, 0.28);
  head.add(browBand, jaw, lEye, rEye);
  group.add(head);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.48, 1.48, 0);
  const lShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.26), darkIronMat);
  const lBone = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.78, 6), boneMat);
  lBone.position.y = -0.36;
  const buckler = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.06, 10), darkIronMat);
  buckler.rotation.z = Math.PI / 2;
  buckler.position.set(-0.1, -0.66, 0.08);
  leftArmPivot.add(lShoulder, lBone, buckler);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.48, 1.48, 0);
  const rShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.26), darkIronMat);
  const rBone = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.78, 6), boneMat);
  rBone.position.y = -0.36;

  const sword = new THREE.Group();
  sword.position.set(0, -0.72, 0.12);
  sword.rotation.x = Math.PI / 2.2;

  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.34, 6), necromancyClothMat);
  const crossguard = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.09), hiltMat);
  crossguard.position.y = 0.18;
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.15, 0.03), swordBladeMat);
  blade.position.y = 0.78;
  const bladeTip = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.24, 4), swordBladeMat);
  bladeTip.rotation.y = Math.PI / 4;
  bladeTip.scale.set(1, 1, 0.38);
  bladeTip.position.y = 1.47;
  sword.add(grip, crossguard, blade, bladeTip);

  rightArmPivot.add(rShoulder, rBone, sword);
  group.add(rightArmPivot);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.2, 0.68, 0);
  const lLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 6), boneMat);
  lLeg.position.y = -0.34;
  leftLegPivot.add(lLeg);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.2, 0.68, 0);
  const rLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.7, 6), boneMat);
  rLeg.position.y = -0.34;
  rightLegPivot.add(rLeg);
  group.add(leftLegPivot, rightLegPivot);

  const hpBar = createMonsterHpBar(2.48, 0xa855f7);
  group.add(hpBar.barGroup);

  return {
    group,
    subtype: 'skeleton_swordsman',
    scaleMult: 1.0,
    hp: 25,
    speed: 10.2,
    detectRange: Infinity,
    attackRange: 3.4,
    keepDistance: 0,
    attackDuration: 0.62,
    attackCooldownTime: 1.1,
    parts: {
      body,
      head,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      sword,
      hpBarGroup: hpBar.barGroup,
      hpBarFill: hpBar.fill
    }
  };
}

// ==========================================
// 4. 菁英一：熔岩狂戰哥布林領主（HP: 160，走路速度 1.5x = 13.2）
// ==========================================
function createBerserkGoblin() {
  const tex = getProceduralTextures();
  const group = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: 0x355e2b, roughness: 0.68 });
  const magmaArmorMat = new THREE.MeshStandardMaterial({
    map: tex.armorMap,
    emissiveMap: tex.magmaEmissiveMap,
    emissive: 0xff4500,
    emissiveIntensity: 1.35,
    metalness: 0.82,
    roughness: 0.28
  });
  const trimSteelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.92, roughness: 0.2 });
  const goldTrimMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.85, roughness: 0.25 });
  const crimsonClothMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.88, side: THREE.DoubleSide });
  const magmaGlowMat = new THREE.MeshStandardMaterial({ color: 0xff5500, emissive: 0xff2200, emissiveIntensity: 1.75 });
  const ivoryMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.4 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x3f1d0b, roughness: 0.9 });

  const body = new THREE.Group();
  body.position.set(0, 1.22, 0);
  body.rotation.x = 0.14;

  const torsoMain = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.54, 1.12, 8), magmaArmorMat);
  torsoMain.scale.set(1.18, 1.0, 0.78);
  torsoMain.castShadow = true;
  body.add(torsoMain);

  for (let s = -1; s <= 1; s += 2) {
    const pecPlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.24), trimSteelMat);
    pecPlate.position.set(s * 0.26, 0.16, 0.36);
    pecPlate.rotation.y = s * 0.18;
    body.add(pecPlate);
  }
  const gorget = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.08, 6, 12, Math.PI * 1.2), goldTrimMat);
  gorget.rotation.x = Math.PI / 2;
  gorget.rotation.z = -Math.PI * 0.1;
  gorget.position.set(0, 0.5, 0.06);
  body.add(gorget);

  const magmaCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), magmaGlowMat);
  magmaCore.position.set(0, 0.15, 0.48);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.64, 0.68, 0.24, 8), trimSteelMat);
  belt.scale.set(1.15, 1.0, 0.8);
  belt.position.set(0, -0.44, 0);
  const skullBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.28, 0.16), goldTrimMat);
  skullBuckle.position.set(0, -0.44, 0.45);
  body.add(magmaCore, belt, skullBuckle);

  const capeStrips = [];
  for (let c = 0; c < 4; c++) {
    const stripW = 0.28;
    const stripH = 1.45 + (c % 2) * 0.18;
    const stripGeo = new THREE.PlaneGeometry(stripW, stripH, 1, 4);
    stripGeo.translate(0, -stripH * 0.5, 0);
    const strip = new THREE.Mesh(stripGeo, crimsonClothMat);
    strip.position.set((c - 1.5) * 0.29, 0.46, -0.42);
    strip.rotation.x = 0.24;
    body.add(strip);
    capeStrips.push(strip);
  }

  for (let s = -1; s <= 1; s += 2) {
    const spike1 = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.62, 6), trimSteelMat);
    spike1.position.set(s * 0.42, 0.54, -0.32);
    spike1.rotation.set(-0.5, 0, -s * 0.28);
    const spike2 = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.45, 6), goldTrimMat);
    spike2.position.set(s * 0.34, 0.2, -0.42);
    spike2.rotation.set(-0.7, 0, -s * 0.2);
    body.add(spike1, spike2);
  }
  group.add(body);

  const head = new THREE.Group();
  head.position.set(0, 1.98, 0.16);

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.34, 0.64), skinMat);
  jaw.position.y = -0.16;
  const chin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.24), skinMat);
  chin.position.set(0, -0.24, 0.32);

  for (let s = -1; s <= 1; s += 2) {
    const tusk = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.28, 6), ivoryMat);
    tusk.position.set(s * 0.2, -0.1, 0.38);
    tusk.rotation.set(0.35, 0, -s * 0.22);
    head.add(tusk);

    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.52, 5), skinMat);
    ear.position.set(s * 0.48, 0.02, -0.02);
    ear.rotation.z = -s * 1.1;
    head.add(ear);
  }
  const noseRing = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 6, 12), goldTrimMat);
  noseRing.position.set(0, -0.05, 0.42);
  head.add(noseRing);

  const helmDome = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.65), magmaArmorMat);
  helmDome.position.y = 0.06;
  const browGuard = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.22), trimSteelMat);
  browGuard.position.set(0, 0.12, 0.36);
  const helmCrest = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.82), crimsonClothMat);
  helmCrest.position.set(0, 0.48, -0.04);
  const visorSlit = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.09, 0.14), magmaGlowMat);
  visorSlit.position.set(0, 0.03, 0.4);
  head.add(jaw, chin, helmDome, browGuard, helmCrest, visorSlit);

  for (let s = -1; s <= 1; s += 2) {
    const hornRoot = new THREE.Group();
    hornRoot.position.set(s * 0.38, 0.32, 0.04);
    hornRoot.rotation.z = -s * 0.65;

    const seg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.32, 7), trimSteelMat);
    seg1.position.y = 0.16;
    const seg2Group = new THREE.Group();
    seg2Group.position.y = 0.32;
    seg2Group.rotation.z = s * 0.45;
    seg2Group.rotation.x = 0.32;
    const seg2 = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.3, 7), trimSteelMat);
    seg2.position.y = 0.15;
    const seg3 = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.32, 7), goldTrimMat);
    seg3.position.set(0, 0.44, 0.06);
    seg3.rotation.x = 0.35;

    seg2Group.add(seg2, seg3);
    hornRoot.add(seg1, seg2Group);
    head.add(hornRoot);
  }
  group.add(head);

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.84, 1.62, 0.05);

  for (let tier = 0; tier < 3; tier++) {
    const plate = new THREE.Mesh(
      new THREE.SphereGeometry(0.42 - tier * 0.04, 10, 8, 0, Math.PI * 1.4, 0, Math.PI * 0.55),
      tier === 0 ? magmaArmorMat : trimSteelMat
    );
    plate.position.set(-tier * 0.06, -tier * 0.14, 0);
    plate.rotation.z = 0.45 + tier * 0.15;
    leftArmPivot.add(plate);
  }
  const lPauldronSpike = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.48, 6), goldTrimMat);
  lPauldronSpike.position.set(-0.26, 0.38, 0);
  lPauldronSpike.rotation.z = 0.55;
  const lArm = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.16, 0.85, 8), skinMat);
  lArm.position.y = -0.44;
  const lGauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.44, 8), magmaArmorMat);
  lGauntlet.position.y = -0.72;

  const shield = new THREE.Group();
  shield.position.set(-0.28, -0.58, 0.32);
  shield.rotation.y = 0.42;
  const shieldCurve = new THREE.Mesh(
    new THREE.CylinderGeometry(0.85, 0.85, 1.48, 12, 1, false, -0.65, 1.3),
    magmaArmorMat
  );
  shieldCurve.rotation.y = -Math.PI / 2;
  shieldCurve.position.x = 0.65;
  const shieldBoss = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.42, 8), magmaGlowMat);
  shieldBoss.rotation.z = Math.PI / 2;
  shieldBoss.position.x = -0.26;
  const shieldCrown = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.045, 6, 12), goldTrimMat);
  shieldCrown.rotation.y = Math.PI / 2;
  shieldCrown.position.x = -0.18;
  shield.add(shieldCurve, shieldBoss, shieldCrown);

  leftArmPivot.add(lPauldronSpike, lArm, lGauntlet, shield);
  group.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.84, 1.62, 0.05);

  for (let tier = 0; tier < 3; tier++) {
    const plate = new THREE.Mesh(
      new THREE.SphereGeometry(0.42 - tier * 0.04, 10, 8, 0, Math.PI * 1.4, 0, Math.PI * 0.55),
      tier === 0 ? magmaArmorMat : trimSteelMat
    );
    plate.position.set(tier * 0.06, -tier * 0.14, 0);
    plate.rotation.y = Math.PI;
    plate.rotation.z = -0.45 - tier * 0.15;
    rightArmPivot.add(plate);
  }
  const rPauldronSpike = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.48, 6), goldTrimMat);
  rPauldronSpike.position.set(0.26, 0.38, 0);
  rPauldronSpike.rotation.z = -0.55;
  const rArm = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.16, 0.85, 8), skinMat);
  rArm.position.y = -0.44;
  const rGauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.44, 8), magmaArmorMat);
  rGauntlet.position.y = -0.72;

  const axe = new THREE.Group();
  axe.position.set(0, -0.82, 0.28);
  axe.rotation.x = Math.PI / 2.2;

  const axeShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 2.45, 8), gripMat);
  axeShaft.position.y = 0.5;
  const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), goldTrimMat);
  pommel.position.y = -0.74;
  const axeCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.34, 8), goldTrimMat);
  axeCollar.position.y = 1.32;

  for (let s = -1; s <= 1; s += 2) {
    const bladeBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.68, 0.08, 12, 1, false, 0.45, 2.24),
      magmaArmorMat
    );
    bladeBody.rotation.x = Math.PI / 2;
    bladeBody.rotation.y = s === 1 ? 0 : Math.PI;
    bladeBody.position.set(s * 0.12, 1.32, 0);

    const moltenEdge = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.042, 6, 14, 2.24),
      magmaGlowMat
    );
    moltenEdge.rotation.z = s === 1 ? -1.12 : Math.PI - 1.12;
    moltenEdge.position.set(s * 0.12, 1.32, 0);
    axe.add(bladeBody, moltenEdge);
  }
  const topSpike = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.52, 6), trimSteelMat);
  topSpike.position.y = 1.78;
  axe.add(axeShaft, pommel, axeCollar, topSpike);

  rightArmPivot.add(rPauldronSpike, rArm, rGauntlet, axe);
  group.add(rightArmPivot);

  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.36, 0.72, 0);
  const lThigh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.72, 8), magmaArmorMat);
  lThigh.position.y = -0.36;
  const lKnee = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), goldTrimMat);
  lKnee.position.set(0, -0.34, 0.18);
  leftLegPivot.add(lThigh, lKnee);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.36, 0.72, 0);
  const rThigh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.72, 8), magmaArmorMat);
  rThigh.position.y = -0.36;
  const rKnee = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), goldTrimMat);
  rKnee.position.set(0, -0.34, 0.18);
  rightLegPivot.add(rThigh, rKnee);
  group.add(leftLegPivot, rightLegPivot);

  const chargeVfx = new THREE.Group();
  chargeVfx.visible = false;
  chargeVfx.userData.noHitFlash = true;

  const ringGeo = new THREE.RingGeometry(1.1, 1.58, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff2244,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const chargeRing = new THREE.Mesh(ringGeo, ringMat);
  chargeRing.position.y = 0.1;

  const laneGeo = new THREE.PlaneGeometry(2.8, 10.5);
  laneGeo.rotateX(-Math.PI / 2);
  laneGeo.translate(0, 0.08, 5.6);
  const laneMat = new THREE.MeshBasicMaterial({
    map: tex.laneMap,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const chargeLane = new THREE.Mesh(laneGeo, laneMat);
  chargeVfx.add(chargeRing, chargeLane);
  group.add(chargeVfx);

  const leapTargetVfx = new THREE.Group();
  leapTargetVfx.visible = false;
  leapTargetVfx.userData._isLoloManaged = true;
  leapTargetVfx.userData.noHitFlash = true;

  const outerDropGeo = new THREE.RingGeometry(2.5, 3.1, 32);
  outerDropGeo.rotateX(-Math.PI / 2);
  const outerDropMat = new THREE.MeshBasicMaterial({
    color: 0xff3300,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const outerDropRing = new THREE.Mesh(outerDropGeo, outerDropMat);
  outerDropRing.position.y = 0.12;

  const innerDropGeo = new THREE.CircleGeometry(2.4, 24);
  innerDropGeo.rotateX(-Math.PI / 2);
  const innerDropMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const innerDropDisc = new THREE.Mesh(innerDropGeo, innerDropMat);
  innerDropDisc.position.y = 0.1;
  leapTargetVfx.add(outerDropRing, innerDropDisc);

  const enrageAuraGeo = new THREE.RingGeometry(1.45, 2.05, 32);
  enrageAuraGeo.rotateX(-Math.PI / 2);
  const enrageAuraMat = new THREE.MeshBasicMaterial({
    color: 0xff2200,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const enrageAura = new THREE.Mesh(enrageAuraGeo, enrageAuraMat);
  enrageAura.position.y = 0.11;
  enrageAura.visible = false;
  enrageAura.userData.noHitFlash = true;
  group.add(enrageAura);

  const hpBar = createEliteHpBar(3.15, 0xef4444);
  group.add(hpBar.barGroup);

  return {
    group,
    subtype: 'berserk_goblin',
    scaleMult: 1.55,
    hp: 160,
    speed: 13.2,
    detectRange: Infinity,
    attackRange: 6.8,
    keepDistance: 0,
    attackDuration: 1.25,
    attackCooldownTime: 1.45,
    parts: {
      body,
      head,
      capeStrips,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      chargeVfx,
      chargeRing,
      leapTargetVfx,
      innerDropDisc,
      enrageAura,
      magmaArmorMat,
      magmaGlowMat,
      hpBarGroup: hpBar.barGroup,
      hpBarFill: hpBar.fill
    }
  };
}

// ==========================================
// 5. 菁英二：死靈法師（HP: 85，走路速度 1.5x = 8.7）
// ==========================================
function createNecromancer() {
  const tex = getProceduralTextures();
  const group = new THREE.Group();

  const runeRobeMat = new THREE.MeshStandardMaterial({
    map: tex.robeMap,
    roughness: 0.8,
    side: THREE.DoubleSide
  });
  const trimGoldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, metalness: 0.85, roughness: 0.25 });
  const arcaneTrimMat = new THREE.MeshStandardMaterial({ color: 0xa855f7, emissive: 0x6b21a8, emissiveIntensity: 0.8 });
  const boneMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.5 });
  const soulCoreMat = new THREE.MeshBasicMaterial({ color: 0xf5d0fe });
  const crystalMat = new THREE.MeshStandardMaterial({ color: 0xd8b4fe, emissive: 0xa855f7, emissiveIntensity: 1.35 });
  const staffCurveMat = new THREE.MeshStandardMaterial({ color: 0x1e1b4b, metalness: 0.65, roughness: 0.3 });

  const auraGeo = new THREE.PlaneGeometry(3.1, 3.1);
  auraGeo.rotateX(-Math.PI / 2);
  const auraMat = new THREE.MeshBasicMaterial({
    map: tex.sigilMap,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const groundAura = new THREE.Mesh(auraGeo, auraMat);
  groundAura.position.y = 0.09;
  groundAura.userData.noHitFlash = true;
  group.add(groundAura);

  const floatBody = new THREE.Group();
  floatBody.position.y = 0.5;
  group.add(floatBody);

  const robeStrips = [];
  for (let s = 0; s < 6; s++) {
    const ang = (s * Math.PI * 2) / 6;
    const stripGeo = new THREE.PlaneGeometry(0.56, 1.38, 1, 4);
    stripGeo.translate(0, -0.69, 0);
    const strip = new THREE.Mesh(stripGeo, runeRobeMat);
    strip.position.set(Math.cos(ang) * 0.42, 1.28, Math.sin(ang) * 0.42);
    strip.rotation.y = -ang + Math.PI / 2;
    strip.rotation.x = -0.22;
    floatBody.add(strip);
    robeStrips.push({ mesh: strip, baseAng: ang, idx: s });
  }

  for (let v = 0; v < 4; v++) {
    const vert = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.14, 6), boneMat);
    vert.position.set(0, 0.75 + v * 0.18, -0.05);
    floatBody.add(vert);
  }

  const chest = new THREE.Group();
  chest.position.y = 1.54;
  const soulCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), soulCoreMat);
  const soulRing = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.025, 6, 14), arcaneTrimMat);
  chest.add(soulCore, soulRing);

  for (let r = 0; r < 3; r++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.31 - r * 0.035, 0.035, 6, 12, Math.PI * 1.45), boneMat);
    rib.rotation.x = Math.PI / 2;
    rib.rotation.z = -Math.PI * 0.22;
    rib.position.y = 0.18 - r * 0.17;
    chest.add(rib);
  }

  const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.46, 0.38, 10), runeRobeMat);
  mantle.position.y = 0.24;
  const mantleTrim = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 6, 16), trimGoldMat);
  mantleTrim.rotation.x = Math.PI / 2;
  mantleTrim.position.y = 0.42;
  chest.add(mantle, mantleTrim);

  for (let s = -1; s <= 1; s += 2) {
    const boneWing = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.68, 6), boneMat);
    boneWing.position.set(s * 0.62, 0.48, -0.05);
    boneWing.rotation.z = -s * 0.62;
    const goldTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), trimGoldMat);
    goldTip.position.set(s * 0.82, 0.74, -0.05);
    chest.add(boneWing, goldTip);
  }
  floatBody.add(chest);

  const head = new THREE.Group();
  head.position.set(0, 2.15, 0.04);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), boneMat);
  cranium.scale.set(0.95, 1.1, 1.05);
  cranium.position.y = 0.08;
  const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.42), boneMat);
  cheek.position.set(0, -0.04, 0.06);

  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, -0.1, 0.02);
  const jawMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.36), boneMat);
  jawMesh.position.set(0, -0.06, 0.08);
  jawPivot.add(jawMesh);

  for (let s = -1; s <= 1; s += 2) {
    const eyeFlame = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), soulCoreMat);
    eyeFlame.position.set(s * 0.11, 0.03, 0.25);
    head.add(eyeFlame);
  }

  const hood = new THREE.Mesh(new THREE.ConeGeometry(0.56, 0.85, 10), runeRobeMat);
  hood.position.set(0, 0.24, -0.08);
  hood.rotation.x = -0.12;

  const crownGroup = new THREE.Group();
  crownGroup.position.set(0, 0.56, 0);
  const crownBase = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 6, 12), trimGoldMat);
  crownBase.rotation.x = Math.PI / 2;
  crownGroup.add(crownBase);
  for (let p = 0; p < 5; p++) {
    const a = (p * Math.PI * 2) / 5;
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.24, 5), trimGoldMat);
    spire.position.set(Math.cos(a) * 0.32, 0.12, Math.sin(a) * 0.32);
    crownGroup.add(spire);
  }
  head.add(cranium, cheek, jawPivot, hood, crownGroup);
  floatBody.add(head);

  function createSkeletalClaw(sideSign) {
    const hand = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.1), boneMat);
    hand.add(palm);
    for (let f = 0; f < 4; f++) {
      const finger = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.22, 4), boneMat);
      finger.position.set((f - 1.5) * 0.038, -0.16, 0.02);
      finger.rotation.x = 0.35;
      hand.add(finger);
    }
    const thumb = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.16, 4), boneMat);
    thumb.position.set(-sideSign * 0.1, -0.06, 0.04);
    thumb.rotation.z = sideSign * 0.6;
    hand.add(thumb);
    return hand;
  }

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.62, 1.72, 0.05);
  const lSleeve = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.82, 8), runeRobeMat);
  lSleeve.position.y = -0.36;
  const lClaw = createSkeletalClaw(-1);
  lClaw.position.y = -0.78;
  const palmOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), soulCoreMat);
  palmOrb.position.set(0, -0.88, 0.12);
  leftArmPivot.add(lSleeve, lClaw, palmOrb);
  floatBody.add(leftArmPivot);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.62, 1.72, 0.05);
  const rSleeve = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.82, 8), runeRobeMat);
  rSleeve.position.y = -0.36;
  const rClaw = createSkeletalClaw(1);
  rClaw.position.y = -0.78;

  const staff = new THREE.Group();
  staff.position.set(0, -0.74, 0.22);

  const staffCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.75, 0),
    new THREE.Vector3(0.06, 0.1, 0.05),
    new THREE.Vector3(-0.08, 1.0, -0.04),
    new THREE.Vector3(0.04, 1.65, 0.04),
    new THREE.Vector3(0, 1.95, 0)
  ]);
  const staffPole = new THREE.Mesh(new THREE.TubeGeometry(staffCurve, 16, 0.05, 7, false), staffCurveMat);

  const gyroOuter = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.035, 6, 18), trimGoldMat);
  gyroOuter.position.y = 2.08;
  const gyroInner = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.03, 6, 16), arcaneTrimMat);
  gyroInner.position.y = 2.08;
  const staffTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.18, 0), soulCoreMat);
  staffTip.position.y = 2.08;

  const castSigil = new THREE.Mesh(
    new THREE.PlaneGeometry(1.65, 1.65),
    new THREE.MeshBasicMaterial({
      map: tex.sigilMap,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  castSigil.position.set(0, 2.08, 0.16);
  castSigil.visible = false;
  castSigil.userData.noHitFlash = true;

  const chargeOrb = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 12, 12),
    new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  chargeOrb.position.set(0, 2.08, 0.16);
  chargeOrb.visible = false;
  chargeOrb.userData.noHitFlash = true;

  staff.add(staffPole, gyroOuter, gyroInner, staffTip, castSigil, chargeOrb);
  rightArmPivot.add(rSleeve, rClaw, staff);
  floatBody.add(rightArmPivot);

  const orbitGroup = new THREE.Group();
  orbitGroup.position.y = 1.62;
  for (let c = 0; c < 4; c++) {
    const ang = (c * Math.PI * 2) / 4;
    const shardUnit = new THREE.Group();
    shardUnit.position.set(Math.cos(ang) * 1.28, (c % 2 === 0 ? 0.14 : -0.14), Math.sin(ang) * 1.28);
    const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.17, 0), crystalMat);
    shard.scale.set(0.65, 1.7, 0.65);
    const shardHalo = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.02, 5, 12), trimGoldMat);
    shardHalo.rotation.x = Math.PI / 2;
    shardUnit.add(shard, shardHalo);
    orbitGroup.add(shardUnit);
  }
  floatBody.add(orbitGroup);

  const hpBar = createEliteHpBar(3.48, 0xc084fc);
  group.add(hpBar.barGroup);

  return {
    group,
    subtype: 'necromancer',
    scaleMult: 1.35,
    hp: 85,
    speed: 8.7,
    detectRange: Infinity,
    attackRange: 26,
    keepDistance: 13.5,
    attackDuration: 1.65,
    attackCooldownTime: 2.1,
    parts: {
      floatBody,
      groundAura,
      robeStrips,
      orbitGroup,
      soulCore,
      soulRing,
      crownGroup,
      jawPivot,
      head,
      leftArmPivot,
      rightArmPivot,
      gyroOuter,
      gyroInner,
      staffTip,
      castSigil,
      chargeOrb,
      hpBarGroup: hpBar.barGroup,
      hpBarFill: hpBar.fill
    }
  };
}

// ==========================================
// 動畫與菁英技能控制
// ==========================================
function resetBowString(parts) {
  if (!parts.upperString || !parts.lowerString) return;
  parts.upperString.position.set(0, 0.36, -0.28);
  parts.upperString.rotation.x = 0;
  parts.upperString.scale.y = 1;
  parts.lowerString.position.set(0, -0.36, -0.28);
  parts.lowerString.rotation.x = 0;
  parts.lowerString.scale.y = 1;
}

function setBowStringDraw(parts, drawBack) {
  if (!parts.upperString || !parts.lowerString) return;
  const tipZ = -0.28;
  const nockZ = tipZ - drawBack;
  const midZ = (tipZ + nockZ) * 0.5;
  const halfSpanY = 0.72;
  const len = Math.hypot(halfSpanY, drawBack);
  const tilt = Math.atan2(drawBack, halfSpanY);

  parts.upperString.position.set(0, halfSpanY * 0.5, midZ);
  parts.upperString.rotation.x = tilt;
  parts.upperString.scale.y = len / halfSpanY;

  parts.lowerString.position.set(0, -halfSpanY * 0.5, midZ);
  parts.lowerString.rotation.x = -tilt;
  parts.lowerString.scale.y = len / halfSpanY;
}

function animateAttack(scene, m, player, data, p, dt) {
  const { subtype, parts } = data;
  if (subtype === 'goblin' || subtype === 'skeleton_swordsman') {
    if (p < 0.4) {
      const t = p / 0.4;
      parts.rightArmPivot.rotation.x = -2.4 * t;
      parts.body.rotation.x = 0.15 - 0.3 * t;
    } else if (p < 0.7) {
      if (p >= 0.52 && !data.hasShot) {
        data.hasShot = true;
        playMinionMeleeAttackSound(subtype);
        const dx = player.position.x - m.position.x;
        const dz = player.position.z - m.position.z;
        const hitDist = Math.hypot(dx, dz);
        const hitDy = Math.abs(player.position.y - m.position.y);
        if (hitDist <= data.attackRange + 0.6 && hitDy < 2.5) {
          const fwdX = Math.sin(m.rotation.y);
          const fwdZ = Math.cos(m.rotation.y);
          const dot = hitDist > 0.001 ? (dx * fwdX + dz * fwdZ) / hitDist : 1;
          if (dot > 0.2) {
            const dmg = subtype === 'skeleton_swordsman'
              ? ENEMY_DAMAGE.skeleton_swordsman
              : ENEMY_DAMAGE.goblin;
            damagePlayerFromProjectile(dmg);
          }
        }
      }
      const t = (p - 0.4) / 0.3;
      parts.rightArmPivot.rotation.x = -2.4 + 3.6 * t;
      parts.body.rotation.x = -0.15 + 0.55 * t;
    } else {
      const t = (p - 0.7) / 0.3;
      parts.rightArmPivot.rotation.x = 1.2 * (1 - t);
      parts.body.rotation.x = 0.4 - 0.25 * t;
    }
  } else if (subtype === 'berserk_goblin') {
    if (data.attackMode === 'leap_slam') {
      if (p < 0.32) {
        const t = p / 0.32;
        parts.chargeVfx.visible = false;
        if (parts.leapTargetVfx) {
          if (!parts.leapTargetVfx.parent) scene.add(parts.leapTargetVfx);
          parts.leapTargetVfx.visible = true;
          if (t < 0.75) {
            data.leapEndPos.set(player.position.x, player.position.y, player.position.z);
          }
          parts.leapTargetVfx.position.set(data.leapEndPos.x, player.position.y, data.leapEndPos.z);
          parts.leapTargetVfx.rotation.y += dt * 4.5;
          if (parts.innerDropDisc) parts.innerDropDisc.scale.setScalar(0.3 + t * 0.75);
        }
        data.leapStartPos.set(m.position.x, player.position.y, m.position.z);
        m.rotation.y = Math.atan2(data.leapEndPos.x - m.position.x, data.leapEndPos.z - m.position.z);
        parts.body.rotation.x = 0.48 * t;
        parts.rightArmPivot.rotation.x = -2.75 * t;
        parts.leftArmPivot.rotation.x = -1.1 * t;
      } else if (p < 0.76) {
        const jumpT = (p - 0.32) / 0.44;
        const nx = data.leapStartPos.x + (data.leapEndPos.x - data.leapStartPos.x) * jumpT;
        const nz = data.leapStartPos.z + (data.leapEndPos.z - data.leapStartPos.z) * jumpT;
        const arcY = player.position.y + Math.sin(jumpT * Math.PI) * 8.2;

        m.position.set(nx, arcY, nz);
        m.rotation.y = Math.atan2(data.leapEndPos.x - data.leapStartPos.x, data.leapEndPos.z - data.leapStartPos.z);

        parts.body.rotation.x = -0.35 + jumpT * 1.05;
        parts.rightArmPivot.rotation.x = -2.85 + jumpT * 1.4;
        parts.leftArmPivot.rotation.x = -1.3;
        parts.leftLegPivot.rotation.x = -0.55;
        parts.rightLegPivot.rotation.x = 0.45;
      } else {
        if (parts.leapTargetVfx) parts.leapTargetVfx.visible = false;
        m.position.set(data.leapEndPos.x, player.position.y, data.leapEndPos.z);

        if (!data.hasShot) {
          data.hasShot = true;
          playEliteLeapSlamSound();
          spawnShockwaveVfx(scene, m.position, 0xff4500, data.isEnraged ? 8.8 : 7.2);
          spawnMagmaRadialSparks(scene, m.position, data.isEnraged ? 12 : 8);

          const slamRadius = data.isEnraged ? 6.2 : 5.0;
          const slamDist = Math.hypot(player.position.x - m.position.x, player.position.z - m.position.z);
          const slamDy = Math.abs(player.position.y - m.position.y);
          if (slamDist <= slamRadius && slamDy < 2.8) {
            const dmg = Math.round(ENEMY_DAMAGE.berserk_leap_slam * (data.isEnraged ? 1.25 : 1));
            damagePlayerFromProjectile(dmg);
          }
        }

        const recT = (p - 0.76) / 0.24;
        parts.body.rotation.x = 0.7 * (1 - recT) + 0.14 * recT;
        parts.rightArmPivot.rotation.x = 1.45 * (1 - recT);
        parts.leftArmPivot.rotation.x = -1.1 * (1 - recT);
        parts.leftLegPivot.rotation.x *= 0.8;
        parts.rightLegPivot.rotation.x *= 0.8;
      }
    } else {
      // 技能一：熔岩裂地重劈 + 扇形熔岩震盪波
      if (p < 0.46) {
        const t = p / 0.46;
        parts.chargeVfx.visible = true;
        parts.chargeRing.scale.setScalar(0.65 + t * 0.95);
        parts.body.rotation.x = -0.28 * t;
        parts.leftArmPivot.rotation.x = -0.95 * t;
        parts.rightArmPivot.rotation.x = -2.75 * t;

        if (t < 0.78) {
          const baseYaw = Math.atan2(_toPlayer.x, _toPlayer.z);
          m.rotation.y = baseYaw;
          const effectiveYaw = baseYaw + (data.deformYawOffset || 0);
          data.dashDirX = Math.sin(effectiveYaw);
          data.dashDirZ = Math.cos(effectiveYaw);
        }
      } else {
        parts.chargeVfx.visible = false;
        const slamT = (p - 0.46) / 0.54;

        if (slamT < 0.28) {
          const lungeSpeed = data.slowTimer > 0 ? 12 : (data.isEnraged ? 24 : 20);
          m.position.x += data.dashDirX * lungeSpeed * dt;
          m.position.z += data.dashDirZ * lungeSpeed * dt;
        }

        if (slamT >= 0.24 && !data.hasShot) {
          data.hasShot = true;
          playEliteCleaveSound();
          spawnShockwaveVfx(scene, m.position, 0xff2200, 5.8);

          const dx = player.position.x - m.position.x;
          const dz = player.position.z - m.position.z;
          const cleaveDist = Math.hypot(dx, dz);
          const cleaveDy = Math.abs(player.position.y - m.position.y);
          if (cleaveDist <= 6.5 && cleaveDy < 2.8) {
            const dot = cleaveDist > 0.001 ? (dx * data.dashDirX + dz * data.dashDirZ) / cleaveDist : 1;
            if (dot > 0.15) {
              const cleaveDmg = Math.round(ENEMY_DAMAGE.berserk_cleave * (data.isEnraged ? 1.25 : 1));
              damagePlayerFromProjectile(cleaveDmg);
            }
          }

          const baseAng = Math.atan2(data.dashDirX, data.dashDirZ);
          const waveAngles = data.isEnraged
            ? [-0.46, -0.23, 0, 0.23, 0.46]
            : [-0.28, 0, 0.28];
          const waveSpeed = data.isEnraged ? 30 : 25;
          const waveDmg = Math.round(ENEMY_DAMAGE.magma_wave * (data.isEnraged ? 1.25 : 1));

          waveAngles.forEach((offsetAng) => {
            const ang = baseAng + offsetAng;
            spawnMagmaWave(scene, m.position, Math.sin(ang), Math.cos(ang), waveSpeed, waveDmg);
          });
        }

        if (slamT < 0.35) {
          const t = slamT / 0.35;
          parts.rightArmPivot.rotation.x = -2.75 + 4.15 * t;
          parts.body.rotation.x = -0.28 + 0.85 * t;
        } else {
          const t = (slamT - 0.35) / 0.65;
          parts.rightArmPivot.rotation.x = 1.4 * (1 - t);
          parts.leftArmPivot.rotation.x = -0.95 * (1 - t);
          parts.body.rotation.x = 0.57 * (1 - t) + 0.14 * t;
        }
      }
    }
  } else if (subtype === 'slime') {
    if (p < 0.35) {
      const t = p / 0.35;
      parts.visual.scale.set(1 + 0.35 * t, 1 - 0.45 * t, 1 + 0.35 * t);
      parts.visual.position.set(0, 0, 0);
    } else if (p < 0.75) {
      if (p >= 0.55 && !data.hasShot) {
        data.hasShot = true;
        playSlimeAttackSound();
        const hitDist = Math.hypot(player.position.x - m.position.x, player.position.z - m.position.z);
        const hitDy = Math.abs(player.position.y - m.position.y);
        if (hitDist <= data.attackRange + 0.4 && hitDy < 2.2) {
          damagePlayerFromProjectile(ENEMY_DAMAGE.slime);
        }
      }
      const t = (p - 0.35) / 0.4;
      const arc = Math.sin(t * Math.PI);
      parts.visual.scale.set(0.82, 1.35, 1.25);
      parts.visual.position.set(0, arc * 1.4, arc * 1.3);
    } else {
      const t = (p - 0.75) / 0.25;
      parts.visual.scale.set(1.2 - 0.2 * t, 0.8 + 0.2 * t, 1.2 - 0.2 * t);
      parts.visual.position.set(0, 0, 0);
    }
  } else if (subtype === 'skeleton') {
    if (p < 0.65) {
      const t = p / 0.65;
      const raise = Math.min(t * 2, 1);
      parts.leftArmPivot.rotation.x = (-Math.PI / 2) * raise;
      parts.bow.rotation.x = (Math.PI / 2) * raise;
      parts.rightArmPivot.rotation.x = -1.35 * t;
      parts.rightArmPivot.rotation.y = 0.55 * t;
      setBowStringDraw(parts, 0.34 * t);
      parts.nockedArrow.visible = true;
      parts.nockedArrow.position.z = 0.28 - 0.34 * t;
    } else {
      if (!data.hasShot) {
        data.hasShot = true;
        parts.nockedArrow.visible = false;
        resetBowString(parts);
        playSkeletonArrowSound();
        shootSkeletonArrow(scene, m, player);
      }
      const t = (p - 0.65) / 0.35;
      parts.leftArmPivot.rotation.x = (-Math.PI / 2) * (1 - t);
      parts.bow.rotation.x = (Math.PI / 2) * (1 - t);
      parts.rightArmPivot.rotation.x = -1.35 * (1 - t);
      parts.rightArmPivot.rotation.y = 0.55 * (1 - t);
    }
  } else if (subtype === 'necromancer') {
    if (p < 0.72) {
      const t = p / 0.72;
      parts.rightArmPivot.rotation.x = -1.78 * Math.min(t * 1.6, 1);
      parts.leftArmPivot.rotation.x = -1.25 * Math.min(t * 1.6, 1);
      parts.jawPivot.rotation.x = 0.42 * Math.sin(t * Math.PI);
      parts.castSigil.visible = true;
      parts.castSigil.rotation.z += dt * 5.5;
      parts.castSigil.scale.setScalar(0.55 + t * 1.15);
      parts.chargeOrb.visible = true;
      parts.chargeOrb.scale.setScalar(0.3 + t * 1.45);
      parts.gyroOuter.rotation.y += dt * 7.0;
      parts.gyroInner.rotation.x += dt * 9.0;
      parts.orbitGroup.rotation.y += dt * 6.5;
    } else {
      if (!data.hasShot) {
        data.hasShot = true;
        parts.castSigil.visible = false;
        parts.chargeOrb.visible = false;
        parts.jawPivot.rotation.x = 0;
        playEliteNecroCastSound();
        shootNecromancerVolley(scene, m, player);
      }
      const t = (p - 0.72) / 0.28;
      parts.rightArmPivot.rotation.x = -1.78 * (1 - t);
      parts.leftArmPivot.rotation.x = -1.25 * (1 - t);
    }
  }
}

function animateMove(data, isMoving, elapsed, idx, strafeTilt = 0) {
  const { subtype, parts } = data;
  if (subtype === 'slime') {
    parts.core.rotation.y = elapsed * 2 + idx;
    if (isMoving) {
      const hop = Math.abs(Math.sin(elapsed * 9.5 + idx));
      parts.visual.position.set(0, hop * 0.55, 0);
      parts.visual.scale.set(1 + (1 - hop) * 0.16, 0.85 + hop * 0.3, 1 + (1 - hop) * 0.16);
    } else {
      const breath = Math.sin(elapsed * 3 + idx) * 0.06;
      parts.visual.position.set(0, 0, 0);
      parts.visual.scale.set(1 + breath, 1 - breath, 1 + breath);
    }
    return;
  }

  if (subtype === 'necromancer') {
    parts.floatBody.position.y = 0.52 + Math.sin(elapsed * 3.1 + idx) * 0.2;
    parts.floatBody.rotation.z += (strafeTilt - parts.floatBody.rotation.z) * 0.15;
    parts.floatBody.rotation.x = isMoving ? 0.18 : 0.02;
    parts.groundAura.rotation.z = elapsed * 1.1;
    parts.orbitGroup.rotation.y = elapsed * 2.2 + idx;
    parts.soulCore.rotation.y = elapsed * 3.2;
    parts.soulRing.rotation.x = elapsed * 2.6;
    parts.crownGroup.rotation.y = -elapsed * 1.5;
    parts.gyroOuter.rotation.y = elapsed * 2.0;
    parts.gyroInner.rotation.x = -elapsed * 2.4;
    parts.jawPivot.rotation.x = 0;

    if (parts.robeStrips) {
      parts.robeStrips.forEach((s) => {
        s.mesh.rotation.x = (isMoving ? -0.38 : -0.22) + Math.sin(elapsed * 4.2 + s.idx * 1.1) * 0.14;
      });
    }
    parts.leftArmPivot.rotation.x *= 0.85;
    parts.rightArmPivot.rotation.x *= 0.85;
    return;
  }

  if (subtype === 'skeleton') {
    parts.bow.rotation.x *= 0.85;
    resetBowString(parts);
  }

  if (subtype === 'berserk_goblin') {
    if (parts.enrageAura && data.isEnraged) {
      parts.enrageAura.visible = true;
      parts.enrageAura.rotation.z = elapsed * 3.2;
      const pulse = 1 + Math.sin(elapsed * 8) * 0.12;
      parts.enrageAura.scale.setScalar(pulse);
    }
    if (parts.capeStrips) {
      parts.capeStrips.forEach((strip, cIdx) => {
        strip.rotation.x = (isMoving ? 0.52 : 0.22) + Math.sin(elapsed * 6.5 + cIdx * 0.9) * 0.16;
      });
    }
  }

  if (isMoving) {
    const swingFreq = subtype === 'berserk_goblin' && data.isEnraged ? 18 : 14.5;
    const swing = Math.sin(elapsed * swingFreq + idx) * 0.68;
    parts.leftLegPivot.rotation.x = swing;
    parts.rightLegPivot.rotation.x = -swing;
    parts.leftArmPivot.rotation.x = -swing * 0.6;
    parts.rightArmPivot.rotation.x = swing * 0.5;
    parts.rightArmPivot.rotation.y = 0;
    if (subtype === 'berserk_goblin') {
      parts.body.rotation.z = Math.sin(elapsed * swingFreq + idx) * 0.09;
    }
  } else {
    parts.leftLegPivot.rotation.x *= 0.85;
    parts.rightLegPivot.rotation.x *= 0.85;
    parts.leftArmPivot.rotation.x *= 0.85;
    parts.rightArmPivot.rotation.x *= 0.85;
    parts.rightArmPivot.rotation.y *= 0.85;
    if (subtype === 'berserk_goblin') {
      parts.body.rotation.z *= 0.85;
    }
  }
}

// ==========================================
// 生成與更新主邏輯
// ==========================================
const BUILDER_MAP = {
  goblin: createGoblin,
  slime: createSlime,
  skeleton: createSkeleton,
  skeleton_swordsman: createSkeletonSwordsman,
  berserk_goblin: createBerserkGoblin,
  necromancer: createNecromancer
};
const BUILDERS = [createGoblin, createSlime, createSkeleton];

export function spawnLolo(scene, caveSpawners, minions, forceSubtype = null, overridePos = null, caveExitTarget = null) {
  const builder =
    forceSubtype && BUILDER_MAP[forceSubtype]
      ? BUILDER_MAP[forceSubtype]
      : BUILDERS[spawnCounter % BUILDERS.length];
  spawnCounter++;

  const built = builder();
  const sp = overridePos || getSpawnPointBySubtype(built.subtype, caveSpawners);
  const { mats, baseColors } = registerMaterials(built.group);

  built.group.scale.setScalar(MONSTER_SCALE * (built.scaleMult || 1.0));
  if (overridePos) {
    built.group.position.copy(overridePos);
  } else {
    built.group.position.set(
      sp.x + (Math.random() - 0.5) * 6,
      sp.y,
      sp.z + (Math.random() - 0.5) * 6
    );
  }

  built.group.userData = {
    type: 'lolo',
    _isLoloManaged: true,
    subtype: built.subtype,
    hp: built.hp,
    maxHp: built.hp,
    speed: built.speed + (Math.random() - 0.5) * 0.5,
    detectRange: Infinity,
    attackRange: built.attackRange,
    keepDistance: built.keepDistance || 0,
    attackDuration: built.attackDuration,
    attackCooldownTime: built.attackCooldownTime,
    isAttacking: false,
    attackMode: 'magma_cleave',
    hasShot: false,
    attackTimer: 0,
    attackCooldown: 0,
    leapCooldown: 2.5,
    hitFlashTimer: 0,
    bulletHitLockTimer: 0,
    slowTimer: 0,
    rootTimer: 0,
    staggerTimer: 0,
    deformYawOffset: 0,
    summonTimer: 0,
    hasInitialSummoned: false,
    blinkCooldown: 2.2,
    isBlinking: false,
    blinkTimer: 0,
    blinkDuration: 0.36,
    blinkStartPos: new THREE.Vector3(),
    blinkEndPos: new THREE.Vector3(),
    blinkArrived: false,
    isEnraged: false,
    leapStartPos: new THREE.Vector3(),
    leapEndPos: new THREE.Vector3(),
    caveExitTarget: caveExitTarget ? caveExitTarget.clone() : null,
    caveExitTimer: caveExitTarget ? 5.0 : 0,
    dashDirX: 0,
    dashDirZ: 1,
    _lastKnownHp: built.hp,
    isDead: false,
    parts: built.parts,
    materials: mats,
    baseColors: baseColors,
    takeDamage(amount = PLAYER_BULLET_DAMAGE, isSkill = false) {
      if (this.isDead) return;

      let finalDamage = amount;
      if (!isSkill) {
        if (this.bulletHitLockTimer > 0) return;
        this.bulletHitLockTimer = 0.06;
        finalDamage = PLAYER_BULLET_DAMAGE;
      } else {
        finalDamage = Math.max(0, amount);
        this.bulletHitLockTimer = Math.max(this.bulletHitLockTimer, 0.08);
      }

      if (finalDamage <= 0) return;

      this.hp = Math.max(0, this.hp - finalDamage);
      this._lastKnownHp = this.hp;
      this.hitFlashTimer = 0.14;
      window.triggerHitMarker?.(isSkill ? 'crit' : 'normal');
      window.spawnDamageNumber?.(built.group.position, Math.round(finalDamage), isSkill ? 'crit' : 'normal');
      if (window.__MATRIX_RUN_STATS__) {
        window.__MATRIX_RUN_STATS__.totalDamage += Math.round(finalDamage);
      }
      this.materials.forEach((mat) => {
        if (mat.color) mat.color.setHex(0xff3333);
      });
      if (this.parts && this.parts.hpBarFill) {
        this.parts.hpBarFill.scale.x = Math.max(0.001, this.hp / this.maxHp);
      }
      if (this.hp <= 0) {
        this.isDead = true;
        if (window.__MATRIX_RUN_STATS__) window.__MATRIX_RUN_STATS__.kills += 1;
      }
    }
  };

  if (caveExitTarget) {
    built.group.rotation.y = Math.atan2(
      caveExitTarget.x - built.group.position.x,
      caveExitTarget.z - built.group.position.z
    );
  }

  scene.add(built.group);
  minions.push(built.group);
  return built.group;
}

function removeLolo(scene, minions, index) {
  const m = minions[index];
  if (!m) {
    minions.splice(index, 1);
    return;
  }
  if (m.userData && m.userData.parts && m.userData.parts.leapTargetVfx) {
    const vfx = m.userData.parts.leapTargetVfx;
    if (vfx.parent && scene) scene.remove(vfx);
  }
  if (m.parent) m.parent.remove(m);
  if (m.userData && m.userData.materials) {
    m.userData.materials.forEach((mat) => mat.dispose());
  }
  minions.splice(index, 1);
}

export function updateLolo(scene, player, minions, caveSpawners, dt, elapsed, onAllWavesCleared = null) {
  ensureSlimeMarkers(scene);
  updateEldenWaveBanner(dt);
  scanAndTrackBullets(scene, player, minions, dt);
  updateEnemyProjectiles(scene, player, dt);
  updateSummonVfx(scene, dt);
  updateNetherBlinkVfx(scene, dt);
  updateShockwaveVfx(scene, dt);
  updateMagmaWaves(scene, player, dt);
  updateBulletHitVfx(scene, dt);

  let activeLoloCount = 0;
  let activeSwordSkeletons = 0;
  for (let i = 0; i < minions.length; i++) {
    const d = minions[i].userData;
    if (d && d.type === 'lolo' && !d.isDead && d.hp > 0) {
      activeLoloCount++;
      if (d.subtype === 'skeleton_swordsman') {
        activeSwordSkeletons++;
      }
    }
  }

  for (let i = minions.length - 1; i >= 0; i--) {
    const m = minions[i];
    const data = m.userData;
    if (!data || data.type !== 'lolo') continue;

    if (typeof data._lastKnownHp === 'number' && data.hp < data._lastKnownHp) {
      data.bulletHitLockTimer = Math.max(data.bulletHitLockTimer || 0, 0.06);
      data.hitFlashTimer = 0.14;
      data.materials.forEach((mat) => {
        if (mat.color) mat.color.setHex(0xff3333);
      });
      if (data.parts && data.parts.hpBarFill) {
        data.parts.hpBarFill.scale.x = Math.max(0.001, data.hp / data.maxHp);
      }
      if (data.hp <= 0) data.isDead = true;
    }
    data._lastKnownHp = data.hp;

    if (!m.parent || !m.visible || m.scale.x < 0.05 || data.isDead || data.hp <= 0) {
      removeLolo(scene, minions, i);
      continue;
    }

    if (data.parts.hpBarGroup) {
      data.parts.hpBarGroup.lookAt(player.position.x, m.position.y + 4.2, player.position.z);
      if (data.parts.hpBarFill) {
        data.parts.hpBarFill.scale.x = Math.max(0.001, data.hp / data.maxHp);
      }
    }

    if (data.hitFlashTimer > 0) {
      data.hitFlashTimer -= dt;
      if (data.hitFlashTimer <= 0) {
        data.materials.forEach((mat, idx) => {
          if (mat.color) mat.color.setHex(data.baseColors[idx]);
        });
      }
    }

    if (data.bulletHitLockTimer > 0) data.bulletHitLockTimer = Math.max(0, data.bulletHitLockTimer - dt);
    if (data.attackCooldown > 0) data.attackCooldown -= dt;
    if (data.leapCooldown > 0) data.leapCooldown -= dt;
    if (data.slowTimer > 0) data.slowTimer = Math.max(0, data.slowTimer - dt);
    if (data.rootTimer > 0) data.rootTimer = Math.max(0, data.rootTimer - dt);
    if (data.staggerTimer > 0) data.staggerTimer = Math.max(0, data.staggerTimer - dt);

    // 菁英哥布林半血戰吼狂暴觸發
    if (data.subtype === 'berserk_goblin' && !data.isEnraged && data.hp <= data.maxHp * 0.5) {
      data.isEnraged = true;
      data.speed *= 1.28;
      data.attackCooldownTime = 1.05;
      data.leapCooldown = Math.min(data.leapCooldown, 1.5);
      spawnShockwaveVfx(scene, m.position, 0xff2200, 7.5);
      if (data.parts.enrageAura) data.parts.enrageAura.visible = true;
      if (data.parts.magmaArmorMat) data.parts.magmaArmorMat.emissiveIntensity = 2.4;
      if (data.parts.magmaGlowMat) data.parts.magmaGlowMat.emissiveIntensity = 2.8;
    }

    // 死靈法師召喚持刀骷髏邏輯
    if (data.subtype === 'necromancer') {
      if (data.blinkCooldown > 0) data.blinkCooldown = Math.max(0, data.blinkCooldown - dt);

      if (!data.hasInitialSummoned) {
        data.hasInitialSummoned = true;
        data.summonTimer = 0;
        while (activeSwordSkeletons < NECRO_MAX_SKELETON_MINIONS) {
          const sideSign = activeSwordSkeletons % 2 === 0 ? -1 : 1;
          const angle = m.rotation.y + sideSign * (Math.PI / 2);
          _summonPos.set(
            m.position.x + Math.sin(angle) * 3.4,
            m.position.y,
            m.position.z + Math.cos(angle) * 3.4
          );
          spawnSummonSigilVfx(scene, _summonPos);
          spawnLolo(scene, caveSpawners, minions, 'skeleton_swordsman', _summonPos);
          activeSwordSkeletons++;
          activeLoloCount++;
        }
      } else {
        data.summonTimer = (data.summonTimer || 0) + dt;
        if (
          data.summonTimer >= NECRO_SUMMON_INTERVAL &&
          activeSwordSkeletons < NECRO_MAX_SKELETON_MINIONS &&
          data.rootTimer <= 0 &&
          data.staggerTimer <= 0
        ) {
          data.summonTimer = 0;
          const sideSign = activeSwordSkeletons % 2 === 0 ? -1 : 1;
          const angle = m.rotation.y + sideSign * (Math.PI / 2);
          _summonPos.set(
            m.position.x + Math.sin(angle) * 3.4,
            m.position.y,
            m.position.z + Math.cos(angle) * 3.4
          );
          spawnSummonSigilVfx(scene, _summonPos);
          spawnLolo(scene, caveSpawners, minions, 'skeleton_swordsman', _summonPos);
          activeSwordSkeletons++;
          activeLoloCount++;
        }
      }
    }

    if (!data.isAttacking) {
      if (data.parts.chargeVfx) data.parts.chargeVfx.visible = false;
      if (data.parts.leapTargetVfx) data.parts.leapTargetVfx.visible = false;
      if (data.parts.castSigil) data.parts.castSigil.visible = false;
      if (data.parts.chargeOrb) data.parts.chargeOrb.visible = false;
    }

    if (data.rootTimer > 0 || data.staggerTimer > 0) {
      data.isAttacking = false;
      data.isBlinking = false;
      if (data.parts.floatBody) data.parts.floatBody.scale.set(1, 1, 1);
      animateMove(data, false, elapsed, i, 0);
      m.position.y += (player.position.y - m.position.y) * 8 * dt;
      continue;
    }

    _toPlayer.set(player.position.x - m.position.x, 0, player.position.z - m.position.z);
    const dist = _toPlayer.length();

    // 死靈法師特殊移動：冥界相位瞬移
    if (data.subtype === 'necromancer') {
      if (data.isBlinking) {
        data.blinkTimer += dt;
        const p = Math.min(data.blinkTimer / data.blinkDuration, 1);
        const fb = data.parts.floatBody;

        if (p < 0.5) {
          const subT = p / 0.5;
          fb.scale.set(Math.max(0.12, 1 - subT * 0.88), 1 + subT * 0.65, Math.max(0.12, 1 - subT * 0.88));
          fb.rotation.y += dt * 18;
          m.position.lerpVectors(data.blinkStartPos, data.blinkEndPos, subT * 0.35);
        } else {
          if (!data.blinkArrived) {
            data.blinkArrived = true;
            m.position.copy(data.blinkEndPos);
            spawnNetherBlinkVfx(scene, data.blinkEndPos, true);
          }
          const subT = (p - 0.5) / 0.5;
          fb.scale.set(0.12 + subT * 0.88, 1.65 - subT * 0.65, 0.12 + subT * 0.88);
          fb.rotation.y *= 0.65;
        }

        m.rotation.y = Math.atan2(player.position.x - m.position.x, player.position.z - m.position.z);
        m.position.y = player.position.y;

        if (p >= 1) {
          data.isBlinking = false;
          fb.scale.set(1, 1, 1);
          fb.rotation.y = 0;
          data.attackCooldown = Math.min(data.attackCooldown, 0.35);
        }
        continue;
      }

      if (!data.isAttacking && !data.caveExitTarget && data.blinkCooldown <= 0 && (dist < 11.5 || dist < 24)) {
        data.isBlinking = true;
        data.blinkTimer = 0;
        data.blinkArrived = false;
        data.blinkCooldown = data.slowTimer > 0 ? 7.5 : 5.2;
        data.blinkStartPos.set(m.position.x, player.position.y, m.position.z);

        const fromPlayerAng = Math.atan2(m.position.x - player.position.x, m.position.z - player.position.z);
        const sideSign = Math.random() < 0.5 ? -1 : 1;
        const flankAng = fromPlayerAng + sideSign * (1.15 + Math.random() * 0.75);
        const desiredRadius = 15.5 + Math.random() * 3.5;

        const targetX = Math.max(-122, Math.min(122, player.position.x + Math.sin(flankAng) * desiredRadius));
        const targetZ = Math.max(-122, Math.min(122, player.position.z + Math.cos(flankAng) * desiredRadius));
        data.blinkEndPos.set(targetX, player.position.y, targetZ);

        spawnNetherBlinkVfx(scene, data.blinkStartPos, false);
        continue;
      }
    }

    if (data.isAttacking) {
      if (data.subtype === 'skeleton' || data.subtype === 'necromancer') {
        m.rotation.y = Math.atan2(_toPlayer.x, _toPlayer.z);
      }
      data.attackTimer += dt;
      const progress = Math.min(data.attackTimer / data.attackDuration, 1);
      animateAttack(scene, m, player, data, progress, dt);

      if (progress >= 1) {
        data.isAttacking = false;
        data.hasShot = false;
        data.attackTimer = 0;
        data.attackCooldown = data.attackCooldownTime;
      }
      if (!(data.subtype === 'berserk_goblin' && data.attackMode === 'leap_slam')) {
        m.position.y += (player.position.y - m.position.y) * 4 * dt;
      }
      continue;
    }

    // 強制洞口走出階段：在洞穴出生的小怪/菁英怪必須先沿著無障礙洞口方向走出洞穴，再開始追擊或施法
    if (data.caveExitTarget) {
      data.caveExitTimer = Math.max(0, (data.caveExitTimer || 0) - dt);
      const ex = data.caveExitTarget.x - m.position.x;
      const ez = data.caveExitTarget.z - m.position.z;
      const exitDist = Math.hypot(ex, ez);

      if (exitDist <= 3.5 || data.caveExitTimer <= 0 || dist <= 6.0) {
        data.caveExitTarget = null;
      } else {
        const moveSpeed = (data.slowTimer > 0 ? data.speed * 0.65 : data.speed) * 1.15;
        const dirX = ex / exitDist;
        const dirZ = ez / exitDist;
        m.position.x += dirX * moveSpeed * dt;
        m.position.z += dirZ * moveSpeed * dt;
        m.rotation.y = Math.atan2(dirX, dirZ);
        animateMove(data, true, elapsed, i, 0);
        m.position.y += (player.position.y - m.position.y) * 4 * dt;
        continue;
      }
    }

    // 菁英哥布林：中遠距離（9.5 ~ 22 碼）且跳劈冷卻完成時發動隕星跳劈
    if (
      data.subtype === 'berserk_goblin' &&
      data.attackCooldown <= 0 &&
      data.leapCooldown <= 0 &&
      dist >= 9.5 &&
      dist <= 22.0
    ) {
      m.rotation.y = Math.atan2(_toPlayer.x, _toPlayer.z);
      data.isAttacking = true;
      data.hasShot = false;
      data.attackTimer = 0;
      data.attackMode = 'leap_slam';
      data.attackDuration = data.isEnraged ? 1.12 : 1.35;
      data.leapCooldown = data.isEnraged ? 4.2 : 6.0;
      continue;
    }

    const moveSpeed = data.slowTimer > 0 ? data.speed * 0.65 : data.speed;

    if (data.keepDistance > 0 && dist < data.keepDistance) {
      _toPlayer.normalize();
      const strafe = data.subtype === 'necromancer' ? Math.sin(elapsed * 2.6 + i) * 0.65 : 0;
      const perpX = -_toPlayer.z;
      const perpZ = _toPlayer.x;

      m.position.x += (-_toPlayer.x * 0.85 + perpX * strafe) * moveSpeed * dt;
      m.position.z += (-_toPlayer.z * 0.85 + perpZ * strafe) * moveSpeed * dt;
      m.rotation.y = Math.atan2(_toPlayer.x, _toPlayer.z);
      animateMove(data, true, elapsed, i, -strafe * 0.35);
      m.position.y += (player.position.y - m.position.y) * 4 * dt;
      continue;
    }

    if (dist <= data.attackRange) {
      m.rotation.y = Math.atan2(_toPlayer.x, _toPlayer.z);
      if (data.attackCooldown <= 0) {
        data.isAttacking = true;
        data.hasShot = false;
        data.attackTimer = 0;

        if (data.subtype === 'berserk_goblin') {
          data.attackMode = 'magma_cleave';
          data.attackDuration = data.isEnraged ? 0.88 : 1.08;
        }
      } else {
        if (data.subtype === 'necromancer') {
          _toPlayer.normalize();
          const orbitStrafe = Math.sin(elapsed * 2.2 + i * 1.7) * 0.72;
          m.position.x += -_toPlayer.z * orbitStrafe * moveSpeed * 0.75 * dt;
          m.position.z += _toPlayer.x * orbitStrafe * moveSpeed * 0.75 * dt;
          animateMove(data, true, elapsed, i, -orbitStrafe * 0.32);
        } else {
          animateMove(data, false, elapsed, i, 0);
        }
      }
    } else {
      _toPlayer.normalize();
      _sepVec.set(0, 0, 0);

      for (let j = 0; j < minions.length; j++) {
        if (i === j) continue;
        const other = minions[j];
        const dx = m.position.x - other.position.x;
        const dz = m.position.z - other.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 0.001 && dSq < 6.25) {
          const d = Math.sqrt(dSq);
          _sepVec.x += (dx / d) * (2.5 - d);
          _sepVec.z += (dz / d) * (2.5 - d);
        }
      }

      const strafe = data.subtype === 'necromancer' ? Math.sin(elapsed * 2.5 + i) * 0.68 : 0;
      const moveX = _toPlayer.x + (-_toPlayer.z * strafe);
      const moveZ = _toPlayer.z + (_toPlayer.x * strafe);

      m.position.x += (moveX * moveSpeed + _sepVec.x * 2.5) * dt;
      m.position.z += (moveZ * moveSpeed + _sepVec.z * 2.5) * dt;
      m.rotation.y = Math.atan2(_toPlayer.x, _toPlayer.z);
      animateMove(data, true, elapsed, i, -strafe * 0.35);
    }

    m.position.y += (player.position.y - m.position.y) * 4 * dt;
  }

  // ==========================================
  // 四波次推進與第四波清場觸發 Boss 出場
  // ==========================================
  if (waveState.currentWave === 0) {
    waveState.currentWave = 1;
    spawnWave(0, scene, caveSpawners, minions);
    return;
  }

  if (waveState.isAllWavesCleared) {
    if (!waveState.bossTriggered) {
      waveState.betweenWaveTimer += dt;
      if (waveState.betweenWaveTimer >= BOSS_SPAWN_DELAY) {
        waveState.bossTriggered = true;
        waveState.isBossReady = true;

        showEldenWaveBanner('深淵霸主・降臨', 'BOSS ENCOUNTER', WAVE_BANNER_HOLD_SECONDS);

        const notifyFn = typeof onAllWavesCleared === 'function'
          ? onAllWavesCleared
          : onAllWavesClearedCallback;
        if (notifyFn) notifyFn();

        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('lolo:bossReady', { detail: { wave: WAVE_CONFIGS.length } }));
        }
      }
    }
    return;
  }

  // 當波所有怪物清光後，倒數進入下一波或結束四波準備 Boss
  if (activeLoloCount === 0) {
    if (!waveState.isWaitingNextWave) {
      waveState.isWaitingNextWave = true;
      waveState.betweenWaveTimer = 0;
    } else {
      waveState.betweenWaveTimer += dt;
      if (waveState.betweenWaveTimer >= WAVE_CLEAR_DELAY) {
        waveState.isWaitingNextWave = false;
        waveState.betweenWaveTimer = 0;

        if (waveState.currentWave < WAVE_CONFIGS.length) {
          const nextIdx = waveState.currentWave;
          waveState.currentWave += 1;
          spawnWave(nextIdx, scene, caveSpawners, minions);
        } else {
          waveState.isAllWavesCleared = true;
        }
      }
    }
  } else {
    waveState.isWaitingNextWave = false;
    waveState.betweenWaveTimer = 0;
  }
}