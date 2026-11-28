'use strict';

/* =============================================================================
   삐삐 P-2012 · 앱 컨트롤러
   -----------------------------------------------------------------------------
   로그인 → 내 삐삐 번호 → 숫자 호출 송수신 · 도트 매트릭스 액정 · 벨소리
   ============================================================================= */

(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const KEY = {
    token: 'pager.token.v1',
    muted: 'pager.muted.v1',
    light: 'pager.light.v1',
    case: 'pager.case.v1',
    lcd: 'pager.lcd.v1'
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
    blinkTimer: null,
    backlightTimer: null
  };

  let LCD = null;
  let drawTimer = null;

  /* ------------------------------------------------------------------- utils */

  const digitsOf = (v) => String(v == null ? '' : v).replace(/[^0-9]/g, '');

  function formatPager(v) {
    const d = digitsOf(v);
    if (!d) return '';
    if (d.length <= 4) return d;
    if (d.length <= 7) return d.slice(0, 3) + '-' + d.slice(3);
    return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatTime(ts) {
    const d = new Date(ts);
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
        const r = await api('/api/pager/check?pager=' + encodeURIComponent(d), { auth: true });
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

  /* -------------------------------------------------------------------- pager */

  function bindPager() {
    $('#pager').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-key]');
      if (!btn) return;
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

    $('#btn-copy').addEventListener('click', async () => {
      const text = S.user && S.user.pagerFormatted ? S.user.pagerFormatted : '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        toast('내 삐삐 번호 ' + text + ' 복사했어!');
      } catch (e) {
        toast('복사가 안 되면 길게 눌러서 복사해줘: ' + text, 3200);
      }
      PagerAudio.nav();
    });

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
        setTimeout(() => codes.scrollIntoView({ behavior: 'smooth', block: 'end' }), 60);
      }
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
    const list = S.view === 'in' ? S.inbox : S.outbox;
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
    if (S.draft) LCD.write('D', 41, 1, 1, { dim: true, glow: false });
    const t = new Date();
    LCD.writeRight(pad2(t.getHours()) + ':' + pad2(t.getMinutes()), 72, 1, 1, { dim: true, glow: false });
    LCD.battery(78, 1, 0.86);
  }

  function drawInbox(blink) {
    const list = S.view === 'in' ? S.inbox : S.outbox;
    if (!list.length) {
      LCD.writeCenter('NO CALL', 17, 1);
      LCD.writeCenter(S.view === 'in' ? 'WAITING...' : 'NOTHING SENT', 28, 1, { dim: true });
      if (S.user && S.user.pagerFormatted) {
        LCD.writeCenter(S.user.pagerFormatted, 41, 1, { dim: true });
      }
      return;
    }
    if (S.idx >= list.length) S.idx = list.length - 1;
    if (S.idx < 0) S.idx = 0;
    const m = list[S.idx];
    const head = (S.view === 'in' ? 'CALL ' : 'SENT ') + (S.idx + 1) + '/' + list.length;
    LCD.write(head, 1, 10, 1);
    if (S.view === 'in' && !m.read) LCD.writeRight('NEW', 89, 10, 1);

    const d = String(m.digits || '');
    if (d.length <= 7) {
      const w = LCD.measure(d, 2);
      LCD.write(d, Math.max(1, Math.round((90 - w) / 2)), 18, 2);
    } else {
      const lines = splitChunks(d, 14).slice(0, 2);
      lines.forEach((ln, k) => LCD.write(ln, 1, 17 + k * 9, 1));
    }

    LCD.write(S.view === 'in' ? 'F' : 'T', 1, 34, 1, { dim: true });
    LCD.writeRight(S.view === 'in' ? m.fromPager : m.toPager, 89, 34, 1);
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
    LCD.write('TO', 1, 12, 1, { dim: true });
    LCD.writeRight(formatPager(S.to), 89, 12, 1);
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
    LCD.writeCenter('SENT!', 15, 2);
    if (S.sentInfo) {
      LCD.writeCenter(S.sentInfo.to || '', 37, 1);
      LCD.writeCenter(S.sentInfo.live ? 'LIVE' : 'SAVED', 45, 1, { dim: true });
    }
  }

  function drawError() {
    LCD.writeCenter('ERROR', 17, 2);
    LCD.writeCenter(S.errCode || '', 38, 1);
    LCD.writeCenter('TRY AGAIN', 46, 1, { dim: true });
  }

  /* ------------------------------------------------------------------ keys */

  function press(key) {
    PagerAudio.unlock();
    if (S.view === 'in' && S.mode === 'inbox' && S.idx === 0) markCurrentRead();
    if (/^[0-9]$/.test(key)) {
      PagerAudio.key(key);
      onDigit(key);
      draw();
      return;
    }
    switch (key) {
      case 'star':
        PagerAudio.key('*');
        onBackspace();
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

  function onDigit(d) {
    if (S.mode === 'inbox') {
      S.mode = 'to';
      S.to = d;
      S.digits = '';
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
      S.mode = 'inbox';
    }
  }

  function onBackspace() {
    if (S.mode === 'to') {
      if (S.to) S.to = S.to.slice(0, -1);
      else S.mode = 'inbox';
      return;
    }
    if (S.mode === 'msg') {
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
    if (S.mode === 'inbox') {
      startCompose();
      return;
    }
    if (S.mode === 'to') {
      await confirmTo();
      return;
    }
    if (S.mode === 'msg') {
      await sendCall();
    }
  }

  function onSend() {
    if (S.mode === 'inbox') {
      startCompose();
      return;
    }
    if (S.mode === 'to') {
      confirmTo();
      return;
    }
    if (S.mode === 'msg') {
      sendCall();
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
    }
    PagerAudio.ok();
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
    draw();
  }

  async function sendCall() {
    if (!S.to) {
      S.mode = 'to';
      return;
    }
    if (!S.digits) {
      lcdError('NO MSG', '보낼 숫자를 찍어줘');
      return;
    }
    try {
      const r = await api('/api/send', { method: 'POST', body: { to: S.to, digits: S.digits } });
      S.outbox.unshift(r.message);
      S.sentInfo = { to: r.message.toPager, live: !!r.delivered };
      S.mode = 'sent';
      S.draft = null;
      PagerAudio.send();
      PagerAudio.vibrate([28, 26, 28]);
      draw();
      setTimeout(() => {
        if (S.mode === 'sent') {
          S.mode = 'inbox';
          S.view = 'out';
          S.idx = 0;
          S.to = '';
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
        S.mode = S.digits ? 'msg' : S.to ? 'to' : 'inbox';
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
      toast(S.view === 'in' ? '가장 최근 호출이야' : '가장 최근 발신이야', 1200);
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
    api('/api/read', { method: 'POST', body: { id: m.id } }).catch(() => {});
  }

  /* -------------------------------------------------------------- reception */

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
    toast('호출 왔어 — ' + m.fromPager + ' 에서 ' + m.digits, 3200);
    draw();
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
    const stop = PagerAudio.ring(() => {
      /* 박자마다 LED 점멸 (CSS 애니메이션이 처리) */
    });
    const len = 2600 * (repeat || 1);
    S.ringTimer = setTimeout(() => {
      pager.classList.remove('ringing');
      $('#led').classList.remove('on');
      if (stop) stop();
    }, len);
  }

  /* ---------------------------------------------------------------- websocket */

  function connectWS() {
    if (!S.token || !S.user || !S.user.pager) return;
    if (S.ws && S.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws;
    try {
      ws = new WebSocket(proto + '://' + location.host + '/ws?token=' + encodeURIComponent(S.token));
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
      draw();
      // 접속 사이에 놓친 호출이 있으면 알려주기
      const fresh = me.inbox.filter((m) => !known.has(m.id));
      if (known.size && fresh.length && S.mode === 'inbox') {
        toast('새로 온 호출 ' + fresh.length + '건', 1800);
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
        toast('내 삐삐 번호를 ' + r.user.pagerFormatted + ' 로 바꿨어');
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
    applyTheme();
    const pager = $('#pager');
    if (pager) {
      pager.classList.toggle('backlit', S.light);
      pager.classList.toggle('dim', !S.light);
    }
    initLcd();
    setConn(false);
    connectWS();
    if (S.inbox.length) markCurrentRead();
    draw();
  }

  /* ------------------------------------------------------------------- boot */

  async function boot() {
    bindAuth();
    bindNumber();
    bindPager();
    bindSheet();

    // 첫 터치/클릭에서 오디오 잠금 해제 (모바일 자동재생 정책)
    const unlock = () => PagerAudio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('touchstart', unlock, { once: true, passive: true });

    if (!S.token) {
      showScreen('auth');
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
    } catch (e) {
      clearToken();
      showScreen('auth');
      if (e.status === 0) toast('서버에 연결이 안 돼 — 잠시 뒤 다시 열어줘', 3000);
    }
  }

  /* 테스트용 읽기 전용 상태 훅 (화면 동작에는 영향 없음) */
  window.__pagerState = () => ({
    mode: S.mode,
    view: S.view,
    idx: S.idx,
    unread: S.unread,
    readPending: !!S.readTimer,
    inbox: S.inbox.map((m) => ({ id: m.id, fromPager: m.fromPager, toPager: m.toPager, digits: m.digits, read: !!m.read, ts: m.ts })),
    outbox: S.outbox.map((m) => ({ id: m.id, fromPager: m.fromPager, toPager: m.toPager, digits: m.digits, ts: m.ts })),
    to: S.to,
    digits: S.digits,
    user: S.user ? { username: S.user.username, pager: S.user.pager, pagerFormatted: S.user.pagerFormatted } : null,
    online: S.online,
    muted: S.muted,
    light: S.light,
    caseName: S.caseName,
    lcdTint: S.lcdTint,
    draft: S.draft
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
