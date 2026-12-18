'use strict';

// 효과음은 파일 없이 Web Audio로 합성한다. 브라우저 정책상 첫 입력 때 unlock()으로 켠다.
(function () {
  const MUTE_KEY = 'omok.muted';
  let ctx = null;
  let master = null;
  let muted = localStorage.getItem(MUTE_KEY) === '1';

  function unlock() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.8;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function setMuted(value) {
    muted = value;
    localStorage.setItem(MUTE_KEY, value ? '1' : '0');
    if (master) master.gain.setTargetAtTime(value ? 0 : 0.8, ctx.currentTime, 0.02);
  }

  function ready() {
    return ctx && ctx.state === 'running' && !muted;
  }

  function envGain(t, peak, attack, decay) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(master);
    return g;
  }

  function tone(freq, t, { type = 'sine', peak = 0.2, attack = 0.005, decay = 0.2, slideTo = null } = {}) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + attack + decay);
    osc.connect(envGain(t, peak, attack, decay));
    osc.start(t);
    osc.stop(t + attack + decay + 0.05);
  }

  // 돌이 나무판에 닿는 "딱": 짧은 잡음 + 낮은 울림.
  function stone(strong) {
    const t = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.05);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 2400 + Math.random() * 500;
    band.Q.value = 1.4;
    noise.connect(band);
    band.connect(envGain(t, strong ? 0.9 : 0.6, 0.001, 0.06));
    noise.start(t);
    tone(strong ? 170 : 150, t, { type: 'sine', peak: strong ? 0.35 : 0.25, attack: 0.002, decay: 0.12, slideTo: 90 });
  }

  const SOUNDS = {
    place: () => stone(true),
    placeOpp: () => stone(false),
    tick: () => tone(1250, ctx.currentTime, { type: 'square', peak: 0.05, decay: 0.04 }),
    tickUrgent: () => tone(1650, ctx.currentTime, { type: 'square', peak: 0.08, decay: 0.05 }),
    start: () => {
      const t = ctx.currentTime;
      tone(523, t, { type: 'triangle', peak: 0.15, decay: 0.15 });
      tone(784, t + 0.1, { type: 'triangle', peak: 0.15, decay: 0.25 });
    },
    win: () => {
      const t = ctx.currentTime;
      [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.09, { type: 'triangle', peak: 0.18, decay: 0.35 }));
      tone(1568, t + 0.4, { type: 'sine', peak: 0.08, decay: 0.8 });
    },
    lose: () => {
      const t = ctx.currentTime;
      [392, 330, 262].forEach((f, i) => tone(f, t + i * 0.16, { type: 'sine', peak: 0.16, decay: 0.4 }));
    },
    error: () => tone(200, ctx.currentTime, { type: 'sawtooth', peak: 0.06, decay: 0.12, slideTo: 140 }),
    join: () => tone(880, ctx.currentTime, { type: 'sine', peak: 0.12, decay: 0.3, slideTo: 1320 }),
  };

  function play(name) {
    if (!ready() || !SOUNDS[name]) return;
    SOUNDS[name]();
  }

  window.OmokAudio = { unlock, play, setMuted, isMuted: () => muted };
}());
