// boss_battle.js — 三階段線代 Boss 戰（艾爾登法環暗黑古銅金 UI + Boss 技能免疫提示版）
// Stage 1：固定式基底祭壇＋矩陣秩＋Householder 反彈護盾（Boss 免疫基礎變形技能）
// Stage 2：紫線扭曲空間與藍線對齊破防（7秒反應緩衝＋巨型火球＋砸地板碎石特效）
// Stage 3：特徵向量・最後一擊（純線代無護罩版：固定矩陣 A=[[1,2],[2,1]]＋衝擊波推開＋火焰領域＋長按 F 蓄力 3 秒）

import {
  playPlayerHurtSound,
  playPhase2Sound,
  playHitSound,
  playShieldReflectSound,
  playBossSlapSound,
  playBossFireballSound,
  playExplosionSound,
  playBossSlamSound,
  playEigenvectorStrikeSound,
  playBossRoarSound,
  setBgmState,
  startStage3ChargeSound,
  stopStage3ChargeSound,
  playStage2CountdownTick
} from './audio.js';
import {
  initStage2Map,
  isStage2MapActive,
  updateStage2Map,
  getStage2MapState,
  setMapMatrix,
  resetPlayerMatrixB,
  getStage2FloorY,
  enterStage3MapMode,
  disposeStage2Map
} from './stage2_map.js';

const CRYSTAL_RESPAWN_TIME = 30.0;
const STAGE2_REWARP_INTERVAL = 15.0;
const ARENA_SHIFT_GRACE_SECONDS = 7.0;

// Stage 2 張力強化參數（僅影響戰鬥節奏與演出，不更動任何矩陣與 HUD 數學定義）
const STAGE2_COUNTDOWN_WARN = 5.0;          // 變換前最後 5 秒進入「空間崩解倒數」
const STAGE2_COLLAPSE_DELAY = 1.1;          // 崩解裂隙鎖定後的引爆延遲（可翻滾閃避）
const STAGE2_COLLAPSE_RADIUS = 8.0;
const STAGE2_COLLAPSE_DAMAGE = 18;
const STAGE2_FRENZY_HP = 120;               // Boss 血量低於此值進入「瀕死狂怒」
const STAGE2_FRENZY_REWARP_INTERVAL = 12.0; // 狂怒後紫線變換間隔縮短

// Stage 3 核心數學常數（純線性代數無護罩版）
const STAGE3_HP_THRESHOLD = 20;
const STAGE3_MATRIX_A = [1, 2, 2, 1];
const STAGE3_FLAME_RADIUS = 22.0;
const STAGE3_PUSHBACK_TARGET_DIST = 34.0;
const STAGE3_CHARGE_DURATION = 3.0;
const STAGE3_MAX_DEFLECTION_DEG = 3.5;

// Stage 2 Boss 輪替矩陣題庫
const STAGE2_BOSS_CHALLENGES = [
  { label: '水平右傾 Shear(+0.8)', matrix: [1, 0.8, 0, 1], hint: '連按 2 次 [E] 藍線右傾 S(+0.4)，使藍線與紫線同向' },
  { label: '水平左傾 Shear(-0.8)', matrix: [1, -0.8, 0, 1], hint: '連按 2 次 [Q] 藍線左傾 S(-0.4)，使藍線與紫線同向' },
  { label: '空間旋轉 Rot(45°)', matrix: [0.70710678, -0.70710678, 0.70710678, 0.70710678], hint: '按 1 次 [R] 藍線旋轉 Rot(+45°)，使藍線與紫線同向' },
  { label: '空間正交旋轉 Rot(90°)', matrix: [0, -1, 1, 0], hint: '連按 2 次 [R] 藍線旋轉 Rot(+45°)，使藍線與紫線同向' },
  { label: '複合扭曲 Rot(45°)·S(+0.4)', matrix: [0.70710678, -0.42426407, 0.70710678, 0.98994949], hint: '先按 [E] 再按 [R]（或按 [F] 基底對齊紫線）' }
];

const bossState = {
  maxHp: 500,
  hp: 500,
  ghostHp: 500,
  recentDamage: 0,
  recentDamageTimer: 0,
  phase: 1,
  stage: 1,
  isDead: false,
  shieldRank: 3,
  stage1Initialized: false,
  stage2ChallengeIdx: 0,
  stage2WarpTimer: 0,
  stage2CalibratedBurstDmg: 0,
  wasCalibrated: false,
  reactionGraceTimer: 0,
  currentHintText: '',
  stage2Frenzy: false,
  stage2CollapsePending: false,
  stage2LastTickSec: -1,

  // Stage 3 狀態
  stage3Initialized: false,
  stage3Dying: false,
  stage3DeathTimer: 0,
  stage3PushbackTimer: 0,
  stage3PushbackDuration: 0.65,
  stage3PushbackStartDist: 0,
  stage3PushbackDirX: 1,
  stage3PushbackDirZ: 0,
  stage3ChargeTime: 0,
  stage3HoldingF: false,
  stage3RequireReleaseF: false,
  stage3LastTestDeflectionDeg: null,
  stage3Attempts: 0
};

const playerState = {
  maxHp: 100,
  hp: 100,
  ghostHp: 100,
  hurtCooldown: 0
};

const basisCrystals = [];
let shieldGroup = null;
let frontShieldPivot = null;
let shieldMesh3D = null;
let shieldMesh2D = null;
let shieldMesh1D = null;
let hudRefreshTimer = 0;

let pendingPhase2Skip = false;
let pendingStage3Skip = false;
let pendingStage3AutoEnter = false;
let pendingMapWarp = false;
let pendingStage2Frenzy = false;

// Stage 2 張力演出物件
let stage2TensionOverlayEl = null;
let stage2TensionLastOpacity = -1;
let stage2Collapse = null;

let lastSceneRef = null;
let lastPlayerRef = null;
let lastBossModelRef = null;
let lastBossRef = null;
let customBossRoarHandler = null;
let customAimProvider = null;

// Stage 3 專屬 3D 物件
let stage3DomainGroup = null;
let stage3FlameRing = null;
let stage3FlameParticles = null;
let stage3FlameParticleData = [];
let stage3CoreGroup = null;
let stage3CoreSphere = null;
let stage3ChargeVisualGroup = null;
let stage3ChargeRingMesh = null;
let stage3ChargeInnerSigil = null;
let stage3ChargeGyro1 = null;
let stage3ChargeGyro2 = null;
let stage3ChargeAuraPillar = null;
let stage3ChargeParticles = null;
let stage3ChargeParticleData = [];
let stage3ChargeAimLine = null;

const activeFanTelegraphs = [];
const activeCircleTelegraphs = [];
const activeImpactWaves = [];
const activeSlamPillars = [];
const activeDebris = [];
const activeOrbs = [];
const activeOrbTrails = [];
const activeBursts = [];
const activeTestTraces = [];

let purpleAuraGroup = null;
let purpleLight = null;
let sigilOuter = null;
let sigilInner = null;
let emberPoints = null;
let emberData = [];
const auraUniforms = [];

// 艾爾登法環風格 UI 元素
let playerHpFillEl = null;
let playerHpGhostEl = null;
let playerHpTextEl = null;
let bossBarContainerEl = null;
let bossNameEl = null;
let bossDmgEl = null;
let bossHpFillEl = null;
let bossHpGhostEl = null;
let warningBannerEl = null;
let immuneToastEl = null;
let immuneToastTimer = null;
let flashOverlayEl = null;
let mathHudEl = null;
let stage3ChargeBoxEl = null;
let stage3ChargeFillEl = null;
let stage3ChargeTextEl = null;
let victoryOverlayEl = null;

function injectEldenBattleStyles() {
  if (document.getElementById('elden-battle-ui-style')) return;
  const style = document.createElement('style');
  style.id = 'elden-battle-ui-style';
  style.textContent = `
    .er-bar-frame {
      position: relative;
      background: rgba(10, 9, 8, 0.88);
      border: 1px solid rgba(212, 175, 55, 0.62);
      box-shadow:
        0 0 0 1px rgba(0, 0, 0, 0.95),
        inset 0 0 8px rgba(0, 0, 0, 0.9),
        0 4px 16px rgba(0, 0, 0, 0.72);
      padding: 2px;
    }

    /* 四角菱形古銅鉚釘 */
    .er-bar-frame::before,
    .er-bar-frame::after {
      content: '';
      position: absolute;
      width: 5px;
      height: 5px;
      background: #dfc17d;
      transform: rotate(45deg);
      top: 50%;
      margin-top: -2.5px;
      box-shadow: 0 0 5px rgba(223, 193, 125, 0.85);
      z-index: 2;
    }
    .er-bar-frame::before { left: -3px; }
    .er-bar-frame::after { right: -3px; }

    .er-bar-track {
      position: relative;
      width: 100%;
      height: 100%;
      background: #140909;
      overflow: hidden;
    }

    .er-bar-ghost {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      background: linear-gradient(90deg, #a16207, #eab308);
      transform-origin: left center;
    }

    .er-bar-fill-crimson {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      background: linear-gradient(180deg, #ef4444 0%, #991b1b 48%, #450a0a 100%);
      box-shadow: inset 0 1px 0 rgba(255, 220, 220, 0.3);
      transform-origin: left center;
      transition: transform 0.08s ease-out;
    }

    #boss-hp-container {
      bottom: 36px;
    }

    /* Stage 2 瀕死狂怒：Boss 血條脈動 */
    @keyframes erFrenzyPulse {
      0%, 100% { filter: brightness(1) saturate(1); }
      50% { filter: brightness(1.55) saturate(1.35); }
    }
    .er-frenzy-pulse {
      animation: erFrenzyPulse 0.85s ease-in-out infinite;
    }
    @keyframes erFrenzyName {
      0%, 100% { text-shadow: 0 0 10px rgba(244, 63, 94, 0.55), 0 2px 5px #000; }
      50% { text-shadow: 0 0 22px rgba(244, 63, 94, 0.95), 0 2px 5px #000; }
    }
    .er-frenzy-name {
      animation: erFrenzyName 0.85s ease-in-out infinite;
    }

    #stage3-charge-box {
      bottom: 142px;
    }

    /* 中等與較窄視窗下，將 Boss 血條與 Stage 3 蓄力條上移，避免與左下角技能列重疊 */
    @media (max-width: 1640px) {
      #boss-hp-container {
        bottom: 120px;
      }
      #stage3-charge-box {
        bottom: 228px;
      }
    }
  `;
  document.head.appendChild(style);
}

// ==========================================
// 外部掛載與狀態查詢介面
// ==========================================
export function setBossRoarHandler(handlerFn) {
  customBossRoarHandler = typeof handlerFn === 'function' ? handlerFn : null;
}

export function setStage3AimProvider(providerFn) {
  customAimProvider = typeof providerFn === 'function' ? providerFn : null;
}

export function isBossStage3Locked() {
  return bossState.stage === 3;
}

export function isBossInReactionGrace() {
  return bossState.reactionGraceTimer > 0 || bossState.stage === 3;
}

// ==========================================
// Boss 技能免疫通知（跳出艾爾登提示詞＋抵抗波紋特效）
// ==========================================
export function notifyBossSkillImmune(scene, bossModel, skillLabel = '線性變形技能', skipBannerWarning = false) {
  if (!bossModel || bossState.isDead) return;

  playHitSound(false);

  // 在 Boss 腳下產生古銅金抵抗光環，視覺回饋技能被霸主格擋
  if (scene) {
    const origin = {
      x: bossModel.position.x,
      y: lastPlayerRef ? lastPlayerRef.position.y : bossModel.position.y,
      z: bossModel.position.z
    };
    spawnImpactFlash(scene, origin, 5.2, 0xdfc17d, false);
  }

  let titleText = `【霸主威壓・技能免疫】矩陣巨岩領主不受「${skillLabel}」影響`;
  let guideText = '';

  if (bossState.stage === 1) {
    if (bossState.shieldRank > 0) {
      guideText = `請改用 Q / E / R / F 擊碎周圍三座基底水晶（目前 rank(M) = ${bossState.shieldRank}），降維破盾後再輸出！`;
    } else {
      guideText = '基底護盾已碎裂（rank = 0），請直接以【左鍵魔力彈】攻擊 Boss 本體！';
    }
  } else {
    guideText = '首領霸體無法直接施加基礎變形，請依空間基底規則進行破防！';
  }

  if (!skipBannerWarning) {
    showBossWarning(`${titleText} — ${guideText}`, '#dfc17d');
  }

  if (immuneToastEl) {
    immuneToastEl.innerHTML = `
      <div style="font-size:13.5px;font-weight:700;letter-spacing:0.12em;color:#dfc17d;margin-bottom:4px;">
        ❖ ${titleText}
      </div>
      <div style="font-size:12px;letter-spacing:0.06em;color:#e8dec8;">
        ${guideText}
      </div>
    `;
    immuneToastEl.style.opacity = '1';
    immuneToastEl.style.transform = 'translate(-50%, 0px)';

    if (immuneToastTimer) clearTimeout(immuneToastTimer);
    immuneToastTimer = setTimeout(() => {
      if (immuneToastEl) {
        immuneToastEl.style.opacity = '0';
        immuneToastEl.style.transform = 'translate(-50%, -8px)';
      }
    }, 3000);
  }
}

function getCurrentPlayerAimXZ(player, explicitAimDirXZ = null) {
  if (explicitAimDirXZ && Math.hypot(explicitAimDirXZ.x, explicitAimDirXZ.z) > 1e-4) {
    const l = Math.hypot(explicitAimDirXZ.x, explicitAimDirXZ.z);
    return { x: explicitAimDirXZ.x / l, z: explicitAimDirXZ.z / l };
  }
  if (customAimProvider) {
    const dir = customAimProvider();
    if (dir && Math.hypot(dir.x, dir.z) > 1e-4) {
      const l = Math.hypot(dir.x, dir.z);
      return { x: dir.x / l, z: dir.z / l };
    }
  }
  if (player) {
    const yaw = typeof player.userData?.yaw === 'number' ? player.userData.yaw : player.rotation.y;
    return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
  }
  return { x: 0, z: -1 };
}

function playBossRoarAnimation(bossModel) {
  playBossRoarSound();
  if (customBossRoarHandler) {
    customBossRoarHandler();
  }

  if (bossModel && bossModel.userData) {
    const ud = bossModel.userData;
    if (typeof ud.playRoar === 'function') {
      ud.playRoar();
    } else if (typeof ud.playAction === 'function') {
      ud.playAction('roar');
    } else if (ud.actions) {
      const roarKey = Object.keys(ud.actions).find((k) => /roar/i.test(k));
      if (roarKey && ud.actions[roarKey]) {
        Object.values(ud.actions).forEach((act) => {
          if (act && act !== ud.actions[roarKey] && act.isRunning && act.isRunning()) {
            act.fadeOut(0.15);
          }
        });
        const roarAct = ud.actions[roarKey];
        roarAct.reset().setLoop(THREE.LoopOnce, 1);
        roarAct.clampWhenFinished = true;
        roarAct.fadeIn(0.12).play();
      }
    }
  }

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('boss-arena-roar', {
        detail: {
          stage: bossState.stage,
          graceSeconds: ARENA_SHIFT_GRACE_SECONDS
        }
      })
    );
  }
}

function isSpaceStrictlyCalibrated(mapInfo) {
  if (!mapInfo || !mapInfo.isCalibrated || !mapInfo.targetMatrix) return false;
  const tm = mapInfo.targetMatrix;
  return (
    Math.abs(tm[0] - 1) < 0.05 &&
    Math.abs(tm[1]) < 0.05 &&
    Math.abs(tm[2]) < 0.05 &&
    Math.abs(tm[3] - 1) < 0.05
  );
}

function computeMatrixRank(columns) {
  const M = [
    [columns[0][0], columns[1][0], columns[2][0]],
    [columns[0][1], columns[1][1], columns[2][1]],
    [columns[0][2], columns[1][2], columns[2][2]]
  ];

  const rows = 3;
  const cols = 3;
  let rank = 0;
  const eps = 1e-6;

  for (let col = 0; col < cols && rank < rows; col++) {
    let pivotRow = rank;
    for (let r = rank + 1; r < rows; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivotRow][col])) {
        pivotRow = r;
      }
    }

    if (Math.abs(M[pivotRow][col]) < eps) {
      continue;
    }

    const temp = M[rank];
    M[rank] = M[pivotRow];
    M[pivotRow] = temp;

    const pivotVal = M[rank][col];
    for (let r = rank + 1; r < rows; r++) {
      const factor = M[r][col] / pivotVal;
      for (let c = col; c < cols; c++) {
        M[r][c] -= factor * M[rank][c];
      }
    }
    rank++;
  }
  return rank;
}

// ==========================================
// 1. UI 與按鍵初始化（艾爾登法環風格）
// ==========================================
export function initBossBattle() {
  injectEldenBattleStyles();

  // 1) 左上角玩家血條（280px 寬，與波次面板、矩陣銘牌縱向切齊）
  if (!document.getElementById('player-hp-box')) {
    const box = document.createElement('div');
    box.id = 'player-hp-box';
    Object.assign(box.style, {
      position: 'fixed',
      top: '22px',
      left: '26px',
      width: '280px',
      color: '#e8dec8',
      fontFamily: "'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif",
      zIndex: '20',
      pointerEvents: 'none',
      userSelect: 'none'
    });
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px;padding:0 2px;">
        <span style="font-weight:600;font-size:13px;letter-spacing:0.18em;color:#dfc17d;text-shadow:0 1px 4px #000;">褪色者・拜倫</span>
        <span id="player-hp-text" style="font-size:12px;letter-spacing:0.08em;color:#d6cbb5;text-shadow:0 1px 4px #000;">100 / 100</span>
      </div>
      <div class="er-bar-frame" style="width:100%;height:12px;box-sizing:border-box;">
        <div class="er-bar-track">
          <div id="player-hp-ghost" class="er-bar-ghost"></div>
          <div id="player-hp-fill" class="er-bar-fill-crimson"></div>
        </div>
      </div>
    `;
    document.body.appendChild(box);
    playerHpFillEl = document.getElementById('player-hp-fill');
    playerHpGhostEl = document.getElementById('player-hp-ghost');
    playerHpTextEl = document.getElementById('player-hp-text');
  }

  // 1.5) 畫面中上方艾爾登古銅金浮動提示框（Boss 技能免疫等重要提示詞）
  if (!document.getElementById('boss-skill-immune-toast')) {
    const toast = document.createElement('div');
    toast.id = 'boss-skill-immune-toast';
    Object.assign(toast.style, {
      position: 'fixed',
      top: '112px',
      left: '50%',
      transform: 'translate(-50%, -8px)',
      maxWidth: 'min(620px, 84vw)',
      padding: '12px 24px',
      background: 'linear-gradient(90deg, rgba(10,9,8,0.2) 0%, rgba(12,10,8,0.94) 15%, rgba(12,10,8,0.94) 85%, rgba(10,9,8,0.2) 100%)',
      borderTop: '1px solid rgba(223, 193, 125, 0.72)',
      borderBottom: '1px solid rgba(223, 193, 125, 0.72)',
      boxShadow: '0 8px 28px rgba(0, 0, 0, 0.85)',
      textAlign: 'center',
      fontFamily: "'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif",
      opacity: '0',
      transition: 'opacity 0.22s ease, transform 0.22s ease',
      pointerEvents: 'none',
      zIndex: '28'
    });
    document.body.appendChild(toast);
    immuneToastEl = toast;
  }

  // 2) 正下方艾爾登霸主級寬幅 Boss 大血條
  if (!document.getElementById('boss-hp-container')) {
    const bar = document.createElement('div');
    bar.id = 'boss-hp-container';
    Object.assign(bar.style, {
      position: 'fixed',
      left: '50%',
      transform: 'translateX(-50%)',
      width: 'min(760px, 66vw)',
      display: 'none',
      zIndex: '22',
      pointerEvents: 'none',
      userSelect: 'none',
      fontFamily: "'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif"
    });
    bar.innerHTML = `
      <div id="boss-warning-banner" style="text-align:center;color:#dfc17d;font-size:13px;font-weight:600;letter-spacing:0.08em;margin-bottom:7px;text-shadow:0 2px 5px #000;min-height:18px;"></div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:5px;padding:0 6px;">
        <span id="boss-name-label" style="color:#efe5d1;font-weight:600;font-size:16px;letter-spacing:0.16em;text-shadow:0 0 12px rgba(212,175,55,0.45),0 2px 5px #000;">
          矩陣巨岩領主 — STAGE I【基底祭壇・幾何反彈護盾】
        </span>
        <span id="boss-dmg-counter" style="color:#dfc17d;font-weight:700;font-size:15px;letter-spacing:0.1em;text-shadow:0 1px 4px #000;opacity:0;transition:opacity 0.25s;">0</span>
      </div>
      <div class="er-bar-frame" style="width:100%;height:14px;box-sizing:border-box;">
        <div class="er-bar-track">
          <div id="boss-hp-ghost" class="er-bar-ghost"></div>
          <div id="boss-hp-fill" class="er-bar-fill-crimson"></div>
        </div>
      </div>
    `;
    document.body.appendChild(bar);
    bossBarContainerEl = bar;
    bossNameEl = document.getElementById('boss-name-label');
    bossDmgEl = document.getElementById('boss-dmg-counter');
    bossHpFillEl = document.getElementById('boss-hp-fill');
    bossHpGhostEl = document.getElementById('boss-hp-ghost');
    warningBannerEl = document.getElementById('boss-warning-banner');
  }

  // 3) 右上角 Boss 數學戰術銘牌（位於座標監控面板下方）
  if (!document.getElementById('boss-math-hud')) {
    const hud = document.createElement('div');
    hud.id = 'boss-math-hud';
    Object.assign(hud.style, {
      position: 'fixed',
      top: '146px',
      right: '24px',
      width: '310px',
      padding: '12px 14px',
      background: 'linear-gradient(180deg, rgba(16, 14, 12, 0.90), rgba(8, 7, 6, 0.94))',
      border: '1px solid rgba(212, 175, 55, 0.55)',
      borderRight: '2px solid #dfc17d',
      color: '#e8dec8',
      fontFamily: 'Consolas, monospace',
      fontSize: '12px',
      lineHeight: '1.52',
      display: 'none',
      zIndex: '19',
      pointerEvents: 'none',
      boxShadow: '0 0 0 1px rgba(0,0,0,0.95), 0 6px 20px rgba(0,0,0,0.75)'
    });
    document.body.appendChild(hud);
    mathHudEl = hud;
  }

  // 4) Stage 3 Eigenvector Strike 蓄力銘牌（位於正下方 Boss 大血條正上方）
  if (!document.getElementById('stage3-charge-box')) {
    const box = document.createElement('div');
    box.id = 'stage3-charge-box';
    Object.assign(box.style, {
      position: 'fixed',
      left: '50%',
      transform: 'translateX(-50%)',
      width: '440px',
      maxWidth: '86vw',
      padding: '10px 14px',
      background: 'linear-gradient(180deg, rgba(18, 15, 11, 0.92), rgba(9, 8, 7, 0.95))',
      border: '1px solid rgba(223, 193, 125, 0.78)',
      color: '#f3e8d2',
      fontFamily: "'Cinzel', 'Noto Serif TC', serif",
      fontSize: '12.5px',
      textAlign: 'center',
      display: 'none',
      zIndex: '23',
      pointerEvents: 'none',
      boxShadow: '0 0 0 1px rgba(0,0,0,0.95), 0 0 24px rgba(223, 193, 125, 0.25)'
    });
    box.innerHTML = `
      <div id="stage3-charge-text" style="font-weight:600;letter-spacing:0.08em;margin-bottom:6px;color:#dfc17d;">
        ✦ 長按 [F] 蓄力 3 秒發動 Eigenvector Strike
      </div>
      <div class="er-bar-frame" style="width:100%;height:11px;box-sizing:border-box;">
        <div class="er-bar-track" style="background:#14110c;">
          <div id="stage3-charge-fill" style="width:0%;height:100%;background:linear-gradient(90deg,#9c824a,#dfc17d,#fffbeb);transition:width 0.05s linear;"></div>
        </div>
      </div>
    `;
    document.body.appendChild(box);
    stage3ChargeBoxEl = box;
    stage3ChargeFillEl = document.getElementById('stage3-charge-fill');
    stage3ChargeTextEl = document.getElementById('stage3-charge-text');
  }

  if (!document.getElementById('hurt-flash-overlay')) {
    const flash = document.createElement('div');
    flash.id = 'hurt-flash-overlay';
    Object.assign(flash.style, {
      position: 'fixed',
      inset: '0',
      background: 'rgba(153, 27, 27, 0.38)',
      opacity: '0',
      pointerEvents: 'none',
      transition: 'opacity 0.18s',
      zIndex: '15'
    });
    document.body.appendChild(flash);
    flashOverlayEl = flash;
  }

  // Stage 2 空間崩解倒數：紫紅色螢幕邊緣暗角（隨倒數脈動加劇）
  if (!document.getElementById('stage2-tension-overlay')) {
    const tension = document.createElement('div');
    tension.id = 'stage2-tension-overlay';
    Object.assign(tension.style, {
      position: 'fixed',
      inset: '0',
      background:
        'radial-gradient(ellipse at center, rgba(0,0,0,0) 48%, rgba(126, 34, 206, 0.35) 76%, rgba(190, 24, 93, 0.72) 100%)',
      opacity: '0',
      pointerEvents: 'none',
      zIndex: '14'
    });
    document.body.appendChild(tension);
    stage2TensionOverlayEl = tension;
  } else {
    stage2TensionOverlayEl = document.getElementById('stage2-tension-overlay');
  }

  if (!window.__bossDebugKeyBound) {
    window.__bossDebugKeyBound = true;
    window.addEventListener('keydown', (e) => {
      if (!window.__MATRIX_GAME_STARTED__) return;
      const key = e.key.toLowerCase();

      if (key === 'f' && bossState.stage === 3 && !bossState.isDead && !bossState.stage3Dying) {
        if (!bossState.stage3RequireReleaseF) {
          bossState.stage3HoldingF = true;
        }
        return;
      }

      if (e.repeat) return;
      if (key === 'p') {
        pendingPhase2Skip = true;
      } else if (key === 'o') {
        pendingMapWarp = true;
      } else if (key === 'k') {
        pendingStage3Skip = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.key.toLowerCase() === 'f') {
        bossState.stage3HoldingF = false;
        bossState.stage3RequireReleaseF = false;
        if (bossState.stage === 3 && bossState.stage3ChargeTime < STAGE3_CHARGE_DURATION) {
          bossState.stage3ChargeTime = 0;
        }
      }
    });

    window.addEventListener('blur', () => {
      bossState.stage3HoldingF = false;
      bossState.stage3RequireReleaseF = false;
      bossState.stage3ChargeTime = 0;
    });
  }
}

function showVictoryOverlay() {
  if (victoryOverlayEl) {
    victoryOverlayEl.style.display = 'flex';
    return;
  }
  const overlay = document.createElement('div');
  overlay.id = 'boss-victory-overlay';
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    background: 'radial-gradient(circle at center, rgba(12, 10, 8, 0.72) 0%, rgba(4, 3, 3, 0.90) 100%)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: '50',
    fontFamily: "'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif"
  });
  const stats = window.__MATRIX_RUN_STATS__;
  const elapsedSec = stats ? Math.round(stats.getElapsedSeconds()) : 0;
  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const kills = stats ? stats.kills : 0;
  const totalDmg = stats ? Math.round(stats.totalDamage) : 0;
  const deaths = stats ? stats.deaths : 0;

  if (document.pointerLockElement) {
    document.exitPointerLock?.();
  }

  overlay.innerHTML = `
    <div style="width:100%;background:linear-gradient(90deg, transparent 0%, rgba(10,9,8,0.95) 20%, rgba(10,9,8,0.95) 80%, transparent 100%);border-top:1px solid rgba(223,193,125,0.65);border-bottom:1px solid rgba(223,193,125,0.65);padding:34px 24px;text-align:center;color:#f3e8d2;">
      <div style="font-size:13px;color:#9c824a;letter-spacing:0.35em;margin-bottom:8px;">DEMIGOD FELLED ・ EIGENVECTOR STRIKE</div>
      <h2 style="margin:0 0 14px 0;font-size:32px;font-weight:600;letter-spacing:0.22em;color:#dfc17d;text-shadow:0 0 24px rgba(223,193,125,0.6);">
        矩陣巨岩領主 已討伐
      </h2>
      <p style="font-size:14px;color:#cfc3ab;line-height:1.75;max-width:540px;margin:0 auto 18px auto;">
        你透過彈道實驗，從固定變換矩陣 <b style="color:#dfc17d;">A = [[1,2],[2,1]]</b> 中成功區分出反向特徵軸 (λ = -1) 與正向特徵軸 (λ = 3)，並以不偏轉的 <b style="color:#dfc17d;">A·v = 3v</b> 最後一擊貫穿核心！
      </p>
      <div style="display:inline-grid;grid-template-columns:repeat(3,minmax(120px,1fr));gap:10px 22px;padding:12px 24px;margin-bottom:22px;background:rgba(255,255,255,0.03);border:1px solid rgba(223,193,125,0.24);font-size:12px;color:#c9bca3;">
        <div>通關時間<br><b style="font-size:16px;color:#fef3c7;">${mins}:${secs}</b></div>
        <div>擊殺魔物<br><b style="font-size:16px;color:#fef3c7;">${kills}</b></div>
        <div>總輸出傷害<br><b style="font-size:16px;color:#fef3c7;">${totalDmg}</b></div>
        <div>最終階段嘗試<br><b style="font-size:15px;color:#dfc17d;">${Math.max(1, bossState.stage3Attempts)} 次</b></div>
        <div>重燃復活次數<br><b style="font-size:15px;color:#dfc17d;">${deaths} 次</b></div>
        <div>剩餘生命值<br><b style="font-size:15px;color:#86efac;">${Math.ceil(playerState.hp)} / ${playerState.maxHp}</b></div>
      </div>
      <div style="display:flex;gap:14px;justify-content:center;flex-wrap:wrap;">
        <button id="victory-restore-btn" style="padding:10px 26px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.16em;color:#0c0a09;background:linear-gradient(180deg,#efe0b9,#c5a059);border:1px solid #fffbeb;cursor:pointer;box-shadow:0 0 18px rgba(223,193,125,0.4);">
          還原世界繼續探索
        </button>
        <button id="victory-restart-btn" style="padding:10px 26px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.16em;color:#e7dcc6;background:rgba(38,31,24,0.92);border:1px solid rgba(223,193,125,0.5);cursor:pointer;">
          再戰一次
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  victoryOverlayEl = overlay;

  const btn = document.getElementById('victory-restore-btn');
  if (btn) {
    btn.addEventListener('click', () => {
      overlay.style.display = 'none';
      if (lastSceneRef) {
        disposeStage2Map(lastSceneRef, true);
      }
    });
  }
  const restartBtn = document.getElementById('victory-restart-btn');
  if (restartBtn) {
    restartBtn.addEventListener('click', () => {
      window.location.reload();
    });
  }
}

function updateMathHud() {
  if (!mathHudEl) return;

  if (bossState.stage === 1 && basisCrystals.length === 3) {
    const cols = basisCrystals.map((c) => (c.alive ? c.vec : [0, 0, 0]));
    const rank = computeMatrixRank(cols);
    bossState.shieldRank = rank;

    const dimLabel =
      rank === 3 ? '3D 球形反彈 (全方位攔截)' :
      rank === 2 ? '2D 平面反彈 (正面光盾，繞背可打)' :
      rank === 1 ? '1D 線形反彈 (正面極窄光柱)' :
                   '0D 護盾碎裂 (全額傷害!)';

    const dimColor =
      rank === 3 ? '#f87171' :
      rank === 2 ? '#fb923c' :
      rank === 1 ? '#dfc17d' :
                   '#4ade80';

    const statusRows = basisCrystals.map((c) => {
      const hex = '#' + c.color.toString(16).padStart(6, '0');
      const stateText = c.alive
        ? `<span style="color:#dfc17d;">✦ 啟動中</span>`
        : `<span style="color:#a99672;">⏳ ${Math.ceil(c.respawnTimer)}s 後重生</span>`;
      return `<div style="display:flex;justify-content:space-between;font-size:11px;">
        <span style="color:${hex};font-weight:bold;">${c.name}</span>
        <span>${stateText}</span>
      </div>`;
    }).join('');

    mathHudEl.style.borderColor = 'rgba(212, 175, 55, 0.55)';
    mathHudEl.style.borderRightColor = '#dfc17d';

    mathHudEl.innerHTML = `
      <div style="font-family:'Cinzel','Noto Serif TC',serif;color:#dfc17d;font-weight:600;letter-spacing:0.08em;margin-bottom:6px;border-bottom:1px solid rgba(212,175,55,0.28);padding-bottom:4px;">
        📐 STAGE I：固定基底與矩陣秩 (Rank)
      </div>
      <div style="color:#a99672;font-size:11px;margin-bottom:4px;">基底矩陣 M = [b₁ | b₂ | b₃]：</div>
      <div style="background:rgba(0,0,0,0.58);border:1px solid rgba(212,175,55,0.25);padding:6px 8px;text-align:center;font-size:13px;letter-spacing:1px;">
        ⎡ <span style="color:#f87171">${cols[0][0]}</span> &nbsp; <span style="color:#4ade80">${cols[1][0]}</span> &nbsp; <span style="color:#60a5fa">${cols[2][0]}</span> ⎤<br>
        ⎢ <span style="color:#f87171">${cols[0][1]}</span> &nbsp; <span style="color:#4ade80">${cols[1][1]}</span> &nbsp; <span style="color:#60a5fa">${cols[2][1]}</span> ⎥<br>
        ⎣ <span style="color:#f87171">${cols[0][2]}</span> &nbsp; <span style="color:#4ade80">${cols[1][2]}</span> &nbsp; <span style="color:#60a5fa">${cols[2][2]}</span> ⎦
      </div>
      <div style="margin-top:8px;">
        高斯消去結果：<strong style="color:#dfc17d;font-size:14px;">rank(M) = ${rank}</strong>
      </div>
      <div style="margin-top:2px;">
        護盾維度：<strong style="color:${dimColor};">${dimLabel}</strong>
      </div>
      <div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(212,175,55,0.25);display:flex;flex-direction:column;gap:2px;">
        ${statusRows}
      </div>
      <div style="margin-top:6px;color:#dfc17d;font-size:11px;">
        ✦ Boss 免疫變形技能！靠近祭壇按 <b>Q/E/R/F</b> 破水晶
      </div>
    `;
  } else if (bossState.stage === 2) {
    const mapInfo = getStage2MapState();
    const A = mapInfo.matrixA;
    const B = mapInfo.matrixB;
    const net = mapInfo.matrixBA;
    const cal = isSpaceStrictlyCalibrated(mapInfo);
    const challenge = STAGE2_BOSS_CHALLENGES[bossState.stage2ChallengeIdx % STAGE2_BOSS_CHALLENGES.length];
    const remainSec = Math.max(0, getStage2WarpInterval() - bossState.stage2WarpTimer);
    const graceActive = bossState.reactionGraceTimer > 0;
    const f = (n) => (Math.abs(n) < 0.005 ? ' 0.00' : (n >= 0 ? ' ' : '') + n.toFixed(2));

    mathHudEl.style.borderColor = cal
      ? 'rgba(223, 193, 125, 0.85)'
      : 'rgba(192, 132, 252, 0.65)';
    mathHudEl.style.borderRightColor = cal ? '#dfc17d' : '#c084fc';

    const timerBadge = graceActive
      ? `<span style="color:#dfc17d;font-size:11px;font-weight:bold;">反應緩衝 ${bossState.reactionGraceTimer.toFixed(1)}s</span>`
      : `<span style="color:#a99672;font-size:11px;">下輪變換 ${remainSec.toFixed(0)}s</span>`;

    mathHudEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;border-bottom:1px solid rgba(212,175,55,0.28);padding-bottom:4px;">
        <span style="font-family:'Cinzel','Noto Serif TC',serif;color:#e879f9;font-weight:600;">🔥 STAGE II：藍線對齊紫線</span>
        ${timerBadge}
      </div>
      <div style="color:#cfc3ab;font-size:11px;margin-bottom:4px;">紫線扭曲：${mapInfo.presetName}</div>
      <div style="background:rgba(0,0,0,0.58);border:1px solid rgba(212,175,55,0.25);padding:6px 8px;font-size:12px;line-height:1.45;">
        <div style="color:#d8b4fe;">紫線 A = ⎡${f(A[0])} ${f(A[1])} ⎤</div>
        <div style="color:#d8b4fe;margin-bottom:4px;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;⎣${f(A[2])} ${f(A[3])} ⎦</div>
        <div style="color:#dfc17d;">藍線 B = ⎡${f(B[0])} ${f(B[1])} ⎤</div>
        <div style="color:#dfc17d;margin-bottom:4px;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;⎣${f(B[2])} ${f(B[3])} ⎦</div>
        <div style="color:${cal ? '#4ade80' : '#f472b6'};border-top:1px dashed rgba(212,175,55,0.3);padding-top:4px;">
          B⁻¹A = ⎡${f(net[0])} ${f(net[1])} ⎤ ${cal ? '(= I ✓)' : '(≠ I)'}
        </div>
        <div style="color:${cal ? '#4ade80' : '#f472b6'};">
          &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;⎣${f(net[2])} ${f(net[3])} ⎦
        </div>
      </div>
      <div style="margin-top:6px;font-size:11px;color:${cal ? '#dfc17d' : '#f3e8d2'};">
        ${cal
          ? '✦ 藍線已與紫線同向重合！子彈直線破防！'
          : `💡 操作提示：${challenge.hint}`}
      </div>
      <div style="margin-top:4px;color:#a99672;font-size:11px;">
        按 <b>T</b> 重置藍線 B ｜ 測試鍵：<b>O</b> 切換紫線 / <b>K</b> 進 Stage 3
      </div>
    `;
  } else {
    mathHudEl.style.borderColor = 'rgba(223, 193, 125, 0.85)';
    mathHudEl.style.borderRightColor = '#dfc17d';

    let testReadout = '<span style="color:#a99672;">尚未發射測試子彈（左鍵射擊觀察偏轉）</span>';
    if (bossState.stage3LastTestDeflectionDeg !== null) {
      const deg = bossState.stage3LastTestDeflectionDeg;
      if (deg <= STAGE3_MAX_DEFLECTION_DEG) {
        testReadout = `<span style="color:#4ade80;font-weight:bold;">夾角 ${deg.toFixed(1)}° — 正向共線！(A·v = λ·v, λ > 0)</span>`;
      } else if (deg >= 180 - STAGE3_MAX_DEFLECTION_DEG) {
        testReadout = `<span style="color:#c084fc;font-weight:bold;">夾角 ${deg.toFixed(1)}° — 反向共線！(λ < 0，彈道倒飛!)</span>`;
      } else if (deg <= 9.0) {
        testReadout = `<span style="color:#dfc17d;">夾角 ${deg.toFixed(1)}° — 接近正向特徵向量，請微調</span>`;
      } else {
        testReadout = `<span style="color:#f87171;">夾角 ${deg.toFixed(1)}° — 發生偏轉，非特徵向量</span>`;
      }
    }

    mathHudEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;border-bottom:1px solid rgba(212,175,55,0.28);padding-bottom:4px;">
        <span style="font-family:'Cinzel','Noto Serif TC',serif;color:#dfc17d;font-weight:600;">⚡ STAGE III：特徵向量・最後一擊</span>
        <span style="color:#f97316;font-size:11px;">矩陣鎖定</span>
      </div>
      <div style="background:rgba(0,0,0,0.58);border:1px solid rgba(212,175,55,0.28);padding:7px 8px;font-size:12px;line-height:1.5;text-align:center;">
        <div style="color:#dfc17d;font-weight:bold;">最終固定變換矩陣 A</div>
        <div style="color:#f3e8d2;font-size:14px;letter-spacing:2px;margin:2px 0;">
          ⎡ 1 &nbsp; 2 ⎤<br>
          ⎣ 2 &nbsp; 1 ⎦
        </div>
        <div style="color:#cfc3ab;font-size:11px;">尋找滿足 A·v = λ·v 且 λ > 0（不偏轉且不反向）的方向</div>
      </div>
      <div style="margin-top:8px;font-size:11px;">
        <div style="color:#e8dec8;">① 普通射擊實驗觀察：</div>
        <div style="margin-top:2px;">
          <span style="color:#38bdf8;">━ 青白線</span> 原始方向 v &nbsp;|&nbsp; <span style="color:#f472b6;">━ 桃紅線</span> 變換後 A·v
        </div>
        <div style="margin-top:4px;padding:4px 6px;background:rgba(0,0,0,0.65);border:1px solid rgba(212,175,55,0.2);">
          ${testReadout}
        </div>
      </div>
      <div style="margin-top:7px;font-size:11px;color:#dfc17d;line-height:1.45;">
        ② 站在火焰領域外，以正向特徵方向瞄準 Boss，<b>長按 [F] 蓄力 3 秒</b>發動最後一擊！
      </div>
    `;
  }
}

export function showBossWarning(text, color = '#dfc17d') {
  if (!warningBannerEl) return;
  warningBannerEl.style.color = color;
  warningBannerEl.textContent = text;
}

export function getBossBattleState() {
  return bossState;
}

export function damageBoss(rawAmount) {
  if (bossState.isDead || bossState.stage3Dying) return;

  if (bossState.stage === 3) {
    showBossWarning('普通子彈僅供方向測試！請找出滿足 A·v = λ·v (λ > 0) 的方向後【長按 F 蓄力 3 秒】！', '#dfc17d');
    return;
  }

  const prevHp = bossState.hp;
  bossState.hp = Math.max(0, bossState.hp - rawAmount);
  const actualDealt = prevHp - bossState.hp;

  if (actualDealt > 0) {
    bossState.recentDamage += actualDealt;
    bossState.recentDamageTimer = 1.8;
  }

  if (bossState.stage === 2 && bossState.hp <= STAGE3_HP_THRESHOLD) {
    bossState.hp = STAGE3_HP_THRESHOLD;
    pendingStage3AutoEnter = true;
    updateHpUi();
    return;
  }

  if (bossState.stage === 2 && !bossState.isDead) {
    if (!bossState.stage2Frenzy && bossState.hp <= STAGE2_FRENZY_HP) {
      pendingStage2Frenzy = true;
    }
    const mapInfo = getStage2MapState();
    if (isSpaceStrictlyCalibrated(mapInfo) && !bossState.stage2CollapsePending) {
      bossState.stage2CalibratedBurstDmg += rawAmount;
      if (bossState.stage2CalibratedBurstDmg >= 25) {
        bossState.stage2CalibratedBurstDmg = 0;
        advanceStage2BossChallenge(true, lastSceneRef);
      }
    }
  }

  if (bossState.hp <= 0) {
    bossState.isDead = true;
    setBgmState('victory');
    showBossWarning('DEMIGOD FELLED — BOSS 已擊倒！', '#dfc17d');
  }
  updateHpUi();
}

export function enterBossPhase2UI() {
  bossState.phase = 2;
  bossState.stage = 2;
  if (bossState.hp > bossState.maxHp * 0.5) {
    bossState.hp = bossState.maxHp * 0.5;
  }
  if (bossNameEl) {
    bossNameEl.textContent = '矩陣巨岩領主 — STAGE II【深淵紫焰・基底對齊破防】';
    bossNameEl.style.color = '#e9d5ff';
  }
  if (bossHpFillEl) {
    bossHpFillEl.style.background = 'linear-gradient(180deg, #c026d3 0%, #7e22ce 50%, #3b0764 100%)';
  }
  setBgmState('boss_p2');
  updateHpUi();
  updateMathHud();
}

function updateHpUi() {
  if (playerHpFillEl) {
    playerHpFillEl.style.transform = `scaleX(${Math.max(0, playerState.hp / playerState.maxHp)})`;
  }
  if (playerHpGhostEl) {
    playerHpGhostEl.style.transform = `scaleX(${Math.max(0, playerState.ghostHp / playerState.maxHp)})`;
  }
  if (playerHpTextEl) {
    playerHpTextEl.textContent = `${Math.ceil(playerState.hp)} / ${playerState.maxHp}`;
  }
  if (bossHpFillEl) {
    bossHpFillEl.style.transform = `scaleX(${Math.max(0, bossState.hp / bossState.maxHp)})`;
  }
  if (bossHpGhostEl) {
    bossHpGhostEl.style.transform = `scaleX(${Math.max(0, bossState.ghostHp / bossState.maxHp)})`;
  }
}

let deathOverlayEl = null;

function showPlayerDeathOverlay() {
  if (typeof document === 'undefined') return;
  window.__MATRIX_PLAYER_DEAD__ = true;

  if (document.pointerLockElement) {
    document.exitPointerLock?.();
  }

  if (deathOverlayEl) {
    deathOverlayEl.remove();
    deathOverlayEl = null;
  }

  const stats = window.__MATRIX_RUN_STATS__;
  const elapsedSec = stats ? Math.round(stats.getElapsedSeconds()) : 0;
  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const kills = stats ? stats.kills : 0;
  const totalDmg = stats ? Math.round(stats.totalDamage) : 0;
  const deaths = stats ? stats.deaths : 1;
  const inBossFight = Boolean(lastBossModelRef && lastBossModelRef.visible && !bossState.isDead);
  const stageLabel = bossState.stage === 3 ? '第三階段 (15% HP)' : bossState.stage === 2 ? '第二階段 (50% HP)' : '第一階段 (100% HP)';

  const overlay = document.createElement('div');
  overlay.id = 'player-death-overlay';
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '82',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'radial-gradient(circle at center, rgba(45, 6, 6, 0.72) 0%, rgba(4, 2, 2, 0.94) 100%)',
    backdropFilter: 'blur(3px)',
    fontFamily: "'Cinzel', 'Noto Serif TC', 'PMingLiU', Georgia, serif",
    opacity: '0',
    transition: 'opacity 0.55s ease'
  });

  overlay.innerHTML = `
    <div style="width:100%;background:linear-gradient(90deg, transparent 0%, rgba(14,5,5,0.96) 18%, rgba(14,5,5,0.96) 82%, transparent 100%);border-top:1px solid rgba(220,38,38,0.65);border-bottom:1px solid rgba(220,38,38,0.65);padding:38px 24px;text-align:center;color:#f3e8d2;">
      <div style="font-size:12px;letter-spacing:0.46em;color:rgba(248,113,113,0.85);margin-bottom:8px;">TRIAL FALLEN</div>
      <h2 style="margin:0 0 10px 0;font-size:48px;font-weight:700;letter-spacing:0.28em;color:#dc2626;text-shadow:0 0 28px rgba(220,38,38,0.85), 0 2px 8px rgba(0,0,0,0.95);">
        YOU DIED
      </h2>
      <div style="font-size:14px;color:#d6c6b8;letter-spacing:0.16em;margin-bottom:20px;">
        試煉者已倒下 — 選擇你的下一步
      </div>
      <div style="display:inline-flex;flex-wrap:wrap;gap:14px 26px;justify-content:center;padding:10px 24px;margin-bottom:24px;background:rgba(255,255,255,0.03);border:1px solid rgba(220,38,38,0.28);font-size:12px;color:#c9bca3;">
        <span>存活時間 <b style="color:#fef3c7;">${mins}:${secs}</b></span>
        <span>擊殺魔物 <b style="color:#fef3c7;">${kills}</b></span>
        <span>總輸出傷害 <b style="color:#fef3c7;">${totalDmg}</b></span>
        <span>陣亡次數 <b style="color:#f87171;">${deaths}</b></span>
      </div>
      <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;max-width:680px;margin:0 auto;">
        ${inBossFight ? `
          <button id="death-retry-stage-btn" style="padding:11px 22px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.14em;color:#fffbeb;background:linear-gradient(180deg,#b91c1c,#7f1d1d);border:1px solid #fca5a5;cursor:pointer;box-shadow:0 0 18px rgba(220,38,38,0.45);">
            重打本階段（Boss 回復至 ${stageLabel}）
          </button>
        ` : ''}
        <button id="death-continue-btn" style="padding:11px 22px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.14em;color:#0c0a09;background:linear-gradient(180deg,#efe0b9,#c5a059);border:1px solid #fffbeb;cursor:pointer;box-shadow:0 0 16px rgba(223,193,125,0.35);">
          接續試煉（原地重燃）
        </button>
        <button id="death-restart-btn" style="padding:11px 22px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.14em;color:#e7dcc6;background:rgba(34,26,24,0.92);border:1px solid rgba(223,193,125,0.45);cursor:pointer;">
          重新開始（回標題）
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  deathOverlayEl = overlay;

  requestAnimationFrame(() => {
    overlay.style.opacity = '1';
  });

  const revivePlayer = (resetBossStageHp = false) => {
    playerState.hp = playerState.maxHp;
    playerState.ghostHp = playerState.maxHp;
    playerState.hurtCooldown = 3.0; // 復活給予 3 秒無敵保護避免起身秒殺

    if (resetBossStageHp && inBossFight) {
      const stageTargetHp =
        bossState.stage === 3
          ? Math.round(bossState.maxHp * 0.15)
          : bossState.stage === 2
            ? Math.round(bossState.maxHp * 0.5)
            : bossState.maxHp;
      bossState.hp = stageTargetHp;
      bossState.ghostHp = stageTargetHp;
      bossState.reactionGraceTimer = 1.6;
      if (lastSceneRef) clearBossTelegraphs(lastSceneRef);
      if (lastPlayerRef && lastSceneRef?.userData?.playerSpawn) {
        const sp = lastSceneRef.userData.playerSpawn;
        lastPlayerRef.position.set(sp.x, lastPlayerRef.position.y, sp.z);
      }
      showBossWarning(`🔥 重新挑戰 ${stageLabel}（獲得 3 秒復活保護）`, '#fbbf24');
    } else {
      if (lastSceneRef) clearBossTelegraphs(lastSceneRef);
      showBossWarning('✨ 意志重燃！已滿血復活並獲得 3 秒無敵保護', '#dfc17d');
    }

    updateHpUi();
    window.__MATRIX_PLAYER_DEAD__ = false;
    window.__MATRIX_RESET_BOSS_ON_REVIVE__?.();
    if (deathOverlayEl) {
      deathOverlayEl.remove();
      deathOverlayEl = null;
    }

    const canvas = document.querySelector('canvas');
    if (canvas && canvas.requestPointerLock) {
      try {
        Promise.resolve(canvas.requestPointerLock()).catch(() => {});
      } catch {
        // 忽略自動鎖定被拒絕
      }
    }
  };

  document.getElementById('death-retry-stage-btn')?.addEventListener('click', () => revivePlayer(true));
  document.getElementById('death-continue-btn')?.addEventListener('click', () => revivePlayer(false));
  document.getElementById('death-restart-btn')?.addEventListener('click', () => window.location.reload());
}

function damagePlayer(amount, isInvincible) {
  if (isInvincible || playerState.hurtCooldown > 0 || window.__MATRIX_PLAYER_DEAD__) return;
  playerState.hp = Math.max(0, playerState.hp - amount);
  playerState.hurtCooldown = 0.65;
  playPlayerHurtSound();
  window.triggerCameraShake?.(amount >= 20 ? 0.42 : 0.24, 0.24);
  window.triggerDamageVignette?.(amount >= 20);

  if (flashOverlayEl) {
    flashOverlayEl.style.background = 'rgba(153, 27, 27, 0.38)';
    flashOverlayEl.style.opacity = '1';
    setTimeout(() => (flashOverlayEl.style.opacity = '0'), 160);
  }

  if (playerState.hp <= 0) {
    if (window.__MATRIX_RUN_STATS__) window.__MATRIX_RUN_STATS__.deaths += 1;
    updateHpUi();
    showPlayerDeathOverlay();
    return;
  }
  updateHpUi();
}

export function damagePlayerFromProjectile(amount, isInvincible) {
  damagePlayer(amount, isInvincible);
}

// ==========================================
// 1.5 Stage 1：以地圖中央圍出避開碰撞箱的正三角形祭壇
// ==========================================
function isAltarPositionClear(x, y, z, obstacles) {
  if (!obstacles || obstacles.length === 0) return true;
  const altarBox = new THREE.Box3(
    new THREE.Vector3(x - 2.3, y + 0.2, z - 2.3),
    new THREE.Vector3(x + 2.3, y + 4.5, z + 2.3)
  );
  for (let i = 0; i < obstacles.length; i++) {
    if (altarBox.intersectsBox(obstacles[i])) {
      return false;
    }
  }
  return true;
}

function findClearAltarPosition(center, baseAngle, obstacles) {
  const radii = [45, 37.5, 52.5, 30, 60, 22.5];
  const angleOffsets = [0, 0.16, -0.16, 0.32, -0.32];

  for (let rIdx = 0; rIdx < radii.length; rIdx++) {
    const r = radii[rIdx];
    for (let aIdx = 0; aIdx < angleOffsets.length; aIdx++) {
      const a = baseAngle + angleOffsets[aIdx];
      const x = center.x + Math.cos(a) * r;
      const z = center.z + Math.sin(a) * r;
      if (isAltarPositionClear(x, center.y, z, obstacles)) {
        return new THREE.Vector3(x, center.y, z);
      }
    }
  }

  return new THREE.Vector3(
    center.x + Math.cos(baseAngle) * 30,
    center.y,
    center.z + Math.sin(baseAngle) * 30
  );
}

const crystalTransformAnims = [];

function updateCrystalTransformAnims(scene, dt) {
  for (let i = crystalTransformAnims.length - 1; i >= 0; i--) {
    const a = crystalTransformAnims[i];
    a.timer += dt;
    const t = a.timer;

    // 階段 1（0 ~ 0.80s）：原本的巨石柱劇烈震動並受重力加速向外傾倒
    if (a.pillar) {
      if (t < 0.22) {
        const shake = 0.22 * (1 - t / 0.22);
        a.pillar.position.set(
          a.basePos.x + (Math.random() - 0.5) * shake,
          a.basePos.y,
          a.basePos.z + (Math.random() - 0.5) * shake
        );
      } else if (t < 0.80) {
        const fallP = (t - 0.22) / 0.58;
        const angle = fallP * fallP * (Math.PI * 0.48); // 重力加速倒下 ~86°
        a.pillar.position.set(a.basePos.x, a.basePos.y, a.basePos.z);
        a.pillar.quaternion.setFromAxisAngle(a.fallAxis, angle);
      } else {
        if (!a.crashed) {
          a.crashed = true;
          spawnImpactFlash(scene, new THREE.Vector3(a.basePos.x, a.basePos.y + 1.2, a.basePos.z), 10, 0xf59e0b, true);
          window.triggerCameraShake?.(0.32, 0.28);
        }
        // 倒地後沉入地底消散
        const sinkP = Math.min(1, (t - 0.80) / 0.48);
        a.pillar.position.y = a.basePos.y - sinkP * 3.2;
        if (sinkP >= 1) {
          a.pillar.visible = false;
        }
      }
    }

    // 階段 2（0.52s ~ 1.45s）：基底水晶祭壇從地底破土升起並展開能量光束
    if (t >= 0.52) {
      if (!a.risenFlash) {
        a.risenFlash = true;
        spawnImpactFlash(scene, new THREE.Vector3(a.basePos.x, a.basePos.y + 2.4, a.basePos.z), 13, a.color, true);
      }
      const riseP = Math.min(1, (t - 0.52) / 0.88);
      const easeOut = 1 - Math.pow(1 - riseP, 3);
      a.altarGroup.position.y = a.basePos.y - 2.6 * (1 - easeOut);
      a.altarGroup.scale.setScalar(0.08 + 0.92 * easeOut);

      if (riseP >= 0.85) {
        a.beam.visible = true;
      }
    }

    if (t >= a.duration) {
      if (a.pillar) a.pillar.visible = false;
      a.altarGroup.position.y = a.basePos.y;
      a.altarGroup.scale.setScalar(1);
      a.beam.visible = true;
      crystalTransformAnims.splice(i, 1);
    }
  }
}

function buildRefinedAltar(spec, anchorPos) {
  const altarGroup = new THREE.Group();
  altarGroup.position.copy(anchorPos);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x222a36,
    roughness: 0.8,
    metalness: 0.35
  });
  const metalTrimMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.35,
    metalness: 0.85
  });

  const lowerBase = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.6, 0.25, 8), stoneMat);
  lowerBase.position.y = 0.125;
  lowerBase.receiveShadow = false;
  lowerBase.castShadow = false;
  altarGroup.add(lowerBase);

  const midBase = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 2.15, 0.3, 12), stoneMat);
  midBase.position.y = 0.4;
  midBase.receiveShadow = false;
  midBase.castShadow = false;
  altarGroup.add(midBase);

  const metalRing = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.08, 8, 24), metalTrimMat);
  metalRing.rotation.x = Math.PI / 2;
  metalRing.position.y = 0.55;
  altarGroup.add(metalRing);

  const upperSocket = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.45, 0.35, 12), stoneMat);
  upperSocket.position.y = 0.725;
  altarGroup.add(upperSocket);

  const runeRingGeo = new THREE.RingGeometry(1.65, 1.85, 48);
  runeRingGeo.rotateX(-Math.PI / 2);
  const runeRingMat = new THREE.MeshBasicMaterial({
    color: spec.color,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const runeRing = new THREE.Mesh(runeRingGeo, runeRingMat);
  runeRing.position.y = 0.15;
  altarGroup.add(runeRing);

  const innerRuneRingGeo = new THREE.RingGeometry(1.1, 1.25, 32);
  innerRuneRingGeo.rotateX(-Math.PI / 2);
  const innerRuneRingMat = new THREE.MeshBasicMaterial({
    color: spec.color,
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const innerRune = new THREE.Mesh(innerRuneRingGeo, innerRuneRingMat);
  innerRune.position.y = 0.91;
  altarGroup.add(innerRune);

  const guardCount = 4;
  const guardPillars = [];
  for (let i = 0; i < guardCount; i++) {
    const angle = (i * Math.PI * 2) / guardCount + Math.PI / 4;
    const r = 2.15;
    const gx = Math.cos(angle) * r;
    const gz = Math.sin(angle) * r;

    const guardGroup = new THREE.Group();
    guardGroup.position.set(gx, 0.85, gz);

    const pillarBase = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, 0.7, 5), metalTrimMat);
    pillarBase.position.y = -0.3;
    guardGroup.add(pillarBase);

    const smallCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshStandardMaterial({
        color: spec.color,
        emissive: spec.color,
        emissiveIntensity: 1.2,
        roughness: 0.1,
        metalness: 0.5,
        transparent: true,
        opacity: 0.9
      })
    );
    smallCrystal.position.y = 0.25;
    guardGroup.add(smallCrystal);

    altarGroup.add(guardGroup);
    guardPillars.push(smallCrystal);
  }

  const crystalGroup = new THREE.Group();
  crystalGroup.position.y = 2.45;

  const innerCore = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.42, 0),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95
    })
  );
  crystalGroup.add(innerCore);

  const outerShell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.92, 1),
    new THREE.MeshStandardMaterial({
      color: spec.color,
      emissive: spec.color,
      emissiveIntensity: 1.1,
      roughness: 0.08,
      metalness: 0.35,
      transparent: true,
      opacity: 0.82,
      flatShading: true
    })
  );
  crystalGroup.add(outerShell);

  const crystalWire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.94, 1),
    new THREE.MeshBasicMaterial({
      color: spec.color,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending
    })
  );
  crystalGroup.add(crystalWire);

  const shardGroup = new THREE.Group();
  const shardCount = 8;
  const shards = [];
  for (let i = 0; i < shardCount; i++) {
    const sAng = (i * Math.PI * 2) / shardCount;
    const sRad = 1.15 + Math.random() * 0.35;
    const sY = (Math.random() - 0.5) * 0.9;

    const shard = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.12 + Math.random() * 0.08, 0),
      new THREE.MeshStandardMaterial({
        color: spec.color,
        emissive: spec.color,
        emissiveIntensity: 1.5,
        transparent: true,
        opacity: 0.85
      })
    );
    shard.position.set(Math.cos(sAng) * sRad, sY, Math.sin(sAng) * sRad);
    shardGroup.add(shard);
    shards.push({ mesh: shard, angle: sAng, rad: sRad, y: sY, speed: 0.8 + Math.random() * 1.2 });
  }
  crystalGroup.add(shardGroup);

  const ringMat = new THREE.MeshBasicMaterial({
    color: spec.color,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const gyroRing1 = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.045, 8, 48), ringMat);
  gyroRing1.rotation.x = Math.PI / 3.2;
  gyroRing1.rotation.y = Math.PI / 6;
  crystalGroup.add(gyroRing1);

  const gyroRing2 = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.04, 6, 56), ringMat);
  gyroRing2.rotation.x = -Math.PI / 2.8;
  gyroRing2.rotation.y = -Math.PI / 4;
  crystalGroup.add(gyroRing2);

  const gyroRing3 = new THREE.Mesh(new THREE.TorusGeometry(2.05, 0.055, 6, 64), ringMat);
  gyroRing3.rotation.x = Math.PI / 2;
  crystalGroup.add(gyroRing3);

  const pillarMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.42, 9.5, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: spec.color,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  pillarMesh.position.y = 2.6;
  crystalGroup.add(pillarMesh);

  altarGroup.add(crystalGroup);

  const ghostMesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.93, 1),
    new THREE.MeshBasicMaterial({
      color: spec.color,
      wireframe: true,
      transparent: true,
      opacity: 0.28
    })
  );
  ghostMesh.position.y = 2.45;
  ghostMesh.visible = false;
  altarGroup.add(ghostMesh);

  const chargeRingGeo = new THREE.RingGeometry(0.2, 1.9, 36);
  chargeRingGeo.rotateX(-Math.PI / 2);
  const chargeRing = new THREE.Mesh(
    chargeRingGeo,
    new THREE.MeshBasicMaterial({
      color: spec.color,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  chargeRing.position.y = 0.12;
  chargeRing.scale.set(0.05, 1, 0.05);
  chargeRing.visible = false;
  altarGroup.add(chargeRing);

  return {
    altarGroup,
    crystalGroup,
    innerCore,
    outerShell,
    gyroRing1,
    gyroRing2,
    gyroRing3,
    runeRing,
    ghostMesh,
    chargeRing,
    shards,
    guardPillars
  };
}

function initStage1BasisCrystals(scene, bossModel, playerPos, obstacles, arenaCenterPos) {
  bossState.stage1Initialized = true;

  const arenaCenter = new THREE.Vector3();
  const spawn5Obj = scene.getObjectByName('spawn5') || scene.getObjectByName('Spawn5');
  if (spawn5Obj) {
    spawn5Obj.getWorldPosition(arenaCenter);
    arenaCenter.y = playerPos.y;
  } else if (arenaCenterPos && arenaCenterPos.lengthSq() > 0.01) {
    arenaCenter.set(arenaCenterPos.x, playerPos.y, arenaCenterPos.z);
  } else {
    arenaCenter.copy(playerPos);
  }

  shieldGroup = new THREE.Group();
  shieldGroup.position.set(bossModel.position.x, playerPos.y, bossModel.position.z);

  frontShieldPivot = new THREE.Group();
  frontShieldPivot.rotation.y = bossModel.rotation.y;
  shieldGroup.add(frontShieldPivot);

  const sphereGroup3D = new THREE.Group();
  const sphereShell = new THREE.Mesh(
    new THREE.SphereGeometry(3.6, 64, 48),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      depthWrite: false
    })
  );
  const sphereWire = new THREE.Mesh(
    new THREE.SphereGeometry(3.62, 32, 20),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.35
    })
  );
  sphereGroup3D.add(sphereShell);
  sphereGroup3D.add(sphereWire);
  sphereGroup3D.position.y = 2.2;
  shieldMesh3D = sphereGroup3D;
  shieldGroup.add(shieldMesh3D);

  const planeGroup2D = new THREE.Group();
  const planeMesh2D = new THREE.Mesh(
    new THREE.PlaneGeometry(5.5, 4.4),
    new THREE.MeshBasicMaterial({
      color: 0xfb923c,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  const frameMesh2D = new THREE.Mesh(
    new THREE.PlaneGeometry(5.5, 4.4),
    new THREE.MeshBasicMaterial({
      color: 0xfdba74,
      wireframe: true,
      transparent: true,
      opacity: 0.75
    })
  );
  planeGroup2D.add(planeMesh2D);
  planeGroup2D.add(frameMesh2D);
  planeGroup2D.position.set(0, 2.3, 2.8);
  planeGroup2D.visible = false;
  shieldMesh2D = planeGroup2D;
  frontShieldPivot.add(shieldMesh2D);

  shieldMesh1D = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 0.65, 6.8, 16),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    })
  );
  shieldMesh1D.position.set(0, 3.4, 2.8);
  shieldMesh1D.visible = false;
  frontShieldPivot.add(shieldMesh1D);

  scene.add(shieldGroup);

  const specs = [
    { name: 'b₁ (X軸基底)', vec: [1, 0, 0], color: 0xef4444, angle: Math.PI / 2 },
    { name: 'b₂ (Y軸基底)', vec: [0, 1, 0], color: 0x22c55e, angle: Math.PI / 2 + (Math.PI * 2) / 3 },
    { name: 'b₃ (Z軸基底)', vec: [0, 0, 1], color: 0x3b82f6, angle: Math.PI / 2 + (Math.PI * 4) / 3 }
  ];

  const linkedPillars = scene?.userData?.bossCrystalPillars;

  specs.forEach((sp, idx) => {
    let anchorPos;
    let transformingPillar = null;
    if (linkedPillars && linkedPillars[idx] && linkedPillars[idx].pos) {
      // 保留原石柱並啟動「石柱傾倒崩塌 → 水晶祭壇破土升起」轉化動畫！
      anchorPos = linkedPillars[idx].pos.clone();
      transformingPillar = linkedPillars[idx].group || null;
    } else {
      anchorPos = findClearAltarPosition(arenaCenter, sp.angle, obstacles);
    }
    const parts = buildRefinedAltar(sp, anchorPos);
    scene.add(parts.altarGroup);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(anchorPos.x, anchorPos.y + 2.45, anchorPos.z),
      new THREE.Vector3(bossModel.position.x, playerPos.y + 2.2, bossModel.position.z)
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: sp.color,
      transparent: true,
      opacity: 0.72
    });
    const beam = new THREE.Line(lineGeo, lineMat);
    scene.add(beam);

    if (transformingPillar) {
      // 水晶祭壇初始埋於地下，等石柱傾倒時破土升起
      parts.altarGroup.position.y = anchorPos.y - 2.6;
      parts.altarGroup.scale.setScalar(0.08);
      beam.visible = false;

      // 計算石柱往外（遠離中央）傾倒的旋轉軸
      const outLen = Math.hypot(anchorPos.x, anchorPos.z) || 1;
      const outX = anchorPos.x / outLen;
      const outZ = anchorPos.z / outLen;
      // 繞水平垂直軸傾倒：(0,1,0) × (outX, 0, outZ) = (outZ, 0, -outX)
      const fallAxis = new THREE.Vector3(outZ, 0, -outX).normalize();

      crystalTransformAnims.push({
        pillar: transformingPillar,
        basePos: anchorPos.clone(),
        altarGroup: parts.altarGroup,
        beam,
        color: sp.color,
        fallAxis,
        timer: 0,
        duration: 1.45,
        crashed: false,
        risenFlash: false
      });
    }

    basisCrystals.push({
      name: sp.name,
      vec: sp.vec,
      color: sp.color,
      anchorPos,
      ...parts,
      beam,
      alive: true,
      respawnTimer: 0
    });
  });

  updateMathHud();
}

function destroyCrystal(scene, crystal) {
  if (!crystal.alive) return;
  crystal.alive = false;
  crystal.respawnTimer = CRYSTAL_RESPAWN_TIME;

  crystal.crystalGroup.visible = false;
  crystal.beam.visible = false;
  crystal.ghostMesh.visible = true;
  crystal.chargeRing.visible = true;
  crystal.chargeRing.scale.set(0.05, 1, 0.05);
  playExplosionSound();

  updateMathHud();

  const rank = bossState.shieldRank;
  if (rank > 0) {
    showBossWarning(`擊碎 ${crystal.name}！rank(M) 降至 ${rank}（30秒後重生）`, '#dfc17d');
  } else {
    showBossWarning('所有基底歸零（rank = 0）！護盾已碎裂，趁 30 秒內全力輸出 Boss！', '#4ade80');
  }
}

function respawnCrystal(scene, crystal) {
  if (crystal.alive || bossState.stage !== 1) return;
  crystal.alive = true;
  crystal.respawnTimer = 0;

  crystal.crystalGroup.visible = true;
  crystal.beam.visible = true;
  crystal.ghostMesh.visible = false;
  crystal.chargeRing.visible = false;

  spawnImpactFlash(scene, crystal.anchorPos, 4.5, crystal.color, false);
  updateMathHud();
  showBossWarning(`${crystal.name} 已重新凝聚！高斯消去 rank(M) 回升至 ${bossState.shieldRank}！`, '#fb923c');
}

export function checkCrystalBulletHit(scene, bulletPos) {
  if (bossState.stage !== 1) return false;

  for (let i = 0; i < basisCrystals.length; i++) {
    const c = basisCrystals[i];
    if (!c.alive) continue;
    const dist = Math.hypot(bulletPos.x - c.anchorPos.x, bulletPos.z - c.anchorPos.z);
    if (dist < 1.9 && Math.abs(bulletPos.y - (c.anchorPos.y + 2.45)) < 2.4) {
      playHitSound(false);
      c.crystalGroup.scale.setScalar(1.22);
      setTimeout(() => {
        if (c.alive && c.crystalGroup) c.crystalGroup.scale.setScalar(1.0);
      }, 110);
      showBossWarning(`【護盾免疫】普通子彈無法破壞 ${c.name}！請靠近按 Q / E / R / F 技能！`, '#dfc17d');
      return true;
    }
  }
  return false;
}

export function checkBossShieldReflect(bulletPos, bulletVel, bossModel) {
  if (!bossModel || bossState.isDead || bossState.stage !== 1 || bossState.shieldRank <= 0) {
    return null;
  }

  const rank = bossState.shieldRank;
  const vx = bulletVel.vx !== undefined ? bulletVel.vx : bulletVel.x;
  const vz = bulletVel.vz !== undefined ? bulletVel.vz : bulletVel.z;

  const bx = bossModel.position.x;
  const bz = bossModel.position.z;
  const dx = bulletPos.x - bx;
  const dz = bulletPos.z - bz;

  let nx = 0;
  let nz = 0;
  let hit = false;

  if (rank === 3) {
    const dist = Math.hypot(dx, dz);
    if (dist <= 3.6) {
      if (dist > 1e-4) {
        nx = dx / dist;
        nz = dz / dist;
      } else {
        const vLen = Math.hypot(vx, vz) || 1;
        nx = -vx / vLen;
        nz = -vz / vLen;
      }
      hit = true;
    }
  } else if (rank === 2) {
    const fx = Math.sin(bossModel.rotation.y);
    const fz = Math.cos(bossModel.rotation.y);
    const rx = fz;
    const rz = -fx;

    const forwardDist = dx * fx + dz * fz;
    const lateralDist = dx * rx + dz * rz;

    if (Math.abs(forwardDist - 2.8) <= 0.85 && Math.abs(lateralDist) <= 2.75) {
      nx = fx;
      nz = fz;
      hit = true;
    }
  } else if (rank === 1) {
    const fx = Math.sin(bossModel.rotation.y);
    const fz = Math.cos(bossModel.rotation.y);
    const px = bx + fx * 2.8;
    const pz = bz + fz * 2.8;
    const pdx = bulletPos.x - px;
    const pdz = bulletPos.z - pz;
    const distToPillar = Math.hypot(pdx, pdz);

    if (distToPillar <= 0.65) {
      if (distToPillar > 1e-4) {
        nx = pdx / distToPillar;
        nz = pdz / distToPillar;
      } else {
        nx = fx;
        nz = fz;
      }
      hit = true;
    }
  }

  if (!hit) return null;

  const dot = vx * nx + vz * nz;
  if (dot >= 0) return null;

  const outVx = vx - 2 * dot * nx;
  const outVz = vz - 2 * dot * nz;

  playShieldReflectSound();
  showBossWarning(`【Householder 反彈】Rank=${rank} 護盾將子彈依 H = I - 2nnᵀ 反彈！`, '#f43f5e');

  return {
    vx: outVx,
    vz: outVz,
    normal: { x: nx, z: nz }
  };
}

export function applySkillToBossCrystals(scene, player, yaw) {
  if (bossState.stage !== 1) return false;

  const forwardX = -Math.sin(yaw);
  const forwardZ = -Math.cos(yaw);
  let hitAny = false;

  for (let i = 0; i < basisCrystals.length; i++) {
    const c = basisCrystals[i];
    if (!c.alive) continue;
    const dx = c.anchorPos.x - player.position.x;
    const dz = c.anchorPos.z - player.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist <= 18) {
      const dot = dist > 0.01 ? (dx * forwardX + dz * forwardZ) / dist : 1;
      if (dot > 0.25 || dist <= 4.8) {
        playHitSound(true);
        spawnImpactFlash(scene, c.anchorPos, 4.5, c.color, false);
        destroyCrystal(scene, c);
        hitAny = true;
      }
    }
  }

  return hitAny;
}

// ==========================================
// 1.8 Boss 變換場地吼叫特效 ＋ 7 秒反應緩衝期
// ==========================================
function spawnArenaShiftRoarVfx(scene, origin, primaryColor = 0xe879f9, secondaryColor = 0x38bdf8) {
  if (!scene || !origin) return;
  const groundY = lastPlayerRef ? lastPlayerRef.position.y : origin.y;

  const ringConfigs = [
    { color: primaryColor, maxRadius: 42, speed: 38, opacity: 0.92 },
    { color: 0x9333ea, maxRadius: 56, speed: 46, opacity: 0.78 },
    { color: secondaryColor, maxRadius: 30, speed: 26, opacity: 0.85 }
  ];
  ringConfigs.forEach((cfg) => {
    const geo = new THREE.RingGeometry(0.6, 1.85, 56);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: cfg.opacity,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.set(origin.x, groundY + 0.25, origin.z);
    scene.add(mesh);
    activeBursts.push({ mesh, geo, mat, radius: 1, maxRadius: cfg.maxRadius, speed: cfg.speed });
  });

  const pillarGeo = new THREE.CylinderGeometry(2.6, 4.2, 28, 32, 1, true);
  const pillarMat = new THREE.MeshBasicMaterial({
    color: primaryColor,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const pillarMesh = new THREE.Mesh(pillarGeo, pillarMat);
  pillarMesh.userData.keepInStage2 = true;
  pillarMesh.position.set(origin.x, groundY + 14, origin.z);
  scene.add(pillarMesh);
  activeSlamPillars.push({
    mesh: pillarMesh,
    geo: pillarGeo,
    mat: pillarMat,
    life: 0.95,
    maxLife: 0.95,
    expandRate: 2.8
  });

  for (let i = 0; i < 20; i++) {
    const angle = (i / 20) * Math.PI * 2 + Math.random() * 0.2;
    const speed = 10 + Math.random() * 14;
    const geo = new THREE.OctahedronGeometry(0.38, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? primaryColor : secondaryColor,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.set(origin.x, groundY + 2.2 + Math.random() * 2.0, origin.z);
    scene.add(mesh);

    activeDebris.push({
      mesh,
      geo,
      mat,
      vx: Math.cos(angle) * speed,
      vy: 4 + Math.random() * 6,
      vz: Math.sin(angle) * speed,
      rx: (Math.random() - 0.5) * 8,
      ry: (Math.random() - 0.5) * 8,
      gravity: 14,
      groundY,
      bounced: false,
      life: 1.1,
      maxLife: 1.1
    });
  }

  if (flashOverlayEl) {
    flashOverlayEl.style.background = 'rgba(168, 85, 247, 0.28)';
    flashOverlayEl.style.opacity = '1';
    setTimeout(() => {
      if (flashOverlayEl) flashOverlayEl.style.opacity = '0';
    }, 240);
  }
}

function triggerBossArenaRoar(scene, origin, graceSeconds = ARENA_SHIFT_GRACE_SECONDS) {
  bossState.reactionGraceTimer = graceSeconds;
  playPhase2Sound();
  playBossRoarAnimation(lastBossRef);
  clearBossTelegraphs(scene);
  if (scene && origin) {
    spawnArenaShiftRoarVfx(scene, origin);
  }
}

function applyStage2Challenge(index, isEmergencyShift = false, triggerRoar = false, sceneRef = null) {
  const challenge = STAGE2_BOSS_CHALLENGES[index % STAGE2_BOSS_CHALLENGES.length];
  bossState.stage2ChallengeIdx = index % STAGE2_BOSS_CHALLENGES.length;
  bossState.stage2WarpTimer = 0;
  bossState.stage2CalibratedBurstDmg = 0;
  bossState.wasCalibrated = false;
  bossState.currentHintText = `${challenge.label}｜${challenge.hint}`;

  resetPlayerMatrixB();
  setMapMatrix(challenge.matrix, challenge.label);

  if (triggerRoar) {
    const origin = lastBossRef ? lastBossRef.position : { x: 0, y: 0, z: 0 };
    triggerBossArenaRoar(sceneRef, origin, ARENA_SHIFT_GRACE_SECONDS);
  }

  const prefix = isEmergencyShift ? '【紫線重構】Boss 咆哮切換空間：' : '【紫線扭曲】';
  showBossWarning(
    `${prefix}${challenge.label}（反應緩衝 ${ARENA_SHIFT_GRACE_SECONDS.toFixed(0)}s：${challenge.hint}）`,
    '#e879f9'
  );
  updateMathHud();
}

function advanceStage2BossChallenge(isEmergencyShift = false, sceneRef = null) {
  if (bossState.stage !== 2) return;
  const nextIdx = (bossState.stage2ChallengeIdx + 1) % STAGE2_BOSS_CHALLENGES.length;
  applyStage2Challenge(nextIdx, isEmergencyShift, true, sceneRef);
}

// ==========================================
// Stage 2 張力強化：空間崩解倒數 / 虛空裂隙懲罰 / 瀕死狂怒
// （僅節奏與演出，不更動任何矩陣、校準判定或 HUD 數學定義）
// ==========================================
function getStage2WarpInterval() {
  return bossState.stage2Frenzy ? STAGE2_FRENZY_REWARP_INTERVAL : STAGE2_REWARP_INTERVAL;
}

export function isBossStage2Frenzy() {
  return bossState.stage === 2 && bossState.stage2Frenzy;
}

function setStage2TensionOpacity(value) {
  if (!stage2TensionOverlayEl) return;
  const v = Math.round(Math.max(0, Math.min(1, value)) * 100) / 100;
  if (v === stage2TensionLastOpacity) return;
  stage2TensionLastOpacity = v;
  stage2TensionOverlayEl.style.opacity = String(v);
}

function triggerStage2Frenzy(scene, bossModel) {
  if (bossState.stage2Frenzy || bossState.stage !== 2) return;
  bossState.stage2Frenzy = true;
  // 防止間隔縮短後立即觸發變換：至少保留完整的倒數窗口
  bossState.stage2WarpTimer = Math.min(
    bossState.stage2WarpTimer,
    STAGE2_FRENZY_REWARP_INTERVAL - STAGE2_COUNTDOWN_WARN - 1.0
  );
  bossState.stage2LastTickSec = -1;

  if (bossNameEl) {
    bossNameEl.textContent = '矩陣巨岩領主 — STAGE II【瀕死狂怒・虛空崩壞】';
    bossNameEl.style.color = '#fda4af';
    bossNameEl.classList.add('er-frenzy-name');
  }
  if (bossHpFillEl) {
    bossHpFillEl.style.background = 'linear-gradient(180deg, #f43f5e 0%, #a21caf 50%, #3b0764 100%)';
    bossHpFillEl.classList.add('er-frenzy-pulse');
  }

  playBossRoarSound();
  playExplosionSound();
  window.triggerCameraShake?.(0.7, 0.8);
  if (scene && bossModel) {
    spawnArenaShiftRoarVfx(scene, bossModel.position, 0xf43f5e, 0xe879f9);
  }
  showBossWarning(
    '☠【瀕死狂怒】矩陣巨岩領主陷入暴走！攻勢加速，紫線變換間隔縮短為 12 秒！',
    '#fb7185'
  );
}

function disposeStage2Collapse(scene) {
  if (!stage2Collapse) return;
  const c = stage2Collapse;
  if (scene && c.group) scene.remove(c.group);
  c.geos.forEach((g) => g.dispose());
  c.mats.forEach((m) => m.dispose());
  stage2Collapse = null;
}

function startStage2Collapse(scene, player) {
  if (!scene || !player) {
    advanceStage2BossChallenge(true, scene);
    return;
  }
  disposeStage2Collapse(scene);
  bossState.stage2CollapsePending = true;

  const floorY = isStage2MapActive() ? getStage2FloorY() : player.position.y;
  const group = new THREE.Group();
  group.userData.keepInStage2 = true;
  group.position.set(player.position.x, floorY + 0.3, player.position.z);

  const ringGeo = new THREE.RingGeometry(STAGE2_COLLAPSE_RADIUS - 0.45, STAGE2_COLLAPSE_RADIUS, 64);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xf472b6,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  group.add(ring);

  const fillGeo = new THREE.CircleGeometry(STAGE2_COLLAPSE_RADIUS, 48);
  fillGeo.rotateX(-Math.PI / 2);
  const fillMat = new THREE.MeshBasicMaterial({
    color: 0xa21caf,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const fill = new THREE.Mesh(fillGeo, fillMat);
  fill.position.y = -0.02;
  fill.scale.setScalar(0.05);
  group.add(fill);

  // 從天而降的虛空裂隙光柱
  const beamGeo = new THREE.CylinderGeometry(0.35, STAGE2_COLLAPSE_RADIUS * 0.55, 40, 24, 1, true);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.y = 20;
  group.add(beam);

  scene.add(group);
  stage2Collapse = {
    group,
    ring,
    fill,
    beam,
    geos: [ringGeo, fillGeo, beamGeo],
    mats: [ringMat, fillMat, beamMat],
    timer: STAGE2_COLLAPSE_DELAY
  };

  playStage2CountdownTick(1);
  window.triggerCameraShake?.(0.35, 0.3);
  showBossWarning('💥【空間崩解】未能完成基底對齊！虛空裂隙已鎖定你的位置——立即翻滾閃避！', '#f472b6');
}

function updateStage2Collapse(scene, player, dt, elapsed, isInvincible) {
  if (!stage2Collapse) return;
  const c = stage2Collapse;
  c.timer -= dt;
  const p = Math.min(1, Math.max(0, 1 - c.timer / STAGE2_COLLAPSE_DELAY));

  c.fill.scale.setScalar(0.05 + 0.95 * p);
  c.fill.material.opacity = 0.28 + p * 0.4;
  c.ring.rotation.y += (2 + p * 8) * dt;
  c.ring.material.opacity = 0.65 + Math.sin(elapsed * (14 + p * 20)) * 0.3;
  c.beam.material.opacity = p * 0.45;
  c.beam.scale.set(0.4 + p * 0.6, 1, 0.4 + p * 0.6);

  if (c.timer > 0) return;

  const origin = { x: c.group.position.x, y: c.group.position.y, z: c.group.position.z };
  const dist = player ? Math.hypot(player.position.x - origin.x, player.position.z - origin.z) : Infinity;
  const rolling = Boolean(isInvincible || player?.userData?.isInvincible || player?.userData?.isRolling);

  disposeStage2Collapse(scene);
  bossState.stage2CollapsePending = false;

  playExplosionSound();
  window.triggerCameraShake?.(0.6, 0.45);
  spawnImpactFlash(scene, origin, STAGE2_COLLAPSE_RADIUS * 1.6, 0xe879f9, false);
  spawnImpactFlash(scene, origin, STAGE2_COLLAPSE_RADIUS, 0xffffff, false);

  if (dist <= STAGE2_COLLAPSE_RADIUS) {
    damagePlayer(STAGE2_COLLAPSE_DAMAGE, rolling);
  }

  // 崩解後 Boss 咆哮重構空間（沿用原本的紫線輪替與反應緩衝流程）
  advanceStage2BossChallenge(true, scene);
}

// ==========================================
// 1.9 Stage 3｜特徵向量・最後一擊（純線性代數無護罩版）
// ==========================================
function buildStage3DomainAndCore(scene, bossPos, floorY) {
  disposeStage3Visuals(scene);

  stage3DomainGroup = new THREE.Group();
  stage3DomainGroup.userData.keepInStage2 = true;
  stage3DomainGroup.position.set(bossPos.x, floorY + 0.14, bossPos.z);

  const fillGeo = new THREE.CircleGeometry(STAGE3_FLAME_RADIUS, 64);
  fillGeo.rotateX(-Math.PI / 2);
  const fillMat = new THREE.MeshBasicMaterial({
    color: 0xdc2626,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3DomainGroup.add(new THREE.Mesh(fillGeo, fillMat));

  const borderGeo = new THREE.RingGeometry(STAGE3_FLAME_RADIUS - 0.55, STAGE3_FLAME_RADIUS + 0.15, 64);
  borderGeo.rotateX(-Math.PI / 2);
  const borderMat = new THREE.MeshBasicMaterial({
    color: 0xff5500,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3FlameRing = new THREE.Mesh(borderGeo, borderMat);
  stage3FlameRing.position.y = 0.04;
  stage3DomainGroup.add(stage3FlameRing);

  const innerHazardGeo = new THREE.RingGeometry(STAGE3_FLAME_RADIUS * 0.52 - 0.2, STAGE3_FLAME_RADIUS * 0.52, 48);
  innerHazardGeo.rotateX(-Math.PI / 2);
  const innerHazardMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3DomainGroup.add(new THREE.Mesh(innerHazardGeo, innerHazardMat));

  const fCount = 120;
  const fPos = new Float32Array(fCount * 3);
  stage3FlameParticleData = [];
  for (let i = 0; i < fCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 4.5 + Math.random() * (STAGE3_FLAME_RADIUS - 4.5);
    const y = Math.random() * 4.5;
    fPos[i * 3] = Math.cos(a) * r;
    fPos[i * 3 + 1] = y;
    fPos[i * 3 + 2] = Math.sin(a) * r;
    stage3FlameParticleData.push({
      angle: a,
      radius: r,
      speedY: 1.6 + Math.random() * 2.4,
      maxH: 3.5 + Math.random() * 3.0
    });
  }
  const fGeo = new THREE.BufferGeometry();
  fGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
  const fMat = new THREE.PointsMaterial({
    color: 0xff6b00,
    size: 0.72,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  stage3FlameParticles = new THREE.Points(fGeo, fMat);
  stage3DomainGroup.add(stage3FlameParticles);
  scene.add(stage3DomainGroup);

  stage3CoreGroup = new THREE.Group();
  stage3CoreGroup.userData.keepInStage2 = true;
  stage3CoreGroup.position.set(bossPos.x, floorY, bossPos.z);

  stage3CoreSphere = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.35, 2),
    new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.92
    })
  );
  stage3CoreSphere.position.y = 2.7;
  stage3CoreGroup.add(stage3CoreSphere);

  const coreHalo = new THREE.Mesh(
    new THREE.SphereGeometry(2.15, 24, 24),
    new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  coreHalo.position.y = 2.7;
  stage3CoreGroup.add(coreHalo);

  scene.add(stage3CoreGroup);

  stage3ChargeVisualGroup = new THREE.Group();
  stage3ChargeVisualGroup.userData.keepInStage2 = true;
  stage3ChargeVisualGroup.visible = false;

  // 1) 地面雙層古銅金／青藍法陣外環 + 六芒內環
  const chRingGeo = new THREE.RingGeometry(2.1, 2.55, 64);
  chRingGeo.rotateX(-Math.PI / 2);
  const chRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3ChargeRingMesh = new THREE.Mesh(chRingGeo, chRingMat);
  stage3ChargeRingMesh.position.y = 0.25;
  stage3ChargeVisualGroup.add(stage3ChargeRingMesh);

  const innerSigilGeo = new THREE.RingGeometry(1.35, 1.55, 6);
  innerSigilGeo.rotateX(-Math.PI / 2);
  const innerSigilMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3ChargeInnerSigil = new THREE.Mesh(innerSigilGeo, innerSigilMat);
  stage3ChargeInnerSigil.position.y = 0.28;
  stage3ChargeVisualGroup.add(stage3ChargeInnerSigil);

  // 2) 環繞懸浮角色的雙軸立體旋轉陀螺儀光環（隨蓄力加速旋轉並由青轉金）
  const gyro1Mat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  stage3ChargeGyro1 = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.065, 10, 56), gyro1Mat);
  stage3ChargeGyro1.position.y = 2.6;
  stage3ChargeGyro1.rotation.x = Math.PI / 3;
  stage3ChargeVisualGroup.add(stage3ChargeGyro1);

  const gyro2Mat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  stage3ChargeGyro2 = new THREE.Mesh(new THREE.TorusGeometry(2.75, 0.055, 10, 56), gyro2Mat);
  stage3ChargeGyro2.position.y = 2.6;
  stage3ChargeGyro2.rotation.x = -Math.PI / 2.8;
  stage3ChargeGyro2.rotation.y = Math.PI / 4;
  stage3ChargeVisualGroup.add(stage3ChargeGyro2);

  // 3) 角色周身升空聚能光柱
  const auraPillarGeo = new THREE.CylinderGeometry(0.65, 1.85, 6.2, 24, 1, true);
  const auraPillarMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3ChargeAuraPillar = new THREE.Mesh(auraPillarGeo, auraPillarMat);
  stage3ChargeAuraPillar.position.y = 3.1;
  stage3ChargeVisualGroup.add(stage3ChargeAuraPillar);

  // 4) 螺旋上升聚能粒子（36 顆）
  const cpCount = 36;
  const cpPos = new Float32Array(cpCount * 3);
  stage3ChargeParticleData = [];
  for (let i = 0; i < cpCount; i++) {
    const a = (i / cpCount) * Math.PI * 2;
    const r = 1.2 + Math.random() * 2.2;
    const py = Math.random() * 5.0;
    cpPos[i * 3] = Math.cos(a) * r;
    cpPos[i * 3 + 1] = py;
    cpPos[i * 3 + 2] = Math.sin(a) * r;
    stage3ChargeParticleData.push({ angle: a, radius: r, speedY: 2.4 + Math.random() * 2.6, swirl: 2.2 + Math.random() * 2.0 });
  }
  const cpGeo = new THREE.BufferGeometry();
  cpGeo.setAttribute('position', new THREE.BufferAttribute(cpPos, 3));
  const cpMat = new THREE.PointsMaterial({
    color: 0xfde047,
    size: 0.42,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  stage3ChargeParticles = new THREE.Points(cpGeo, cpMat);
  stage3ChargeVisualGroup.add(stage3ChargeParticles);

  // 5) 瞄準引導光線
  const aimLen = 46;
  const aimGeo = new THREE.PlaneGeometry(0.24, aimLen);
  aimGeo.rotateX(-Math.PI / 2);
  aimGeo.translate(0, 0, -aimLen * 0.5);
  const aimMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  stage3ChargeAimLine = new THREE.Mesh(aimGeo, aimMat);
  stage3ChargeAimLine.position.y = 0.45;
  stage3ChargeVisualGroup.add(stage3ChargeAimLine);

  scene.add(stage3ChargeVisualGroup);
}

function disposeStage3Visuals(scene) {
  const disposeGroup = (grp) => {
    if (!grp) return;
    if (scene) scene.remove(grp);
    grp.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) {
        if (Array.isArray(node.material)) node.material.forEach((m) => m.dispose());
        else node.material.dispose();
      }
    });
  };
  disposeGroup(stage3DomainGroup);
  disposeGroup(stage3CoreGroup);
  disposeGroup(stage3ChargeVisualGroup);
  stage3DomainGroup = null;
  stage3FlameRing = null;
  stage3FlameParticles = null;
  stage3CoreGroup = null;
  stage3CoreSphere = null;
  stage3ChargeVisualGroup = null;
  stage3ChargeRingMesh = null;
  stage3ChargeInnerSigil = null;
  stage3ChargeGyro1 = null;
  stage3ChargeGyro2 = null;
  stage3ChargeAuraPillar = null;
  stage3ChargeParticles = null;
  stage3ChargeParticleData = [];
  stage3ChargeAimLine = null;
  stopStage3ChargeSound();
}

function enterStage3(scene, player, bossModel) {
  if (bossState.stage === 3 && bossState.stage3Initialized) return;

  bossState.stage = 3;
  bossState.phase = 3;
  bossState.stage3Initialized = true;
  bossState.hp = Math.min(bossState.hp, STAGE3_HP_THRESHOLD);
  bossState.reactionGraceTimer = 0;
  bossState.stage3ChargeTime = 0;
  bossState.stage3HoldingF = false;
  bossState.stage3RequireReleaseF = false;
  bossState.stage3LastTestDeflectionDeg = null;
  bossState.stage3Attempts = 0;

  for (let i = 0; i < basisCrystals.length; i++) {
    basisCrystals[i].alive = false;
    basisCrystals[i].altarGroup.visible = false;
    basisCrystals[i].beam.visible = false;
  }
  if (shieldGroup) shieldGroup.visible = false;
  clearBossTelegraphs(scene);
  setBossPurpleAuraActive(true);

  if (!isStage2MapActive()) {
    const keepObjs = [player, bossModel];
    if (purpleAuraGroup) keepObjs.push(purpleAuraGroup);
    initStage2Map(scene, { x: bossModel.position.x, y: player.position.y, z: bossModel.position.z }, {
      floorSize: 1600,
      fadeRadius: 680,
      hideWorld: true,
      keepObjects: keepObjs
    });
  }

  enterStage3MapMode(STAGE3_MATRIX_A, '最終特徵矩陣 A = [[1,2],[2,1]]', 1.8);

  const floorY = getStage2FloorY();
  bossModel.position.y = Math.max(bossModel.position.y, floorY);

  buildStage3DomainAndCore(scene, bossModel.position, floorY);

  playPhase2Sound();
  setBgmState('boss_p2');
  playBossRoarAnimation(bossModel);
  spawnArenaShiftRoarVfx(scene, bossModel.position, 0xff5500, 0xfbbf24);

  const dx = player.position.x - bossModel.position.x;
  const dz = player.position.z - bossModel.position.z;
  const dist = Math.hypot(dx, dz);
  bossState.stage3PushbackStartDist = dist;
  if (dist > 0.05) {
    bossState.stage3PushbackDirX = dx / dist;
    bossState.stage3PushbackDirZ = dz / dist;
  } else {
    bossState.stage3PushbackDirX = 1;
    bossState.stage3PushbackDirZ = 0;
  }
  bossState.stage3PushbackTimer = bossState.stage3PushbackDuration;

  if (bossNameEl) {
    bossNameEl.textContent = '矩陣巨岩領主 — STAGE III【最終蓄力・Eigenvector: The Final Direction】';
    bossNameEl.style.color = '#fde047';
  }
  if (bossHpFillEl) {
    bossHpFillEl.style.background = 'linear-gradient(180deg, #facc15 0%, #ea580c 50%, #7c2d12 100%)';
    bossHpFillEl.classList.remove('er-frenzy-pulse');
  }
  if (bossNameEl) bossNameEl.classList.remove('er-frenzy-name');
  bossState.stage2CollapsePending = false;
  if (stage2Collapse) disposeStage2Collapse(scene);
  setStage2TensionOpacity(0);
  if (stage3ChargeBoxEl) {
    stage3ChargeBoxEl.style.display = 'block';
  }

  showBossWarning('🔥【最終階段】藍線消失！左鍵測試彈道偏轉，找出滿足 A·v = λ·v (λ > 0) 的方向後【長按 F 蓄力 3 秒】！', '#fde047');
  updateHpUi();
  updateMathHud();
}

// ==========================================
// Stage 3：方向測試雙軌射線（原始方向 v 與 變換後方向 A·v）
// ==========================================
function spawnBeamSegment(scene, startPos, dirX, dirZ, length, width, color, opacity, life = 2.0) {
  const geo = new THREE.PlaneGeometry(width, length);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, -length * 0.5);

  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.keepInStage2 = true;
  mesh.position.set(startPos.x, startPos.y, startPos.z);
  mesh.rotation.y = Math.atan2(-dirX, -dirZ);
  scene.add(mesh);

  activeTestTraces.push({ mesh, geo, mat, life, maxLife: life, baseOpacity: opacity });
}

export function spawnStage3TestTraces(scene, originPos, rawDirXZ, transformedDirXZ) {
  if (!scene || bossState.stage !== 3 || bossState.isDead || bossState.stage3Dying) return;

  const rLen = Math.hypot(rawDirXZ.x, rawDirXZ.z) || 1;
  const rx = rawDirXZ.x / rLen;
  const rz = rawDirXZ.z / rLen;

  const tLen = Math.hypot(transformedDirXZ.x, transformedDirXZ.z) || 1;
  const tx = transformedDirXZ.x / tLen;
  const tz = transformedDirXZ.z / tLen;

  const dot = Math.max(-1, Math.min(1, rx * tx + rz * tz));
  const deflectionDeg = Math.acos(dot) * (180 / Math.PI);
  bossState.stage3LastTestDeflectionDeg = deflectionDeg;

  const y = getStage2FloorY() + 0.6;
  const start = { x: originPos.x, y, z: originPos.z };

  spawnBeamSegment(scene, start, rx, rz, 44, 0.16, 0x38bdf8, 0.55, 2.2);

  const isPosEigen = deflectionDeg <= STAGE3_MAX_DEFLECTION_DEG;
  const isNegEigen = deflectionDeg >= 180 - STAGE3_MAX_DEFLECTION_DEG;
  const traceColor = isPosEigen ? 0x4ade80 : (isNegEigen ? 0xc084fc : 0xf43f5e);
  const traceWidth = isPosEigen ? 0.34 : (isNegEigen ? 0.30 : 0.24);

  spawnBeamSegment(scene, start, tx, tz, 44, traceWidth, traceColor, 0.9, 2.2);

  updateMathHud();
}

// ==========================================
// Stage 3：最終一擊專屬 3D 立體貫穿光束 + 軌道衝擊環 + 沖天金柱 + 星爆碎片
// ==========================================
function spawnFinalEigenvectorStrikeVfx(scene, origin, bossPos, wx, wz, pierceLen) {
  if (!scene) return;
  const yawAngle = Math.atan2(-wx, -wz);
  const floorY = getStage2FloorY();

  // 1) 3D 立體貫穿能量砲（白熾內核圓柱 + 金青外層護套圓柱）
  const beamLayers = [
    { radius: 0.52, color: 0xffffff, opacity: 1.0, life: 2.1 },
    { radius: 1.25, color: 0xfde047, opacity: 0.88, life: 2.4 },
    { radius: 2.15, color: 0x38bdf8, opacity: 0.42, life: 2.6 }
  ];
  beamLayers.forEach((layer) => {
    const geo = new THREE.CylinderGeometry(layer.radius, layer.radius, pierceLen, 20, 1, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, -pierceLen * 0.5);
    const mat = new THREE.MeshBasicMaterial({
      color: layer.color,
      transparent: true,
      opacity: layer.opacity,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.set(origin.x, origin.y, origin.z);
    mesh.rotation.y = yawAngle;
    scene.add(mesh);
    activeTestTraces.push({ mesh, geo, mat, life: layer.life, maxLife: layer.life, baseOpacity: layer.opacity });
  });

  // 2) 沿特徵向量軸線排列的 7 道立體軌道衝擊環（垂直於光束軸線）
  const ringCount = 7;
  for (let i = 0; i < ringCount; i++) {
    const dist = 3.5 + (i / (ringCount - 1)) * Math.min(pierceLen * 0.72, 46);
    const rInner = 1.4 + i * 0.32;
    const rOuter = rInner + 0.55;
    const geo = new THREE.RingGeometry(rInner, rOuter, 40);
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? 0xfde047 : 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.set(origin.x + wx * dist, origin.y, origin.z + wz * dist);
    mesh.rotation.y = yawAngle;
    scene.add(mesh);
    activeTestTraces.push({ mesh, geo, mat, life: 1.85, maxLife: 1.85, baseOpacity: 0.92 });
  }

  // 3) Boss 核心沖天審判金柱（高度 68m 直衝天際）
  const pillarConfigs = [
    { rTop: 2.2, rBot: 3.4, color: 0xffffff, opacity: 0.82, life: 2.1, expand: 1.4 },
    { rTop: 4.5, rBot: 6.2, color: 0xfde047, opacity: 0.58, life: 2.5, expand: 2.4 },
    { rTop: 6.8, rBot: 8.5, color: 0x38bdf8, opacity: 0.35, life: 2.7, expand: 3.0 }
  ];
  pillarConfigs.forEach((pCfg) => {
    const pGeo = new THREE.CylinderGeometry(pCfg.rTop, pCfg.rBot, 68, 32, 1, true);
    const pMat = new THREE.MeshBasicMaterial({
      color: pCfg.color,
      transparent: true,
      opacity: pCfg.opacity,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.userData.keepInStage2 = true;
    pMesh.position.set(bossPos.x, floorY + 34, bossPos.z);
    scene.add(pMesh);
    activeSlamPillars.push({
      mesh: pMesh,
      geo: pGeo,
      mat: pMat,
      life: pCfg.life,
      maxLife: pCfg.life,
      expandRate: pCfg.expand
    });
  });

  // 4) 核心 36 枚金青立體星爆碎片向四周噴射
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2 + Math.random() * 0.25;
    const spd = 12 + Math.random() * 22;
    const geo = new THREE.OctahedronGeometry(0.35 + Math.random() * 0.35, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? 0xfde047 : 0x38bdf8),
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.set(bossPos.x, floorY + 2.6 + Math.random() * 2.5, bossPos.z);
    scene.add(mesh);
    activeDebris.push({
      mesh,
      geo,
      mat,
      vx: Math.cos(a) * spd,
      vy: 8 + Math.random() * 14,
      vz: Math.sin(a) * spd,
      rx: (Math.random() - 0.5) * 14,
      ry: (Math.random() - 0.5) * 14,
      gravity: 18,
      groundY: floorY + 0.3,
      bounced: false,
      life: 1.5 + Math.random() * 0.6,
      maxLife: 2.1
    });
  }
}

// ==========================================
// Stage 3：Eigenvector Strike 最後一擊發射與純數學判定
// ==========================================
export function fireEigenvectorStrike(scene, player, bossModel, explicitAimDirXZ = null) {
  if (!scene || !player || !bossModel || bossState.stage !== 3 || bossState.isDead || bossState.stage3Dying) {
    return false;
  }

  bossState.stage3Attempts += 1;

  const aim = getCurrentPlayerAimXZ(player, explicitAimDirXZ);
  const vx = aim.x;
  const vz = aim.z;

  const A = STAGE3_MATRIX_A;
  const rawWx = A[0] * vx + A[1] * vz;
  const rawWz = A[2] * vx + A[3] * vz;
  const wLen = Math.hypot(rawWx, rawWz) || 1;
  const wx = rawWx / wLen;
  const wz = rawWz / wLen;

  const colDot = Math.max(-1, Math.min(1, vx * wx + vz * wz));
  const deflectionDeg = Math.acos(colDot) * (180 / Math.PI);
  const isPosEigenvector = deflectionDeg <= STAGE3_MAX_DEFLECTION_DEG;
  const isNegEigenvector = deflectionDeg >= 180 - STAGE3_MAX_DEFLECTION_DEG;

  const dx = bossModel.position.x - player.position.x;
  const dz = bossModel.position.z - player.position.z;
  const forwardProj = dx * wx + dz * wz;
  const perpDist = Math.hypot(dx - forwardProj * wx, dz - forwardProj * wz);
  const hitBossCore = forwardProj > 0 && perpDist <= 3.6;

  const y = getStage2FloorY() + 1.8;
  const origin = { x: player.position.x, y, z: player.position.z };

  spawnBeamSegment(scene, { x: origin.x, y: y - 0.8, z: origin.z }, vx, vz, 55, 0.25, 0x38bdf8, 0.55, 1.8);

  if (isNegEigenvector) {
    playEigenvectorStrikeSound('fail');
    spawnBeamSegment(scene, origin, wx, wz, 65, 1.15, 0xc084fc, 0.95, 1.4);
    spawnImpactFlash(scene, { x: origin.x, y: getStage2FloorY(), z: origin.z }, 5.5, 0xc084fc, false);
    showBossWarning(
      '⚠️ 方向共線，但特徵值 λ = -1 < 0 導致攻擊 180° 反向倒飛！請尋找特徵值 λ > 0 的特徵向量方向！',
      '#e879f9'
    );
    return false;
  }

  if (!isPosEigenvector) {
    playEigenvectorStrikeSound('fail');
    spawnBeamSegment(scene, origin, wx, wz, 65, 0.95, 0xf43f5e, 0.92, 1.2);
    spawnImpactFlash(scene, { x: origin.x, y: getStage2FloorY(), z: origin.z }, 5.0, 0xf43f5e, false);
    showBossWarning(
      `❌ 攻擊發生偏轉（夾角 ${deflectionDeg.toFixed(1)}°），並非特徵向量！請重新用左鍵普通射擊測試。`,
      '#f87171'
    );
    return false;
  }

  if (!hitBossCore) {
    playEigenvectorStrikeSound('fail');
    spawnBeamSegment(scene, origin, wx, wz, 75, 1.1, 0x38bdf8, 0.95, 1.2);
    showBossWarning(
      '⚠️ 方向為正向特徵向量 (λ = 3 > 0)，但射線未命中 Boss 核心！請調整站位對準 Boss 發射。',
      '#38bdf8'
    );
    return false;
  }

  playEigenvectorStrikeSound('success');
  playExplosionSound();
  playPhase2Sound();
  window.triggerCameraShake?.(0.85, 0.85);
  window.triggerHitMarker?.('crit');
  window.spawnDamageNumber?.(bossModel.position, 'λ = 3 貫穿!', 'crit');
  if (window.__MATRIX_RUN_STATS__) window.__MATRIX_RUN_STATS__.totalDamage += Math.round(bossState.hp);

  const pierceLen = forwardProj + 42;
  spawnBeamSegment(scene, origin, wx, wz, pierceLen, 2.4, 0xfde047, 0.98, 2.4);
  spawnBeamSegment(scene, origin, wx, wz, pierceLen, 1.0, 0xffffff, 1.0, 2.2);
  spawnBeamSegment(scene, origin, wx, wz, pierceLen, 3.8, 0x38bdf8, 0.55, 2.5);
  spawnFinalEigenvectorStrikeVfx(scene, origin, bossModel.position, wx, wz, pierceLen);

  if (flashOverlayEl) {
    flashOverlayEl.style.background = 'rgba(253, 224, 71, 0.45)';
    flashOverlayEl.style.opacity = '1';
    setTimeout(() => {
      if (flashOverlayEl) flashOverlayEl.style.opacity = '0';
    }, 320);
  }

  bossState.recentDamage += bossState.hp;
  bossState.recentDamageTimer = 2.4;
  bossState.stage3Dying = true;
  bossState.stage3DeathTimer = 2.4;
  bossState.hp = 0;
  setBgmState('victory');
  updateHpUi();

  spawnGroundSlamVfx(scene, bossModel.position, 26, 0xfde047, true);
  spawnArenaShiftRoarVfx(scene, bossModel.position, 0xfde047, 0x38bdf8);
  showBossWarning('⚡【EIGENVECTOR STRIKE 命中核心】A·v = 3v 正向貫穿成功！矩陣巨岩領主正在崩解！', '#dfc17d');

  if (stage3ChargeBoxEl) {
    stage3ChargeBoxEl.style.display = 'none';
  }
  return true;
}

// ==========================================
// 2. 第二階段氣場
// ==========================================
function createEmberTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0.0, 'rgba(243, 232, 255, 1.0)');
  grad.addColorStop(0.35, 'rgba(168, 85, 247, 0.85)');
  grad.addColorStop(0.7, 'rgba(88, 28, 135, 0.3)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

export function attachBossPurpleAura(bossModel) {
  auraUniforms.length = 0;
  const patchedMaterials = new Set();

  bossModel.traverse((child) => {
    if (child.isMesh && child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat || patchedMaterials.has(mat)) return;
        patchedMaterials.add(mat);

        const uniformRef = {
          uAuraStrength: { value: 0.0 },
          uAuraColor: { value: new THREE.Color(0x9333ea) }
        };
        auraUniforms.push(uniformRef);

        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uAuraStrength = uniformRef.uAuraStrength;
          shader.uniforms.uAuraColor = uniformRef.uAuraColor;

          if (
            shader.fragmentShader.includes('vViewPosition') &&
            shader.fragmentShader.includes('vNormal') &&
            shader.fragmentShader.includes('#include <dithering_fragment>')
          ) {
            shader.fragmentShader =
              `
              uniform float uAuraStrength;
              uniform vec3 uAuraColor;
              ` +
              shader.fragmentShader.replace(
                '#include <dithering_fragment>',
                `
                vec3 rimViewDir = normalize(vViewPosition);
                vec3 rimNormal = normalize(vNormal);
                float fresnelRim = pow(1.0 - clamp(abs(dot(rimNormal, rimViewDir)), 0.0, 1.0), 3.2);
                gl_FragColor.rgb += uAuraColor * fresnelRim * uAuraStrength * 1.65;
                #include <dithering_fragment>
                `
              );
          }
        };
        mat.customProgramCacheKey = () => 'boss-fresnel-aura-v1';
        mat.needsUpdate = true;
      });
    }
  });

  purpleAuraGroup = new THREE.Group();
  purpleAuraGroup.userData.keepInStage2 = true;
  purpleAuraGroup.visible = false;

  purpleLight = new THREE.PointLight(0x7e22ce, 2.4, 18);
  purpleLight.position.set(0, 2.8, -0.8);
  purpleAuraGroup.add(purpleLight);

  const outerGeo = new THREE.RingGeometry(2.8, 2.95, 64);
  outerGeo.rotateX(-Math.PI / 2);
  const outerMat = new THREE.MeshBasicMaterial({
    color: 0xa855f7,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  sigilOuter = new THREE.Mesh(outerGeo, outerMat);
  sigilOuter.position.y = 0.08;
  purpleAuraGroup.add(sigilOuter);

  const innerGeo = new THREE.RingGeometry(1.9, 2.0, 6);
  innerGeo.rotateX(-Math.PI / 2);
  const innerMat = new THREE.MeshBasicMaterial({
    color: 0xc084fc,
    transparent: true,
    opacity: 0.38,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  sigilInner = new THREE.Mesh(innerGeo, innerMat);
  sigilInner.position.y = 0.09;
  purpleAuraGroup.add(sigilInner);

  const count = 65;
  const positions = new Float32Array(count * 3);
  emberData = [];

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = 0.7 + Math.random() * 2.1;
    const y = Math.random() * 4.5;
    positions[i * 3] = Math.cos(angle) * radius;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(angle) * radius;

    emberData.push({
      angle,
      radius,
      speedY: 1.1 + Math.random() * 1.4,
      swirlSpeed: (Math.random() - 0.5) * 1.8,
      maxH: 3.8 + Math.random() * 1.6
    });
  }

  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const pMat = new THREE.PointsMaterial({
    size: 0.48,
    map: createEmberTexture(),
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  emberPoints = new THREE.Points(pGeo, pMat);
  purpleAuraGroup.add(emberPoints);

  return purpleAuraGroup;
}

export function setBossPurpleAuraActive(active) {
  if (purpleAuraGroup) {
    purpleAuraGroup.visible = active;
  }
  auraUniforms.forEach((u) => {
    u.uAuraStrength.value = active ? 1.0 : 0.0;
  });
}

export function triggerPhase2Burst(scene, origin, keepObjects = []) {
  for (let i = 0; i < basisCrystals.length; i++) {
    const c = basisCrystals[i];
    c.alive = false;
    c.altarGroup.visible = false;
    c.beam.visible = false;
  }
  if (shieldGroup) shieldGroup.visible = false;

  const safeKeep = [...keepObjects];
  if (lastPlayerRef) safeKeep.push(lastPlayerRef);
  if (lastBossRef) safeKeep.push(lastBossRef);
  if (purpleAuraGroup) safeKeep.push(purpleAuraGroup);

  const floorOrigin = {
    x: origin.x,
    y: lastPlayerRef ? lastPlayerRef.position.y : origin.y,
    z: origin.z
  };
  initStage2Map(scene, floorOrigin, {
    floorSize: 1600,
    fadeRadius: 680,
    hideWorld: true,
    keepObjects: safeKeep
  });

  triggerBossArenaRoar(scene, floorOrigin, ARENA_SHIFT_GRACE_SECONDS);
  applyStage2Challenge(0, false, false, scene);
}

// ==========================================
// 3. 招式一：一般拍擊（slap）-> 地面扇形預警判定範圍
// ==========================================
export function startSlapTelegraph(scene, bossModel, playerY, isPhase2 = false, duration = 1.05) {
  if (isBossInReactionGrace()) return;

  const fanAngle = Math.PI * 0.55;
  const maxRadius = isPhase2 ? 16 : 13.5;
  const baseColor = isPhase2 ? 0xc026d3 : 0xef4444;

  const group = new THREE.Group();
  group.userData.keepInStage2 = true;
  group.position.set(bossModel.position.x, playerY + 0.14, bossModel.position.z);
  group.rotation.y = bossModel.rotation.y - Math.PI / 2;

  const baseGeo = new THREE.CircleGeometry(maxRadius, 32, -fanAngle / 2, fanAngle);
  baseGeo.rotateX(-Math.PI / 2);
  const baseMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  group.add(new THREE.Mesh(baseGeo, baseMat));

  const arcGeo = new THREE.RingGeometry(maxRadius - 0.28, maxRadius, 32, 1, -fanAngle / 2, fanAngle);
  arcGeo.rotateX(-Math.PI / 2);
  const borderMat = new THREE.MeshBasicMaterial({
    color: 0xff6b6b,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  group.add(new THREE.Mesh(arcGeo, borderMat));

  const edgeGeo = new THREE.PlaneGeometry(maxRadius, 0.24);
  edgeGeo.rotateX(-Math.PI / 2);
  edgeGeo.translate(maxRadius / 2, 0, 0);

  const leftEdge = new THREE.Mesh(edgeGeo, borderMat);
  leftEdge.rotation.y = fanAngle / 2;
  group.add(leftEdge);

  const rightEdge = new THREE.Mesh(edgeGeo, borderMat);
  rightEdge.rotation.y = -fanAngle / 2;
  group.add(rightEdge);

  const chargeGeo = new THREE.CircleGeometry(1, 32, -fanAngle / 2, fanAngle);
  chargeGeo.rotateX(-Math.PI / 2);
  const chargeMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const chargeMesh = new THREE.Mesh(chargeGeo, chargeMat);
  chargeMesh.position.y = 0.02;
  chargeMesh.scale.set(0.05, 1, 0.05);
  group.add(chargeMesh);

  scene.add(group);

  activeFanTelegraphs.push({
    group,
    baseGeo,
    baseMat,
    arcGeo,
    edgeGeo,
    borderMat,
    chargeGeo,
    chargeMat,
    chargeMesh,
    bossModel,
    playerY,
    fanAngle,
    maxRadius,
    baseColor,
    elapsed: 0,
    duration,
    lockedFacing: bossModel.rotation.y
  });
}

// ==========================================
// 4. 招式二：吼叫（roar）-> 巨型烈焰火球彈幕
// ==========================================
function buildGiantFireball(isPhase2) {
  const radius = isPhase2 ? 2.05 : 1.65;
  const group = new THREE.Group();
  group.userData.keepInStage2 = true;

  const coreGeo = new THREE.SphereGeometry(radius * 0.52, 16, 16);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff7ed });
  group.add(new THREE.Mesh(coreGeo, coreMat));

  const magmaGeo = new THREE.IcosahedronGeometry(radius * 0.88, 2);
  const magmaMat = new THREE.MeshBasicMaterial({ color: isPhase2 ? 0xf43f5e : 0xff4500 });
  const magmaMesh = new THREE.Mesh(magmaGeo, magmaMat);
  group.add(magmaMesh);

  const auraGeo = new THREE.SphereGeometry(radius * 1.28, 20, 20);
  const auraMat = new THREE.MeshBasicMaterial({
    color: isPhase2 ? 0xd946ef : 0xff8c00,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  group.add(auraMesh);

  return {
    group,
    coreGeo,
    coreMat,
    magmaGeo,
    magmaMat,
    magmaMesh,
    auraGeo,
    auraMat,
    auraMesh,
    radius
  };
}

function spawnFireballTrail(scene, pos, radius, isPhase2) {
  const geo = new THREE.SphereGeometry(radius * (0.35 + Math.random() * 0.25), 8, 8);
  const mat = new THREE.MeshBasicMaterial({
    color: isPhase2 ? 0xe879f9 : 0xff6b00,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.keepInStage2 = true;
  mesh.position.set(
    pos.x + (Math.random() - 0.5) * radius * 0.7,
    pos.y + (Math.random() - 0.5) * radius * 0.7,
    pos.z + (Math.random() - 0.5) * radius * 0.7
  );
  scene.add(mesh);
  activeOrbTrails.push({ mesh, geo, mat, life: 0.28, maxLife: 0.28 });
}

function spawnFireballExplosion(scene, pos, radius, isPhase2) {
  playExplosionSound();
  const ringGeo = new THREE.RingGeometry(0.4, radius * 2.4, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: isPhase2 ? 0xe879f9 : 0xff5500,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.userData.keepInStage2 = true;
  ringMesh.position.set(pos.x, Math.max(0.25, pos.y - 1.5), pos.z);
  scene.add(ringMesh);
  activeImpactWaves.push({ mesh: ringMesh, geo: ringGeo, mat: ringMat, life: 0.35, maxLife: 0.35 });

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
    const spd = 7 + Math.random() * 9;
    const geo = new THREE.OctahedronGeometry(0.32, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? 0xffaa00 : (isPhase2 ? 0xd946ef : 0xff3b00),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.copy(pos);
    scene.add(mesh);

    activeDebris.push({
      mesh,
      geo,
      mat,
      vx: Math.cos(a) * spd,
      vy: 3 + Math.random() * 5,
      vz: Math.sin(a) * spd,
      rx: (Math.random() - 0.5) * 10,
      ry: (Math.random() - 0.5) * 10,
      gravity: 16,
      groundY: Math.max(0.1, pos.y - 1.8),
      bounced: false,
      life: 0.55,
      maxLife: 0.55
    });
  }
}

export function triggerRoarOrbAttack(scene, origin, playerPos, isPhase2 = false) {
  if (isBossInReactionGrace()) return;
  playBossFireballSound();

  const dx = playerPos.x - origin.x;
  const dz = playerPos.z - origin.z;
  const baseAngle = Math.atan2(dx, dz);

  const offsets = isPhase2 ? [-0.42, -0.21, 0, 0.21, 0.42] : [-0.26, 0, 0.26];
  const speed = isPhase2 ? 25 : 21;

  offsets.forEach((offset) => {
    const a = baseAngle + offset;
    const fb = buildGiantFireball(isPhase2);
    fb.group.position.set(origin.x, origin.y + 2.3, origin.z);
    scene.add(fb.group);

    activeOrbs.push({
      ...fb,
      isPhase2,
      vx: Math.sin(a) * speed,
      vz: Math.cos(a) * speed,
      trailTimer: 0,
      life: 3.6
    });
  });
}

// ==========================================
// 5. 招式三（二階段限定）：雙手拍地（slam）-> 地面圓形預警與立體碎石衝擊特效
// ==========================================
export function startSlamTelegraph(scene, bossModel, playerY, duration = 1.75) {
  if (isBossInReactionGrace()) return;

  const maxRadius = 20;
  const group = new THREE.Group();
  group.userData.keepInStage2 = true;
  group.position.set(bossModel.position.x, playerY + 0.14, bossModel.position.z);

  const baseGeo = new THREE.CircleGeometry(maxRadius, 56);
  baseGeo.rotateX(-Math.PI / 2);
  const baseMat = new THREE.MeshBasicMaterial({
    color: 0x9333ea,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  group.add(new THREE.Mesh(baseGeo, baseMat));

  const borderGeo = new THREE.RingGeometry(maxRadius - 0.32, maxRadius, 56);
  borderGeo.rotateX(-Math.PI / 2);
  const borderMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  group.add(new THREE.Mesh(borderGeo, borderMat));

  const chargeGeo = new THREE.CircleGeometry(1, 56);
  chargeGeo.rotateX(-Math.PI / 2);
  const chargeMat = new THREE.MeshBasicMaterial({
    color: 0xa855f7,
    transparent: true,
    opacity: 0.38,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const chargeMesh = new THREE.Mesh(chargeGeo, chargeMat);
  chargeMesh.position.y = 0.02;
  chargeMesh.scale.set(0.05, 1, 0.05);
  group.add(chargeMesh);

  scene.add(group);

  activeCircleTelegraphs.push({
    group,
    baseGeo,
    baseMat,
    borderGeo,
    borderMat,
    chargeGeo,
    chargeMat,
    chargeMesh,
    bossModel,
    playerY,
    maxRadius,
    elapsed: 0,
    duration
  });
}

function spawnImpactFlash(scene, origin, maxRadius, color, isFan = false, fanAngle = 0, facingAngle = 0) {
  const geo = isFan
    ? new THREE.CircleGeometry(maxRadius, 32, -fanAngle / 2, fanAngle)
    : new THREE.RingGeometry(maxRadius * 0.65, maxRadius * 1.08, 48);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.keepInStage2 = true;
  mesh.position.set(origin.x, origin.y + 0.25, origin.z);
  if (isFan) {
    mesh.rotation.y = facingAngle - Math.PI / 2;
  }
  scene.add(mesh);

  activeImpactWaves.push({ mesh, geo, mat, life: 0.36, maxLife: 0.36 });
}

function spawnGroundSlamVfx(scene, origin, maxRadius, color, isBigSlam = true) {
  if (!scene || !origin) return;

  spawnImpactFlash(scene, origin, maxRadius, color, false);

  const outerRingGeo = new THREE.RingGeometry(0.8, 2.2, 56);
  outerRingGeo.rotateX(-Math.PI / 2);
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: isBigSlam ? 0xf0abfc : 0xfca5a5,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const outerRingMesh = new THREE.Mesh(outerRingGeo, outerRingMat);
  outerRingMesh.userData.keepInStage2 = true;
  outerRingMesh.position.set(origin.x, origin.y + 0.28, origin.z);
  scene.add(outerRingMesh);
  activeBursts.push({
    mesh: outerRingMesh,
    geo: outerRingGeo,
    mat: outerRingMat,
    radius: 1,
    maxRadius: maxRadius * 1.15,
    speed: maxRadius * 2.4
  });

  const wallHeight = isBigSlam ? 5.2 : 3.2;
  const wallGeo = new THREE.CylinderGeometry(maxRadius * 0.95, maxRadius * 1.02, wallHeight, 48, 1, true);
  const wallMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.userData.keepInStage2 = true;
  wallMesh.position.set(origin.x, origin.y + wallHeight * 0.5, origin.z);
  scene.add(wallMesh);
  activeSlamPillars.push({
    mesh: wallMesh,
    geo: wallGeo,
    mat: wallMat,
    life: 0.48,
    maxLife: 0.48,
    expandRate: 0.35
  });

  const crackCount = isBigSlam ? 10 : 6;
  for (let i = 0; i < crackCount; i++) {
    const angle = (i / crackCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    const len = maxRadius * (0.72 + Math.random() * 0.28);
    const crackGeo = new THREE.PlaneGeometry(len, isBigSlam ? 0.36 : 0.24);
    crackGeo.rotateX(-Math.PI / 2);
    crackGeo.translate(len * 0.5, 0, 0);

    const crackMat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? 0xffffff : color,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const crackMesh = new THREE.Mesh(crackGeo, crackMat);
    crackMesh.userData.keepInStage2 = true;
    crackMesh.position.set(origin.x, origin.y + 0.22, origin.z);
    crackMesh.rotation.y = angle;
    scene.add(crackMesh);
    activeImpactWaves.push({ mesh: crackMesh, geo: crackGeo, mat: crackMat, life: 0.55, maxLife: 0.55 });
  }

  const debrisCount = isBigSlam ? 24 : 12;
  for (let i = 0; i < debrisCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const spawnR = (0.25 + Math.random() * 0.65) * maxRadius;
    const outSpeed = 4 + Math.random() * 9;
    const isSpark = i % 3 === 0;

    const geo = isSpark
      ? new THREE.OctahedronGeometry(0.26, 0)
      : new THREE.DodecahedronGeometry(0.32 + Math.random() * 0.35, 0);

    const mat = isSpark
      ? new THREE.MeshBasicMaterial({
          color: isBigSlam ? 0xf0abfc : 0xfbbf24,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending
        })
      : new THREE.MeshStandardMaterial({
          color: 0x334155,
          emissive: color,
          emissiveIntensity: 0.45,
          roughness: 0.85,
          transparent: true,
          opacity: 1.0
        });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.keepInStage2 = true;
    mesh.position.set(
      origin.x + Math.cos(a) * spawnR,
      origin.y + 0.45,
      origin.z + Math.sin(a) * spawnR
    );
    scene.add(mesh);

    activeDebris.push({
      mesh,
      geo,
      mat,
      vx: Math.cos(a) * outSpeed,
      vy: (isBigSlam ? 9.5 : 6.5) + Math.random() * 7.5,
      vz: Math.sin(a) * outSpeed,
      rx: (Math.random() - 0.5) * 12,
      ry: (Math.random() - 0.5) * 12,
      gravity: 26,
      groundY: origin.y + 0.25,
      bounced: false,
      life: 0.95 + Math.random() * 0.35,
      maxLife: 1.3
    });
  }
}

export function clearBossTelegraphs(scene) {
  if (!scene) return;
  for (let i = activeFanTelegraphs.length - 1; i >= 0; i--) {
    const f = activeFanTelegraphs[i];
    scene.remove(f.group);
    f.baseGeo.dispose();
    f.baseMat.dispose();
    f.arcGeo.dispose();
    f.edgeGeo.dispose();
    f.borderMat.dispose();
    f.chargeGeo.dispose();
    f.chargeMat.dispose();
    activeFanTelegraphs.splice(i, 1);
  }
  for (let i = activeCircleTelegraphs.length - 1; i >= 0; i--) {
    const c = activeCircleTelegraphs[i];
    scene.remove(c.group);
    c.baseGeo.dispose();
    c.baseMat.dispose();
    c.borderGeo.dispose();
    c.borderMat.dispose();
    c.chargeGeo.dispose();
    c.chargeMat.dispose();
    activeCircleTelegraphs.splice(i, 1);
  }
}

// ==========================================
// 6. 每幀更新（含黃色殘影扣血平滑插值）
// ==========================================
export function updateBossBattle(
  scene,
  player,
  bossModel,
  dt,
  elapsed,
  isInvincible = false,
  obstacles = [],
  arenaCenterPos = null,
  aimDirXZ = null
) {
  if (playerState.hurtCooldown > 0) {
    playerState.hurtCooldown = Math.max(0, playerState.hurtCooldown - dt);
  }

  let needBarRefresh = false;
  if (playerState.ghostHp < playerState.hp) {
    playerState.ghostHp = playerState.hp;
    needBarRefresh = true;
  } else if (playerState.ghostHp > playerState.hp) {
    playerState.ghostHp = Math.max(playerState.hp, playerState.ghostHp - playerState.maxHp * 0.42 * dt);
    needBarRefresh = true;
  }

  if (bossState.ghostHp < bossState.hp) {
    bossState.ghostHp = bossState.hp;
    needBarRefresh = true;
  } else if (bossState.ghostHp > bossState.hp) {
    bossState.ghostHp = Math.max(bossState.hp, bossState.ghostHp - bossState.maxHp * 0.28 * dt);
    needBarRefresh = true;
  }

  if (bossState.recentDamageTimer > 0) {
    bossState.recentDamageTimer -= dt;
    if (bossDmgEl) {
      bossDmgEl.textContent = Math.round(bossState.recentDamage);
      bossDmgEl.style.opacity = '1';
    }
    if (bossState.recentDamageTimer <= 0) {
      bossState.recentDamage = 0;
      if (bossDmgEl) bossDmgEl.style.opacity = '0';
    }
  }

  if (needBarRefresh) {
    updateHpUi();
  }

  lastSceneRef = scene;
  lastPlayerRef = player;
  lastBossModelRef = bossModel;
  lastBossRef = bossModel;

  if (!bossModel) return;

  if (pendingPhase2Skip) {
    pendingPhase2Skip = false;
    if (bossState.stage === 1 && !bossState.isDead) {
      enterBossPhase2UI();
      setBossPurpleAuraActive(true);
      clearBossTelegraphs(scene);
      triggerPhase2Burst(scene, bossModel.position, [player, bossModel]);
    }
  }

  if (pendingStage3Skip || pendingStage3AutoEnter) {
    pendingStage3Skip = false;
    pendingStage3AutoEnter = false;
    if (bossState.stage !== 3 && !bossState.isDead) {
      enterStage3(scene, player, bossModel);
    }
  }

  if (pendingMapWarp) {
    pendingMapWarp = false;
    if (bossState.stage === 2 && !bossState.isDead) {
      advanceStage2BossChallenge(false, scene);
    }
  }

  if (bossState.stage === 2 || bossState.stage === 3) {
    updateStage2Map(dt, elapsed, player.position);
    const floorY = getStage2FloorY();
    if (bossModel.position.y < floorY && !bossState.stage3Dying) {
      bossModel.position.y = floorY;
    }
  }

  // Stage 2 專屬邏輯
  if (bossState.stage === 2) {
    const mapInfo = getStage2MapState();
    const strictlyCalibrated = isSpaceStrictlyCalibrated(mapInfo);

    if (strictlyCalibrated && !bossState.wasCalibrated) {
      bossState.wasCalibrated = true;
      bossState.reactionGraceTimer = 0;
      playHitSound(true);
      showBossWarning('✦【基底對齊完成】藍線已與紫線同向 (B = A)！子彈直線破防！', '#dfc17d');
    } else if (!strictlyCalibrated) {
      bossState.wasCalibrated = false;
    }

    if (bossState.reactionGraceTimer > 0) {
      bossState.reactionGraceTimer = Math.max(0, bossState.reactionGraceTimer - dt);
      if (bossState.reactionGraceTimer > 0) {
        showBossWarning(
          `【空間重構】反應緩衝 ${bossState.reactionGraceTimer.toFixed(1)}s — ${bossState.currentHintText}`,
          '#e879f9'
        );
      } else if (!strictlyCalibrated) {
        showBossWarning(`⚠️ 緩衝結束！${bossState.currentHintText}`, '#dfc17d');
      }
    } else if (!bossState.isDead && !bossState.stage2CollapsePending) {
      bossState.stage2WarpTimer += dt;
      const warpInterval = getStage2WarpInterval();
      const remain = warpInterval - bossState.stage2WarpTimer;

      // 空間崩解倒數：尚未對齊時，最後 5 秒每秒心跳警示 + 鏡頭微震
      if (!strictlyCalibrated && remain > 0 && remain <= STAGE2_COUNTDOWN_WARN) {
        const sec = Math.ceil(remain);
        if (sec !== bossState.stage2LastTickSec) {
          bossState.stage2LastTickSec = sec;
          const urgency = 1 - remain / STAGE2_COUNTDOWN_WARN;
          playStage2CountdownTick(urgency);
          window.triggerCameraShake?.(0.06 + urgency * 0.16, 0.16);
          showBossWarning(
            `⚠️【空間崩解倒數 ${sec}】藍線尚未對齊紫線！${bossState.currentHintText}`,
            '#f472b6'
          );
        }
      } else {
        bossState.stage2LastTickSec = -1;
      }

      if (bossState.stage2WarpTimer >= warpInterval) {
        bossState.stage2LastTickSec = -1;
        if (strictlyCalibrated) {
          advanceStage2BossChallenge(true, scene);
        } else {
          startStage2Collapse(scene, player);
        }
      }
    }

    if (pendingStage2Frenzy) {
      pendingStage2Frenzy = false;
      triggerStage2Frenzy(scene, bossModel);
    }

    updateStage2Collapse(scene, player, dt, elapsed, isInvincible);

    // 螢幕邊緣紫紅暗角：倒數越接近越強、脈動越快；狂怒狀態下常駐微弱脈動
    let tension = bossState.stage2Frenzy ? 0.18 : 0;
    if (bossState.stage2CollapsePending) {
      tension = 1;
    } else if (bossState.reactionGraceTimer <= 0 && !strictlyCalibrated) {
      const remainNow = getStage2WarpInterval() - bossState.stage2WarpTimer;
      if (remainNow <= STAGE2_COUNTDOWN_WARN) {
        tension = Math.max(tension, 1 - Math.max(0, remainNow) / STAGE2_COUNTDOWN_WARN);
      }
    }
    if (tension > 0 && !bossState.isDead) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * (5 + tension * 9));
      setStage2TensionOpacity((0.25 + 0.6 * tension) * (0.55 + 0.45 * pulse));
    } else {
      setStage2TensionOpacity(0);
    }

    hudRefreshTimer += dt;
    if (hudRefreshTimer >= 0.15) {
      hudRefreshTimer = 0;
      updateMathHud();
    }
  }

  // Stage 3 專屬邏輯
  if (bossState.stage === 3) {
    const floorY = getStage2FloorY();

    if (bossState.stage3Dying) {
      bossState.stage3DeathTimer -= dt;
      const ratio = Math.max(0, bossState.stage3DeathTimer / 2.4);

      bossModel.position.x += (Math.random() - 0.5) * 0.45;
      bossModel.position.z += (Math.random() - 0.5) * 0.45;
      bossModel.scale.multiplyScalar(0.985);
      if (stage3CoreGroup) {
        stage3CoreGroup.scale.setScalar(1 + (1 - ratio) * 1.4);
      }
      if (Math.random() < 0.25) {
        spawnImpactFlash(scene, bossModel.position, 14 + Math.random() * 12, 0xfde047, false);
      }

      if (bossState.stage3DeathTimer <= 0) {
        bossState.stage3Dying = false;
        bossState.isDead = true;
        bossModel.visible = false;
        setBossPurpleAuraActive(false);
        disposeStage3Visuals(scene);
        showVictoryOverlay();
      }
    } else if (!bossState.isDead) {
      if (bossState.stage3PushbackTimer > 0) {
        bossState.stage3PushbackTimer = Math.max(0, bossState.stage3PushbackTimer - dt);
        const p = 1 - bossState.stage3PushbackTimer / bossState.stage3PushbackDuration;
        const eased = 1 - Math.pow(1 - p, 3);
        const targetDist = Math.max(bossState.stage3PushbackStartDist, STAGE3_PUSHBACK_TARGET_DIST);
        const curDist = bossState.stage3PushbackStartDist + (targetDist - bossState.stage3PushbackStartDist) * eased;
        player.position.x = bossModel.position.x + bossState.stage3PushbackDirX * curDist;
        player.position.z = bossModel.position.z + bossState.stage3PushbackDirZ * curDist;
      } else {
        const distPlayerBoss = Math.hypot(
          player.position.x - bossModel.position.x,
          player.position.z - bossModel.position.z
        );
        if (distPlayerBoss < STAGE3_FLAME_RADIUS) {
          damagePlayer(12, isInvincible);
          showBossWarning('🔥 你正處於火焰領域內！請退至紅圈外觀察子彈軌跡並蓄力！', '#f97316');
        }
      }

      if (stage3DomainGroup) {
        stage3DomainGroup.position.set(bossModel.position.x, floorY + 0.14, bossModel.position.z);
      }
      if (stage3FlameRing) {
        stage3FlameRing.rotation.z += 0.35 * dt;
        const pulse = 1 + Math.sin(elapsed * 6.5) * 0.015;
        stage3FlameRing.scale.set(pulse, pulse, 1);
      }
      if (stage3FlameParticles) {
        const posAttr = stage3FlameParticles.geometry.getAttribute('position');
        for (let i = 0; i < stage3FlameParticleData.length; i++) {
          const d = stage3FlameParticleData[i];
          let y = posAttr.getY(i) + d.speedY * dt;
          d.angle += 0.35 * dt;
          if (y > d.maxH) y = 0.2;
          posAttr.setXYZ(i, Math.cos(d.angle) * d.radius, y, Math.sin(d.angle) * d.radius);
        }
        posAttr.needsUpdate = true;
      }
      if (stage3CoreGroup) {
        stage3CoreGroup.position.set(bossModel.position.x, floorY, bossModel.position.z);
        if (stage3CoreSphere) {
          stage3CoreSphere.rotation.y += 1.8 * dt;
          stage3CoreSphere.rotation.x += 1.1 * dt;
          const cp = 1 + Math.sin(elapsed * 9) * 0.12;
          stage3CoreSphere.scale.setScalar(cp);
        }
      }

      if (bossState.stage3HoldingF && !bossState.stage3RequireReleaseF) {
        bossState.stage3ChargeTime = Math.min(STAGE3_CHARGE_DURATION, bossState.stage3ChargeTime + dt);
        const ratio = bossState.stage3ChargeTime / STAGE3_CHARGE_DURATION;
        const pct = ratio * 100;

        // 啟動漸強蓄能音效並驅動角色懸浮升空 + 雙手高舉
        startStage3ChargeSound(STAGE3_CHARGE_DURATION);
        if (player && player.userData) {
          player.userData.stage3ChargeRatio = ratio;
        }

        if (stage3ChargeFillEl) stage3ChargeFillEl.style.width = `${pct.toFixed(1)}%`;
        if (stage3ChargeTextEl) {
          stage3ChargeTextEl.textContent = `✦ EIGENVECTOR STRIKE 蓄力中... (${bossState.stage3ChargeTime.toFixed(1)}s / ${STAGE3_CHARGE_DURATION.toFixed(1)}s)`;
          stage3ChargeTextEl.style.color = pct > 75 ? '#fde047' : '#dfc17d';
        }

        if (stage3ChargeVisualGroup) {
          stage3ChargeVisualGroup.visible = true;
          stage3ChargeVisualGroup.position.set(player.position.x, floorY, player.position.z);

          const hoverCenterY = 1.6 + (1 - Math.pow(1 - ratio, 2.2)) * 2.5;
          const ringColor = pct > 70 ? 0xfde047 : 0x38bdf8;
          const spinBoost = 1.8 + ratio * 6.5;

          if (stage3ChargeRingMesh) {
            stage3ChargeRingMesh.rotation.z += spinBoost * dt;
            const rs = 0.78 + ratio * 0.55;
            stage3ChargeRingMesh.scale.set(rs, rs, 1);
            stage3ChargeRingMesh.material.color.setHex(ringColor);
          }
          if (stage3ChargeInnerSigil) {
            stage3ChargeInnerSigil.rotation.z -= spinBoost * 1.45 * dt;
            const isScale = 0.85 + ratio * 0.45;
            stage3ChargeInnerSigil.scale.set(isScale, isScale, 1);
          }
          if (stage3ChargeGyro1) {
            stage3ChargeGyro1.position.y = hoverCenterY;
            stage3ChargeGyro1.rotation.z += spinBoost * 1.3 * dt;
            stage3ChargeGyro1.rotation.y += spinBoost * 0.8 * dt;
            const gs1 = 0.75 + ratio * 0.48;
            stage3ChargeGyro1.scale.setScalar(gs1);
            stage3ChargeGyro1.material.color.setHex(ringColor);
          }
          if (stage3ChargeGyro2) {
            stage3ChargeGyro2.position.y = hoverCenterY;
            stage3ChargeGyro2.rotation.z -= spinBoost * 1.1 * dt;
            stage3ChargeGyro2.rotation.x += spinBoost * 0.7 * dt;
            const gs2 = 0.82 + ratio * 0.45;
            stage3ChargeGyro2.scale.setScalar(gs2);
          }
          if (stage3ChargeAuraPillar) {
            const ps = 0.65 + ratio * 0.65;
            stage3ChargeAuraPillar.scale.set(ps, 0.7 + ratio * 0.6, ps);
            stage3ChargeAuraPillar.material.color.setHex(ringColor);
            stage3ChargeAuraPillar.material.opacity = 0.14 + ratio * 0.28;
          }
          if (stage3ChargeParticles) {
            const pAttr = stage3ChargeParticles.geometry.getAttribute('position');
            for (let i = 0; i < stage3ChargeParticleData.length; i++) {
              const pd = stage3ChargeParticleData[i];
              let py = pAttr.getY(i) + pd.speedY * (0.7 + ratio * 1.5) * dt;
              pd.angle += pd.swirl * (0.8 + ratio * 1.8) * dt;
              if (py > 5.8) py = 0.2;
              const curR = pd.radius * (1.15 - (py / 6.5) * 0.55);
              pAttr.setXYZ(i, Math.cos(pd.angle) * curR, py, Math.sin(pd.angle) * curR);
            }
            pAttr.needsUpdate = true;
          }
          if (stage3ChargeAimLine) {
            const aim = getCurrentPlayerAimXZ(player, aimDirXZ);
            stage3ChargeAimLine.rotation.y = Math.atan2(-aim.x, -aim.z);
            stage3ChargeAimLine.material.color.setHex(pct > 70 ? 0xfde047 : 0x7dd3fc);
            stage3ChargeAimLine.material.opacity = 0.35 + ratio * 0.58;
            stage3ChargeAimLine.scale.set(1 + ratio * 1.6, 1, 1);
          }
        }

        if (bossState.stage3ChargeTime >= STAGE3_CHARGE_DURATION) {
          bossState.stage3ChargeTime = 0;
          bossState.stage3HoldingF = false;
          bossState.stage3RequireReleaseF = true;
          stopStage3ChargeSound();
          if (player && player.userData) player.userData.stage3ChargeRatio = 0;
          if (stage3ChargeVisualGroup) stage3ChargeVisualGroup.visible = false;
          fireEigenvectorStrike(scene, player, bossModel, aimDirXZ);
        }
      } else {
        stopStage3ChargeSound();
        if (player && player.userData) player.userData.stage3ChargeRatio = 0;
        if (stage3ChargeVisualGroup) stage3ChargeVisualGroup.visible = false;
        if (stage3ChargeFillEl) stage3ChargeFillEl.style.width = '0%';
        if (stage3ChargeTextEl) {
          stage3ChargeTextEl.textContent = '✦ 長按 [F] 蓄力 3 秒發動 Eigenvector Strike（左鍵普通射擊測試偏轉）';
          stage3ChargeTextEl.style.color = '#dfc17d';
        }
      }
    }
  }

  const distToBoss = Math.hypot(
    player.position.x - bossModel.position.x,
    player.position.z - bossModel.position.z
  );
  const inBattle = (distToBoss <= 120 || bossState.stage >= 2) && !bossState.isDead;

  if (bossBarContainerEl) {
    bossBarContainerEl.style.display = inBattle ? 'block' : 'none';
  }
  if (mathHudEl) {
    mathHudEl.style.display = inBattle ? 'block' : 'none';
  }
  if (stage3ChargeBoxEl) {
    stage3ChargeBoxEl.style.display =
      bossState.stage === 3 && !bossState.isDead && !bossState.stage3Dying ? 'block' : 'none';
  }

  if (inBattle && bossState.stage === 1 && !bossState.stage1Initialized) {
    initStage1BasisCrystals(scene, bossModel, player.position, obstacles, arenaCenterPos);
  }

  if (bossState.stage === 1 && bossState.stage1Initialized) {
    const rank = bossState.shieldRank;

    if (shieldGroup) {
      shieldGroup.position.set(bossModel.position.x, player.position.y, bossModel.position.z);
      shieldGroup.visible = rank > 0;
      if (frontShieldPivot) {
        frontShieldPivot.rotation.y = bossModel.rotation.y;
      }
      if (shieldMesh3D) {
        shieldMesh3D.visible = rank === 3;
        shieldMesh3D.rotation.y += 0.6 * dt;
        shieldMesh3D.rotation.x += 0.3 * dt;
      }
      if (shieldMesh2D) {
        shieldMesh2D.visible = rank === 2;
      }
      if (shieldMesh1D) {
        shieldMesh1D.visible = rank === 1;
        const pulse = 1 + Math.sin(elapsed * 8) * 0.12;
        shieldMesh1D.scale.set(pulse, 1, pulse);
      }
    }

    updateCrystalTransformAnims(scene, dt);

    let anyRespawning = false;

    basisCrystals.forEach((c, idx) => {
      c.runeRing.rotation.z += 0.55 * dt;

      if (c.alive) {
        const floatY = 2.45 + Math.sin(elapsed * 2.8 + idx * 2.1) * 0.22;
        c.crystalGroup.position.y = floatY;

        c.outerShell.rotation.y += 1.0 * dt;
        c.outerShell.rotation.x += 0.25 * dt;
        c.innerCore.rotation.y -= 1.6 * dt;

        c.gyroRing1.rotation.z += 1.4 * dt;
        c.gyroRing1.rotation.x += 0.3 * dt;
        c.gyroRing2.rotation.z -= 1.1 * dt;
        c.gyroRing2.rotation.y += 0.25 * dt;
        if (c.gyroRing3) {
          c.gyroRing3.rotation.z += 0.7 * dt;
        }

        if (c.shards) {
          c.shards.forEach((s) => {
            s.angle += s.speed * dt;
            s.mesh.position.x = Math.cos(s.angle) * s.rad;
            s.mesh.position.z = Math.sin(s.angle) * s.rad;
            s.mesh.position.y = s.y + Math.sin(elapsed * 3 + s.angle) * 0.12;
            s.mesh.rotation.y += 1.5 * dt;
          });
        }

        if (c.guardPillars) {
          c.guardPillars.forEach((gp, gIdx) => {
            gp.position.y = 0.25 + Math.sin(elapsed * 2.2 + gIdx * 1.5) * 0.08;
            gp.rotation.y += 0.8 * dt;
          });
        }

        const posAttr = c.beam.geometry.getAttribute('position');
        posAttr.setXYZ(0, c.anchorPos.x, c.anchorPos.y + floatY, c.anchorPos.z);
        posAttr.setXYZ(1, bossModel.position.x, player.position.y + 2.2, bossModel.position.z);
        posAttr.needsUpdate = true;
      } else {
        anyRespawning = true;
        c.respawnTimer -= dt;
        c.ghostMesh.rotation.y += 0.7 * dt;

        const progress = Math.min(1, Math.max(0.05, 1 - c.respawnTimer / CRYSTAL_RESPAWN_TIME));
        c.chargeRing.scale.set(progress, 1, progress);

        if (c.respawnTimer <= 0) {
          respawnCrystal(scene, c);
        }
      }
    });

    if (anyRespawning) {
      hudRefreshTimer += dt;
      if (hudRefreshTimer >= 0.25) {
        hudRefreshTimer = 0;
        updateMathHud();
      }
    }
  }

  if (purpleAuraGroup) {
    purpleAuraGroup.position.set(bossModel.position.x, player.position.y, bossModel.position.z);

    if (purpleAuraGroup.visible) {
      if (purpleLight) {
        purpleLight.intensity = 2.2 + Math.sin(elapsed * 5.5) * 0.6;
      }
      if (sigilOuter) sigilOuter.rotation.y += 0.45 * dt;
      if (sigilInner) sigilInner.rotation.y -= 0.75 * dt;

      if (emberPoints) {
        const posAttr = emberPoints.geometry.getAttribute('position');
        for (let i = 0; i < emberData.length; i++) {
          const d = emberData[i];
          let y = posAttr.getY(i) + d.speedY * dt;
          d.angle += d.swirlSpeed * dt;
          if (y > d.maxH) y = 0.1;
          posAttr.setXYZ(i, Math.cos(d.angle) * d.radius, y, Math.sin(d.angle) * d.radius);
        }
        posAttr.needsUpdate = true;
      }

      auraUniforms.forEach((u) => {
        u.uAuraStrength.value = 0.85 + Math.sin(elapsed * 4.5) * 0.2;
      });
    }
  }

  // 招式一：一般拍擊
  for (let i = activeFanTelegraphs.length - 1; i >= 0; i--) {
    const f = activeFanTelegraphs[i];
    f.elapsed += dt;
    const progress = Math.min(1, f.elapsed / f.duration);

    f.group.position.set(f.bossModel.position.x, player.position.y + 0.14, f.bossModel.position.z);

    if (progress < 0.7) {
      f.lockedFacing = f.bossModel.rotation.y;
      f.group.rotation.y = f.lockedFacing - Math.PI / 2;
    } else {
      f.borderMat.color.setHex(0xffffff);
    }

    const r = Math.max(0.05, f.maxRadius * progress);
    f.chargeMesh.scale.set(r, 1, r);

    if (progress >= 1) {
      const origin = f.group.position;
      const facingX = Math.sin(f.lockedFacing);
      const facingZ = Math.cos(f.lockedFacing);
      const rx = player.position.x - origin.x;
      const rz = player.position.z - origin.z;
      const dist = Math.hypot(rx, rz);

      if (dist <= f.maxRadius) {
        const dot = dist > 0.01 ? (rx * facingX + rz * facingZ) / dist : 1;
        if (dot >= Math.cos(f.fanAngle / 2)) {
          damagePlayer(18, isInvincible);
        }
      }

      playBossSlapSound();
      spawnImpactFlash(scene, origin, f.maxRadius, f.baseColor, true, f.fanAngle, f.lockedFacing);
      const frontHitPos = {
        x: origin.x + facingX * (f.maxRadius * 0.55),
        y: origin.y,
        z: origin.z + facingZ * (f.maxRadius * 0.55)
      };
      spawnGroundSlamVfx(scene, frontHitPos, f.maxRadius * 0.55, f.baseColor, false);

      scene.remove(f.group);
      f.baseGeo.dispose();
      f.baseMat.dispose();
      f.arcGeo.dispose();
      f.edgeGeo.dispose();
      f.borderMat.dispose();
      f.chargeGeo.dispose();
      f.chargeMat.dispose();
      activeFanTelegraphs.splice(i, 1);
    }
  }

  // 招式三：雙手砸地板
  for (let i = activeCircleTelegraphs.length - 1; i >= 0; i--) {
    const c = activeCircleTelegraphs[i];
    c.elapsed += dt;
    const progress = Math.min(1, c.elapsed / c.duration);

    c.group.position.set(c.bossModel.position.x, player.position.y + 0.14, c.bossModel.position.z);

    if (progress > 0.78) {
      c.borderMat.color.setHex(0xffffff);
    }

    const r = Math.max(0.05, c.maxRadius * progress);
    c.chargeMesh.scale.set(r, 1, r);

    if (progress >= 1) {
      const origin = c.group.position;
      const dist = Math.hypot(player.position.x - origin.x, player.position.z - origin.z);

      if (dist <= c.maxRadius) {
        damagePlayer(25, isInvincible);
      }

      playBossSlamSound();
      spawnGroundSlamVfx(scene, origin, c.maxRadius, 0xc084fc, true);

      scene.remove(c.group);
      c.baseGeo.dispose();
      c.baseMat.dispose();
      c.borderGeo.dispose();
      c.borderMat.dispose();
      c.chargeGeo.dispose();
      c.chargeMat.dispose();
      activeCircleTelegraphs.splice(i, 1);
    }
  }

  // Stage 3 雙軌測試射線與光束淡出
  for (let i = activeTestTraces.length - 1; i >= 0; i--) {
    const tr = activeTestTraces[i];
    tr.life -= dt;
    const ratio = Math.max(0, tr.life / tr.maxLife);
    tr.mat.opacity = ratio * tr.baseOpacity;
    if (tr.life <= 0) {
      scene.remove(tr.mesh);
      tr.geo.dispose();
      tr.mat.dispose();
      activeTestTraces.splice(i, 1);
    }
  }

  // 地面衝擊波／裂痕淡出
  for (let i = activeImpactWaves.length - 1; i >= 0; i--) {
    const w = activeImpactWaves[i];
    w.life -= dt;
    w.mat.opacity = Math.max(0, (w.life / w.maxLife) * 0.85);
    if (w.life <= 0) {
      scene.remove(w.mesh);
      w.geo.dispose();
      w.mat.dispose();
      activeImpactWaves.splice(i, 1);
    }
  }

  // 垂直震盪氣浪壁／空間光柱
  for (let i = activeSlamPillars.length - 1; i >= 0; i--) {
    const p = activeSlamPillars[i];
    p.life -= dt;
    const ratio = Math.max(0, p.life / p.maxLife);
    const scaleXZ = 1 + (1 - ratio) * p.expandRate;
    p.mesh.scale.set(scaleXZ, 0.4 + ratio * 0.7, scaleXZ);
    p.mat.opacity = ratio * 0.52;

    if (p.life <= 0) {
      scene.remove(p.mesh);
      p.geo.dispose();
      p.mat.dispose();
      activeSlamPillars.splice(i, 1);
    }
  }

  // 飛濺碎石與火星物理更新
  for (let i = activeDebris.length - 1; i >= 0; i--) {
    const d = activeDebris[i];
    d.life -= dt;
    d.vy -= d.gravity * dt;
    d.mesh.position.x += d.vx * dt;
    d.mesh.position.y += d.vy * dt;
    d.mesh.position.z += d.vz * dt;
    d.mesh.rotation.x += d.rx * dt;
    d.mesh.rotation.y += d.ry * dt;

    if (d.mesh.position.y <= d.groundY) {
      d.mesh.position.y = d.groundY;
      if (!d.bounced) {
        d.bounced = true;
        d.vy = Math.abs(d.vy) * 0.35;
        d.vx *= 0.55;
        d.vz *= 0.55;
      } else {
        d.vy = 0;
        d.vx *= 0.85;
        d.vz *= 0.85;
      }
    }

    const fade = Math.min(1, d.life / (d.maxLife * 0.35));
    d.mat.opacity = Math.max(0, fade);

    if (d.life <= 0) {
      scene.remove(d.mesh);
      d.geo.dispose();
      d.mat.dispose();
      activeDebris.splice(i, 1);
    }
  }

  // 巨型烈焰火球更新
  for (let i = activeOrbs.length - 1; i >= 0; i--) {
    const o = activeOrbs[i];
    o.group.position.x += o.vx * dt;
    o.group.position.z += o.vz * dt;
    o.life -= dt;

    o.magmaMesh.rotation.x += 5.5 * dt;
    o.magmaMesh.rotation.y += 4.2 * dt;
    const pulse = 1.0 + Math.sin(elapsed * 18 + i * 1.7) * 0.14;
    o.auraMesh.scale.setScalar(pulse);

    o.trailTimer += dt;
    if (o.trailTimer >= 0.035) {
      o.trailTimer = 0;
      spawnFireballTrail(scene, o.group.position, o.radius, o.isPhase2);
    }

    const hitRadius = o.radius + 0.65;
    const dist = Math.hypot(
      player.position.x - o.group.position.x,
      player.position.z - o.group.position.z
    );
    if (dist < hitRadius) {
      damagePlayer(16, isInvincible);
      spawnFireballExplosion(scene, o.group.position, o.radius, o.isPhase2);
      o.life = 0;
    }

    if (o.life <= 0) {
      if (dist >= hitRadius) {
        spawnFireballExplosion(scene, o.group.position, o.radius * 0.75, o.isPhase2);
      }
      scene.remove(o.group);
      o.coreGeo.dispose();
      o.coreMat.dispose();
      o.magmaGeo.dispose();
      o.magmaMat.dispose();
      o.auraGeo.dispose();
      o.auraMat.dispose();
      activeOrbs.splice(i, 1);
    }
  }

  // 火球尾焰粒子淡出
  for (let i = activeOrbTrails.length - 1; i >= 0; i--) {
    const tr = activeOrbTrails[i];
    tr.life -= dt;
    const ratio = Math.max(0, tr.life / tr.maxLife);
    tr.mesh.scale.setScalar(0.2 + ratio * 0.8);
    tr.mat.opacity = ratio * 0.65;
    if (tr.life <= 0) {
      scene.remove(tr.mesh);
      tr.geo.dispose();
      tr.mat.dispose();
      activeOrbTrails.splice(i, 1);
    }
  }

  // 擴散光環
  for (let i = activeBursts.length - 1; i >= 0; i--) {
    const b = activeBursts[i];
    b.radius += b.speed * dt;
    b.mesh.scale.set(b.radius, 1, b.radius);
    b.mat.opacity = Math.max(0, 0.85 * (1 - b.radius / b.maxRadius));

    if (b.radius >= b.maxRadius) {
      scene.remove(b.mesh);
      b.geo.dispose();
      b.mat.dispose();
      activeBursts.splice(i, 1);
    }
  }
}