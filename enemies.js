// enemies.js — 三階段 Boss 高質感特效與高壓 AI 完整版（程式化貼圖 + 物理碎石粒子 + AAA 蓄力紅圈 + 必中/預判投岩）

import {
  getBossBattleState,
  enterBossPhase2UI,
  attachBossPurpleAura,
  setBossPurpleAuraActive,
  triggerPhase2Burst,
  startSlapTelegraph,
  startSlamTelegraph,
  triggerRoarOrbAttack,
  clearBossTelegraphs,
  isBossInReactionGrace,
  isBossStage2Frenzy,
  setBossRoarHandler,
  damagePlayerFromProjectile
} from './boss_battle.js';
import { getDeformedAttackYaw, getDeformedDirectionXZ } from './skills.js';
import { isStage2MapActive, getStage2FloorY } from './stage2_map.js';
import {
  playBossSlapSound,
  playBossSlamSound,
  playBossFireballSound,
  playExplosionSound,
  playBossRoarSound
} from './audio.js';

export const BOSS_SPAWN_WAVE = 5;
const BOSS_DETECT_RANGE = Infinity;

let bossModel = null;
let bossMixer = null;
let bossActions = {};
let currentAction = null;
let playerRef = null;
let sceneRef = null;

// 追蹤玩家移動速度（供丟石頭預判封位用）
const lastPlayerPos = new THREE.Vector3();
const playerVelocity = new THREE.Vector3();
let hasLastPlayerPos = false;

// Boss 專屬地形高度偵測快取（避免浮空與每幀重複 raycast）
const bossGroundRay = new THREE.Raycaster();
const _bossRayOrigin = new THREE.Vector3();
const _bossRayDown = new THREE.Vector3(0, -1, 0);
let cachedBossGroundY = 0;
let cachedBossGroundX = Infinity;
let cachedBossGroundZ = Infinity;

function getBossGroundY(scene, x, z, forceRefresh = false) {
  if (isStage2MapActive()) {
    return getStage2FloorY();
  }
  const meshes = scene?.userData?.groundMeshes;
  if (meshes && meshes.length > 0) {
    if (forceRefresh || Math.hypot(x - cachedBossGroundX, z - cachedBossGroundZ) > 0.35) {
      _bossRayOrigin.set(x, 25, z);
      bossGroundRay.set(_bossRayOrigin, _bossRayDown);
      const hits = bossGroundRay.intersectObjects(meshes, true);
      if (hits.length > 0) {
        cachedBossGroundY = hits[0].point.y;
        cachedBossGroundX = x;
        cachedBossGroundZ = z;
      }
    }
    return cachedBossGroundY;
  }
  return 0;
}

// Boss 專屬特效、粒子、閃光、巨岩與投射物陣列
const bossVfxList = [];
const bossParticles = [];
const bossFlashLights = [];
const activeBossRocks = [];
const activeBossProjectiles = [];

// ======================== 程式化 Canvas 貼圖快取 ========================
let vfxTextures = null;

function getVfxTextures() {
  if (vfxTextures) return vfxTextures;

  // 1. 柔和發光光暈貼圖（用於粒子、彈幕光暈、火焰尾跡）
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 128;
  glowCanvas.height = 128;
  const gCtx = glowCanvas.getContext('2d');
  const gGrad = gCtx.createRadialGradient(64, 64, 2, 64, 64, 62);
  gGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  gGrad.addColorStop(0.25, 'rgba(255, 240, 200, 0.85)');
  gGrad.addColorStop(0.6, 'rgba(255, 160, 60, 0.35)');
  gGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(glowCanvas);

  // 2. 地面法陣 / 警示環貼圖
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = 256;
  ringCanvas.height = 256;
  const rCtx = ringCanvas.getContext('2d');
  rCtx.translate(128, 128);
  rCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  rCtx.lineWidth = 6;
  rCtx.beginPath();
  rCtx.arc(0, 0, 114, 0, Math.PI * 2);
  rCtx.stroke();

  rCtx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  rCtx.lineWidth = 2;
  rCtx.beginPath();
  rCtx.arc(0, 0, 96, 0, Math.PI * 2);
  rCtx.stroke();

  // 刻度線
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    rCtx.beginPath();
    rCtx.moveTo(Math.cos(a) * 96, Math.sin(a) * 96);
    rCtx.lineTo(Math.cos(a) * 114, Math.sin(a) * 114);
    rCtx.stroke();
  }
  const ringTex = new THREE.CanvasTexture(ringCanvas);

  // 3. 地面灼熱龜裂貼圖（用於 Slam 與巨岩落地）
  const crackCanvas = document.createElement('canvas');
  crackCanvas.width = 256;
  crackCanvas.height = 256;
  const cCtx = crackCanvas.getContext('2d');
  cCtx.translate(128, 128);

  const cGrad = cCtx.createRadialGradient(0, 0, 6, 0, 0, 115);
  cGrad.addColorStop(0, 'rgba(255, 230, 180, 0.85)');
  cGrad.addColorStop(0.35, 'rgba(255, 110, 20, 0.45)');
  cGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  cCtx.fillStyle = cGrad;
  cCtx.beginPath();
  cCtx.arc(0, 0, 115, 0, Math.PI * 2);
  cCtx.fill();

  cCtx.strokeStyle = 'rgba(255, 245, 210, 0.95)';
  cCtx.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    let ang = (i / 10) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    let r = 10;
    cCtx.lineWidth = 4;
    cCtx.beginPath();
    cCtx.moveTo(0, 0);
    for (let seg = 0; seg < 5; seg++) {
      r += 18 + Math.random() * 10;
      ang += (Math.random() - 0.5) * 0.35;
      cCtx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
    }
    cCtx.stroke();
  }
  const crackTex = new THREE.CanvasTexture(crackCanvas);

  // 4. 斬擊月牙刀光貼圖（兩端漸細、中央白熱）
  const slashCanvas = document.createElement('canvas');
  slashCanvas.width = 256;
  slashCanvas.height = 128;
  const sCtx = slashCanvas.getContext('2d');
  const sGrad = sCtx.createLinearGradient(0, 0, 256, 0);
  sGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  sGrad.addColorStop(0.25, 'rgba(255, 255, 255, 0.85)');
  sGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
  sGrad.addColorStop(0.75, 'rgba(255, 255, 255, 0.85)');
  sGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  sCtx.fillStyle = sGrad;
  sCtx.beginPath();
  sCtx.moveTo(0, 64);
  sCtx.quadraticCurveTo(128, 4, 256, 64);
  sCtx.quadraticCurveTo(128, 96, 0, 64);
  sCtx.fill();
  const slashTex = new THREE.CanvasTexture(slashCanvas);

  vfxTextures = { glowTex, ringTex, crackTex, slashTex };
  return vfxTextures;
}

// 共用碎石幾何體（避免重複配置記憶體）
const sharedDebrisGeo = new THREE.DodecahedronGeometry(0.45, 0);

const bossState = {
  currentWave: 1,
  detectRange: BOSS_DETECT_RANGE,
  forceSpawn: false,
  debugKeysBound: false,
  initStarted: false,
  loaded: false,
  hasRoared: false,
  isAttacking: false,
  isArenaRoaring: false,
  attackCooldown: 0,
  rangedCooldown: 0,
  dashAttackCooldown: 2.2,
  attackIndex: 0,
  dashIndex: 0,
  manualOverride: false,
  footOffsetY: 0,
  phase: 1,
  pendingRoarDelay: 0,
  pendingSlapVfxDelay: 0,
  pendingSlamVfxDelay: 0,
  pendingRockDelay: 0,
  chargingRockMesh: null,
  chargeParticleTimer: 0,
  chargeRush: null,
  leapSlam: null,
  stage1AuraGroup: null,
  entranceShown: false,
  attackWatchdog: 0
};

export function getBossModel() {
  return bossModel;
}

export function setCurrentWave(wave) {
  if (typeof wave === 'number' && Number.isFinite(wave)) {
    bossState.currentWave = wave;
  }
}

export function spawnWave5Boss() {
  bossState.forceSpawn = true;
}

export function spawnMinionFromCave(scene, caveSpawners, minions) {
  // 預留小怪接口
}

function resolveCurrentWave(scene, waveArg) {
  if (typeof waveArg === 'number' && Number.isFinite(waveArg)) {
    bossState.currentWave = waveArg;
  } else if (scene?.userData && typeof scene.userData.wave === 'number') {
    bossState.currentWave = scene.userData.wave;
  } else if (typeof window !== 'undefined') {
    if (typeof window.currentWave === 'number') {
      bossState.currentWave = window.currentWave;
    } else if (typeof window.wave === 'number') {
      bossState.currentWave = window.wave;
    }
  }
  return bossState.currentWave;
}

function resolveSpawn4Position(scene, caveSpawners) {
  // 優先使用北方最終 Boss 專屬巨型黑曜石大門（spawn_boss），若無則退回 spawn4
  let bossSpawnObj = scene.getObjectByName('spawn_boss') || scene.getObjectByName('spawn4') || scene.getObjectByName('Spawn4');
  if (!bossSpawnObj) {
    scene.traverse((obj) => {
      if (!bossSpawnObj && typeof obj.name === 'string') {
        const low = obj.name.toLowerCase();
        if (low === 'spawn_boss' || low === 'spawn4') bossSpawnObj = obj;
      }
    });
  }

  if (bossSpawnObj) {
    const pos = new THREE.Vector3();
    bossSpawnObj.getWorldPosition(pos);
    return pos;
  }
  if (caveSpawners && caveSpawners.length >= 4 && caveSpawners[3]) {
    return caveSpawners[3].clone();
  }
  return new THREE.Vector3(0, 0, -108);
}

function hitPlayerFromBoss(player, damage, knockOrigin, knockForce = 6) {
  if (!player) return;
  const isInvincible = Boolean(player.userData?.isInvincible || player.userData?.isRolling);
  if (isInvincible) return;

  damagePlayerFromProjectile(damage, false);

  if (knockOrigin && knockForce > 0) {
    const dx = player.position.x - knockOrigin.x;
    const dz = player.position.z - knockOrigin.z;
    const len = Math.hypot(dx, dz) || 1;
    player.position.x += (dx / len) * knockForce;
    player.position.z += (dz / len) * knockForce;
  }
}

// ======================== 高質感粒子 / 閃光 / 特效工廠 ========================

// 單一複用動態閃光點光源（避免每次爆炸 scene.add/remove PointLight 觸發 WebGL 著色器重新編譯卡頓）
let pooledFlashLight = null;
const pooledFlashState = { life: 0, maxLife: 0.4, startIntensity: 0 };

function spawnFlashLight(scene, pos, colorHex, intensity = 5.5, distance = 28, duration = 0.4) {
  if (!scene) return;
  if (!pooledFlashLight) {
    pooledFlashLight = new THREE.PointLight(colorHex, 0, distance);
    pooledFlashLight.userData.keepInStage2 = true;
    scene.add(pooledFlashLight);
  }
  pooledFlashLight.color.setHex(colorHex);
  pooledFlashLight.distance = distance;
  pooledFlashLight.intensity = intensity;
  pooledFlashLight.position.set(pos.x, pos.y + 2.5, pos.z);
  pooledFlashState.life = duration;
  pooledFlashState.maxLife = Math.max(0.05, duration);
  pooledFlashState.startIntensity = intensity;
}

function spawnSparkParticle(scene, pos, vel, colorHex, size = 1.1, life = 0.55, gravity = 8) {
  const { glowTex } = getVfxTextures();
  const mat = new THREE.SpriteMaterial({
    map: glowTex,
    color: colorHex,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const sprite = new THREE.Sprite(mat);
  sprite.userData.keepInStage2 = true;
  sprite.position.copy(pos);
  sprite.scale.setScalar(size);
  scene.add(sprite);

  bossParticles.push({
    mesh: sprite,
    mat,
    geo: null,
    vx: vel.x,
    vy: vel.y,
    vz: vel.z,
    gravity,
    spin: 0,
    startScale: size,
    life,
    maxLife: life,
    isSprite: true
  });
}

function spawnDebrisBurst(scene, pos, count, colorHex, emissiveHex, speed = 12) {
  for (let i = 0; i < count; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: emissiveHex,
      emissiveIntensity: 0.7,
      roughness: 0.75
    });
    const mesh = new THREE.Mesh(sharedDebrisGeo, mat);
    mesh.userData.keepInStage2 = true;
    const scale = 0.55 + Math.random() * 1.15;
    mesh.scale.setScalar(scale);
    mesh.position.set(
      pos.x + (Math.random() - 0.5) * 1.8,
      pos.y + 0.8 + Math.random() * 1.0,
      pos.z + (Math.random() - 0.5) * 1.8
    );
    scene.add(mesh);

    const ang = Math.random() * Math.PI * 2;
    const spd = speed * (0.45 + Math.random() * 0.85);
    bossParticles.push({
      mesh,
      mat,
      geo: null, // 共用 geometry 不釋放
      vx: Math.cos(ang) * spd,
      vy: 6.5 + Math.random() * 9.5,
      vz: Math.sin(ang) * spd,
      gravity: 24,
      spin: 5 + Math.random() * 7,
      startScale: scale,
      life: 0.7 + Math.random() * 0.45,
      maxLife: 1.15,
      isSprite: false
    });
  }
}

function spawnGroundCrackDecal(scene, pos, radius, colorHex, duration = 2.2) {
  const { crackTex } = getVfxTextures();
  const geo = new THREE.PlaneGeometry(radius * 2.2, radius * 2.2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: crackTex,
    color: colorHex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 95;
  mesh.userData.keepInStage2 = true;
  mesh.position.set(pos.x, pos.y + 0.35, pos.z);
  mesh.rotation.y = Math.random() * Math.PI * 2;
  scene.add(mesh);

  bossVfxList.push({
    mesh,
    geo,
    mat,
    life: duration,
    maxLife: duration,
    onUpdate: (p) => {
      mat.opacity = p < 0.65 ? 0.92 : 0.92 * (1 - (p - 0.65) / 0.35);
    }
  });
}

function spawnRuneShockwave(scene, pos, colorHex, startR, endR, duration, yOffset = 0.55) {
  const { ringTex } = getVfxTextures();
  const geo = new THREE.PlaneGeometry(startR * 2, startR * 2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: ringTex,
    color: colorHex,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 98;
  mesh.userData.keepInStage2 = true;
  mesh.position.set(pos.x, pos.y + yOffset, pos.z);
  scene.add(mesh);

  bossVfxList.push({
    mesh,
    geo,
    mat,
    life: duration,
    maxLife: duration,
    onUpdate: (p) => {
      const s = 1 + (endR / Math.max(0.5, startR) - 1) * Math.pow(p, 0.7);
      mesh.scale.setScalar(s);
      mesh.rotation.y += 0.04;
      mat.opacity = 0.95 * (1 - p);
    }
  });
}

// AAA 蓄力填滿式警示圈（內圈隨時間擴張至外圈 = 落地瞬間）
function spawnFillUpTelegraph(scene, targetPos, radius, duration, colorHex = 0xff2244) {
  const { ringTex } = getVfxTextures();

  // 外圈發光法陣邊界
  const outerGeo = new THREE.PlaneGeometry(radius * 2.1, radius * 2.1);
  outerGeo.rotateX(-Math.PI / 2);
  const outerMat = new THREE.MeshBasicMaterial({
    map: ringTex,
    color: colorHex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.renderOrder = 96;
  outerMesh.userData.keepInStage2 = true;
  outerMesh.position.set(targetPos.x, targetPos.y + 0.45, targetPos.z);
  scene.add(outerMesh);

  bossVfxList.push({
    mesh: outerMesh,
    geo: outerGeo,
    mat: outerMat,
    life: duration,
    maxLife: duration,
    onUpdate: (p) => {
      outerMesh.rotation.y += 0.03;
      outerMat.opacity = 0.75 + Math.sin(p * Math.PI * 8) * 0.2;
    }
  });

  // 內圈填滿進度圓盤
  const fillGeo = new THREE.CircleGeometry(radius, 36);
  fillGeo.rotateX(-Math.PI / 2);
  const fillMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    depthTest: false
  });
  const fillMesh = new THREE.Mesh(fillGeo, fillMat);
  fillMesh.renderOrder = 95;
  fillMesh.userData.keepInStage2 = true;
  fillMesh.position.set(targetPos.x, targetPos.y + 0.42, targetPos.z);
  fillMesh.scale.setScalar(0.05);
  scene.add(fillMesh);

  bossVfxList.push({
    mesh: fillMesh,
    geo: fillGeo,
    mat: fillMat,
    life: duration,
    maxLife: duration,
    onUpdate: (p) => {
      fillMesh.scale.setScalar(0.05 + 0.95 * p);
      fillMat.opacity = 0.25 + p * 0.45;
    }
  });
}

// 1. Slap 裂空橫掃：白熱核心 + 烈焰/紫焰月牙刀光波 + 火星
function spawnSlapSlashWave(scene, boss, baseYaw, isP2) {
  const { slashTex } = getVfxTextures();
  const outerColor = isP2 ? 0xd946ef : 0xff6b00;
  const pY = playerRef ? playerRef.position.y : boss.position.y;
  spawnFlashLight(scene, boss.position, outerColor, 5, 22, 0.3);

  const angles = isP2 ? [-0.34, 0, 0.34] : [0];
  angles.forEach((offsetAng) => {
    const yaw = baseYaw + offsetAng;
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);

    const group = new THREE.Group();
    group.userData.keepInStage2 = true;

    // 外層烈焰刀光
    const outerGeo = new THREE.PlaneGeometry(8.5, 4.2);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      map: slashTex,
      color: outerColor,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const outerBlade = new THREE.Mesh(outerGeo, outerMat);
    group.add(outerBlade);

    // 內層白熱核心刀光
    const coreGeo = new THREE.PlaneGeometry(6.8, 2.0);
    coreGeo.rotateX(-Math.PI / 2);
    const coreMat = new THREE.MeshBasicMaterial({
      map: slashTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const coreBlade = new THREE.Mesh(coreGeo, coreMat);
    coreBlade.position.y = 0.1;
    group.add(coreBlade);

    group.position.set(boss.position.x + dirX * 3.5, pY + 2.0, boss.position.z + dirZ * 3.5);
    group.rotation.y = yaw;
    scene.add(group);

    activeBossProjectiles.push({
      mesh: group,
      geos: [outerGeo, coreGeo],
      mats: [outerMat, coreMat],
      vx: dirX * (isP2 ? 32 : 26),
      vz: dirZ * (isP2 ? 32 : 26),
      hitRadius: 3.4,
      damage: isP2 ? 22 : 16,
      life: 1.35,
      maxLife: 1.35,
      knockForce: 7,
      trailColor: outerColor,
      trailTimer: 0
    });
  });
}

// 2. Slam 裂地重擊：裂地印記 + 能量光柱 + 碎石飛濺 + 輻射火柱波
function spawnSlamImpactVfx(scene, pos, isP2) {
  const mainColor = isP2 ? 0xd946ef : 0xff7b00;
  const subColor = isP2 ? 0xf43f5e : 0xff2a00;

  spawnFlashLight(scene, pos, mainColor, 8.5, 38, 0.55);
  window.triggerCameraShake?.(isP2 ? 0.52 : 0.36, 0.36);
  spawnGroundCrackDecal(scene, pos, isP2 ? 12 : 9.5, mainColor, 2.5);
  spawnRuneShockwave(scene, pos, mainColor, 2.5, isP2 ? 20 : 15, 0.75, 0.55);
  spawnRuneShockwave(scene, pos, 0xffffff, 1.5, isP2 ? 14 : 10.5, 0.5, 0.75);
  spawnDebrisBurst(scene, pos, isP2 ? 26 : 18, isP2 ? 0x3b0764 : 0x334155, mainColor, 14);

  // 噴發 18 顆上升火星
  for (let i = 0; i < 18; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 4 + Math.random() * 10;
    spawnSparkParticle(
      scene,
      new THREE.Vector3(pos.x, pos.y + 1.0, pos.z),
      new THREE.Vector3(Math.cos(ang) * spd, 8 + Math.random() * 10, Math.sin(ang) * spd),
      i % 2 === 0 ? mainColor : 0xfff3c4,
      1.6 + Math.random() * 1.2,
      0.65,
      12
    );
  }

  // 中心能量光柱
  const pillarGeo = new THREE.CylinderGeometry(1.8, 4.2, 20, 18, 1, true);
  const pillarMat = new THREE.MeshBasicMaterial({
    color: mainColor,
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.userData.keepInStage2 = true;
  pillar.position.set(pos.x, pos.y + 10, pos.z);
  scene.add(pillar);

  bossVfxList.push({
    mesh: pillar,
    geo: pillarGeo,
    mat: pillarMat,
    life: 0.65,
    maxLife: 0.65,
    onUpdate: (p) => {
      pillar.scale.set(1 + p * 1.5, 1 - p * 0.35, 1 + p * 1.5);
      pillarMat.opacity = 0.75 * (1 - p);
    }
  });

  // 向四周推進的裂地火柱（帶發光光暈）
  const { glowTex } = getVfxTextures();
  const spikeCount = isP2 ? 10 : 6;
  for (let i = 0; i < spikeCount; i++) {
    const ang = (i / spikeCount) * Math.PI * 2;
    const dirX = Math.sin(ang);
    const dirZ = Math.cos(ang);

    const group = new THREE.Group();
    group.userData.keepInStage2 = true;

    const spikeGeo = new THREE.ConeGeometry(1.1, 5.2, 7);
    const spikeMat = new THREE.MeshBasicMaterial({
      color: subColor,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const spikeMesh = new THREE.Mesh(spikeGeo, spikeMat);
    spikeMesh.position.y = 2.4;
    group.add(spikeMesh);

    const haloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: mainColor,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.y = 2.2;
    halo.scale.setScalar(5.5);
    group.add(halo);

    group.position.set(pos.x + dirX * 2.5, pos.y, pos.z + dirZ * 2.5);
    scene.add(group);

    activeBossProjectiles.push({
      mesh: group,
      geos: [spikeGeo],
      mats: [spikeMat, haloMat],
      vx: dirX * (isP2 ? 23 : 18),
      vz: dirZ * (isP2 ? 23 : 18),
      hitRadius: 2.2,
      damage: isP2 ? 20 : 14,
      life: 1.35,
      maxLife: 1.35,
      knockForce: 6.5,
      trailColor: mainColor,
      trailTimer: 0
    });
  }
}

// 3. Roar 虛空咆哮：三層法陣音波 + 帶光暈與拖尾的環形彈幕
function spawnRoarSonicAndBarrage(scene, boss, isP2) {
  const { glowTex } = getVfxTextures();
  const pY = playerRef ? playerRef.position.y : boss.position.y;
  const origin = new THREE.Vector3(boss.position.x, pY, boss.position.z);
  const color = isP2 ? 0xe879f9 : 0x38bdf8;

  spawnFlashLight(scene, origin, color, 6.5, 32, 0.45);
  spawnRuneShockwave(scene, origin, color, 2.0, 24, 0.7, 1.8);
  spawnRuneShockwave(scene, origin, 0xffffff, 1.2, 17, 0.5, 2.5);

  const orbCount = isP2 ? 14 : 8;
  for (let i = 0; i < orbCount; i++) {
    const ang = (i / orbCount) * Math.PI * 2;
    const dirX = Math.sin(ang);
    const dirZ = Math.cos(ang);

    const group = new THREE.Group();
    group.userData.keepInStage2 = true;

    const coreGeo = new THREE.SphereGeometry(0.65, 10, 8);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    group.add(new THREE.Mesh(coreGeo, coreMat));

    const haloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: isP2 ? 0xf43f5e : 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(isP2 ? 4.2 : 3.4);
    group.add(halo);

    group.position.set(origin.x + dirX * 2.5, pY + 2.0, origin.z + dirZ * 2.5);
    scene.add(group);

    activeBossProjectiles.push({
      mesh: group,
      geos: [coreGeo],
      mats: [coreMat, haloMat],
      vx: dirX * (isP2 ? 25 : 19),
      vz: dirZ * (isP2 ? 25 : 19),
      hitRadius: 1.9,
      damage: isP2 ? 18 : 13,
      life: 2.0,
      maxLife: 2.0,
      knockForce: 4.5,
      trailColor: color,
      trailTimer: 0
    });
  }
}

// 4. ThrowRock 拋物線巨岩（附帶發光核心與 AAA 蓄力紅圈）
function launchBossRockProjectile(scene, startPos, targetPos, isP2) {
  const { glowTex } = getVfxTextures();
  const radius = isP2 ? 1.85 : 1.55;

  const group = new THREE.Group();
  group.userData.keepInStage2 = true;

  const geo = new THREE.DodecahedronGeometry(radius, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: isP2 ? 0x3b0764 : 0x1e293b,
    emissive: isP2 ? 0xd946ef : 0xff4500,
    emissiveIntensity: 1.4,
    roughness: 0.45
  });
  const rockMesh = new THREE.Mesh(geo, mat);
  rockMesh.castShadow = false;
  group.add(rockMesh);

  const haloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: isP2 ? 0xe879f9 : 0xff7b00,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(radius * 4.2);
  group.add(halo);

  group.position.copy(startPos);
  scene.add(group);

  const flightTime = isP2 ? 0.82 : 0.95;
  const impactRadius = isP2 ? 6.2 : 5.2;
  spawnFillUpTelegraph(scene, targetPos, impactRadius, flightTime, isP2 ? 0xe879f9 : 0xff2244);

  activeBossRocks.push({
    mesh: group,
    rockMesh,
    geo,
    mats: [mat, haloMat],
    startPos: startPos.clone(),
    targetPos: targetPos.clone(),
    elapsed: 0,
    duration: flightTime,
    arcHeight: Math.min(14, Math.max(6.5, startPos.distanceTo(targetPos) * 0.28)),
    impactRadius,
    damage: isP2 ? 26 : 20,
    isP2,
    trailTimer: 0
  });
}

function clearChargingRock(scene) {
  if (bossState.chargingRockMesh) {
    scene?.remove(bossState.chargingRockMesh);
    bossState.chargingRockMesh.traverse((c) => {
      c.geometry?.dispose();
      c.material?.dispose();
    });
    bossState.chargingRockMesh = null;
  }
}

function clearAllBossProjectilesAndVfx(scene) {
  clearChargingRock(scene);

  for (let i = activeBossRocks.length - 1; i >= 0; i--) {
    const r = activeBossRocks[i];
    scene?.remove(r.mesh);
    r.geo?.dispose();
    r.mats?.forEach((m) => m.dispose());
  }
  activeBossRocks.length = 0;

  for (let i = activeBossProjectiles.length - 1; i >= 0; i--) {
    const p = activeBossProjectiles[i];
    scene?.remove(p.mesh);
    p.geos?.forEach((g) => g.dispose());
    p.mats?.forEach((m) => m.dispose());
  }
  activeBossProjectiles.length = 0;

  for (let i = bossVfxList.length - 1; i >= 0; i--) {
    const v = bossVfxList[i];
    scene?.remove(v.mesh);
    v.geo?.dispose();
    v.mat?.dispose();
  }
  bossVfxList.length = 0;

  for (let i = bossParticles.length - 1; i >= 0; i--) {
    const p = bossParticles[i];
    scene?.remove(p.mesh);
    p.mat?.dispose();
  }
  bossParticles.length = 0;

  if (pooledFlashLight) {
    pooledFlashLight.intensity = 0;
    pooledFlashState.life = 0;
  }
  bossFlashLights.length = 0;
}

function updateBossProjectilesAndVfx(scene, player, dt) {
  // 1. 蓄力中的巨岩（向內吸聚能量粒子）
  if (bossState.chargingRockMesh && bossModel) {
    const yaw = getDeformedAttackYaw(bossModel, bossModel.rotation.y);
    bossState.chargingRockMesh.position.set(
      bossModel.position.x + Math.sin(yaw) * 3.0,
      (player ? player.position.y : bossModel.position.y) + 5.2,
      bossModel.position.z + Math.cos(yaw) * 3.0
    );
    bossState.chargingRockMesh.rotation.x += dt * 4.5;
    bossState.chargingRockMesh.rotation.y += dt * 5.5;

    bossState.chargeParticleTimer += dt;
    if (bossState.chargeParticleTimer >= 0.05) {
      bossState.chargeParticleTimer = 0;
      const offset = new THREE.Vector3(
        (Math.random() - 0.5) * 7,
        (Math.random() - 0.5) * 7,
        (Math.random() - 0.5) * 7
      );
      const spawnP = bossState.chargingRockMesh.position.clone().add(offset);
      const inwardVel = offset.multiplyScalar(-2.4);
      spawnSparkParticle(
        scene,
        spawnP,
        inwardVel,
        bossState.phase === 2 ? 0xe879f9 : 0xff7b00,
        1.4,
        0.38,
        0
      );
    }
  }

  // 2. 飛行中的拋物線巨岩 + 火焰尾跡
  for (let i = activeBossRocks.length - 1; i >= 0; i--) {
    const r = activeBossRocks[i];
    r.elapsed += dt;
    r.trailTimer += dt;
    const t = Math.min(1, r.elapsed / r.duration);

    r.mesh.position.lerpVectors(r.startPos, r.targetPos, t);
    r.mesh.position.y += Math.sin(t * Math.PI) * r.arcHeight;
    r.rockMesh.rotation.x += dt * 7;
    r.rockMesh.rotation.z += dt * 6;

    if (r.trailTimer >= 0.035) {
      r.trailTimer = 0;
      spawnSparkParticle(
        scene,
        r.mesh.position.clone(),
        new THREE.Vector3((Math.random() - 0.5) * 2, 1.5, (Math.random() - 0.5) * 2),
        r.isP2 ? 0xe879f9 : 0xff6b00,
        r.isP2 ? 2.4 : 1.9,
        0.35,
        0
      );
    }

    if (t >= 1) {
      playExplosionSound();
      const impactColor = r.isP2 ? 0xd946ef : 0xff5500;
      spawnFlashLight(scene, r.targetPos, impactColor, 7, 30, 0.45);
      spawnGroundCrackDecal(scene, r.targetPos, r.impactRadius * 0.9, impactColor, 2.0);
      spawnRuneShockwave(scene, r.targetPos, impactColor, 1.2, r.impactRadius + 1.5, 0.5, 0.5);
      spawnDebrisBurst(scene, r.targetPos, 16, r.isP2 ? 0x3b0764 : 0x334155, impactColor, 12);

      for (let k = 0; k < 12; k++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 4 + Math.random() * 8;
        spawnSparkParticle(
          scene,
          new THREE.Vector3(r.targetPos.x, r.targetPos.y + 0.8, r.targetPos.z),
          new THREE.Vector3(Math.cos(a) * spd, 6 + Math.random() * 8, Math.sin(a) * spd),
          k % 2 === 0 ? impactColor : 0xfff3c4,
          1.8,
          0.55,
          12
        );
      }

      if (player) {
        const hitDist = Math.hypot(
          player.position.x - r.targetPos.x,
          player.position.z - r.targetPos.z
        );
        if (hitDist <= r.impactRadius) {
          hitPlayerFromBoss(player, r.damage, r.targetPos, 6.5);
        }
      }

      scene.remove(r.mesh);
      r.geo.dispose();
      r.mats.forEach((m) => m.dispose());
      activeBossRocks.splice(i, 1);
    }
  }

  // 3. 高速投射物（斬擊波 / 裂地火柱 / 環形彈幕）
  for (let i = activeBossProjectiles.length - 1; i >= 0; i--) {
    const p = activeBossProjectiles[i];
    p.life -= dt;
    p.trailTimer += dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.z += p.vz * dt;

    if (p.trailTimer >= 0.045) {
      p.trailTimer = 0;
      spawnSparkParticle(
        scene,
        new THREE.Vector3(p.mesh.position.x, p.mesh.position.y + 1.0, p.mesh.position.z),
        new THREE.Vector3((Math.random() - 0.5) * 3, 2.5, (Math.random() - 0.5) * 3),
        p.trailColor,
        1.6,
        0.3,
        2
      );
    }

    let hit = false;
    if (player) {
      const dist = Math.hypot(
        player.position.x - p.mesh.position.x,
        player.position.z - p.mesh.position.z
      );
      if (dist <= p.hitRadius) {
        hitPlayerFromBoss(player, p.damage, p.mesh.position, p.knockForce);
        hit = true;
      }
    }

    if (hit || p.life <= 0) {
      scene.remove(p.mesh);
      p.geos.forEach((g) => g.dispose());
      p.mats.forEach((m) => m.dispose());
      activeBossProjectiles.splice(i, 1);
    }
  }

  // 4. 物理碎石與火星粒子更新
  for (let i = bossParticles.length - 1; i >= 0; i--) {
    const p = bossParticles[i];
    p.life -= dt;
    p.vy -= p.gravity * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;

    const ratio = Math.max(0, p.life / p.maxLife);
    if (p.isSprite) {
      p.mat.opacity = ratio * 0.95;
      p.mesh.scale.setScalar(p.startScale * (0.3 + ratio * 0.7));
    } else {
      p.mesh.rotation.x += p.spin * dt;
      p.mesh.rotation.y += p.spin * 0.8 * dt;
      p.mesh.scale.setScalar(p.startScale * Math.min(1, ratio * 2));
    }

    if (p.life <= 0) {
      scene.remove(p.mesh);
      p.mat.dispose();
      bossParticles.splice(i, 1);
    }
  }

  // 5. 動態閃光衰減（複用單一 PointLight，零著色器重編譯）
  if (pooledFlashLight && pooledFlashState.life > 0) {
    pooledFlashState.life = Math.max(0, pooledFlashState.life - dt);
    pooledFlashLight.intensity =
      pooledFlashState.startIntensity * (pooledFlashState.life / pooledFlashState.maxLife);
  }

  // 6. 其他 VFX 更新
  for (let i = bossVfxList.length - 1; i >= 0; i--) {
    const v = bossVfxList[i];
    v.life -= dt;
    const p = 1 - Math.max(0, v.life) / v.maxLife;
    if (v.onUpdate) v.onUpdate(p);

    if (v.life <= 0) {
      scene.remove(v.mesh);
      v.geo?.dispose();
      v.mat?.dispose();
      bossVfxList.splice(i, 1);
    }
  }
}

// ======================== 第一階段 Boss 登場氣場與常駐威壓光環 ========================

function attachStage1BossAura(scene, boss) {
  if (bossState.stage1AuraGroup) return bossState.stage1AuraGroup;
  const { ringTex } = getVfxTextures();
  const group = new THREE.Group();
  group.userData.keepInStage2 = true;

  // 腳下旋轉深紅金威壓法陣
  const ringGeo = new THREE.PlaneGeometry(13.5, 13.5);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    map: ringTex,
    color: 0xd97706,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const outerRing = new THREE.Mesh(ringGeo, ringMat);
  outerRing.position.y = 0.25;
  group.add(outerRing);

  const innerGeo = new THREE.PlaneGeometry(8.5, 8.5);
  innerGeo.rotateX(-Math.PI / 2);
  const innerMat = new THREE.MeshBasicMaterial({
    map: ringTex,
    color: 0xef4444,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const innerRing = new THREE.Mesh(innerGeo, innerMat);
  innerRing.position.y = 0.28;
  group.add(innerRing);

  // 第一階段深紅金背光點光源（強化金屬岩石輪廓與壓迫感）
  const rimLight = new THREE.PointLight(0xff4500, 3.6, 26);
  rimLight.position.set(0, 4.5, 0);
  group.add(rimLight);

  group.userData = { keepInStage2: true, outerRing, innerRing, rimLight };
  group.position.set(boss.position.x, boss.position.y - bossState.footOffsetY, boss.position.z);
  scene.add(group);
  bossState.stage1AuraGroup = group;
  return group;
}

function setStage1AuraVisible(visible) {
  if (bossState.stage1AuraGroup) {
    bossState.stage1AuraGroup.visible = visible;
  }
}

function updateStage1BossAura(dt, elapsed) {
  const grp = bossState.stage1AuraGroup;
  if (!grp || !bossModel) return;
  const shouldShow = bossState.phase === 1 && bossModel.visible;
  grp.visible = shouldShow;
  if (!shouldShow) return;

  const baseY = getBossGroundY(sceneRef, bossModel.position.x, bossModel.position.z);
  grp.position.set(bossModel.position.x, baseY, bossModel.position.z);
  const { outerRing, innerRing, rimLight } = grp.userData;
  if (outerRing) outerRing.rotation.y += dt * 0.55;
  if (innerRing) innerRing.rotation.y -= dt * 0.95;
  if (rimLight) rimLight.intensity = 3.2 + Math.sin(elapsed * 3.8) * 0.8;
}

function showBossEntranceBanner() {
  if (typeof document === 'undefined' || bossState.entranceShown) return;
  bossState.entranceShown = true;

  let banner = document.getElementById('boss-entrance-banner');
  if (banner) banner.remove();

  banner = document.createElement('div');
  banner.id = 'boss-entrance-banner';
  banner.style.cssText = `
    position: fixed;
    left: 50%;
    top: 26%;
    transform: translate(-50%, -50%) scale(0.96);
    z-index: 60;
    pointer-events: none;
    text-align: center;
    opacity: 0;
    transition: opacity 0.65s ease, transform 0.85s ease;
    font-family: 'Cinzel', 'Noto Serif TC', Georgia, serif;
  `;
  banner.innerHTML = `
    <div style="width:420px;max-width:80vw;height:1px;margin:0 auto 10px;background:linear-gradient(90deg,transparent,rgba(245,158,11,0.9),transparent);"></div>
    <div style="font-size:12px;letter-spacing:0.42em;color:rgba(253,224,71,0.85);text-shadow:0 0 12px rgba(234,88,12,0.8);margin-bottom:6px;">
      LORD OF THE LINEAR REALM
    </div>
    <div style="font-size:34px;font-weight:700;letter-spacing:0.24em;color:#fef3c7;text-shadow:0 2px 18px rgba(220,38,38,0.9),0 0 32px rgba(245,158,11,0.7);">
      矩陣巨岩領主
    </div>
    <div style="width:420px;max-width:80vw;height:1px;margin:10px auto 0;background:linear-gradient(90deg,transparent,rgba(245,158,11,0.9),transparent);"></div>
  `;
  document.body.appendChild(banner);

  requestAnimationFrame(() => {
    banner.style.opacity = '1';
    banner.style.transform = 'translate(-50%, -50%) scale(1.0)';
  });

  setTimeout(() => {
    banner.style.opacity = '0';
    banner.style.transform = 'translate(-50%, -52%) scale(1.03)';
  }, 2600);

  setTimeout(() => {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
  }, 3500);
}

function triggerBossEntranceStaging(scene, boss) {
  if (!scene || !boss) return;
  const basePos = new THREE.Vector3(
    boss.position.x,
    playerRef ? playerRef.position.y : (boss.position.y - bossState.footOffsetY),
    boss.position.z
  );

  // 降臨震懾音效（重擊 + 巨獸咆哮）與鏡頭震動
  playBossSlamSound();
  window.triggerCameraShake?.(0.58, 0.75);
  setTimeout(() => playBossRoarSound(), 180);

  // 垂直暗紅金降臨光柱
  const pillarGeo = new THREE.CylinderGeometry(2.6, 5.2, 34, 20, 1, true);
  const pillarMat = new THREE.MeshBasicMaterial({
    color: 0xd97706,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.userData.keepInStage2 = true;
  pillar.position.set(basePos.x, basePos.y + 17, basePos.z);
  scene.add(pillar);

  bossVfxList.push({
    mesh: pillar,
    geo: pillarGeo,
    mat: pillarMat,
    life: 1.55,
    maxLife: 1.55,
    onUpdate: (p) => {
      pillar.scale.set(1 + p * 0.9, 1, 1 + p * 0.9);
      pillarMat.opacity = 0.78 * (1 - p);
    }
  });

  // 三重擴散法陣衝擊波 + 碎石噴發 + 劇烈閃光
  spawnFlashLight(scene, basePos, 0xff5500, 10.0, 48, 0.9);
  spawnRuneShockwave(scene, basePos, 0xf59e0b, 2.5, 24, 1.05, 0.45);
  spawnRuneShockwave(scene, basePos, 0xef4444, 1.8, 17, 0.8, 0.65);
  spawnRuneShockwave(scene, basePos, 0xfef3c7, 1.2, 12, 0.55, 0.85);
  spawnDebrisBurst(scene, basePos, 24, 0x334155, 0xff5500, 16);

  // 艾爾登法環風格 Boss 登場標題橫幅
  showBossEntranceBanner();
}

// ======================== Boss 位移型攻擊（衝鋒突襲 / 躍空重壓） ========================

function spawnChargeLaneTelegraph(scene, origin, dirX, dirZ, length, width, duration, colorHex) {
  const group = new THREE.Group();
  group.userData.keepInStage2 = true;
  group.position.set(origin.x, origin.y + 0.35, origin.z);
  group.rotation.y = Math.atan2(dirX, dirZ);

  const laneGeo = new THREE.PlaneGeometry(width, length);
  laneGeo.rotateX(-Math.PI / 2);
  const laneMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const laneMesh = new THREE.Mesh(laneGeo, laneMat);
  laneMesh.position.z = length * 0.5;
  laneMesh.renderOrder = 95;
  group.add(laneMesh);

  // 兩側高亮邊線
  const edgeGeo = new THREE.PlaneGeometry(0.32, length);
  edgeGeo.rotateX(-Math.PI / 2);
  const edgeMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending
  });
  const leftEdge = new THREE.Mesh(edgeGeo, edgeMat);
  leftEdge.position.set(-width * 0.5, 0.02, length * 0.5);
  const rightEdge = new THREE.Mesh(edgeGeo, edgeMat);
  rightEdge.position.set(width * 0.5, 0.02, length * 0.5);
  group.add(leftEdge, rightEdge);

  scene.add(group);
  bossVfxList.push({
    mesh: group,
    geo: null,
    mat: null,
    life: duration,
    maxLife: duration,
    onUpdate: (p) => {
      const pulse = 0.65 + Math.sin(p * Math.PI * 10) * 0.35;
      laneMat.opacity = 0.34 * pulse * (1 - p * 0.3);
      edgeMat.opacity = 0.8 * (1 - p * 0.5);
      if (p >= 0.99) {
        laneGeo.dispose();
        laneMat.dispose();
        edgeGeo.dispose();
        edgeMat.dispose();
      }
    }
  });
}

function resetBossCombatStateOnRevive() {
  if (!bossState.loaded || !bossModel) return;
  bossState.isAttacking = false;
  bossState.isArenaRoaring = false;
  bossState.manualOverride = false;
  bossState.attackWatchdog = 0;
  bossState.pendingRoarDelay = 0;
  bossState.pendingSlapVfxDelay = 0;
  bossState.pendingSlamVfxDelay = 0;
  bossState.pendingRockDelay = 0;
  bossState.attackCooldown = 0.85;
  bossState.rangedCooldown = 1.2;
  bossState.dashAttackCooldown = 2.2;
  cancelBossDisplacement();
  clearChargingRock(sceneRef);
  clearBossTelegraphs(sceneRef);
  clearAllBossProjectilesAndVfx(sceneRef);
  playBossAction('run', 0.2, true);
}

if (typeof window !== 'undefined') {
  window.__MATRIX_RESET_BOSS_ON_REVIVE__ = resetBossCombatStateOnRevive;
}

function cancelBossDisplacement() {
  bossState.chargeRush = null;
  bossState.leapSlam = null;
  if (bossModel && sceneRef) {
    const gY = getBossGroundY(sceneRef, bossModel.position.x, bossModel.position.z, true);
    bossModel.position.y = gY + bossState.footOffsetY;
  }
}

function startChargeRush(scene, player) {
  if (!bossModel || !player) return;
  const isP2 = bossState.phase === 2;
  const dx = player.position.x - bossModel.position.x;
  const dz = player.position.z - bossModel.position.z;
  const len = Math.hypot(dx, dz) || 1;
  const dirX = dx / len;
  const dirZ = dz / len;

  bossModel.rotation.y = Math.atan2(dirX, dirZ);
  bossState.isAttacking = true;
  bossState.dashAttackCooldown = (isP2 ? 4.4 : 6.0) * (isBossStage2Frenzy() ? 0.72 : 1);

  const windupDuration = isP2 ? 0.40 : 0.48;
  const dashDuration = isP2 ? 0.52 : 0.56;
  const dashSpeed = isP2 ? 52.0 : 45.0;
  const laneLen = dashSpeed * dashDuration;
  const origin = new THREE.Vector3(bossModel.position.x, player.position.y, bossModel.position.z);

  spawnChargeLaneTelegraph(scene, origin, dirX, dirZ, laneLen, 5.2, windupDuration + 0.12, isP2 ? 0xd946ef : 0xff2244);
  playBossRoarSound();
  playBossAction('run', 0.1, true, 0.85);

  bossState.chargeRush = {
    phase: 'windup',
    timer: windupDuration,
    dashDuration,
    dirX,
    dirZ,
    speed: dashSpeed,
    hitPlayer: false,
    trailTimer: 0,
    isP2
  };
}

function startLeapSlam(scene, player) {
  if (!bossModel || !player) return;
  const isP2 = bossState.phase === 2;
  const startPos = bossModel.position.clone();

  let dx = player.position.x - startPos.x;
  let dz = player.position.z - startPos.z;
  const dist = Math.hypot(dx, dz) || 1;
  const maxJumpDist = isP2 ? 34 : 30;
  const jumpDist = Math.min(dist, maxJumpDist);
  const dirX = dx / dist;
  const dirZ = dz / dist;

  const targetX = startPos.x + dirX * jumpDist;
  const targetZ = startPos.z + dirZ * jumpDist;
  const landingFloorY = getBossGroundY(scene, targetX, targetZ, true);
  const startFloorY = getBossGroundY(scene, startPos.x, startPos.z, true);
  const startBaseY = startFloorY + bossState.footOffsetY;
  const targetBaseY = landingFloorY + bossState.footOffsetY;

  const targetPos = new THREE.Vector3(targetX, targetBaseY, targetZ);

  bossModel.rotation.y = Math.atan2(dirX, dirZ);
  bossState.isAttacking = true;
  bossState.dashAttackCooldown = (isP2 ? 4.8 : 6.6) * (isBossStage2Frenzy() ? 0.72 : 1);

  const duration = isP2 ? 0.76 : 0.86;
  const radius = isP2 ? 10.5 : 8.8;
  const landingGround = new THREE.Vector3(targetX, landingFloorY, targetZ);

  spawnFillUpTelegraph(scene, landingGround, radius, duration, isP2 ? 0xd946ef : 0xff3322);
  spawnRuneShockwave(scene, new THREE.Vector3(startPos.x, startFloorY, startPos.z), isP2 ? 0xd946ef : 0xff7b00, 1.8, 9, 0.45, 0.4);
  playBossAction('slam', 0.12, true, 1.35);

  bossState.leapSlam = {
    timer: 0,
    duration,
    startPos,
    targetPos,
    startBaseY,
    targetBaseY,
    landingFloorY,
    peakHeight: isP2 ? 12.5 : 10.5,
    radius,
    isP2
  };
}

function updateBossDisplacementAttacks(scene, player, dt) {
  // 1. 衝鋒突襲更新
  if (bossState.chargeRush) {
    const cr = bossState.chargeRush;
    if (cr.phase === 'windup') {
      cr.timer -= dt;
      if (cr.timer <= 0) {
        cr.phase = 'dash';
        cr.timer = cr.dashDuration;
        playBossAction('run', 0.08, true, cr.isP2 ? 2.4 : 2.1);
      }
      return true;
    }

    if (cr.phase === 'dash') {
      cr.timer -= dt;
      bossModel.position.x += cr.dirX * cr.speed * dt;
      bossModel.position.z += cr.dirZ * cr.speed * dt;
      bossModel.position.y = getBossGroundY(scene, bossModel.position.x, bossModel.position.z) + bossState.footOffsetY;

      // 衝鋒火花尾跡
      cr.trailTimer -= dt;
      if (cr.trailTimer <= 0) {
        cr.trailTimer = 0.035;
        spawnSparkParticle(
          scene,
          new THREE.Vector3(
            bossModel.position.x + (Math.random() - 0.5) * 2.4,
            player.position.y + 1.2 + Math.random() * 1.4,
            bossModel.position.z + (Math.random() - 0.5) * 2.4
          ),
          new THREE.Vector3(-cr.dirX * 6, 3 + Math.random() * 4, -cr.dirZ * 6),
          cr.isP2 ? 0xe879f9 : 0xff7b00,
          2.0,
          0.38,
          6
        );
      }

      // 衝撞命中判定
      if (!cr.hitPlayer && player) {
        const hitDist = Math.hypot(player.position.x - bossModel.position.x, player.position.z - bossModel.position.z);
        if (hitDist <= 4.6) {
          cr.hitPlayer = true;
          hitPlayerFromBoss(player, cr.isP2 ? 24 : 18, bossModel.position, 9);
          playBossSlapSound();
          window.triggerCameraShake?.(0.45, 0.3);
        }
      }

      if (cr.timer <= 0) {
        // 衝鋒收尾近戰斬擊波
        const yaw = Math.atan2(cr.dirX, cr.dirZ);
        playBossSlapSound();
        spawnSlapSlashWave(scene, bossModel, yaw, cr.isP2);
        bossState.chargeRush = null;
        bossState.isAttacking = false;
        bossState.attackCooldown = cr.isP2 ? 0.45 : 0.72;
        playBossAction('run', 0.16);
      }
      return true;
    }
  }

  // 2. 躍空重壓更新
  if (bossState.leapSlam) {
    const ls = bossState.leapSlam;
    ls.timer += dt;
    const t = Math.min(1, ls.timer / ls.duration);

    bossModel.position.x = ls.startPos.x + (ls.targetPos.x - ls.startPos.x) * t;
    bossModel.position.z = ls.startPos.z + (ls.targetPos.z - ls.startPos.z) * t;
    const interpBaseY = ls.startBaseY + (ls.targetBaseY - ls.startBaseY) * t;
    bossModel.position.y = interpBaseY + Math.sin(t * Math.PI) * ls.peakHeight;

    if (t >= 1) {
      bossModel.position.set(ls.targetPos.x, ls.targetBaseY, ls.targetPos.z);
      const impactPos = new THREE.Vector3(ls.targetPos.x, ls.landingFloorY, ls.targetPos.z);
      playBossSlamSound();
      spawnSlamImpactVfx(scene, impactPos, ls.isP2);

      if (player) {
        const d = Math.hypot(player.position.x - impactPos.x, player.position.z - impactPos.z);
        if (d <= ls.radius) {
          hitPlayerFromBoss(player, ls.isP2 ? 28 : 22, impactPos, 10);
        }
      }

      bossState.leapSlam = null;
      bossState.isAttacking = false;
      bossState.attackCooldown = ls.isP2 ? 0.5 : 0.8;
      playBossAction('run', 0.18);
    }
    return true;
  }

  return false;
}

// ======================== Boss 初始化與 AI ========================

function initTestBoss(scene, spawnPos) {
  bossState.initStarted = true;
  sceneRef = scene;
  const loader = new THREE.GLTFLoader();

  if (typeof MeshoptDecoder !== 'undefined') {
    loader.setMeshoptDecoder(MeshoptDecoder);
  }

  loader.load(
    'boss.glb',
    (gltf) => {
      bossModel = gltf.scene;
      bossModel.userData.keepInStage2 = true;

      bossModel.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          child.frustumCulled = false;

          const materials = Array.isArray(child.material) ? child.material : [child.material];
          materials.forEach((mat) => {
            if (!mat) return;
            mat.transparent = false;
            mat.depthWrite = true;
            mat.needsUpdate = true;
          });
        }
      });

      const rawBox = new THREE.Box3().setFromObject(bossModel);
      const rawSize = new THREE.Vector3();
      rawBox.getSize(rawSize);

      const baseScale = rawSize.y > 0 ? 4.0 / rawSize.y : 1;
      const startScale = baseScale * 0.005;
      bossModel.scale.setScalar(startScale);

      const scaledBox = new THREE.Box3().setFromObject(bossModel);
      bossState.footOffsetY = -scaledBox.min.y;
      const spawnGroundY = getBossGroundY(scene, spawnPos.x, spawnPos.z, true);
      bossModel.position.set(spawnPos.x, spawnGroundY + bossState.footOffsetY, spawnPos.z);

      if (playerRef) {
        bossModel.rotation.y = Math.atan2(
          playerRef.position.x - bossModel.position.x,
          playerRef.position.z - bossModel.position.z
        );
      } else {
        bossModel.rotation.y = Math.PI / 4;
      }

      scene.add(bossModel);

      const auraGroup = attachBossPurpleAura(bossModel);
      scene.add(auraGroup);

      // 第一階段深紅金壓迫光環（常駐於 Boss 腳下，進二階段自動交棒給紫焰）
      attachStage1BossAura(scene, bossModel);

      bossMixer = new THREE.AnimationMixer(bossModel);
      const fullClip = gltf.animations[0];
      const maxFrame = Math.floor(fullClip.duration * 60);

      bossActions = {
        roar:      bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'roar',      1,    150,      60)),
        slap:      bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'slap',      151,  316,      60)),
        throwRock: bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'throwRock', 317,  569,      60)),
        slam:      bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'slam',      570,  812,      60)),
        idle:      bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'idle',      813,  1049,     60)),
        idleRelax: bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'idleRelax', 1050, 1224,     60)),
        run:       bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'run',       1235, 1320,     60)),
        walk:      bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'walk',      1350, 1435,     60)),
        death:     bossMixer.clipAction(THREE.AnimationUtils.subclip(fullClip, 'death',     1456, maxFrame, 60))
      };

      ['roar', 'slap', 'throwRock', 'slam'].forEach((name) => {
        bossActions[name].setLoop(THREE.LoopOnce);
        bossActions[name].clampWhenFinished = true;
      });
      bossActions.death.setLoop(THREE.LoopOnce);
      bossActions.death.clampWhenFinished = true;

      bossMixer.addEventListener('finished', () => {
        const battleState = getBossBattleState();
        if (battleState.isDead || battleState.stage3Dying) return;
        // 位移攻擊（衝鋒 / 躍空重壓）進行中不提前重置狀態，避免空中卡死
        if (bossState.leapSlam || bossState.chargeRush) return;

        bossState.isAttacking = false;
        bossState.isArenaRoaring = false;
        bossState.manualOverride = false;
        bossState.pendingRoarDelay = 0;
        bossState.pendingSlapVfxDelay = 0;
        bossState.pendingSlamVfxDelay = 0;
        bossState.pendingRockDelay = 0;
        clearChargingRock(sceneRef);

        bossState.attackCooldown = bossState.phase === 2 ? (isBossStage2Frenzy() ? 0.18 : 0.3) : 0.55;
        playBossAction('run', 0.18);
      });

      setBossRoarHandler(() => {
        if (!bossState.loaded) return;
        bossState.isAttacking = false;
        bossState.isArenaRoaring = true;
        bossState.pendingRoarDelay = 0;
        clearChargingRock(sceneRef);
        playBossAction('roar', 0.15, true);
      });

      playBossAction('roar', 0.1, true, 1.0);
      bossState.hasRoared = true;
      bossState.isAttacking = true;
      bossState.loaded = true;
      triggerBossEntranceStaging(scene, bossModel);
      setupBossDebugKeys();
    },
    undefined,
    (err) => {
      console.error('❌ 載入 boss.glb 失敗:', err);
    }
  );
}

function playBossAction(name, fadeDuration = 0.22, forceRestart = false, timeScale = 1.0) {
  const nextAction = bossActions[name];
  if (!nextAction) return;
  nextAction.setEffectiveTimeScale(timeScale);
  if (currentAction === nextAction && !forceRestart) return;

  if (currentAction && currentAction !== nextAction) {
    currentAction.fadeOut(fadeDuration);
  }
  nextAction.reset().fadeIn(fadeDuration).play();
  currentAction = nextAction;
}

function triggerEnterPhase2() {
  const battleState = getBossBattleState();
  if (bossState.phase >= 2 || battleState.stage >= 2 || !bossModel || !sceneRef) return;

  bossState.phase = 2;
  bossState.isAttacking = false;
  bossState.isArenaRoaring = true;
  bossState.pendingRoarDelay = 0;
  bossState.pendingRockDelay = 0;
  cancelBossDisplacement();
  setStage1AuraVisible(false);
  clearChargingRock(sceneRef);
  clearBossTelegraphs(sceneRef);

  enterBossPhase2UI();
  setBossPurpleAuraActive(true);
  window.triggerCameraShake?.(0.65, 0.72);
  playBossAction('roar', 0.15, true);

  const origin = new THREE.Vector3(
    bossModel.position.x,
    playerRef ? playerRef.position.y : bossModel.position.y,
    bossModel.position.z
  );
  triggerPhase2Burst(sceneRef, origin, [playerRef, bossModel]);
}

function startBossAttack(type) {
  if (isBossInReactionGrace()) return;

  bossState.isAttacking = true;
  const isP2 = bossState.phase === 2;
  const speedMult = isP2 ? 1.35 : 1.15;
  playBossAction(type, 0.15, true, speedMult);

  const pY = playerRef ? playerRef.position.y : bossModel.position.y;
  const baseYaw = bossModel.rotation.y;
  const deformedYaw = getDeformedAttackYaw(bossModel, baseYaw);

  if (type === 'slap') {
    bossModel.rotation.y = deformedYaw;
    startSlapTelegraph(sceneRef, bossModel, pY, isP2, 1.05 / speedMult);
    bossModel.rotation.y = baseYaw;
    bossState.pendingSlapVfxDelay = 1.05 / speedMult;
  } else if (type === 'slam') {
    bossModel.rotation.y = deformedYaw;
    startSlamTelegraph(sceneRef, bossModel, pY, 1.75 / speedMult);
    bossModel.rotation.y = baseYaw;
    bossState.pendingSlamVfxDelay = 1.75 / speedMult;
  } else if (type === 'roar') {
    playBossRoarSound();
    bossState.pendingRoarDelay = 0.85 / speedMult;
  } else if (type === 'throwRock') {
    bossState.pendingRockDelay = 1.8 / speedMult;
    bossState.rangedCooldown = isP2 ? (isBossStage2Frenzy() ? 1.5 : 2.0) : 3.0;

    clearChargingRock(sceneRef);
    const { glowTex } = getVfxTextures();
    const group = new THREE.Group();
    group.userData.keepInStage2 = true;

    const chargeGeo = new THREE.DodecahedronGeometry(isP2 ? 1.8 : 1.5, 0);
    const chargeMat = new THREE.MeshStandardMaterial({
      color: isP2 ? 0x3b0764 : 0x1e293b,
      emissive: isP2 ? 0xe879f9 : 0xff5500,
      emissiveIntensity: 1.6
    });
    group.add(new THREE.Mesh(chargeGeo, chargeMat));

    const haloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: isP2 ? 0xe879f9 : 0xff7b00,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(isP2 ? 7.5 : 6.0);
    group.add(halo);

    bossState.chargingRockMesh = group;
    sceneRef.add(group);
  }
}

export function updateEnemies(scene, player, minions, bossMonster, caveSpawners, dt, elapsed, currentWave = null) {
  playerRef = player;
  sceneRef = scene;
  setupBossDebugKeys();

  // 更新玩家速度向量（供預判投岩使用）
  if (player && dt > 0.0001) {
    if (hasLastPlayerPos) {
      playerVelocity.set(
        (player.position.x - lastPlayerPos.x) / dt,
        0,
        (player.position.z - lastPlayerPos.z) / dt
      );
    }
    lastPlayerPos.copy(player.position);
    hasLastPlayerPos = true;
  }

  const wave = resolveCurrentWave(scene, currentWave);
  if (!bossState.forceSpawn && wave < BOSS_SPAWN_WAVE) {
    return;
  }

  if (!bossState.initStarted) {
    const spawnTarget = resolveSpawn4Position(scene, caveSpawners);
    initTestBoss(scene, spawnTarget);
  }

  if (!bossState.loaded || !bossModel || !bossMixer) return;

  bossMixer.update(dt);
  updateBossProjectilesAndVfx(scene, player, dt);

  const battleState = getBossBattleState();

  if (battleState.stage > bossState.phase) {
    bossState.phase = battleState.stage;
  }

  if (battleState.isDead || battleState.stage3Dying) {
    bossState.isAttacking = false;
    bossState.pendingRoarDelay = 0;
    bossState.pendingRockDelay = 0;
    cancelBossDisplacement();
    setStage1AuraVisible(false);
    clearBossTelegraphs(scene);
    clearAllBossProjectilesAndVfx(scene);
    playBossAction('death', 0.2);
    if (battleState.isDead) {
      setBossPurpleAuraActive(false);
    }
    return;
  }

  if (bossState.phase === 1 && battleState.hp <= battleState.maxHp * 0.5) {
    triggerEnterPhase2();
    return;
  }

  if (isBossInReactionGrace()) {
    bossState.pendingRoarDelay = 0;
    bossState.pendingRockDelay = 0;
    bossState.isAttacking = false;
    cancelBossDisplacement();
    clearChargingRock(scene);
    if (!bossState.isArenaRoaring) {
      // Stage 2 反應緩衝期間：Boss 不攻擊，但會緩步逼近玩家施加壓迫感（保持安全距離）
      const gdx = player.position.x - bossModel.position.x;
      const gdz = player.position.z - bossModel.position.z;
      const gDist = Math.hypot(gdx, gdz);
      if (battleState.stage === 2 && gDist > 0.001) {
        bossModel.rotation.y = Math.atan2(gdx, gdz);
        if (gDist > 18) {
          const stalkSpeed = isBossStage2Frenzy() ? 8.5 : 6.5;
          playBossAction('walk', 0.3, false, isBossStage2Frenzy() ? 1.1 : 0.9);
          bossModel.position.x += (gdx / gDist) * stalkSpeed * dt;
          bossModel.position.z += (gdz / gDist) * stalkSpeed * dt;
        } else {
          playBossAction('idle', 0.3);
        }
      } else {
        playBossAction('idle', 0.3);
      }
    }
    return;
  }

  // 更新第一階段 Boss 腳下深紅金威壓法陣
  updateStage1BossAura(dt, elapsed);

  // 處理位移型攻擊（衝鋒突襲 / 躍空重壓）
  if (updateBossDisplacementAttacks(scene, player, dt)) {
    return;
  }

  const bData = bossModel.userData || {};
  if ((bData.rootTimer || 0) > 0) {
    bData.rootTimer = Math.max(0, bData.rootTimer - dt);
  }
  if ((bData.slowTimer || 0) > 0) {
    bData.slowTimer = Math.max(0, bData.slowTimer - dt);
  }

  // ---- 同步觸發各招式高峰 3D 特效與投射物 ----
  if (bossState.pendingSlapVfxDelay > 0) {
    bossState.pendingSlapVfxDelay -= dt;
    if (bossState.pendingSlapVfxDelay <= 0) {
      const yaw = getDeformedAttackYaw(bossModel, bossModel.rotation.y);
      playBossSlapSound();
      spawnSlapSlashWave(scene, bossModel, yaw, bossState.phase === 2);
    }
  }

  if (bossState.pendingSlamVfxDelay > 0) {
    bossState.pendingSlamVfxDelay -= dt;
    if (bossState.pendingSlamVfxDelay <= 0) {
      const impactPos = new THREE.Vector3(bossModel.position.x, player.position.y, bossModel.position.z);
      playBossSlamSound();
      spawnSlamImpactVfx(scene, impactPos, bossState.phase === 2);
    }
  }

  if (bossState.pendingRoarDelay > 0) {
    bossState.pendingRoarDelay -= dt;
    if (bossState.pendingRoarDelay <= 0) {
      const origin = new THREE.Vector3(bossModel.position.x, player.position.y, bossModel.position.z);
      const rawDirX = player.position.x - origin.x;
      const rawDirZ = player.position.z - origin.z;
      const rotDir = getDeformedDirectionXZ(bossModel, rawDirX, rawDirZ);
      const rotatedTarget = new THREE.Vector3(
        origin.x + rotDir.x,
        player.position.y,
        origin.z + rotDir.z
      );
      spawnRoarSonicAndBarrage(scene, bossModel, bossState.phase === 2);
      triggerRoarOrbAttack(scene, origin, rotatedTarget, bossState.phase === 2);
    }
  }

  if (bossState.pendingRockDelay > 0) {
    bossState.pendingRockDelay -= dt;
    if (bossState.pendingRockDelay <= 0) {
      const startPos = bossState.chargingRockMesh
        ? bossState.chargingRockMesh.position.clone()
        : new THREE.Vector3(bossModel.position.x, player.position.y + 5.0, bossModel.position.z);
      clearChargingRock(scene);

      const isP2 = bossState.phase === 2;
      const rawDirX = player.position.x - bossModel.position.x;
      const rawDirZ = player.position.z - bossModel.position.z;
      const rotDir = getDeformedDirectionXZ(bossModel, rawDirX, rawDirZ);

      // 第 1 顆：正中玩家當前位置（站著不動必吃！）
      playBossFireballSound();
      const directTarget = new THREE.Vector3(
        bossModel.position.x + rotDir.x,
        player.position.y,
        bossModel.position.z + rotDir.z
      );
      launchBossRockProjectile(scene, startPos, directTarget, isP2);

      // 第 2 顆：預判玩家移動路徑（往移動方向提前 0.75 秒落點）
      const leadX = Math.max(-14, Math.min(14, playerVelocity.x * 0.75));
      const leadZ = Math.max(-14, Math.min(14, playerVelocity.z * 0.75));
      if (Math.hypot(leadX, leadZ) > 1.5) {
        const leadTarget = new THREE.Vector3(
          directTarget.x + leadX,
          player.position.y,
          directTarget.z + leadZ
        );
        launchBossRockProjectile(scene, startPos, leadTarget, isP2);
      }

      // 二階段額外追加左右封位巨岩
      if (isP2) {
        [-0.28, 0.28].forEach((ang) => {
          const c = Math.cos(ang);
          const s = Math.sin(ang);
          const rx = rotDir.x * c - rotDir.z * s;
          const rz = rotDir.x * s + rotDir.z * c;
          const flankTarget = new THREE.Vector3(
            bossModel.position.x + rx,
            player.position.y,
            bossModel.position.z + rz
          );
          launchBossRockProjectile(scene, startPos, flankTarget, true);
        });
      }
    }
  }

  if (bossState.manualOverride) return;

  if (bossState.attackCooldown > 0) bossState.attackCooldown -= dt;
  if (bossState.rangedCooldown > 0) bossState.rangedCooldown -= dt;
  if (bossState.dashAttackCooldown > 0) bossState.dashAttackCooldown -= dt;

  const dx = player.position.x - bossModel.position.x;
  const dz = player.position.z - bossModel.position.z;
  const distance = Math.hypot(dx, dz);

  if (distance <= bossState.detectRange && !bossState.isAttacking && distance > 0.001) {
    bossModel.rotation.y = Math.atan2(dx, dz);
  }

  if (!bossState.leapSlam) {
    const targetY = getBossGroundY(scene, bossModel.position.x, bossModel.position.z) + bossState.footOffsetY;
    bossModel.position.y += (targetY - bossModel.position.y) * Math.min(1, 10 * dt);
  }

  if (bossState.isAttacking) {
    // 安全防呆看門狗：若動畫已切回循環動作或攻擊狀態異常超過 4.2 秒，強制解除鎖定避免 Boss 永遠卡住
    bossState.attackWatchdog += dt;
    const isLoopingClip =
      currentAction === bossActions.run ||
      currentAction === bossActions.walk ||
      currentAction === bossActions.idle ||
      currentAction === bossActions.idleRelax;
    if (isLoopingClip || bossState.attackWatchdog > 4.2) {
      bossState.isAttacking = false;
      bossState.attackWatchdog = 0;
    } else {
      return;
    }
  } else {
    bossState.attackWatchdog = 0;
  }

  const isRooted = (bData.rootTimer || 0) > 0;
  const speedMult = (bData.slowTimer || 0) > 0 ? (bData.slowMultiplier || 0.35) : 1.0;

  // ---- 高壓距離分段戰鬥 AI ----
  if (!bossState.hasRoared && distance <= 32) {
    bossState.hasRoared = true;
    startBossAttack('roar');
    return;
  }

  // 0. 中距離位移突進（13 ~ 38 單位）：主動拉近距離發動衝鋒或躍空重壓，讓玩家無法無腦放風箏
  if (!isRooted && distance >= 13 && distance <= 38 && bossState.dashAttackCooldown <= 0 && bossState.attackCooldown <= 0) {
    const useLeap = bossState.phase === 2 ? (bossState.dashIndex % 2 === 0) : (bossState.dashIndex % 2 === 1);
    bossState.dashIndex++;
    if (useLeap && distance >= 15) {
      startLeapSlam(scene, player);
    } else {
      startChargeRush(scene, player);
    }
    return;
  }

  // 1. 中遠距離（15 ~ 48 單位）：必中 + 預判巨岩投擲或咆哮彈幕
  if (distance > 15 && distance <= 48 && bossState.rangedCooldown <= 0 && bossState.attackCooldown <= 0) {
    const rangedChoice = bossState.attackIndex % 2 === 0 ? 'throwRock' : 'roar';
    bossState.attackIndex++;
    startBossAttack(rangedChoice);
    return;
  }

  // 2. 中近距離（10.5 ~ 15 單位）：主動發動裂地重擊 + 輻射火柱
  if (distance > 10.5 && distance <= 15 && bossState.attackCooldown <= 0) {
    startBossAttack('slam');
    return;
  }

  // 3. 近距離（<= 10.5 單位）：無縫近戰連招
  if (distance <= 10.5) {
    if (bossState.attackCooldown <= 0) {
      const attackPool = ['slap', 'slam', 'roar'];
      const chosen = attackPool[bossState.attackIndex % attackPool.length];
      bossState.attackIndex++;
      startBossAttack(chosen);
    } else {
      playBossAction('idle', 0.2);
    }
    return;
  }

  // 4. 高速追擊移動（微幅提升移速以強化近戰壓迫感）
  if (isRooted) {
    playBossAction('idle', 0.2);
  } else if (distance > 34) {
    const frenzyMult = isBossStage2Frenzy() ? 1.1 : 1.0;
    const animSpeed = (bossState.phase === 2 ? 1.65 : 1.45) * speedMult * frenzyMult;
    playBossAction('run', 0.18, false, animSpeed);
    const sprintSpeed = (bossState.phase === 2 ? 29.0 : 25.0) * speedMult * frenzyMult;
    bossModel.position.x += (dx / distance) * sprintSpeed * dt;
    bossModel.position.z += (dz / distance) * sprintSpeed * dt;
  } else {
    const frenzyMult = isBossStage2Frenzy() ? 1.1 : 1.0;
    const animSpeed = (bossState.phase === 2 ? 1.45 : 1.25) * speedMult * frenzyMult;
    playBossAction('run', 0.18, false, animSpeed);
    const runSpeed = (bossState.phase === 2 ? 23.5 : 20.5) * speedMult * frenzyMult;
    bossModel.position.x += (dx / distance) * runSpeed * dt;
    bossModel.position.z += (dz / distance) * runSpeed * dt;
  }
}

function setupBossDebugKeys() {
  if (bossState.debugKeysBound) return;
  bossState.debugKeysBound = true;

  const keyMap = {
    '1': 'roar', '2': 'slap', '3': 'throwRock', '4': 'slam',
    '5': 'idle', '6': 'idleRelax', '7': 'run', '8': 'walk', '9': 'death'
  };

  window.addEventListener('keydown', (e) => {
    if (!window.__MATRIX_GAME_STARTED__) return;
    const k = e.key.toLowerCase();

    if (!bossState.loaded && (k === 'b' || k === 'p' || k === 'k')) {
      bossState.forceSpawn = true;
      return;
    }

    if (!bossState.loaded) return;

    if (k === 'p') {
      triggerEnterPhase2();
      return;
    }

    if (e.key === '[' || e.key === ']') {
      const factor = e.key === '[' ? 0.8 : 1.25;
      bossModel.scale.multiplyScalar(factor);
      bossState.footOffsetY *= factor;
      if (playerRef) {
        bossModel.position.y = playerRef.position.y + bossState.footOffsetY;
      }
      return;
    }

    if (k === 'b') {
      if (playerRef) {
        const forwardX = -Math.sin(playerRef.rotation.y);
        const forwardZ = -Math.cos(playerRef.rotation.y);
        const tx = playerRef.position.x + forwardX * 14;
        const tz = playerRef.position.z + forwardZ * 14;
        const gY = getBossGroundY(sceneRef, tx, tz, true);
        bossModel.position.set(tx, gY + bossState.footOffsetY, tz);
      }
      return;
    }

    if (e.key === '0') {
      bossState.manualOverride = false;
      bossState.isAttacking = false;
      clearChargingRock(sceneRef);
      clearBossTelegraphs(sceneRef);
      return;
    }

    const actionName = keyMap[e.key];
    if (actionName) {
      bossState.manualOverride = true;
      bossState.isAttacking = false;
      playBossAction(actionName, 0.2, true);
    }
  });
}