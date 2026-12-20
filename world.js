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

export function buildGiantRuinsWorld(scene, gltfLoader, obstacles, groundMeshes, caveSpawners, onPlayerSpawn) {
  // 0. 建立純程式碼程序化陰霾奇幻天空（支援血月變身）
  createFantasySky(scene, new THREE.Vector3(80, 140, 60));
  initBloodMoonEffects(scene);

  // 1. 預設安全地板
  const fallbackGround = new THREE.Mesh(
    new THREE.PlaneGeometry(400, 400),
    new THREE.MeshStandardMaterial({ color: 0x26382b, roughness: 0.92, metalness: 0.05 })
  );
  fallbackGround.rotation.x = -Math.PI / 2;
  fallbackGround.receiveShadow = true;
  scene.add(fallbackGround);
  groundMeshes.push(fallbackGround);

  // 預設 4 個出生點（index 3 對應 spawn4）
  caveSpawners.length = 0;
  caveSpawners.push(
    new THREE.Vector3(-60, 0, -60),
    new THREE.Vector3(-60, 0, 0),
    new THREE.Vector3(-60, 0, 60),
    new THREE.Vector3(0, 0, -120)
  );

  if (typeof MeshoptDecoder !== 'undefined') {
    gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  }

  // 2. 載入 worldmap.glb
  gltfLoader.load(
    'worldmap.glb',
    (gltf) => {
      const mapModel = gltf.scene;
      mapModel.updateMatrixWorld(true);

      scene.remove(fallbackGround);
      groundMeshes.length = 0;
      obstacles.length = 0;

      const spawnerByNum = {};
      const validWalkableMeshes = [];
      const spawnPillarBoxes = [];
      let playerSpawnPos = null;

      mapModel.traverse((child) => {
        const nameLower = (child.name || '').trim().toLowerCase();

        // 識別 spawn1 ~ spawn5
        const spawnMatch = nameLower.match(/spawn[\s_-]*([1-5])/);
        if (spawnMatch) {
          const spawnNum = spawnMatch[1];
          const worldPos = new THREE.Vector3();
          child.getWorldPosition(worldPos);
          child.visible = false;

          if (spawnNum === '1' || spawnNum === '2' || spawnNum === '3' || spawnNum === '4') {
            spawnerByNum[spawnNum] = worldPos;
          } else if (spawnNum === '5') {
            playerSpawnPos = worldPos.clone();
            scene.userData.playerSpawn = worldPos.clone();
          }
          return;
        }

        if (child.isMesh) {
          // 識別 box 碰撞箱
          if (nameLower.startsWith('box')) {
            const box = new THREE.Box3().setFromObject(child);
            obstacles.push(box);
            child.visible = false;
            child.castShadow = false;
            child.receiveShadow = false;
            return;
          }

          // 出生點祭壇周圍的 6 根巨石柱（portalmonolith）：自動建立緊貼碰撞箱，防止角色穿模
          if (nameLower.includes('portalmonolith')) {
            const rawBox = new THREE.Box3().setFromObject(child);
            const size = new THREE.Vector3();
            rawBox.getSize(size);
            if (size.x > 0.2 && size.z > 0.2) {
              // 略微內縮 XZ 15%，避免斜向石柱的 AABB 邊角過大卡住走道
              const shrinkX = size.x * 0.15;
              const shrinkZ = size.z * 0.15;
              rawBox.min.x += shrinkX;
              rawBox.max.x -= shrinkX;
              rawBox.min.z += shrinkZ;
              rawBox.max.z -= shrinkZ;
              spawnPillarBoxes.push(rawBox);
            }
            child.receiveShadow = false;
            child.castShadow = false;
            child.matrixAutoUpdate = false;
            child.updateMatrix();
            return;
          }

          // 靜態場景不每幀重複投射動態陰影（大幅減少 GPU 陰影 Pass 負擔），並鎖定靜態矩陣
          const isWalkableFloor =
            nameLower.startsWith('ground_') ||
            nameLower === 'plane' ||
            nameLower.includes('portalbase') ||
            nameLower === 'object_2';

          child.receiveShadow = isWalkableFloor;
          child.castShadow = false;
          child.matrixAutoUpdate = false;
          child.updateMatrix();

          if (isWalkableFloor) {
            if (nameLower.includes('portalbase')) {
              if (child.material) {
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach((m) => {
                  if (m) m.side = THREE.DoubleSide;
                });
              }
              // 依魔法陣實際世界包圍盒建立平滑隱形可站立圓盤，徹底解決 USDZ 模型射線穿透或凹凸穿模問題
              const baseBox = new THREE.Box3().setFromObject(child);
              const baseCenter = new THREE.Vector3();
              const baseSize = new THREE.Vector3();
              baseBox.getCenter(baseCenter);
              baseBox.getSize(baseSize);
              const baseRadius = Math.max(baseSize.x, baseSize.z) * 0.48;
              if (isFinite(baseBox.max.y) && baseRadius > 1.0) {
                const walkDiscGeo = new THREE.CircleGeometry(baseRadius, 32);
                walkDiscGeo.rotateX(-Math.PI / 2);
                const walkDiscMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
                const walkDisc = new THREE.Mesh(walkDiscGeo, walkDiscMat);
                walkDisc.position.set(baseCenter.x, baseBox.max.y, baseCenter.z);
                walkDisc.matrixAutoUpdate = false;
                walkDisc.updateMatrix();
                walkDisc.updateMatrixWorld(true);
                scene.add(walkDisc);
                groundMeshes.push(walkDisc);
              }
            }
            groundMeshes.push(child);
          } else if (!nameLower.includes('leaf') && !nameLower.includes('tree')) {
            validWalkableMeshes.push(child);
          }
        }
      });

      // 將出生點石柱碰撞箱加入 obstacles（確保不包住玩家出生點本身）
      spawnPillarBoxes.forEach((pBox) => {
        if (playerSpawnPos && pBox.containsPoint(playerSpawnPos)) return;
        obstacles.push(pBox);
      });

      if (groundMeshes.length === 0) {
        groundMeshes.push(...validWalkableMeshes);
      }

      // 先依固定順序寫入 caveSpawners[0..3]，確保 caveSpawners[3] 一定是 spawn4
      const orderedSpawners = [];
      ['1', '2', '3', '4'].forEach((num) => {
        if (spawnerByNum[num]) {
          orderedSpawners.push(spawnerByNum[num]);
        }
      });

      if (orderedSpawners.length > 0) {
        caveSpawners.length = 0;
        caveSpawners.push(...orderedSpawners);
      }

      scene.add(mapModel);
      mapModel.updateMatrixWorld(true);

      // 再觸發玩家出生回呼，此時 initLoloSpawns 拿到的 caveSpawners[3] 已是真正的 spawn4
      if (playerSpawnPos && typeof onPlayerSpawn === 'function') {
        onPlayerSpawn(playerSpawnPos);
      }

      // 3. 在草地上自動散佈草叢與小石頭
      scatterGrassAndStones(scene, mapModel, groundMeshes, obstacles, scene.userData.playerSpawn);
    },
    undefined,
    (err) => {
      console.warn('worldmap.glb 載入失敗:', err);
    }
  );

  // 舊版程序化 Boss 已移除，正式 .glb Boss 由 enemies.js 在第 5 波觸發時載入
  return null;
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