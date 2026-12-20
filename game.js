// game.js — 總指揮官（艾爾登法環風格 HUD + lolo.js 四波配置表 + 第 5 波 Boss 降臨與自動血月）

import { buildGiantRuinsWorld, toggleBloodMoon, updateWorldWeather } from './world.js';
import { createByronPlayer, startByronRoll, updateByronAnimation } from './player.js';
import { updateEnemies, getBossModel, setCurrentWave, spawnWave5Boss } from './enemies.js';
import {
  initLoloSpawns,
  updateLolo,
  getWaveStatus,
  setOnAllWavesCleared,
  skipToNextLoloWave,
  clearAllLoloEntities
} from './lolo.js';
import { initBulletLoader, shootBullet, updateBullets } from './weapon.js';
import { initSkills, triggerSkill, resetAllMatrices, updateSkills } from './skills.js';
import {
  initBossBattle,
  updateBossBattle,
  applySkillToBossCrystals,
  setStage3AimProvider,
  spawnStage3TestTraces,
  isBossStage3Locked,
  getBossBattleState
} from './boss_battle.js';
import { initAudio, playRollSound, playSkillSound, setBgmState, updateBgmVolume } from './audio.js';
import { isStage2MapActive, getStage2FloorY, transformBulletDirXZ } from './stage2_map.js';
import { initTitleScreen, getGameSettings } from './title_screen.js';
import {
  initGamePolish,
  startRunStatsTimer,
  isGamePaused,
  updateCameraShake
} from './polish.js';

// 0. 遊戲啟動狀態與玩家設定
let isGameStarted = false;
let isWaitingCombatConfirm = false;
window.__MATRIX_GAME_STARTED__ = false;
window.__MATRIX_AWAITING_CONFIRM__ = false;
let mouseSensitivity = 1.0;

// 1. 初始化場景與高效能渲染器
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2d3746);
scene.fog = new THREE.FogExp2(0x2d3746, 0.0056);

const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.5, 1500);
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = true;
document.body.appendChild(renderer.domElement);

// 高清畫質設定（全新程序化遺跡地圖 Draw Call 極低，不需自動降解析度變糊）
let targetMaxDpr = Math.min(window.devicePixelRatio, 1.5);
let currentDpr = targetMaxDpr;

// 2. 光照系統（陰雲微光＋高精度跟隨式防抖動陰影）
const hemiLight = new THREE.HemisphereLight(0x4b5c73, 0x181d22, 0.50);
scene.add(hemiLight);

const DIR_LIGHT_OFFSET = new THREE.Vector3(48, 84, 36);
const dirLight = new THREE.DirectionalLight(0x889cb8, 0.62);
dirLight.position.copy(DIR_LIGHT_OFFSET);
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 1024;
dirLight.shadow.mapSize.height = 1024;
const SHADOW_FRUSTUM_HALF = 42;
dirLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
dirLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
dirLight.shadow.camera.top = SHADOW_FRUSTUM_HALF;
dirLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF;
dirLight.shadow.camera.near = 10;
dirLight.shadow.camera.far = 200;
dirLight.shadow.bias = -0.0005;
dirLight.shadow.normalBias = 0.04;
scene.add(dirLight);
scene.add(dirLight.target);

function applyQualityPreset(quality) {
  if (quality === 'low') {
    targetMaxDpr = 0.95;
    currentDpr = targetMaxDpr;
    renderer.setPixelRatio(currentDpr);
    renderer.shadowMap.enabled = false;
    dirLight.castShadow = false;
  } else if (quality === 'medium') {
    targetMaxDpr = Math.min(window.devicePixelRatio, 1.15);
    currentDpr = targetMaxDpr;
    renderer.setPixelRatio(currentDpr);
    renderer.shadowMap.enabled = true;
    dirLight.castShadow = true;
  } else {
    targetMaxDpr = Math.min(window.devicePixelRatio, 1.5);
    currentDpr = targetMaxDpr;
    renderer.setPixelRatio(currentDpr);
    renderer.shadowMap.enabled = true;
    dirLight.castShadow = true;
  }
}

function applyUserSettings(settings = getGameSettings()) {
  mouseSensitivity = Number(settings.sensitivity) || 1.0;
  window.__MATRIX_MASTER_VOLUME__ = Math.max(0, Math.min(1, (settings.volume ?? 80) / 100));
  updateBgmVolume();

  if (typeof settings.fov === 'number') {
    camera.fov = settings.fov;
    camera.updateProjectionMatrix();
  }

  applyQualityPreset(settings.quality || 'high');

  const showHud = settings.showHud !== false;
  const hudEl = document.getElementById('hud');
  if (hudEl) {
    hudEl.style.display = showHud ? '' : 'none';
  }
  const playerHpBox = document.getElementById('player-hp-box');
  if (playerHpBox) {
    playerHpBox.style.display = isGameStarted && showHud ? 'block' : 'none';
  }
}

// 3. 左上角艾爾登古銅金波次銘文（位於玩家血條正下方）
const BOSS_WAVE = 5;
const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V'];
let currentWave = 1;
let waveSystemReady = false;
let isBloodMoonActive = false;

let wavePanelEl = null;
let waveTitleEl = null;
let waveSubEl = null;
let waveProgressFillEl = null;

function initWaveUi() {
  if (document.getElementById('wave-hud-panel')) return;
  const panel = document.createElement('div');
  panel.id = 'wave-hud-panel';
  Object.assign(panel.style, {
    position: 'fixed',
    top: '68px',
    left: '26px',
    width: '280px',
    padding: '8px 10px',
    background: 'linear-gradient(90deg, rgba(10, 9, 8, 0.82) 0%, rgba(10, 9, 8, 0.35) 100%)',
    borderLeft: '2px solid rgba(223, 193, 125, 0.72)',
    borderTop: '1px solid rgba(212, 175, 55, 0.25)',
    borderBottom: '1px solid rgba(212, 175, 55, 0.25)',
    color: '#e8dec8',
    fontFamily: "'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif",
    zIndex: '19',
    pointerEvents: 'none',
    display: 'none'
  });
  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
      <span id="wave-hud-title" style="font-weight:600;font-size:12px;letter-spacing:0.18em;color:#dfc17d;">試煉第 I 波</span>
      <span style="font-size:11px;letter-spacing:0.08em;color:#a99672;">[N] 跳波</span>
    </div>
    <div style="width:100%;height:3px;background:rgba(255,255,255,0.08);margin-bottom:6px;overflow:hidden;">
      <div id="wave-progress-fill" style="width:100%;height:100%;background:linear-gradient(90deg,#9c824a,#dfc17d);transition:width 0.25s;"></div>
    </div>
    <div id="wave-hud-sub" style="font-size:11px;letter-spacing:0.1em;color:#bfb299;">等待遺跡喚醒...</div>
  `;
  document.body.appendChild(panel);
  wavePanelEl = panel;
  waveTitleEl = document.getElementById('wave-hud-title');
  waveProgressFillEl = document.getElementById('wave-progress-fill');
  waveSubEl = document.getElementById('wave-hud-sub');
}

function clearAllRemainingMinions() {
  clearAllLoloEntities(scene, minions);

  for (let i = minions.length - 1; i >= 0; i--) {
    const m = minions[i];
    if (!m) continue;
    if (m.userData) {
      m.userData.hp = 0;
      m.userData.isDead = true;
    }
    if (m.parent) m.parent.remove(m);
  }
  minions.length = 0;
}

function enterWave5Boss() {
  if (currentWave >= BOSS_WAVE) return;
  currentWave = BOSS_WAVE;
  scene.userData.wave = BOSS_WAVE;
  setCurrentWave(BOSS_WAVE);

  clearAllRemainingMinions();
  spawnWave5Boss();

  if (!isBloodMoonActive) {
    isBloodMoonActive = toggleBloodMoon();
  }

  setBgmState('boss_p1');
  updateWaveHud();
}

function updateWaveHud() {
  if (!wavePanelEl) return;

  const status = getWaveStatus();
  if (status.isBossReady && currentWave < BOSS_WAVE) {
    enterWave5Boss();
  }

  if (currentWave >= BOSS_WAVE) {
    const bossBattle = getBossBattleState();
    wavePanelEl.style.borderLeftColor = '#dc2626';
    waveTitleEl.style.color = '#f87171';
    waveTitleEl.textContent = `終焉試煉・血月霸主`;
    waveProgressFillEl.style.background = 'linear-gradient(90deg, #7f1d1d, #dc2626)';
    waveProgressFillEl.style.width = `${Math.max(0, (bossBattle.hp / bossBattle.maxHp) * 100)}%`;
    waveSubEl.textContent = bossBattle.isDead
      ? 'DEMIGOD FELLED・首領已討伐'
      : '血月降臨・矩陣巨岩領主（按 B 傳送至面前）';
    return;
  }

  const displayWave = Math.max(1, status.currentWave || currentWave);
  const roman = ROMAN_NUMERALS[displayWave - 1] || displayWave;
  currentWave = displayWave;
  scene.userData.wave = currentWave;
  setCurrentWave(currentWave);

  const aliveMinions = minions.filter((m) => m?.userData && !m.userData.isDead && m.userData.hp > 0).length;

  wavePanelEl.style.borderLeftColor = 'rgba(223, 193, 125, 0.72)';
  waveTitleEl.style.color = '#dfc17d';
  waveTitleEl.textContent = `試煉第 ${roman} 波 / V`;
  waveProgressFillEl.style.background = 'linear-gradient(90deg, #9c824a, #dfc17d)';

  if (status.isAllWavesCleared) {
    waveProgressFillEl.style.width = '100%';
    waveSubEl.innerHTML = `<span style="color:#dfc17d;">四波試煉已平息</span>・霸主即將降臨`;
  } else if (status.isWaitingNextWave) {
    waveProgressFillEl.style.width = '100%';
    waveSubEl.innerHTML = `<span style="color:#e8dec8;">第 ${roman} 波淨空</span>・下一波災厄將至`;
  } else {
    waveProgressFillEl.style.width = `${Math.min(100, Math.max(8, aliveMinions * 14))}%`;
    waveSubEl.textContent =
      displayWave === 4
        ? `殘存魔物：${aliveMinions}（清場後深淵霸主降臨）`
        : `殘存魔物：${aliveMinions}（第 V 波首領登場）`;
  }
}

initWaveUi();
applyUserSettings();
initGamePolish({
  camera,
  rendererDom: renderer.domElement,
  onPauseChange(paused) {
    if (paused) {
      Object.keys(keys).forEach((k) => {
        keys[k] = false;
      });
    }
  },
  onVolumeChange() {
    updateBgmVolume();
  },
  onQualityChange(mode) {
    applyQualityPreset(mode);
  }
});

function showCombatReadyOverlay(settings) {
  isWaitingCombatConfirm = true;
  window.__MATRIX_AWAITING_CONFIRM__ = true;

  let overlay = document.getElementById('combat-ready-overlay');
  if (overlay) overlay.remove();

  overlay = document.createElement('div');
  overlay.id = 'combat-ready-overlay';
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at center, rgba(10, 8, 7, 0.32) 0%, rgba(4, 3, 3, 0.72) 100%);
    font-family: 'Cinzel', 'Noto Serif TC', Georgia, serif;
    color: #f3e8d2;
  `;
  overlay.innerHTML = `
    <div style="width:min(560px,92vw);padding:26px 28px;background:rgba(12,10,9,0.92);border:1px solid rgba(223,193,125,0.55);box-shadow:0 0 40px rgba(0,0,0,0.85), inset 0 0 24px rgba(223,193,125,0.08);text-align:center;">
      <div style="font-size:11px;letter-spacing:0.42em;color:#9c824a;margin-bottom:6px;">PREPARE FOR BATTLE</div>
      <h2 style="margin:0 0 10px 0;font-size:26px;font-weight:600;letter-spacing:0.2em;color:#dfc17d;text-shadow:0 0 16px rgba(223,193,125,0.4);">
        試煉即將開始
      </h2>
      <p style="margin:0 0 16px 0;font-size:13px;color:#d6c6a5;line-height:1.7;">
        擊退四波要塞魔物後，北方黑曜石巨門將召喚最終首領「<b style="color:#fef3c7;">矩陣巨岩領主</b>」。
      </p>
      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px 14px;padding:10px 14px;margin-bottom:20px;background:rgba(255,255,255,0.035);border:1px solid rgba(223,193,125,0.2);font-size:12px;color:#e7dcc6;">
        <span><b style="color:#38bdf8;">WASD</b> 移動</span>
        <span><b style="color:#38bdf8;">左鍵</b> 射擊</span>
        <span><b style="color:#38bdf8;">Space/Shift</b> 無敵翻滾</span>
        <span><b style="color:#facc15;">Q E R F</b> 矩陣技能</span>
        <span><b style="color:#94a3b8;">ESC</b> 暫停</span>
      </div>
      <button id="combat-confirm-btn" style="padding:12px 34px;font-family:inherit;font-size:15px;font-weight:700;letter-spacing:0.2em;color:#0c0a09;background:linear-gradient(180deg,#f5e6be,#c5a059);border:1px solid #fffbeb;cursor:pointer;box-shadow:0 0 22px rgba(223,193,125,0.48);">
        準備好了，開始戰鬥
      </button>
      <div style="margin-top:10px;font-size:11px;color:#9c8e78;letter-spacing:0.12em;">
        點擊按鈕或按 Enter / Space 鎖定視角並展開第一波試煉
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const confirmStart = () => {
    if (!isWaitingCombatConfirm) return;
    isWaitingCombatConfirm = false;
    window.__MATRIX_AWAITING_CONFIRM__ = false;
    window.removeEventListener('keydown', onConfirmKey);
    overlay.remove();

    startRunStatsTimer();
    setBgmState('explore');

    try {
      Promise.resolve(renderer.domElement.requestPointerLock?.()).catch(() => {});
    } catch {
      // 點擊畫面時自動鎖定游標
    }
  };

  const onConfirmKey = (e) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      confirmStart();
    }
  };

  document.getElementById('combat-confirm-btn')?.addEventListener('click', confirmStart);
  window.addEventListener('keydown', onConfirmKey);
}

// 啟動開場標題與載入畫面，完成後先讓玩家確認準備就緒再開打
initTitleScreen({
  onReady(settings) {
    isGameStarted = true;
    window.__MATRIX_GAME_STARTED__ = true;
    applyUserSettings(settings);

    const showHud = settings.showHud !== false;
    if (wavePanelEl) wavePanelEl.style.display = showHud ? 'block' : 'none';
    const playerHpBox = document.getElementById('player-hp-box');
    if (playerHpBox) playerHpBox.style.display = showHud ? 'block' : 'none';
    const crosshairEl = document.getElementById('crosshair');
    if (crosshairEl) crosshairEl.style.display = '';

    showCombatReadyOverlay(settings);
  }
});

// 4. 呼叫各模組初始化
const obstacles = [];
scene.userData.obstacles = obstacles;
const groundMeshes = [];
scene.userData.groundMeshes = groundMeshes;
const caveSpawners = [];
const minions = [];
const arenaCenterPos = new THREE.Vector3();
const gltfLoader = new THREE.GLTFLoader();

const { player, byronRig } = createByronPlayer(scene, gltfLoader);
initBulletLoader(gltfLoader);
initSkills();
initBossBattle();
initAudio();

// 標題畫面期間先隱藏玩家血條，進入遊戲後再顯示
const initialHpBox = document.getElementById('player-hp-box');
if (initialHpBox && !isGameStarted) {
  initialHpBox.style.display = 'none';
}

setOnAllWavesCleared(enterWave5Boss);
window.addEventListener('lolo:bossReady', enterWave5Boss);

buildGiantRuinsWorld(
  scene,
  gltfLoader,
  obstacles,
  groundMeshes,
  caveSpawners,
  (spawnPos) => {
    player.position.set(spawnPos.x, spawnPos.y, spawnPos.z);
    arenaCenterPos.copy(spawnPos);
    initLoloSpawns(spawnPos, caveSpawners, minions);
    waveSystemReady = true;
    updateWaveHud();
  }
);

setTimeout(() => {
  if (!waveSystemReady) {
    waveSystemReady = true;
  }
}, 1500);

// 5. 鍵盤與滑鼠操作與共用向量
const keys = {};
let yaw = 0;
let pitch = 0.26;
let dashCooldown = 0;
let dashTimer = 0;

setStage3AimProvider(() => ({
  x: -Math.sin(yaw),
  z: -Math.cos(yaw)
}));

const _playerBox = new THREE.Box3();
const _boxMin = new THREE.Vector3();
const _boxMax = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _moveDir = new THREE.Vector3();
const _rollDir = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _rayOrigin = new THREE.Vector3();

window.addEventListener('keydown', (e) => {
  if (!isGameStarted || isWaitingCombatConfirm || isGamePaused() || window.__MATRIX_PLAYER_DEAD__) return;
  keys[e.code] = true;

  if ((e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') && dashCooldown <= 0) {
    dashTimer = 0.46;
    dashCooldown = 0.85;
    startByronRoll(byronRig, 0.46);
    playRollSound();

    _forward.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
    _right.crossVectors(_forward, _upAxis).normalize();
    _rollDir.set(0, 0, 0);

    if (keys['KeyW']) _rollDir.add(_forward);
    if (keys['KeyS']) _rollDir.sub(_forward);
    if (keys['KeyD']) _rollDir.add(_right);
    if (keys['KeyA']) _rollDir.sub(_right);

    if (_rollDir.lengthSq() > 0) {
      _rollDir.normalize();
    } else {
      _rollDir.copy(_forward);
    }
  }

  if (e.code === 'KeyM') {
    isBloodMoonActive = toggleBloodMoon();
  }

  if (e.code === 'KeyN' && !e.repeat && currentWave < BOSS_WAVE) {
    waveSystemReady = true;
    skipToNextLoloWave(scene, caveSpawners, minions, enterWave5Boss);
    updateWaveHud();
  }

  if ((e.code === 'KeyB' || e.code === 'KeyP' || e.code === 'KeyK') && currentWave < BOSS_WAVE) {
    waveSystemReady = true;
    enterWave5Boss();
  }

  if (e.code === 'KeyQ' || e.code === 'KeyE' || e.code === 'KeyR' || e.code === 'KeyF') {
    if (isBossStage3Locked()) return;

    const activeBoss = getBossModel();
    const casted = triggerSkill(e.code, scene, player, yaw, minions, activeBoss);
    if (casted) {
      playSkillSound(e.code);
      applySkillToBossCrystals(scene, player, yaw);
    }
  }

  if (e.code === 'KeyT') {
    if (isBossStage3Locked()) return;
    resetAllMatrices(minions, getBossModel());
    playSkillSound('KeyT');
  }
});
window.addEventListener('keyup', (e) => (keys[e.code] = false));

renderer.domElement.addEventListener('click', () => {
  if (!isGameStarted || isWaitingCombatConfirm || isGamePaused() || window.__MATRIX_PLAYER_DEAD__) return;

  if (document.pointerLockElement !== renderer.domElement) {
    try {
      Promise.resolve(renderer.domElement.requestPointerLock?.()).catch(() => {});
    } catch {
      // 忽略瀏覽器鎖定限制
    }
  } else {
    const fired = shootBullet(scene, player, yaw, byronRig);

    if (fired && isBossStage3Locked()) {
      const rawDirX = -Math.sin(yaw);
      const rawDirZ = -Math.cos(yaw);
      const transformed = transformBulletDirXZ(rawDirX, rawDirZ);
      spawnStage3TestTraces(
        scene,
        { x: player.position.x, y: player.position.y + 1.4, z: player.position.z },
        { x: rawDirX, z: rawDirZ },
        transformed
      );
    }
  }
});

window.addEventListener('mousemove', (e) => {
  if (!isGameStarted || isWaitingCombatConfirm || isGamePaused() || window.__MATRIX_PLAYER_DEAD__) return;
  if (document.pointerLockElement === renderer.domElement) {
    yaw -= e.movementX * 0.0025 * mouseSensitivity;
    pitch = Math.max(0.05, Math.min(1.1, pitch + e.movementY * 0.002 * mouseSensitivity));
  }
});

let wasStage2Active = false;
let savedStage1Obstacles = [];

function syncStage2CollisionState() {
  const active = isStage2MapActive();
  if (active && !wasStage2Active) {
    savedStage1Obstacles = [...obstacles];
    obstacles.length = 0;
  } else if (!active && wasStage2Active) {
    obstacles.length = 0;
    obstacles.push(...savedStage1Obstacles);
    savedStage1Obstacles = [];
  }
  wasStage2Active = active;
}

function checkCollisionAt(x, y, z) {
  if (isStage2MapActive()) return false;

  _boxMin.set(x - 0.6, y + 0.3, z - 0.6);
  if (!isStage2MapActive()) {
    const maxR = scene.userData.arenaBoundaryRadius;
    if (typeof maxR === 'number' && Math.hypot(x, z) > maxR) {
      return true;
    }
  }

  _boxMax.set(x + 0.6, y + 2.2, z + 0.6);
  _playerBox.set(_boxMin, _boxMax);

  for (let i = 0; i < obstacles.length; i++) {
    if (_playerBox.intersectsBox(obstacles[i])) {
      return true;
    }
  }
  return false;
}

// 6. 主遊戲迴圈
const clock = new THREE.Clock();
const posDisplay = document.getElementById('pos-display');
const zoneDisplay = document.getElementById('zone-display');
const downRaycaster = new THREE.Raycaster();
downRaycaster.near = 0;
downRaycaster.far = 50;
const downDir = new THREE.Vector3(0, -1, 0);

let frameCount = 0;
let fpsTimer = 0;
let currentFps = 60;
let hudSyncTimer = 0;
let lastZoneText = '';
let cachedGroundY = null;
let lastGroundRayX = Infinity;
let lastGroundRayZ = Infinity;
let groundRayTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.getElapsedTime();

  if (!isGameStarted) {
    const idleAngle = elapsed * 0.08;
    const idleDist = 14;
    camera.position.set(
      player.position.x + Math.sin(idleAngle) * idleDist,
      player.position.y + 5.5,
      player.position.z + Math.cos(idleAngle) * idleDist
    );
    camera.lookAt(player.position.x, player.position.y + 1.8, player.position.z);
    // 陰影相機對齊紋素網格跟隨玩家（Texel Snapping），徹底消除人物移動時陰影鋸齒跳動與閃爍
  if (renderer.shadowMap.enabled && dirLight.castShadow) {
    const texelStep = (SHADOW_FRUSTUM_HALF * 2) / 1024;
    const snapX = Math.round(player.position.x / texelStep) * texelStep;
    const snapZ = Math.round(player.position.z / texelStep) * texelStep;
    dirLight.target.position.set(snapX, player.position.y, snapZ);
    dirLight.position.set(
      snapX + DIR_LIGHT_OFFSET.x,
      player.position.y + DIR_LIGHT_OFFSET.y,
      snapZ + DIR_LIGHT_OFFSET.z
    );
    dirLight.target.updateMatrixWorld();
  }

  renderer.render(scene, camera);
    return;
  }

  if (isWaitingCombatConfirm) {
    const camDist = 9.5;
    camera.position.set(
      player.position.x + Math.sin(yaw) * camDist * Math.cos(pitch),
      player.position.y + 2.2 + Math.sin(pitch) * camDist,
      player.position.z + Math.cos(yaw) * camDist * Math.cos(pitch)
    );
    camera.lookAt(player.position.x, player.position.y + 1.6, player.position.z);
    renderer.render(scene, camera);
    return;
  }

  if (isGamePaused() || window.__MATRIX_PLAYER_DEAD__) {
    if (window.__MATRIX_PLAYER_DEAD__) {
      Object.keys(keys).forEach((k) => {
        keys[k] = false;
      });
    }
    renderer.render(scene, camera);
    return;
  }

  frameCount++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    currentFps = Math.round(frameCount / fpsTimer);
    frameCount = 0;
    fpsTimer = 0;
  }

  _forward.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
  _right.crossVectors(_forward, _upAxis).normalize();
  _moveDir.set(0, 0, 0);

  if (keys['KeyW']) _moveDir.add(_forward);
  if (keys['KeyS']) _moveDir.sub(_forward);
  if (keys['KeyD']) _moveDir.add(_right);
  if (keys['KeyA']) _moveDir.sub(_right);

  const isMoving = _moveDir.lengthSq() > 0;
  if (isMoving) {
    _moveDir.normalize();
    player.rotation.y = Math.atan2(-_moveDir.x, -_moveDir.z);
  }

  const activeBoss = getBossModel();
  const isRollInvincible = dashTimer > 0.12;
  player.userData.isRolling = dashTimer > 0;
  player.userData.isInvincible = isRollInvincible;
  const aimDirXZ = { x: -Math.sin(yaw), z: -Math.cos(yaw) };

  updateByronAnimation(player, byronRig, isMoving, dt, elapsed);
  updateBullets(scene, minions, activeBoss, player, isRollInvincible, dt);
  updateEnemies(scene, player, minions, activeBoss, caveSpawners, dt, elapsed, currentWave);

  if (waveSystemReady) {
    if (!isStage2MapActive() && currentWave < BOSS_WAVE) {
      updateLolo(scene, player, minions, caveSpawners, dt, elapsed, enterWave5Boss);
    }
  }

  hudSyncTimer += dt;
  const shouldSyncHud = hudSyncTimer >= 0.15;
  if (shouldSyncHud) {
    hudSyncTimer = 0;
    if (waveSystemReady) {
      updateWaveHud();
    }
  }

  updateSkills(scene, minions, activeBoss, dt);
  updateWorldWeather(scene, player, hemiLight, dirLight, dt, elapsed);

  updateBossBattle(scene, player, activeBoss, dt, elapsed, isRollInvincible, obstacles, arenaCenterPos, aimDirXZ);
  syncStage2CollisionState();

  if (dashCooldown > 0) dashCooldown -= dt;
  let speed = 15;
  if (dashTimer > 0) {
    const rollRatio = dashTimer / 0.46;
    speed = 12 + 26 * rollRatio;
    dashTimer -= dt;
    _moveDir.copy(_rollDir);
    player.rotation.y = Math.atan2(-_rollDir.x, -_rollDir.z);
  }

  const nextX = player.position.x + _moveDir.x * speed * dt;
  if (!checkCollisionAt(nextX, player.position.y, player.position.z)) {
    player.position.x = nextX;
  }

  const nextZ = player.position.z + _moveDir.z * speed * dt;
  if (!checkCollisionAt(player.position.x, player.position.y, nextZ)) {
    player.position.z = nextZ;
  }

  if (isStage2MapActive()) {
    const floorY = getStage2FloorY();
    if (player.position.y < floorY) {
      player.position.y = floorY;
    } else {
      player.position.y += (floorY - player.position.y) * 15 * dt;
    }
  } else if (groundMeshes.length > 0) {
    groundRayTimer += dt;
    const movedSq =
      (player.position.x - lastGroundRayX) * (player.position.x - lastGroundRayX) +
      (player.position.z - lastGroundRayZ) * (player.position.z - lastGroundRayZ);

    // 僅在玩家水平移動超過 0.08m 或尚未取得地面高度時才執行高成本地形 Raycast
    const isFirstGroundSample = cachedGroundY === null;
    if (isFirstGroundSample || movedSq > 0.0064 || groundRayTimer >= 0.25) {
      groundRayTimer = 0;
      lastGroundRayX = player.position.x;
      lastGroundRayZ = player.position.z;
      _rayOrigin.set(player.position.x, player.position.y + 20, player.position.z);
      downRaycaster.set(_rayOrigin, downDir);
      const hits = downRaycaster.intersectObjects(groundMeshes, true);
      if (hits.length > 0) {
        cachedGroundY = hits[0].point.y;
      }
    }

    if (cachedGroundY !== null) {
      if (isFirstGroundSample) {
        // 出生第一幀直接貼合祭壇表面，避免角色先沉在祭壇底座內再慢慢浮上來
        player.position.y = cachedGroundY;
      } else {
        player.position.y += (cachedGroundY - player.position.y) * 15 * dt;
      }
    }
  }

  const camDist = 9.5;
  camera.position.set(
    player.position.x + Math.sin(yaw) * camDist * Math.cos(pitch),
    player.position.y + 2.2 + Math.sin(pitch) * camDist,
    player.position.z + Math.cos(yaw) * camDist * Math.cos(pitch)
  );
  camera.lookAt(player.position.x, player.position.y + 1.6, player.position.z);
  updateCameraShake(camera, dt);

  if (shouldSyncHud) {
    if (posDisplay) {
      posDisplay.textContent = `FPS: ${currentFps} | 位置: (${player.position.x.toFixed(1)}, ${player.position.y.toFixed(1)}, ${player.position.z.toFixed(1)})`;
    }
    if (zoneDisplay) {
      let nextZoneText;
      if (isBossStage3Locked()) {
        nextZoneText = '區域: Stage 3 特徵向量最後一擊 (左鍵測試 / 長按 F 蓄力 3 秒)';
      } else if (isStage2MapActive()) {
        nextZoneText = '區域: Stage 2 線性變換虛空領域';
      } else if (isBloodMoonActive) {
        nextZoneText = `第 ${currentWave}/${BOSS_WAVE} 波 | 天氣: 血月降臨 (按 M 切換)`;
      } else {
        nextZoneText = `區域: 遺跡探索區 (第 ${currentWave}/${BOSS_WAVE} 波 | 按 M 切換血月)`;
      }
      if (nextZoneText !== lastZoneText) {
        lastZoneText = nextZoneText;
        zoneDisplay.textContent = nextZoneText;
      }
    }
  }

  // 陰影相機對齊紋素網格跟隨玩家（Texel Snapping），徹底消除人物移動時陰影鋸齒跳動與閃爍
  if (renderer.shadowMap.enabled && dirLight.castShadow) {
    const texelStep = (SHADOW_FRUSTUM_HALF * 2) / 1024;
    const snapX = Math.round(player.position.x / texelStep) * texelStep;
    const snapZ = Math.round(player.position.z / texelStep) * texelStep;
    dirLight.target.position.set(snapX, player.position.y, snapZ);
    dirLight.position.set(
      snapX + DIR_LIGHT_OFFSET.x,
      player.position.y + DIR_LIGHT_OFFSET.y,
      snapZ + DIR_LIGHT_OFFSET.z
    );
    dirLight.target.updateMatrixWorld();
  }

  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

animate();