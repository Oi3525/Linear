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
// 舊版具名函式相容橋接（確保現有檔案 import 不報錯）
// ==========================================

export function initAudio() {
  AudioSystem.init();
}

export function playShootSound(isStage3 = false) {
  AudioSystem.playPlayerShoot(isStage3);
}

export function playHitSound(isSpecial = false) {
  if (isSpecial) {
    AudioSystem.playCrystalHit();
  } else {
    AudioSystem.playBulletHit();
  }
}

export function playRollSound() {
  AudioSystem.playPlayerRoll();
}

export function playSkillSound(keyCode) {
  if (keyCode === 'KeyQ') AudioSystem.playSkillQ();
  else if (keyCode === 'KeyE') AudioSystem.playSkillE();
  else if (keyCode === 'KeyR') AudioSystem.playSkillR();
  else if (keyCode === 'KeyF') AudioSystem.playSkillF();
  else AudioSystem.playSkillE();
}

export function playPlayerHurtSound() {
  AudioSystem.playPlayerHurt();
}

export function playShieldReflectSound() {
  AudioSystem.playSkillF();
}

export function playBossSlapSound() {
  AudioSystem.playEliteGoblinAttack();
}

export function playBossFireballSound() {
  AudioSystem.playNecromancerCast();
}

export function playExplosionSound() {
  AudioSystem.playCrystalShatter();
}

export function playBossSlamSound() {
  AudioSystem.playBossUltimate();
}

export function playPhase2Sound() {
  AudioSystem.playPhase1To2();
}

export function playEigenvectorStrikeSound(outcome = 'success') {
  if (outcome === 'success') AudioSystem.playBossUltimate();
  else AudioSystem.playSkillF();
}

export function playEnemyAttackSound(type = 'melee') {
  if (type === 'ranged') AudioSystem.playSkeletonShoot();
  else AudioSystem.playGoblinAttack();
}

export default AudioSystem;