'use strict';

/* =============================================================================
   웹 푸시 (Web Push) — VAPID 자동 생성/보관 + 구독 저장 + 발송
   -----------------------------------------------------------------------------
   · VAPID 키는 DATA_DIR/push.json 에 저장(없으면 생성) → 재배포에도 유지
   · 구독은 사용자(삐삐 번호) 단위로 저장, 404/410 이면 자동 정리
   · 서비스 워커는 push/notificationclick 만 처리한다 (fetch 가로채기 없음)
   ============================================================================= */

const fs = require('fs');
const path = require('path');
const webpush = require('web-push');

function createPush(opts) {
  const dataDir = opts.dataDir;
  const file = path.join(dataDir, 'push.json');
  let state = { vapid: null, subs: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && raw.vapid && raw.vapid.publicKey && raw.vapid.privateKey) state = raw;
    if (!Array.isArray(state.subs)) state.subs = [];
  } catch (e) {
    /* 없으면 새로 만든다 */
  }

  function persist() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, file);
    } catch (e) {
      console.error('[push] 저장 실패:', e.message);
    }
  }

  if (!state.vapid) {
    const keys = webpush.generateVAPIDKeys();
    state.vapid = { publicKey: keys.publicKey, privateKey: keys.privateKey, createdAt: Date.now() };
    persist();
  }

  const subject = process.env.VAPID_SUBJECT || 'mailto:pager@hanyun.local';
  try {
    webpush.setVapidDetails(subject, state.vapid.publicKey, state.vapid.privateKey);
  } catch (e) {
    console.error('[push] VAPID 설정 실패:', e.message);
  }

  function publicKey() {
    return state.vapid.publicKey;
  }

  function subscribe(user, subscription, ua) {
    if (!subscription || !subscription.endpoint) return { ok: false, error: 'bad subscription' };
    const entry = {
      endpoint: String(subscription.endpoint),
      keys: subscription.keys || {},
      userId: user.id,
      pager: user.pager || null,
      ua: String(ua || '').slice(0, 120),
      ts: Date.now()
    };
    const i = state.subs.findIndex((s) => s.endpoint === entry.endpoint);
    if (i >= 0) state.subs[i] = entry;
    else state.subs.push(entry);
    // 사용자당 최근 6개만 유지 (기기 여러 대)
    const mine = state.subs.filter((s) => s.userId === user.id);
    if (mine.length > 6) {
      const drop = mine.slice(0, mine.length - 6);
      state.subs = state.subs.filter((s) => !drop.includes(s));
    }
    persist();
    return { ok: true, count: state.subs.filter((s) => s.userId === user.id).length };
  }

  function unsubscribe(userId, endpoint) {
    const before = state.subs.length;
    state.subs = state.subs.filter((s) => !(s.userId === userId && (!endpoint || s.endpoint === endpoint)));
    if (state.subs.length !== before) persist();
    return before - state.subs.length;
  }

  function countFor(userId) {
    return state.subs.filter((s) => s.userId === userId).length;
  }

  async function sendToUser(user, payload) {
    const subs = state.subs.filter((s) => s.userId === user.id);
    let sent = 0;
    let failed = 0;
    const dead = [];
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: s.keys },
            JSON.stringify(payload),
            { TTL: 60 * 60 * 24 }
          );
          sent++;
        } catch (e) {
          failed++;
          const code = e && e.statusCode;
          if (code === 404 || code === 410) dead.push(s.endpoint);
          else if (code === 401 || code === 403) dead.push(s.endpoint);
        }
      })
    );
    if (dead.length) {
      state.subs = state.subs.filter((s) => !dead.includes(s.endpoint));
      persist();
    }
    return { sent, failed };
  }

  return { publicKey, subscribe, unsubscribe, countFor, sendToUser, _state: state };
}

module.exports = { createPush };
