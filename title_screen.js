// title_screen.js — 《矩陣獵魔人》極簡幾何開場畫面與線性變換載入介面

const STORAGE_KEY = 'matrix_slayer_settings_v1';

const DEFAULT_SETTINGS = {
  volume: 80,
  sensitivity: 1.0,
  fov: 65,
  quality: 'high',
  showHud: true
};

let currentSettings = loadSettings();
let isOverlayDismissed = false;
let bgAnimFrameId = null;
let loadAnimFrameId = null;

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(next) {
  currentSettings = { ...currentSettings, ...next };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSettings));
  } catch {
    // 忽略 file:// 或無痕模式下的儲存限制
  }
}

export function getGameSettings() {
  return { ...currentSettings };
}

// 輕量級 Web Audio 互動微音效
let uiAudioCtx = null;
function playUiClick(freq = 520, duration = 0.045, gainVal = 0.06) {
  const vol = (currentSettings.volume ?? 80) / 100;
  if (vol <= 0.01) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!uiAudioCtx) uiAudioCtx = new AudioCtx();
    if (uiAudioCtx.state === 'suspended') uiAudioCtx.resume();

    const now = uiAudioCtx.currentTime;
    const osc = uiAudioCtx.createOscillator();
    const gain = uiAudioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.65, now + duration);

    gain.gain.setValueAtTime(gainVal * vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(uiAudioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  } catch {
    // 忽略瀏覽器音訊限制
  }
}

function injectStyles() {
  if (document.getElementById('mts-styles')) return;
  const style = document.createElement('style');
  style.id = 'mts-styles';
  style.textContent = `
    #mts-overlay {
      position: fixed;
      inset: 0;
      z-index: 99999;
      background: rgba(8, 10, 15, 0.94);
      backdrop-filter: blur(6px);
      color: #f8fafc;
      font-family: 'Noto Sans TC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
      transition: opacity 0.55s cubic-bezier(0.22, 1, 0.36, 1);
    }
    #mts-overlay.mts-fade-out {
      opacity: 0;
      pointer-events: none;
    }
    #mts-bg-canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      opacity: 0.55;
    }
    .mts-corner {
      position: absolute;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 11px;
      letter-spacing: 0.14em;
      color: #475569;
      pointer-events: none;
    }
    .mts-corner.tl { top: 24px; left: 28px; }
    .mts-corner.tr { top: 24px; right: 28px; }
    .mts-corner.bl { bottom: 24px; left: 28px; }
    .mts-corner.br { bottom: 24px; right: 28px; }

    /* 主選單容器 */
    #mts-menu-view {
      position: relative;
      z-index: 2;
      display: flex;
      flex-direction: column;
      align-items: center;
      width: min(92vw, 480px);
    }
    .mts-eyebrow {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 11px;
      letter-spacing: 0.32em;
      color: #38bdf8;
      margin-bottom: 14px;
      text-transform: uppercase;
    }
    .mts-title-box {
      position: relative;
      padding: 18px 36px;
      margin-bottom: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .mts-title-box::before,
    .mts-title-box::after {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      width: 14px;
      border: 2px solid #94a3b8;
    }
    .mts-title-box::before {
      left: 0;
      border-right: none;
    }
    .mts-title-box::after {
      right: 0;
      border-left: none;
    }
    .mts-title {
      margin: 0;
      font-size: clamp(32px, 5vw, 46px);
      font-weight: 700;
      letter-spacing: 0.22em;
      padding-left: 0.22em;
      color: #f8fafc;
    }
    .mts-subtitle {
      font-size: 13px;
      letter-spacing: 0.24em;
      padding-left: 0.24em;
      color: #64748b;
      margin-bottom: 42px;
    }

    .mts-nav {
      display: flex;
      flex-direction: column;
      gap: 10px;
      width: 240px;
    }
    .mts-btn {
      position: relative;
      background: rgba(15, 23, 42, 0.55);
      border: 1px solid rgba(148, 163, 184, 0.22);
      color: #cbd5e1;
      padding: 12px 18px;
      font-size: 15px;
      letter-spacing: 0.16em;
      cursor: pointer;
      transition: all 0.18s ease;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: inherit;
    }
    .mts-btn:hover {
      border-color: #38bdf8;
      color: #f8fafc;
      background: rgba(56, 189, 248, 0.1);
      transform: translateX(4px);
    }
    .mts-btn.primary {
      border-color: rgba(56, 189, 248, 0.65);
      color: #f8fafc;
      background: rgba(56, 189, 248, 0.14);
      font-weight: 600;
    }
    .mts-btn.primary:hover {
      background: rgba(56, 189, 248, 0.24);
      box-shadow: 0 0 20px rgba(56, 189, 248, 0.22);
    }
    .mts-btn-tag {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 11px;
      color: #64748b;
      letter-spacing: 0.05em;
    }
    .mts-btn:hover .mts-btn-tag {
      color: #38bdf8;
    }

    /* 彈窗系統 */
    .mts-modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 10;
      background: rgba(4, 6, 10, 0.82);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .mts-modal-backdrop.open {
      display: flex;
    }
    .mts-modal {
      width: min(92vw, 440px);
      background: #0d111a;
      border: 1px solid rgba(148, 163, 184, 0.28);
      padding: 28px 30px;
      position: relative;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75);
    }
    .mts-modal-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid rgba(148, 163, 184, 0.16);
      padding-bottom: 12px;
      margin-bottom: 20px;
    }
    .mts-modal-title {
      font-size: 15px;
      letter-spacing: 0.18em;
      color: #94a3b8;
      margin: 0;
    }
    .mts-close-x {
      background: none;
      border: none;
      color: #64748b;
      font-size: 20px;
      cursor: pointer;
      padding: 0 4px;
      line-height: 1;
    }
    .mts-close-x:hover {
      color: #f8fafc;
    }

    /* 幽默極簡彈窗（語言 / Discord） */
    .mts-joke-body {
      text-align: center;
      padding: 24px 8px 14px;
    }
    .mts-joke-big {
      font-size: 40px;
      font-weight: 700;
      letter-spacing: 0.16em;
      color: #f8fafc;
      margin: 0 0 14px;
    }
    .mts-joke-sub {
      font-size: 13px;
      color: #64748b;
      line-height: 1.7;
      margin: 0 0 26px;
    }

    /* 設定表單 */
    .mts-setting-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 16px;
    }
    .mts-setting-label {
      display: flex;
      justify-content: space-between;
      font-size: 13px;
      color: #cbd5e1;
      letter-spacing: 0.08em;
    }
    .mts-setting-val {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      color: #38bdf8;
    }
    .mts-range {
      width: 100%;
      accent-color: #38bdf8;
      cursor: pointer;
    }
    .mts-select-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
      font-size: 13px;
      color: #cbd5e1;
    }
    .mts-seg-group {
      display: flex;
      gap: 6px;
    }
    .mts-seg-btn {
      background: #151c2c;
      border: 1px solid rgba(148, 163, 184, 0.25);
      color: #94a3b8;
      padding: 5px 11px;
      font-size: 12px;
      cursor: pointer;
      font-family: inherit;
    }
    .mts-seg-btn.active {
      border-color: #38bdf8;
      color: #f8fafc;
      background: rgba(56, 189, 248, 0.18);
    }
    .mts-modal-footer {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 22px;
      padding-top: 14px;
      border-top: 1px solid rgba(148, 163, 184, 0.14);
    }
    .mts-small-btn {
      background: #151c2c;
      border: 1px solid rgba(148, 163, 184, 0.3);
      color: #e2e8f0;
      padding: 7px 16px;
      font-size: 13px;
      letter-spacing: 0.1em;
      cursor: pointer;
      font-family: inherit;
    }
    .mts-small-btn:hover {
      border-color: #38bdf8;
      color: #ffffff;
    }

    /* 製作名單 */
    .mts-credits-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
      font-size: 13px;
    }
    .mts-credit-item {
      display: flex;
      justify-content: space-between;
      padding-bottom: 8px;
      border-bottom: 1px dashed rgba(148, 163, 184, 0.15);
    }
    .mts-credit-role { color: #64748b; }
    .mts-credit-name { color: #e2e8f0; font-weight: 500; }

    /* 遊戲教學彈窗 */
    .mts-modal.mts-modal-wide {
      width: min(92vw, 640px);
      max-height: 86vh;
      display: flex;
      flex-direction: column;
    }
    .mts-tut-tabs {
      display: flex;
      gap: 6px;
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .mts-tut-tab {
      flex: 1;
      min-width: 110px;
      padding: 8px 10px;
      background: #111827;
      border: 1px solid rgba(148, 163, 184, 0.24);
      color: #94a3b8;
      font-family: inherit;
      font-size: 12px;
      letter-spacing: 0.08em;
      cursor: pointer;
      transition: all 0.16s ease;
    }
    .mts-tut-tab:hover {
      border-color: rgba(56, 189, 248, 0.55);
      color: #e2e8f0;
    }
    .mts-tut-tab.active {
      background: rgba(56, 189, 248, 0.16);
      border-color: #38bdf8;
      color: #f8fafc;
      font-weight: 600;
    }
    .mts-tut-body {
      overflow-y: auto;
      padding-right: 4px;
      min-height: 270px;
      max-height: 52vh;
    }
    .mts-tut-panel {
      display: none;
      animation: mtsFadeIn 0.18s ease;
    }
    .mts-tut-panel.active {
      display: block;
    }
    @keyframes mtsFadeIn {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .mts-key-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 14px;
    }
    .mts-key-card {
      background: rgba(15, 23, 42, 0.72);
      border: 1px solid rgba(148, 163, 184, 0.18);
      padding: 10px 12px;
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .mts-kbd {
      min-width: 68px;
      text-align: center;
      padding: 5px 8px;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 12px;
      font-weight: 700;
      color: #38bdf8;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.4);
      border-radius: 3px;
      flex-shrink: 0;
    }
    .mts-key-desc {
      font-size: 12px;
      color: #cbd5e1;
      line-height: 1.5;
    }
    .mts-key-desc b {
      display: block;
      color: #f8fafc;
      font-size: 13px;
      margin-bottom: 2px;
    }
    .mts-skill-card {
      background: rgba(15, 23, 42, 0.72);
      border-left: 3px solid #38bdf8;
      border-top: 1px solid rgba(148, 163, 184, 0.14);
      border-right: 1px solid rgba(148, 163, 184, 0.14);
      border-bottom: 1px solid rgba(148, 163, 184, 0.14);
      padding: 10px 13px;
      margin-bottom: 9px;
      font-size: 12.5px;
      color: #cbd5e1;
      line-height: 1.6;
    }
    .mts-skill-card b {
      color: #f8fafc;
      font-size: 13px;
    }
    .mts-tut-note {
      font-size: 12px;
      color: #94a3b8;
      background: rgba(56, 189, 248, 0.08);
      border-left: 2px solid #38bdf8;
      padding: 9px 12px;
      line-height: 1.65;
    }
    .mts-tut-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid rgba(148, 163, 184, 0.14);
    }
    .mts-small-btn.primary {
      background: rgba(56, 189, 248, 0.22);
      border-color: #38bdf8;
      color: #f8fafc;
      font-weight: 600;
    }

    /* 載入畫面 */
    #mts-loading-view {
      position: relative;
      z-index: 2;
      display: none;
      flex-direction: column;
      align-items: center;
      width: min(92vw, 500px);
      text-align: center;
    }
    #mts-transform-canvas {
      width: 220px;
      height: 220px;
      border: 1px solid rgba(148, 163, 184, 0.2);
      background: rgba(10, 14, 22, 0.8);
      margin-bottom: 22px;
    }
    .mts-load-status {
      font-size: 13px;
      letter-spacing: 0.14em;
      color: #cbd5e1;
      margin-bottom: 10px;
    }
    .mts-progress-track {
      width: 100%;
      height: 4px;
      background: #1e293b;
      overflow: hidden;
      margin-bottom: 8px;
    }
    .mts-progress-fill {
      width: 0%;
      height: 100%;
      background: #38bdf8;
      transition: width 0.12s linear;
    }
    .mts-progress-pct {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 12px;
      color: #38bdf8;
      margin-bottom: 22px;
    }
    .mts-tip-box {
      font-size: 12px;
      color: #94a3b8;
      line-height: 1.7;
      padding: 12px 16px;
      border-left: 2px solid #38bdf8;
      background: rgba(15, 23, 42, 0.6);
      text-align: left;
      width: 100%;
    }
  `;
  document.head.appendChild(style);
}

function createOverlayDOM() {
  if (document.getElementById('mts-overlay')) return;

  const overlay = document.createElement('div');
  overlay.id = 'mts-overlay';
  overlay.innerHTML = `
    <canvas id="mts-bg-canvas"></canvas>
    <div class="mts-corner tl">DIM(V) = 3 // R³</div>
    <div class="mts-corner tr">DET(A) ≠ 0</div>
    <div class="mts-corner bl">BASIS { e₁, e₂, e₃ }</div>
    <div class="mts-corner br">BUILD 2026.12</div>

    <!-- 主選單視圖 -->
    <div id="mts-menu-view">
      <div class="mts-eyebrow">MATRIX SLAYER</div>
      <div class="mts-title-box">
        <h1 class="mts-title">矩陣獵魔人</h1>
      </div>
      <div class="mts-subtitle">線性代數 3D 動作專題</div>

      <nav class="mts-nav">
        <button class="mts-btn primary" id="mts-btn-start">
          <span>進入遊戲</span>
          <span class="mts-btn-tag">START</span>
        </button>
        <button class="mts-btn" id="mts-btn-tutorial">
          <span>遊戲教學</span>
          <span class="mts-btn-tag">GUIDE</span>
        </button>
        <button class="mts-btn" id="mts-btn-settings">
          <span>設定</span>
          <span class="mts-btn-tag">CONFIG</span>
        </button>
        <button class="mts-btn" id="mts-btn-lang">
          <span>語言</span>
          <span class="mts-btn-tag">ZH-TW</span>
        </button>
        <button class="mts-btn" id="mts-btn-credits">
          <span>製作名單</span>
          <span class="mts-btn-tag">CREDITS</span>
        </button>
        <button class="mts-btn" id="mts-btn-discord">
          <span>Discord</span>
          <span class="mts-btn-tag">COMMUNITY</span>
        </button>
      </nav>
    </div>

    <!-- 載入畫面視圖 -->
    <div id="mts-loading-view">
      <canvas id="mts-transform-canvas" width="220" height="220"></canvas>
      <div class="mts-load-status" id="mts-load-status">正在初始化基底向量空間...</div>
      <div class="mts-progress-track">
        <div class="mts-progress-fill" id="mts-progress-fill"></div>
      </div>
      <div class="mts-progress-pct" id="mts-progress-pct">0%</div>
      <div class="mts-tip-box" id="mts-tip-box"></div>
    </div>

    <!-- 設定彈窗 -->
    <div class="mts-modal-backdrop" id="mts-modal-settings">
      <div class="mts-modal">
        <div class="mts-modal-header">
          <h2 class="mts-modal-title">系統設定</h2>
          <button class="mts-close-x" data-close="mts-modal-settings">&times;</button>
        </div>

        <div class="mts-setting-row">
          <div class="mts-setting-label">
            <span>主音量</span>
            <span class="mts-setting-val" id="mts-val-volume">80%</span>
          </div>
          <input type="range" class="mts-range" id="mts-in-volume" min="0" max="100" step="5" />
        </div>

        <div class="mts-setting-row">
          <div class="mts-setting-label">
            <span>滑鼠視角靈敏度</span>
            <span class="mts-setting-val" id="mts-val-sens">1.0x</span>
          </div>
          <input type="range" class="mts-range" id="mts-in-sens" min="0.2" max="2.5" step="0.1" />
        </div>

        <div class="mts-setting-row">
          <div class="mts-setting-label">
            <span>視野廣度 (FOV)</span>
            <span class="mts-setting-val" id="mts-val-fov">65°</span>
          </div>
          <input type="range" class="mts-range" id="mts-in-fov" min="55" max="90" step="1" />
        </div>

        <div class="mts-select-row">
          <span>渲染畫質</span>
          <div class="mts-seg-group" id="mts-quality-group">
            <button type="button" class="mts-seg-btn" data-q="low">低</button>
            <button type="button" class="mts-seg-btn" data-q="medium">中</button>
            <button type="button" class="mts-seg-btn" data-q="high">高</button>
          </div>
        </div>

        <div class="mts-select-row">
          <span>顯示操作與座標 HUD</span>
          <div class="mts-seg-group" id="mts-hud-group">
            <button type="button" class="mts-seg-btn" data-hud="true">開啟</button>
            <button type="button" class="mts-seg-btn" data-hud="false">關閉</button>
          </div>
        </div>

        <div class="mts-modal-footer">
          <button type="button" class="mts-small-btn" id="mts-btn-reset-settings">恢復預設</button>
          <button type="button" class="mts-small-btn" data-close="mts-modal-settings">完成</button>
        </div>
      </div>
    </div>

    <!-- 語言彈窗（冷幽默） -->
    <div class="mts-modal-backdrop" id="mts-modal-lang">
      <div class="mts-modal">
        <div class="mts-modal-header">
          <h2 class="mts-modal-title">語言設定</h2>
          <button class="mts-close-x" data-close="mts-modal-lang">&times;</button>
        </div>
        <div class="mts-joke-body">
          <p class="mts-joke-big">只有中文。</p>
          <p class="mts-joke-sub">沒有其他語言，別按了。<br>線性代數已經夠難了。</p>
          <button type="button" class="mts-small-btn" data-close="mts-modal-lang">好吧</button>
        </div>
      </div>
    </div>

    <!-- Discord 彈窗（冷幽默） -->
    <div class="mts-modal-backdrop" id="mts-modal-discord">
      <div class="mts-modal">
        <div class="mts-modal-header">
          <h2 class="mts-modal-title">DISCORD 社群</h2>
          <button class="mts-close-x" data-close="mts-modal-discord">&times;</button>
        </div>
        <div class="mts-joke-body">
          <p class="mts-joke-big">沒有。</p>
          <p class="mts-joke-sub">這個專案沒有 Discord 伺服器。<br>請專心算特徵向量。</p>
          <button type="button" class="mts-small-btn" data-close="mts-modal-discord">瞭解</button>
        </div>
      </div>
    </div>

    <!-- 製作名單彈窗 -->
    <div class="mts-modal-backdrop" id="mts-modal-credits">
      <div class="mts-modal">
        <div class="mts-modal-header">
          <h2 class="mts-modal-title">製作名單</h2>
          <button class="mts-close-x" data-close="mts-modal-credits">&times;</button>
        </div>
        <div class="mts-credits-list">
          <div class="mts-credit-item">
            <span class="mts-credit-role">製作人員</span>
            <span class="mts-credit-name">我</span>
          </div>
          <div class="mts-credit-item">
            <span class="mts-credit-role">贊助商</span>
            <span class="mts-credit-name">無</span>
          </div>
          <div class="mts-credit-item">
            <span class="mts-credit-role">3D 引擎與渲染</span>
            <span class="mts-credit-name">Three.js WebGL</span>
          </div>
          <div class="mts-credit-item">
            <span class="mts-credit-role">程式合成音效</span>
            <span class="mts-credit-name">Web Audio API</span>
          </div>
          <div class="mts-credit-item" style="border-bottom:none;">
            <span class="mts-credit-role">特別感謝</span>
            <span class="mts-credit-name">雙子座</span>
          </div>
        </div>
        <div class="mts-modal-footer">
          <button type="button" class="mts-small-btn" data-close="mts-modal-credits">關閉</button>
        </div>
      </div>
    </div>

    <!-- 遊戲教學彈窗 -->
    <div class="mts-modal-backdrop" id="mts-modal-tutorial">
      <div class="mts-modal mts-modal-wide">
        <div class="mts-modal-header">
          <h2 class="mts-modal-title">遊戲教學 // HOW TO PLAY</h2>
          <button class="mts-close-x" data-close="mts-modal-tutorial">&times;</button>
        </div>

        <div class="mts-tut-tabs" id="mts-tut-tabs">
          <button type="button" class="mts-tut-tab active" data-tut="0">1. 基礎操作</button>
          <button type="button" class="mts-tut-tab" data-tut="1">2. 矩陣技能</button>
          <button type="button" class="mts-tut-tab" data-tut="2">3. Boss 三階段</button>
          <button type="button" class="mts-tut-tab" data-tut="3">4. 實戰技巧</button>
        </div>

        <div class="mts-tut-body">
          <!-- 分頁 1：基礎操作 -->
          <div class="mts-tut-panel active" data-tut-panel="0">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:10px 12px;margin-bottom:12px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.28);font-size:12px;color:#e2e8f0;text-align:center;">
              <div style="flex:1;"><b style="color:#38bdf8;">① 第 1–4 波</b><br><span style="font-size:11px;color:#94a3b8;">清除洞口魔物</span></div>
              <div style="color:#64748b;">➜</div>
              <div style="flex:1;"><b style="color:#f59e0b;">② Boss 一階</b><br><span style="font-size:11px;color:#94a3b8;">技能破 3 水晶</span></div>
              <div style="color:#64748b;">➜</div>
              <div style="flex:1;"><b style="color:#c084fc;">③ Boss 二階</b><br><span style="font-size:11px;color:#94a3b8;">對齊藍紫網格</span></div>
              <div style="color:#64748b;">➜</div>
              <div style="flex:1;"><b style="color:#fde047;">④ 最終一擊</b><br><span style="font-size:11px;color:#94a3b8;">找特徵軸長按 F</span></div>
            </div>
            <div class="mts-key-grid">
              <div class="mts-key-card">
                <span class="mts-kbd">W A S D</span>
                <div class="mts-key-desc"><b>移動走位</b>在要塞廣場靈活閃避</div>
              </div>
              <div class="mts-key-card">
                <span class="mts-kbd">滑鼠左鍵</span>
                <div class="mts-key-desc"><b>發射魔法彈</b>普攻輸出／Stage 3 試射</div>
              </div>
              <div class="mts-key-card">
                <span class="mts-kbd">Space / Shift</span>
                <div class="mts-key-desc"><b>無敵翻滾</b>躲過衝鋒、跳壓與反彈彈</div>
              </div>
              <div class="mts-key-card">
                <span class="mts-kbd">E S C</span>
                <div class="mts-key-desc"><b>暫停選單</b>調整音量與畫質模式</div>
              </div>
            </div>
            <div class="mts-tut-note">
              <span style="color:#94a3b8;">展示快捷鍵：<b style="color:#e2e8f0;">N</b> 跳至下一波 ｜ <b style="color:#e2e8f0;">B</b> 召喚／傳送 Boss ｜ <b style="color:#e2e8f0;">P</b> 直接測試二階領域展開</span>
            </div>
          </div>

          <!-- 分頁 2：矩陣技能 -->
          <div class="mts-tut-panel" data-tut-panel="1">
            <div class="mts-key-grid" style="margin-bottom:10px;">
              <div class="mts-skill-card" style="border-left-color:#38bdf8;margin-bottom:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                  <b style="color:#38bdf8;">↻ Q 空間旋風</b>
                  <span style="font-size:11px;color:#7dd3fc;">旋轉 R(90°)</span>
                </div>
                將魔物轉向 90° ＋ <b style="color:#f8fafc;">打斷攻擊</b>
              </div>
              <div class="mts-skill-card" style="border-left-color:#34d399;margin-bottom:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                  <b style="color:#34d399;">⧄ E 空間撕裂</b>
                  <span style="font-size:11px;color:#6ee7b7;">錯切 Sh</span>
                </div>
                使目標斜切變形 ＋ <b style="color:#f8fafc;">移動緩速</b>
              </div>
              <div class="mts-skill-card" style="border-left-color:#f43f5e;margin-bottom:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                  <b style="color:#f43f5e;">⇅ R 鏡像反轉</b>
                  <span style="font-size:11px;color:#fda4af;">反射 det=-1</span>
                </div>
                上下鏡像翻轉 ＋ <b style="color:#f8fafc;">強緩速＆斷招</b>
              </div>
              <div class="mts-skill-card" style="border-left-color:#facc15;margin-bottom:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                  <b style="color:#facc15;">⬓ F 降維重擊</b>
                  <span style="font-size:11px;color:#fef08a;">投影 det=0</span>
                </div>
                壓扁成 2D 平面 ＋ <b style="color:#f8fafc;">原地定身</b>
              </div>
            </div>
            <div class="mts-tut-note">
              <b style="color:#f8fafc;">✦ 重要提醒：</b><br />
              • <b>T 鍵</b>：將敵人或 Stage 2 空間矩陣重置為單位矩陣 <b>I</b>。<br />
              • Boss 本體免疫變形技能，但 <b>Stage I 的三座水晶柱必須用 Q / E / R / F 才能一擊震碎！</b>
            </div>
          </div>

          <!-- 分頁 3：Boss 三階段 -->
          <div class="mts-tut-panel" data-tut-panel="2">
            <div class="mts-skill-card" style="border-left-color:#f59e0b;">
              <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                <b style="color:#fbbf24;">STAGE I｜破水晶降維（100% → 50% HP）</b>
                <span style="font-size:11px;color:#fde68a;">rank: 3 → 2 → 1 → 0</span>
              </div>
              • 打到護盾子彈會<b>反彈打自己</b>！普攻打水晶無效。<br />
              • <b style="color:#fef3c7;">怎麼打：</b>靠近紅／綠／藍水晶按 <b>Q/E/R/F</b> 震碎 → 護盾從「3D球 → 2D面 → 1D柱 → 碎裂」，繞開護盾直接射 Boss！（水晶 30 秒重生）
            </div>
            <div class="mts-skill-card" style="border-left-color:#a855f7;">
              <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                <b style="color:#c084fc;">STAGE II｜領域展開與校準（50% → 15% HP）</b>
                <span style="font-size:11px;color:#e9d5ff;">B · A ≈ I</span>
              </div>
              • 進入無限矩陣虛空，子彈會受空間矩陣偏折。<br />
              • <b style="color:#f3e8ff;">怎麼打：</b>施放 <b>Q / E / R / F</b>（或 <b>T</b> 重置）讓<b>藍色箭頭對齊紫色網格</b>校準空間，子彈立刻變藍且大幅增傷！
            </div>
            <div class="mts-skill-card" style="border-left-color:#38bdf8;">
              <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
                <b style="color:#38bdf8;">STAGE III｜特徵向量終結技（≤ 15% HP）</b>
                <span style="font-size:11px;color:#bae6fd;">A · v = 3v</span>
              </div>
              • 退到火焰紅圈外，先按<b>滑鼠左鍵試射</b>觀察兩條軌跡。<br />
              • <b style="color:#e0f2fe;">怎麼打：</b>找到<b>完全重疊不偏轉且指向 Boss 的方向</b>，對準後<b>長按 F 鍵蓄力 3 秒</b>發動必殺光束！
            </div>
          </div>

          <!-- 分頁 4：實戰技巧 -->
          <div class="mts-tut-panel" data-tut-panel="3">
            <div class="mts-skill-card" style="border-left-color:#ef4444;">
              <b>⚡ 看地面預警立刻側翻（Space / Shift）</b><br />
              • <b>紅／紫長條路徑</b>＝Boss 衝鋒突襲 → 往左右翻滾。<br />
              • <b>蓄力填滿紅圈</b>＝Boss 躍空重壓／巨岩砸落 → 滿圈瞬間翻滾無敵閃避。
            </div>
            <div class="mts-skill-card" style="border-left-color:#22c55e;">
              <b>🎯 菁英怪應對（第 3–4 波東門出場）</b><br />
              狂戰哥布林會跳劈、死靈法師會瞬移招骷髏；先丟 <b>F 定身</b>或 <b>R 打斷</b>最安全。
            </div>
            <div class="mts-skill-card" style="border-left-color:#38bdf8;">
              <b>💀 陣亡選項與畫質切換</b><br />
              血量歸零會跳出 <b>YOU DIED</b> 選單，可選「重打本階段」、「接續試煉」或「重新開始」；隨時按 <b>ESC</b> 可暫停與調整音量／畫質。
            </div>
          </div>
        </div>

        <div class="mts-tut-footer">
          <div style="display:flex;gap:8px;">
            <button type="button" class="mts-small-btn" id="mts-tut-prev">上一頁</button>
            <button type="button" class="mts-small-btn" id="mts-tut-next">下一頁</button>
          </div>
          <div>
            <button type="button" class="mts-small-btn primary" data-close="mts-modal-tutorial">我知道了（關閉）</button>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
}

// 背景幾何基底網格動畫
function startBackgroundGrid() {
  const canvas = document.getElementById('mts-bg-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  let t = 0;
  function draw() {
    if (isOverlayDismissed) return;
    t += 0.008;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const step = 56;
    const shear = Math.sin(t) * 0.14;

    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 1;

    for (let x = -w; x <= w; x += step) {
      ctx.beginPath();
      ctx.moveTo(cx + x - h * shear, 0);
      ctx.lineTo(cx + x + h * shear, h);
      ctx.stroke();
    }
    for (let y = -h; y <= h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, cy + y - w * shear * 0.4);
      ctx.lineTo(w, cy + y + w * shear * 0.4);
      ctx.stroke();
    }

    // 繪製原點基底向量 e1, e2
    const vecLen = 78;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + vecLen, cy + vecLen * shear * 0.4);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(248, 113, 113, 0.38)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + vecLen * shear, cy - vecLen);
    ctx.stroke();

    bgAnimFrameId = requestAnimationFrame(draw);
  }
  draw();
}

// 載入畫面：A = [[1, 2], [2, 1]] 單位正方形線性變換與 λ = 3 特徵向量演示
function startLoadingSequence(onComplete) {
  const menuView = document.getElementById('mts-menu-view');
  const loadView = document.getElementById('mts-loading-view');
  const canvas = document.getElementById('mts-transform-canvas');
  const statusEl = document.getElementById('mts-load-status');
  const fillEl = document.getElementById('mts-progress-fill');
  const pctEl = document.getElementById('mts-progress-pct');
  const tipEl = document.getElementById('mts-tip-box');

  const tips = [
    '代數提示：首領 Stage 1 會依三座基底祭壇的線性獨立性決定護盾維度，利用技能改變矩陣秩 rank(M) 即可破盾。',
    '代數提示：首領 Stage 2 空間會產生線性扭曲，調整藍線矩陣 B 對齊紫線矩陣 A（使 B⁻¹A = I）可解除子彈偏折。',
    '代數提示：首領 Stage 3 鎖定矩陣 A = [[1, 2], [2, 1]]，在火圈外用普攻尋找 λ = 3 正向特徵向量，再長按 F 蓄力 3 秒擊殺。'
  ];
  tipEl.textContent = tips[Math.floor(Math.random() * tips.length)];

  menuView.style.display = 'none';
  loadView.style.display = 'flex';

  const ctx = canvas.getContext('2d');
  const startTime = performance.now();
  const totalDuration = 1750; // 1.75 秒流暢過渡

  function renderFrame(now) {
    const elapsed = now - startTime;
    const rawProgress = Math.min(1, elapsed / totalDuration);
    // 平滑緩動進度
    const progress = 1 - Math.pow(1 - rawProgress, 2.2);
    const pct = Math.round(progress * 100);

    fillEl.style.width = `${pct}%`;
    pctEl.textContent = `${pct}%`;

    if (pct < 28) {
      statusEl.textContent = '正在初始化基底向量空間 R³...';
    } else if (pct < 58) {
      statusEl.textContent = '載入古代巨石遺跡與巫師拜倫骨架...';
    } else if (pct < 86) {
      statusEl.textContent = '計算特徵值 λ = 3 與 Householder 反射矩陣...';
    } else {
      statusEl.textContent = '矩陣同步完成，準備進入戰場';
    }

    // 繪製 2D 線性變換動畫
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const scale = 34;

    ctx.clearRect(0, 0, w, h);

    // 十字座標軸
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(16, cy);
    ctx.lineTo(w - 16, cy);
    ctx.moveTo(cx, 16);
    ctx.lineTo(cx, h - 16);
    ctx.stroke();

    // 特徵向量方向 v1 = (1, 1) (λ = 3, 青色)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx - 75, cy + 75);
    ctx.lineTo(cx + 75, cy - 75);
    ctx.stroke();
    ctx.setLineDash([]);

    // 單位正方形經由 I -> (1-s)I + s*A_visual 變換
    const s = Math.sin(progress * Math.PI * 0.5) * 0.65;
    const m00 = 1 + s * 0.45;
    const m01 = s * 0.75;
    const m10 = s * 0.75;
    const m11 = 1 + s * 0.45;

    const pts = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1]
    ].map(([x, y]) => {
      const tx = m00 * x + m01 * y;
      const ty = m10 * x + m11 * y;
      return [cx + tx * scale, cy - ty * scale];
    });

    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 標記 λ = 3 延伸向量
    const evLen = (1 + progress * 0.85) * scale;
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + evLen, cy - evLen);
    ctx.stroke();

    if (rawProgress < 1) {
      loadAnimFrameId = requestAnimationFrame(renderFrame);
    } else {
      playUiClick(780, 0.09, 0.08);
      setTimeout(() => {
        dismissOverlay(onComplete);
      }, 220);
    }
  }

  loadAnimFrameId = requestAnimationFrame(renderFrame);
}

function dismissOverlay(onComplete) {
  if (isOverlayDismissed) return;
  isOverlayDismissed = true;

  if (bgAnimFrameId) cancelAnimationFrame(bgAnimFrameId);
  if (loadAnimFrameId) cancelAnimationFrame(loadAnimFrameId);

  const overlay = document.getElementById('mts-overlay');
  const settings = getGameSettings();

  if (overlay) {
    overlay.classList.add('mts-fade-out');
    setTimeout(() => {
      overlay.remove();
    }, 600);
  }

  window.dispatchEvent(new CustomEvent('matrix:gameReady', { detail: settings }));
  if (typeof onComplete === 'function') {
    onComplete(settings);
  }
}

function syncSettingsUI() {
  const volIn = document.getElementById('mts-in-volume');
  const sensIn = document.getElementById('mts-in-sens');
  const fovIn = document.getElementById('mts-in-fov');
  if (!volIn) return;

  volIn.value = currentSettings.volume;
  document.getElementById('mts-val-volume').textContent = `${currentSettings.volume}%`;

  sensIn.value = currentSettings.sensitivity;
  document.getElementById('mts-val-sens').textContent = `${Number(currentSettings.sensitivity).toFixed(1)}x`;

  fovIn.value = currentSettings.fov;
  document.getElementById('mts-val-fov').textContent = `${currentSettings.fov}°`;

  document.querySelectorAll('#mts-quality-group .mts-seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.q === currentSettings.quality);
  });

  document.querySelectorAll('#mts-hud-group .mts-seg-btn').forEach((btn) => {
    btn.classList.toggle('active', String(currentSettings.showHud) === btn.dataset.hud);
  });
}

function bindEvents(onReady) {
  const openModal = (id) => {
    playUiClick(580, 0.04, 0.06);
    if (id === 'mts-modal-settings') syncSettingsUI();
    document.getElementById(id)?.classList.add('open');
  };

  const closeModal = (id) => {
    playUiClick(420, 0.04, 0.05);
    document.getElementById(id)?.classList.remove('open');
  };

  document.getElementById('mts-btn-start')?.addEventListener('click', () => {
    playUiClick(660, 0.07, 0.08);
    startLoadingSequence(onReady);
  });

  document.getElementById('mts-btn-tutorial')?.addEventListener('click', () => openModal('mts-modal-tutorial'));
  document.getElementById('mts-btn-settings')?.addEventListener('click', () => openModal('mts-modal-settings'));
  document.getElementById('mts-btn-lang')?.addEventListener('click', () => openModal('mts-modal-lang'));
  document.getElementById('mts-btn-credits')?.addEventListener('click', () => openModal('mts-modal-credits'));
  document.getElementById('mts-btn-discord')?.addEventListener('click', () => openModal('mts-modal-discord'));

  // 遊戲教學分頁切換與立即開始
  let tutIndex = 0;
  const tutTabs = Array.from(document.querySelectorAll('#mts-tut-tabs .mts-tut-tab'));
  const tutPanels = Array.from(document.querySelectorAll('[data-tut-panel]'));
  const tutPrevBtn = document.getElementById('mts-tut-prev');
  const tutNextBtn = document.getElementById('mts-tut-next');

  const setTutTab = (idx) => {
    tutIndex = Math.max(0, Math.min(tutPanels.length - 1, idx));
    tutTabs.forEach((tab, i) => tab.classList.toggle('active', i === tutIndex));
    tutPanels.forEach((panel, i) => panel.classList.toggle('active', i === tutIndex));
    if (tutPrevBtn) tutPrevBtn.style.opacity = tutIndex === 0 ? '0.45' : '1';
    if (tutNextBtn) tutNextBtn.style.opacity = tutIndex === tutPanels.length - 1 ? '0.45' : '1';
  };

  tutTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      playUiClick(540, 0.035, 0.05);
      setTutTab(Number(tab.dataset.tut) || 0);
    });
  });
  tutPrevBtn?.addEventListener('click', () => {
    if (tutIndex > 0) {
      playUiClick(480, 0.035, 0.05);
      setTutTab(tutIndex - 1);
    }
  });
  tutNextBtn?.addEventListener('click', () => {
    if (tutIndex < tutPanels.length - 1) {
      playUiClick(580, 0.035, 0.05);
      setTutTab(tutIndex + 1);
    }
  });
  setTutTab(0);

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.querySelectorAll('.mts-modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });

  // 設定即時變更
  document.getElementById('mts-in-volume')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    saveSettings({ volume: val });
    document.getElementById('mts-val-volume').textContent = `${val}%`;
  });

  document.getElementById('mts-in-sens')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    saveSettings({ sensitivity: val });
    document.getElementById('mts-val-sens').textContent = `${val.toFixed(1)}x`;
  });

  document.getElementById('mts-in-fov')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    saveSettings({ fov: val });
    document.getElementById('mts-val-fov').textContent = `${val}°`;
  });

  document.querySelectorAll('#mts-quality-group .mts-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      playUiClick(540, 0.035, 0.05);
      saveSettings({ quality: btn.dataset.q });
      syncSettingsUI();
    });
  });

  document.querySelectorAll('#mts-hud-group .mts-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      playUiClick(540, 0.035, 0.05);
      saveSettings({ showHud: btn.dataset.hud === 'true' });
      syncSettingsUI();
    });
  });

  document.getElementById('mts-btn-reset-settings')?.addEventListener('click', () => {
    playUiClick(460, 0.05, 0.06);
    saveSettings({ ...DEFAULT_SETTINGS });
    syncSettingsUI();
  });
}

export function initTitleScreen({ onReady } = {}) {
  injectStyles();
  createOverlayDOM();
  syncSettingsUI();
  bindEvents(onReady);
  startBackgroundGrid();
}