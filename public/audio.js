'use strict';

/* =============================================================================
   PagerAudio · 90년대 삐삐 전자음 합성기 (Web Audio API)
   -----------------------------------------------------------------------------
   · 숫자 키 = DTMF 톤 (실제 전화기/삐삐 키패드 음)
   · 전송 = 띠리릭! 상승 3연음
   · 수신 = 삐-삐-삐-삐! 리듬 호출음 (백라이트/LED 깜빡임과 같은 박자)
   · 무음 모드 / 첫 터치 언락(모바일 자동재생 정책)
   ============================================================================= */

(function () {
  let ctx = null;
  let master = null;
  let muted = false;
  let noiseBuffer = null;

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.32;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      try {
        ctx.resume();
      } catch (e) {
        /* ignore */
      }
    }
    return ctx;
  }

  function unlock() {
    const c = ensure();
    if (!c) return;
    if (c.state === 'suspended') c.resume();
    // 무음 버퍼 하나 재생해서 iOS/안드로이드 잠금 해제
    try {
      const b = c.createBuffer(1, 1, 22050);
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    } catch (e) {
      /* ignore */
    }
  }

  function tone(opts) {
    const c = ensure();
    if (!c) return;
    const t0 = c.currentTime + (opts.delay || 0);
    const dur = opts.dur || 0.06;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = opts.type || 'square';
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.sweepTo) osc.frequency.exponentialRampToValueAtTime(opts.sweepTo, t0 + dur);
    const vol = (opts.vol == null ? 0.5 : opts.vol) * (muted ? 0 : 1);
    if (!vol) return;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.012, dur * 0.3));
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function clickNoise(opts) {
    const c = ensure();
    if (!c || muted) return;
    if (!noiseBuffer) {
      const len = Math.floor(c.sampleRate * 0.06);
      noiseBuffer = c.createBuffer(1, len, c.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = opts.freq || 1800;
    bp.Q.value = 1.2;
    const g = c.createGain();
    g.gain.value = opts.vol == null ? 0.35 : opts.vol;
    src.connect(bp);
    bp.connect(g);
    g.connect(master);
    src.start(c.currentTime + (opts.delay || 0));
  }

  const DTMF = {
    '0': [941, 1336], '1': [697, 1209], '2': [697, 1336], '3': [697, 1477],
    '4': [770, 1209], '5': [770, 1336], '6': [770, 1477],
    '7': [852, 1209], '8': [852, 1336], '9': [852, 1477],
    '*': [941, 1209], '#': [941, 1477]
  };

  function key(ch) {
    const f = DTMF[ch] || [880, 1200];
    tone({ freq: f[0], dur: 0.055, type: 'sine', vol: 0.4 });
    tone({ freq: f[1], dur: 0.055, type: 'sine', vol: 0.32 });
    clickNoise({ freq: 2600, vol: 0.14, delay: 0 });
  }

  function nav() {
    tone({ freq: 1560, dur: 0.03, type: 'square', vol: 0.22 });
  }

  function ok() {
    tone({ freq: 1320, dur: 0.05, type: 'square', vol: 0.3 });
    tone({ freq: 1760, dur: 0.06, type: 'square', vol: 0.26, delay: 0.06 });
  }

  function send() {
    // 띠리릭! — 짧게 올라가는 3연음 + 살짝 튀는 잡음
    tone({ freq: 760, dur: 0.05, type: 'square', vol: 0.34 });
    tone({ freq: 1140, dur: 0.05, type: 'square', vol: 0.32, delay: 0.055 });
    tone({ freq: 1520, dur: 0.09, type: 'square', vol: 0.3, delay: 0.11 });
    clickNoise({ freq: 3200, vol: 0.12, delay: 0.11 });
  }

  function error() {
    tone({ freq: 220, dur: 0.13, type: 'sawtooth', vol: 0.28 });
    tone({ freq: 165, dur: 0.16, type: 'sawtooth', vol: 0.24, delay: 0.14 });
  }

  function power() {
    tone({ freq: 440, dur: 0.07, type: 'triangle', vol: 0.3 });
    tone({ freq: 660, dur: 0.09, type: 'triangle', vol: 0.28, delay: 0.08 });
  }

  let ringTimers = [];
  /**
   * 옛날 호출기 벨: 삐-삐-삐-삐! (2마디)
   * onBeat(i) 로 LED/백라이트 깜빡임을 같은 박자에 맞춘다.
   */
  function ring(onBeat) {
    stopRing();
    const c = ensure();
    const beats = [];
    const beep = 0.075;
    const gap = 0.085;
    for (let phrase = 0; phrase < 2; phrase++) {
      const base = phrase * (beep * 4 + gap * 4 + 0.42);
      for (let i = 0; i < 4; i++) beats.push(base + i * (beep + gap));
    }
    if (c && !muted) {
      for (const t of beats) {
        tone({ freq: 2320, dur: beep, type: 'square', vol: 0.42, delay: t });
        tone({ freq: 1160, dur: beep, type: 'sine', vol: 0.14, delay: t });
      }
    }
    if (typeof onBeat === 'function') {
      for (let i = 0; i < beats.length; i++) {
        ringTimers.push(setTimeout(() => onBeat(i), beats[i] * 1000));
      }
      ringTimers.push(setTimeout(() => onBeat(-1), (beats[beats.length - 1] + 0.2) * 1000));
    }
    return () => stopRing();
  }

  function stopRing() {
    for (const t of ringTimers) clearTimeout(t);
    ringTimers = [];
  }

  function vibrate(pattern) {
    if (muted) return;
    if (navigator.vibrate) {
      try {
        navigator.vibrate(pattern || [70, 45, 70, 45, 70, 220, 70, 45, 70, 45, 70]);
      } catch (e) {
        /* ignore */
      }
    }
  }

  function setMuted(v) {
    muted = !!v;
    if (muted) stopRing();
  }

  window.PagerAudio = {
    unlock,
    key,
    nav,
    ok,
    send,
    error,
    power,
    ring,
    stopRing,
    vibrate,
    setMuted,
    isMuted: () => muted,
    debug: () => ({ state: ctx ? ctx.state : 'none', muted, hasCtx: !!ctx })
  };
})();
