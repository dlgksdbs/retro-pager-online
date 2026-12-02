'use strict';

/* =============================================================================
   PagerLCD · 90년대 삐삐 도트 매트릭스 액정 렌더러
   -----------------------------------------------------------------------------
   5×7 픽셀 폰트를 실제 액정처럼 점(dot) 하나하나로 찍는다.
   좌표 단위 = 도트 격자 (90 × 52). scale 2 를 주면 10×14 도트짜리 큰 글씨.
   ============================================================================= */

(function () {
  const COLS = 90;
  const ROWS = 52;

  const GLYPHS = {
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
    '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
    '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
    '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
    '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
    '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
    '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
    '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
    A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
    C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
    D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
    E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
    G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
    H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
    J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
    K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
    L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
    N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
    R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
    T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
    V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
    W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
    X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
    Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
    Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
    ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
    '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
    ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
    '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
    '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
    ',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
    '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
    '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
    '*': ['00000', '10101', '01110', '11111', '01110', '10101', '00000'],
    '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
    '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
    '<': ['00010', '00100', '01000', '10000', '01000', '00100', '00010'],
    '>': ['01000', '00100', '00010', '00001', '00010', '00100', '01000'],
    '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
    "'": ['00100', '00100', '00000', '00000', '00000', '00000', '00000'],
    '"': ['01010', '01010', '00000', '00000', '00000', '00000', '00000'],
    '%': ['11001', '11010', '00100', '00100', '01000', '10011', '00011'],
    '@': ['01110', '10001', '10111', '10101', '10111', '10000', '01110']
  };

  const COLOR = {
    off: 'rgba(28, 74, 44, 0.55)',
    dark: 'rgba(9, 26, 15, 0.9)',
    lit: '#7dff9f',
    litDim: '#4bd97a',
    glow: 'rgba(125, 255, 159, 0.85)',
    bg1: '#0d2a17',
    bg2: '#0a2113',
    bg3: '#061a0d'
  };

  const TINTS = {
    green: {
      off: 'rgba(28, 74, 44, 0.55)',
      lit: '#7dff9f',
      litDim: '#4bd97a',
      glow: 'rgba(125, 255, 159, 0.85)',
      bg1: '#0d2a17',
      bg2: '#0a2113',
      bg3: '#061a0d'
    },
    amber: {
      off: 'rgba(86, 58, 16, 0.55)',
      lit: '#ffc861',
      litDim: '#d99a34',
      glow: 'rgba(255, 200, 97, 0.85)',
      bg1: '#2a1a06',
      bg2: '#211405',
      bg3: '#190f04'
    }
  };

  class LCD {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.pitch = 4;
      this.rows = ROWS;
      this.cols = COLS;
      this.resize();
    }

    setTint(name) {
      const t = TINTS[name] || TINTS.green;
      Object.assign(COLOR, t);
      this.tint = name === 'amber' ? 'amber' : 'green';
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const cssWidth = Math.max(120, rect.width || 330);
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cssHeight = (cssWidth * ROWS) / COLS;
      this.canvas.width = Math.round(cssWidth * dpr);
      this.canvas.height = Math.round(cssHeight * dpr);
      this.canvas.style.height = 'auto';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.cssWidth = cssWidth;
      this.cssHeight = cssHeight;
      this.pitch = cssWidth / COLS;
      this.ds = this.pitch * 0.74;
    }

    clear() {
      const { ctx, cssWidth, cssHeight } = this;
      ctx.clearRect(0, 0, cssWidth, cssHeight);
      // 액정 바탕 + 안쪽 비네트
      const grad = ctx.createLinearGradient(0, 0, cssWidth, cssHeight);
      grad.addColorStop(0, COLOR.bg1);
      grad.addColorStop(0.5, COLOR.bg2);
      grad.addColorStop(1, COLOR.bg3);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cssWidth, cssHeight);
      // 꺼진 점 격자
      ctx.fillStyle = COLOR.off;
      const d = this.ds;
      const p = this.pitch;
      const r = Math.max(0.5, d * 0.32);
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          this.roundRect(x * p + (p - d) / 2, y * p + (p - d) / 2, d, d, r);
        }
      }
      ctx.fill();
    }

    roundRect(x, y, w, h, r) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    /** 도트 하나 찍기 */
    dot(gx, gy, color, glow) {
      if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return;
      const ctx = this.ctx;
      const p = this.pitch;
      const d = this.ds;
      ctx.fillStyle = color;
      if (glow) {
        ctx.shadowColor = COLOR.glow;
        ctx.shadowBlur = Math.max(2, p * 1.2);
      }
      const x = gx * p + (p - d) / 2;
      const y = gy * p + (p - d) / 2;
      this.roundRect(x, y, d, d, d * 0.34);
      ctx.fill();
      if (glow) ctx.shadowBlur = 0;
    }

    /** 픽셀 사각형(폰트 픽셀 하나 = scale×scale 도트) */
    pixel(gx, gy, scale, color, glow) {
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) this.dot(gx + dx, gy + dy, color, glow);
      }
    }

    charWidth(scale) {
      return 6 * scale;
    }

    measure(text, scale = 1) {
      const n = String(text).length;
      if (!n) return 0;
      return n * 6 * scale - scale;
    }

    /** 글자 쓰기 · x,y 는 좌상단 도트 좌표, 반환값은 다음 x */
    write(text, x, y, scale = 1, opts = {}) {
      const str = String(text).toUpperCase();
      const color = opts.dim ? COLOR.litDim : COLOR.lit;
      const glow = opts.glow !== false;
      let cx = x;
      for (const ch of str) {
        const g = GLYPHS[ch] || GLYPHS['?'];
        for (let row = 0; row < 7; row++) {
          const line = g[row];
          for (let col = 0; col < 5; col++) {
            if (line[col] === '1') this.pixel(cx + col * scale, y + row * scale, scale, color, glow);
          }
        }
        cx += 6 * scale;
      }
      return cx;
    }

    /**
     * 한글·영문·숫자 문장을 도트로 찍는다.
     * 오프스크린 캔버스에 글자를 그려 픽셀을 샘플링 → 5×7 폰트에 없는 한글도 도트 매트릭스로 보인다.
     * opts: { w(도트폭, 기본 88), lines(줄 수, 기본 3), dim, size(글자 px, 기본 10) }
     */
    textBlock(str, x, y, opts = {}) {
      const maxW = opts.w || 88;
      const maxLines = opts.lines || 3;
      const size = opts.size || 10;
      const gap = 2;
      const color = opts.dim ? COLOR.litDim : COLOR.lit;
      const text = String(str == null ? '' : str);
      if (!text) return 0;
      if (!this._tc) {
        this._tc = document.createElement('canvas');
        this._tcx = this._tc.getContext('2d', { willReadFrequently: true });
      }
      const cv = this._tc;
      const cx = this._tcx;
      cv.width = Math.max(8, Math.round(maxW));
      cv.height = Math.round(maxLines * (size + gap) + 2);
      cx.clearRect(0, 0, cv.width, cv.height);
      cx.font = size + 'px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Nanum Gothic", sans-serif';
      cx.textBaseline = 'top';
      cx.fillStyle = '#fff';
      const lines = [];
      let line = '';
      for (const ch of text) {
        if (ch === '\n') {
          lines.push(line);
          line = '';
          continue;
        }
        if (cx.measureText(line + ch).width > maxW - 1 && line) {
          lines.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
      lines.push(line);
      const shown = lines.slice(0, maxLines);
      if (lines.length > maxLines && shown.length) {
        const last = shown[maxLines - 1];
        shown[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + '+';
      }
      shown.forEach((ln, i) => cx.fillText(ln, 0, i * (size + gap) + 1));
      const img = cx.getImageData(0, 0, cv.width, cv.height).data;
      for (let py = 0; py < cv.height; py++) {
        for (let px = 0; px < cv.width; px++) {
          if (img[(py * cv.width + px) * 4 + 3] > 90) this.dot(x + px, y + py, color, !opts.dim);
        }
      }
      return shown.length;
    }

    writeRight(text, xRight, y, scale = 1, opts = {}) {
      const w = this.measure(text, scale);
      return this.write(text, xRight - w, y, scale, opts);
    }

    writeCenter(text, y, scale = 1, opts = {}) {
      const w = this.measure(text, scale);
      return this.write(text, Math.round((COLS - w) / 2), y, scale, opts);
    }

    /** 깜빡이는 입력 커서 */
    cursor(x, y, scale = 1, visible = true) {
      if (!visible) return;
      for (let row = 0; row < 7 * scale; row++) {
        for (let col = 0; col < 5 * scale; col++) this.dot(x + col, y + row, COLOR.lit, false);
      }
    }

    /** 신호 세기 막대 (4칸) */
    signal(x, y, bars = 4) {
      for (let i = 0; i < 4; i++) {
        const h = 2 + i * 1.5;
        const on = i < bars;
        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            this.dot(x + i * 3 + dx, y + Math.round(7 - h) + dy, on ? COLOR.lit : COLOR.off, on);
          }
        }
      }
    }

    /** 배터리 아이콘 */
    battery(x, y, level = 0.8) {
      const ctx = this.ctx;
      const p = this.pitch;
      // 테두리
      ctx.strokeStyle = COLOR.litDim;
      ctx.lineWidth = Math.max(1, p * 0.26);
      ctx.strokeRect(x * p + p * 0.25, y * p + p * 0.25, 7.5 * p, 4.5 * p);
      ctx.fillStyle = COLOR.litDim;
      ctx.fillRect((x + 7.9) * p, (y + 1.4) * p, p * 0.7, p * 1.8);
      // 채움
      const wFill = Math.max(1, Math.round(6.5 * Math.max(0, Math.min(1, level))));
      ctx.fillStyle = COLOR.lit;
      ctx.fillRect((x + 0.7) * p, (y + 0.7) * p, wFill * p, 3.5 * p);
    }

    /** 종 모양(무음 표시용) — 아주 작은 픽셀 아이콘 */
    bell(x, y, muted) {
      const icon = muted
        ? ['00100', '01110', '11111', '11111', '00100', '01010', '00000']
        : ['00100', '01110', '01110', '11111', '11111', '00100', '01010'];
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 5; col++) {
          if (icon[row][col] === '1') this.dot(x + col, y + row, muted ? COLOR.litDim : COLOR.lit, !muted);
        }
      }
      if (muted) {
        for (let i = 0; i < 7; i++) this.dot(x + 5 + i, y + i, COLOR.litDim, false);
      }
    }

    /** 채워진 블록 (선택/강조) */
    block(x, y, w, h, color) {
      for (let gy = y; gy < y + h; gy++) {
        for (let gx = x; gx < x + w; gx++) this.dot(gx, gy, color || COLOR.lit, false);
      }
    }

    /** 구분선 */
    rule(y, x0 = 0, x1 = COLS) {
      for (let x = x0; x < x1; x++) this.dot(x, y, COLOR.litDim, false);
    }
  }

  LCD.COLS = COLS;
  LCD.ROWS = ROWS;
  LCD.COLOR = COLOR;
  window.PagerLCD = LCD;
})();
