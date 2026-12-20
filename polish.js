// polish.js — 動作遊戲打擊感回饋（鏡頭震動 / 準星命中標記 / 受傷紅暈 / 飄浮傷害數字）與 ESC 暫停選單

const _projVec = new THREE.Vector3();

let cameraRef = null;
let paused = false;
let pauseOverlayEl = null;
let hitMarkerEl = null;
let hitMarkerTimer = null;
let vignetteEl = null;
let vignetteTimer = null;
let escHintEl = null;
let pauseChangeCb = null;
let rendererDomRef = null;
let ignoreNextUnlock = false;

const shakeState = {
  intensity: 0,
  duration: 0,
  remaining: 0
};

const activeDmgNumbers = [];
const MAX_DMG_NUMBERS = 16;

// 全域通關統計（供通關結算卡片顯示）
const runStats = {
  startTimeMs: 0,
  pausedAccumMs: 0,
  pauseStartedMs: 0,
  kills: 0,
  totalDamage: 0,
  deaths: 0,
  getElapsedSeconds() {
    if (!this.startTimeMs) return 0;
    const now = this.pauseStartedMs || performance.now();
    return Math.max(0, (now - this.startTimeMs - this.pausedAccumMs) / 1000);
  }
};

if (typeof window !== 'undefined') {
  window.__MATRIX_RUN_STATS__ = runStats;
}

export function startRunStatsTimer() {
  runStats.startTimeMs = performance.now();
  runStats.pausedAccumMs = 0;
  runStats.pauseStartedMs = 0;
  runStats.kills = 0;
  runStats.totalDamage = 0;
  runStats.deaths = 0;
  if (escHintEl) escHintEl.style.display = 'block';
}

export function isGamePaused() {
  return paused;
}

export function triggerCameraShake(intensity = 0.25, duration = 0.22) {
  if (intensity >= shakeState.intensity || shakeState.remaining <= 0) {
    shakeState.intensity = Math.min(1.1, intensity);
    shakeState.duration = Math.max(0.08, duration);
    shakeState.remaining = Math.max(shakeState.remaining, duration);
  }
}

export function updateCameraShake(camera, dt) {
  if (!camera || shakeState.remaining <= 0) return;
  shakeState.remaining = Math.max(0, shakeState.remaining - dt);
  const ratio = shakeState.duration > 0 ? shakeState.remaining / shakeState.duration : 0;
  const amp = shakeState.intensity * ratio * ratio;
  if (amp > 0.0005) {
    camera.position.x += (Math.random() * 2 - 1) * amp;
    camera.position.y += (Math.random() * 2 - 1) * amp * 0.85;
    camera.position.z += (Math.random() * 2 - 1) * amp;
  }
  if (shakeState.remaining <= 0) {
    shakeState.intensity = 0;
  }
}

export function triggerHitMarker(style = 'normal') {
  if (!hitMarkerEl) return;
  const color =
    style === 'crit'
      ? '#facc15'
      : style === 'boss'
        ? '#c084fc'
        : style === 'immune'
          ? '#94a3b8'
          : '#f8fafc';
  const scale = style === 'crit' ? 1.38 : style === 'boss' ? 1.18 : 1.0;

  hitMarkerEl.style.setProperty('--hm-color', color);
  hitMarkerEl.style.opacity = '1';
  hitMarkerEl.style.transform = `translate(-50%, -50%) scale(${scale})`;

  if (hitMarkerTimer) clearTimeout(hitMarkerTimer);
  hitMarkerTimer = setTimeout(() => {
    if (hitMarkerEl) {
      hitMarkerEl.style.opacity = '0';
      hitMarkerEl.style.transform = 'translate(-50%, -50%) scale(0.75)';
    }
  }, style === 'crit' ? 210 : 130);
}

export function triggerDamageVignette(heavy = false) {
  if (!vignetteEl) return;
  vignetteEl.style.boxShadow = heavy
    ? 'inset 0 0 150px 58px rgba(185, 28, 28, 0.88)'
    : 'inset 0 0 110px 36px rgba(185, 28, 28, 0.68)';
  vignetteEl.style.opacity = '1';

  if (vignetteTimer) clearTimeout(vignetteTimer);
  vignetteTimer = setTimeout(() => {
    if (vignetteEl) vignetteEl.style.opacity = '0';
  }, heavy ? 280 : 170);
}

export function spawnDamageNumber(worldPos, text, style = 'normal') {
  if (!cameraRef || !worldPos || typeof document === 'undefined') return;

  _projVec.set(worldPos.x, (worldPos.y || 0) + 1.8, worldPos.z);
  _projVec.project(cameraRef);
  if (_projVec.z > 1) return; // 在鏡頭後方不顯示

  const sx = (_projVec.x * 0.5 + 0.5) * window.innerWidth + (Math.random() - 0.5) * 26;
  const sy = (-_projVec.y * 0.5 + 0.5) * window.innerHeight + (Math.random() - 0.5) * 14;

  // 控制最大同時顯示數量以確保高 FPS
  while (activeDmgNumbers.length >= MAX_DMG_NUMBERS) {
    const oldest = activeDmgNumbers.shift();
    if (oldest && oldest.el.parentNode) oldest.el.parentNode.removeChild(oldest.el);
  }

  const el = document.createElement('div');
  const color =
    style === 'crit'
      ? '#fde047'
      : style === 'boss'
        ? '#e879f9'
        : style === 'immune'
          ? '#cbd5e1'
          : '#f8fafc';
  const fontSize = style === 'crit' ? '26px' : style === 'boss' ? '20px' : style === 'immune' ? '14px' : '17px';

  el.textContent = String(text);
  el.style.cssText = `
    position: fixed;
    left: ${Math.round(sx)}px;
    top: ${Math.round(sy)}px;
    transform: translate(-50%, -50%) scale(0.85);
    pointer-events: none;
    z-index: 44;
    font-family: 'Cinzel', 'Noto Serif TC', Georgia, serif;
    font-weight: 700;
    font-size: ${fontSize};
    color: ${color};
    text-shadow: 0 2px 6px rgba(0,0,0,0.92), 0 0 12px ${color}88;
    opacity: 1;
    transition: transform 0.65s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.65s ease;
    will-change: transform, opacity;
  `;
  document.body.appendChild(el);

  const entry = { el };
  activeDmgNumbers.push(entry);

  requestAnimationFrame(() => {
    el.style.transform = `translate(-50%, -${style === 'crit' ? 68 : 46}px) scale(${style === 'crit' ? 1.18 : 1.0})`;
    el.style.opacity = '0';
  });

  setTimeout(() => {
    const idx = activeDmgNumbers.indexOf(entry);
    if (idx !== -1) activeDmgNumbers.splice(idx, 1);
    if (el.parentNode) el.parentNode.removeChild(el);
  }, 680);
}

function isVictoryVisible() {
  const v = document.getElementById('boss-victory-overlay');
  const d = document.getElementById('player-death-overlay');
  return Boolean(
    (v && v.style.display !== 'none') ||
    d ||
    window.__MATRIX_PLAYER_DEAD__ ||
    window.__MATRIX_AWAITING_CONFIRM__
  );
}

export function setGamePaused(nextPaused, requestLockOnResume = false) {
  if (!window.__MATRIX_GAME_STARTED__ || isVictoryVisible()) return;
  if (paused === nextPaused) return;
  paused = nextPaused;

  if (paused) {
    runStats.pauseStartedMs = performance.now();
    if (pauseOverlayEl) pauseOverlayEl.style.display = 'flex';
    if (escHintEl) escHintEl.style.display = 'none';
    if (document.pointerLockElement) {
      ignoreNextUnlock = true;
      document.exitPointerLock?.();
    }
  } else {
    if (runStats.pauseStartedMs) {
      runStats.pausedAccumMs += performance.now() - runStats.pauseStartedMs;
      runStats.pauseStartedMs = 0;
    }
    if (pauseOverlayEl) pauseOverlayEl.style.display = 'none';
    if (escHintEl) escHintEl.style.display = 'block';
    if (requestLockOnResume && rendererDomRef) {
      try {
        Promise.resolve(rendererDomRef.requestPointerLock?.()).catch(() => {});
      } catch {
        // 忽略自動鎖定被拒絕
      }
    }
  }

  if (typeof pauseChangeCb === 'function') {
    pauseChangeCb(paused);
  }
}

export function initGamePolish({ camera, rendererDom, onPauseChange, onVolumeChange, onQualityChange }) {
  cameraRef = camera;
  rendererDomRef = rendererDom;
  pauseChangeCb = onPauseChange;

  if (typeof window !== 'undefined') {
    window.triggerCameraShake = triggerCameraShake;
    window.triggerHitMarker = triggerHitMarker;
    window.triggerDamageVignette = triggerDamageVignette;
    window.spawnDamageNumber = spawnDamageNumber;
    window.setGamePaused = setGamePaused;
  }

  if (typeof document === 'undefined') return;

  // 1. 準星命中標記（四向斜十字）
  if (!document.getElementById('hit-marker-el')) {
    const styleEl = document.createElement('style');
    styleEl.textContent = `
      #hit-marker-el {
        position: fixed;
        left: 50%;
        top: 50%;
        width: 26px;
        height: 26px;
        transform: translate(-50%, -50%) scale(0.75);
        pointer-events: none;
        z-index: 46;
        opacity: 0;
        transition: opacity 0.1s ease, transform 0.1s ease;
        --hm-color: #f8fafc;
      }
      #hit-marker-el span {
        position: absolute;
        left: 50%;
        top: 50%;
        width: 8px;
        height: 2px;
        background: var(--hm-color);
        box-shadow: 0 0 6px var(--hm-color);
        border-radius: 1px;
      }
      #hit-marker-el span:nth-child(1) { transform: translate(-50%, -50%) rotate(45deg) translateX(-8px); }
      #hit-marker-el span:nth-child(2) { transform: translate(-50%, -50%) rotate(45deg) translateX(8px); }
      #hit-marker-el span:nth-child(3) { transform: translate(-50%, -50%) rotate(-45deg) translateX(-8px); }
      #hit-marker-el span:nth-child(4) { transform: translate(-50%, -50%) rotate(-45deg) translateX(8px); }
    `;
    document.head.appendChild(styleEl);

    hitMarkerEl = document.createElement('div');
    hitMarkerEl.id = 'hit-marker-el';
    hitMarkerEl.innerHTML = '<span></span><span></span><span></span><span></span>';
    document.body.appendChild(hitMarkerEl);
  }

  // 2. 玩家受傷紅邊閃爍層
  if (!document.getElementById('damage-vignette-el')) {
    vignetteEl = document.createElement('div');
    vignetteEl.id = 'damage-vignette-el';
    vignetteEl.style.cssText = `
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 43;
      opacity: 0;
      transition: opacity 0.22s ease;
      box-shadow: inset 0 0 110px 36px rgba(185, 28, 28, 0.68);
    `;
    document.body.appendChild(vignetteEl);
  }

  // 3. 左下角極簡 ESC 暫停提示
  if (!document.getElementById('esc-pause-hint')) {
    escHintEl = document.createElement('div');
    escHintEl.id = 'esc-pause-hint';
    escHintEl.style.cssText = `
      position: fixed;
      left: 20px;
      bottom: 18px;
      z-index: 25;
      display: none;
      pointer-events: none;
      font-family: 'Cinzel', 'Noto Serif TC', Georgia, serif;
      font-size: 11px;
      letter-spacing: 0.14em;
      color: rgba(223, 193, 125, 0.72);
      text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
    `;
    escHintEl.textContent = '[ESC] 暫停選單 / 操作說明';
    document.body.appendChild(escHintEl);
  }

  // 4. 艾爾登風格 ESC 暫停選單
  if (!document.getElementById('pause-menu-overlay')) {
    pauseOverlayEl = document.createElement('div');
    pauseOverlayEl.id = 'pause-menu-overlay';
    pauseOverlayEl.style.cssText = `
      position: fixed;
      inset: 0;
      z-index: 75;
      display: none;
      align-items: center;
      justify-content: center;
      background: radial-gradient(circle at center, rgba(12, 10, 8, 0.76) 0%, rgba(4, 3, 3, 0.92) 100%);
      backdrop-filter: blur(4px);
      font-family: 'Cinzel', 'Noto Serif TC', Georgia, serif;
      color: #f3e8d2;
    `;
    const curVol = Math.round(
      (typeof window.__MATRIX_MASTER_VOLUME__ === 'number' ? window.__MATRIX_MASTER_VOLUME__ : 0.7) * 100
    );

    pauseOverlayEl.innerHTML = `
      <div style="width:min(520px,90vw);padding:30px 32px;background:rgba(12,10,9,0.94);border:1px solid rgba(223,193,125,0.45);box-shadow:0 0 42px rgba(0,0,0,0.85), inset 0 0 24px rgba(223,193,125,0.06);text-align:center;">
        <div style="font-size:11px;letter-spacing:0.42em;color:#9c824a;margin-bottom:6px;">TRIAL SUSPENDED</div>
        <h2 style="margin:0 0 18px 0;font-size:28px;font-weight:600;letter-spacing:0.24em;color:#dfc17d;text-shadow:0 0 18px rgba(223,193,125,0.35);">
          試煉暫停
        </h2>
        <div style="height:1px;background:linear-gradient(90deg,transparent,rgba(223,193,125,0.55),transparent);margin-bottom:20px;"></div>

        <div style="display:flex;gap:12px;justify-content:center;margin-bottom:22px;">
          <button id="pause-resume-btn" style="flex:1;padding:11px 18px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.18em;color:#0c0a09;background:linear-gradient(180deg,#efe0b9,#c5a059);border:1px solid #fffbeb;cursor:pointer;box-shadow:0 0 14px rgba(223,193,125,0.35);">
            繼續試煉
          </button>
          <button id="pause-restart-btn" style="flex:1;padding:11px 18px;font-family:inherit;font-size:14px;font-weight:600;letter-spacing:0.18em;color:#e7dcc6;background:rgba(38,31,24,0.92);border:1px solid rgba(223,193,125,0.45);cursor:pointer;">
            重新開始
          </button>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 14px;margin-bottom:12px;background:rgba(255,255,255,0.03);border:1px solid rgba(223,193,125,0.18);font-size:12px;">
          <span style="letter-spacing:0.14em;color:#d6c6a5;">主音量</span>
          <input id="pause-volume-slider" type="range" min="0" max="100" value="${curVol}" style="flex:1;accent-color:#dfc17d;cursor:pointer;" />
          <span id="pause-volume-label" style="width:42px;text-align:right;color:#dfc17d;">${curVol}%</span>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;margin-bottom:18px;background:rgba(255,255,255,0.03);border:1px solid rgba(223,193,125,0.18);font-size:12px;">
          <span style="letter-spacing:0.12em;color:#d6c6a5;">畫質模式</span>
          <div style="display:flex;gap:6px;">
            <button class="pause-q-btn" data-q="low" style="padding:4px 10px;font-family:inherit;font-size:11px;color:#e7dcc6;background:rgba(38,31,24,0.9);border:1px solid rgba(223,193,125,0.35);cursor:pointer;">60FPS 優先</button>
            <button class="pause-q-btn" data-q="medium" style="padding:4px 10px;font-family:inherit;font-size:11px;color:#e7dcc6;background:rgba(38,31,24,0.9);border:1px solid rgba(223,193,125,0.35);cursor:pointer;">平衡</button>
            <button class="pause-q-btn" data-q="high" style="padding:4px 10px;font-family:inherit;font-size:11px;color:#0c0a09;background:#dfc17d;border:1px solid #fffbeb;cursor:pointer;">高畫質</button>
          </div>
        </div>

        <div style="text-align:left;padding:14px 16px;background:rgba(255,255,255,0.025);border:1px solid rgba(223,193,125,0.18);font-size:12px;line-height:1.9;color:#cfc3ab;">
          <div style="font-size:11px;letter-spacing:0.22em;color:#dfc17d;margin-bottom:6px;text-align:center;">操作按鍵一覽</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;">
            <div><b style="color:#fef3c7;">WASD</b>：移動角色</div>
            <div><b style="color:#fef3c7;">滑鼠左鍵</b>：射擊魔法彈</div>
            <div><b style="color:#fef3c7;">Shift / Space</b>：無敵翻滾</div>
            <div><b style="color:#fef3c7;">Q / E / R / F</b>：線性變換技能</div>
            <div><b style="color:#fef3c7;">T</b>：重置敵人 / 空間矩陣</div>
            <div><b style="color:#fef3c7;">Stage 3 長按 F</b>：特徵向量終結技</div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(pauseOverlayEl);

    const resumeBtn = document.getElementById('pause-resume-btn');
    const restartBtn = document.getElementById('pause-restart-btn');
    const volSlider = document.getElementById('pause-volume-slider');
    const volLabel = document.getElementById('pause-volume-label');

    resumeBtn?.addEventListener('click', () => {
      setGamePaused(false, true);
    });
    restartBtn?.addEventListener('click', () => {
      window.location.reload();
    });
    volSlider?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      if (volLabel) volLabel.textContent = `${pct}%`;
      const vol = Math.max(0, Math.min(1, pct / 100));
      window.__MATRIX_MASTER_VOLUME__ = vol;
      if (typeof onVolumeChange === 'function') onVolumeChange(vol);
    });

    const qBtns = pauseOverlayEl.querySelectorAll('.pause-q-btn');
    qBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-q');
        qBtns.forEach((b) => {
          const active = b === btn;
          b.style.background = active ? '#dfc17d' : 'rgba(38,31,24,0.9)';
          b.style.color = active ? '#0c0a09' : '#e7dcc6';
          b.style.borderColor = active ? '#fffbeb' : 'rgba(223,193,125,0.35)';
        });
        if (typeof onQualityChange === 'function') onQualityChange(mode);
      });
    });
  }

  // ESC 鍵切換暫停 + Pointer Lock 解除時自動進入暫停（防止 ESC 解鎖時被怪物白打）
  document.addEventListener('pointerlockchange', () => {
    if (ignoreNextUnlock) {
      ignoreNextUnlock = false;
      return;
    }
    const isLocked = document.pointerLockElement === rendererDomRef;
    if (!isLocked && window.__MATRIX_GAME_STARTED__ && !paused && !isVictoryVisible()) {
      setGamePaused(true, false);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && window.__MATRIX_GAME_STARTED__ && !isVictoryVisible()) {
      e.preventDefault();
      setGamePaused(!paused, paused);
    }
  });
}
