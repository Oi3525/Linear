// skills.js — 《矩陣獵魔人》線性代數變形與空間基底對齊系統（Boss 技能免疫版）

import {
  isStage2MapActive,
  getStage2MapState,
  applyPlayerMatrixTransform,
  resetPlayerMatrixB
} from './stage2_map.js';
import { notifyBossSkillImmune } from './boss_battle.js';

const DEG2RAD = Math.PI / 180;
const FLATTEN_ROOT_DURATION = 2.5; // 降維型態與定身完全同步持續時間（秒）

const SKILL_CONFIG = {
  KeyQ: {
    id: 'ROTATION',
    key: 'Q',
    glyph: '↻',
    name: '空間旋風',
    mathTag: 'Rot Ry(90°)',
    symbol: 'M_rot',
    cooldown: 2.5,
    range: 26,
    halfAngleDeg: 75,
    damage: 0,
    knockback: 14,
    color: 0x38bdf8
  },
  KeyE: {
    id: 'SHEAR',
    key: 'E',
    glyph: '❖',
    name: '空間撕裂',
    mathTag: 'Shear k=0.75',
    symbol: 'M_shear',
    cooldown: 3.0,
    range: 28,
    halfAngleDeg: 75,
    damage: 0,
    knockback: 3,
    color: 0xc084fc
  },
  KeyR: {
    id: 'REFLECTION',
    key: 'R',
    glyph: '◈',
    name: '鏡像反轉',
    mathTag: 'Refl ĵ → -ĵ',
    symbol: 'M_refl',
    cooldown: 5.0,
    range: 26,
    halfAngleDeg: 75,
    damage: 0,
    knockback: 5,
    color: 0xf43f5e
  },
  KeyF: {
    id: 'PROJECTION',
    key: 'F',
    glyph: '⚔',
    name: '降維重擊',
    mathTag: 'Proj ε=0.03',
    symbol: 'M_proj',
    cooldown: 6.0,
    range: 28,
    halfAngleDeg: 78,
    damage: 0,
    knockback: 4,
    color: 0xfbbf24
  }
};

// Stage 2：控制藍線基底 B，使藍線與紫線 A 完全同向重疊（B = A）
const STAGE2_SKILL_CONFIG = {
  KeyQ: {
    key: 'Q',
    glyph: '⤺',
    name: '藍線左傾',
    mathTag: 'Shear(-0.4)',
    cooldown: 0.35,
    color: 0x38bdf8,
    matrix2x2: [1, -0.4, 0, 1]
  },
  KeyE: {
    key: 'E',
    glyph: '⤻',
    name: '藍線右傾',
    mathTag: 'Shear(+0.4)',
    cooldown: 0.35,
    color: 0x34d399,
    matrix2x2: [1, 0.4, 0, 1]
  },
  KeyR: {
    key: 'R',
    glyph: '⟳',
    name: '藍線旋轉',
    mathTag: 'Rot(+45°)',
    cooldown: 0.45,
    color: 0xc084fc,
    matrix2x2: [0.70710678, -0.70710678, 0.70710678, 0.70710678]
  },
  KeyF: {
    key: 'F',
    glyph: '✦',
    name: '基底對齊',
    mathTag: 'B = A',
    cooldown: 5.0,
    color: 0xfbbf24,
    matrix2x2: null
  }
};

const cooldowns = { KeyQ: 0, KeyE: 0, KeyR: 0, KeyF: 0 };
const activeVfx = [];

const _forward = new THREE.Vector3();
const _toEnemy = new THREE.Vector3();
const _corner = new THREE.Vector3();
const _tempBox = new THREE.Box3();
const _tempCenter = new THREE.Vector3();
const _tempSize = new THREE.Vector3();

let matrixHudEl = null;
let skillSlotEls = {};
let resetCardEl = null;
let inspectedTarget = null;
let lastSkillBarMode = 'STAGE1';
let stage2HudTimer = 0;

function injectEldenSkillStyles() {
  if (document.getElementById('elden-skill-ui-style')) return;
  const style = document.createElement('style');
  style.id = 'elden-skill-ui-style';
  style.textContent = `
    #matrix-skill-bar {
      position: fixed;
      bottom: 24px;
      left: 26px;
      display: flex;
      gap: 10px;
      pointer-events: none;
      z-index: 20;
      user-select: none;
      font-family: 'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif;
    }

    .er-skill-card {
      position: relative;
      width: 74px;
      height: 82px;
      padding: 8px 4px 6px;
      background: linear-gradient(180deg, rgba(22, 19, 16, 0.94) 0%, rgba(9, 8, 7, 0.96) 100%);
      border: 1px solid rgba(212, 175, 55, 0.58);
      box-shadow:
        0 0 0 1px rgba(0, 0, 0, 0.95),
        inset 0 0 12px rgba(0, 0, 0, 0.88),
        0 6px 16px rgba(0, 0, 0, 0.72);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      transition: border-color 0.2s, box-shadow 0.2s, transform 0.15s;
    }

    .er-skill-card.is-ready {
      border-color: rgba(223, 193, 125, 0.85);
    }

    .er-skill-card.is-stage2 {
      border-color: rgba(192, 132, 252, 0.78);
      box-shadow:
        0 0 0 1px rgba(0, 0, 0, 0.95),
        inset 0 0 12px rgba(88, 28, 135, 0.35),
        0 6px 16px rgba(0, 0, 0, 0.72);
    }

    .er-skill-card.is-cast {
      border-color: #fde68a;
      box-shadow: 0 0 16px rgba(223, 193, 125, 0.75), inset 0 0 10px rgba(223, 193, 125, 0.4);
      transform: translateY(-2px);
    }

    .er-skill-card.is-cooldown {
      border-color: rgba(120, 105, 75, 0.35);
    }

    .er-skill-key-badge {
      position: absolute;
      top: -9px;
      left: 50%;
      transform: translateX(-50%);
      padding: 1px 8px;
      background: #0c0a09;
      border: 1px solid rgba(212, 175, 55, 0.65);
      color: #dfc17d;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      line-height: 1.25;
      z-index: 3;
    }

    .er-skill-glyph {
      font-size: 20px;
      line-height: 1.1;
      color: #f3e8d2;
      text-shadow: 0 0 10px rgba(223, 193, 125, 0.5);
      margin-top: 2px;
    }

    .er-skill-title {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: #e8dec8;
      margin-top: 3px;
      white-space: nowrap;
    }

    .er-skill-tag {
      font-family: Consolas, Monaco, monospace;
      font-size: 9.5px;
      color: #a99672;
      margin-top: 2px;
      white-space: nowrap;
    }

    .er-skill-cd-curtain {
      position: absolute;
      inset: 0;
      background: rgba(5, 4, 4, 0.82);
      display: none;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 700;
      color: #dfc17d;
      text-shadow: 0 1px 4px #000;
      z-index: 2;
    }
  `;
  document.head.appendChild(style);
}

// 供 lolo.js / enemies.js 讀取旋轉變形後的實際攻擊朝向
export function getDeformedAttackYaw(entity, baseYaw) {
  const offset = entity?.userData?.deformYawOffset || 0;
  return baseYaw + offset;
}

// 供遠程彈道與衝刺攻擊將方向向量依 Q 旋轉角度偏轉
export function getDeformedDirectionXZ(entity, dirX, dirZ) {
  const offset = entity?.userData?.deformYawOffset || 0;
  if (Math.abs(offset) < 0.0001) return { x: dirX, z: dirZ };
  const c = Math.cos(offset);
  const s = Math.sin(offset);
  return {
    x: dirX * c + dirZ * s,
    z: -dirX * s + dirZ * c
  };
}

function createRotationMatrix4(angleRad) {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const m = new THREE.Matrix4();
  m.set(
     c, 0, s, 0,
     0, 1, 0, 0,
    -s, 0, c, 0,
     0, 0, 0, 1
  );
  return m;
}

function createProjectionMatrix4(epsilon = 0.03) {
  const m = new THREE.Matrix4();
  m.set(
    1, 0,       0, 0,
    0, epsilon, 0, 0,
    0, 0,       1, 0,
    0, 0,       0, 1
  );
  return m;
}

function createShearMatrix4(k = 0.75) {
  const m = new THREE.Matrix4();
  m.set(
    1, k, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  );
  return m;
}

function createReflectionMatrix4() {
  const m = new THREE.Matrix4();
  m.set(
    1,  0, 0, 0,
    0, -1, 0, 0,
    0,  0, 1, 0,
    0,  0, 0, 1
  );
  return m;
}

function computeDet3(mat4) {
  const e = mat4.elements;
  const m11 = e[0], m21 = e[1], m31 = e[2];
  const m12 = e[4], m22 = e[5], m32 = e[6];
  const m13 = e[8], m23 = e[9], m33 = e[10];

  return (
    m11 * (m22 * m33 - m23 * m32) -
    m12 * (m21 * m33 - m23 * m31) +
    m13 * (m21 * m32 - m22 * m31)
  );
}

function ensureDeformWrapper(entity) {
  if (!entity) return null;

  let wrapper = entity.userData.deformWrapper;
  if (!wrapper) {
    wrapper = new THREE.Group();
    wrapper.name = 'MatrixDeformWrapper';
    wrapper.matrixAutoUpdate = false;

    const existingChildren = [...entity.children];
    existingChildren.forEach((child) => {
      wrapper.add(child);
    });
    entity.add(wrapper);

    entity.userData.deformWrapper = wrapper;
    entity.userData.currentLinear = new THREE.Matrix4();
    entity.userData.targetLinear = new THREE.Matrix4();
    entity.userData.deformTimer = 0;
    entity.userData.comboChain = [];
    entity.userData.localBounds = null;
  }

  const extraChildren = entity.children.filter((c) => c !== wrapper);
  if (extraChildren.length > 0) {
    extraChildren.forEach((c) => wrapper.add(c));
    entity.userData.localBounds = null;
  }

  if (!entity.userData.localBounds && wrapper.children.length > 0) {
    entity.updateMatrixWorld(true);
    wrapper.matrix.identity();
    wrapper.matrixWorldNeedsUpdate = true;
    wrapper.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(wrapper);
    const worldToLocal = new THREE.Matrix4().copy(entity.matrixWorld).invert();
    box.applyMatrix4(worldToLocal);

    if (isFinite(box.min.y) && isFinite(box.max.y) && box.max.y > box.min.y) {
      entity.userData.localBounds = box;
    }

    wrapper.traverse((node) => {
      if (node.isMesh) {
        node.frustumCulled = false;
      }
      if (node.isMesh && node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        mats.forEach((mat) => {
          mat.side = THREE.DoubleSide;
          mat.needsUpdate = true;
        });
      }
    });
  }

  return wrapper;
}

function computeGroundCompensationY(localBounds, linearMat) {
  if (!localBounds) return 0;
  const xs = [localBounds.min.x, localBounds.max.x];
  const ys = [localBounds.min.y, localBounds.max.y];
  const zs = [localBounds.min.z, localBounds.max.z];

  let minTransformedY = Infinity;
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        _corner.set(xs[ix], ys[iy], zs[iz]).applyMatrix4(linearMat);
        if (_corner.y < minTransformedY) {
          minTransformedY = _corner.y;
        }
      }
    }
  }
  return isFinite(minTransformedY) ? -minTransformedY : 0;
}

function getTargetWorldCenterAndRadius(target, outCenter, isBoss = false) {
  if (!isBoss) {
    outCenter.copy(target.position);
    const scaleFactor = target.scale ? target.scale.x : 1.5;
    return 1.1 * scaleFactor;
  }

  _tempBox.setFromObject(target);
  if (!_tempBox.isEmpty()) {
    _tempBox.getCenter(outCenter);
    _tempBox.getSize(_tempSize);
    return Math.max(_tempSize.x, _tempSize.z) * 0.5;
  }
  outCenter.copy(target.position);
  return 2.2;
}

function interruptEnemyAttack(data) {
  if (!data) return;
  if (data.isAttacking) {
    data.isAttacking = false;
    data.hasShot = false;
    data.attackTimer = 0;
    data.attackCooldown = Math.max(data.attackCooldown || 0, 0.8);
  }
  if (data.parts) {
    if (data.parts.nockedArrow) data.parts.nockedArrow.visible = false;
    if (data.parts.chargeVfx) data.parts.chargeVfx.visible = false;
    if (data.parts.castSigil) data.parts.castSigil.visible = false;
    if (data.parts.chargeOrb) data.parts.chargeOrb.visible = false;
  }
}

function disposeVfxObject(obj) {
  if (!obj) return;
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
      else child.material.dispose();
    }
  });
}

function spawnSkillGeometricVfx(scene, player, yaw, keyCode, cfg) {
  const group = new THREE.Group();
  group.userData.keepInStage2 = true;
  group.position.set(player.position.x, player.position.y + 0.15, player.position.z);
  group.rotation.y = yaw;

  const halfRad = cfg.halfAngleDeg * DEG2RAD;
  const baseGeo = new THREE.RingGeometry(1.1, cfg.range, 28, 1, Math.PI / 2 - halfRad, halfRad * 2);
  baseGeo.rotateX(-Math.PI / 2);
  const baseMat = new THREE.MeshBasicMaterial({
    color: cfg.color,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const baseSector = new THREE.Mesh(baseGeo, baseMat);
  baseSector.position.y = 0.12;
  baseSector.scale.setScalar(0.25);
  group.add(baseSector);

  let maxLife = 0.55;
  let onUpdate = null;

  if (keyCode === 'KeyQ') {
    // Q 旋轉矩陣 R(θ)：三層 3D 氣旋圓環 + 旋轉風刃弧片
    maxLife = 0.62;
    const vortexGroup = new THREE.Group();
    vortexGroup.position.set(0, 0.9, -3.2);
    group.add(vortexGroup);

    const rings = [];
    for (let i = 0; i < 3; i++) {
      const rGeo = new THREE.TorusGeometry(1.5 + i * 1.15, 0.08 + i * 0.02, 10, 36);
      rGeo.rotateX(Math.PI / 2);
      const rMat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xe0f2fe : cfg.color,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const ring = new THREE.Mesh(rGeo, rMat);
      ring.position.y = i * 0.75;
      ring.rotation.x = (i - 1) * 0.18;
      vortexGroup.add(ring);
      rings.push({ mesh: ring, mat: rMat, dir: i % 2 === 0 ? 1 : -1 });
    }

    const blades = [];
    for (let i = 0; i < 4; i++) {
      const bGeo = new THREE.RingGeometry(1.8, 3.6, 16, 1, 0, Math.PI * 0.45);
      bGeo.rotateX(-Math.PI / 2);
      const bMat = new THREE.MeshBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const blade = new THREE.Mesh(bGeo, bMat);
      blade.position.y = 0.35 + i * 0.45;
      blade.rotation.y = (i / 4) * Math.PI * 2;
      blade.rotation.z = 0.22;
      vortexGroup.add(blade);
      blades.push({ mesh: blade, mat: bMat });
    }

    onUpdate = (p, dt) => {
      baseSector.scale.setScalar(0.25 + p * 0.85);
      baseMat.opacity = 0.42 * (1 - p);
      vortexGroup.position.z = -2.2 - p * (cfg.range * 0.55);
      vortexGroup.rotation.y += dt * 11.5;
      vortexGroup.scale.setScalar(0.65 + p * 0.95);
      rings.forEach((r, idx) => {
        r.mesh.rotation.y += dt * (7 + idx * 3) * r.dir;
        r.mesh.position.y = idx * 0.75 + p * 1.4;
        r.mat.opacity = 0.85 * (1 - p);
      });
      blades.forEach((b) => {
        b.mat.opacity = 0.75 * (1 - p);
      });
    };
  } else if (keyCode === 'KeyE') {
    // E 錯切矩陣 Sh：三道平行傾斜空間裂痕橫向錯位推進
    maxLife = 0.52;
    const shearBands = [];
    const shearMat4 = new THREE.Matrix4().makeShear(0.65, 0, 0, 0, 0, 0);

    for (let i = 0; i < 3; i++) {
      const bandGeo = new THREE.PlaneGeometry(cfg.range * 0.65, 0.55 + i * 0.12);
      bandGeo.applyMatrix4(shearMat4);
      const bandMat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xd1fae5 : cfg.color,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.position.set((i - 1) * 0.6, 0.9 + i * 0.65, -2.4 - i * 1.4);
      band.rotation.x = -0.35;
      group.add(band);
      shearBands.push({ mesh: band, mat: bandMat, idx: i, sign: i % 2 === 0 ? 1 : -1 });
    }

    onUpdate = (p) => {
      baseSector.scale.setScalar(0.25 + p * 0.85);
      baseMat.opacity = 0.4 * (1 - p);
      const ease = 1 - Math.pow(1 - p, 2);
      shearBands.forEach((b) => {
        b.mesh.position.z = -2.2 - b.idx * 1.1 - ease * (cfg.range * 0.65);
        b.mesh.position.x = (b.idx - 1) * 0.6 + b.sign * ease * 3.2;
        b.mesh.scale.set(0.6 + ease * 0.8, 1 - p * 0.45, 1);
        b.mat.opacity = 0.9 * (1 - p);
      });
    };
  } else if (keyCode === 'KeyR') {
    // R 反射矩陣 H (det=-1)：中央鏡面 + 上下鏡像稜鏡瞬間翻轉對調
    maxLife = 0.60;
    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.set(0, 1.7, -cfg.range * 0.42);
    group.add(mirrorGroup);

    const planeGeo = new THREE.CircleGeometry(cfg.range * 0.42, 32);
    planeGeo.rotateX(-Math.PI / 2);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0xfda4af,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const mirrorPlane = new THREE.Mesh(planeGeo, planeMat);
    mirrorGroup.add(mirrorPlane);

    const rimGeo = new THREE.TorusGeometry(cfg.range * 0.42, 0.09, 10, 40);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const mirrorRim = new THREE.Mesh(rimGeo, rimMat);
    mirrorGroup.add(mirrorRim);

    const prismGeo = new THREE.OctahedronGeometry(1.55, 0);
    const topMat = new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
      wireframe: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const botMat = new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      wireframe: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const topPrism = new THREE.Mesh(prismGeo, topMat);
    const botPrism = new THREE.Mesh(prismGeo, botMat);
    topPrism.position.y = 1.65;
    botPrism.position.y = -1.65;
    mirrorGroup.add(topPrism, botPrism);

    onUpdate = (p, dt) => {
      baseSector.scale.setScalar(0.25 + p * 0.85);
      baseMat.opacity = 0.42 * (1 - p);
      // 翻轉效果：scale.y 從 +1 瞬間穿過 0 變成 -1（呈現 det = -1 反轉）
      const flip = Math.cos(p * Math.PI);
      topPrism.position.y = 1.75 * flip;
      botPrism.position.y = -1.75 * flip;
      topPrism.scale.set(1 + p * 0.45, Math.abs(flip) < 0.08 ? 0.08 : flip, 1 + p * 0.45);
      botPrism.scale.set(1 + p * 0.45, Math.abs(flip) < 0.08 ? 0.08 : -flip, 1 + p * 0.45);
      topPrism.rotation.y += dt * 7;
      botPrism.rotation.y -= dt * 7;
      mirrorRim.scale.setScalar(0.6 + p * 0.85);
      mirrorPlane.scale.setScalar(0.6 + p * 0.85);
      planeMat.opacity = 0.55 * (1 - p);
      rimMat.opacity = 0.92 * (1 - p);
      topMat.opacity = 0.95 * (1 - p);
      botMat.opacity = 0.95 * (1 - p);
    };
  } else if (keyCode === 'KeyF') {
    // F 投影矩陣 P (det=0)：3D 金色線框立方體高速壓扁坍縮成 2D 衝擊環
    maxLife = 0.65;
    const projGroup = new THREE.Group();
    projGroup.position.set(0, 0.15, -cfg.range * 0.45);
    group.add(projGroup);

    const cubeGeo = new THREE.BoxGeometry(3.4, 3.4, 3.4);
    const cubeMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      wireframe: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const cube = new THREE.Mesh(cubeGeo, cubeMat);
    cube.position.y = 2.6;
    projGroup.add(cube);

    const innerGeo = new THREE.BoxGeometry(2.6, 2.6, 2.6);
    const innerMat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const innerCube = new THREE.Mesh(innerGeo, innerMat);
    innerCube.position.y = 2.6;
    projGroup.add(innerCube);

    const ringGeo = new THREE.RingGeometry(0.8, 2.2, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const shockRing = new THREE.Mesh(ringGeo, ringMat);
    shockRing.position.y = 0.12;
    projGroup.add(shockRing);

    onUpdate = (p, dt) => {
      baseSector.scale.setScalar(0.25 + p * 0.85);
      baseMat.opacity = 0.45 * (1 - p);

      const slamT = Math.min(1, p / 0.42);
      const squashY = Math.max(0.03, 1 - Math.pow(slamT, 2) * 0.97);
      const spreadXZ = 1 + Math.pow(slamT, 1.5) * 1.15;
      const posY = 2.6 * (1 - Math.pow(slamT, 2)) + 0.12;

      cube.position.y = posY;
      cube.scale.set(spreadXZ, squashY, spreadXZ);
      cube.rotation.y += dt * 4.5 * (1 - slamT * 0.8);
      innerCube.position.y = posY;
      innerCube.scale.set(spreadXZ, squashY, spreadXZ);
      innerCube.rotation.y = cube.rotation.y;

      const fade = p > 0.45 ? 1 - (p - 0.45) / 0.55 : 1;
      cubeMat.opacity = 0.95 * fade;
      innerMat.opacity = 0.35 * fade;

      if (p >= 0.35) {
        const rp = (p - 0.35) / 0.65;
        shockRing.scale.setScalar(1 + rp * 3.4);
        ringMat.opacity = 0.9 * (1 - rp);
      }
    };
  }

  scene.add(group);
  activeVfx.push({ mesh: group, life: maxLife, maxLife, onUpdate });
}

function spawnCalibrationPulseVfx(scene, player, colorHex, isCalibrated = false) {
  const maxR = isCalibrated ? 16 : 9;
  const geo = new THREE.RingGeometry(0.8, maxR, 48);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    color: isCalibrated ? 0x38bdf8 : colorHex,
    transparent: true,
    opacity: isCalibrated ? 0.85 : 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.keepInStage2 = true;
  mesh.position.set(player.position.x, player.position.y + 0.22, player.position.z);
  mesh.scale.setScalar(0.15);

  scene.add(mesh);
  activeVfx.push({ mesh, mat, geo, life: 0.45, maxLife: 0.45 });
}

function updateVfx(scene, dt) {
  for (let i = activeVfx.length - 1; i >= 0; i--) {
    const v = activeVfx[i];
    v.life -= dt;
    const progress = 1 - Math.max(v.life, 0) / v.maxLife;
    if (typeof v.onUpdate === 'function') {
      v.onUpdate(progress, dt);
    } else {
      v.mesh.scale.setScalar(0.2 + progress * 0.85);
      if (v.mat) v.mat.opacity = 0.55 * (1 - progress);
    }

    if (v.life <= 0) {
      scene.remove(v.mesh);
      disposeVfxObject(v.mesh);
      activeVfx.splice(i, 1);
    }
  }
}

function pulseSkillSlot(keyCode) {
  const ui = skillSlotEls[keyCode];
  if (!ui) return;
  ui.slot.classList.add('is-cast');
  setTimeout(() => ui.slot.classList.remove('is-cast'), 200);
}

export function triggerSkill(keyCode, scene, player, yaw, minions, bossMonster, options = {}) {
  if (isStage2MapActive()) {
    const s2Cfg = STAGE2_SKILL_CONFIG[keyCode];
    if (!s2Cfg) return false;
    if (cooldowns[keyCode] > 0) return false;

    const mapInfo = getStage2MapState();
    let opMatrix = s2Cfg.matrix2x2;

    if (keyCode === 'KeyF') {
      resetPlayerMatrixB();
      opMatrix = [...mapInfo.matrixA];
    }

    cooldowns[keyCode] = s2Cfg.cooldown;
    pulseSkillSlot(keyCode);
    const becameCalibrated = applyPlayerMatrixTransform(opMatrix);
    spawnCalibrationPulseVfx(scene, player, s2Cfg.color, becameCalibrated);
    updateStage2HudDisplay();
    return true;
  }

  const cfg = SKILL_CONFIG[keyCode];
  if (!cfg) return false;
  if (cooldowns[keyCode] > 0) return false;

  cooldowns[keyCode] = cfg.cooldown;
  pulseSkillSlot(keyCode);
  spawnSkillGeometricVfx(scene, player, yaw, keyCode, cfg);

  _forward.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();

  let minionMat;
  if (keyCode === 'KeyQ') minionMat = createRotationMatrix4(Math.PI / 2);
  else if (keyCode === 'KeyE') minionMat = createShearMatrix4(0.75);
  else if (keyCode === 'KeyR') minionMat = createReflectionMatrix4();
  else if (keyCode === 'KeyF') minionMat = createProjectionMatrix4(0.03);

  let hitMinionCount = 0;

  // 僅對一般小怪套用線性變形，絕不影響 Boss
  minions.forEach((target) => {
    if (!target || !target.visible) return;

    ensureDeformWrapper(target);

    const targetRadius = getTargetWorldCenterAndRadius(target, _tempCenter, false);
    _toEnemy.set(
      _tempCenter.x - player.position.x,
      0,
      _tempCenter.z - player.position.z
    );
    const dist = _toEnemy.length();

    const effectiveRange = cfg.range + targetRadius;
    if (dist > effectiveRange || dist < 0.001) return;

    _toEnemy.normalize();
    const dot = _forward.dot(_toEnemy);
    const cosThreshold = Math.cos(cfg.halfAngleDeg * DEG2RAD);
    if (dot < cosThreshold) return;

    hitMinionCount++;

    if (keyCode === 'KeyF' && target.userData.isFlattened) {
      target.userData.deformTimer = FLATTEN_ROOT_DURATION;
      target.userData.rootTimer = FLATTEN_ROOT_DURATION;
    } else if (target.userData.deformTimer > 0) {
      target.userData.targetLinear.multiplyMatrices(minionMat, target.userData.targetLinear);
      target.userData.comboChain.unshift(cfg.symbol);
      if (target.userData.comboChain.length > 4) target.userData.comboChain.pop();
    } else {
      target.userData.targetLinear.copy(minionMat);
      target.userData.comboChain = [cfg.symbol];
    }

    if (keyCode === 'KeyF') {
      target.userData.deformTimer = FLATTEN_ROOT_DURATION;
      target.userData.rootTimer = FLATTEN_ROOT_DURATION;
      target.userData.isFlattened = true;
    } else {
      target.userData.deformTimer = 6.0;
      if (target.userData.isFlattened) {
        target.userData.rootTimer = 6.0;
      }
    }

    inspectedTarget = target;

    if (cfg.knockback > 0) {
      target.position.x += _toEnemy.x * cfg.knockback * 0.45;
      target.position.z += _toEnemy.z * cfg.knockback * 0.45;
    }

    if (target.userData) {
      if (keyCode === 'KeyQ') {
        target.userData.deformYawOffset =
          ((target.userData.deformYawOffset || 0) + Math.PI / 2) % (Math.PI * 2);
        interruptEnemyAttack(target.userData);
        target.userData.staggerTimer = Math.max(target.userData.staggerTimer || 0, 0.65);
        target.userData.attackCooldown = Math.max(target.userData.attackCooldown || 0, 1.1);
      } else if (keyCode === 'KeyE') {
        target.userData.slowTimer = Math.max(target.userData.slowTimer || 0, 1.8);
        target.userData.slowMultiplier = Math.min(target.userData.slowMultiplier || 1, 0.65);
      } else if (keyCode === 'KeyR') {
        interruptEnemyAttack(target.userData);
        target.userData.slowTimer = Math.max(target.userData.slowTimer || 0, 4.5);
        target.userData.slowMultiplier = 0.35;
      } else if (keyCode === 'KeyF') {
        interruptEnemyAttack(target.userData);
      }
    }
  });

  // 獨立檢測技能扇形是否掃到 Boss：若掃到則完全不受影響並跳出提示詞
  let hitBossImmune = false;
  if (bossMonster && bossMonster.visible) {
    const bossRadius = getTargetWorldCenterAndRadius(bossMonster, _tempCenter, true);
    _toEnemy.set(
      _tempCenter.x - player.position.x,
      0,
      _tempCenter.z - player.position.z
    );
    const distToBoss = _toEnemy.length();
    const bossCheckRange = cfg.range + bossRadius + 2.0;

    if (distToBoss > 0.001 && distToBoss <= bossCheckRange) {
      _toEnemy.normalize();
      const dotBoss = _forward.dot(_toEnemy);
      const cosThreshold = Math.cos(cfg.halfAngleDeg * DEG2RAD);
      if (dotBoss >= cosThreshold || distToBoss <= bossRadius + 3.0) {
        hitBossImmune = true;
        notifyBossSkillImmune(
          scene,
          bossMonster,
          `${cfg.name} (${cfg.key})`,
          Boolean(options.skipBossWarning)
        );
      }
    }
  }

  if (hitBossImmune) {
    updateMatrixHudDisplay(
      `【技能免疫】Boss 不受 ${cfg.name} 影響`,
      new THREE.Matrix4(),
      ['I'],
      true
    );
  } else if (hitMinionCount === 0) {
    updateMatrixHudDisplay(
      `${cfg.name} (${cfg.mathTag}) — 未命中目標`,
      minionMat,
      [cfg.symbol],
      false
    );
  }

  return true;
}

export function resetAllMatrices(minions) {
  if (resetCardEl) {
    resetCardEl.classList.add('is-cast');
    setTimeout(() => resetCardEl.classList.remove('is-cast'), 200);
  }

  if (isStage2MapActive()) {
    resetPlayerMatrixB();
    updateStage2HudDisplay();
    return;
  }

  // 僅還原小怪矩陣狀態（Boss 本身免疫技能）
  minions.forEach((entity) => {
    if (entity && entity.userData) {
      if (entity.userData.deformWrapper) {
        entity.userData.targetLinear.identity();
        entity.userData.deformTimer = 0;
        entity.userData.comboChain = [];
      }
      entity.userData.deformYawOffset = 0;
      entity.userData.staggerTimer = 0;
      entity.userData.rootTimer = 0;
      entity.userData.isFlattened = false;
      entity.userData.slowTimer = 0;
      entity.userData.slowMultiplier = 1.0;
    }
  });
  inspectedTarget = null;
  updateMatrixHudDisplay('單位矩陣 I (原始狀態)', new THREE.Matrix4(), ['I'], false);
}

export function updateSkills(scene, minions, bossMonster, dt) {
  for (const k of Object.keys(cooldowns)) {
    if (cooldowns[k] > 0) {
      cooldowns[k] = Math.max(0, cooldowns[k] - dt);
    }
  }

  updateVfx(scene, dt);

  const inStage2 = isStage2MapActive();
  const isStage3 = inStage2 && getStage2MapState().stage3Locked;

  if (matrixHudEl) matrixHudEl.style.display = isStage3 ? 'none' : 'block';
  const skillBarEl = document.getElementById('matrix-skill-bar');
  if (skillBarEl) skillBarEl.style.display = isStage3 ? 'none' : 'flex';

  syncSkillBarMode(inStage2);

  if (inStage2) {
    if (!isStage3) {
      stage2HudTimer += dt;
      if (stage2HudTimer >= 0.12) {
        stage2HudTimer = 0;
        updateStage2HudDisplay();
      }
      updateSkillBarUi();
    }
    return;
  }

  // 僅對一般小怪執行矩陣變形插值與地面高度補償
  minions.forEach((entity) => {
    ensureDeformWrapper(entity);
    const data = entity.userData;
    const wrapper = data && data.deformWrapper;
    if (!wrapper) return;

    if ((data.slowTimer || 0) <= 0) {
      data.slowMultiplier = 1.0;
    }

    if (data.deformTimer > 0) {
      data.deformTimer -= dt;

      if (data.isFlattened && ((data.rootTimer || 0) <= 0 || data.deformTimer <= 0)) {
        data.deformTimer = 0;
        data.rootTimer = 0;
        data.isFlattened = false;
      }

      if (data.deformTimer <= 0) {
        data.deformTimer = 0;
        data.targetLinear.identity();
        data.comboChain = [];
        data.deformYawOffset = 0;
        data.isFlattened = false;
      }
    } else if (data.isFlattened) {
      data.rootTimer = 0;
      data.isFlattened = false;
    }

    const curE = data.currentLinear.elements;
    const tarE = data.targetLinear.elements;
    const lerpSpeed = Math.min(dt * 10, 1);
    for (let i = 0; i < 16; i++) {
      const nextVal = curE[i] + (tarE[i] - curE[i]) * lerpSpeed;
      curE[i] = Number.isFinite(nextVal) ? nextVal : (i % 5 === 0 ? 1 : 0);
    }

    if (Math.abs(curE[5]) < 0.08) {
      curE[5] = curE[5] < 0 ? -0.08 : 0.08;
    }

    const compY = computeGroundCompensationY(data.localBounds, data.currentLinear);
    wrapper.matrix.copy(data.currentLinear);
    wrapper.matrix.elements[13] = Number.isFinite(compY) ? compY : 0;
    wrapper.matrixWorldNeedsUpdate = true;
  });

  if (inspectedTarget && inspectedTarget.parent && inspectedTarget.userData.deformTimer > 0) {
    const d = inspectedTarget.userData;
    const name = `小怪 (${d.subtype})`;
    updateMatrixHudDisplay(
      `鎖定目標：${name} (${d.deformTimer.toFixed(1)}s)`,
      d.targetLinear,
      d.comboChain,
      false
    );
  }

  updateSkillBarUi();
}

export function initSkills() {
  injectEldenSkillStyles();

  // 左上角矩陣監視銘牌（對齊 280px 寬度並置於波次面板下方，完全不重疊）
  if (!document.getElementById('matrix-hud-panel')) {
    const panel = document.createElement('div');
    panel.id = 'matrix-hud-panel';
    Object.assign(panel.style, {
      position: 'fixed',
      top: '146px',
      left: '26px',
      width: '280px',
      boxSizing: 'border-box',
      padding: '10px 12px',
      background: 'linear-gradient(180deg, rgba(16, 14, 12, 0.90), rgba(8, 7, 6, 0.94))',
      border: '1px solid rgba(212, 175, 55, 0.52)',
      borderLeft: '2px solid #dfc17d',
      boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.95), 0 6px 18px rgba(0, 0, 0, 0.72)',
      color: '#e8dec8',
      fontFamily: 'Consolas, Monaco, monospace',
      fontSize: '12px',
      lineHeight: '1.45',
      pointerEvents: 'none',
      zIndex: '18'
    });
    document.body.appendChild(panel);
    matrixHudEl = panel;
    updateMatrixHudDisplay('單位矩陣 I (按 Q/E/R/F 施放)', new THREE.Matrix4(), ['I'], false);
  }

  // 左下角艾爾登古銅金技能銘牌列
  if (!document.getElementById('matrix-skill-bar')) {
    const bar = document.createElement('div');
    bar.id = 'matrix-skill-bar';

    Object.entries(SKILL_CONFIG).forEach(([code, cfg]) => {
      const slot = document.createElement('div');
      slot.className = 'er-skill-card is-ready';

      const keyBadge = document.createElement('span');
      keyBadge.className = 'er-skill-key-badge';
      keyBadge.textContent = cfg.key;

      const glyphEl = document.createElement('div');
      glyphEl.className = 'er-skill-glyph';
      glyphEl.textContent = cfg.glyph;

      const titleEl = document.createElement('div');
      titleEl.className = 'er-skill-title';
      titleEl.textContent = cfg.name;

      const tagEl = document.createElement('div');
      tagEl.className = 'er-skill-tag';
      tagEl.textContent = cfg.mathTag;

      const cdOverlay = document.createElement('div');
      cdOverlay.className = 'er-skill-cd-curtain';

      slot.appendChild(keyBadge);
      slot.appendChild(glyphEl);
      slot.appendChild(titleEl);
      slot.appendChild(tagEl);
      slot.appendChild(cdOverlay);
      bar.appendChild(slot);
      skillSlotEls[code] = { slot, keyBadge, glyphEl, titleEl, tagEl, cdOverlay };
    });

    const resetCard = document.createElement('div');
    resetCard.className = 'er-skill-card is-ready';
    resetCard.innerHTML = `
      <span class="er-skill-key-badge">T</span>
      <div class="er-skill-glyph">↺</div>
      <div class="er-skill-title">重置矩陣</div>
      <div class="er-skill-tag">還原為 I</div>
    `;
    bar.appendChild(resetCard);
    resetCardEl = resetCard;

    document.body.appendChild(bar);
  }
}

function syncSkillBarMode(inStage2) {
  const targetMode = inStage2 ? 'STAGE2' : 'STAGE1';
  if (lastSkillBarMode === targetMode) return;
  lastSkillBarMode = targetMode;

  const sourceMap = inStage2 ? STAGE2_SKILL_CONFIG : SKILL_CONFIG;
  Object.entries(sourceMap).forEach(([code, cfg]) => {
    const ui = skillSlotEls[code];
    if (!ui) return;
    ui.glyphEl.textContent = cfg.glyph;
    ui.titleEl.textContent = cfg.name;
    ui.tagEl.textContent = cfg.mathTag;
    ui.slot.classList.toggle('is-stage2', inStage2);
  });

  if (resetCardEl) {
    resetCardEl.classList.toggle('is-stage2', inStage2);
    resetCardEl.innerHTML = inStage2
      ? `
        <span class="er-skill-key-badge">T</span>
        <div class="er-skill-glyph">↺</div>
        <div class="er-skill-title">重置藍線 B</div>
        <div class="er-skill-tag">歸回正交 I</div>
      `
      : `
        <span class="er-skill-key-badge">T</span>
        <div class="er-skill-glyph">↺</div>
        <div class="er-skill-title">重置矩陣</div>
        <div class="er-skill-tag">還原為 I</div>
      `;
  }
}

function fmt(n) {
  const clean = Math.abs(n) < 0.005 ? 0 : n;
  return (clean >= 0 ? ' ' : '') + clean.toFixed(2);
}

function updateStage2HudDisplay() {
  if (!matrixHudEl) return;
  const info = getStage2MapState();
  const A = info.matrixA;
  const B = info.matrixB;
  const net = info.matrixBA;
  const cal = info.isCalibrated;

  matrixHudEl.style.borderColor = cal
    ? 'rgba(223, 193, 125, 0.85)'
    : 'rgba(192, 132, 252, 0.65)';
  matrixHudEl.style.borderLeftColor = cal ? '#dfc17d' : '#c084fc';

  const statusHtml = cal
    ? `<span style="color:#dfc17d;font-weight:bold;">✦ 藍線已與紫線同向 (B = A)！直線破防</span>`
    : `<span style="color:#e879f9;font-weight:bold;">⚠ 藍線未對齊紫線 (B ≠ A)，彈道偏折中</span>`;

  matrixHudEl.innerHTML = `
    <div style="font-family:'Cinzel','Noto Serif TC',serif;color:#dfc17d;font-weight:600;letter-spacing:0.08em;margin-bottom:4px;">
      🌌 虛空基底對齊：紫線 A vs 藍線 B
    </div>
    <div style="font-size:11px;margin-bottom:6px;">${statusHtml}</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-bottom:6px;">
      <div style="background:rgba(0,0,0,0.55);padding:5px 6px;border:1px solid rgba(192,132,252,0.35);">
        <div style="color:#d8b4fe;font-size:10.5px;">紫線 A (Boss)</div>
        <div style="white-space:pre;font-size:11.5px;">⎡${fmt(A[0])} ${fmt(A[1])}⎤\n⎣${fmt(A[2])} ${fmt(A[3])}⎦</div>
      </div>
      <div style="background:rgba(0,0,0,0.55);padding:5px 6px;border:1px solid rgba(212,175,55,0.38);">
        <div style="color:#dfc17d;font-size:10.5px;">藍線 B (玩家)</div>
        <div style="white-space:pre;font-size:11.5px;">⎡${fmt(B[0])} ${fmt(B[1])}⎤\n⎣${fmt(B[2])} ${fmt(B[3])}⎦</div>
      </div>
    </div>
    <div style="background:rgba(5,4,4,0.75);padding:5px 7px;border:1px solid ${cal ? 'rgba(223,193,125,0.65)' : 'rgba(126,34,206,0.65)'};">
      <div style="color:${cal ? '#dfc17d' : '#d8b4fe'};font-size:10.5px;">抵消矩陣 B⁻¹A（目標 I）：</div>
      <div style="white-space:pre;font-size:12px;">⎡${fmt(net[0])}  ${fmt(net[1])}⎤  det = ${info.det.toFixed(2)}\n⎣${fmt(net[2])}  ${fmt(net[3])}⎦</div>
    </div>
  `;
}

function updateMatrixHudDisplay(title, mat4, comboChain, isBossImmune) {
  if (!matrixHudEl) return;
  matrixHudEl.style.borderColor = 'rgba(212, 175, 55, 0.52)';
  matrixHudEl.style.borderLeftColor = '#dfc17d';
  const e = mat4.elements;
  const det = computeDet3(mat4);
  const formula = comboChain.length > 0 ? comboChain.join(' · ') : 'I';

  let detMeaning = '體積與定向不變';
  if (isBossImmune) detMeaning = '首領霸體免疫變形，維持單位矩陣';
  else if (Math.abs(det) < 0.15) detMeaning = '奇異矩陣（3D 降維壓縮）';
  else if (det < 0) detMeaning = '負行列式（空間定向反轉）';

  matrixHudEl.innerHTML = `
    <div style="font-family:'Cinzel','Noto Serif TC',serif;color:#dfc17d;font-weight:600;letter-spacing:0.06em;margin-bottom:3px;">
      ${title}
    </div>
    <div style="color:#bfb299;font-size:11px;margin-bottom:5px;">複合運算：M_total = ${formula}</div>
    <div style="background:rgba(0,0,0,0.55);padding:5px 7px;border:1px solid rgba(212,175,55,0.25);white-space:pre;color:#f3e8d2;">┌ ${fmt(e[0])}  ${fmt(e[4])}  ${fmt(e[8])} ┐
│ ${fmt(e[1])}  ${fmt(e[5])}  ${fmt(e[9])} │
└ ${fmt(e[2])}  ${fmt(e[6])}  ${fmt(e[10])} ┘</div>
    <div style="margin-top:5px;font-size:11.5px;">
      det(M) = <span style="color:#dfc17d;font-weight:bold;">${det.toFixed(2)}</span>
      <span style="color:#a99672;">(${detMeaning})</span>
    </div>
  `;
}

function updateSkillBarUi() {
  const inStage2 = isStage2MapActive();
  const sourceMap = inStage2 ? STAGE2_SKILL_CONFIG : SKILL_CONFIG;
  Object.entries(sourceMap).forEach(([code]) => {
    const ui = skillSlotEls[code];
    if (!ui) return;
    const cd = cooldowns[code];
    if (cd > 0) {
      ui.slot.classList.remove('is-ready');
      ui.slot.classList.add('is-cooldown');
      ui.cdOverlay.style.display = 'flex';
      ui.cdOverlay.textContent = cd >= 1 ? Math.ceil(cd) + 's' : cd.toFixed(1) + 's';
    } else {
      ui.slot.classList.remove('is-cooldown');
      ui.slot.classList.add('is-ready');
      ui.cdOverlay.style.display = 'none';
    }
  });
}