// weapon.js — 拜倫法杖能量彈系統（已整合 Stage 2 空間矩陣彈道偏折、校準強化、小怪擊退、水晶免疫、護盾反彈與命中火花）

import {
  damageBoss,
  checkCrystalBulletHit,
  checkBossShieldReflect,
  damagePlayerFromProjectile
} from './boss_battle.js';
import { playShootSound, playHitSound } from './audio.js';
import {
  isStage2MapActive,
  transformBulletDirXZ,
  getStage2MapState
} from './stage2_map.js';

const bullets = [];
const hitSparks = [];
let fireCooldown = 0;

let sharedBulletGeo = null;
let sharedCoreMat = null;
let sharedHaloGeo = null;
let sharedHaloMat = null;

// Stage 2 空間變換專用材質（未校準扭曲彈 / 已校準破防彈）
let sharedWarpedCoreMat = null;
let sharedWarpedHaloMat = null;
let sharedCalibratedCoreMat = null;
let sharedCalibratedHaloMat = null;

let sharedReflectedCoreMat = null;
let sharedReflectedHaloMat = null;

export function initBulletLoader(gltfLoader) {
  sharedBulletGeo = new THREE.SphereGeometry(0.24, 12, 12);
  sharedHaloGeo = new THREE.SphereGeometry(0.42, 12, 12);

  // Stage 1 預設翡翠綠能量彈
  sharedCoreMat = new THREE.MeshBasicMaterial({ color: 0xa7f3d0 });
  sharedHaloMat = new THREE.MeshBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  // Stage 2 未校準（BA ≠ I）：受空間矩陣偏折的紫紅能量彈
  sharedWarpedCoreMat = new THREE.MeshBasicMaterial({ color: 0xf0abfc });
  sharedWarpedHaloMat = new THREE.MeshBasicMaterial({
    color: 0xa855f7,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  // Stage 2 已校準（BA ≈ I）：基底還原的亮天藍強化彈
  sharedCalibratedCoreMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
  sharedCalibratedHaloMat = new THREE.MeshBasicMaterial({
    color: 0x0ea5e9,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  // Boss 護盾反彈彈
  sharedReflectedCoreMat = new THREE.MeshBasicMaterial({ color: 0xff2266 });
  sharedReflectedHaloMat = new THREE.MeshBasicMaterial({
    color: 0xd946ef,
    transparent: true,
    opacity: 0.6,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
}

export function shootBullet(scene, player, yaw, byronRig) {
  if (fireCooldown > 0) return false;
  fireCooldown = 0.22;

  if (!sharedBulletGeo) initBulletLoader(null);

  if (byronRig) {
    byronRig.attackSwingTimer = 0.28;
  }

  playShootSound();

  // 玩家瞄準方向
  const aimX = -Math.sin(yaw);
  const aimZ = -Math.cos(yaw);
  player.rotation.y = Math.atan2(-aimX, -aimZ);

  // 實際子彈飛行方向（Stage 2 啟用時依合成矩陣 BA 進行線性變換）
  let dirX = aimX;
  let dirZ = aimZ;
  let isStage2Warped = false;
  let isStage2Calibrated = false;

  if (isStage2MapActive()) {
    const warped = transformBulletDirXZ(aimX, aimZ);
    dirX = warped.x;
    dirZ = warped.z;

    const mapState = getStage2MapState();
    isStage2Calibrated = Boolean(mapState && mapState.isCalibrated);
    isStage2Warped = !isStage2Calibrated;
  }

  let coreMat = sharedCoreMat;
  let haloMat = sharedHaloMat;
  if (isStage2Calibrated) {
    coreMat = sharedCalibratedCoreMat;
    haloMat = sharedCalibratedHaloMat;
  } else if (isStage2Warped) {
    coreMat = sharedWarpedCoreMat;
    haloMat = sharedWarpedHaloMat;
  }

  const speed = 46;
  const bulletGroup = new THREE.Group();
  bulletGroup.userData = {
    type: 'bullet',
    isBullet: true,
    vx: dirX * speed,
    vz: dirZ * speed,
    isWarped: isStage2Warped,
    isCalibrated: isStage2Calibrated
  };

  const coreMesh = new THREE.Mesh(sharedBulletGeo, coreMat);
  const haloMesh = new THREE.Mesh(sharedHaloGeo, haloMat);
  bulletGroup.add(coreMesh);
  bulletGroup.add(haloMesh);

  // 從法杖前端生成，隨即沿變換後的方向 (dirX, dirZ) 飛出
  bulletGroup.position.set(
    player.position.x + aimX * 1.3,
    player.position.y + 1.45,
    player.position.z + aimZ * 1.3
  );
  scene.add(bulletGroup);

  bullets.push({
    mesh: bulletGroup,
    coreMesh,
    haloMesh,
    vx: dirX * speed,
    vz: dirZ * speed,
    life: 2.2,
    isReflected: false,
    isWarped: isStage2Warped,
    isCalibrated: isStage2Calibrated
  });
  return true;
}

function spawnHitSpark(scene, pos, colorHex = 0x34d399) {
  const geo = new THREE.RingGeometry(0.2, 0.55, 16);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(pos);
  mesh.lookAt(pos.x, pos.y + 5, pos.z + 5);
  scene.add(mesh);

  hitSparks.push({ mesh, geo, mat, life: 0.22, maxLife: 0.22 });
}

export function updateBullets(scene, minions, bossMonster, player, isRollInvincible, dt) {
  if (fireCooldown > 0) {
    fireCooldown = Math.max(0, fireCooldown - dt);
  }

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];

    // 若子彈已由 lolo.js 膠囊掃掠系統判定命中並消耗，直接從陣列清除
    if (!b.mesh || (b.mesh.userData && b.mesh.userData._bulletConsumed)) {
      if (b.mesh && b.mesh.parent) scene.remove(b.mesh);
      bullets.splice(i, 1);
      continue;
    }

    b.mesh.position.x += b.vx * dt;
    b.mesh.position.z += b.vz * dt;
    b.life -= dt;

    let hitSomething = false;

    if (b.isReflected) {
      // 0a. 反彈子彈：判定是否命中玩家（受翻滾無敵幀保護）
      if (player) {
        const dx = b.mesh.position.x - player.position.x;
        const dz = b.mesh.position.z - player.position.z;
        if (Math.hypot(dx, dz) < 1.2) {
          damagePlayerFromProjectile(12, isRollInvincible);
          spawnHitSpark(scene, b.mesh.position, 0xf43f5e);
          hitSomething = true;
        }
      }
    } else {
      // 0b. 普通子彈打水晶（完全免疫，噴出銀灰色火花）
      if (checkCrystalBulletHit(scene, b.mesh.position)) {
        spawnHitSpark(scene, b.mesh.position, 0x94a3b8);
        window.triggerHitMarker?.('immune');
        window.spawnDamageNumber?.(b.mesh.position, '免疫', 'immune');
        hitSomething = true;
      }

      // 1. 判定是否命中場上非 Lolo 小怪（Lolo 小怪統一交由 lolo.js 掃掠系統判定傷害、擊退與音效）
      if (!hitSomething && minions && minions.length > 0) {
        for (let j = 0; j < minions.length; j++) {
          const m = minions[j];
          const mObj = m.mesh || m;
          if (!mObj || !mObj.position) continue;
          if (mObj.userData && mObj.userData.type === 'lolo') continue;

          const dx = b.mesh.position.x - mObj.position.x;
          const dz = b.mesh.position.z - mObj.position.z;
          if (Math.hypot(dx, dz) < 1.4) {
            const len = Math.hypot(b.vx, b.vz) || 1;
            mObj.position.x += (b.vx / len) * 0.8;
            mObj.position.z += (b.vz / len) * 0.8;

            playHitSound(false);
            spawnHitSpark(scene, b.mesh.position, b.isCalibrated ? 0x38bdf8 : 0x34d399);
            hitSomething = true;
            break;
          }
        }
      }

      // 2. 判定是否命中 Boss 幾何護盾（觸發 Householder 反彈）
      if (!hitSomething && bossMonster) {
        const reflect = checkBossShieldReflect(b.mesh.position, b, bossMonster);
        if (reflect) {
          b.isReflected = true;
          b.vx = reflect.vx;
          b.vz = reflect.vz;
          b.life = 2.2;
          b.mesh.position.x += reflect.normal.x * 0.4;
          b.mesh.position.z += reflect.normal.z * 0.4;
          if (b.coreMesh && sharedReflectedCoreMat) b.coreMesh.material = sharedReflectedCoreMat;
          if (b.haloMesh && sharedReflectedHaloMat) b.haloMesh.material = sharedReflectedHaloMat;
          playHitSound(false);
          spawnHitSpark(scene, b.mesh.position, 0xf43f5e);
          window.triggerHitMarker?.('immune');
          window.spawnDamageNumber?.(b.mesh.position, '反彈', 'immune');
        }
      }

      // 3. 判定是否命中 Boss 本體（空間校準狀態下傷害提升）
      if (!hitSomething && !b.isReflected && bossMonster) {
        const dx = b.mesh.position.x - bossMonster.position.x;
        const dz = b.mesh.position.z - bossMonster.position.z;
        if (Math.hypot(dx, dz) < 2.8) {
          const dmg = b.isCalibrated ? 12 : 8;
          const sparkColor = b.isCalibrated ? 0x38bdf8 : b.isWarped ? 0xe879f9 : 0xc084fc;
          damageBoss(dmg);
          playHitSound(true);
          spawnHitSpark(scene, b.mesh.position, sparkColor);
          window.triggerHitMarker?.(b.isCalibrated ? 'crit' : 'boss');
          window.spawnDamageNumber?.(b.mesh.position, dmg, b.isCalibrated ? 'crit' : 'boss');
          if (window.__MATRIX_RUN_STATS__) window.__MATRIX_RUN_STATS__.totalDamage += dmg;
          hitSomething = true;
        }
      }
    }

    if (hitSomething || b.life <= 0) {
      scene.remove(b.mesh);
      bullets.splice(i, 1);
    }
  }

  for (let i = hitSparks.length - 1; i >= 0; i--) {
    const s = hitSparks[i];
    s.life -= dt;
    const ratio = Math.max(0, s.life / s.maxLife);
    s.mesh.scale.setScalar(1 + (1 - ratio) * 2.2);
    s.mat.opacity = ratio * 0.9;

    if (s.life <= 0) {
      scene.remove(s.mesh);
      s.geo.dispose();
      s.mat.dispose();
      hitSparks.splice(i, 1);
    }
  }
}