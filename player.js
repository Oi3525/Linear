// js/player.js — 負責載入拜倫模型、綁定法杖、骨架動畫與艾爾登風格前滾翻
export function createByronPlayer(scene, gltfLoader) {
  const player = new THREE.Group();
  player.position.set(0, 0.55, 18);
  scene.add(player);

  const byronRig = {
    model: null,
    leftLeg: null,
    rightLeg: null,
    leftArm: null,
    rightArm: null,
    leftHand: null,
    caneBone: null,
    initRot: {},
    attackSwingTimer: 0,
    // 翻滾狀態參數
    rollTimer: 0,
    rollDuration: 0.46,
    pivotHeight: 0.9,
    footOffsetY: 0,
    chargeHoverBlend: 0
  };

  const onByronLoaded = (gltf) => {
      const model = gltf.scene;
      byronRig.model = model;

      model.scale.set(0.2, 0.2, 0.2);
      model.rotation.y = Math.PI;

      model.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          if (child.material) {
            child.material.metalness = 0.05;
            child.material.roughness = 0.75;
            if (child.material.map) {
              child.material.map.encoding = THREE.sRGBEncoding;
            }
            child.material.needsUpdate = true;
          }
        }

        const name = child.name || '';
        const nameLower = name.toLowerCase();

        if (child.isBone) {
          const isMainBone = !name.includes('_sSSC');

          if (nameLower.includes('cane') && isMainBone && !byronRig.caneBone) {
            byronRig.caneBone = child;
          }

          if (
            nameLower.includes('bottle') ||
            nameLower.includes('jar') ||
            nameLower.includes('owl') ||
            nameLower.includes('flask') ||
            nameLower.includes('prop')
          ) {
            if (!nameLower.includes('cane')) {
              child.scale.set(0, 0, 0);
            }
          }

          if (name.startsWith('L_upperLeg') && isMainBone && !byronRig.leftLeg) {
            byronRig.leftLeg = child;
            byronRig.initRot.leftLeg = child.rotation.clone();
          }
          if (name.startsWith('R_upperLeg') && isMainBone && !byronRig.rightLeg) {
            byronRig.rightLeg = child;
            byronRig.initRot.rightLeg = child.rotation.clone();
          }
          if (name.startsWith('L_shoulder') && isMainBone && !byronRig.leftArm) {
            byronRig.leftArm = child;
            byronRig.initRot.leftArm = child.rotation.clone();
          }
          if (name.startsWith('R_shoulder') && isMainBone && !byronRig.rightArm) {
            byronRig.rightArm = child;
            byronRig.initRot.rightArm = child.rotation.clone();
          }
          if (name.startsWith('L_wrist') && isMainBone && !byronRig.leftHand) {
            byronRig.leftHand = child;
          }
        }
      });

      player.add(model);

      // 量測模型實際高度與腳底偏移，避免腳部沉入地上魔法陣或地板
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const modelHeight = box.max.y - box.min.y;
      if (isFinite(modelHeight) && modelHeight > 0.1) {
        byronRig.pivotHeight = modelHeight * 0.5;
      }
      const localMinY = box.min.y - player.position.y;
      if (isFinite(localMinY) && Math.abs(localMinY) < 2.0) {
        byronRig.footOffsetY = -localMinY + 0.04;
      }

      if (byronRig.leftHand && byronRig.caneBone) {
        byronRig.leftHand.attach(byronRig.caneBone);
        byronRig.caneBone.position.set(0.35, 0.1, 0.15);
        byronRig.initRot.caneBone = byronRig.caneBone.rotation.clone();
      }
  };

  // 優先從根目錄讀取 ./byron.glb（相容 GitHub Pages），若不存在則自動備援讀取 ./模組/byron.glb
  gltfLoader.load(
    './byron.glb',
    onByronLoaded,
    undefined,
    () => {
      gltfLoader.load(
        './模組/byron.glb',
        onByronLoaded,
        undefined,
        (err) => {
          console.error('讀取 byron.glb 失敗:', err);
        }
      );
    }
  );

  return { player, byronRig };
}

// 觸發艾爾登風格前滾翻
export function startByronRoll(byronRig, duration = 0.46) {
  if (!byronRig) return;
  byronRig.rollDuration = duration;
  byronRig.rollTimer = duration;
}

export function updateByronAnimation(player, byronRig, isMoving, dt, elapsed) {
  if (!byronRig.model) return;

  // ==========================================
  // 優先處理：艾爾登風格前滾翻（質心共軛旋轉 + 縮身抱膝）
  // ==========================================
  if (byronRig.rollTimer > 0) {
    byronRig.rollTimer = Math.max(0, byronRig.rollTimer - dt);
    const progress = 1 - byronRig.rollTimer / byronRig.rollDuration; // 0 -> 1

    // 起手爆發快、落地收勢穩的緩動曲線
    const eased = 1 - Math.pow(1 - progress, 1.35);
    const theta = eased * Math.PI * 2; // 完整前滾 360 度

    // 1. 繞局部 X 軸向前翻滾（因 model.rotation.y = PI，負角度為朝角色前方俯衝）
    byronRig.model.rotation.x = -theta;

    // 2. 齊次座標質心補償：T(c) * Rx(-θ) * T(-c)，確保倒立時頭頂不會沉入地底
    const h = byronRig.pivotHeight;
    const hopArc = Math.sin(Math.PI * progress) * 0.22; // 翻滾中段的離地騰空弧度
    byronRig.model.position.y = byronRig.footOffsetY + h - h * Math.cos(theta) + hopArc;
    byronRig.model.position.z = h * Math.sin(theta);

    // 3. 抱膝縮身姿勢（中段縮緊、落地張開）
    const tuck = Math.sin(Math.PI * progress);
    if (byronRig.leftLeg && byronRig.initRot.leftLeg) {
      byronRig.leftLeg.rotation.x = byronRig.initRot.leftLeg.x - tuck * 0.95;
    }
    if (byronRig.rightLeg && byronRig.initRot.rightLeg) {
      byronRig.rightLeg.rotation.x = byronRig.initRot.rightLeg.x - tuck * 0.95;
    }
    if (byronRig.leftArm && byronRig.initRot.leftArm) {
      byronRig.leftArm.rotation.copy(byronRig.initRot.leftArm);
      byronRig.leftArm.rotation.z = byronRig.initRot.leftArm.z + tuck * 0.65;
    }
    if (byronRig.rightArm && byronRig.initRot.rightArm) {
      byronRig.rightArm.rotation.z = byronRig.initRot.rightArm.z - tuck * 0.65;
    }
    if (byronRig.caneBone && byronRig.initRot.caneBone) {
      byronRig.caneBone.rotation.copy(byronRig.initRot.caneBone);
    }

    return;
  }

  // ==========================================
  // Stage 3 最終一擊蓄力演出：角色懸浮升空 + 雙手高舉施法姿勢
  // ==========================================
  const targetChargeRatio = player?.userData?.stage3ChargeRatio || 0;
  const hoverSpeed = targetChargeRatio > 0 ? 4.2 : 7.0;
  byronRig.chargeHoverBlend += (targetChargeRatio - byronRig.chargeHoverBlend) * Math.min(1, dt * hoverSpeed);

  if (byronRig.chargeHoverBlend > 0.015) {
    const hBlend = byronRig.chargeHoverBlend;
    const easedHeight = 1 - Math.pow(1 - hBlend, 2.2);
    const hoverY = easedHeight * 2.5 + Math.sin(elapsed * 9.5) * 0.10 * hBlend;

    byronRig.model.position.y = (byronRig.footOffsetY || 0) + hoverY;
    byronRig.model.position.z = 0;
    byronRig.model.rotation.x = -0.14 * hBlend;

    // 雙腳自然微收懸空
    if (byronRig.leftLeg && byronRig.initRot.leftLeg) {
      byronRig.leftLeg.rotation.x = byronRig.initRot.leftLeg.x + 0.28 * hBlend + Math.sin(elapsed * 6) * 0.05 * hBlend;
    }
    if (byronRig.rightLeg && byronRig.initRot.rightLeg) {
      byronRig.rightLeg.rotation.x = byronRig.initRot.rightLeg.x - 0.18 * hBlend - Math.sin(elapsed * 6) * 0.05 * hBlend;
    }

    // 雙手高舉過頭（透過世界右軸與前軸四元數轉換，確保左右肩骨骼同步朝天舉起）
    player.updateMatrixWorld(true);
    const charRightWorld = new THREE.Vector3(-1, 0, 0).applyQuaternion(player.quaternion).normalize();
    const charForwardWorld = new THREE.Vector3(0, 0, -1).applyQuaternion(player.quaternion).normalize();
    const raiseAngle = -2.35 * hBlend;

    if (byronRig.leftArm && byronRig.initRot.leftArm && byronRig.leftArm.parent) {
      byronRig.leftArm.rotation.copy(byronRig.initRot.leftArm);
      const pQuat = new THREE.Quaternion();
      byronRig.leftArm.parent.getWorldQuaternion(pQuat);
      const invP = pQuat.clone().invert();
      const localPitchAxis = charRightWorld.clone().applyQuaternion(invP).normalize();
      const localSpreadAxis = charForwardWorld.clone().applyQuaternion(invP).normalize();
      byronRig.leftArm.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localPitchAxis, raiseAngle));
      byronRig.leftArm.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localSpreadAxis, -0.25 * hBlend));
    }

    if (byronRig.rightArm && byronRig.initRot.rightArm && byronRig.rightArm.parent) {
      byronRig.rightArm.rotation.copy(byronRig.initRot.rightArm);
      const pQuat = new THREE.Quaternion();
      byronRig.rightArm.parent.getWorldQuaternion(pQuat);
      const invP = pQuat.clone().invert();
      const localPitchAxis = charRightWorld.clone().applyQuaternion(invP).normalize();
      const localSpreadAxis = charForwardWorld.clone().applyQuaternion(invP).normalize();
      byronRig.rightArm.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localPitchAxis, raiseAngle));
      byronRig.rightArm.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localSpreadAxis, 0.25 * hBlend));
    }

    if (byronRig.caneBone && byronRig.initRot.caneBone) {
      byronRig.caneBone.rotation.copy(byronRig.initRot.caneBone);
    }

    return;
  }

  // 翻滾與懸浮結束後確保旋轉與水平位移歸零
  byronRig.model.rotation.x = 0;
  byronRig.model.position.z = 0;

  // ==========================================
  // 一般移動與揮杖動畫
  // ==========================================
  const swing = isMoving ? Math.sin(elapsed * 13) * 0.55 : 0;

  // 1. 雙腿前後跨步
  if (byronRig.leftLeg && byronRig.initRot.leftLeg) {
    byronRig.leftLeg.rotation.x = byronRig.initRot.leftLeg.x + swing;
  }
  if (byronRig.rightLeg && byronRig.initRot.rightLeg) {
    byronRig.rightLeg.rotation.x = byronRig.initRot.rightLeg.x - swing;
  }

  // 2. 右手（空手側）跑步擺動
  if (byronRig.rightArm && byronRig.initRot.rightArm) {
    byronRig.rightArm.rotation.z = byronRig.initRot.rightArm.z + swing * 0.6;
  }

  // 3. 左手（持杖側）與法杖抬起指向前方
  let isAttacking = false;
  let caneTilt = 0;

  if (byronRig.attackSwingTimer > 0) {
    byronRig.attackSwingTimer -= dt;
    isAttacking = true;
    caneTilt = 1.55;
  }

  if (byronRig.leftArm && byronRig.initRot.leftArm) {
    byronRig.leftArm.rotation.copy(byronRig.initRot.leftArm);

    if (isAttacking) {
      player.updateMatrixWorld(true);
      const shoulderParentQuat = new THREE.Quaternion();
      byronRig.leftArm.parent.getWorldQuaternion(shoulderParentQuat);
      const charRightWorld = new THREE.Vector3(-1, 0, 0).applyQuaternion(player.quaternion).normalize();
      const localArmAxis = charRightWorld.applyQuaternion(shoulderParentQuat.clone().invert()).normalize();
      byronRig.leftArm.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(localArmAxis, -0.75));
    } else {
      byronRig.leftArm.rotation.z = byronRig.initRot.leftArm.z - swing * 0.45;
    }
  }

  if (byronRig.caneBone && byronRig.initRot.caneBone && byronRig.leftHand) {
    byronRig.caneBone.rotation.copy(byronRig.initRot.caneBone);

    if (caneTilt !== 0) {
      player.updateMatrixWorld(true);
      const parentWorldQuat = new THREE.Quaternion();
      byronRig.leftHand.getWorldQuaternion(parentWorldQuat);
      const invParentQuat = parentWorldQuat.clone().invert();
      const charRightWorld = new THREE.Vector3(-1, 0, 0).applyQuaternion(player.quaternion).normalize();
      const localAxis = charRightWorld.applyQuaternion(invParentQuat).normalize();
      const deltaQuat = new THREE.Quaternion().setFromAxisAngle(localAxis, caneTilt);
      byronRig.caneBone.quaternion.premultiply(deltaQuat);
    }
  }

  // 4. 跑步上下律動與待機呼吸（加上腳底高度補償，貼合地上魔法陣表面）
  const baseFootY = byronRig.footOffsetY || 0;
  byronRig.model.position.y =
    baseFootY +
    (isMoving
      ? Math.abs(Math.sin(elapsed * 13)) * 0.14
      : Math.max(0, Math.sin(elapsed * 2.5)) * 0.04);
}