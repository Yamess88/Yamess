'use strict';
/*
 * صندوق أهل ميلود — نسخة الويب (للآيفون وأي متصفح).
 * The data lives in the fund's Google Sheet; this page keeps a copy in the browser,
 * queues changes while offline and syncs with the same Apps Script web app as the Android app.
 */

const LS_KEY = 'miloud-pwa-v1';
const TYPES = { CONTRIBUTION: 'اشتراك', DONATION: 'تبرع', EXPENSE: 'مصروف', EXEMPTION: 'إعفاء' };
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EXPENSE_CATS = ['مساعدة اجتماعية', 'علاج', 'مناسبة', 'تعليم', 'مصاريف إدارية', 'أخرى'];
const POLL_MS = 45000;

/* ------------------------------------------------------------ storage */

function defaults() {
  return { url: '', key: '', hash: '', data: null, outbox: [], lastSync: 0, warnings: [] };
}
let S = (() => {
  try {
    return Object.assign(defaults(), JSON.parse(localStorage.getItem(LS_KEY) || '{}'));
  } catch (e) {
    return defaults();
  }
})();
function save() {
  localStorage.setItem(LS_KEY, JSON.stringify(S));
}
const status = { state: S.url ? 'idle' : 'off', msg: '' };

/* ------------------------------------------------------------ helpers */

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s === null || s === undefined ? '' : s)
  .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = (n) => new Intl.NumberFormat('en-US').format(n);
const money = (n) => fmtN(n) + ' ' + ((S.data && S.data.settings.currency) || 'أوقية');
const pad = (n) => String(n).padStart(2, '0');
const DAY = 86400000;
function todayDay() {
  const d = new Date();
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
}
function fmtDate(ed) {
  const d = new Date(ed * DAY);
  return d.getUTCFullYear() + '/' + pad(d.getUTCMonth() + 1) + '/' + pad(d.getUTCDate());
}
const dayToIso = (ed) => fmtDate(ed).replace(/\//g, '-');
function isoToDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY) : null;
}
function periodOfDay(ed) {
  const d = new Date(ed * DAY);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
}
const curPeriod = () => periodOfDay(todayDay());
const nextP = (p) => (p % 100 === 12 ? (Math.floor(p / 100) + 1) * 100 + 1 : p + 1);
const prevP = (p) => (p % 100 === 1 ? (Math.floor(p / 100) - 1) * 100 + 12 : p - 1);
const fmtP = (p) => MONTHS[(p % 100) - 1] + ' ' + Math.floor(p / 100);
const pToIso = (p) => Math.floor(p / 100) + '-' + pad(p % 100);
function isoToP(s) {
  const m = /^(\d{4})-(\d{2})/.exec(s || '');
  return m ? +m[1] * 100 + +m[2] : null;
}
const toAmount = (s) => {
  const v = Number(String(s || '').replace(/[\s, ]/g, ''));
  return Number.isFinite(v) ? Math.round(v) : NaN;
};
const isIncome = (t) => t.type === 'CONTRIBUTION' || t.type === 'DONATION';
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2);
}
const tempId = () => -(Date.now() * 1000 + Math.floor(Math.random() * 1000));

/* -------------------------------------------------------------- model */

function model() {
  const d = S.data;
  if (!d) return null;
  const st = d.settings;
  const members = d.members.slice().sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name, 'ar'));
  const txns = d.transactions.slice().sort((a, b) => (b.epochDay - a.epochDay) || (b.id - a.id));
  const paid = new Map();
  const exempt = new Set();
  let income = 0;
  let expense = 0;
  txns.forEach((t) => {
    if (isIncome(t)) income += t.amount;
    if (t.type === 'EXPENSE') expense += t.amount;
    if (t.memberId !== null && t.period) {
      const k = t.memberId + ':' + t.period;
      if (t.type === 'CONTRIBUTION') paid.set(k, (paid.get(k) || 0) + t.amount);
      if (t.type === 'EXEMPTION') exempt.add(k);
    }
  });
  const M = {
    st, members, txns, income, expense, balance: income - expense,
    names: new Map(members.map((m) => [m.id, m.name])),
    member: (id) => members.find((m) => m.id === id),
    paidFor: (id, p) => paid.get(id + ':' + p) || 0,
    isExempt: (id, p) => exempt.has(id + ':' + p),
  };
  M.start = (m) => Math.max(st.startPeriod, periodOfDay(m.joinedEpochDay));
  M.due = (m, p) => (m.active && m.monthlyFee > 0 && p >= M.start(m) && !M.isExempt(m.id, p) ? m.monthlyFee : 0);
  M.stats = (m) => {
    const unpaid = [];
    let arrears = 0;
    const end = prevP(curPeriod());
    for (let p = M.start(m); p <= end; p = nextP(p)) {
      const due = M.due(m, p);
      const pd = M.paidFor(m.id, p);
      if (due > pd) { unpaid.push(p); arrears += due - pd; }
    }
    const payments = txns.filter((t) => t.memberId === m.id && isIncome(t));
    return { unpaid, arrears, payments, total: payments.reduce((a, t) => a + t.amount, 0) };
  };
  M.month = (p) => {
    const rows = members
      .map((m) => ({ m, paid: M.paidFor(m.id, p), due: M.due(m, p), exempt: M.isExempt(m.id, p) }))
      .filter((r) => r.due > 0 || r.paid > 0 || r.exempt)
      .map((r) => Object.assign(r, { isPaid: r.exempt || (r.due > 0 ? r.paid >= r.due : r.paid > 0) }))
      .sort((a, b) => (a.isPaid - b.isPaid) || a.m.name.localeCompare(b.m.name, 'ar'));
    return {
      p, rows,
      expected: rows.reduce((a, r) => a + r.due, 0),
      collected: rows.reduce((a, r) => a + r.paid, 0),
      paidCount: rows.filter((r) => r.isPaid).length,
      unpaid: rows.filter((r) => !r.isPaid && r.due > 0),
    };
  };
  M.totalArrears = members.filter((m) => m.active).reduce((a, m) => a + M.stats(m).arrears, 0);
  return M;
}

function report(M) {
  const p = curPeriod();
  const mo = M.month(p);
  const lines = [
    '📊 ' + M.st.fundName,
    'التاريخ: ' + fmtDate(todayDay()),
    '',
    '💰 الرصيد الحالي: ' + money(M.balance),
    '⬆️ إجمالي المداخيل: ' + money(M.income),
    '⬇️ إجمالي المصاريف: ' + money(M.expense),
  ];
  if (M.totalArrears > 0) lines.push('⏳ إجمالي المتأخرات: ' + money(M.totalArrears));
  lines.push('', '📅 اشتراكات ' + fmtP(p) + ': ' + money(mo.collected) + ' من ' + money(mo.expected));
  const paid = mo.rows.filter((r) => r.isPaid);
  if (paid.length) lines.push('✅ دفعوا (' + paid.length + '): ' + paid.map((r) => r.m.name).join('، '));
  if (mo.unpaid.length) lines.push('⏳ لم يدفعوا بعد (' + mo.unpaid.length + '): ' + mo.unpaid.map((r) => r.m.name).join('، '));
  const ex = M.txns.filter((t) => t.type === 'EXPENSE').slice(0, 5);
  if (ex.length) {
    lines.push('', '🧾 آخر المصاريف:');
    ex.forEach((t) => lines.push('- ' + fmtDate(t.epochDay) + ': ' + (t.category || t.note || 'مصروف') + ' — ' + money(t.amount)));
  }
  return lines.join('\n');
}

/* ------------------------------------------------------- local writes */

function applyLocal(op) {
  const d = S.data;
  if (!d) return;
  if (op.op === 'member' || op.op === 'txn') {
    const list = op.op === 'member' ? d.members : d.transactions;
    const i = list.findIndex((x) => x.id === op.data.id);
    if (i >= 0) list[i] = op.data; else list.push(op.data);
  } else if (op.op === 'deleteMember') {
    d.members = d.members.filter((m) => m.id !== op.id);
  } else if (op.op === 'deleteTxn') {
    d.transactions = d.transactions.filter((t) => t.id !== op.id);
  } else if (op.op === 'settings') {
    d.settings = op.data;
  }
}

function write(op) {
  op.opId = uuid();
  applyLocal(op);
  S.outbox.push(op);
  save();
  scheduleSync();
}

/* --------------------------------------------------------------- sync */

let syncing = false;
let syncTimer = null;

function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, 1500);
}

function remap(op, idMap) {
  const m = (id) => (id !== null && id !== undefined && idMap[id] ? idMap[id] : id);
  if (op.data && typeof op.data.id === 'number') op.data.id = m(op.data.id);
  if (op.data && 'memberId' in op.data) op.data.memberId = m(op.data.memberId);
  if (typeof op.id === 'number') op.id = m(op.id);
}

const INVISIBLE = /[\s\u00A0\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

// Links copied from WhatsApp often carry invisible direction marks, and a link
// copied from the address bar may carry /u/0/ or ?key=…: keep only the real link.
function cleanUrl(raw) {
  const s = String(raw || '').replace(INVISIBLE, '');
  const m = s.match(/^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/(?:u\/\d+\/)?s\/([\w-]+)\/(exec|dev)/);
  if (m) return 'https://script.google.com/' + (m[1] || '') + 'macros/s/' + m[2] + '/' + m[3];
  return s.split('?')[0];
}

function cleanKey(raw) {
  return String(raw || '').replace(INVISIBLE, '');
}

// Safari on iPhone does not let the page read a fetch() reply from Apps Script,
// so the app talks to the script with <script> tags (JSONP): the request travels
// in the link and the reply arrives as a function call. Changes too big for a
// link (uploading a whole backup) are sent with a POST whose reply is not read;
// the following read shows what the sheet holds.
const LINK_LIMIT = 1800;
let cbCount = 0;

function netError() {
  return new Error(navigator.onLine === false ? 'لا يوجد اتصال بالإنترنت' : 'تعذر الوصول إلى الرابط. تحقق من الإنترنت. (رمز: NET)');
}

async function reachable() {
  try { await fetch(S.url, { mode: 'no-cors' }); return true; } catch (e) { return false; }
}

function jsonp(params) {
  return new Promise((resolve, reject) => {
    const cb = '__miloud' + Date.now().toString(36) + (++cbCount);
    const qs = Object.keys(params).map((k) => k + '=' + encodeURIComponent(params[k])).join('&');
    const el = document.createElement('script');
    let done = false;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window[cb] = () => {};
      el.remove();
      fn(v);
    };
    let jsErr = '';
    const onJsErr = (ev) => { if (ev && ev.filename && ev.filename.indexOf('google') >= 0) jsErr = String(ev.message || '').slice(0, 60); };
    window.addEventListener('error', onJsErr);
    const notScript = async (how) => {
      window.removeEventListener('error', onJsErr);
      finish(reject, (await reachable())
        ? new Error('الرابط يعمل لكنه لا يرد كسكربت الصندوق الجديد. الصق آخر نسخة من Code.gs ثم: Deploy ← Manage deployments ← ✏️ ← Version: New version ← Deploy. (رمز: JS-' + how + (jsErr ? ' ' + jsErr : '') + ')')
        : netError());
    };
    window[cb] = (r) => { window.removeEventListener('error', onJsErr); finish(resolve, r); };
    el.onerror = () => notScript('E');
    el.onload = () => setTimeout(() => { if (!done) notScript('L'); }, 0);
    const timer = setTimeout(() => finish(reject, new Error('انتهت مهلة الاتصال، أعد المحاولة')), 90000);
    el.src = S.url + (S.url.includes('?') ? '&' : '?') + qs + '&callback=' + cb;
    document.head.appendChild(el);
  });
}

/** Asks through a hidden frame: the script's page hands the answer over with postMessage. */
function viaFrame(params, ms) {
  return new Promise((resolve, reject) => {
    const id = 'f' + Date.now().toString(36) + (++cbCount);
    const qs = Object.keys(params).map((k) => k + '=' + encodeURIComponent(params[k])).join('&');
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;width:1px;height:1px;border:0;left:-9999px;top:0';
    fr.setAttribute('aria-hidden', 'true');
    const finish = (fn, v) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      fr.remove();
      fn(v);
    };
    const onMsg = (ev) => {
      const d = ev.data;
      if (!d || d.miloudFrame !== id) return;
      if (!/(^https:\/\/[\w.-]+\.googleusercontent\.com$)|(^https:\/\/script\.google\.com$)|(^http:\/\/127\.0\.0\.1(:\d+)?$)/.test(ev.origin)) return;
      finish(resolve, d.r);
    };
    window.addEventListener('message', onMsg);
    const timer = setTimeout(() => finish(reject, new Error('frame timeout')), ms || 25000);
    fr.src = S.url + (S.url.includes('?') ? '&' : '?') + qs + '&frame=' + id;
    document.body.appendChild(fr);
  });
}

/** JSONP first; if this browser blocks it, the frame (and remember what worked). */
async function ask_(params) {
  if (S.via === 'frame') {
    try { return await viaFrame(params); } catch (e) { /* try JSONP below */ }
  }
  try {
    const r = await jsonp(params);
    if (S.via === 'frame') { S.via = 'jsonp'; save(); }
    return r;
  } catch (err) {
    if (S.via === 'frame' || !/JS-/.test(err.message)) throw err;
    try {
      const r = await viaFrame(params);
      S.via = 'frame';
      save();
      return r;
    } catch (e2) {
      throw new Error(err.message.replace(/\)$/, ' F)'));
    }
  }
}

async function callSheet(params) {
  const r = await ask_(params);
  if (!r || !r.ok) throw new Error((r && r.error) || 'خطأ غير معروف');
  return r;
}

function payloadSize(req) {
  return encodeURIComponent(JSON.stringify(req)).length;
}

async function blindPost(req) {
  try {
    await fetch(S.url, {
      method: 'POST', mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(req),
    });
  } catch (e) {
    throw netError();
  }
}

async function sync() {
  if (!S.url || syncing) return;
  syncing = true;
  status.state = 'syncing';
  updateStatus();
  const idMap = {};
  try {
    // 1) send the queued changes, a few per request
    while (S.outbox.length) {
      const batch = [];
      for (const op of S.outbox) {
        if (payloadSize({ key: S.key, ops: batch.concat(op), noData: true }) > LINK_LIMIT) break;
        batch.push(op);
      }
      if (batch.length) {
        const r = await callSheet({ payload: JSON.stringify({ key: S.key, ops: batch, noData: true }) });
        Object.assign(idMap, r.idMap || {});
      } else {
        // too big for a link: send everything queued in one POST, so new ids
        // created in it are matched inside the same request
        batch.push(...S.outbox);
        await blindPost({ key: S.key, ops: batch, noData: true });
      }
      S.outbox = S.outbox.filter((o) => !batch.includes(o));
      S.outbox.forEach((o) => remap(o, idMap));
      save();
    }
    // 2) read the sheet
    const r = await callSheet({ payload: JSON.stringify({ key: S.key, hash: S.hash, ops: [] }) });
    if (!r.unchanged) {
      S.data = r.data;
      // changes made while the request was on its way
      S.outbox.forEach((op) => { remap(op, idMap); applyLocal(op); });
    }
    S.hash = r.hash;
    S.lastSync = Date.now();
    S.warnings = r.warnings || [];
    status.state = 'ok';
    status.msg = '';
    save();
    if (!r.unchanged) renderSafe();
  } catch (e) {
    status.state = 'error';
    status.msg = e.message || String(e);
  } finally {
    syncing = false;
    updateStatus();
    if (S.outbox.length && status.state === 'ok') scheduleSync();
  }
}

function syncLine() {
  const pending = S.outbox.length ? ' • ' + S.outbox.length + ' تغيير بانتظار الإرسال' : '';
  const warn = S.warnings.length ? ' • ⚠️ ' + S.warnings.length + ' ملاحظة في الجدول' : '';
  const t = S.lastSync ? new Date(S.lastSync).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—';
  switch (status.state) {
    case 'off': return '';
    case 'syncing': return '☁️ جارٍ المزامنة مع Google Sheets…';
    case 'error': return '⚠️ تعذرت المزامنة: ' + status.msg + pending;
    default: return '☁️ متصل بالجدول • آخر مزامنة ' + t + pending + warn;
  }
}

function updateStatus() {
  document.querySelectorAll('[data-status]').forEach((el) => {
    el.textContent = syncLine();
    el.classList.toggle('expense', status.state === 'error');
  });
}

/* ------------------------------------------------------------- router */

function route() {
  const h = location.hash.slice(1) || '/home';
  const [path, q] = h.split('?');
  return { parts: path.split('/').filter(Boolean), q: new URLSearchParams(q || '') };
}
const go = (h) => { location.hash = h; };
const FORM_SCREENS = ['txn', 'member-edit', 'settings'];

function renderSafe() {
  // Do not wipe a form the user is typing in.
  if (FORM_SCREENS.includes(route().parts[0])) updateStatus(); else render();
}

function render() {
  const r = route();
  const M = model();
  let screen = r.parts[0] || 'home';
  if (!M && screen !== 'settings' && screen !== 'diag') screen = 'welcome';
  const view = (SCREENS[screen] || SCREENS.home)(M, r);
  const tab = ['home', 'members', 'month', 'txns'].includes(screen) ? screen : null;
  $('#app').innerHTML = `
    <header class="topbar">
      ${view.back ? `<button class="iconbtn" data-act="back" aria-label="رجوع">→</button>` : ''}
      <h1>${esc(view.title)}</h1>
      ${view.actions || ''}
    </header>
    <main>${view.body}</main>
    ${view.fab || ''}
    ${tab ? `<nav class="tabbar">
      ${[['home', '🏠', 'الرئيسية'], ['members', '👥', 'الأعضاء'], ['month', '📅', 'الاشتراكات'], ['txns', '🧾', 'العمليات']]
        .map(([k, i, l]) => `<a href="#/${k}" class="${k === tab ? 'on' : ''}"><span>${i}</span>${l}</a>`).join('')}
    </nav>` : ''}`;
  updateStatus();
  if (view.after) view.after();
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------ screens */

function txnRow(M, t) {
  const who = t.memberId !== null && t.memberId !== undefined ? (M.names.get(t.memberId) || 'عضو محذوف') : null;
  let title = TYPES[t.type] + ' — ';
  if (t.type === 'CONTRIBUTION' || t.type === 'EXEMPTION') title += who || '';
  else if (t.type === 'DONATION') title += who || t.category || 'متبرع';
  else title += t.category || 'بدون بند';
  const sub = [fmtDate(t.epochDay)];
  if (t.period) sub.push('عن شهر ' + fmtP(t.period));
  if (t.type === 'EXPENSE' && who) sub.push('لصالح ' + who);
  if (t.note) sub.push(t.note);
  const amt = t.type === 'EXEMPTION' ? '<span class="muted">معفى</span>'
    : `<span class="amt ${isIncome(t) ? 'income' : 'expense'}">${isIncome(t) ? '+' : '-'}${esc(money(t.amount))}</span>`;
  return `<a class="item" href="#/txn?id=${t.id}"><div class="grow"><div class="title">${esc(title)}</div>
    <div class="sub">${esc(sub.join(' • '))}</div></div>${amt}</a>`;
}

let DIAG = null;

const SCREENS = {
  diag() {
    return {
      title: 'تشخيص الاتصال',
      back: true,
      body: `<div class="card"><p class="muted">صوّر هذه الشاشة كاملة بعد أن تنتهي كل الأسطر.</p>
        <pre data-diag dir="ltr" style="white-space:pre-wrap;word-break:break-all;font-size:12px;margin:0"></pre></div>`,
      after: () => runDiag(),
    };
  },
  welcome() {
    return {
      title: 'صندوق أهل ميلود',
      body: `<div class="card">
        <h2 style="margin-top:0">مرحباً 👋</h2>
        <p>هذه نسخة الآيفون من تطبيق الصندوق. بياناتها تأتي من ملف «صندوق أهل ميلود» على Google Sheets.</p>
        <p>للبدء: اربطها بالجدول (نفس الرابط ورمز الربط المستعملين في تطبيق أندرويد).</p>
        <a class="btn block" href="#/settings">الربط مع Google Sheets</a>
      </div>${installHint()}`,
    };
  },

  home(M) {
    const p = curPeriod();
    const mo = M.month(p);
    const pct = mo.expected ? Math.min(100, Math.round((mo.collected * 100) / mo.expected)) : 0;
    return {
      title: M.st.fundName,
      actions: `<button class="iconbtn" data-act="sync" aria-label="مزامنة">🔄</button>
        <button class="iconbtn" data-act="share" aria-label="مشاركة التقرير">📤</button>
        <a class="iconbtn" href="#/settings" aria-label="الإعدادات">⚙️</a>`,
      fab: `<a class="fab" href="#/txn">＋ عملية جديدة</a>`,
      body: `${installHint()}
        <div class="card hero">
          <div class="muted">الرصيد الحالي</div>
          <div class="big ${M.balance < 0 ? 'expense' : ''}">${esc(money(M.balance))}</div>
          <div class="muted">${M.members.filter((m) => m.active).length} عضو نشط • ${M.txns.length} عملية</div>
          <div class="status" data-status data-act="go" data-to="#/settings"></div>
        </div>
        <div class="row2">
          <div class="card stat"><div class="label">إجمالي المداخيل</div><div class="value income">${esc(money(M.income))}</div></div>
          <div class="card stat"><div class="label">إجمالي المصاريف</div><div class="value expense">${esc(money(M.expense))}</div></div>
        </div>
        ${M.totalArrears > 0 ? `<div class="card stat"><div class="label">إجمالي المتأخرات على الأعضاء (حتى نهاية الشهر الماضي)</div>
          <div class="value expense">${esc(money(M.totalArrears))}</div></div>` : ''}
        <a class="card" style="display:block" href="#/month">
          <b>اشتراكات ${esc(fmtP(p))}</b>
          <div>المحصّل: ${esc(money(mo.collected))} من ${esc(money(mo.expected))}</div>
          <div class="progress"><div style="width:${pct}%"></div></div>
          <div class="muted">دفع ${mo.paidCount} من ${mo.rows.length} عضو</div>
        </a>
        ${mo.unpaid.length ? `<h2>لم يدفعوا بعد هذا الشهر (${mo.unpaid.length})</h2><div class="list">
          ${mo.unpaid.map((r) => `<div class="item"><div class="grow"><div class="title">${esc(r.m.name)}</div>
            <div class="sub">المستحق: ${esc(money(r.due - r.paid))}</div></div>
            <a class="btn small light" href="#/txn?type=CONTRIBUTION&member=${r.m.id}&period=${p}">تسجيل</a></div>`).join('')}
        </div>` : ''}
        ${M.txns.length ? `<h2>آخر العمليات</h2><div class="list">${M.txns.slice(0, 5).map((t) => txnRow(M, t)).join('')}</div>` : ''}`,
    };
  },

  members(M, r) {
    const q = r.q.get('q') || '';
    const list = M.members.filter((m) => !q || m.name.includes(q) || (m.phone || '').includes(q));
    return {
      title: 'الأعضاء (' + M.members.length + ')',
      fab: `<a class="fab" href="#/member-edit">＋ عضو</a>`,
      body: `<input class="search" type="search" placeholder="بحث بالاسم أو الهاتف" value="${esc(q)}" data-search>
        <div style="height:10px"></div>
        <div class="list" data-members>${list.map((m) => memberRow(M, m)).join('') || '<div class="item muted">لا يوجد أعضاء</div>'}</div>`,
      after() {
        const input = $('[data-search]');
        input.addEventListener('input', () => {
          const v = input.value.trim();
          history.replaceState(null, '', '#/members' + (v ? '?q=' + encodeURIComponent(v) : ''));
          $('[data-members]').innerHTML = M.members
            .filter((m) => !v || m.name.includes(v) || (m.phone || '').includes(v))
            .map((m) => memberRow(M, m)).join('');
        });
      },
    };
  },

  member(M, r) {
    const m = M.member(Number(r.parts[1]));
    if (!m) return { title: 'العضو', back: true, body: '<div class="card">هذا العضو غير موجود</div>' };
    const st = M.stats(m);
    const first = st.unpaid[0] || curPeriod();
    return {
      title: m.name,
      back: true,
      actions: `${st.unpaid.length ? '<button class="iconbtn" data-act="remind" aria-label="تذكير">📤</button>' : ''}
        <a class="iconbtn" href="#/member-edit?id=${m.id}" aria-label="تعديل">✏️</a>
        <button class="iconbtn" data-act="delete-member" data-id="${m.id}" aria-label="حذف">🗑️</button>`,
      fab: `<a class="fab" href="#/txn?type=CONTRIBUTION&member=${m.id}&period=${first}">＋ تسجيل دفعة</a>`,
      body: `<div class="card">
          ${m.phone ? `<div>الهاتف: <a class="income" href="tel:${esc(m.phone)}">📞 ${esc(m.phone)}</a></div>` : ''}
          <div>${m.monthlyFee > 0 ? 'الاشتراك الشهري: ' + esc(money(m.monthlyFee)) : 'بدون اشتراك شهري ثابت'}</div>
          <div>تاريخ الانضمام: ${fmtDate(m.joinedEpochDay)}</div>
          <div>الحالة: ${m.active ? 'نشط' : 'موقوف'}</div>
          ${m.notes ? `<div>ملاحظات: ${esc(m.notes)}</div>` : ''}
        </div>
        <div class="row2">
          <div class="card stat"><div class="label">مجموع ما دفعه</div><div class="value income">${esc(money(st.total))}</div></div>
          <div class="card stat"><div class="label">المتأخرات</div><div class="value ${st.arrears ? 'expense' : 'income'}">${esc(money(st.arrears))}</div></div>
        </div>
        ${st.unpaid.length ? `<h2>أشهر غير مسددة (${st.unpaid.length})</h2><div class="chips" style="flex-wrap:wrap">
          ${st.unpaid.map((p) => `<a class="chip" href="#/txn?type=CONTRIBUTION&member=${m.id}&period=${p}">${esc(fmtP(p))}</a>`).join('')}</div>` : ''}
        <h2>سجل الدفعات (${st.payments.length})</h2>
        <div class="list">${st.payments.map((t) => txnRow(M, t)).join('') || '<div class="item muted">لا توجد دفعات</div>'}</div>`,
      after() {
        const remind = $('[data-act="remind"]');
        if (remind) {
          remind.dataset.text = 'السلام عليكم ' + m.name + '\nتذكير ودي من ' + M.st.fundName + ':\n' +
            'الاشتراكات غير المسددة: ' + st.unpaid.map(fmtP).join('، ') + '\nالمجموع: ' + money(st.arrears) + '\nجزاكم الله خيرا';
        }
      },
    };
  },

  'member-edit'(M, r) {
    const id = Number(r.q.get('id') || 0);
    const m = id ? M.member(id) : null;
    const fee = m ? m.monthlyFee : M.st.defaultFee;
    return {
      title: m ? 'تعديل العضو' : 'عضو جديد',
      back: true,
      body: `<form class="card" data-form="member" data-id="${m ? m.id : 0}">
        <label class="field"><span>الاسم *</span><input name="name" required value="${esc(m ? m.name : '')}"></label>
        <label class="field"><span>الهاتف</span><input name="phone" type="tel" value="${esc(m ? m.phone : '')}"></label>
        <label class="field"><span>الاشتراك الشهري (فارغ = بدون اشتراك ثابت)</span>
          <input name="fee" inputmode="numeric" value="${fee > 0 ? fee : ''}"></label>
        <label class="field"><span>ملاحظات</span><input name="notes" value="${esc(m ? m.notes : '')}"></label>
        <label class="field" style="display:flex;gap:8px;align-items:center">
          <input type="checkbox" name="active" style="width:auto" ${!m || m.active ? 'checked' : ''}> عضو نشط</label>
        <div class="err" data-err></div>
        <button class="btn block">حفظ</button>
      </form>`,
    };
  },

  month(M, r) {
    const p = Number(r.q.get('p')) || curPeriod();
    const mo = M.month(p);
    const pct = mo.expected ? Math.min(100, Math.round((mo.collected * 100) / mo.expected)) : 0;
    return {
      title: 'الاشتراكات الشهرية',
      body: `<div class="card">
          <div class="period"><a class="iconbtn" href="#/month?p=${prevP(p)}" style="color:inherit">→</a>
            <b>${esc(fmtP(p))}</b><a class="iconbtn" href="#/month?p=${nextP(p)}" style="color:inherit">←</a></div>
          <div>المحصّل: ${esc(money(mo.collected))} من ${esc(money(mo.expected))}</div>
          <div class="progress"><div style="width:${pct}%"></div></div>
          <div class="muted">دفع ${mo.paidCount} من ${mo.rows.length} • المتبقي ${mo.unpaid.length}</div>
        </div>
        <div class="list">${mo.rows.map((row) => `<div class="item">
          <a class="grow" href="#/member/${row.m.id}"><div class="title">${esc(row.m.name)}</div>
            <div class="sub">${row.exempt ? 'معفى هذا الشهر' : row.due > 0 ? 'مدفوع ' + esc(money(row.paid)) + ' من ' + esc(money(row.due)) : 'مدفوع ' + esc(money(row.paid))}</div></a>
          ${row.isPaid ? '<span class="badge income">✓</span>' : `
            <button class="btn small" data-act="quickpay" data-m="${row.m.id}" data-p="${p}">تسجيل</button>
            ${row.paid === 0 ? `<button class="btn small outline" data-act="exempt" data-m="${row.m.id}" data-p="${p}">إعفاء</button>` : ''}`}
        </div>`).join('') || '<div class="item muted">لا يوجد أعضاء مطالَبون باشتراك في هذا الشهر</div>'}</div>`,
    };
  },

  txns(M, r) {
    const f = r.q.get('f') || '';
    const list = M.txns.filter((t) => !f || t.type === f);
    const total = list.reduce((a, t) => a + (t.type === 'EXPENSE' ? -t.amount : t.amount), 0);
    return {
      title: 'العمليات',
      fab: `<a class="fab" href="#/txn${f ? '?type=' + f : ''}">＋ عملية</a>`,
      body: `<div class="chips"><a class="chip ${!f ? 'on' : ''}" href="#/txns">الكل</a>
          ${Object.keys(TYPES).map((k) => `<a class="chip ${f === k ? 'on' : ''}" href="#/txns?f=${k}">${TYPES[k]}</a>`).join('')}</div>
        <div class="muted" style="margin:0 4px 8px"><b>${list.length} عملية • المجموع: ${esc(money(Math.abs(total)))}</b></div>
        <div class="list">${list.slice(0, 300).map((t) => txnRow(M, t)).join('') || '<div class="item muted">لا توجد عمليات</div>'}</div>
        ${list.length > 300 ? '<div class="muted">يظهر آخر 300 عملية فقط؛ الكل موجود في جدول «العمليات».</div>' : ''}`,
    };
  },

  txn(M, r) {
    const id = Number(r.q.get('id') || 0);
    const t = id ? M.txns.find((x) => x.id === id) : null;
    const type = t ? t.type : (TYPES[r.q.get('type')] ? r.q.get('type') : 'CONTRIBUTION');
    const memberId = t ? t.memberId : Number(r.q.get('member') || 0) || null;
    const period = (t && t.period) || Number(r.q.get('period')) || curPeriod();
    let amount = t ? t.amount : '';
    if (!t && type === 'CONTRIBUTION' && memberId) {
      const m = M.member(memberId);
      const left = m ? m.monthlyFee - M.paidFor(m.id, period) : 0;
      amount = left > 0 ? left : '';
    }
    const members = M.members.filter((m) => m.active || m.id === memberId);
    return {
      title: t ? 'تعديل العملية' : 'عملية جديدة',
      back: true,
      actions: t ? `<button class="iconbtn" data-act="delete-txn" data-id="${t.id}" aria-label="حذف">🗑️</button>` : '',
      body: `<form class="card" data-form="txn" data-id="${t ? t.id : 0}">
        <div class="chips">${Object.keys(TYPES).map((k) => `<label><input type="radio" name="type" value="${k}" ${k === type ? 'checked' : ''}>
          <span class="chip">${TYPES[k]}</span></label>`).join('')}</div>
        <label class="field"><span data-member-label>العضو</span>
          <select name="member"><option value="0">— بدون عضو —</option>
          ${members.map((m) => `<option value="${m.id}" ${m.id === memberId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select></label>
        <label class="field" data-show="monthly"><span>عن شهر</span><input type="month" name="period" value="${pToIso(period)}"></label>
        <div class="muted" data-paid-hint></div>
        <label class="field" data-show="amount"><span>المبلغ (${esc(M.st.currency)}) *</span>
          <input name="amount" inputmode="numeric" value="${amount}"></label>
        <label class="field"><span>التاريخ</span><input type="date" name="date" value="${dayToIso(t ? t.epochDay : todayDay())}"></label>
        <label class="field" data-show="category"><span data-cat-label>البند</span>
          <input name="category" list="cats" value="${esc(t ? t.category : '')}">
          <datalist id="cats">${EXPENSE_CATS.map((c) => `<option value="${c}">`).join('')}</datalist></label>
        <label class="field"><span>ملاحظة</span><input name="note" value="${esc(t ? t.note : '')}"></label>
        <div class="err" data-err></div>
        <button class="btn block">حفظ</button>
      </form>`,
      after() {
        const form = $('[data-form="txn"]');
        const sync = (changed) => {
          const ty = form.type.value;
          const monthly = ty === 'CONTRIBUTION' || ty === 'EXEMPTION';
          form.querySelector('[data-show="monthly"]').classList.toggle('hidden', !monthly);
          form.querySelector('[data-show="amount"]').classList.toggle('hidden', ty === 'EXEMPTION');
          const noMember = form.member.value === '0';
          form.querySelector('[data-show="category"]').classList.toggle('hidden', !(ty === 'EXPENSE' || (ty === 'DONATION' && noMember)));
          form.querySelector('[data-cat-label]').textContent = ty === 'EXPENSE' ? 'البند' : 'اسم المتبرع / الجهة';
          form.querySelector('[data-member-label]').textContent =
            monthly ? 'العضو *' : ty === 'DONATION' ? 'العضو المتبرع (اختياري)' : 'لصالح عضو (اختياري)';
          const mid = Number(form.member.value);
          const p = isoToP(form.period.value);
          const already = monthly && mid && p ? M.paidFor(mid, p) - (t && t.period === p && t.memberId === mid ? t.amount : 0) : 0;
          form.querySelector('[data-paid-hint]').textContent = already > 0 ? 'سبق تسجيل ' + money(already) + ' لهذا العضو عن هذا الشهر' : '';
          if (!t && ty === 'CONTRIBUTION' && (changed === 'member' || changed === 'period') && mid && p) {
            const m = M.member(mid);
            const left = m ? m.monthlyFee - M.paidFor(mid, p) : 0;
            form.amount.value = left > 0 ? left : '';
          }
        };
        form.addEventListener('change', (e) => sync(e.target.name));
        sync();
      },
    };
  },

  settings(M) {
    const s = M ? M.st : null;
    const linked = !!S.url;
    return {
      title: 'الإعدادات',
      back: !!M,
      body: `<div class="card">
          <h2 style="margin-top:0">الربط مع Google Sheets</h2>
          ${linked ? `<div data-status></div>
            ${S.warnings.length ? `<div class="err">ملاحظات على أسطر في الجدول (لم تدخل حتى تُصحَّح):</div>
              <ul class="muted">${S.warnings.slice(0, 15).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
            <button class="btn block" data-act="sync">مزامنة الآن</button>
            <button type="button" class="btn block outline" data-act="diag">تشخيص الاتصال</button>
            <button class="btn block danger" data-act="unlink">فك الربط</button>`
          : `<p class="muted">الصق رابط Web App ورمز الربط (نفسهما المستعملان في تطبيق أندرويد).</p>
            <form data-form="link">
              <label class="field"><span>رابط Web App</span><input name="url" type="text" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" dir="ltr" placeholder="https://script.google.com/macros/s/…/exec" required></label>
              <label class="field"><span>رمز الربط</span><input name="key" dir="ltr" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" required></label>
              <label class="field" data-backup hidden><span>ملف النسخة الاحتياطية (يُرفع إلى الجدول الفارغ)</span><input name="backup" type="file" accept=".json,application/json"></label>
              <div class="err" data-err></div>
              <button class="btn block">اختبار الاتصال والربط</button>
              <button type="button" class="btn block outline" data-act="diag">تشخيص الاتصال</button>
            </form>`}
        </div>
        ${s ? `<form class="card" data-form="settings">
          <h2 style="margin-top:0">معلومات الصندوق</h2>
          <label class="field"><span>اسم الصندوق</span><input name="fundName" value="${esc(s.fundName)}" required></label>
          <label class="field"><span>العملة</span><input name="currency" value="${esc(s.currency)}" required></label>
          <label class="field"><span>الاشتراك الافتراضي للأعضاء الجدد</span><input name="defaultFee" inputmode="numeric" value="${s.defaultFee || ''}"></label>
          <label class="field"><span>شهر بداية حساب المتأخرات</span><input type="month" name="startPeriod" value="${pToIso(s.startPeriod)}"></label>
          <div class="err" data-err></div>
          <button class="btn block">حفظ الإعدادات</button>
        </form>` : ''}
        ${installHint(true)}`,
    };
  },
};

function memberRow(M, m) {
  const st = M.stats(m);
  let badge = '';
  if (m.active && m.monthlyFee > 0) {
    badge = st.arrears ? `<span class="badge expense">عليه ${esc(money(st.arrears))}</span>` : '<span class="badge income">منتظم</span>';
  }
  return `<a class="item" href="#/member/${m.id}"><div class="grow">
    <div class="title">${esc(m.name)}${m.active ? '' : ' (موقوف)'}</div>
    <div class="sub">${m.monthlyFee > 0 ? 'الاشتراك: ' + esc(money(m.monthlyFee)) + '/شهر • ' : ''}المدفوع: ${esc(money(st.total))}</div>
    </div>${badge}</a>`;
}

function installHint(always) {
  const standalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  if (standalone) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!ios && !always) return '';
  return `<div class="notice">📲 <b>لتثبيته على الآيفون:</b> افتح هذه الصفحة في <b>Safari</b> ← زر المشاركة ⬆️ ← <b>إضافة إلى الشاشة الرئيسية</b>.
    يظهر بعدها كتطبيق بأيقونته.</div>`;
}

/* ------------------------------------------------------------ actions */

function readBackup(text) {
  let root;
  try { root = JSON.parse(text); } catch (e) { root = null; }
  if (!root || root.app !== 'sandouk-milouz' || !root.settings || !Array.isArray(root.members) || !Array.isArray(root.transactions)) {
    throw new Error('الملف ليس نسخة احتياطية لهذا التطبيق');
  }
  const settings = Object.assign({}, root.settings);
  if (settings.fundName) settings.fundName = String(settings.fundName).replace('ميلوز', 'ميلود');
  return { settings, members: root.members, transactions: root.transactions };
}

async function runDiag() {
  const out = $('[data-diag]');
  const d = DIAG || { url: S.url, key: S.key };
  const line = (t) => { if (out) out.textContent += t + '\n'; };
  const short = (x) => String(x).replace(/\s+/g, ' ').slice(0, 90);
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  const probe = async (name, fn) => {
    const t0 = Date.now();
    try {
      const r = await withTimeout(fn(), 25000);
      line('✓ ' + name + ' (' + (Date.now() - t0) + 'ms) ' + short(r || ''));
    } catch (e) {
      line('✗ ' + name + ' (' + (Date.now() - t0) + 'ms) ' + short((e && (e.name + ': ' + e.message)) || e));
    }
  };
  const viaScript = (src, opts) => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    if (opts && opts.noRef) el.referrerPolicy = 'no-referrer';
    const cb = opts && opts.cb;
    if (cb) window[cb] = (r) => { el.remove(); resolve('callback ' + JSON.stringify(r).slice(0, 50)); };
    el.onerror = () => { el.remove(); reject(new Error('script error event')); };
    el.onload = () => setTimeout(() => { el.remove(); resolve(cb ? 'loaded, NO callback' : 'loaded'); }, 50);
    el.src = src;
    document.head.appendChild(el);
  });
  const fetchInfo = async (u, init) => {
    const r = await fetch(u, init);
    let body = '';
    try { body = await r.text(); } catch (e) { body = '(unreadable)'; }
    return r.type + ' ' + r.status + ' ' + body.slice(0, 50);
  };
  const xhr = (u) => new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('GET', u);
    x.onload = () => resolve(x.status + ' ' + String(x.responseText).slice(0, 50));
    x.onerror = () => reject(new Error('xhr error, status ' + x.status));
    x.send();
  });
  const base = d.url + (d.url.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(d.key);
  const cbName = () => '__diag' + Date.now().toString(36) + Math.floor(Math.random() * 1e6);
  line('app v8 • ' + navigator.userAgent);
  line('standalone=' + (navigator.standalone === true) + ' online=' + navigator.onLine + ' origin=' + location.origin);
  line('url=' + d.url.slice(0, 45) + '…' + d.url.slice(-12) + ' (' + d.url.length + ') key.len=' + d.key.length);
  if (!d.url) { line('لا يوجد رابط'); return; }
  await probe('1 fetch cors', () => fetchInfo(base));
  await probe('2 fetch cors omit+noref', () => fetchInfo(base, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }));
  await probe('3 xhr', () => xhr(base));
  await probe('4 fetch no-cors', () => fetchInfo(base, { mode: 'no-cors' }));
  await probe('5 fetch no-cors +callback', () => fetchInfo(base + '&callback=x', { mode: 'no-cors' }));
  let c = cbName();
  await probe('6 script jsonp', () => viaScript(base + '&callback=' + c, { cb: c }));
  c = cbName();
  await probe('7 script jsonp noref', () => viaScript(base + '&callback=' + c, { cb: c, noRef: true }));
  const viaImg = (src) => new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve('img ' + im.naturalWidth + 'x' + im.naturalHeight);
    im.onerror = () => reject(new Error('img error event'));
    im.src = src + (src.includes('?') ? '&' : '?') + 'r=' + Date.now();
  });
  await probe('10 fetch cors manual-redirect', () => fetch(base, { redirect: 'manual' }).then((r) => r.type + ' ' + r.status));
  await probe('11 img script.google.com', () => viaImg('https://script.google.com/favicon.ico'));
  await probe('12 img googleusercontent', () => viaImg('https://script.googleusercontent.com/favicon.ico'));
  await probe('13 img www.google.com', () => viaImg('https://www.google.com/favicon.ico'));
  const fid = 'd' + Date.now().toString(36);
  await probe('14 iframe postMessage', () => new Promise((resolve, reject) => {
    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;width:1px;height:1px;border:0;left:-9999px';
    const t = setTimeout(() => { window.removeEventListener('message', on); fr.remove(); reject(new Error('no message (old Code.gs?)')); }, 20000);
    const on = (ev) => {
      if (!ev.data || ev.data.miloudFrame !== fid) return;
      clearTimeout(t); window.removeEventListener('message', on); fr.remove();
      resolve(ev.origin.replace('https://', '').slice(-28) + ' ' + JSON.stringify(ev.data.r).slice(0, 40));
    };
    window.addEventListener('message', on);
    fr.src = base + '&frame=' + fid;
    document.body.appendChild(fr);
  }));
  await probe('15 googleapis cors', () => fetchInfo('https://sheets.googleapis.com/$discovery/rest?version=v4'));
  await probe('8 control: gstatic script', () => viaScript('https://www.gstatic.com/charts/loader.js'));
  await probe('9 control: github cors', () => fetchInfo('https://api.github.com/zen'));
  line('— انتهى —');
}

function ask(text) {
  return window.confirm(text);
}

async function shareText(text) {
  if (navigator.share) {
    try { await navigator.share({ text }); } catch (e) { /* cancelled */ }
  } else if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    alert('تم نسخ التقرير. الصقه في واتساب.');
  } else {
    prompt('انسخ التقرير:', text);
  }
}

const ACTIONS = {
  diag() {
    const f = document.querySelector('form[data-form="link"]');
    DIAG = f ? { url: cleanUrl(f.url.value), key: cleanKey(f.key.value) } : { url: S.url, key: S.key };
    go('#/diag');
  },
  back() { history.length > 1 ? history.back() : go('#/home'); },
  go(el) { go(el.dataset.to); },
  sync() { sync(); },
  share() { shareText(report(model())); },
  remind(el) { shareText(el.dataset.text); },
  quickpay(el) {
    const M = model();
    const m = M.member(Number(el.dataset.m));
    const p = Number(el.dataset.p);
    const left = Math.max(0, M.due(m, p) - M.paidFor(m.id, p));
    const v = prompt('اشتراك ' + m.name + ' عن ' + fmtP(p) + '\nالمبلغ (' + M.st.currency + '):', left || '');
    if (v === null) return;
    const amount = toAmount(v);
    if (!(amount > 0)) { alert('أدخل مبلغاً صحيحاً'); return; }
    write({ op: 'txn', data: { id: tempId(), type: 'CONTRIBUTION', amount, epochDay: todayDay(), memberId: m.id, period: p, category: '', note: '' } });
    render();
  },
  exempt(el) {
    const M = model();
    const m = M.member(Number(el.dataset.m));
    const p = Number(el.dataset.p);
    if (!ask('إعفاء ' + m.name + ' من اشتراك ' + fmtP(p) + '؟')) return;
    write({ op: 'txn', data: { id: tempId(), type: 'EXEMPTION', amount: 0, epochDay: todayDay(), memberId: m.id, period: p, category: '', note: '' } });
    render();
  },
  'delete-txn'(el) {
    const id = Number(el.dataset.id);
    if (!ask('حذف هذه العملية نهائياً؟')) return;
    write({ op: 'deleteTxn', id });
    ACTIONS.back();
  },
  'delete-member'(el) {
    const M = model();
    const m = M.member(Number(el.dataset.id));
    if (M.txns.some((t) => t.memberId === m.id)) {
      if (!m.active) { alert('لهذا العضو عمليات مسجلة فلا يمكن حذفه.'); return; }
      if (ask('لهذا العضو عمليات مسجلة، وحذفه يُفسد الحسابات.\nهل توقف عضويته بدلاً من ذلك؟ (تبقى دفعاته محفوظة)')) {
        write({ op: 'member', data: Object.assign({}, m, { active: false }) });
        render();
      }
      return;
    }
    if (!ask('حذف ' + m.name + ' نهائياً؟')) return;
    write({ op: 'deleteMember', id: m.id });
    go('#/members');
  },
  unlink() {
    const warn = S.outbox.length ? '\nتنبيه: ' + S.outbox.length + ' تغيير لم يُرسل بعد وسيضيع.' : '';
    if (!ask('فك الربط يمسح البيانات من هذا الجهاز (تبقى في الجدول).' + warn)) return;
    S = defaults();
    status.state = 'off';
    save();
    go('#/settings');
    render();
  },
};

const FORMS = {
  async link(form, err) {
    const url = cleanUrl(form.url.value);
    const key = cleanKey(form.key.value);
    form.url.value = url;
    form.key.value = key;
    if (/\/dev$/.test(url)) {
      err('هذا رابط تجريبي ينتهي بـ /dev. استعمل رابط Web App الذي ينتهي بـ /exec (Deploy ← Manage deployments).');
      return;
    }
    if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) {
      err('الرابط يجب أن يبدأ بـ https://');
      return;
    }
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'جارٍ الاتصال…';
    try {
      S.url = url;
      const info = await callSheet({ key });
      if (!info.members && !info.transactions) {
        const file = form.backup.files && form.backup.files[0];
        if (!file) {
          form.querySelector('[data-backup]').hidden = false;
          throw new Error('الجدول فارغ. اختر ملف النسخة الاحتياطية (miloud-backup.json) ثم اضغط الزر مرة أخرى، أو ارفع البيانات من تطبيق أندرويد.');
        }
        const data = readBackup(await file.text());
        if (!ask('سيُرفع إلى الجدول: ' + data.members.length + ' عضو و ' + data.transactions.length + ' عملية. متابعة؟')) {
          throw new Error('أُلغي الرفع');
        }
        Object.assign(S, defaults(), { url, key });
        S.outbox.push({ opId: uuid(), op: 'replaceAll', data });
        save();
        await sync();
        if (status.state !== 'ok') throw new Error(status.msg);
        if (!S.data || !S.data.members || !S.data.members.length) {
          S.url = '';
          save();
          throw new Error('لم تصل البيانات إلى الجدول. أعد المحاولة.');
        }
        go('#/home');
        return;
      }
      if (!ask('تم الاتصال بـ «' + info.name + '»: ' + info.members + ' عضو و ' + info.transactions + ' عملية.\nتنزيل البيانات إلى هذا الجهاز؟')) {
        throw new Error('أُلغي الربط');
      }
      Object.assign(S, defaults(), { url, key });
      save();
      await sync();
      if (status.state !== 'ok') throw new Error(status.msg);
      go('#/home');
    } catch (e) {
      if (!S.data) { S.url = ''; save(); }
      err(e.message);
      btn.disabled = false;
      btn.textContent = 'اختبار الاتصال والربط';
    }
  },
  member(form, err) {
    const M = model();
    const id = Number(form.dataset.id);
    const name = form.name.value.replace(/\s+/g, ' ').trim();
    const fee = form.fee.value.trim() ? toAmount(form.fee.value) : 0;
    if (!name) return err('الاسم مطلوب');
    if (!(fee >= 0)) return err('مبلغ الاشتراك غير صحيح');
    if (M.members.some((m) => m.name === name && m.id !== id)) return err('يوجد عضو بنفس الاسم');
    const base = id ? M.member(id) : { id: tempId(), joinedEpochDay: todayDay() };
    write({ op: 'member', data: Object.assign({}, base, {
      name, phone: form.phone.value.trim(), monthlyFee: fee, notes: form.notes.value.trim(), active: form.active.checked,
    }) });
    if (id) ACTIONS.back(); else go('#/member/' + S.outbox[S.outbox.length - 1].data.id);
  },
  txn(form, err) {
    const id = Number(form.dataset.id);
    const type = form.type.value;
    const monthly = type === 'CONTRIBUTION' || type === 'EXEMPTION';
    const memberId = Number(form.member.value) || null;
    const amount = type === 'EXEMPTION' ? 0 : toAmount(form.amount.value);
    const epochDay = isoToDay(form.date.value);
    const period = isoToP(form.period.value);
    if (type !== 'EXEMPTION' && !(amount > 0)) return err('أدخل مبلغاً صحيحاً');
    if (monthly && !memberId) return err('اختر العضو');
    if (monthly && !period) return err('اختر الشهر');
    if (epochDay === null) return err('اختر التاريخ');
    const withCat = type === 'EXPENSE' || (type === 'DONATION' && !memberId);
    write({ op: 'txn', data: {
      id: id || tempId(), type, amount, epochDay, memberId, period: monthly ? period : null,
      category: withCat ? form.category.value.trim() : '', note: form.note.value.trim(),
    } });
    ACTIONS.back();
  },
  settings(form, err) {
    const fee = form.defaultFee.value.trim() ? toAmount(form.defaultFee.value) : 0;
    const startPeriod = isoToP(form.startPeriod.value);
    if (!form.fundName.value.trim() || !form.currency.value.trim() || !(fee >= 0) || !startPeriod) return err('تحقق من الحقول');
    write({ op: 'settings', data: {
      fundName: form.fundName.value.trim(), currency: form.currency.value.trim(), defaultFee: fee, startPeriod,
    } });
    err('');
    form.querySelector('[data-err]').innerHTML = '<span class="ok">تم الحفظ ✓</span>';
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !ACTIONS[el.dataset.act]) return;
  e.preventDefault();
  ACTIONS[el.dataset.act](el, e);
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const box = form.querySelector('[data-err]');
  const err = (msg) => { if (box) box.textContent = msg; };
  err('');
  FORMS[form.dataset.form](form, err);
});

/* ------------------------------------------------------------- start */

window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, POLL_MS);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
render();
sync();
