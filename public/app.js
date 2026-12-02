'use strict';

/* =============================================================================
   삐삐 P-2012 · 앱 컨트롤러 (2세대)
   -----------------------------------------------------------------------------
   · 로그인 → 내 번호 → 수신함/문자·숫자 보내기
   · 폰 키보드 입력 + 레트로 숫자 키패드 토글
   · 최근 번호 원탭 답장 · 수신함 시트 · 웹 푸시 알림
   ============================================================================= */

(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const V = '20261202p2';

  const KEY = {
    token: 'pager.token.v1',
    muted: 'pager.muted.v1',
    light: 'pager.light.v1',
    case: 'pager.case.v1',
    lcd: 'pager.lcd.v1',
    keypad: 'pager.keypad.v1',
    recent: 'pager.recent.v1'
  };

  const S = {
    token: localStorage.getItem(KEY.token) || '',
    user: null,
    inbox: [],
    outbox: [],
    unread: 0,
    view: 'in',
    idx: 0,
    mode: 'inbox',
    to: '',
    digits: '',
    text: '',
    draft: null,
    sentInfo: null,
    errCode: '',
    errTimer: null,
    readTimer: null,
    muted: localStorage.getItem(KEY.muted) === '1',
    light: localStorage.getItem(KEY.light) !== '0',
    caseName: localStorage.getItem(KEY.case) || 'black',
    lcdTint: localStorage.getItem(KEY.lcd) || 'green',
    online: false,
    ws: null,
    wsTries: 0,
    ringTimer: null,
    backlightTimer: null,
    recent: [],
    notify: 'off',
    keypadOpen: localStorage.getItem(KEY.keypad) !== '0'
  };

  let LCD = null;
  let drawTimer = null;

  /* ------------------------------------------------------------------- utils */

  const digitsOf = (v) => String(v == null ? '' : v).replace(/[^0-9]/g, '');

  function normalizeDigits(v) {
    let s = String(v == null ? '' : v).replace(/\s+/g, '').replace(/[^0-9-]/g, '');
    s = s.replace(/-+/g, '-').replace(/^-|-$/g, '');
    return s;
  }

  function formatPager(v) {
    const d = digitsOf(v);
    if (!d) return '';
    if (d.length <= 4) return d;
    if (d.length <= 7) return d.slice(0, 3) + '-' + d.slice(3);
    return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  function formatTime(ts) {
    const d = new Date(ts);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function splitChunks(str, size) {
    const out = [];
    for (let i = 0; i < str.length; i += size) out.push(str.slice(i, i + size));
    return out;
  }

  let toastTimer = null;
  function toast(text, ms) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2200);
  }

  function setMsg(el, text, ok) {
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
  }

  async function api(path, opts) {
    const o = opts || {};
    const headers = { 'content-type': 'application/json' };
    if (S.token) headers.authorization = 'Bearer ' + S.token;
    let res;
    try {
      res = await fetch(path, {
        method: o.method || 'GET',
        headers,
        body: o.body ? JSON.stringify(o.body) : undefined,
        cache: 'no-store'
      });
    } catch (e) {
      throw Object.assign(new Error('서버에 연결이 안 돼'), { status: 0 });
    }
    let data = {};
    try {
      data = await res.json();
    } catch (e) {
      data = {};
    }
    if (!res.ok) throw Object.assign(new Error(data.error || '오류가 났어'), { status: res.status, data });
    return data;
  }

  /* ----------------------------------------------------------------- screens */

  function showScreen(name) {
    document.body.dataset.screen = name;
    window.scrollTo(0, 0);
  }

  function clearToken() {
    S.token = '';
    S.user = null;
    localStorage.removeItem(KEY.token);
    if (S.ws) {
      try {
        S.ws.close();
      } catch (e) {
        /* ignore */
      }
      S.ws = null;
    }
    S.online = false;
  }

  /* -------------------------------------------------------------------- auth */

  function bindAuth() {
    $$('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const which = tab.dataset.authTab;
        $$('.tab').forEach((t) => t.classList.toggle('is-on', t === tab));
        $('#f-login').classList.toggle('is-hidden', which !== 'login');
        $('#f-join').classList.toggle('is-hidden', which !== 'join');
        PagerAudio.unlock();
        PagerAudio.nav();
      });
    });

    $('#f-login').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = $('#login-msg');
      const btn = $('#login-submit');
      const username = $('#login-id').value.trim();
      const password = $('#login-pw').value;
      if (!username || !password) return setMsg(msg, '아이디와 비밀번호를 넣어줘');
      btn.disabled = true;
      setMsg(msg, '');
      try {
        const r = await api('/api/login', { method: 'POST', body: { username, password } });
        onAuth(r);
      } catch (err) {
        setMsg(msg, err.message);
        PagerAudio.error();
      } finally {
        btn.disabled = false;
      }
    });

    $('#f-join').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = $('#join-msg');
      const btn = $('#join-submit');
      const username = $('#join-id').value.trim();
      const password = $('#join-pw').value;
      if (!/^[0-9A-Za-z가-힣_\-]{2,20}$/.test(username)) {
        return setMsg(msg, '아이디는 한글·영문·숫자 2~20자로 정해줘');
      }
      if (password.length < 4) return setMsg(msg, '비밀번호는 4자 이상으로 정해줘');
      btn.disabled = true;
      setMsg(msg, '');
      try {
        const r = await api('/api/register', { method: 'POST', body: { username, password } });
        onAuth(r);
      } catch (err) {
        setMsg(msg, err.message);
        PagerAudio.error();
      } finally {
        btn.disabled = false;
      }
    });
  }

  async function onAuth(r) {
    S.token = r.token;
    localStorage.setItem(KEY.token, r.token);
    S.user = r.user;
    S.inbox = [];
    S.outbox = [];
    S.unread = 0;
    S.idx = 0;
    setMsg($('#login-msg'), '');
    setMsg($('#join-msg'), '');
    PagerAudio.unlock();
    PagerAudio.ok();
    if (!r.user.pager) {
      showNumber();
    } else {
      await refresh();
      enterPager();
    }
  }

  /* ------------------------------------------------------------ number setup */

  function bindNumber() {
    const input = $('#pager-input');
    const preview = $('#num-preview-value');
    input.addEventListener('input', () => {
      const d = digitsOf(input.value).slice(0, 11);
      input.value = d;
      preview.textContent = d ? formatPager(d) : '----';
      setMsg($('#num-msg'), '');
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('#btn-check').click();
      }
    });

    $('#btn-check').addEventListener('click', async () => {
      const d = digitsOf(input.value);
      if (d.length < 4 || d.length > 11) return setMsg($('#num-msg'), '숫자 4~11자리로 입력해줘');
      try {
        const r = await api('/api/pager/check?pager=' + encodeURIComponent(d));
        if (r.available) {
          setMsg($('#num-msg'), r.formatted + ' — 쓸 수 있는 번호야!', true);
          PagerAudio.ok();
        } else {
          setMsg($('#num-msg'), r.formatted + ' — 이미 누가 쓰고 있어. 다른 번호로!');
          PagerAudio.error();
        }
      } catch (e) {
        setMsg($('#num-msg'), e.message);
      }
    });

    $('#btn-save').addEventListener('click', async () => {
      const d = digitsOf(input.value);
      if (d.length < 4 || d.length > 11) return setMsg($('#num-msg'), '숫자 4~11자리로 입력해줘');
      try {
        const r = await api('/api/pager', { method: 'POST', body: { pager: d } });
        S.user = r.user;
        PagerAudio.ok();
        toast('내 삐삐 번호 ' + r.user.pagerFormatted + ' 등록 완료!');
        await refresh();
        enterPager();
      } catch (e) {
        setMsg($('#num-msg'), e.message);
        PagerAudio.error();
      }
    });
  }

  function showNumber() {
    showScreen('number');
    const input = $('#pager-input');
    if (input) {
      input.value = '';
      $('#num-preview-value').textContent = '----';
      setMsg($('#num-msg'), '');
    }
  }

  /* ------------------------------------------------------------------- pager */

  function bindPager() {
    $('#screen-pager').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-key]');
      if (!btn || !$('#screen-pager').contains(btn)) return;
      press(btn.dataset.key);
    });

    $('#swatches').addEventListener('click', (e) => {
      const b = e.target.closest('.swatch');
      if (!b) return;
      if (b.dataset.case) {
        S.caseName = b.dataset.case;
        localStorage.setItem(KEY.case, S.caseName);
        applyTheme();
        PagerAudio.nav();
      } else if (b.dataset.lcd) {
        S.lcdTint = b.dataset.lcd;
        localStorage.setItem(KEY.lcd, S.lcdTint);
        applyTheme();
        PagerAudio.nav();
      }
    });

    const copyMe = async () => {
      const text = S.user && S.user.pagerFormatted ? S.user.pagerFormatted : '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        toast('내 번호 ' + text + ' 복사했어!');
      } catch (e) {
        toast('복사가 안 되면 길게 눌러 복사해줘: ' + text, 3200);
      }
      PagerAudio.nav();
    };
    $('#btn-copy').addEventListener('click', copyMe);
    $('#btn-me').addEventListener('click', copyMe);

    $('#btn-test').addEventListener('click', () => {
      PagerAudio.unlock();
      ringPager(1);
      toast('이게 수신 벨소리야 — 삐-삐-삐-삐!');
    });

    $('#btn-change').addEventListener('click', () => openSheet());
    $('#btn-logout').addEventListener('click', async () => {
      try {
        await api('/api/logout', { method: 'POST' });
      } catch (e) {
        /* ignore */
      }
      clearToken();
      showScreen('auth');
      toast('로그아웃했어');
    });

    $('#sticker').addEventListener('click', () => {
      const codes = $('#codes');
      codes.classList.toggle('is-hidden');
      PagerAudio.nav();
      if (!codes.classList.contains('is-hidden')) {
        setTimeout(() => codes.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
      }
    });

    /* --- 수신함 시트 */
    $('#btn-inbox').addEventListener('click', openInbox);
    $('#inbox-close').addEventListener('click', closeInbox);
    $('#inbox-sheet').addEventListener('click', (e) => {
      if (e.target === $('#inbox-sheet')) closeInbox();
    });

    /* --- 알림 */
    $('#btn-notify').addEventListener('click', () => {
      if (S.notify === 'unsupported') return toast('이 브라우저는 알림을 지원하지 않아');
      if (S.notify === 'blocked') return toast('브라우저 설정에서 알림을 허용해줘', 3000);
      if (S.notify === 'on') return toast('알림 켜져 있어 — 문자 오면 울려', 2000);
      enablePush();
    });

    /* --- 쓰기 */
    const toEl = $('#compose-to');
    const textEl = $('#compose-text');
    toEl.addEventListener('input', () => {
      const d = digitsOf(toEl.value).slice(0, 11);
      toEl.value = d;
      S.to = d;
      if (S.mode === 'inbox' || S.mode === 'sent' || S.mode === 'error') S.mode = d ? 'to' : 'inbox';
      draw();
    });
    textEl.addEventListener('input', () => {
      S.text = textEl.value.slice(0, 120);
      const c = $('#compose-count');
      if (c) c.textContent = S.text.length + '/120';
      draw();
    });
    textEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        sendNow();
      }
    });

    $('#btn-send').addEventListener('click', sendNow);
    $('#btn-reply').addEventListener('click', () => {
      if (S.inbox.length) replyTo(S.inbox[0]);
      else toast('아직 받은 문자가 없어');
    });

    $('#btn-keypad').addEventListener('click', () => setKeypad(!S.keypadOpen));

    $('#recent').addEventListener('click', (e) => {
      const chip = e.target.closest('.rchip');
      if (!chip) return;
      setRecipient(chip.dataset.num);
      textEl.focus();
      PagerAudio.nav();
    });

    window.addEventListener('keydown', (e) => {
      if (document.body.dataset.screen !== 'pager') return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === '*') press('star');
      else if (e.key === '#') press('hash');
      else if (e.key === 'Enter') press('send');
      else if (e.key === 'Backspace') {
        e.preventDefault();
        press('clear');
      } else if (e.key === 'ArrowLeft') press('prev');
      else if (e.key === 'ArrowRight') press('next');
    });

    window.addEventListener('resize', () => {
      if (!LCD) return;
      LCD.resize();
      draw();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && S.user && S.user.pager) {
        if (!S.ws || S.ws.readyState > 1) connectWS();
        else if (S.ws.readyState === 1) syncMe();
      }
    });
  }

  function setKeypad(open) {
    S.keypadOpen = !!open;
    localStorage.setItem(KEY.keypad, S.keypadOpen ? '1' : '0');
    const panel = $('#keypad-panel');
    if (panel) panel.classList.toggle('is-hidden', !S.keypadOpen);
    const btn = $('#btn-keypad');
    if (btn) {
      btn.setAttribute('aria-pressed', S.keypadOpen ? 'true' : 'false');
      btn.textContent = S.keypadOpen ? '⌨ 숫자판' : '🔢 숫자판';
    }
  }

  function applyTheme() {
    const pager = $('#pager');
    if (!pager) return;
    pager.dataset.case = S.caseName;
    pager.dataset.lcd = S.lcdTint;
    pager.classList.toggle('backlit', S.light);
    pager.classList.toggle('dim', !S.light);
    if (LCD) LCD.setTint(S.lcdTint);
    $$('.swatch').forEach((s) => {
      const on = (s.dataset.case && s.dataset.case === S.caseName) || (s.dataset.lcd && s.dataset.lcd === S.lcdTint);
      s.classList.toggle('is-on', !!on);
    });
    $('#mute-icon').textContent = S.muted ? '✕' : '♪';
    PagerAudio.setMuted(S.muted);
  }

  /* --------------------------------------------------------------- lcd draw */

  function initLcd() {
    const canvas = $('#lcd');
    if (!canvas) return;
    LCD = new window.PagerLCD(canvas);
    LCD.setTint(S.lcdTint);
    draw();
    clearInterval(drawTimer);
    drawTimer = setInterval(draw, 380);
  }

  function draw() {
    if (!LCD) return;
    const blink = Math.floor(Date.now() / 500) % 2 === 0;
    LCD.clear();
    drawStatus();
    switch (S.mode) {
      case 'to':
        drawComposeTo(blink);
        break;
      case 'msg':
        drawComposeMsg(blink);
        break;
      case 'sent':
        drawSent();
        break;
      case 'error':
        drawError();
        break;
      default:
        drawInbox(blink);
    }
  }

  function drawStatus() {
    LCD.signal(1, 1, S.online ? 4 : 2);
    LCD.bell(15, 1, S.muted);
    if (S.unread > 0) LCD.write('M' + Math.min(S.unread, 9), 28, 1, 1);
    if (S.draft || S.text) LCD.write('D', 41, 1, 1, { dim: true, glow: false });
    const t = new Date();
    LCD.writeRight(pad2(t.getHours()) + ':' + pad2(t.getMinutes()), 72, 1, 1, { dim: true, glow: false });
    LCD.battery(78, 1, 0.86);
  }

  function drawInbox(blink) {
    const list = S.view === 'in' ? S.inbox : S.outbox;
    if (!list.length) {
      LCD.writeCenter('NO CALL', 16, 1);
      LCD.writeCenter(S.view === 'in' ? 'WAITING...' : 'NOTHING SENT', 27, 1, { dim: true });
      if (S.user && S.user.pagerFormatted) {
        LCD.writeCenter(S.user.pagerFormatted, 40, 1, { dim: true });
      }
      LCD.writeCenter('문자 · 숫자 OK', 47, 1, { dim: true });
      return;
    }
    if (S.idx >= list.length) S.idx = list.length - 1;
    if (S.idx < 0) S.idx = 0;
    const m = list[S.idx];
    const head = (S.view === 'in' ? 'CALL ' : 'SENT ') + (S.idx + 1) + '/' + list.length;
    LCD.write(head, 1, 10, 1);
    if (S.view === 'in' && !m.read) LCD.writeRight('NEW', 89, 10, 1);
    const peer = S.view === 'in' ? m.fromPager : m.toPager;

    if (m.text) {
      LCD.writeRight(String(peer || ''), 89, 18, 1, { dim: true });
      LCD.textBlock(m.text, 1, 25, { w: 88, lines: 2, size: 9 });
      return;
    }

    const d = String(m.digits || '');
    if (d.length <= 7) {
      const w = LCD.measure(d, 2);
      LCD.write(d, Math.max(1, Math.round((90 - w) / 2)), 18, 2);
    } else {
      const lines = splitChunks(d, 14).slice(0, 2);
      lines.forEach((ln, k) => LCD.write(ln, 1, 17 + k * 9, 1));
    }
    LCD.write(S.view === 'in' ? 'F' : 'T', 1, 34, 1, { dim: true });
    LCD.writeRight(peer, 89, 34, 1);
    LCD.write(formatTime(m.ts), 1, 43, 1);
  }

  function drawComposeTo(blink) {
    LCD.write('SEND TO', 1, 12, 1);
    LCD.writeRight(S.to.length + '/11', 89, 12, 1, { dim: true });
    const shown = formatPager(S.to) || '';
    const big = shown.length <= 7;
    const scale = big ? 2 : 1;
    const y = big ? 20 : 24;
    const w = LCD.measure(shown, scale);
    const x = Math.max(1, Math.round((90 - w) / 2) - 3);
    const end = LCD.write(shown, x, y, scale);
    LCD.cursor(Math.min(84, end + (big ? 2 : 1)), y, scale, blink);
    LCD.write('# NEXT', 2, 44, 1, { dim: true });
    LCD.writeRight('* DEL', 89, 44, 1, { dim: true });
  }

  function drawComposeMsg(blink) {
    const typed = S.text;
    LCD.write('TO', 1, 12, 1, { dim: true });
    LCD.writeRight(formatPager(S.to), 89, 12, 1);
    if (typed) {
      LCD.textBlock(typed, 1, 20, { w: 88, lines: 2 });
      LCD.cursor(2, 42, 1, blink);
      LCD.writeRight('# SEND', 89, 44, 1, { dim: true });
      return;
    }
    const d = S.digits;
    if (d.length <= 7) {
      const w = LCD.measure(d, 2);
      const x = Math.max(1, Math.round((90 - w) / 2));
      const end = LCD.write(d, x, 20, 2);
      LCD.cursor(Math.min(84, (d.length ? end : x) + 2), 20, 2, blink);
    } else {
      const lines = splitChunks(d, 14).slice(0, 2);
      lines.forEach((ln, k) => LCD.write(ln, 1, 19 + k * 9, 1));
      const last = lines[lines.length - 1];
      LCD.cursor(Math.min(85, 1 + last.length * 6 + 1), 19 + (lines.length - 1) * 9, 1, blink);
    }
    LCD.write('# SEND', 2, 44, 1, { dim: true });
    LCD.writeRight('* DEL', 89, 44, 1, { dim: true });
  }

  function drawSent() {
    LCD.writeCenter('SENT!', 14, 2);
    if (S.sentInfo) {
      LCD.writeCenter(String(S.sentInfo.to || '').replace(/-/g, ''), 35, 1);
      LCD.writeCenter(S.sentInfo.live ? 'LIVE' : 'SAVED', 44, 1, { dim: true });
    }
  }

  function drawError() {
    LCD.writeCenter('ERROR', 16, 2);
    LCD.writeCenter(S.errCode || '', 37, 1);
    LCD.writeCenter('TRY AGAIN', 45, 1, { dim: true });
  }

  /* ------------------------------------------------------------------ keys */

  function press(key) {
    PagerAudio.unlock();
    if (S.view === 'in' && S.mode === 'inbox' && S.idx === 0) markCurrentRead();
    if (/^[0-9]$/.test(key)) {
      PagerAudio.key(key);
      onDigit(key);
      syncCompose();
      draw();
      return;
    }
    switch (key) {
      case 'star':
        PagerAudio.key('*');
        onBackspace();
        syncCompose();
        draw();
        break;
      case 'hash':
        PagerAudio.key('#');
        onConfirm();
        break;
      case 'send':
        onSend();
        break;
      case 'clear':
        PagerAudio.nav();
        onBackspace();
        syncCompose();
        draw();
        break;
      case 'prev':
        PagerAudio.nav();
        navigate(1);
        break;
      case 'next':
        PagerAudio.nav();
        navigate(-1);
        break;
      case 'box':
        PagerAudio.nav();
        S.view = S.view === 'in' ? 'out' : 'in';
        S.idx = 0;
        S.mode = 'inbox';
        if (S.view === 'in') markCurrentRead();
        toast(S.view === 'in' ? '수신함' : '발신함', 1200);
        draw();
        break;
      case 'mute':
        S.muted = !S.muted;
        localStorage.setItem(KEY.muted, S.muted ? '1' : '0');
        PagerAudio.setMuted(S.muted);
        PagerAudio.nav();
        $('#mute-icon').textContent = S.muted ? '✕' : '♪';
        toast(S.muted ? '무음 모드 (진동도 꺼짐)' : '소리 켜짐', 1400);
        draw();
        break;
      case 'light':
        S.light = !S.light;
        localStorage.setItem(KEY.light, S.light ? '1' : '0');
        applyTheme();
        PagerAudio.nav();
        draw();
        break;
      default:
        break;
    }
  }

  function syncCompose() {
    const toEl = $('#compose-to');
    if (toEl && document.activeElement !== toEl) toEl.value = S.to || '';
    const textEl = $('#compose-text');
    if (textEl && document.activeElement !== textEl && S.mode === 'msg' && !S.text) {
      textEl.value = S.digits || '';
    }
    const c = $('#compose-count');
    if (c && textEl) c.textContent = String(textEl.value || '').length + '/120';
  }

  function onDigit(d) {
    if (S.mode === 'inbox') {
      S.mode = 'to';
      S.to = d;
      S.digits = '';
      S.text = '';
      S.draft = null;
      S.view = 'in';
      S.idx = 0;
      return;
    }
    if (S.mode === 'to') {
      if (S.to.length < 11) S.to += d;
      return;
    }
    if (S.mode === 'msg') {
      if (S.digits.replace(/-/g, '').length < 20) {
        S.digits += d;
        S.draft = { mode: 'msg', to: S.to, digits: S.digits };
      }
      return;
    }
    if (S.mode === 'sent' || S.mode === 'error') {
      S.mode = 'to';
      S.to = d;
      S.digits = '';
      S.text = '';
      return;
    }
  }

  function onBackspace() {
    if (S.mode === 'to') {
      if (S.to) S.to = S.to.slice(0, -1);
      else S.mode = 'inbox';
      return;
    }
    if (S.mode === 'msg') {
      if (S.text) {
        S.text = '';
        const t = $('#compose-text');
        if (t) t.value = '';
      }
      if (S.digits) {
        S.digits = S.digits.slice(0, -1);
        S.draft = { mode: 'msg', to: S.to, digits: S.digits };
      } else {
        S.mode = 'to';
      }
      return;
    }
    if (S.mode === 'sent' || S.mode === 'error') {
      S.mode = 'inbox';
    }
  }

  async function onConfirm() {
    if (S.mode === 'inbox') return startCompose();
    if (S.mode === 'to') return confirmTo();
    if (S.mode === 'msg') return sendNow({ fromKeypad: true });
  }

  function onSend() {
    if (S.mode === 'inbox') return startCompose();
    if (S.mode === 'to') {
      confirmTo();
      return;
    }
    if (S.mode === 'msg') {
      sendNow({ fromKeypad: true });
      return;
    }
    S.mode = 'inbox';
    draw();
  }

  function startCompose() {
    if (S.draft) {
      S.mode = S.draft.mode;
      S.to = S.draft.to;
      S.digits = S.draft.digits || '';
      toast('쓰던 호출 이어서 찍기', 1400);
    } else {
      S.mode = 'to';
      S.to = '';
      S.digits = '';
      S.text = '';
    }
    PagerAudio.ok();
    syncCompose();
    draw();
  }

  async function confirmTo() {
    if (S.to.length < 4) {
      lcdError('SHORT', '번호는 4자리부터야');
      return;
    }
    let exists = true;
    let online = false;
    try {
      const r = await api('/api/lookup?pager=' + encodeURIComponent(S.to));
      exists = !!r.exists;
      online = !!r.online;
      if (r.formatted) S.to = digitsOf(r.formatted);
    } catch (e) {
      /* 조회 실패는 전송 단계에서 다시 확인 */
    }
    if (!exists) {
      lcdError('NO PAGER', '그 번호의 삐삐가 없어. 번호를 확인해줘');
      return;
    }
    S.mode = 'msg';
    S.digits = '';
    S.draft = { mode: 'msg', to: S.to, digits: '' };
    PagerAudio.ok();
    toast(online ? '지금 켜져 있어 — 바로 도착!' : '지금은 꺼져 있어 — 켜면 받아', 1800);
    syncCompose();
    draw();
  }

  /* ------------------------------------------------------------------ send */

  async function sendNow(opts) {
    const o = opts || {};
    const to = digitsOf((S.to || '') + '') || digitsOf($('#compose-to') && $('#compose-to').value);
    const raw = String(S.text || '').trim();
    if (!to || to.length < 4) {
      lcdError('NO NUM', '받는 번호를 4자리 이상 넣어줘');
      return;
    }
    if (!raw && !S.digits) {
      lcdError('NO MSG', '보낼 문자나 숫자를 입력해줘');
      return;
    }
    const numeric = raw ? /^[0-9\-\s]+$/.test(raw) : true;
    const digits = numeric ? normalizeDigits(raw || S.digits) : '';
    const text = numeric ? '' : raw;
    if (digits && (digitsOf(digits).length < 1 || digitsOf(digits).length > 20)) {
      lcdError('CHECK NUM', '숫자는 1~20자리로 보내줘');
      return;
    }
    try {
      const r = await api('/api/send', { method: 'POST', body: { to, digits, text } });
      S.outbox.unshift(r.message);
      S.sentInfo = { to: r.message.toPager, live: !!r.delivered };
      S.mode = 'sent';
      S.draft = null;
      S.digits = '';
      S.text = '';
      const tEl = $('#compose-text');
      if (tEl) tEl.value = '';
      const c = $('#compose-count');
      if (c) c.textContent = '0/120';
      S.to = to;
      rememberRecent(to);
      PagerAudio.send();
      PagerAudio.vibrate([28, 26, 28]);
      draw();
      setTimeout(() => {
        if (S.mode === 'sent') {
          S.mode = 'inbox';
          S.view = 'out';
          S.idx = 0;
          S.digits = '';
          draw();
        }
      }, 1500);
    } catch (e) {
      const code = e.status === 404 ? 'NO PAGER' : e.status === 429 ? 'SLOW DOWN' : e.status === 400 ? 'CHECK NUM' : 'NETWORK';
      lcdError(code, e.message);
    }
  }

  function lcdError(code, msg) {
    S.errCode = code;
    S.mode = 'error';
    PagerAudio.error();
    toast(msg, 2400);
    draw();
    clearTimeout(S.errTimer);
    S.errTimer = setTimeout(() => {
      if (S.mode === 'error') {
        S.mode = S.text ? 'msg' : S.digits ? 'msg' : S.to ? 'to' : 'inbox';
        draw();
      }
    }, 1900);
  }

  function navigate(dir) {
    const list = S.view === 'in' ? S.inbox : S.outbox;
    if (!list.length) {
      draw();
      return;
    }
    S.mode = 'inbox';
    const next = S.idx + dir;
    if (next < 0) {
      toast(S.view === 'in' ? '가장 최근 메시지야' : '가장 최근 발신이야', 1200);
      draw();
      return;
    }
    if (next > list.length - 1) {
      toast('더 옛날 기록은 없어', 1200);
      draw();
      return;
    }
    S.idx = next;
    if (S.view === 'in') markCurrentRead();
    draw();
  }

  function markCurrentRead() {
    clearTimeout(S.readTimer);
    const m = S.inbox[S.idx];
    if (!m || m.read) return;
    m.read = true;
    S.unread = Math.max(0, S.unread - 1);
    updateUnread();
    renderInbox();
    api('/api/read', { method: 'POST', body: { id: m.id } }).catch(() => {});
  }

  /* -------------------------------------------------------------- reception */

  function previewOf(m) {
    return m.text ? m.text : m.digits;
  }

  function onIncoming(m) {
    if (S.mode === 'to' || S.mode === 'msg') {
      S.draft = { mode: S.mode, to: S.to, digits: S.digits };
    }
    S.inbox.unshift(m);
    S.unread += 1;
    S.mode = 'inbox';
    S.view = 'in';
    S.idx = 0;
    clearTimeout(S.readTimer);
    S.readTimer = setTimeout(() => {
      markCurrentRead();
      draw();
    }, 5000);
    flashBacklight();
    ringPager(1);
    vibrate();
    toast('삐삐 왔어 — ' + m.fromPager + ' · ' + previewOf(m), 3200);
    updateUnread();
    renderInbox();
    rememberRecent(m.fromPager);
    draw();
    if (document.hidden) showSystemNotification(m);
  }

  function vibrate() {
    PagerAudio.vibrate([70, 45, 70, 45, 70, 220, 70, 45, 70, 45, 70]);
  }

  function flashBacklight() {
    const pager = $('#pager');
    if (!pager) return;
    pager.classList.add('backlit');
    clearTimeout(S.backlightTimer);
    S.backlightTimer = setTimeout(() => {
      pager.classList.toggle('backlit', S.light);
    }, 9000);
  }

  function ringPager(repeat) {
    const pager = $('#pager');
    if (!pager) return;
    pager.classList.add('ringing');
    $('#led').classList.add('on');
    PagerAudio.stopRing();
    clearTimeout(S.ringTimer);
    PagerAudio.ring(() => {});
    const len = 2600 * (repeat || 1);
    S.ringTimer = setTimeout(() => {
      pager.classList.remove('ringing');
      $('#led').classList.remove('on');
      PagerAudio.stopRing();
    }, len);
  }

  /* ---------------------------------------------------------------- websocket */

  function connectWS() {
    if (!S.token || !S.user || !S.user.pager) return;
    if (S.ws && S.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws;
    try {
      ws = new WebSocket(proto + '://' + location.host + '/ws?token=' + encodeURIComponent(S.token) + '&v=' + V);
    } catch (e) {
      scheduleReconnect();
      return;
    }
    S.ws = ws;
    ws.onopen = () => {
      if (S.ws !== ws) return;
      S.online = true;
      S.wsTries = 0;
      setConn(true);
      draw();
      syncMe();
      try {
        ws.send(JSON.stringify({ type: 'ping' }));
      } catch (e) {
        /* ignore */
      }
    };
    ws.onmessage = (ev) => {
      let d;
      try {
        d = JSON.parse(ev.data);
      } catch (e) {
        return;
      }
      if (!d || typeof d !== 'object') return;
      if (d.type === 'call' && d.message) onIncoming(d.message);
      else if (d.type === 'hello' && typeof d.unread === 'number') {
        S.unread = d.unread;
        updateUnread();
        draw();
      } else if (d.type === 'me' && d.user) {
        S.user = d.user;
        updateMe();
      }
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch (e) {
        /* ignore */
      }
    };
    ws.onclose = () => {
      if (S.ws !== ws) return;
      S.ws = null;
      S.online = false;
      setConn(false);
      draw();
      scheduleReconnect();
    };
  }

  function scheduleReconnect() {
    if (!S.token || !S.user || !S.user.pager) return;
    const n = S.wsTries++;
    const delay = Math.min(15000, 700 * Math.pow(1.6, n));
    setTimeout(() => {
      if (document.body.dataset.screen === 'pager' && (!S.ws || S.ws.readyState > 1)) connectWS();
    }, delay);
  }

  function setConn(online) {
    const el = $('#conn');
    if (!el) return;
    el.classList.toggle('off', !online);
    el.querySelector('span').textContent = online ? '연결됨' : '연결 중…';
  }

  async function syncMe() {
    try {
      const me = await api('/api/me');
      S.user = me.user;
      const known = new Set(S.inbox.map((m) => m.id));
      S.inbox = me.inbox;
      S.outbox = me.outbox;
      S.unread = me.unread;
      updateMe();
      updateUnread();
      renderInbox();
      draw();
      const fresh = me.inbox.filter((m) => !known.has(m.id));
      if (known.size && fresh.length && S.mode === 'inbox') {
        toast('새로 온 삐삐 ' + fresh.length + '건', 1800);
      }
    } catch (e) {
      if (e.status === 401) {
        clearToken();
        showScreen('auth');
      }
    }
  }

  async function refresh() {
    try {
      const me = await api('/api/me');
      S.user = me.user;
      S.inbox = me.inbox;
      S.outbox = me.outbox;
      S.unread = me.unread;
      updateMe();
      updateUnread();
      renderInbox();
    } catch (e) {
      if (e.status === 401) {
        clearToken();
        showScreen('auth');
        throw e;
      }
    }
  }

  function updateMe() {
    const el = $('#me-num');
    if (el && S.user) el.textContent = S.user.pagerFormatted || '----';
  }

  function updateUnread() {
    const b = $('#unread-badge');
    if (!b) return;
    const n = S.unread || 0;
    b.textContent = String(Math.min(n, 99));
    b.classList.toggle('on', n > 0);
  }

  /* -------------------------------------------------------------- recent num */

  function loadRecent() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY.recent) || '[]');
      if (Array.isArray(raw)) S.recent = raw.filter((x) => x && x.num).slice(0, 8);
    } catch (e) {
      S.recent = [];
    }
  }

  function rememberRecent(num) {
    const d = digitsOf(num);
    if (!d) return;
    S.recent = [{ num: d, ts: Date.now() }].concat(S.recent.filter((x) => x.num !== d)).slice(0, 8);
    try {
      localStorage.setItem(KEY.recent, JSON.stringify(S.recent));
    } catch (e) {
      /* ignore */
    }
    renderRecent();
  }

  function recentFromHistory() {
    const seen = new Map();
    const push = (num, ts) => {
      const d = digitsOf(num);
      if (!d) return;
      if (!seen.has(d) || seen.get(d) < ts) seen.set(d, ts);
    };
    S.inbox.forEach((m) => push(m.fromPager, m.ts));
    S.outbox.forEach((m) => push(m.toPager, m.ts));
    const merged = Array.from(seen.entries()).map(([num, ts]) => ({ num, ts }));
    for (const r of S.recent) if (!seen.has(r.num)) merged.push(r);
    return merged.sort((a, b) => b.ts - a.ts).slice(0, 8);
  }

  function renderRecent() {
    const el = $('#recent');
    if (!el) return;
    const list = recentFromHistory();
    el.textContent = '';
    for (const r of list.slice(0, 6)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rchip';
      b.dataset.num = r.num;
      b.textContent = formatPager(r.num);
      el.appendChild(b);
    }
  }

  function setRecipient(num) {
    const d = digitsOf(num);
    S.to = d.slice(0, 11);
    const el = $('#compose-to');
    if (el) el.value = S.to;
    if (S.mode === 'inbox' || S.mode === 'sent' || S.mode === 'error') S.mode = S.to ? 'to' : 'inbox';
    syncCompose();
    draw();
  }

  /* -------------------------------------------------------------- inbox view */

  function renderInbox() {
    const list = $('#inbox-list');
    if (!list) return;
    list.textContent = '';
    const empty = $('#inbox-empty');
    if (!S.inbox.length) {
      if (empty) empty.classList.remove('is-hidden');
      return;
    }
    if (empty) empty.classList.add('is-hidden');
    S.inbox.slice(0, 60).forEach((m, i) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'inbox-item' + (m.read ? '' : ' unread');
      item.dataset.id = m.id;
      const from = document.createElement('span');
      from.className = 'from';
      from.textContent = m.fromPager || '';
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = formatTime(m.ts);
      const body = document.createElement('span');
      body.className = 'body' + (m.text ? '' : ' digits');
      body.textContent = m.text || m.digits || '';
      const reply = document.createElement('span');
      reply.className = 'reply';
      reply.textContent = '답장 ▸';
      item.append(from, when, body, reply);
      item.addEventListener('click', () => replyTo(m, i));
      list.appendChild(item);
    });
  }

  function openInbox() {
    renderInbox();
    $('#inbox-sheet').classList.remove('is-hidden');
    PagerAudio.nav();
  }

  function closeInbox() {
    $('#inbox-sheet').classList.add('is-hidden');
    PagerAudio.nav();
  }

  function replyTo(m, idx) {
    if (!m) return;
    setRecipient(m.fromPager);
    if (S.inbox.includes(m)) {
      S.view = 'in';
      S.idx = typeof idx === 'number' ? idx : S.inbox.indexOf(m);
      markCurrentRead();
    }
    const t = $('#compose-text');
    closeInbox();
    if (t) setTimeout(() => t.focus(), 120);
    toast(formatPager(m.fromPager) + ' 에게 답장 — 보낼 내용을 입력해', 2200);
    draw();
  }

  /* --------------------------------------------------------------- push 알림 */

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function setNotifyState(state) {
    S.notify = state;
    const tx = $('#notify-tx');
    const ico = $('#notify-ico');
    const btn = $('#btn-notify');
    if (!tx || !ico || !btn) return;
    const map = {
      on: ['알림 켜짐', '🔔'],
      off: ['알림', '🔔'],
      blocked: ['차단됨', '🔕'],
      unsupported: ['불가', '🔕'],
      busy: ['연결 중', '⏳']
    };
    const m = map[state] || map.off;
    tx.textContent = m[0];
    ico.textContent = m[1];
    btn.classList.toggle('is-on', state === 'on');
  }

  function pushSupported() {
    return (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      typeof window !== 'undefined' &&
      'PushManager' in window &&
      'Notification' in window
    );
  }

  async function initPush() {
    if (!pushSupported()) {
      setNotifyState('unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setNotifyState('blocked');
      return;
    }
    if (Notification.permission !== 'granted') {
      setNotifyState('off');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.register('/sw-push.js?v=' + V, { scope: '/' });
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return setNotifyState('off');
      await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
      setNotifyState('on');
    } catch (e) {
      setNotifyState('off');
    }
  }

  async function enablePush() {
    if (!pushSupported()) return toast('이 브라우저는 웹 알림을 지원하지 않아');
    setNotifyState('busy');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setNotifyState(perm === 'denied' ? 'blocked' : 'off');
        toast(perm === 'denied' ? '알림이 차단됐어 — 브라우저 설정에서 허용해줘' : '알림을 허용해야 문자가 울려', 2600);
        return;
      }
      const reg = await navigator.serviceWorker.register('/sw-push.js?v=' + V, { scope: '/' });
      await navigator.serviceWorker.ready;
      const pk = await api('/api/push/public-key');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pk.key)
        });
      }
      await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
      setNotifyState('on');
      PagerAudio.ok();
      toast('알림 켜짐 — 문자 오면 폰으로 울려!', 2400);
    } catch (e) {
      setNotifyState('off');
      toast('알림 연결이 안 됐어: ' + (e.message || '브라우저 제한'), 3000);
    }
  }

  async function showSystemNotification(m) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const body = previewOf(m);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration('/');
        if (reg && reg.showNotification) {
          await reg.showNotification('삐삐 · ' + m.fromPager, {
            body: String(body).slice(0, 120),
            tag: 'pager-' + m.id,
            icon: '/icon.svg',
            badge: '/icon.svg',
            vibrate: [70, 45, 70],
            data: { url: '/?inbox=' + encodeURIComponent(m.id) }
          });
          return;
        }
      }
      new Notification('삐삐 · ' + m.fromPager, { body: String(body).slice(0, 120), tag: 'pager-' + m.id, icon: '/icon.svg' });
    } catch (e) {
      /* 알림 실패는 조용히 넘긴다 */
    }
  }

  /* ------------------------------------------------------------------ sheet */

  function openSheet() {
    const sheet = $('#sheet');
    const input = $('#sheet-input');
    input.value = S.user && S.user.pager ? S.user.pager : '';
    setMsg($('#sheet-msg'), '');
    sheet.classList.remove('is-hidden');
    setTimeout(() => input.focus(), 60);
    PagerAudio.nav();
  }

  function bindSheet() {
    const sheet = $('#sheet');
    const input = $('#sheet-input');
    $('#sheet-cancel').addEventListener('click', () => {
      sheet.classList.add('is-hidden');
      PagerAudio.nav();
    });
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet) sheet.classList.add('is-hidden');
    });
    input.addEventListener('input', () => {
      input.value = digitsOf(input.value).slice(0, 11);
    });
    $('#sheet-ok').addEventListener('click', async () => {
      const d = digitsOf(input.value);
      if (d.length < 4 || d.length > 11) return setMsg($('#sheet-msg'), '숫자 4~11자리로 입력해줘');
      try {
        const r = await api('/api/pager', { method: 'POST', body: { pager: d } });
        S.user = r.user;
        updateMe();
        sheet.classList.add('is-hidden');
        toast('내 번호를 ' + r.user.pagerFormatted + ' 로 바꿨어');
        PagerAudio.ok();
        syncMe();
      } catch (e) {
        setMsg($('#sheet-msg'), e.message);
        PagerAudio.error();
      }
    });
  }

  /* -------------------------------------------------------------- enter app */

  function enterPager() {
    showScreen('pager');
    updateMe();
    updateUnread();
    applyTheme();
    setKeypad(S.keypadOpen);
    setConn(false);
    initLcd();
    renderRecent();
    renderInbox();
    syncCompose();
    connectWS();
    if (S.inbox.length) markCurrentRead();
    draw();
    initPush();
  }

  /* ------------------------------------------------------------------- boot */

  async function boot() {
    bindAuth();
    bindNumber();
    bindPager();
    bindSheet();
    loadRecent();

    const unlock = () => PagerAudio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('touchstart', unlock, { once: true, passive: true });

    if (!S.token) {
      showScreen('auth');
      initPush();
      return;
    }
    try {
      const me = await api('/api/me');
      S.user = me.user;
      S.inbox = me.inbox;
      S.outbox = me.outbox;
      S.unread = me.unread;
      if (!me.user.pager) showNumber();
      else enterPager();
      const q = new URLSearchParams(location.search);
      if (q.get('inbox') && S.user && S.user.pager) {
        const id = q.get('inbox');
        const i = S.inbox.findIndex((m) => m.id === id);
        if (i >= 0) {
          S.idx = i;
          S.view = 'in';
          openInbox();
        }
      }
    } catch (e) {
      clearToken();
      showScreen('auth');
      if (e.status === 0) toast('서버에 연결이 안 돼 — 잠시 뒤 다시 열어줘', 3000);
    }
  }

  /* 테스트용 읽기 전용 상태 훅 */
  window.__pagerState = () => ({
    mode: S.mode,
    view: S.view,
    idx: S.idx,
    unread: S.unread,
    readPending: !!S.readTimer,
    inbox: S.inbox.map((m) => ({ id: m.id, fromPager: m.fromPager, toPager: m.toPager, digits: m.digits, text: m.text, read: !!m.read, ts: m.ts })),
    outbox: S.outbox.map((m) => ({ id: m.id, fromPager: m.fromPager, toPager: m.toPager, digits: m.digits, text: m.text, ts: m.ts })),
    to: S.to,
    digits: S.digits,
    text: S.text,
    user: S.user ? { username: S.user.username, pager: S.user.pager, pagerFormatted: S.user.pagerFormatted } : null,
    online: S.online,
    muted: S.muted,
    light: S.light,
    caseName: S.caseName,
    lcdTint: S.lcdTint,
    draft: S.draft,
    recent: S.recent.map((r) => r.num),
    notify: S.notify
  });

  window.__pagerPush = { enable: enablePush, state: () => S.notify, register: initPush };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
