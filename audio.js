// audio.js — 《矩陣獵魔人》原生 Web Audio API 程式合成音效系統（含完整舊版介面相容）

class MatrixAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.shaper = null;
    this.convolver = null;
    this.reverbSend = null;
    this.dryBus = null;

    this.categoryGains = {};
    this.volumes = {
      master: 0.85,
      player: 0.9,
      skills: 0.95,
      enemies: 0.85,
      boss: 1.0
    };
    this.muted = false;

    this.buffers = {
      white: null,
      pink: null,
      brown: null,
      crackle: null
    };

    this.lastPlayTime = new Map();
    this.activeVoices = 0;
    this.maxVoices = 26;

    this._boundUnlock = this._unlock.bind(this);
  }

  /**
   * 綁定瀏覽器首次互動解鎖事件
   */
  init() {
    if (typeof window === 'undefined') return;
    window.addEventListener('pointerdown', this._boundUnlock, { once: true });
    window.addEventListener('keydown', this._boundUnlock, { once: true });
    window.addEventListener('touchstart', this._boundUnlock, { once: true });
  }

  _unlock() {
    this._ensureContext();
    window.removeEventListener('pointerdown', this._boundUnlock);
    window.removeEventListener('keydown', this._boundUnlock);
    window.removeEventListener('touchstart', this._boundUnlock);
  }

  _ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      // 1. 軟削波飽和器（增加撞擊厚度並抑制尖刺）
      this.shaper = this.ctx.createWaveShaper();
      this.shaper.curve = this._createSoftClipCurve(18);
      this.shaper.oversample = '2x';

      // 2. 動態壓縮器（防止多音效同時爆發時破音）
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.setValueAtTime(-16, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(18, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(5, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.18, this.ctx.currentTime);

      // 3. 總音量控制
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volumes.master, this.ctx.currentTime);

      // 4. 空間殘響（ConvolverNode）
      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this._createDarkHallImpulse(1.5, 3.1);

      const reverbLowpass = this.ctx.createBiquadFilter();
      reverbLowpass.type = 'lowpass';
      reverbLowpass.frequency.setValueAtTime(2200, this.ctx.currentTime);

      this.dryBus = this.ctx.createGain();
      this.dryBus.gain.setValueAtTime(0.92, this.ctx.currentTime);

      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.setValueAtTime(0.3, this.ctx.currentTime);

      // 5. 四大分類音量匯流排
      ['player', 'skills', 'enemies', 'boss'].forEach((cat) => {
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(this.volumes[cat], this.ctx.currentTime);
        g.connect(this.dryBus);
        this.categoryGains[cat] = g;
      });

      // 6. 連接主音訊管線
      this.dryBus.connect(this.shaper);
      this.reverbSend.connect(this.convolver);
      this.convolver.connect(reverbLowpass);
      reverbLowpass.connect(this.shaper);

      this.shaper.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this._buildNoiseBuffers();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // ==========================================
  // 音量與靜音控制 API
  // ==========================================

  setMasterVolume(value) {
    this.volumes.master = Math.max(0, Math.min(1, value));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volumes.master, this.ctx.currentTime, 0.02);
    }
  }

  setCategoryVolume(category, value) {
    if (!(category in this.volumes) || category === 'master') return;
    this.volumes[category] = Math.max(0, Math.min(1, value));
    if (this.categoryGains[category] && this.ctx) {
      this.categoryGains[category].gain.setTargetAtTime(this.volumes[category], this.ctx.currentTime, 0.02);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volumes.master, this.ctx.currentTime, 0.02);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  getSettings() {
    return {
      muted: this.muted,
      volumes: { ...this.volumes }
    };
  }

  // ==========================================
  // 內部合成基礎元件
  // ==========================================

  _canPlay(key, cooldownMs = 45) {
    if (this.muted || this.volumes.master <= 0.001) return false;
    const now = performance.now();
    const last = this.lastPlayTime.get(key) || 0;
    if (now - last < cooldownMs) return false;
    if (this.activeVoices >= this.maxVoices) return false;
    this.lastPlayTime.set(key, now);
    return true;
  }

  _trackVoice(durationSec) {
    this.activeVoices++;
    setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, Math.ceil(durationSec * 1000) + 20);
  }

  _route(node, category = 'player', wet = 0.25) {
    const bus = this.categoryGains[category] || this.dryBus;
    node.connect(bus);
    if (wet > 0 && this.reverbSend && this.ctx) {
      const wetGain = this.ctx.createGain();
      wetGain.gain.setValueAtTime(wet * (this.volumes[category] ?? 1), this.ctx.currentTime);
      node.connect(wetGain);
      wetGain.connect(this.reverbSend);
    }
  }

  _rand(min, max) {
    return min + Math.random() * (max - min);
  }

  _createSoftClipCurve(amount = 18) {
    const n = 44100;
    const curve = new Float32Array(n);
    const deg = Math.PI / 180;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  _createDarkHallImpulse(duration = 1.5, decay = 3.1) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const impulse = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const early = i < rate * 0.07 && Math.random() < 0.04 ? 1.45 : 1.0;
        const w = (Math.random() * 2 - 1) * early;
        const damp = 0.22 + 0.5 * (1 - t);
        last = last + damp * (w - last);
        data[i] = last * Math.pow(1 - t, decay);
      }
    }
    return impulse;
  }

  _buildNoiseBuffers() {
    const len = this.ctx.sampleRate * 2.5;

    const white = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const wData = white.getChannelData(0);
    for (let i = 0; i < len; i++) wData[i] = Math.random() * 2 - 1;
    this.buffers.white = white;

    const pink = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const pData = pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.05;
      b6 = w * 0.115926;
    }
    this.buffers.pink = pink;

    const brown = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const brData = brown.getChannelData(0);
    let lastBrown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      lastBrown = (lastBrown + 0.035 * w) / 1.035;
      brData[i] = lastBrown * 3.2;
    }
    this.buffers.brown = brown;

    const crackle = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const cData = crackle.getChannelData(0);
    let hold = 0;
    for (let i = 0; i < len; i++) {
      if (Math.random() < 0.02) {
        hold = (Math.random() * 2 - 1) * (0.45 + Math.random() * 0.55);
      } else {
        hold *= 0.8;
      }
      cData[i] = hold;
    }
    this.buffers.crackle = crackle;
  }

  _osc({
    type = 'sine',
    freqStart = 220,
    freqEnd = 110,
    startTime = null,
    duration = 0.15,
    gainPeak = 0.25,
    attack = 0.005,
    category = 'player',
    wet = 0.2,
    filterType = null,
    filterFreqStart = 1200,
    filterFreqEnd = 400,
    filterQ = 1.0
  }) {
    const ctx = this.ctx;
    const t0 = startTime ?? ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(18, freqStart), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(18, freqEnd), t0 + duration);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    if (filterType) {
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.setValueAtTime(filterQ, t0);
      filter.frequency.setValueAtTime(Math.max(20, filterFreqStart), t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, filterFreqEnd), t0 + duration);
      osc.connect(filter);
      filter.connect(gain);
    } else {
      osc.connect(gain);
    }

    this._route(gain, category, wet);
    osc.start(t0);
    osc.stop(t0 + duration + 0.015);
    this._trackVoice(duration);
  }

  _noise({
    type = 'pink',
    startTime = null,
    duration = 0.2,
    filterType = 'bandpass',
    freqStart = 800,
    freqEnd = 250,
    Q = 1.2,
    gainPeak = 0.25,
    attack = 0.005,
    category = 'player',
    wet = 0.25
  }) {
    const ctx = this.ctx;
    const buf = this.buffers[type];
    if (!buf) return;
    const t0 = startTime ?? ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const maxOffset = Math.max(0, buf.duration - duration - 0.05);
    const offset = Math.random() * maxOffset;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(Q, t0);
    filter.frequency.setValueAtTime(Math.max(20, freqStart), t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    src.connect(filter);
    filter.connect(gain);
    this._route(gain, category, wet);

    src.start(t0, offset, duration + 0.02);
    this._trackVoice(duration);
  }

  // ==========================================
  // A. 玩家音效 (Player)
  // ==========================================

  /** A1. 普通子彈發射：短促電子脈衝 + 空氣壓縮瞬態 */
  playPlayerShoot(isStage3 = false) {
    if (!this._canPlay('player_shoot', 45)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const v = this._rand(0.94, 1.06);

    this._osc({
      type: 'triangle',
      freqStart: (isStage3 ? 660 : 540) * v,
      freqEnd: 110,
      startTime: now,
      duration: 0.075,
      gainPeak: 0.26,
      attack: 0.002,
      category: 'player',
      wet: 0.18,
      filterType: 'lowpass',
      filterFreqStart: 2200,
      filterFreqEnd: 420
    });

    this._noise({
      type: 'white',
      startTime: now,
      duration: 0.045,
      filterType: 'bandpass',
      freqStart: 2600 * v,
      freqEnd: 850,
      Q: 1.8,
      gainPeak: 0.2,
      attack: 0.001,
      category: 'player',
      wet: 0.2
    });
  }

  /** A2. 子彈命中：高頻敲擊 + 短促噪音 */
  playBulletHit() {
    if (!this._canPlay('bullet_hit', 40)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const v = this._rand(0.92, 1.08);

    this._osc({
      type: 'square',
      freqStart: 1650 * v,
      freqEnd: 520,
      startTime: now,
      duration: 0.038,
      gainPeak: 0.14,
      attack: 0.001,
      category: 'player',
      wet: 0.2,
      filterType: 'bandpass',
      filterFreqStart: 2100,
      filterFreqEnd: 900,
      filterQ: 2.2
    });

    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.055,
      filterType: 'highpass',
      freqStart: 1400 * v,
      freqEnd: 700,
      Q: 1.0,
      gainPeak: 0.24,
      attack: 0.001,
      category: 'player',
      wet: 0.22
    });
  }

  /** A3. 玩家跳躍：上升音調 */
  playPlayerJump() {
    if (!this._canPlay('player_jump', 120)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'triangle',
      freqStart: 165,
      freqEnd: 430,
      startTime: now,
      duration: 0.16,
      gainPeak: 0.22,
      attack: 0.01,
      category: 'player',
      wet: 0.2,
      filterType: 'lowpass',
      filterFreqStart: 600,
      filterFreqEnd: 1600
    });

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.14,
      filterType: 'bandpass',
      freqStart: 320,
      freqEnd: 980,
      Q: 1.4,
      gainPeak: 0.16,
      attack: 0.015,
      category: 'player',
      wet: 0.2
    });
  }

  /** A4. 玩家落地：低頻沉穩敦響 */
  playPlayerLand() {
    if (!this._canPlay('player_land', 100)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sine',
      freqStart: 110,
      freqEnd: 34,
      startTime: now,
      duration: 0.12,
      gainPeak: 0.32,
      attack: 0.003,
      category: 'player',
      wet: 0.18
    });

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.1,
      filterType: 'lowpass',
      freqStart: 480,
      freqEnd: 110,
      Q: 1.0,
      gainPeak: 0.24,
      attack: 0.004,
      category: 'player',
      wet: 0.2
    });
  }

  /** 玩家翻滾閃避（相容舊版 playRollSound） */
  playPlayerRoll() {
    if (!this._canPlay('player_roll', 140)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.32,
      filterType: 'bandpass',
      freqStart: 260,
      freqEnd: 620,
      Q: 1.3,
      gainPeak: 0.3,
      attack: 0.05,
      category: 'player',
      wet: 0.18
    });

    this._osc({
      type: 'sine',
      freqStart: 105,
      freqEnd: 38,
      startTime: now + 0.24,
      duration: 0.11,
      gainPeak: 0.26,
      attack: 0.004,
      category: 'player',
      wet: 0.2
    });
  }

  /** A5. 玩家受傷：低頻衝擊 */
  playPlayerHurt() {
    if (!this._canPlay('player_hurt', 140)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sine',
      freqStart: 145,
      freqEnd: 30,
      startTime: now,
      duration: 0.22,
      gainPeak: 0.48,
      attack: 0.003,
      category: 'player',
      wet: 0.22
    });

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.18,
      filterType: 'lowpass',
      freqStart: 850,
      freqEnd: 140,
      Q: 1.2,
      gainPeak: 0.36,
      attack: 0.004,
      category: 'player',
      wet: 0.25
    });
  }

  /** A6. 玩家死亡 */
  playPlayerDeath() {
    if (!this._canPlay('player_death', 500)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sine',
      freqStart: 130,
      freqEnd: 24,
      startTime: now,
      duration: 0.55,
      gainPeak: 0.52,
      attack: 0.005,
      category: 'player',
      wet: 0.45
    });

    this._osc({
      type: 'sawtooth',
      freqStart: 280,
      freqEnd: 46,
      startTime: now + 0.05,
      duration: 0.75,
      gainPeak: 0.22,
      attack: 0.03,
      category: 'player',
      wet: 0.5,
      filterType: 'lowpass',
      filterFreqStart: 900,
      filterFreqEnd: 110
    });

    this._noise({
      type: 'pink',
      startTime: now + 0.08,
      duration: 0.85,
      filterType: 'bandpass',
      freqStart: 620,
      freqEnd: 120,
      Q: 1.5,
      gainPeak: 0.26,
      attack: 0.05,
      category: 'player',
      wet: 0.55
    });
  }

  // ==========================================
  // B. 四種技能 (Skills: Q / E / R / F)
  // ==========================================

  /** B1. Q 空間旋風：快速旋轉氣流聲 */
  playSkillQ() {
    if (!this._canPlay('skill_q', 120)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.48;

    const src = ctx.createBufferSource();
    src.buffer = this.buffers.pink;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(3.2, now);
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(1180, now + dur * 0.55);
    filter.frequency.exponentialRampToValueAtTime(290, now + dur);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(11, now);
    lfo.frequency.linearRampToValueAtTime(18, now + dur);
    lfoGain.gain.setValueAtTime(260, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.42, now + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    src.connect(filter);
    filter.connect(env);
    this._route(env, 'skills', 0.42);

    lfo.start(now);
    src.start(now, Math.random() * 1.2, dur + 0.02);
    lfo.stop(now + dur + 0.02);
    this._trackVoice(dur);

    this._osc({
      type: 'sine',
      freqStart: 95,
      freqEnd: 165,
      startTime: now,
      duration: 0.35,
      gainPeak: 0.24,
      attack: 0.05,
      category: 'skills',
      wet: 0.35
    });
  }

  /** B2. E 降維重擊（投影）：低頻壓縮與突然撞擊 */
  playSkillE() {
    if (!this._canPlay('skill_e', 140)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.095,
      filterType: 'bandpass',
      freqStart: 1400,
      freqEnd: 160,
      Q: 2.5,
      gainPeak: 0.32,
      attack: 0.01,
      category: 'skills',
      wet: 0.3
    });

    const hitTime = now + 0.09;
    this._osc({
      type: 'sine',
      freqStart: 125,
      freqEnd: 22,
      startTime: hitTime,
      duration: 0.42,
      gainPeak: 0.65,
      attack: 0.003,
      category: 'skills',
      wet: 0.45
    });

    this._noise({
      type: 'brown',
      startTime: hitTime,
      duration: 0.38,
      filterType: 'lowpass',
      freqStart: 780,
      freqEnd: 58,
      Q: 1.1,
      gainPeak: 0.52,
      attack: 0.003,
      category: 'skills',
      wet: 0.45
    });
  }

  /** B3. R 空間撕裂（剪切）：尖銳空間撕裂與失真聲 */
  playSkillR() {
    if (!this._canPlay('skill_r', 140)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 240,
      freqEnd: 880,
      startTime: now,
      duration: 0.24,
      gainPeak: 0.26,
      attack: 0.008,
      category: 'skills',
      wet: 0.45,
      filterType: 'bandpass',
      filterFreqStart: 650,
      filterFreqEnd: 3400,
      filterQ: 3.4
    });

    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.28,
      filterType: 'bandpass',
      freqStart: 2800,
      freqEnd: 720,
      Q: 2.0,
      gainPeak: 0.42,
      attack: 0.004,
      category: 'skills',
      wet: 0.45
    });

    this._osc({
      type: 'triangle',
      freqStart: 140,
      freqEnd: 38,
      startTime: now + 0.04,
      duration: 0.22,
      gainPeak: 0.34,
      attack: 0.005,
      category: 'skills',
      wet: 0.35
    });
  }

  /** B4. F 鏡像反轉（反射）：玻璃共鳴與反向能量聲 */
  playSkillF() {
    if (!this._canPlay('skill_f', 140)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.19,
      filterType: 'bandpass',
      freqStart: 420,
      freqEnd: 2200,
      Q: 2.6,
      gainPeak: 0.32,
      attack: 0.16,
      category: 'skills',
      wet: 0.5
    });

    const glassTime = now + 0.16;
    [1140, 1785, 2590].forEach((freq, i) => {
      this._osc({
        type: 'sine',
        freqStart: freq,
        freqEnd: freq * 1.02,
        startTime: glassTime + i * 0.012,
        duration: 0.26,
        gainPeak: 0.11,
        attack: 0.003,
        category: 'skills',
        wet: 0.55
      });
    });

    this._osc({
      type: 'sine',
      freqStart: 150,
      freqEnd: 44,
      startTime: glassTime,
      duration: 0.16,
      gainPeak: 0.32,
      attack: 0.004,
      category: 'skills',
      wet: 0.35
    });
  }

  // ==========================================
  // C. 怪物音效 (Enemies)
  // ==========================================

  /** C1. 史萊姆：攻擊（黏稠低音）、受擊、死亡 */
  playSlimeAttack() {
    if (!this._canPlay('slime_atk', 140)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'triangle',
      freqStart: 95,
      freqEnd: 245,
      startTime: now,
      duration: 0.18,
      gainPeak: 0.3,
      attack: 0.02,
      category: 'enemies',
      wet: 0.25,
      filterType: 'bandpass',
      filterFreqStart: 180,
      filterFreqEnd: 520,
      filterQ: 4.2
    });

    this._noise({
      type: 'pink',
      startTime: now + 0.02,
      duration: 0.16,
      filterType: 'bandpass',
      freqStart: 320,
      freqEnd: 780,
      Q: 3.5,
      gainPeak: 0.24,
      attack: 0.015,
      category: 'enemies',
      wet: 0.25
    });
  }

  playSlimeHit() {
    if (!this._canPlay('slime_hit', 70)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sine',
      freqStart: 220,
      freqEnd: 85,
      startTime: now,
      duration: 0.11,
      gainPeak: 0.28,
      attack: 0.005,
      category: 'enemies',
      wet: 0.2
    });

    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.09,
      filterType: 'bandpass',
      freqStart: 650,
      freqEnd: 280,
      Q: 2.5,
      gainPeak: 0.22,
      attack: 0.003,
      category: 'enemies',
      wet: 0.2
    });
  }

  playSlimeDeath() {
    if (!this._canPlay('slime_die', 160)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [0, 0.06, 0.13].forEach((offset, idx) => {
      this._osc({
        type: 'sine',
        freqStart: 160 + idx * 55,
        freqEnd: 340 + idx * 70,
        startTime: now + offset,
        duration: 0.08,
        gainPeak: 0.2,
        attack: 0.005,
        category: 'enemies',
        wet: 0.3
      });
    });

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.28,
      filterType: 'lowpass',
      freqStart: 540,
      freqEnd: 110,
      Q: 2.0,
      gainPeak: 0.28,
      attack: 0.01,
      category: 'enemies',
      wet: 0.3
    });
  }

  /** C2. 哥布林：攻擊（快速揮擊聲）、受擊、死亡 */
  playGoblinAttack() {
    if (!this._canPlay('goblin_atk', 120)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const v = this._rand(0.92, 1.1);

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.13,
      filterType: 'bandpass',
      freqStart: 1350 * v,
      freqEnd: 290 * v,
      Q: 1.6,
      gainPeak: 0.32,
      attack: 0.006,
      category: 'enemies',
      wet: 0.25
    });
  }

  playGoblinHit() {
    if (!this._canPlay('goblin_hit', 70)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'triangle',
      freqStart: 190,
      freqEnd: 58,
      startTime: now,
      duration: 0.1,
      gainPeak: 0.28,
      attack: 0.003,
      category: 'enemies',
      wet: 0.2
    });

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.08,
      filterType: 'bandpass',
      freqStart: 720,
      freqEnd: 220,
      Q: 1.2,
      gainPeak: 0.24,
      attack: 0.002,
      category: 'enemies',
      wet: 0.2
    });
  }

  playGoblinDeath() {
    if (!this._canPlay('goblin_die', 160)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 175,
      freqEnd: 48,
      startTime: now,
      duration: 0.26,
      gainPeak: 0.22,
      attack: 0.01,
      category: 'enemies',
      wet: 0.3,
      filterType: 'lowpass',
      filterFreqStart: 620,
      filterFreqEnd: 140
    });

    this._osc({
      type: 'sine',
      freqStart: 95,
      freqEnd: 32,
      startTime: now + 0.14,
      duration: 0.15,
      gainPeak: 0.28,
      attack: 0.004,
      category: 'enemies',
      wet: 0.25
    });
  }

  /** C3. 骷髏弓箭手：拉弓、射箭、受擊、死亡 */
  playSkeletonDraw() {
    if (!this._canPlay('skel_draw', 200)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.24,
      filterType: 'bandpass',
      freqStart: 480,
      freqEnd: 1150,
      Q: 2.6,
      gainPeak: 0.24,
      attack: 0.04,
      category: 'enemies',
      wet: 0.25
    });
  }

  playSkeletonShoot() {
    if (!this._canPlay('skel_shoot', 120)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'triangle',
      freqStart: 280,
      freqEnd: 92,
      startTime: now,
      duration: 0.08,
      gainPeak: 0.24,
      attack: 0.002,
      category: 'enemies',
      wet: 0.22
    });

    this._noise({
      type: 'pink',
      startTime: now + 0.01,
      duration: 0.16,
      filterType: 'bandpass',
      freqStart: 2100,
      freqEnd: 620,
      Q: 2.2,
      gainPeak: 0.28,
      attack: 0.008,
      category: 'enemies',
      wet: 0.28
    });
  }

  playSkeletonHit() {
    if (!this._canPlay('skel_hit', 70)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'square',
      freqStart: 1420,
      freqEnd: 640,
      startTime: now,
      duration: 0.045,
      gainPeak: 0.16,
      attack: 0.001,
      category: 'enemies',
      wet: 0.25,
      filterType: 'bandpass',
      filterFreqStart: 1700,
      filterFreqEnd: 800,
      filterQ: 2.4
    });
  }

  playSkeletonDeath() {
    if (!this._canPlay('skel_die', 180)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [0, 0.045, 0.09, 0.145, 0.21].forEach((offset, idx) => {
      const f = this._rand(950, 2100);
      this._osc({
        type: 'triangle',
        freqStart: f,
        freqEnd: f * 0.55,
        startTime: now + offset,
        duration: 0.045,
        gainPeak: 0.18 * (1 - idx * 0.12),
        attack: 0.002,
        category: 'enemies',
        wet: 0.32
      });
    });
  }

  /** C4. 精英哥布林：蓄力、攻擊、受擊、死亡 */
  playEliteGoblinCharge() {
    if (!this._canPlay('elite_charge', 250)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 68,
      freqEnd: 135,
      startTime: now,
      duration: 0.42,
      gainPeak: 0.26,
      attack: 0.08,
      category: 'enemies',
      wet: 0.35,
      filterType: 'lowpass',
      filterFreqStart: 220,
      filterFreqEnd: 680
    });

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.4,
      filterType: 'bandpass',
      freqStart: 200,
      freqEnd: 620,
      Q: 1.5,
      gainPeak: 0.28,
      attack: 0.08,
      category: 'enemies',
      wet: 0.35
    });
  }

  playEliteGoblinAttack() {
    if (!this._canPlay('elite_atk', 160)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.22,
      filterType: 'lowpass',
      freqStart: 880,
      freqEnd: 140,
      Q: 1.2,
      gainPeak: 0.45,
      attack: 0.008,
      category: 'enemies',
      wet: 0.35
    });

    this._osc({
      type: 'sine',
      freqStart: 118,
      freqEnd: 26,
      startTime: now + 0.03,
      duration: 0.28,
      gainPeak: 0.5,
      attack: 0.004,
      category: 'enemies',
      wet: 0.35
    });
  }

  playEliteGoblinHit() {
    if (!this._canPlay('elite_hit', 75)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'triangle',
      freqStart: 420,
      freqEnd: 160,
      startTime: now,
      duration: 0.09,
      gainPeak: 0.26,
      attack: 0.002,
      category: 'enemies',
      wet: 0.25,
      filterType: 'bandpass',
      filterFreqStart: 680,
      filterFreqEnd: 260,
      filterQ: 2.8
    });
  }

  playEliteGoblinDeath() {
    if (!this._canPlay('elite_die', 250)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 120,
      freqEnd: 34,
      startTime: now,
      duration: 0.45,
      gainPeak: 0.3,
      attack: 0.01,
      category: 'enemies',
      wet: 0.4,
      filterType: 'lowpass',
      filterFreqStart: 480,
      filterFreqEnd: 95
    });

    this._osc({
      type: 'sine',
      freqStart: 92,
      freqEnd: 24,
      startTime: now + 0.2,
      duration: 0.3,
      gainPeak: 0.45,
      attack: 0.005,
      category: 'enemies',
      wet: 0.38
    });
  }

  /** C5. 死靈法師：蓄力、施法、受擊、死亡 */
  playNecromancerCharge() {
    if (!this._canPlay('necro_charge', 250)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [65.41, 98.0].forEach((f) => {
      this._osc({
        type: 'sawtooth',
        freqStart: f * 0.94,
        freqEnd: f * 1.06,
        startTime: now,
        duration: 0.55,
        gainPeak: 0.18,
        attack: 0.14,
        category: 'enemies',
        wet: 0.48,
        filterType: 'lowpass',
        filterFreqStart: 140,
        filterFreqEnd: 520
      });
    });

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.52,
      filterType: 'bandpass',
      freqStart: 240,
      freqEnd: 680,
      Q: 2.2,
      gainPeak: 0.22,
      attack: 0.12,
      category: 'enemies',
      wet: 0.5
    });
  }

  playNecromancerCast() {
    if (!this._canPlay('necro_cast', 160)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 220,
      freqEnd: 52,
      startTime: now,
      duration: 0.32,
      gainPeak: 0.28,
      attack: 0.008,
      category: 'enemies',
      wet: 0.48,
      filterType: 'bandpass',
      filterFreqStart: 780,
      filterFreqEnd: 160,
      filterQ: 2.0
    });

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.28,
      filterType: 'bandpass',
      freqStart: 920,
      freqEnd: 240,
      Q: 1.6,
      gainPeak: 0.28,
      attack: 0.006,
      category: 'enemies',
      wet: 0.45
    });
  }

  playNecromancerHit() {
    if (!this._canPlay('necro_hit', 75)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.12,
      filterType: 'bandpass',
      freqStart: 1100,
      freqEnd: 340,
      Q: 2.0,
      gainPeak: 0.24,
      attack: 0.003,
      category: 'enemies',
      wet: 0.3
    });
  }

  playNecromancerDeath() {
    if (!this._canPlay('necro_die', 250)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 195,
      freqEnd: 42,
      startTime: now,
      duration: 0.65,
      gainPeak: 0.24,
      attack: 0.02,
      category: 'enemies',
      wet: 0.55,
      filterType: 'bandpass',
      filterFreqStart: 620,
      filterFreqEnd: 120,
      filterQ: 2.4
    });

    this._noise({
      type: 'pink',
      startTime: now + 0.05,
      duration: 0.6,
      filterType: 'lowpass',
      freqStart: 720,
      freqEnd: 110,
      Q: 1.2,
      gainPeak: 0.26,
      attack: 0.03,
      category: 'enemies',
      wet: 0.55
    });
  }

  // ==========================================
  // D. Boss 與場景音效 (Boss & Arena)
  // ==========================================

  /** D1. Boss 登場：低頻轟鳴 + 逐漸上升的音調 */
  playBossIntro() {
    if (!this._canPlay('boss_intro', 800)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 1.45,
      filterType: 'lowpass',
      freqStart: 95,
      freqEnd: 380,
      Q: 1.2,
      gainPeak: 0.52,
      attack: 0.28,
      category: 'boss',
      wet: 0.65
    });

    [55.0, 82.41, 110.0].forEach((baseFreq) => {
      this._osc({
        type: 'sawtooth',
        freqStart: baseFreq * 0.85,
        freqEnd: baseFreq * 1.25,
        startTime: now + 0.1,
        duration: 1.3,
        gainPeak: 0.2,
        attack: 0.35,
        category: 'boss',
        wet: 0.68,
        filterType: 'lowpass',
        filterFreqStart: 130,
        filterFreqEnd: 740
      });
    });
  }

  /** D2. 水晶受到攻擊 */
  playCrystalHit() {
    if (!this._canPlay('crystal_hit', 60)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const v = this._rand(0.94, 1.07);

    [1380 * v, 2190 * v].forEach((f) => {
      this._osc({
        type: 'triangle',
        freqStart: f,
        freqEnd: f * 0.92,
        startTime: now,
        duration: 0.09,
        gainPeak: 0.14,
        attack: 0.002,
        category: 'boss',
        wet: 0.42
      });
    });

    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.08,
      filterType: 'highpass',
      freqStart: 1800,
      freqEnd: 900,
      Q: 1.2,
      gainPeak: 0.26,
      attack: 0.002,
      category: 'boss',
      wet: 0.38
    });
  }

  /** D3. 水晶破裂：碎裂、衝擊、殘響三層聲音 */
  playCrystalShatter() {
    if (!this._canPlay('crystal_shatter', 150)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. 碎裂層
    for (let i = 0; i < 6; i++) {
      const delay = i * this._rand(0.018, 0.032);
      const f = this._rand(1650, 3900);
      this._osc({
        type: 'triangle',
        freqStart: f,
        freqEnd: f * this._rand(0.62, 0.82),
        startTime: now + delay,
        duration: 0.075,
        gainPeak: 0.14 * (1 - i * 0.1),
        attack: 0.001,
        category: 'boss',
        wet: 0.55
      });
    }
    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.28,
      filterType: 'highpass',
      freqStart: 2200,
      freqEnd: 950,
      Q: 1.0,
      gainPeak: 0.4,
      attack: 0.002,
      category: 'boss',
      wet: 0.55
    });

    // 2. 衝擊層
    this._osc({
      type: 'sine',
      freqStart: 125,
      freqEnd: 24,
      startTime: now,
      duration: 0.44,
      gainPeak: 0.58,
      attack: 0.003,
      category: 'boss',
      wet: 0.5
    });
    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.38,
      filterType: 'lowpass',
      freqStart: 680,
      freqEnd: 75,
      Q: 1.0,
      gainPeak: 0.42,
      attack: 0.005,
      category: 'boss',
      wet: 0.5
    });

    // 3. 殘響層
    this._noise({
      type: 'pink',
      startTime: now + 0.06,
      duration: 0.65,
      filterType: 'bandpass',
      freqStart: 2600,
      freqEnd: 650,
      Q: 1.4,
      gainPeak: 0.22,
      attack: 0.04,
      category: 'boss',
      wet: 0.78
    });
  }

  /** D4. Rank 3 → Rank 2：保留較厚重低頻共鳴 */
  playRank3To2() {
    if (!this._canPlay('rank_3_2', 200)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 130.81,
      freqEnd: 87.31,
      startTime: now,
      duration: 0.55,
      gainPeak: 0.34,
      attack: 0.015,
      category: 'boss',
      wet: 0.55,
      filterType: 'lowpass',
      filterFreqStart: 480,
      filterFreqEnd: 180
    });

    this._osc({
      type: 'sine',
      freqStart: 98,
      freqEnd: 42,
      startTime: now,
      duration: 0.45,
      gainPeak: 0.44,
      attack: 0.008,
      category: 'boss',
      wet: 0.45
    });

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 0.45,
      filterType: 'bandpass',
      freqStart: 360,
      freqEnd: 130,
      Q: 1.6,
      gainPeak: 0.32,
      attack: 0.01,
      category: 'boss',
      wet: 0.5
    });
  }

  /** D5. Rank 2 → Rank 1：削減低頻共鳴，聲音更扁平銳利 */
  playRank2To1() {
    if (!this._canPlay('rank_2_1', 200)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 246.94,
      freqEnd: 164.81,
      startTime: now,
      duration: 0.48,
      gainPeak: 0.28,
      attack: 0.01,
      category: 'boss',
      wet: 0.52,
      filterType: 'highpass',
      filterFreqStart: 210,
      filterFreqEnd: 320
    });

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.42,
      filterType: 'bandpass',
      freqStart: 980,
      freqEnd: 420,
      Q: 2.4,
      gainPeak: 0.32,
      attack: 0.008,
      category: 'boss',
      wet: 0.52
    });
  }

  /** D6. Rank 1 → Rank 0 的最終破裂：完全抽離低頻共鳴 */
  playRank1To0() {
    if (!this._canPlay('rank_1_0', 250)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'triangle',
      freqStart: 660,
      freqEnd: 290,
      startTime: now,
      duration: 0.38,
      gainPeak: 0.28,
      attack: 0.005,
      category: 'boss',
      wet: 0.6,
      filterType: 'highpass',
      filterFreqStart: 460,
      filterFreqEnd: 620
    });

    for (let i = 0; i < 7; i++) {
      const delay = i * this._rand(0.015, 0.03);
      const f = this._rand(1900, 4200);
      this._osc({
        type: 'sine',
        freqStart: f,
        freqEnd: f * 0.68,
        startTime: now + delay,
        duration: 0.08,
        gainPeak: 0.14,
        attack: 0.001,
        category: 'boss',
        wet: 0.65
      });
    }

    this._noise({
      type: 'crackle',
      startTime: now,
      duration: 0.42,
      filterType: 'highpass',
      freqStart: 1800,
      freqEnd: 1100,
      Q: 1.2,
      gainPeak: 0.42,
      attack: 0.002,
      category: 'boss',
      wet: 0.65
    });
  }

  /** D7. 第一階段轉換至第二階段：音調下降 + 空間消散 + 矩陣網格顯現 */
  playPhase1To2() {
    if (!this._canPlay('phase_1_2', 600)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sawtooth',
      freqStart: 196.0,
      freqEnd: 49.0,
      startTime: now,
      duration: 0.85,
      gainPeak: 0.28,
      attack: 0.02,
      category: 'boss',
      wet: 0.65,
      filterType: 'lowpass',
      filterFreqStart: 950,
      filterFreqEnd: 130
    });

    this._noise({
      type: 'pink',
      startTime: now + 0.05,
      duration: 0.95,
      filterType: 'bandpass',
      freqStart: 1600,
      freqEnd: 240,
      Q: 1.4,
      gainPeak: 0.36,
      attack: 0.06,
      category: 'boss',
      wet: 0.72
    });

    [329.63, 392.0, 493.88, 587.33, 659.25].forEach((f, idx) => {
      const t = now + 0.45 + idx * 0.075;
      this._osc({
        type: 'triangle',
        freqStart: f,
        freqEnd: f * 1.01,
        startTime: t,
        duration: 0.14,
        gainPeak: 0.14,
        attack: 0.004,
        category: 'boss',
        wet: 0.6
      });
    });
  }

  /** D8. 第二階段轉換至第三階段 */
  playPhase2To3() {
    if (!this._canPlay('phase_2_3', 600)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._osc({
      type: 'sine',
      freqStart: 96,
      freqEnd: 20,
      startTime: now,
      duration: 0.85,
      gainPeak: 0.7,
      attack: 0.006,
      category: 'boss',
      wet: 0.6
    });

    [55.0, 82.41, 123.47].forEach((f) => {
      this._osc({
        type: 'sawtooth',
        freqStart: f * 0.9,
        freqEnd: f * 1.12,
        startTime: now + 0.12,
        duration: 1.05,
        gainPeak: 0.22,
        attack: 0.16,
        category: 'boss',
        wet: 0.68,
        filterType: 'lowpass',
        filterFreqStart: 160,
        filterFreqEnd: 880
      });
    });

    this._noise({
      type: 'brown',
      startTime: now,
      duration: 1.0,
      filterType: 'lowpass',
      freqStart: 620,
      freqEnd: 65,
      Q: 1.1,
      gainPeak: 0.52,
      attack: 0.02,
      category: 'boss',
      wet: 0.6
    });
  }

  /** D9. Boss 最終攻擊 */
  playBossUltimate() {
    if (!this._canPlay('boss_ult', 400)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    this._noise({
      type: 'pink',
      startTime: now,
      duration: 0.42,
      filterType: 'bandpass',
      freqStart: 220,
      freqEnd: 2200,
      Q: 2.8,
      gainPeak: 0.42,
      attack: 0.32,
      category: 'boss',
      wet: 0.55
    });

    const blast = now + 0.42;
    this._osc({
      type: 'sine',
      freqStart: 110,
      freqEnd: 18,
      startTime: blast,
      duration: 0.85,
      gainPeak: 0.82,
      attack: 0.004,
      category: 'boss',
      wet: 0.65
    });

    this._noise({
      type: 'brown',
      startTime: blast,
      duration: 0.88,
      filterType: 'lowpass',
      freqStart: 920,
      freqEnd: 48,
      Q: 1.0,
      gainPeak: 0.68,
      attack: 0.005,
      category: 'boss',
      wet: 0.65
    });

    this._noise({
      type: 'crackle',
      startTime: blast,
      duration: 0.72,
      filterType: 'bandpass',
      freqStart: 2400,
      freqEnd: 380,
      Q: 1.2,
      gainPeak: 0.45,
      attack: 0.005,
      category: 'boss',
      wet: 0.6
    });
  }

  /** D10. Boss 死亡 */
  playBossDeath() {
    if (!this._canPlay('boss_death', 800)) return;
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    [0, 0.28, 0.58].forEach((offset, idx) => {
      this._osc({
        type: 'sine',
        freqStart: 105 - idx * 12,
        freqEnd: 20,
        startTime: now + offset,
        duration: 0.55 + idx * 0.15,
        gainPeak: 0.6 + idx * 0.08,
        attack: 0.005,
        category: 'boss',
        wet: 0.65
      });

      this._noise({
        type: 'brown',
        startTime: now + offset,
        duration: 0.6 + idx * 0.15,
        filterType: 'lowpass',
        freqStart: 750,
        freqEnd: 52,
        Q: 1.0,
        gainPeak: 0.5 + idx * 0.06,
        attack: 0.006,
        category: 'boss',
        wet: 0.65
      });
    });

    this._osc({
      type: 'sawtooth',
      freqStart: 130.81,
      freqEnd: 32.7,
      startTime: now + 0.45,
      duration: 1.35,
      gainPeak: 0.24,
      attack: 0.08,
      category: 'boss',
      wet: 0.78,
      filterType: 'lowpass',
      filterFreqStart: 540,
      filterFreqEnd: 75
    });
  }

  /**
   * 開發者測試工具：在瀏覽器 Console 執行 MatrixAudio.testAll() 依序試聽全部音效
   */
  testAll(intervalMs = 650) {
    const queue = [
      ['A1. 普通子彈發射', () => this.playPlayerShoot()],
      ['A2. 子彈命中', () => this.playBulletHit()],
      ['A3. 玩家跳躍', () => this.playPlayerJump()],
      ['A4. 玩家落地', () => this.playPlayerLand()],
      ['A5. 玩家受傷', () => this.playPlayerHurt()],
      ['A6. 玩家死亡', () => this.playPlayerDeath()],
      ['B1. Q 空間旋風', () => this.playSkillQ()],
      ['B2. E 降維重擊', () => this.playSkillE()],
      ['B3. R 空間撕裂', () => this.playSkillR()],
      ['B4. F 鏡像反轉', () => this.playSkillF()],
      ['C1-1. 史萊姆攻擊', () => this.playSlimeAttack()],
      ['C1-2. 史萊姆受擊', () => this.playSlimeHit()],
      ['C1-3. 史萊姆死亡', () => this.playSlimeDeath()],
      ['C2-1. 哥布林攻擊', () => this.playGoblinAttack()],
      ['C2-2. 哥布林受擊', () => this.playGoblinHit()],
      ['C2-3. 哥布林死亡', () => this.playGoblinDeath()],
      ['C3-1. 骷髏弓箭手拉弓', () => this.playSkeletonDraw()],
      ['C3-2. 骷髏弓箭手射箭', () => this.playSkeletonShoot()],
      ['C3-3. 骷髏弓箭手受擊', () => this.playSkeletonHit()],
      ['C3-4. 骷髏弓箭手死亡', () => this.playSkeletonDeath()],
      ['C4-1. 精英哥布林蓄力', () => this.playEliteGoblinCharge()],
      ['C4-2. 精英哥布林攻擊', () => this.playEliteGoblinAttack()],
      ['C4-3. 精英哥布林受擊', () => this.playEliteGoblinHit()],
      ['C4-4. 精英哥布林死亡', () => this.playEliteGoblinDeath()],
      ['C5-1. 死靈法師蓄力', () => this.playNecromancerCharge()],
      ['C5-2. 死靈法師施法', () => this.playNecromancerCast()],
      ['C5-3. 死靈法師受擊', () => this.playNecromancerHit()],
      ['C5-4. 死靈法師死亡', () => this.playNecromancerDeath()],
      ['D1. Boss 登場', () => this.playBossIntro()],
      ['D2. 水晶受到攻擊', () => this.playCrystalHit()],
      ['D3. 水晶破裂', () => this.playCrystalShatter()],
      ['D4. Rank 3 → Rank 2', () => this.playRank3To2()],
      ['D5. Rank 2 → Rank 1', () => this.playRank2To1()],
      ['D6. Rank 1 → Rank 0 最終破裂', () => this.playRank1To0()],
      ['D7. 第一階段 → 第二階段', () => this.playPhase1To2()],
      ['D8. 第二階段 → 第三階段', () => this.playPhase2To3()],
      ['D9. Boss 最終攻擊', () => this.playBossUltimate()],
      ['D10. Boss 死亡', () => this.playBossDeath()]
    ];

    queue.forEach(([label, fn], idx) => {
      setTimeout(() => {
        console.log(`[MatrixAudio Test ${idx + 1}/${queue.length}] ${label}`);
        fn();
      }, idx * intervalMs);
    });
  }
}

export const AudioSystem = new MatrixAudioEngine();

if (typeof window !== 'undefined') {
  window.MatrixAudio = AudioSystem;
}

// ==========================================
// 真實 CC0 音效樣本庫（優先播放 ./sfx/*.ogg，載入失敗或 file:// 環境自動退回原合成音效）
// ==========================================
const REAL_SFX_MANIFEST = {
  shoot:         { url: './sfx/shoot.ogg',         gain: 0.48, pitchVar: 0.08, minGap: 0.05 },
  shoot_stage3:  { url: './sfx/shoot_stage3.ogg',  gain: 0.58, pitchVar: 0.06, minGap: 0.05 },
  hit:           { url: './sfx/hit.ogg',           gain: 0.55, pitchVar: 0.10, minGap: 0.04 },
  hit_special:   { url: './sfx/hit_special.ogg',   gain: 0.65, pitchVar: 0.08, minGap: 0.05 },
  roll:          { url: './sfx/roll.ogg',          gain: 0.62, pitchVar: 0.07, minGap: 0.12 },
  hurt:          { url: './sfx/hurt.ogg',          gain: 0.72, pitchVar: 0.06, minGap: 0.12 },
  skill_q:       { url: './sfx/skill_q.ogg',       gain: 0.58, pitchVar: 0.05, minGap: 0.08 },
  skill_e:       { url: './sfx/skill_e.ogg',       gain: 0.58, pitchVar: 0.05, minGap: 0.08 },
  skill_r:       { url: './sfx/skill_r.ogg',       gain: 0.62, pitchVar: 0.05, minGap: 0.08 },
  skill_f:       { url: './sfx/skill_f.ogg',       gain: 0.66, pitchVar: 0.05, minGap: 0.08 },
  skill_t:       { url: './sfx/skill_t.ogg',       gain: 0.55, pitchVar: 0.04, minGap: 0.08 },
  reflect:       { url: './sfx/reflect.ogg',       gain: 0.70, pitchVar: 0.08, minGap: 0.05 },
  boss_slap:     { url: './sfx/boss_slap.ogg',     gain: 0.75, pitchVar: 0.06, minGap: 0.10 },
  boss_fireball: { url: './sfx/boss_fireball.ogg', gain: 0.72, pitchVar: 0.06, minGap: 0.10, lowpass: 850 },
  explosion:     { url: './sfx/explosion.ogg',     gain: 0.68, pitchVar: 0.07, minGap: 0.08, lowpass: 1100 },
  boss_slam:     { url: './sfx/boss_slam.ogg',     gain: 0.85, pitchVar: 0.05, minGap: 0.12, lowpass: 1200 },
  phase2:        { url: './sfx/phase2.ogg',        gain: 0.88, pitchVar: 0.03, minGap: 0.25 },
  enemy_melee:   { url: './sfx/enemy_melee.ogg',   gain: 0.45, pitchVar: 0.10, minGap: 0.06 },
  enemy_ranged:  { url: './sfx/enemy_ranged.ogg',  gain: 0.45, pitchVar: 0.08, minGap: 0.06 }
};

const realSfxBuffers = new Map();
const realSfxLastTime = new Map();
let realSfxPreloadStarted = false;

function preloadRealSfx() {
  if (realSfxPreloadStarted || typeof window === 'undefined' || typeof fetch !== 'function') return;
  if (window.location && window.location.protocol === 'file:') return;
  realSfxPreloadStarted = true;

  Object.entries(REAL_SFX_MANIFEST).forEach(([key, cfg]) => {
    fetch(cfg.url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((ab) => {
        if (!ab) return;
        const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
        if (!ctx) {
          realSfxBuffers.set(key, ab); // 暫存原始 ArrayBuffer，等第一次互動解鎖 AudioContext 再解碼
          return;
        }
        return ctx.decodeAudioData(ab.slice(0)).then((decoded) => {
          realSfxBuffers.set(key, decoded);
        });
      })
      .catch(() => {
        // 載入失敗時靜默退回原本合成音效
      });
  });
}

function playRealSfx(key, fallbackFn, rateOverride = null) {
  if (AudioSystem.muted) return;
  const cfg = REAL_SFX_MANIFEST[key];
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!cfg || !ctx) {
    if (fallbackFn) fallbackFn();
    return;
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const cached = realSfxBuffers.get(key);
  if (cached instanceof ArrayBuffer) {
    // 尚未解碼：立即非同步解碼，本次先用原合成音效保底
    realSfxBuffers.delete(key);
    ctx.decodeAudioData(cached.slice(0))
      .then((decoded) => realSfxBuffers.set(key, decoded))
      .catch(() => {});
    if (fallbackFn) fallbackFn();
    return;
  }

  if (!cached) {
    if (fallbackFn) fallbackFn();
    return;
  }

  const now = ctx.currentTime;
  const prev = realSfxLastTime.get(key) || 0;
  if (now - prev < (cfg.minGap || 0.04)) return;
  realSfxLastTime.set(key, now);

  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;

  const src = ctx.createBufferSource();
  src.buffer = cached;
  const jitter = (Math.random() * 2 - 1) * (cfg.pitchVar || 0.05);
  src.playbackRate.value = Math.max(0.5, (rateOverride || 1.0) + jitter);

  const gainNode = ctx.createGain();
  gainNode.gain.value = Math.max(0, cfg.gain * masterVol);

  if (cfg.lowpass) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cfg.lowpass;
    lp.Q.value = 0.7;
    src.connect(lp);
    lp.connect(gainNode);
  } else {
    src.connect(gainNode);
  }
  gainNode.connect(AudioSystem.masterGain || ctx.destination);
  src.start(now);
}

// ==========================================
// 舊版具名函式相容橋接（優先播放真實 CC0 音效，自動退回原合成音效）
// ==========================================

export function initAudio() {
  AudioSystem.init();
  preloadRealSfx();
}

export function playShootSound(isStage3 = false) {
  playRealSfx(isStage3 ? 'shoot_stage3' : 'shoot', () => AudioSystem.playPlayerShoot(isStage3));
}

export function playHitSound(isSpecial = false) {
  if (isSpecial) {
    playRealSfx('hit_special', () => AudioSystem.playCrystalHit());
  } else {
    playRealSfx('hit', () => AudioSystem.playBulletHit());
  }
}

export function playRollSound() {
  playRealSfx('roll', () => AudioSystem.playPlayerRoll());
}

function playSkillGeometricLayer(keyCode) {
  if (AudioSystem.muted) return;
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});

  const now = ctx.currentTime;
  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  const dest = AudioSystem.masterGain || ctx.destination;

  if (keyCode === 'KeyQ') {
    // Q 旋轉氣旋：上升風旋掃頻 + 雙聲道感共振
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.28);
    osc.frequency.exponentialRampToValueAtTime(380, now + 0.48);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16 * masterVol, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.50);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.52);
  } else if (keyCode === 'KeyE') {
    // E 空間錯切：銳利金屬切裂下滑音
    const osc = ctx.createOscillator();
    const bp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.24);
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.Q.value = 2.2;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.15 * masterVol, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(bp);
    bp.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.28);
  } else if (keyCode === 'KeyR') {
    // R 鏡像反射：水晶反轉和弦（高音鏡像對調）
    [660, 990, 1320].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.035;
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * (idx % 2 === 0 ? 1.5 : 0.66), t0 + 0.34);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.11 * masterVol, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.38);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + 0.40);
    });
  } else if (keyCode === 'KeyF') {
    // F 降維投影：重壓坍縮低音衝擊（220Hz -> 42Hz 重擊）
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.36);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28 * masterVol, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.46);
  }
}

export function playSkillSound(keyCode) {
  if (keyCode === 'KeyQ') {
    playRealSfx('skill_q', () => AudioSystem.playSkillQ(), 1.08);
    playSkillGeometricLayer('KeyQ');
  } else if (keyCode === 'KeyE') {
    playRealSfx('skill_e', () => AudioSystem.playSkillE(), 1.15);
    playSkillGeometricLayer('KeyE');
  } else if (keyCode === 'KeyR') {
    playRealSfx('skill_r', () => AudioSystem.playSkillR(), 1.04);
    playSkillGeometricLayer('KeyR');
  } else if (keyCode === 'KeyF') {
    playRealSfx('skill_f', () => AudioSystem.playSkillF(), 0.86);
    playSkillGeometricLayer('KeyF');
  } else if (keyCode === 'KeyT') {
    playRealSfx('skill_t', () => AudioSystem.playSkillE());
  } else {
    playRealSfx('skill_e', () => AudioSystem.playSkillE());
  }
}

export function playPlayerHurtSound() {
  playRealSfx('hurt', () => AudioSystem.playPlayerHurt());
}

export function playShieldReflectSound() {
  playRealSfx('reflect', () => AudioSystem.playSkillF());
}

export function playBossSlapSound() {
  playRealSfx('boss_slap', () => AudioSystem.playEliteGoblinAttack());
}

export function playBossFireballSound() {
  playRealSfx('boss_fireball', () => AudioSystem.playNecromancerCast(), 0.92);
}

// Boss 專屬深沉巨獸咆哮音效（低頻喉音共振 + 氣流嘶吼 + 低音震動）
export function playBossRoarSound() {
  if (AudioSystem.muted) return;
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const prev = realSfxLastTime.get('boss_roar') || 0;
  if (now - prev < 0.45) return;
  realSfxLastTime.set('boss_roar', now);

  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  const vol = Math.max(0, 0.85 * masterVol);
  if (vol <= 0.001) return;

  const dur = 1.45;
  const outGain = ctx.createGain();
  outGain.gain.setValueAtTime(0.001, now);
  outGain.gain.linearRampToValueAtTime(vol, now + 0.14);
  outGain.gain.setValueAtTime(vol * 0.92, now + 0.65);
  outGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
  outGain.connect(AudioSystem.masterGain || ctx.destination);

  // 1) 雙重低頻喉音振盪器（模擬巨岩怪獸聲帶震動）
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(420, now);
  filter.frequency.exponentialRampToValueAtTime(160, now + dur);
  filter.Q.value = 1.8;
  filter.connect(outGain);

  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.setValueAtTime(28, now);
  lfo.frequency.linearRampToValueAtTime(16, now + dur);
  lfoGain.gain.value = 18;
  lfo.connect(lfoGain);

  [
    { type: 'sawtooth', f0: 138, f1: 58, g: 0.55 },
    { type: 'sawtooth', f0: 96,  f1: 42, g: 0.65 },
    { type: 'triangle', f0: 68,  f1: 32, g: 0.50 }
  ].forEach((cfg) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = cfg.type;
    osc.frequency.setValueAtTime(cfg.f0, now);
    osc.frequency.exponentialRampToValueAtTime(cfg.f1, now + dur);
    lfoGain.connect(osc.frequency);
    g.gain.value = cfg.g;
    osc.connect(g);
    g.connect(filter);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  });

  lfo.start(now);
  lfo.stop(now + dur + 0.05);

  // 2) 嘶吼氣流噪訊層
  const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noiseBuf;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.setValueAtTime(620, now);
  noiseFilter.frequency.exponentialRampToValueAtTime(220, now + dur);
  noiseFilter.Q.value = 1.2;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.42;
  noiseSrc.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(outGain);
  noiseSrc.start(now);
  noiseSrc.stop(now + dur);
}

export function playExplosionSound() {
  playRealSfx('explosion', () => AudioSystem.playCrystalShatter());
}

// ==========================================
// 小怪與菁英怪攻擊音效（內建 minGap 防重疊爆音）
// ==========================================
export function playMinionMeleeAttackSound(subtype = 'goblin') {
  const rate = subtype === 'skeleton_swordsman' ? 1.18 : 0.96;
  playRealSfx('enemy_melee', () => AudioSystem.playGoblinAttack(), rate);
}

export function playSlimeAttackSound() {
  if (AudioSystem.muted) return;
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});

  const now = ctx.currentTime;
  const prev = realSfxLastTime.get('slime_attack') || 0;
  if (now - prev < 0.09) return;
  realSfxLastTime.set('slime_attack', now);

  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  const dest = AudioSystem.masterGain || ctx.destination;

  // 彈性黏液撲擊聲（低→高→低快速滑音）
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  const baseF = 190 + Math.random() * 40;
  osc.frequency.setValueAtTime(baseF, now);
  osc.frequency.exponentialRampToValueAtTime(baseF * 2.4, now + 0.07);
  osc.frequency.exponentialRampToValueAtTime(baseF * 0.75, now + 0.17);
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.22 * masterVol, now + 0.025);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  osc.connect(g);
  g.connect(dest);
  osc.start(now);
  osc.stop(now + 0.20);
}

export function playSkeletonArrowSound() {
  playRealSfx('enemy_ranged', () => AudioSystem.playSkeletonShoot(), 1.12);
}

export function playEliteCleaveSound() {
  playRealSfx('boss_slap', () => AudioSystem.playEliteGoblinAttack(), 1.18);
}

export function playEliteLeapSlamSound() {
  playRealSfx('boss_slam', () => AudioSystem.playEliteGoblinAttack(), 1.15);
}

export function playEliteNecroCastSound() {
  playRealSfx('enemy_ranged', () => AudioSystem.playNecromancerCast(), 0.76);
  // 疊加一層幽冥死靈低頻能量釋放
  if (AudioSystem.muted) return;
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  const now = ctx.currentTime;
  const prev = realSfxLastTime.get('necro_cast_layer') || 0;
  if (now - prev < 0.14) return;
  realSfxLastTime.set('necro_cast_layer', now);

  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  const dest = AudioSystem.masterGain || ctx.destination;

  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(165, now + 0.28);
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.16 * masterVol, now + 0.03);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
  osc.connect(g);
  g.connect(dest);
  osc.start(now);
  osc.stop(now + 0.32);
}

export function playBossSlamSound() {
  playRealSfx('boss_slam', () => AudioSystem.playBossUltimate());
}

export function playPhase2Sound() {
  playRealSfx('phase2', () => AudioSystem.playPhase1To2());
}

// Stage 2 空間崩解倒數心跳音（urgency 0~1：越接近崩解音高越高、越急促）
export function playStage2CountdownTick(urgency = 0) {
  if (AudioSystem.muted) return;
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const now = ctx.currentTime;
  const prev = realSfxLastTime.get('stage2_tick') || 0;
  if (now - prev < 0.2) return;
  realSfxLastTime.set('stage2_tick', now);

  const u = Math.max(0, Math.min(1, urgency));
  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  const dest = AudioSystem.masterGain || ctx.destination;

  // 雙拍心跳低音（lub-dub）
  [0, 0.16].forEach((offset, i) => {
    const t = now + offset;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime((i === 0 ? 72 : 58) + u * 26, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.18);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime((0.34 + u * 0.18) * masterVol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + 0.24);
  });

  // 高頻虛空鐘鳴（隨倒數升高音調）
  const bell = ctx.createOscillator();
  const bg = ctx.createGain();
  bell.type = 'triangle';
  bell.frequency.setValueAtTime(440 + u * 440, now);
  bg.gain.setValueAtTime(0.001, now);
  bg.gain.linearRampToValueAtTime((0.05 + u * 0.08) * masterVol, now + 0.01);
  bg.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
  bell.connect(bg);
  bg.connect(dest);
  bell.start(now);
  bell.stop(now + 0.37);
}

export function playEigenvectorStrikeSound(outcome = 'success') {
  if (outcome === 'success') {
    playRealSfx('boss_slam', () => AudioSystem.playBossUltimate(), 1.25);
  } else {
    playRealSfx('reflect', () => AudioSystem.playSkillF(), 0.85);
  }
}

// Stage 3 長按 F 連續蓄能漸強音效（頻率與脈衝隨 0~3 秒不斷攀升）
const stage3ChargeAudio = {
  active: false,
  nodes: [],
  masterGain: null
};

export function startStage3ChargeSound(duration = 3.0) {
  if (AudioSystem.muted || stage3ChargeAudio.active) return;
  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  const peakVol = Math.max(0.001, 0.42 * masterVol);

  const outGain = ctx.createGain();
  outGain.gain.setValueAtTime(0.001, now);
  outGain.gain.linearRampToValueAtTime(peakVol * 0.45, now + 0.35);
  outGain.gain.linearRampToValueAtTime(peakVol, now + duration);
  outGain.connect(AudioSystem.masterGain || ctx.destination);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(360, now);
  filter.frequency.exponentialRampToValueAtTime(3400, now + duration);
  filter.Q.value = 4.5;
  filter.connect(outGain);

  // 雙重漸升諧波振盪器
  const osc1 = ctx.createOscillator();
  osc1.type = 'sawtooth';
  osc1.frequency.setValueAtTime(110, now);
  osc1.frequency.exponentialRampToValueAtTime(440, now + duration);

  const osc2 = ctx.createOscillator();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(220, now);
  osc2.frequency.exponentialRampToValueAtTime(880, now + duration);

  // 加速能量脈衝 LFO（4Hz -> 20Hz）
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(4.5, now);
  lfo.frequency.exponentialRampToValueAtTime(20, now + duration);
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 18;
  lfo.connect(lfoGain);
  lfoGain.connect(osc1.frequency);

  const g1 = ctx.createGain();
  g1.gain.value = 0.5;
  const g2 = ctx.createGain();
  g2.gain.value = 0.45;

  osc1.connect(g1);
  osc2.connect(g2);
  g1.connect(filter);
  g2.connect(filter);

  osc1.start(now);
  osc2.start(now);
  lfo.start(now);

  stage3ChargeAudio.active = true;
  stage3ChargeAudio.masterGain = outGain;
  stage3ChargeAudio.nodes = [osc1, osc2, lfo, g1, g2, lfoGain, filter, outGain];
}

export function stopStage3ChargeSound() {
  if (!stage3ChargeAudio.active) return;
  stage3ChargeAudio.active = false;

  const ctx = AudioSystem.ctx;
  const gainNode = stage3ChargeAudio.masterGain;
  const nodes = stage3ChargeAudio.nodes;
  stage3ChargeAudio.masterGain = null;
  stage3ChargeAudio.nodes = [];

  if (ctx && gainNode) {
    const now = ctx.currentTime;
    try {
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(Math.max(0.0001, gainNode.gain.value), now);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    } catch {}
    setTimeout(() => {
      nodes.forEach((n) => {
        try { if (typeof n.stop === 'function') n.stop(); } catch {}
        try { n.disconnect(); } catch {}
      });
    }, 150);
  }
}

export function playEnemyAttackSound(type = 'melee') {
  if (type === 'ranged') playRealSfx('enemy_ranged', () => AudioSystem.playSkeletonShoot());
  else playRealSfx('enemy_melee', () => AudioSystem.playGoblinAttack());
}

// ==========================================
// 動態遊戲配樂系統（艾爾登暗黑史詩風格：支援 ./bgm/*.mp3 無縫交叉淡入淡出，並內建即時管弦樂引擎）
// ==========================================
const BGM_TRACK_URLS = {
  explore: './bgm/explore.mp3',
  boss_p1: './bgm/boss_p1.mp3',
  boss_p2: './bgm/boss_p2.mp3'
};

const bgmState = {
  currentTrack: 'none',
  activeAudioEl: null,
  synthTimer: null,
  synthStep: 0,
  synthBus: null,
  customTrackAvailable: {} // 'explore' | 'boss_p1' | 'boss_p2' -> true/false
};

function getBgmTargetVolume() {
  if (AudioSystem.muted) return 0;
  const masterVol =
    typeof window !== 'undefined' && typeof window.__MATRIX_MASTER_VOLUME__ === 'number'
      ? window.__MATRIX_MASTER_VOLUME__
      : AudioSystem.volumes.master;
  // BGM 預設壓在 34%，避免蓋過射擊、技能與 Boss 咆哮音效
  return Math.max(0, Math.min(1, masterVol * 0.34));
}

function stopSynthBgm(fadeSec = 1.2) {
  if (bgmState.synthTimer) {
    clearInterval(bgmState.synthTimer);
    bgmState.synthTimer = null;
  }
  if (bgmState.synthBus && AudioSystem.ctx) {
    const now = AudioSystem.ctx.currentTime;
    const bus = bgmState.synthBus;
    bgmState.synthBus = null;
    try {
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(Math.max(0.0001, bus.gain.value), now);
      bus.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      setTimeout(() => {
        try { bus.disconnect(); } catch {}
      }, Math.ceil(fadeSec * 1000) + 120);
    } catch {}
  }
}

function fadeOutHtmlAudio(el, fadeMs = 1400) {
  if (!el) return;
  const startVol = el.volume;
  const startTime = performance.now();
  const step = () => {
    const t = Math.min(1, (performance.now() - startTime) / fadeMs);
    el.volume = Math.max(0, startVol * (1 - t));
    if (t < 1) {
      requestAnimationFrame(step);
    } else {
      el.pause();
      el.currentTime = 0;
    }
  };
  requestAnimationFrame(step);
}

function fadeInHtmlAudio(el, fadeMs = 1400) {
  if (!el) return;
  el.volume = 0;
  const startTime = performance.now();
  const step = () => {
    if (bgmState.activeAudioEl !== el) return;
    const target = getBgmTargetVolume();
    const t = Math.min(1, (performance.now() - startTime) / fadeMs);
    el.volume = Math.max(0, target * t);
    if (t < 1) {
      requestAnimationFrame(step);
    }
  };
  requestAnimationFrame(step);
}

// 內建艾爾登暗黑管弦樂節拍器（D 小調：定音鼓 + 厚重銅管/大提琴 + 暗黑合唱 + 教堂鐘聲 + 弦樂連音）
function startSynthBgm(trackKey) {
  stopSynthBgm(1.0);
  if (trackKey === 'none') return;

  const ctx = AudioSystem._ensureContext ? AudioSystem._ensureContext() : AudioSystem.ctx;
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const bus = ctx.createGain();
  const targetVol = getBgmTargetVolume();
  bus.gain.setValueAtTime(0.0001, now);
  bus.gain.linearRampToValueAtTime(Math.max(0.0001, targetVol), now + 1.5);
  bus.connect(AudioSystem.masterGain || ctx.destination);
  bgmState.synthBus = bus;
  bgmState.synthStep = 0;

  if (trackKey === 'victory') {
    // 討伐成功：金色莊嚴 D 大調和弦餘韻後自然淡出
    [146.83, 220.0, 293.66, 369.99, 440.0].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = idx < 2 ? 'sawtooth' : 'triangle';
      osc.frequency.value = freq;
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 3.6);
      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      osc.start(now);
      osc.stop(now + 3.8);
    });
    return;
  }

  // 共用單音合成工具（低通銅管/大提琴、定音鼓、暗黑合唱、教堂鐘聲）
  const playPadChord = (freqs, dur, cutoff, vol, type = 'sawtooth') => {
    const t = ctx.currentTime;
    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = f;
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(cutoff * 0.7, t);
      lp.frequency.linearRampToValueAtTime(cutoff, t + dur * 0.35);
      lp.frequency.linearRampToValueAtTime(cutoff * 0.6, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol, t + Math.min(0.4, dur * 0.25));
      g.gain.setValueAtTime(vol * 0.85, t + dur * 0.72);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    });
  };

  const playTimpani = (freq = 73.42, vol = 0.45) => {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.45, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.65, t + 0.32);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(t + 0.45);
  };

  const playCathedralBell = (freq = 293.66, vol = 0.18) => {
    const t = ctx.currentTime;
    [1, 2.0, 2.76].forEach((mult, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq * mult;
      const a = vol / (idx + 1);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(a, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4 / (idx * 0.6 + 1));
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 2.6);
    });
  };

  // D 小調和弦進行：Dm -> Bb -> Gm -> A7
  const chords = [
    [73.42, 146.83, 220.0, 293.66, 349.23],   // Dm
    [58.27, 116.54, 174.61, 233.08, 293.66],  // Bb
    [98.00, 146.83, 196.00, 233.08, 293.66],  // Gm
    [55.00, 110.00, 164.81, 220.00, 277.18]   // A7 (導音張力)
  ];
  const ostinatoP2 = [293.66, 349.23, 440.0, 466.16, 440.0, 349.23, 329.63, 277.18];

  const intervalMs = trackKey === 'explore' ? 950 : (trackKey === 'boss_p1' ? 310 : 235);

  const tick = () => {
    if (bgmState.synthBus !== bus) return;
    const step = bgmState.synthStep++;
    const barIdx = Math.floor(step / 8) % chords.length;
    const beatInBar = step % 8;
    const chord = chords[barIdx];

    if (trackKey === 'explore') {
      // 探索：每 4 拍鋪一層暗沉低音大提琴，偶爾點綴空靈鐘音
      if (beatInBar === 0) {
        playPadChord([chord[0], chord[1], chord[2]], 3.9, 340, 0.14, 'sawtooth');
      } else if (beatInBar === 4) {
        playCathedralBell(chord[3], 0.08);
      }
    } else if (trackKey === 'boss_p1') {
      // Boss 一階段：沉重戰鼓 + 低沉銅管與男聲合唱和弦
      if (beatInBar === 0) {
        playPadChord(chord, 2.55, 620, 0.14, 'sawtooth');
        playTimpani(chord[0], 0.50);
      } else if (beatInBar === 3 || beatInBar === 6) {
        playTimpani(chord[0] * 1.12, 0.36);
      } else if (beatInBar === 4) {
        playPadChord([chord[2], chord[3], chord[4]], 1.3, 880, 0.09, 'triangle');
      }
    } else if (trackKey === 'boss_p2') {
      // Boss 二／三階段：雙倍戰鼓 + 急促小調弦樂連音 + 史詩合唱 + 教堂鐘聲
      if (beatInBar === 0) {
        playPadChord(chord, 1.95, 980, 0.16, 'sawtooth');
        playTimpani(chord[0], 0.56);
        if (barIdx % 2 === 0) playCathedralBell(chord[3] * 2, 0.14);
      }
      if (beatInBar % 2 === 0 || beatInBar === 7) {
        playTimpani(chord[0] * (beatInBar === 7 ? 1.25 : 1.0), 0.34);
      }
      // 急促弦樂 Ostinato
      const note = ostinatoP2[beatInBar];
      playPadChord([note], 0.22, 1650, 0.11, 'sawtooth');
    }
  };

  tick();
  bgmState.synthTimer = setInterval(tick, intervalMs);
}

export function updateBgmVolume() {
  const target = getBgmTargetVolume();
  if (bgmState.activeAudioEl) {
    bgmState.activeAudioEl.volume = target;
  }
  if (bgmState.synthBus && AudioSystem.ctx) {
    bgmState.synthBus.gain.setTargetAtTime(Math.max(0.0001, target), AudioSystem.ctx.currentTime, 0.08);
  }
}

export function setBgmState(trackKey = 'explore') {
  if (bgmState.currentTrack === trackKey) return;
  bgmState.currentTrack = trackKey;

  if (bgmState.activeAudioEl) {
    fadeOutHtmlAudio(bgmState.activeAudioEl, 1400);
    bgmState.activeAudioEl = null;
  }

  if (trackKey === 'none' || trackKey === 'victory') {
    startSynthBgm(trackKey);
    return;
  }

  const url = BGM_TRACK_URLS[trackKey];
  if (!url || typeof window === 'undefined' || window.location?.protocol === 'file:' || bgmState.customTrackAvailable[trackKey] === false) {
    startSynthBgm(trackKey);
    return;
  }

  // 若 bgm/ 資料夾已有使用者放入的 .mp3，優先平滑交叉淡入播放；若無則自動啟用內建艾爾登管弦樂引擎
  fetch(url, { method: 'HEAD' })
    .then((res) => {
      if (bgmState.currentTrack !== trackKey) return;
      if (res.ok) {
        bgmState.customTrackAvailable[trackKey] = true;
        stopSynthBgm(1.0);
        const audioEl = new Audio(url);
        audioEl.loop = true;
        audioEl.volume = 0;
        bgmState.activeAudioEl = audioEl;
        audioEl.play().then(() => fadeInHtmlAudio(audioEl, 1500)).catch(() => startSynthBgm(trackKey));
      } else {
        bgmState.customTrackAvailable[trackKey] = false;
        startSynthBgm(trackKey);
      }
    })
    .catch(() => {
      if (bgmState.currentTrack !== trackKey) return;
      bgmState.customTrackAvailable[trackKey] = false;
      startSynthBgm(trackKey);
    });
}

export default AudioSystem;