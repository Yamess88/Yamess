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

function feeAt(m, p) {
  const fees = m.fees && m.fees.length ? m.fees : [[0, m.monthlyFee || 0]];
  let f = fees[0][1];
  fees.forEach((x) => { if (x[0] <= p) f = x[1]; });
  return f;
}

function normFees(fees) {
  const by = new Map();
  fees.forEach((x) => by.set(Number(x[0]) || 0, Math.max(0, Math.round(Number(x[1]) || 0))));
  const out = [];
  [...by.keys()].sort((a, b) => a - b).forEach((p) => {
    if (!out.length) out.push([0, by.get(p)]);
    else if (out[out.length - 1][1] !== by.get(p)) out.push([p, by.get(p)]);
  });
  return out.length ? out : [[0, 0]];
}

function setFeeFrom(m, from, fee) {
  const base = m.fees && m.fees.length ? m.fees : [[0, m.monthlyFee || 0]];
  return normFees(base.filter((x) => x[0] < from).concat([[from, fee]]));
}

function model() {
  const d = S.data;
  if (!d) return null;
  const st = d.settings;
  const fyStart = st.fyStart || 3;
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
    fee: feeAt,
  };

  // fiscal years: "26-27" runs from March 2026 to February 2027
  M.fyOf = (p) => (p % 100 >= fyStart ? Math.floor(p / 100) : Math.floor(p / 100) - 1);
  M.fyMonths = (y) => { const out = []; for (let p = y * 100 + fyStart, i = 0; i < 12; i++, p = nextP(p)) out.push(p); return out; };
  M.fyLabel = (y) => pad(y % 100) + '-' + pad((y + 1) % 100);
  M.fyNow = M.fyOf(curPeriod());
  const dayOfP = (p) => Math.round(Date.UTC(Math.floor(p / 100), (p % 100) - 1, 1) / DAY);
  M.fyDays = (y) => [dayOfP(y * 100 + fyStart), dayOfP((y + 1) * 100 + fyStart)];
  const years = new Set([M.fyNow, M.fyOf(st.startPeriod)]);
  txns.forEach((t) => years.add(t.period ? M.fyOf(t.period) : M.fyOf(periodOfDay(t.epochDay))));
  M.years = [...years].filter((y) => y >= Math.min(M.fyNow, ...years) && y <= M.fyNow + 1).sort((a, b) => a - b);

  M.start = (m) => Math.max(st.startPeriod, periodOfDay(m.joinedEpochDay));
  M.due = (m, p) => (m.active && p >= M.start(m) && !M.isExempt(m.id, p) ? feeAt(m, p) : 0);
  M.lastPaid = (m) => {
    let last = 0;
    paid.forEach((v, k) => {
      const [id, p] = k.split(':').map(Number);
      if (id === m.id && v > 0 && p > last) last = p;
    });
    return last;
  };
  // where a new payment starts: the month after the last one paid (or that month, if partly paid)
  M.payFrom = (m) => {
    const last = M.lastPaid(m);
    if (!last) return M.start(m);
    const p = M.paidFor(m.id, last) < feeAt(m, last) ? last : nextP(last);
    return Math.max(p, M.start(m));
  };
  /** Spreads an amount over the months, oldest first: [[period, amount], …] */
  M.spread = (m, amount, from) => {
    const out = [];
    let left = amount;
    let p = from;
    for (let i = 0; left > 0 && i < 240; i++, p = nextP(p)) {
      if (M.isExempt(m.id, p)) continue;
      const fee = feeAt(m, p);
      if (!(fee > 0)) break;
      const need = fee - M.paidFor(m.id, p);
      if (need <= 0) continue;
      const x = Math.min(need, left);
      out.push([p, x]);
      left -= x;
    }
    if (left > 0) {
      if (out.length) out[out.length - 1][1] += left; // no fee to fill: the rest goes with the last month
      else out.push([from, left]);
    }
    return out;
  };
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
  // a member's arrears for one fiscal year, as the manager's sheet counts them:
  // fees of the months already over, less everything paid for that year's months
  M.yearArrears = (m, y) => {
    const months = M.fyMonths(y);
    const end = prevP(curPeriod());
    let due = 0, got = 0;
    months.forEach((p) => {
      if (p <= end) due += M.due(m, p);
      got += M.paidFor(m.id, p);
    });
    return Math.max(0, due - got);
  };
  M.year = (y) => {
    const months = M.fyMonths(y);
    const [d0, d1] = M.fyDays(y);
    const first = months[0], last = months[11];
    const r = { y, label: M.fyLabel(y), months, opening: 0, contrib: 0, donations: 0, expenses: 0, ahead: 0, list: [] };
    txns.forEach((t) => {
      if (t.type === 'CONTRIBUTION') {
        if (t.period < first) r.opening += t.amount;
        else if (t.period <= last) r.contrib += t.amount;
        else r.ahead += t.amount;
      } else if (t.type === 'DONATION' || t.type === 'EXPENSE') {
        const sign = t.type === 'EXPENSE' ? -1 : 1;
        if (t.epochDay < d0) r.opening += sign * t.amount;
        else if (t.epochDay < d1) {
          if (sign > 0) r.donations += t.amount; else r.expenses += t.amount;
        }
      }
      const inYear = t.period ? t.period >= first && t.period <= last : t.epochDay >= d0 && t.epochDay < d1;
      if (inYear) r.list.push(t);
    });
    r.closing = r.opening + r.contrib + r.donations - r.expenses;
    r.arrears = 0;
    r.before = 0;
    members.filter((m) => m.active).forEach((m) => {
      r.arrears += M.yearArrears(m, y);
      for (let x = M.fyOf(M.start(m)); x < y; x++) r.before += M.yearArrears(m, x);
    });
    return r;
  };
  M.totalArrears = members.filter((m) => m.active).reduce((a, m) => a + M.stats(m).arrears, 0);
  return M;
}

function report(M) {
  const p = curPeriod();
  const Y = M.year(M.fyNow);
  const mo = M.month(p);
  const lines = [
    '📊 ' + M.st.fundName + ' — السنة المالية ' + Y.label,
    'التاريخ: ' + fmtDate(todayDay()),
    '',
    '💰 الرصيد: ' + money(Y.closing),
    '⬆️ اشتراكات السنة: ' + money(Y.contrib),
  ];
  if (Y.donations) lines.push('🎁 تبرعات السنة: ' + money(Y.donations));
  lines.push('⬇️ مصاريف السنة: ' + money(Y.expenses));
  if (Y.arrears + Y.before > 0) {
    lines.push('⏳ إجمالي المستحقات: ' + money(Y.arrears + Y.before) + (Y.before ? ' (السنة ' + money(Y.arrears) + ' + السنوات السابقة ' + money(Y.before) + ')' : ''));
  }
  lines.push('', '📅 اشتراكات ' + fmtP(p) + ': ' + money(mo.collected) + ' من ' + money(mo.expected));
  const paid = mo.rows.filter((r) => r.isPaid);
  if (paid.length) lines.push('✅ دفعوا (' + paid.length + '): ' + paid.map((r) => r.m.name).join('، '));
  if (mo.unpaid.length) lines.push('⏳ لم يدفعوا بعد (' + mo.unpaid.length + '): ' + mo.unpaid.map((r) => r.m.name).join('، '));
  const ex = Y.list.filter((t) => t.type === 'EXPENSE').slice(0, 5);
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
  return op;
}

/* new entries wait a few seconds before they are sent, so «تراجع» can take them back */
let holdUntil = 0;
const HOLD_MS = 8000;
function hold() { holdUntil = Date.now() + HOLD_MS; }

/** Takes back entries that were just made. False if they have already left this device. */
function undo(ops) {
  if (!ops.every((o) => S.outbox.includes(o))) return false;
  S.outbox = S.outbox.filter((o) => !ops.includes(o));
  const d = S.data;
  ops.forEach((o) => {
    if (o.op === 'txn') d.transactions = d.transactions.filter((t) => t.id !== o.data.id);
    else if (o.op === 'member') d.members = d.members.filter((m) => m.id !== o.data.id);
  });
  holdUntil = 0;
  save();
  return true;
}

let toastTimer = null;
function toast(msg, actions, ms) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  actions = actions || [];
  el.innerHTML = `<span class="grow">${esc(msg)}</span>${actions.map((a, i) => `<button type="button" data-i="${i}">${esc(a.label)}</button>`).join('')}`;
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { const a = actions[b.dataset.i]; if (!a.keep) hideToast(); a.run(); }));
  el.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms || 4000);
}
function hideToast() { const el = document.getElementById('toast'); if (el) el.className = ''; }

/** Offers «تراجع» for entries just saved, and holds them back from the sheet meanwhile. */
function savedToast(msg, ops, more, whereAfterUndo) {
  const actions = (more || []).concat([{ label: 'تراجع', run: () => {
    if (undo(ops)) { if (whereAfterUndo) go(whereAfterUndo); render(); toast('تم التراجع'); } else toast('أُرسلت إلى الجدول؛ احذفها من سجل العمليات');
  } }]);
  toast(msg, actions, HOLD_MS);
}

/* --------------------------------------------------------------- sync */

let syncing = false;
let syncTimer = null;

function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, Math.max(1500, holdUntil - Date.now() + 300));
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
    while (S.outbox.length && Date.now() >= holdUntil) {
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
const FORM_SCREENS = ['txn', 'member-edit', 'settings', 'pay'];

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
  const tab = ['home', 'members', 'month', 'expenses'].includes(screen) ? screen : null;
  $('#app').innerHTML = `
    <header class="topbar">
      ${view.back ? `<button class="iconbtn" data-act="back" aria-label="رجوع">${ICON.next}</button>` : ''}
      <h1>${esc(view.title)}</h1>
      ${view.actions || ''}
    </header>
    <main>${view.body}</main>
    ${view.fab || ''}
    ${tab ? `<nav class="tabbar">
      ${[['home', ICON.home, 'الرئيسية'], ['members', ICON.users, 'الأعضاء'], ['month', ICON.calendar, 'الاشتراكات'], ['expenses', ICON.receipt, 'المصاريف']]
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
    : `<span class="amt ${isIncome(t) ? 'income' : 'expense'}"><bdi dir="ltr">${isIncome(t) ? '+' : '−'}${esc(fmtN(t.amount))}</bdi> ${esc(M.st.currency)}</span>`;
  const ic = t.type === 'EXPENSE' ? ICON.receipt : t.type === 'DONATION' ? ICON.gift : t.type === 'EXEMPTION' ? ICON.clock : ICON.coins;
  return `<a class="item" href="#/txn?id=${t.id}"><span class="ticon ${t.type.toLowerCase()}">${ic}</span><div class="grow"><div class="title">${esc(title)}</div>
    <div class="sub">${esc(sub.join(' • '))}</div></div>${amt}</a>`;
}

let DIAG = null;

const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'),
  users: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14.5c2.4 0 4 1.6 4.5 4.5"/>'),
  calendar: svg('<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M3 9.5h18M8 3v3M16 3v3"/>'),
  receipt: svg('<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
  coins: svg('<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  gift: svg('<rect x="3" y="8" width="18" height="5" rx="1"/><path d="M5 13v8h14v-8M12 8v13"/><path d="M12 8c-2-4-6-4-6-1.5S9 8 12 8c3 0 6-1 6-1.5S14 4 12 8z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  sync: svg('<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 21v-5h-5"/>'),
  share: svg('<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  phone: svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
  check: svg('<path d="m5 12 5 5 9-10"/>'),
  chat: svg('<path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z"/><path d="M9 10h6M9 13h4"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>'),
  next: svg('<path d="m9 6 6 6-6 6"/>'),
  prev: svg('<path d="m15 6-6 6 6 6"/>'),
};

/** The 12 months of a fiscal year for one member: paid, partial, due, exempt, ahead. */
function yearGrid(M, m, y) {
  const i = M.years.indexOf(y);
  const prev = i > 0 ? M.years[i - 1] : null;
  const next = i < M.years.length - 1 ? M.years[i + 1] : null;
  const cur = curPeriod();
  const cells = M.fyMonths(y).map((p) => {
    const fee = feeAt(m, p);
    const paid = M.paidFor(m.id, p);
    let cls, note;
    if (M.isExempt(m.id, p)) { cls = 'ex'; note = 'معفى'; }
    else if (p < M.start(m) || !m.active && !paid) { cls = 'na'; note = '—'; }
    else if (fee > 0 && paid >= fee) { cls = 'ok'; note = '✓'; }
    else if (paid > 0) { cls = 'part'; note = money(paid).split(' ')[0]; }
    else if (p > cur) { cls = 'fut'; note = ''; }
    else if (fee > 0) { cls = 'due'; note = '✗'; }
    else { cls = 'na'; note = '—'; }
    const tag = m.active && (cls === 'due' || cls === 'part' || cls === 'fut') ? 'a' : 'div';
    return `<${tag} class="mcell ${cls}${p === cur ? ' now' : ''}"${tag === 'a' ? ` href="#/pay?member=${m.id}&from=${p}"` : ''}>
      <span>${esc(MONTHS[(p % 100) - 1])}</span><b>${esc(note)}</b></${tag}>`;
  }).join('');
  return `<div class="card">
    <div class="period">
      ${prev !== null ? `<a class="iconbtn" href="#/member/${m.id}?y=${prev}" aria-label="السنة السابقة">${ICON.next}</a>` : '<span class="iconbtn"></span>'}
      <div class="center"><b>السنة المالية ${esc(M.fyLabel(y))}</b><div class="muted">متأخرات السنة: ${esc(money(M.yearArrears(m, y)))}</div></div>
      ${next !== null ? `<a class="iconbtn" href="#/member/${m.id}?y=${next}" aria-label="السنة التالية">${ICON.prev}</a>` : '<span class="iconbtn"></span>'}
    </div>
    <div class="mgrid">${cells}</div>
    <div class="legend"><span class="ok">مدفوع</span><span class="part">جزئي</span><span class="due">غير مدفوع</span><span class="ex">معفى</span></div>
  </div>`;
}

/** Expense items typed before, most used first, then the defaults. */
function usedCats(M) {
  const n = {};
  M.txns.forEach((t) => { if (t.type === 'EXPENSE' && t.category) n[t.category] = (n[t.category] || 0) + 1; });
  const seen = Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 40);
  return seen.concat(EXPENSE_CATS.filter((c) => !n[c]));
}

function yearParam(M, r) {
  const y = Number(r.q.get('y'));
  return M.years.includes(y) ? y : M.fyNow;
}

function yearSwitch(M, y, screen) {
  const i = M.years.indexOf(y);
  const prev = i > 0 ? M.years[i - 1] : null;
  const next = i < M.years.length - 1 ? M.years[i + 1] : null;
  const months = M.fyMonths(y);
  return `<div class="yearbar">
    ${prev !== null ? `<a class="iconbtn" href="#/${screen}?y=${prev}" aria-label="السنة السابقة">${ICON.next}</a>` : '<span class="iconbtn"></span>'}
    <div class="center"><div class="year">السنة المالية ${esc(M.fyLabel(y))}${y === M.fyNow ? ' <span class="pill">الحالية</span>' : ''}</div>
      <div class="muted">${esc(fmtP(months[0]))} – ${esc(fmtP(months[11]))}</div></div>
    ${next !== null ? `<a class="iconbtn" href="#/${screen}?y=${next}" aria-label="السنة التالية">${ICON.prev}</a>` : '<span class="iconbtn"></span>'}
  </div>`;
}

function statCard(label, value, cls, icon, href, sub, textOnly) {
  const tag = href ? 'a' : 'div';
  return `<${tag} class="stat ${cls || ''}"${href ? ` href="${href}"` : ''}>
    <div class="stat-icon">${icon || ''}</div>
    <div class="stat-label">${esc(label)}</div>
    <div class="stat-value">${textOnly ? esc(sub || '') : esc(money(value))}</div>
    ${sub && !textOnly ? `<div class="stat-sub">${esc(sub)}</div>` : ''}
  </${tag}>`;
}

const AVATAR_COLORS = ['#2e7d32', '#00796b', '#5e35b1', '#c2185b', '#ef6c00', '#1565c0', '#6d4c41', '#558b2f'];
function avatar(name, big) {
  const n = String(name || '').trim();
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `<span class="avatar${big ? ' big' : ''}" style="background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}">${esc(n.slice(0, 1))}</span>`;
}

function payPick(M, m) {
  const st = M.stats(m);
  return `<a class="item" href="#/pay?member=${m.id}">${avatar(m.name)}<div class="grow"><div class="title">${esc(m.name)}</div>
    <div class="sub">${esc(money(feeAt(m, curPeriod())))} / شهر</div></div>
    ${st.arrears ? `<span class="badge expense">${esc(money(st.arrears))}</span>` : '<span class="badge income">منتظم</span>'}</a>`;
}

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

  home(M, r) {
    const y = yearParam(M, r);
    const Y = M.year(y);
    const isNow = y === M.fyNow;
    const p = curPeriod();
    const mo = M.month(p);
    const pct = mo.expected ? Math.min(100, Math.round((mo.collected * 100) / mo.expected)) : 0;
    const recent = Y.list.slice(0, 6);
    return {
      title: M.st.fundName,
      actions: `<button class="iconbtn" data-act="sync" aria-label="مزامنة">${ICON.sync}</button>
        <button class="iconbtn" data-act="share" aria-label="مشاركة التقرير">${ICON.share}</button>
        <a class="iconbtn" href="#/settings" aria-label="الإعدادات">${ICON.gear}</a>`,
      fab: isNow ? `<a class="fab" href="#/pay">${ICON.plus} تسجيل دفعة</a>` : '',
      body: `${installHint()}
        ${yearSwitch(M, y, 'home')}
        <div class="hero">
          <div class="hero-label">${isNow ? 'الرصيد الحالي' : 'رصيد نهاية السنة'}</div>
          <div class="hero-big">${esc(money(Y.closing))}</div>
          <div class="hero-sub">رصيد بداية السنة: ${esc(money(Y.opening))}</div>
          ${isNow && Y.ahead ? `<div class="hero-sub">+ ${esc(money(Y.ahead))} دفعات مسبقة لأشهر السنة القادمة</div>` : ''}
          <div class="hero-status" data-status data-act="go" data-to="#/settings"></div>
        </div>
        <div class="stats">
          ${statCard('الاشتراكات', Y.contrib, 'income', ICON.coins)}
          ${statCard('المصاريف', Y.expenses, 'expense', ICON.receipt, '#/expenses?y=' + y)}
          ${statCard('إجمالي المستحقات', Y.arrears + Y.before, Y.arrears + Y.before ? 'warn' : 'income', ICON.clock, '', Y.before ? 'السنة ' + money(Y.arrears) + ' + السابقة ' + money(Y.before) : (isNow ? 'حتى نهاية الشهر الماضي' : ''))}
          ${statCard('التبرعات', Y.donations, 'income', ICON.gift, '#/expenses?y=' + y)}
        </div>
        ${isNow ? `<a class="card month-card" href="#/month">
          <div class="row-between"><b>اشتراكات ${esc(fmtP(p))}</b><span class="pill">${pct}%</span></div>
          <div class="progress"><div style="width:${pct}%"></div></div>
          <div class="muted">المحصّل ${esc(money(mo.collected))} من ${esc(money(mo.expected))} • دفع ${mo.paidCount} من ${mo.rows.length}</div>
        </a>
        ${mo.unpaid.length ? `<h2>لم يدفعوا هذا الشهر <span class="count">${mo.unpaid.length}</span></h2><div class="list">
          ${mo.unpaid.slice(0, 8).map((x) => `<div class="item">${avatar(x.m.name)}<div class="grow"><div class="title">${esc(x.m.name)}</div>
            <div class="sub">عليه ${esc(money(M.stats(x.m).arrears + x.due - x.paid))}</div></div>
            <button class="iconbtn soft" data-act="remind" data-id="${x.m.id}" aria-label="تذكير">${ICON.chat}</button>
            <a class="btn small light" href="#/pay?member=${x.m.id}">تسجيل</a></div>`).join('')}
          ${mo.unpaid.length > 8 ? `<a class="item more" href="#/month">عرض الكل (${mo.unpaid.length}) ←</a>` : ''}
        </div>` : ''}` : ''}
        ${recent.length ? `<h2>عمليات السنة <a class="link" href="#/txns">الكل ←</a></h2><div class="list">${recent.map((t) => txnRow(M, t)).join('')}</div>` : ''}`,
    };
  },

  expenses(M, r) {
    const y = yearParam(M, r);
    const Y = M.year(y);
    const ex = Y.list.filter((t) => t.type === 'EXPENSE').sort((a, b) => b.epochDay - a.epochDay);
    const dn = Y.list.filter((t) => t.type === 'DONATION').sort((a, b) => b.epochDay - a.epochDay);
    return {
      title: 'المصاريف',
      fab: `<a class="fab" href="#/txn?type=EXPENSE">${ICON.plus} مصروف</a>`,
      body: `${yearSwitch(M, y, 'expenses')}
        <div class="stats">
          ${statCard('مصاريف السنة', Y.expenses, 'expense', ICON.receipt, '', ex.length + ' عملية')}
          ${statCard('تبرعات السنة', Y.donations, 'income', ICON.gift, '', dn.length + ' عملية')}
        </div>
        <h2>المصاريف <span class="count">${ex.length}</span></h2>
        <div class="list">${ex.map((t) => txnRow(M, t)).join('') || '<div class="item muted">لا توجد مصاريف في هذه السنة</div>'}</div>
        <h2>التبرعات <span class="count">${dn.length}</span> <a class="link" href="#/txn?type=DONATION">＋ تبرع</a></h2>
        <div class="list">${dn.map((t) => txnRow(M, t)).join('') || '<div class="item muted">لا توجد تبرعات في هذه السنة</div>'}</div>`,
    };
  },

  pay(M, r) {
    const active = M.members.filter((m) => m.active);
    const mid = Number(r.q.get('member') || 0);
    const m = mid ? M.member(mid) : null;
    if (!m) {
      return {
        title: 'تسجيل دفعة',
        back: true,
        body: `<input class="search" type="search" placeholder="ابحث عن العضو" data-search>
          <div style="height:10px"></div>
          <div class="list" data-members>${active.map((x) => payPick(M, x)).join('')}</div>`,
        after() {
          const input = $('[data-search]');
          input.addEventListener('input', () => {
            const v = input.value.trim();
            $('[data-members]').innerHTML = active.filter((x) => !v || x.name.includes(v)).map((x) => payPick(M, x)).join('');
          });
        },
      };
    }
    const st = M.stats(m);
    const from = Number(r.q.get('from')) || M.payFrom(m);
    const last = M.lastPaid(m);
    const owedToNow = (() => {
      let sum = 0;
      for (let p = from; p <= curPeriod(); p = nextP(p)) sum += Math.max(0, M.due(m, p) - M.paidFor(m.id, p));
      return sum;
    })();
    return {
      title: 'دفعة — ' + m.name,
      back: true,
      body: `<div class="card">
          <div class="row-between"><div class="row-start">${avatar(m.name)}<div><b>${esc(m.name)}</b>
            <div class="muted">الاشتراك الآن: ${esc(money(feeAt(m, curPeriod())))} / شهر</div></div></div>
            <span class="badge ${st.arrears ? 'expense' : 'income'}">${st.arrears ? 'متأخرات ' + esc(money(st.arrears)) : 'منتظم'}</span></div>
          <div class="muted" style="margin-top:8px">آخر شهر مدفوع: ${last ? esc(fmtP(last)) + (M.paidFor(m.id, last) < feeAt(m, last) ? ' (جزئياً)' : '') : 'لا يوجد'}</div>
        </div>
        <form class="card" data-form="pay" data-id="${m.id}">
          <label class="field"><span>المبلغ المدفوع (${esc(M.st.currency)}) *</span>
            <input name="amount" inputmode="numeric" value="${owedToNow > 0 ? owedToNow : feeAt(m, from) || ''}" autocomplete="off"></label>
          <div class="quick">${owedToNow > 0 ? `<button type="button" class="chip" data-all="${owedToNow}">كل المستحق</button>` : ''}${[1, 2, 3, 6, 12].map((n) => `<button type="button" class="chip" data-months="${n}">${n === 1 ? 'شهر' : n + ' أشهر'}</button>`).join('')}</div>
          <label class="field"><span>يُحسب ابتداءً من شهر</span><input type="month" name="from" value="${pToIso(from)}"></label>
          <label class="field"><span>تاريخ الدفع</span><input type="date" name="date" value="${dayToIso(todayDay())}"></label>
          <label class="field"><span>ملاحظة</span><input name="note"></label>
          <div class="spread" data-spread></div>
          <div class="err" data-err></div>
          <button class="btn block">حفظ الدفعة</button>
        </form>`,
      after() {
        const form = $('[data-form="pay"]');
        const show = () => {
          const amount = toAmount(form.amount.value);
          const f = isoToP(form.from.value) || from;
          const box = form.querySelector('[data-spread]');
          if (!(amount > 0)) { box.innerHTML = ''; return; }
          const parts = M.spread(m, amount, f);
          const ahead = parts.filter(([p]) => p > curPeriod()).length;
          box.innerHTML = `<div class="spread-title">يوزَّع على ${parts.length} ${parts.length === 1 ? 'شهر' : 'أشهر'}${ahead ? ' (منها ' + ahead + ' مقدماً)' : ''}:</div>
            ${parts.map(([p, x]) => {
              const full = x + M.paidFor(m.id, p) >= feeAt(m, p);
              return `<div class="spread-row"><span>${esc(fmtP(p))}</span><span class="${full ? 'income' : 'warn'}">${esc(money(x))}${full ? '' : ' (جزئي)'}</span></div>`;
            }).join('')}`;
        };
        form.addEventListener('input', show);
        const all = form.querySelector('[data-all]');
        if (all) all.addEventListener('click', () => { form.amount.value = all.dataset.all; show(); });
        form.querySelectorAll('[data-months]').forEach((b) => b.addEventListener('click', () => {
          const n = Number(b.dataset.months);
          let sum = 0;
          let p = isoToP(form.from.value) || from;
          for (let i = 0, k = 0; k < n && i < 240; i++, p = nextP(p)) {
            if (M.isExempt(m.id, p)) continue;
            const need = feeAt(m, p) - M.paidFor(m.id, p);
            if (need > 0) { sum += need; k++; }
          }
          form.amount.value = sum || '';
          show();
        }));
        show();
      },
    };
  },

  members(M, r) {
    const f = r.q.get('f') || '';
    const q = r.q.get('q') || '';
    const rows = M.members.map((m) => ({ m, st: M.stats(m) }));
    const groups = {
      '': ['الكل', () => true],
      late: ['عليهم متأخرات', (x) => x.m.active && x.st.arrears > 0],
      ok: ['منتظمون', (x) => x.m.active && !x.st.arrears],
      off: ['موقوفون', (x) => !x.m.active],
    };
    const pick = groups[f] ? groups[f][1] : groups[''][1];
    const late = rows.filter(groups.late[1]);
    const owed = late.reduce((a, x) => a + x.st.arrears, 0);
    const list = (v) => rows.filter(pick).filter((x) => !v || x.m.name.includes(v) || (x.m.phone || '').includes(v))
      .sort((a, b) => (f === 'late' ? b.st.arrears - a.st.arrears : 0))
      .map((x) => memberRow(M, x.m)).join('') || '<div class="item muted">لا يوجد أعضاء</div>';
    return {
      title: 'الأعضاء',
      actions: `<a class="iconbtn" href="#/member-edit" aria-label="عضو جديد">${ICON.plus}</a>`,
      fab: `<a class="fab" href="#/member-edit">${ICON.plus} عضو جديد</a>`,
      body: `<div class="stats">
          ${statCard('الأعضاء النشطون', 0, 'income', ICON.users, '', rows.filter((x) => x.m.active).length + ' من ' + rows.length, true)}
          ${statCard('المتأخرات حتى الآن', owed, 'expense', ICON.calendar, '#/members?f=late', late.length + ' عضو')}
        </div>
        <div class="chips">${Object.keys(groups).map((k) => `<a class="chip ${k === f ? 'on' : ''}" href="#/members${k ? '?f=' + k : ''}">${groups[k][0]} <b>${rows.filter(groups[k][1]).length}</b></a>`).join('')}</div>
        <input class="search" type="search" placeholder="بحث بالاسم أو الهاتف" value="${esc(q)}" data-search>
        <div style="height:10px"></div>
        <div class="list" data-members>${list(q)}</div>`,
      after() {
        const input = $('[data-search]');
        input.addEventListener('input', () => {
          const v = input.value.trim();
          const qs = new URLSearchParams();
          if (f) qs.set('f', f);
          if (v) qs.set('q', v);
          history.replaceState(null, '', '#/members' + (qs.toString() ? '?' + qs : ''));
          $('[data-members]').innerHTML = list(v);
        });
      },
    };
  },

  member(M, r) {
    const m = M.member(Number(r.parts[1]));
    if (!m) return { title: 'العضو', back: true, body: '<div class="card">هذا العضو غير موجود</div>' };
    const st = M.stats(m);
    const fees = (m.fees && m.fees.length ? m.fees : [[0, m.monthlyFee]]);
    const gy = M.years.includes(Number(r.q.get('y'))) ? Number(r.q.get('y')) : M.fyNow;
    return {
      title: m.name,
      back: true,
      actions: `<a class="iconbtn" href="#/member-edit?id=${m.id}" aria-label="تعديل">${ICON.edit}</a>
        <button class="iconbtn" data-act="delete-member" data-id="${m.id}" aria-label="حذف">${ICON.trash}</button>`,
      fab: m.active ? `<a class="fab" href="#/pay?member=${m.id}">${ICON.plus} تسجيل دفعة</a>` : '',
      body: `<div class="card profile">
          ${avatar(m.name, true)}
          <div class="grow">
            <div class="title">${esc(m.name)} ${m.active ? '' : '<span class="badge muted">موقوف</span>'}</div>
            <div class="muted">منتسب منذ ${esc(fmtP(periodOfDay(m.joinedEpochDay)))}</div>
            ${m.phone ? `<a class="income" href="tel:${esc(m.phone)}">${ICON.phone} ${esc(m.phone)}</a>` : '<a class="muted" href="#/member-edit?id=' + m.id + '">＋ أضف رقم الهاتف</a>'}
          </div>
        </div>
        ${m.active && (st.unpaid.length || m.phone) ? `<div class="actions-row">
          ${st.unpaid.length ? `<button class="btn light" data-act="remind" data-id="${m.id}">${ICON.chat} تذكير${waPhone(m.phone) ? ' واتساب' : ''}</button>` : ''}
          ${m.phone ? `<a class="btn light" href="tel:${esc(m.phone)}">${ICON.phone} اتصال</a>` : ''}
        </div>` : ''}
        ${yearGrid(M, m, gy)}
        <div class="stats">
          ${statCard('الاشتراك الشهري', feeAt(m, curPeriod()), '', ICON.coins)}
          ${statCard('المتأخرات', st.arrears, st.arrears ? 'expense' : 'income', ICON.clock)}
          ${statCard('مجموع ما دفعه', st.total, 'income', ICON.coins)}
          ${statCard('آخر شهر مدفوع', 0, '', ICON.calendar, '', M.lastPaid(m) ? fmtP(M.lastPaid(m)) : 'لا يوجد', true)}
        </div>
        ${fees.length > 1 ? `<h2>سجل مبلغ الاشتراك</h2><div class="list">${fees.slice().reverse().map((x) => `<div class="item"><div class="grow">${x[0] ? 'ابتداءً من ' + esc(fmtP(x[0])) : 'في البداية'}</div><b>${esc(money(x[1]))}</b></div>`).join('')}</div>` : ''}
        ${m.notes ? `<div class="card muted">${esc(m.notes)}</div>` : ''}
        ${st.unpaid.length ? `<h2>أشهر غير مسددة <span class="count">${st.unpaid.length}</span></h2><div class="chips wrap">
          ${st.unpaid.map((p) => `<a class="chip" href="#/pay?member=${m.id}&from=${p}">${esc(fmtP(p))}</a>`).join('')}</div>` : ''}
        <h2>سجل الدفعات <span class="count">${st.payments.length}</span></h2>
        <div class="list">${st.payments.map((t) => txnRow(M, t)).join('') || '<div class="item muted">لا توجد دفعات</div>'}</div>`,
    };
  },

  'member-edit'(M, r) {
    const id = Number(r.q.get('id') || 0);
    const m = id ? M.member(id) : null;
    const cur = curPeriod();
    const feeNow = m ? feeAt(m, cur) : M.st.defaultFee;
    return {
      title: m ? 'تعديل العضو' : 'عضو جديد',
      back: true,
      body: `<form class="card" data-form="member" data-id="${m ? m.id : 0}">
        <label class="field"><span>الاسم *</span><input name="name" required value="${esc(m ? m.name : '')}"></label>
        <label class="field"><span>الهاتف</span><input name="phone" type="tel" value="${esc(m ? m.phone : '')}"></label>
        ${m ? `<div class="sub-card">
            <div class="row-between"><span>الاشتراك الشهري الآن</span><b>${esc(money(feeNow))}</b></div>
            <label class="field"><span>مبلغ جديد (اتركه فارغاً إن لم يتغير)</span><input name="fee" inputmode="numeric" autocomplete="off"></label>
            <label class="field"><span>ابتداءً من شهر</span><input type="month" name="feeFrom" value="${pToIso(cur)}"></label>
            <div class="muted">الأشهر التي قبله تبقى بالمبلغ القديم.</div>
          </div>`
        : `<label class="field"><span>الاشتراك الشهري *</span><input name="fee" inputmode="numeric" value="${feeNow > 0 ? feeNow : ''}"></label>
          <label class="field"><span>شهر الانتساب</span><input type="month" name="joined" value="${pToIso(cur)}"></label>
          <label class="check" data-exempt-box><input type="checkbox" name="exempt" checked> <span data-exempt-text></span></label>`}
        <label class="field"><span>ملاحظات</span><input name="notes" value="${esc(m ? m.notes : '')}"></label>
        ${m ? `<label class="check"><input type="checkbox" name="active" ${m.active ? 'checked' : ''}> عضو نشط</label>` : ''}
        <div class="err" data-err></div>
        <button class="btn block">حفظ</button>
      </form>`,
      after() {
        const form = $('[data-form="member"]');
        if (m || !form.joined) return;
        const upd = () => {
          const j = isoToP(form.joined.value) || cur;
          const months = M.fyMonths(M.fyOf(j)).filter((p) => p < j);
          form.querySelector('[data-exempt-box]').classList.toggle('hidden', !months.length);
          form.querySelector('[data-exempt-text]').textContent = months.length
            ? 'إعفاء الأشهر التي سبقت انتسابه في السنة المالية ' + M.fyLabel(M.fyOf(j)) + ' (' + months.length + ' ' + (months.length === 1 ? 'شهر' : 'أشهر') + ': ' + fmtP(months[0]) + (months.length > 1 ? ' – ' + fmtP(months[months.length - 1]) : '') + ')'
            : '';
        };
        form.joined.addEventListener('change', upd);
        upd();
      },
    };
  },

  month(M, r) {
    const p = Number(r.q.get('p')) || curPeriod();
    const mo = M.month(p);
    const pct = mo.expected ? Math.min(100, Math.round((mo.collected * 100) / mo.expected)) : 0;
    return {
      title: 'الاشتراكات الشهرية',
      actions: `<button class="iconbtn" data-act="share-month" data-p="${p}" aria-label="مشاركة القائمة">${ICON.share}</button>`,
      fab: `<a class="fab" href="#/pay">${ICON.plus} تسجيل دفعة</a>`,
      body: `<div class="card">
          <div class="period"><a class="iconbtn" href="#/month?p=${prevP(p)}" aria-label="الشهر السابق">${ICON.next}</a>
            <div class="center"><b>${esc(fmtP(p))}</b><div class="muted">السنة المالية ${esc(M.fyLabel(M.fyOf(p)))}</div></div>
            <a class="iconbtn" href="#/month?p=${nextP(p)}" aria-label="الشهر التالي">${ICON.prev}</a></div>
          <div class="progress"><div style="width:${pct}%"></div></div>
          <div class="row-between"><span>المحصّل ${esc(money(mo.collected))}</span><span class="muted">من ${esc(money(mo.expected))}</span></div>
          <div class="muted">دفع ${mo.paidCount} من ${mo.rows.length} • المتبقي ${mo.unpaid.length}</div>
        </div>
        <div class="list">${mo.rows.map((row) => `<div class="item">${avatar(row.m.name)}
          <a class="grow" href="#/member/${row.m.id}"><div class="title">${esc(row.m.name)}</div>
            <div class="sub">${row.exempt ? 'معفى (قبل الانتساب)' : row.due > 0 ? 'مدفوع ' + esc(money(row.paid)) + ' من ' + esc(money(row.due)) : 'مدفوع ' + esc(money(row.paid))}</div></a>
          ${row.isPaid ? `<span class="tick">${ICON.check}</span>` : `<button class="iconbtn soft" data-act="remind" data-id="${row.m.id}" aria-label="تذكير">${ICON.chat}</button><a class="btn small" href="#/pay?member=${row.m.id}&from=${p}">تسجيل</a>`}
        </div>`).join('') || '<div class="item muted">لا يوجد أعضاء مطالَبون باشتراك في هذا الشهر</div>'}</div>`,
    };
  },

  txns(M, r) {
    const f = r.q.get('f') || '';
    const q = r.q.get('q') || '';
    const hay = (t) => [M.names.get(t.memberId) || '', t.category || '', t.note || '', String(t.amount), t.period ? fmtP(t.period) : ''].join(' ');
    const list = M.txns.filter((t) => (!f || t.type === f) && (!q || hay(t).includes(q)));
    const total = list.reduce((a, t) => a + (t.type === 'EXPENSE' ? -t.amount : t.amount), 0);
    return {
      after() {
        const input = $('[data-search]');
        input.addEventListener('change', () => {
          const qs = new URLSearchParams();
          if (f) qs.set('f', f);
          if (input.value.trim()) qs.set('q', input.value.trim());
          go('#/txns' + (qs.toString() ? '?' + qs : ''));
        });
      },
      title: 'العمليات',
      fab: `<a class="fab" href="#/txn${f ? '?type=' + f : ''}">＋ عملية</a>`,
      body: `<div class="chips"><a class="chip ${!f ? 'on' : ''}" href="#/txns">الكل</a>
          ${Object.keys(TYPES).map((k) => `<a class="chip ${f === k ? 'on' : ''}" href="#/txns?f=${k}${q ? '&q=' + encodeURIComponent(q) : ''}">${TYPES[k]}</a>`).join('')}</div>
        <input class="search" type="search" enterkeyhint="search" placeholder="بحث: اسم، بند، مبلغ، شهر…" value="${esc(q)}" data-search>
        <div class="muted" style="margin:10px 4px 8px"><b>${list.length} عملية • المجموع: ${esc(money(Math.abs(total)))}</b></div>
        <div class="list">${list.slice(0, 300).map((t) => txnRow(M, t)).join('') || '<div class="item muted">لا توجد عمليات</div>'}</div>
        ${list.length > 300 ? '<div class="muted">يظهر آخر 300 عملية فقط؛ الكل موجود في جدول «العمليات».</div>' : ''}`,
    };
  },

  txn(M, r) {
    const id = Number(r.q.get('id') || 0);
    const t = id ? M.txns.find((x) => x.id === id) : null;
    if (id && !t) return { title: 'العملية', back: true, body: '<div class="card">هذه العملية غير موجودة</div>' };
    // new entries from here are expenses and donations; payments go through «تسجيل دفعة»
    const type = t ? t.type : (r.q.get('type') === 'DONATION' ? 'DONATION' : 'EXPENSE');
    if (t && t.type === 'EXEMPTION') {
      return {
        title: 'إعفاء',
        back: true,
        actions: `<button class="iconbtn" data-act="delete-txn" data-id="${t.id}" aria-label="حذف">${ICON.trash}</button>`,
        body: `<div class="card"><b>${esc(M.names.get(t.memberId) || '')}</b><div>معفى من اشتراك ${esc(fmtP(t.period))}</div>
          <div class="muted">الإعفاء يكون فقط للأشهر التي سبقت الانتساب. يمكنك حذفه من الزر أعلاه.</div></div>`,
      };
    }
    const memberId = t ? t.memberId : null;
    const types = t ? [type] : ['EXPENSE', 'DONATION'];
    const monthly = type === 'CONTRIBUTION';
    const members = M.members.filter((m) => m.active || m.id === memberId);
    return {
      title: t ? 'تعديل ' + TYPES[type] : TYPES[type] + ' جديد',
      back: true,
      actions: t ? `<button class="iconbtn" data-act="delete-txn" data-id="${t.id}" aria-label="حذف">${ICON.trash}</button>` : '',
      body: `<form class="card" data-form="txn" data-id="${t ? t.id : 0}">
        <div class="chips">${types.map((k) => `<label><input type="radio" name="type" value="${k}" ${k === type ? 'checked' : ''}>
          <span class="chip">${TYPES[k]}</span></label>`).join('')}</div>
        <label class="field"><span data-member-label>العضو</span>
          <select name="member" ${monthly ? 'disabled' : ''}><option value="0">— بدون عضو —</option>
          ${members.map((m) => `<option value="${m.id}" ${m.id === memberId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          </select></label>
        ${monthly ? `<label class="field"><span>عن شهر</span><input type="month" name="period" value="${pToIso(t.period)}"></label>` : ''}
        <label class="field"><span>المبلغ (${esc(M.st.currency)}) *</span>
          <input name="amount" inputmode="numeric" value="${t ? t.amount : ''}"></label>
        <label class="field"><span>التاريخ</span><input type="date" name="date" value="${dayToIso(t ? t.epochDay : todayDay())}"></label>
        <label class="field" data-show="category"><span data-cat-label>البند</span>
          <input name="category" list="cats" value="${esc(t ? t.category : '')}">
          <datalist id="cats">${usedCats(M).map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <label class="field"><span>ملاحظة</span><input name="note" value="${esc(t ? t.note : '')}"></label>
        <div class="err" data-err></div>
        <button class="btn block">حفظ</button>
      </form>`,
      after() {
        const form = $('[data-form="txn"]');
        const upd = () => {
          const ty = form.type.value;
          const noMember = form.member.value === '0';
          form.querySelector('[data-show="category"]').classList.toggle('hidden', !(ty === 'EXPENSE' || (ty === 'DONATION' && noMember)));
          form.querySelector('[data-cat-label]').textContent = ty === 'EXPENSE' ? 'البند' : 'اسم المتبرع / الجهة';
          form.querySelector('[data-member-label]').textContent =
            ty === 'CONTRIBUTION' ? 'العضو' : ty === 'DONATION' ? 'العضو المتبرع (اختياري)' : 'لصالح عضو (اختياري)';
        };
        form.addEventListener('change', upd);
        upd();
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
  if (m.active && feeAt(m, curPeriod()) > 0) {
    badge = st.arrears ? `<span class="badge expense">عليه ${esc(money(st.arrears))}</span>` : '<span class="badge income">منتظم</span>';
  }
  const fee = feeAt(m, curPeriod());
  return `<a class="item${m.active ? '' : ' dim'}" href="#/member/${m.id}">${avatar(m.name)}<div class="grow">
    <div class="title">${esc(m.name)}${m.active ? '' : ' (موقوف)'}</div>
    <div class="sub">${fee > 0 ? esc(money(fee)) + ' / شهر • ' : ''}دفع ${esc(money(st.total))}</div>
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
  line('app v13 • ' + navigator.userAgent);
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

/** A WhatsApp number from what was typed: 8 local digits get Mauritania's 222. '' if none. */
function waPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 8) d = '222' + d;
  return d.length >= 10 ? d : '';
}

/** Opens WhatsApp on the member's number, or the share sheet when there is none. */
function sendTo(phone, text) {
  const ph = waPhone(phone);
  if (!ph) return shareText(text);
  const url = 'https://wa.me/' + ph + '?text=' + encodeURIComponent(text);
  const w = window.open(url, '_blank');
  if (!w) location.href = url;
}

function monthsText(list) {
  if (list.length <= 6) return list.map(fmtP).join('، ');
  return 'من ' + fmtP(list[0]) + ' إلى ' + fmtP(list[list.length - 1]) + ' (' + list.length + ' شهراً)';
}

function remindText(M, m) {
  const st = M.stats(m);
  // the current month too, when it is not paid yet
  const cur = curPeriod();
  const left = Math.max(0, M.due(m, cur) - M.paidFor(m.id, cur));
  const months = left > 0 ? st.unpaid.concat([cur]) : st.unpaid;
  return 'السلام عليكم ' + m.name + '\nتذكير ودي من ' + M.st.fundName + ':\n' +
    'الاشتراكات غير المسددة: ' + monthsText(months) + '\nالمجموع: ' + money(st.arrears + left) + '\nجزاكم الله خيرا';
}

function receiptText(M, m, amount, parts, epochDay) {
  const st = M.stats(m);
  return [
    '🧾 وصل استلام — ' + M.st.fundName,
    'الاسم: ' + m.name,
    'المبلغ: ' + money(amount),
    'عن: ' + parts.map((x) => fmtP(x.p) + (x.full ? '' : ' (جزئي ' + money(x.amount) + ')')).join('، '),
    'التاريخ: ' + fmtDate(epochDay),
    st.arrears ? 'المتبقي عليه: ' + money(st.arrears) : 'لا متأخرات عليه ✓',
    'جزاكم الله خيرا',
  ].join('\n');
}

function unpaidListText(M, p) {
  const mo = M.month(p);
  const lines = ['📋 اشتراكات ' + fmtP(p) + ' — ' + M.st.fundName,
    'دفع ' + mo.paidCount + ' من ' + mo.rows.length + ' • المحصّل ' + money(mo.collected) + ' من ' + money(mo.expected)];
  if (mo.unpaid.length) {
    lines.push('', 'لم يكملوا الدفع بعد:');
    mo.unpaid.forEach((x, i) => lines.push((i + 1) + '. ' + x.m.name + ' — ' + money(x.due - x.paid)));
  } else lines.push('', 'الجميع دفع ✓ جزاكم الله خيرا');
  return lines.join('\n');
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
  remind(el) {
    const M = model();
    const m = M.member(Number(el.dataset.id));
    if (m) sendTo(m.phone, remindText(M, m));
  },
  'share-month'(el) { shareText(unpaidListText(model(), Number(el.dataset.p))); },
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
    const feeText = form.fee.value.trim();
    const fee = feeText ? toAmount(feeText) : null;
    if (!name) return err('الاسم مطلوب');
    if (fee !== null && !(fee >= 0)) return err('مبلغ الاشتراك غير صحيح');
    if (M.members.some((m) => m.name === name && m.id !== id)) return err('يوجد عضو بنفس الاسم');
    if (id) {
      const m = M.member(id);
      let fees = m.fees && m.fees.length ? m.fees : [[0, m.monthlyFee]];
      if (fee !== null) {
        const from = isoToP(form.feeFrom.value);
        if (!from) return err('اختر الشهر الذي يبدأ فيه المبلغ الجديد');
        if (from < M.start(m)) return err('الشهر قبل انتساب العضو');
        fees = setFeeFrom(m, from, fee);
      }
      const data = Object.assign({}, m, {
        name, phone: form.phone.value.trim(), notes: form.notes.value.trim(), active: form.active.checked,
        fees, monthlyFee: feeAt({ fees }, curPeriod()),
      });
      write({ op: 'member', data });
      ACTIONS.back();
      toast('حُفظت بيانات ' + name + ' ✓');
      return;
    }
    if (!(fee > 0)) return err('أدخل مبلغ الاشتراك الشهري');
    const joined = isoToP(form.joined.value) || curPeriod();
    const mid = tempId();
    hold();
    const ops = [];
    ops.push(write({ op: 'member', data: {
      id: mid, name, phone: form.phone.value.trim(), monthlyFee: fee, fees: [[0, fee]], active: true,
      joinedEpochDay: Math.round(Date.UTC(Math.floor(joined / 100), (joined % 100) - 1, 1) / DAY), notes: form.notes.value.trim(),
    } }));
    if (form.exempt && form.exempt.checked) {
      M.fyMonths(M.fyOf(joined)).filter((p) => p < joined).forEach((p) => {
        ops.push(write({ op: 'txn', data: { id: tempId(), type: 'EXEMPTION', amount: 0, epochDay: todayDay(), memberId: mid, period: p, category: '', note: 'قبل الانتساب' } }));
      });
    }
    go('#/member/' + mid);
    savedToast('أُضيف ' + name + ' ✓', ops, [], '#/members');
  },
  pay(form, err) {
    const M = model();
    const m = M.member(Number(form.dataset.id));
    const amount = toAmount(form.amount.value);
    const from = isoToP(form.from.value);
    const epochDay = isoToDay(form.date.value);
    if (!m) return err('العضو غير موجود');
    if (!(amount > 0)) return err('أدخل مبلغاً صحيحاً');
    if (!from) return err('اختر الشهر');
    if (epochDay === null) return err('اختر التاريخ');
    const parts = M.spread(m, amount, from).map(([p, x]) => ({ p, amount: x, full: x + M.paidFor(m.id, p) >= feeAt(m, p) }));
    const note = form.note.value.trim();
    hold();
    const ops = parts.map((x) => write({ op: 'txn', data: {
      id: tempId(), type: 'CONTRIBUTION', amount: x.amount, epochDay, memberId: m.id, period: x.p, category: '', note,
    } }));
    go('#/member/' + m.id);
    savedToast('حُفظت دفعة ' + money(amount) + ' ✓', ops, [{ label: 'إرسال وصل', keep: true, run: () => {
      const M2 = model();
      sendTo(m.phone, receiptText(M2, M2.member(m.id) || m, amount, parts, epochDay));
    } }]);
  },
  txn(form, err) {
    const M = model();
    const id = Number(form.dataset.id);
    const t = id ? M.txns.find((x) => x.id === id) : null;
    const type = form.type.value;
    const memberId = type === 'CONTRIBUTION' ? t.memberId : Number(form.member.value) || null;
    const amount = toAmount(form.amount.value);
    const epochDay = isoToDay(form.date.value);
    const period = type === 'CONTRIBUTION' ? isoToP(form.period.value) : null;
    if (!(amount > 0)) return err('أدخل مبلغاً صحيحاً');
    if (type === 'CONTRIBUTION' && !period) return err('اختر الشهر');
    if (epochDay === null) return err('اختر التاريخ');
    const withCat = type === 'EXPENSE' || (type === 'DONATION' && !memberId);
    if (!id) hold();
    const op = write({ op: 'txn', data: {
      id: id || tempId(), type, amount, epochDay, memberId, period,
      category: withCat ? form.category.value.trim() : '', note: form.note.value.trim(),
    } });
    ACTIONS.back();
    if (id) toast('حُفظ التعديل ✓');
    else savedToast('حُفظ ' + TYPES[type] + ' ' + money(amount) + ' ✓', [op]);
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
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') sync();
  else if (S.outbox.length) { holdUntil = 0; hideToast(); sync(); } // leaving the app: send now, no undo
});
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, POLL_MS);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
render();
sync();
