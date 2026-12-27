'use strict';
/*
 * صندوق أهل ميلود — نسخة الويب (للآيفون وأي متصفح).
 * The data lives in the fund's Google Sheet; this page keeps a copy in the browser,
 * queues changes while offline and syncs with the same Apps Script web app as the Android app.
 */

const APP_VERSION = 'v21';
const LS_KEY = 'miloud-pwa-v1';
const TYPES = { CONTRIBUTION: 'اشتراك', DONATION: 'تبرع', EXPENSE: 'مصروف', EXEMPTION: 'إعفاء' };
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const EXPENSE_CATS = ['مساعدة اجتماعية', 'علاج', 'مناسبة', 'تعليم', 'مصاريف إدارية', 'أخرى'];
const POLL_MS = 45000;

/* ------------------------------------------------------------ storage */

function defaults() {
  return { url: '', key: '', hash: '', data: null, outbox: [], lastSync: 0, warnings: [], by: '' };
}
let S = (() => {
  try {
    return Object.assign(defaults(), JSON.parse(localStorage.getItem(LS_KEY) || '{}'));
  } catch (e) {
    return defaults();
  }
})();
let saveFailed = false;
/** Keeps the copy on this phone. A full or blocked storage must not break the screen: warn once and go on. */
function save() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(S));
    saveFailed = false;
  } catch (e) {
    if (!saveFailed) setTimeout(() => toast('ذاكرة المتصفح ممتلئة أو محجوبة: لا تغلق التطبيق قبل اكتمال المزامنة', [], 8000), 0);
    saveFailed = true;
  }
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
// the fund's fiscal year starts in March since March 2024; before that it started in May
// the fund's old sheets were imported on 13 December 2026: up to this id, the order of ids says nothing
const IMPORT_LAST_ID = 1718;
const IMPORT_DAY = Math.round(Date.UTC(2026, 11, 13) / 86400000);
const FY_SWITCH = 202403;
const OLD_FY_START = 5;
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
/** «الجمعة 11 ديسمبر 2026» */
function longDate(ed) {
  const d = new Date(ed * DAY);
  return WEEKDAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}
const firstDay = (p) => Math.round(Date.UTC(Math.floor(p / 100), (p % 100) - 1, 1) / DAY);
const nextP = (p) => (p % 100 === 12 ? (Math.floor(p / 100) + 1) * 100 + 1 : p + 1);
const prevP = (p) => (p % 100 === 1 ? (Math.floor(p / 100) - 1) * 100 + 12 : p - 1);
const fmtP = (p) => MONTHS[(p % 100) - 1] + ' ' + Math.floor(p / 100);
const pToIso = (p) => Math.floor(p / 100) + '-' + pad(p % 100);
function isoToP(s) {
  const m = /^(\d{4})-(\d{2})/.exec(s || '');
  return m ? +m[1] * 100 + +m[2] : null;
}
/** The Arabic keyboard types ٠١٢٣ (or ۰۱۲۳): turn them into 0123. */
const latin = (s) => String(s === null || s === undefined ? '' : s)
  .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660))
  .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x6F0));
const toAmount = (s) => {
  let t = latin(s).replace(/[\s,\u00A0\u202F\u066C\u060C]/g, '').replace(/\u066B/g, '.');
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); // «1.500» is one thousand five hundred
  const v = t ? Number(t) : NaN;
  return Number.isFinite(v) ? Math.round(v) : NaN;
};
/** For searching names: «احمد» finds «أحمد», «فاطمه» finds «فاطمة». */
const plain = (s) => latin(s).toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
/* An expense has one text in the manager's file: «البند — لصالح فلان». */
const FOR_SEP = ' — لصالح ';
function splitFor(text) {
  const s = String(text || '');
  const i = s.indexOf(FOR_SEP);
  if (i >= 0) return [s.slice(0, i), s.slice(i + FOR_SEP.length)];
  if (s.startsWith('لصالح ')) return ['', s.slice(6)];
  return [s, ''];
}
function joinFor(item, who) {
  item = String(item || '').replace(/\s+/g, ' ').trim();
  who = String(who || '').replace(/\s+/g, ' ').trim();
  if (!who) return item;
  return item ? item + FOR_SEP + who : 'لصالح ' + who;
}
const isIncome = (t) => t.type === 'CONTRIBUTION' || t.type === 'DONATION';
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2);
}
const ID_MAP = {};
const realId = (id) => (ID_MAP[id] !== undefined ? ID_MAP[id] : id);
/** Order of recording: the sheet's ids grow; ids given on this phone are negative until sent, so they are the newest. */
const recOrder = (id) => (id < 0 ? 1e15 - id : id);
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
  const txns = d.transactions.slice().sort((a, b) => (b.epochDay - a.epochDay) || (recOrder(b.id) - recOrder(a.id)));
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
    member: (id) => members.find((m) => m.id === id) || members.find((m) => m.id === realId(id)),
    paidFor: (id, p) => paid.get(id + ':' + p) || 0,
    isExempt: (id, p) => exempt.has(id + ':' + p),
    fee: feeAt,
  };

  // fiscal years: "26-27" runs from March 2026 to February 2027. Before March 2024 the fund's
  // years started in May ("2022-2023" = May 2022 – April 2023), so "23-24" ends in February 2024.
  const fyFirst = (y) => (y * 100 + fyStart >= FY_SWITCH ? y * 100 + fyStart : y * 100 + OLD_FY_START);
  M.fyOf = (p) => { const y = Math.floor(p / 100); return p >= fyFirst(y) ? y : y - 1; };
  M.fyMonths = (y) => { const out = []; for (let p = fyFirst(y), end = fyFirst(y + 1); p < end; p = nextP(p)) out.push(p); return out; };
  M.fyLabel = (y) => pad(y % 100) + '-' + pad((y + 1) % 100);
  M.fyNow = M.fyOf(curPeriod());
  const dayOfP = firstDay;
  M.fyDays = (y) => [dayOfP(fyFirst(y)), dayOfP(fyFirst(y + 1))];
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
  // where a new payment starts: the oldest month still owed, else the month after the last one paid
  M.payFrom = (m) => {
    const owed = M.stats(m).unpaid;
    if (owed.length) return owed[0];
    const last = M.lastPaid(m);
    if (!last) return M.start(m);
    const p = M.need(m, last) > 0 ? last : nextP(last);
    return Math.max(p, M.start(m));
  };
  /** Spreads an amount over the months, oldest first: [[period, amount], …] */
  M.spread = (m, amount, from) => {
    const out = [];
    let left = amount;
    let p = from;
    for (let i = 0; left > 0 && i < 240; i++, p = nextP(p)) {
      if (M.isExempt(m.id, p)) continue;
      if (!(feeAt(m, p) > 0)) break;
      const need = M.need(m, p);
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
  // Like the manager's sheet, a year is settled as a whole: what was paid above a month's fee, or
  // for months not over yet, makes up for that year's short months, oldest first (600 in February
  // makes up for 400 in January). A month paid by itself is never listed as unpaid.
  const memo = new Map();
  M.stats = (m) => {
    if (memo.has(m)) return memo.get(m);
    const unpaid = [];
    const short = new Map();
    const settled = new Set();
    let arrears = 0;
    const end = prevP(curPeriod());
    const s0 = M.start(m);
    for (let y = M.fyOf(s0); s0 <= end && y <= M.fyOf(end); y++) {
      const months = M.fyMonths(y);
      let extra = 0;
      const gaps = [];
      months.forEach((p) => {
        const got = M.paidFor(m.id, p);
        const due = p < s0 || p > end ? 0 : M.due(m, p);
        extra += Math.max(0, got - due);
        if (got < due) gaps.push([p, due - got]);
      });
      gaps.forEach(([p, gap]) => {
        const x = Math.min(extra, gap);
        extra -= x;
        if (x < gap) { unpaid.push(p); short.set(p, gap - x); arrears += gap - x; } else settled.add(p);
      });
    }
    const payments = txns.filter((t) => t.memberId === m.id && isIncome(t));
    const r = { unpaid, short, settled, arrears, payments, total: payments.reduce((a, t) => a + t.amount, 0) };
    memo.set(m, r);
    return r;
  };
  /** What is still to pay for one month (0 when exempt, or made up for by other months of its year). */
  M.need = (m, p) => {
    if (M.isExempt(m.id, p)) return 0;
    const st = M.stats(m);
    if (st.settled.has(p)) return 0;
    return st.short.has(p) ? st.short.get(p) : Math.max(0, feeAt(m, p) - M.paidFor(m.id, p));
  };
  M.month = (p) => {
    const rows = members
      .map((m) => ({ m, paid: M.paidFor(m.id, p), due: M.due(m, p), exempt: M.isExempt(m.id, p) }))
      .filter((r) => r.due > 0 || r.paid > 0 || r.exempt)
      .map((r) => Object.assign(r, { settled: r.paid < r.due && M.stats(r.m).settled.has(p) }))
      .map((r) => Object.assign(r, { isPaid: r.exempt || r.settled || (r.due > 0 ? r.paid >= r.due : r.paid > 0) }))
      .sort((a, b) => (a.isPaid - b.isPaid) || a.m.name.localeCompare(b.m.name, 'ar'));
    return {
      p, rows,
      expected: rows.reduce((a, r) => a + r.due, 0),
      collected: rows.reduce((a, r) => a + r.paid, 0),
      // members exempt from this month neither paid nor were asked to
      count: rows.filter((r) => !r.exempt).length,
      paidCount: rows.filter((r) => r.isPaid && !r.exempt).length,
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
    const first = months[0], last = months[months.length - 1];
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
  // every contribution due since dues are counted (startPeriod) up to last month, and how much of it came in
  M.overall = (() => {
    const from = st.startPeriod, to = prevP(curPeriod());
    let expected = 0;
    members.forEach((m) => { for (let p = M.start(m); p <= to; p = nextP(p)) expected += M.due(m, p); });
    const collected = Math.max(0, expected - M.totalArrears);
    let pct = expected ? Math.round((collected * 100) / expected) : 0;
    if (collected < expected) pct = Math.min(pct, 99); // never «100%» while something is still owed
    return { from, to, expected, collected, pct };
  })();
  M.lateList = () => members.filter((m) => m.active).map((m) => ({ m, st: M.stats(m) })).filter((x) => x.st.arrears > 0)
    .sort((a, b) => b.st.arrears - a.st.arrears || a.m.name.localeCompare(b.m.name, 'ar'));

  /*
   * The latest payment of each member, newest first. A payment typed in the app has its real date.
   * One typed in the manager's file only says which month it is for, and the script dates it on the
   * 1st of that month; if it came after the first import, it was recorded no earlier than the
   * entries before it, so it is ranked by that and shown without a day.
   */
  M.lastPayers = () => {
    const today = todayDay();
    const all = txns.filter((t) => t.type === 'CONTRIBUTION' && t.amount > 0 && M.names.has(t.memberId));
    const rank = new Map();
    let newest = IMPORT_DAY;
    txns.slice().sort((a, b) => recOrder(a.id) - recOrder(b.id)).forEach((t) => {
      const fromFile = !!t.period && t.id > 0 && t.epochDay === dayOfP(t.period);
      const late = recOrder(t.id) > IMPORT_LAST_ID;
      if (late && !fromFile && t.epochDay <= today) newest = Math.max(newest, t.epochDay);
      rank.set(t, { day: Math.min(today, fromFile && late ? Math.max(newest, t.epochDay) : t.epochDay), dated: !fromFile });
    });
    const by = new Map();
    all.sort((a, b) => rank.get(b).day - rank.get(a).day || recOrder(b.id) - recOrder(a.id)).forEach((t) => {
      const k = rank.get(t);
      const g = by.get(t.memberId);
      if (!g) by.set(t.memberId, { m: M.member(t.memberId), day: k.day, dated: k.dated, epochDay: t.epochDay, amount: t.amount, periods: [t.period] });
      else if (g.day === k.day && g.dated === k.dated && g.epochDay !== undefined && (!k.dated || g.epochDay === t.epochDay)) { g.amount += t.amount; g.periods.push(t.period); }
    });
    return [...by.values()].map((g) => Object.assign(g, { periods: [...new Set(g.periods.filter(Boolean))].sort((a, b) => a - b) }));
  };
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
  const paid = mo.rows.filter((r) => r.isPaid && !r.exempt);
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
  // «السجل» in the sheet: who recorded it, from which app
  op.by = S.by || '';
  op.src = 'آيفون';
  applyLocal(op);
  S.outbox.push(op);
  save();
  scheduleSync();
  return op;
}

/** What a delete took away, so «تراجع» can put it back. */
const DELETED = new Map();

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
    else if (o.op === 'deleteTxn' && DELETED.has(o)) d.transactions.push(DELETED.get(o));
    else if (o.op === 'deleteMember' && DELETED.has(o)) d.members.push(DELETED.get(o));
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
    if (undo(ops)) { if (whereAfterUndo) goInstead(whereAfterUndo); else render(); toast('تم التراجع'); } else toast('أُرسلت إلى الجدول؛ احذفها من سجل العمليات');
  } }]);
  toast(msg, actions, HOLD_MS);
}

/* --------------------------------------------------------------- sync */

let syncing = false;
let linking = false; // the link form is testing a link that is not saved yet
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
      window.removeEventListener('error', onJsErr);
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

let syncJob = null;
/** One sync at a time: a second call waits for the one already running. */
function sync() {
  if (!S.url || linking) return Promise.resolve();
  if (!syncJob) syncJob = doSync().finally(() => { syncJob = null; });
  return syncJob;
}

/** The sheet gave real numbers to entries made here: use them in the copy on this phone at once. */
function adoptIds(idMap) {
  Object.assign(ID_MAP, idMap);
  if (!S.data) return;
  S.data.members.forEach((m) => { if (idMap[m.id]) m.id = idMap[m.id]; });
  S.data.transactions.forEach((t) => {
    if (idMap[t.id]) t.id = idMap[t.id];
    if (idMap[t.memberId]) t.memberId = idMap[t.memberId];
  });
}

async function doSync() {
  const mine = S; // «فك الربط» replaces S: an answer that arrives after it must not bring the data back
  syncing = true;
  status.state = 'syncing';
  updateStatus();
  const idMap = {};
  try {
    // 1) send the queued changes, a few per request
    let unconfirmed = [];
    while (S.outbox.length && Date.now() >= holdUntil) {
      const batch = [];
      for (const op of S.outbox) {
        if (payloadSize({ key: S.key, ops: batch.concat(op), noData: true }) > LINK_LIMIT) break;
        batch.push(op);
      }
      if (batch.length) {
        const r = await callSheet({ payload: JSON.stringify({ key: S.key, ops: batch, noData: true }) });
        if (S !== mine) return;
        Object.assign(idMap, r.idMap || {});
        adoptIds(r.idMap || {});
      } else {
        // too big for a link: send everything queued in one POST, so new ids
        // created in it are matched inside the same request
        batch.push(...S.outbox);
        await blindPost({ key: S.key, ops: batch, noData: true });
        if (S !== mine) return;
        // its answer cannot be read: keep the entries until the sheet answers the read below
        // (sending them twice is harmless, the script skips an opId it already has)
        unconfirmed = batch;
        break;
      }
      S.outbox = S.outbox.filter((o) => !batch.includes(o));
      S.outbox.forEach((o) => remap(o, idMap));
      save();
    }
    const h = location.hash;
    const nh = h.replace(/-\d{6,}/g, (x) => (idMap[x] !== undefined ? String(idMap[x]) : x));
    if (nh !== h) history.replaceState(history.state, '', nh);
    // 2) read the sheet
    const r = await callSheet({ payload: JSON.stringify({ key: S.key, hash: S.hash, ops: [] }) });
    if (S !== mine) return;
    S.outbox = S.outbox.filter((o) => !unconfirmed.includes(o));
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
    if (!r.unchanged || stale) renderSafe();
  } catch (e) {
    if (S !== mine) return;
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
/** Like go(), but «رجوع» will not come back to the form that was just saved. */
const goInstead = (h) => { if (location.hash === h) render(); else location.replace(h); };
const FORM_SCREENS = ['txn', 'member-edit', 'settings', 'pay'];

function renderSafe() {
  // Do not wipe a form the user is typing in.
  const screen = route().parts[0];
  if (screen === 'settings') refreshSettingsForm();
  // Nor redraw under someone who is searching; the new data shows at the next chance.
  const box = $('[data-search]');
  const searching = box && (document.activeElement === box || (screen === 'pay' && box.value.trim()));
  stale = searching || FORM_SCREENS.includes(screen);
  if (stale) updateStatus(); else render();
}
let stale = false;

/* Scroll: «رجوع» returns to where the list was, a refresh stays where it is, a new screen starts at the top. */
const SCROLLS = {};
let shown = null; // {n, path}: the history entry on the screen
let entryCount = Date.now();
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
function scrollFor() {
  const path = location.hash.split('?')[0];
  let n = history.state && history.state.n;
  const isNew = !n;
  if (isNew) { n = ++entryCount; history.replaceState({ n }, ''); }
  if (shown) SCROLLS[shown.n] = window.scrollY;
  const same = shown && shown.path === path && !FORM_SCREENS.includes(route().parts[0]);
  const y = shown && shown.n === n || isNew && same ? window.scrollY : isNew ? 0 : SCROLLS[n] || 0;
  shown = { n, path };
  return y;
}

/* ------------------------------------------------- settings form guard */

/** The settings the open settings form was filled from (null when it is not open). */
let SETTINGS_BASE = null;
const SETTINGS_KEYS = ['fundName', 'currency', 'defaultFee', 'startPeriod'];

function sameSettings(a, b) {
  return !!a && !!b && SETTINGS_KEYS.every((k) => String(a[k] === undefined || a[k] === null ? '' : a[k]) === String(b[k] === undefined || b[k] === null ? '' : b[k]));
}

/** What the form holds now, in the shape of stored settings. */
function settingsInForm(form) {
  const feeText = form.defaultFee.value.trim();
  return {
    fundName: form.fundName.value.trim(),
    currency: form.currency.value.trim(),
    defaultFee: feeText ? toAmount(feeText) : 0,
    startPeriod: isoToP(form.startPeriod.value),
  };
}

function fillSettingsForm(form, s) {
  form.fundName.value = s.fundName || '';
  form.currency.value = s.currency || '';
  form.defaultFee.value = s.defaultFee || '';
  form.startPeriod.value = pToIso(s.startPeriod);
  refreshPick(form.startPeriod);
  SETTINGS_BASE = Object.assign({}, s);
}

/**
 * The sheet's settings arrived while the settings screen is open: show them,
 * unless the user already started editing; then warn instead of wiping the edits.
 */
function refreshSettingsForm() {
  const M = model();
  const form = $('[data-form="settings"]');
  if (!form) { if (M) render(); return; } // first download: the screen had no settings yet
  if (!M || sameSettings(M.st, SETTINGS_BASE)) return;
  const box = form.querySelector('[data-err]');
  if (sameSettings(settingsInForm(form), SETTINGS_BASE)) {
    fillSettingsForm(form, M.st);
    if (box) box.innerHTML = '<span class="ok">حُدّثت الحقول بإعدادات الجدول ✓</span>';
  } else if (box) {
    box.textContent = 'تغيّرت الإعدادات في الجدول بعد فتح هذه الشاشة. لن يُحفظ شيء قبل أن تراجع القيم الجديدة.';
  }
}

let renderedDay = 0;
function render() {
  const scrollY = scrollFor();
  stale = false;
  renderedDay = todayDay();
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
  document.querySelectorAll('input[name="amount"]').forEach(amountHint);
  window.scrollTo(0, scrollY);
}

/* ------------------------------------------------------------ screens */

function txnRow(M, t) {
  const who = t.memberId !== null && t.memberId !== undefined ? (M.names.get(t.memberId) || 'عضو محذوف') : null;
  let title = TYPES[t.type] + ' — ';
  const sub = [fmtDate(t.epochDay)];
  if (t.type === 'CONTRIBUTION' || t.type === 'EXEMPTION') title += who || '';
  else if (t.type === 'DONATION') title += t.category || who || 'متبرع';
  else {
    // the icon already says it is an expense: the line shows what it was for
    const [item, forWhom] = splitFor(t.category);
    title = item || (forWhom ? 'لصالح ' + forWhom : who ? 'لصالح ' + who : 'مصروف');
    if (item && (forWhom || who)) sub.push('لصالح ' + (forWhom || who));
  }
  if (t.period) sub.push('عن شهر ' + fmtP(t.period));
  if (t.note) sub.push(t.note);
  const amt = t.type === 'EXEMPTION' ? '<span class="muted">معفى</span>'
    : `<span class="amt ${isIncome(t) ? 'income' : 'expense'}"><bdi dir="ltr">${isIncome(t) ? '+' : '−'}${esc(fmtN(t.amount))}</bdi> ${esc(M.st.currency)}</span>`;
  const ic = t.type === 'EXPENSE' ? ICON.receipt : t.type === 'DONATION' ? ICON.gift : t.type === 'EXEMPTION' ? ICON.clock : ICON.coins;
  return `<a class="item" href="#/txn?id=${t.id}"><span class="ticon ${t.type.toLowerCase()}">${ic}</span><div class="grow"><div class="title">${esc(title)}</div>
    <div class="sub">${esc(sub.join(' • '))}</div></div>${amt}</a>`;
}

function logWhen(e) {
  if (!e.at) return '';
  const d = new Date(e.at);
  return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function logWho(e) {
  return (e.by || 'بدون اسم') + ' — ' + (e.src || '');
}
function logRow(e, q) {
  const sub = [logWhen(e), logWho(e)];
  if (e.period) sub.push('عن ' + fmtP(e.period));
  const cls = /حذف/.test(e.action) ? 'expense' : /تعديل/.test(e.action) ? 'warn' : 'income';
  return `<div class="item"${q !== undefined ? ` data-q="${esc(q)}"` : ''}><div class="grow"><div class="title"><span class="${cls}">${esc(e.action)}</span> ${esc([e.type, e.member].filter(Boolean).join(' • '))}</div>
    <div class="sub wrap">${esc(sub.join(' • '))}</div>${e.text ? `<div class="sub wrap">${esc(e.text)}</div>` : ''}</div>
    ${e.amount && e.type !== 'عضو' ? `<bdi dir="ltr" class="amt">${esc(fmtN(e.amount))}</bdi>` : ''}</div>`;
}
/** Who recorded and changed one operation, from the sheet's log. */
function historyCard(t) {
  if (!t) return '';
  const all = ((S.data && S.data.log) || []).filter((e) => e.id === t.id && e.type !== 'عضو');
  if (!all.length) return '';
  return `<div class="card"><h2 style="margin-top:0">سجل هذه العملية</h2><div class="list">${all.map((e) => logRow(e)).join('')}</div></div>`;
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
    else if (fee > 0 && (paid >= fee || M.stats(m).settled.has(p))) { cls = 'ok'; note = '✓'; }
    else if (paid > 0) { cls = 'part'; note = money(paid).split(' ')[0]; }
    else if (p > cur) { cls = 'fut'; note = ''; }
    else if (p === cur && fee > 0) { cls = 'fut'; note = '⏳'; }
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
  M.txns.forEach((t) => {
    const c = t.type === 'EXPENSE' ? splitFor(t.category)[0] : '';
    if (c) n[c] = (n[c] || 0) + 1;
  });
  const seen = Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 40);
  return seen.concat(EXPENSE_CATS.filter((c) => !n[c]));
}

/** A date field that shows «الجمعة 11 ديسمبر 2026» (the phone's picker opens on tap), with «اليوم» and «أمس». */
function dateField(label, name, ed) {
  return `<label class="field"><span>${esc(label)}</span><span class="pickbox"><span class="pick-text">${esc(longDate(ed))}</span>
    <input type="date" name="${name}" value="${dayToIso(ed)}"></span></label>
    <div class="quick"><button type="button" class="chip" data-day="0" data-for="${name}">اليوم</button><button type="button" class="chip" data-day="1" data-for="${name}">أمس</button></div>`;
}
/** A month field that shows «ديسمبر 2026». */
function monthField(label, name, p) {
  return `<label class="field"><span>${esc(label)}</span><span class="pickbox"><span class="pick-text">${esc(fmtP(p))}</span>
    <input type="month" name="${name}" value="${pToIso(p)}"></span></label>`;
}
function refreshPick(input) {
  const box = input.closest('.pickbox');
  if (!box) return;
  const t = box.querySelector('.pick-text');
  if (input.type === 'date') { const d = isoToDay(input.value); t.textContent = d === null ? 'اختر التاريخ' : longDate(d); }
  else { const p = isoToP(input.value); t.textContent = p ? fmtP(p) : 'اختر الشهر'; }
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
      <div class="muted">${esc(fmtP(months[0]))} – ${esc(fmtP(months[months.length - 1]))}</div></div>
    ${next !== null ? `<a class="iconbtn" href="#/${screen}?y=${next}" aria-label="السنة التالية">${ICON.prev}</a>` : '<span class="iconbtn"></span>'}
  </div>`;
}

/** Twelve bars: how much of each month's contributions came in. */
function collectChart(M, y) {
  const cur = curPeriod();
  const cols = M.fyMonths(y).map((p) => {
    const mo = M.month(p);
    const pct = mo.expected ? Math.min(100, Math.round((mo.collected * 100) / mo.expected)) : (mo.collected ? 100 : 0);
    const cls = (p > cur ? ' fut' : pct >= 100 ? ' full' : pct < 50 ? ' low' : '') + (p === cur ? ' now' : '');
    return `<a class="bcol${cls}" href="#/month?p=${p}" aria-label="${esc(fmtP(p))}: ${pct}%">
      <span class="bval">${p > cur && !mo.collected ? '' : pct + '%'}</span>
      <span class="bbar"><span style="height:${Math.max(pct, 2)}%"></span></span>
      <span class="blab">${esc(MONTHS[(p % 100) - 1])}</span></a>`;
  }).join('');
  return `<div class="card"><div class="row-between"><b>تحصيل الاشتراكات</b><span class="muted">المحصّل من المستحق لكل شهر</span></div>
    <div class="bchart">${cols}</div></div>`;
}

/** 300 → «300», 1500 → «1.5k», 21600 → «22k» */
const shortN = (v) => (v < 1000 ? String(v) : (v < 10000 ? String(Math.round(v / 100) / 10) : fmtN(Math.round(v / 1000))) + 'k');

/** Twelve bars: the expenses of each month of the year. */
function expenseChart(M, y, list) {
  const sums = M.fyMonths(y).map((p) => [p, list.filter((t) => periodOfDay(t.epochDay) === p).reduce((a, t) => a + t.amount, 0)]);
  const max = Math.max(1, ...sums.map((x) => x[1]));
  return `<div class="card"><b>المصاريف حسب الشهر</b><div class="bchart exp">${sums.map(([p, v]) => `<div class="bcol${p === curPeriod() ? ' now' : ''}">
      <span class="bval">${v ? esc(shortN(v)) : ''}</span>
      <span class="bbar"><span style="height:${v ? Math.max(4, Math.round((v * 100) / max)) : 0}%"></span></span>
      <span class="blab">${esc(MONTHS[(p % 100) - 1])}</span></div>`).join('')}</div></div>`;
}

/** A list grouped by month, newest first, with each month's total. */
function byMonthList(M, list, empty) {
  if (!list.length) return `<div class="list"><div class="item muted">${esc(empty)}</div></div>`;
  const groups = [];
  list.forEach((t) => {
    const p = periodOfDay(t.epochDay);
    if (!groups.length || groups[groups.length - 1].p !== p) groups.push({ p, items: [] });
    groups[groups.length - 1].items.push(t);
  });
  return `<div class="list">${groups.map((g) => `<div class="item group"><b class="grow">${esc(fmtP(g.p))}</b>
    <span class="muted">${esc(money(g.items.reduce((a, t) => a + t.amount, 0)))}</span></div>${g.items.map((t) => txnRow(M, t)).join('')}`).join('')}</div>`;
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

/** «اليوم»، «أمس»، or the date. */
function dayText(ed) {
  const ago = todayDay() - ed;
  return ago === 0 ? 'اليوم' : ago === 1 ? 'أمس' : fmtDate(ed);
}

function payerRow(M, g) {
  const n = g.periods.length;
  const joined = n > 1 && g.periods.every((p, i) => !i || p === nextP(g.periods[i - 1]));
  const what = !n ? '' : n === 1 ? 'عن ' + fmtP(g.periods[0])
    : joined ? 'عن ' + (Math.floor(g.periods[0] / 100) === Math.floor(g.periods[n - 1] / 100) ? MONTHS[(g.periods[0] % 100) - 1] : fmtP(g.periods[0])) + ' – ' + fmtP(g.periods[n - 1]) : 'عن ' + monthsCount(n, true);
  const sub = [g.dated ? dayText(g.epochDay) : '', what].filter(Boolean).join(' • ');
  return `<a class="item" href="#/member/${g.m.id}">${avatar(g.m.name)}<div class="grow"><div class="title">${esc(g.m.name)}</div>
    <div class="sub wrap">${esc(sub)}</div></div><span class="amt income"><bdi dir="ltr">+${esc(fmtN(g.amount))}</bdi> ${esc(M.st.currency)}</span></a>`;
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
    const O = M.overall;
    const late = isNow ? M.lateList() : [];
    const payers = isNow ? M.lastPayers().slice(0, 6) : [];
    const mo = isNow ? M.month(curPeriod()) : null;
    // contributions and exemptions stay on the members' pages: only expenses and donations here
    const recent = Y.list.filter((t) => t.type === 'EXPENSE' || t.type === 'DONATION').slice(0, 6);
    return {
      title: M.st.fundName,
      actions: `<button class="iconbtn" data-act="sync" aria-label="مزامنة">${ICON.sync}</button>
        <button class="iconbtn" data-act="share" aria-label="مشاركة التقرير">${ICON.share}</button>
        <a class="iconbtn" href="#/settings" aria-label="الإعدادات">${ICON.gear}</a>`,
      fab: isNow ? `<a class="fab" href="#/pay">${ICON.plus} استلام اشتراك</a>` : '',
      body: `${installHint()}
        ${S.url && !S.by ? `<a class="card notice" href="#/settings">✍️ اكتب اسمك في الإعدادات ليظهر مع العمليات التي تسجّلها في «السجل»</a>` : ''}
        ${yearSwitch(M, y, 'home')}
        <div class="hero">
          <div class="hero-label">${isNow ? 'الرصيد الحالي' : 'رصيد نهاية السنة'}</div>
          <div class="hero-big">${esc(money(Y.closing))}</div>
          <div class="hero-sub">رصيد بداية السنة: ${esc(money(Y.opening))}</div>
          ${isNow && Y.ahead ? `<div class="hero-sub">+ ${esc(money(Y.ahead))} دفعات مسبقة لأشهر السنة القادمة</div>` : ''}
          <div class="hero-status" data-status data-act="go" data-to="#/settings"></div>
        </div>
        <div class="stats">
          ${statCard('الاشتراكات', Y.contrib, 'income', ICON.coins, '#/payers')}
          ${statCard('المصاريف', Y.expenses, 'expense', ICON.receipt, '#/expenses?y=' + y)}
          ${statCard('إجمالي المستحقات', Y.arrears + Y.before, Y.arrears + Y.before ? 'warn' : 'income', ICON.clock, '', Y.before ? 'السنة ' + money(Y.arrears) + ' + السابقة ' + money(Y.before) : (isNow ? 'حتى نهاية الشهر الماضي' : ''))}
          ${statCard('التبرعات', Y.donations, 'income', ICON.gift, '#/expenses?y=' + y)}
        </div>
        ${payers.length ? `<h2>آخر الدافعين <a class="link" href="#/payers">الكل ←</a></h2>
          <div class="list" data-payers>${payers.map((g) => payerRow(M, g)).join('')}</div>` : ''}
        ${mo && mo.expected ? `<a class="card month-card" href="#/month">
          <div class="row-between"><b>اشتراكات ${esc(fmtP(mo.p))}</b><span class="pill">دفع ${mo.paidCount} من ${mo.count}</span></div>
          <div class="progress"><div style="width:${Math.min(100, Math.round((mo.collected * 100) / mo.expected))}%"></div></div>
          <div class="muted">المحصّل ${esc(money(mo.collected))} من ${esc(money(mo.expected))}</div>
        </a>` : ''}
        ${collectChart(M, y)}
        ${isNow && O.expected ? `<a class="card month-card" href="#/month">
          <div class="row-between"><b>إجمالي الاشتراكات منذ ${esc(fmtP(O.from))}</b><span class="pill">${O.pct}%</span></div>
          <div class="progress"><div style="width:${O.pct}%"></div></div>
          <div class="muted">المحصّل ${esc(money(O.collected))} من ${esc(money(O.expected))} • حتى نهاية ${esc(fmtP(O.to))}</div>
        </a>` : ''}
        ${late.length ? `<h2>عليهم متأخرات <span class="count">${late.length}</span></h2><div class="list">
          ${late.slice(0, 8).map((x) => `<div class="item">${avatar(x.m.name)}<a class="grow" href="#/member/${x.m.id}"><div class="title">${esc(x.m.name)}</div>
            <div class="sub"><b class="warn">${esc(money(x.st.arrears))}</b> • ${esc(monthsCount(x.st.unpaid.length))}</div></a>
            <button class="iconbtn soft" data-act="remind" data-id="${x.m.id}" aria-label="تذكير">${ICON.chat}</button>
            <a class="btn small light" href="#/pay?member=${x.m.id}">تسجيل</a></div>`).join('')}
          ${late.length > 8 ? `<a class="item more" href="#/members?f=late">عرض الكل (${late.length}) ←</a>` : ''}
        </div>` : ''}
        ${recent.length ? `<h2>آخر المصاريف والتبرعات <a class="link" href="#/expenses?y=${y}">الكل ←</a></h2><div class="list">${recent.map((t) => txnRow(M, t)).join('')}</div>` : ''}`,
    };
  },

  payers(M) {
    const list = M.lastPayers();
    return {
      title: 'آخر الدافعين',
      back: true,
      actions: `<a class="iconbtn" href="#/txns?f=CONTRIBUTION" aria-label="كل الاشتراكات">${ICON.search}</a>`,
      fab: `<a class="fab" href="#/pay">${ICON.plus} استلام اشتراك</a>`,
      body: `<div class="muted" style="margin:0 4px 10px">آخر دفعة لكل عضو، الأحدث أولاً. ما كُتب في ملف المسيّر مباشرة يظهر بشهره دون يوم الدفع.</div>
        <div class="list">${list.map((g) => payerRow(M, g)).join('') || '<div class="item muted">لا توجد دفعات بعد</div>'}</div>`,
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
        ${ex.length ? expenseChart(M, y, ex) : ''}
        <h2>المصاريف <span class="count">${ex.length}</span></h2>
        ${byMonthList(M, ex, 'لا توجد مصاريف في هذه السنة')}
        <h2>التبرعات <span class="count">${dn.length}</span> <a class="link" href="#/txn?type=DONATION">＋ تبرع</a></h2>
        ${byMonthList(M, dn, 'لا توجد تبرعات في هذه السنة')}`,
    };
  },

  pay(M, r) {
    const active = M.members.filter((m) => m.active);
    const mid = Number(r.q.get('member') || 0);
    const m = mid ? M.member(mid) : null;
    if (!m) {
      return {
        title: 'استلام اشتراك',
        back: true,
        body: `<input class="search" type="search" placeholder="ابحث عن العضو" data-search>
          <div style="height:10px"></div>
          <div class="list" data-members>${active.map((x) => payPick(M, x)).join('')}</div>`,
        after() {
          const input = $('[data-search]');
          input.addEventListener('input', () => {
            const v = input.value.trim();
            $('[data-members]').innerHTML = active.filter((x) => plain(x.name).includes(plain(v))).map((x) => payPick(M, x)).join('') || '<div class="item muted">لا يوجد عضو بهذا الاسم</div>';
          });
        },
      };
    }
    const st = M.stats(m);
    const from = Number(r.q.get('from')) || M.payFrom(m);
    const last = M.lastPaid(m);
    const owedToNow = st.unpaid.reduce((a, p) => a + (p >= from ? st.short.get(p) : 0), 0);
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
            <input name="amount" inputmode="numeric" value="${owedToNow > 0 ? owedToNow : feeAt(m, from) || ''}" autocomplete="off"><span class="hint" data-amount-hint></span></label>
          <div class="quick">${owedToNow > 0 ? `<button type="button" class="chip" data-all="${owedToNow}">كل المستحق</button>` : ''}${[1, 2, 3, 6, 12].map((n) => `<button type="button" class="chip" data-months="${n}">${n === 1 ? 'شهر' : monthsCount(n)}</button>`).join('')}</div>
          ${monthField('يُحسب ابتداءً من شهر', 'from', from)}
          ${dateField('تاريخ الدفع', 'date', todayDay())}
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
          box.innerHTML = `<div class="spread-title">يوزَّع على ${monthsCount(parts.length, true)}${ahead ? ' (منها ' + ahead + ' مقدماً)' : ''}:</div>
            ${parts.map(([p, x]) => {
              const full = x >= M.need(m, p);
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
            const need = M.need(m, p);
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
    const list = (v) => rows.filter(pick).filter((x) => !v || plain(x.m.name).includes(plain(v)) || (x.m.phone || '').includes(latin(v)))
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
          history.replaceState(history.state, '', '#/members' + (qs.toString() ? '?' + qs : ''));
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
      fab: m.active ? `<a class="fab" href="#/pay?member=${m.id}">${ICON.plus} استلام اشتراك</a>` : '',
      body: `<div class="card profile">
          ${avatar(m.name, true)}
          <div class="grow">
            <div class="title">${esc(m.name)} ${m.active ? '' : '<span class="badge muted">موقوف</span>'}</div>
            <div class="muted">منتسب منذ ${esc(fmtP(periodOfDay(m.joinedEpochDay)))}</div>
            ${m.phone ? `<a class="income" href="tel:${esc(m.phone)}">${ICON.phone} ${esc(m.phone)}</a>` : '<a class="muted" href="#/member-edit?id=' + m.id + '">＋ أضف رقم الهاتف</a>'}
          </div>
        </div>
        <div class="actions-row">
          ${m.active && st.unpaid.length ? `<button class="btn light" data-act="remind" data-id="${m.id}">${ICON.chat} تذكير</button>` : ''}
          <button class="btn light" data-act="statement" data-id="${m.id}" data-y="${gy}">${ICON.receipt} كشف حساب</button>
          ${m.phone ? `<a class="btn light" href="tel:${esc(m.phone)}">${ICON.phone} اتصال</a>` : ''}
        </div>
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
            ${monthField('ابتداءً من شهر', 'feeFrom', cur)}
            <div class="muted">الأشهر التي قبله تبقى بالمبلغ القديم.</div>
          </div>`
        : `<label class="field"><span>الاشتراك الشهري *</span><input name="fee" inputmode="numeric" value="${feeNow > 0 ? feeNow : ''}"></label>
          ${monthField('شهر الانتساب', 'joined', cur)}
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
            ? 'إعفاء الأشهر التي سبقت انتسابه في السنة المالية ' + M.fyLabel(M.fyOf(j)) + ' (' + monthsCount(months.length) + ': ' + fmtP(months[0]) + (months.length > 1 ? ' – ' + fmtP(months[months.length - 1]) : '') + ')'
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
      fab: `<a class="fab" href="#/pay">${ICON.plus} استلام اشتراك</a>`,
      body: `<div class="card">
          <div class="period"><a class="iconbtn" href="#/month?p=${prevP(p)}" aria-label="الشهر السابق">${ICON.next}</a>
            <div class="center"><b>${esc(fmtP(p))}</b><div class="muted">السنة المالية ${esc(M.fyLabel(M.fyOf(p)))}</div></div>
            <a class="iconbtn" href="#/month?p=${nextP(p)}" aria-label="الشهر التالي">${ICON.prev}</a></div>
          <div class="progress"><div style="width:${pct}%"></div></div>
          <div class="row-between"><span>المحصّل ${esc(money(mo.collected))}</span><span class="muted">من ${esc(money(mo.expected))}</span></div>
          <div class="muted">دفع ${mo.paidCount} من ${mo.count} • المتبقي ${mo.unpaid.length}</div>
        </div>
        <div class="list">${mo.rows.map((row) => `<div class="item">${avatar(row.m.name)}
          <a class="grow" href="#/member/${row.m.id}"><div class="title">${esc(row.m.name)}</div>
            <div class="sub">${row.exempt ? 'معفى (قبل الانتساب)' : row.settled ? 'مسوّى بدفعات أشهر أخرى من السنة' : row.due > 0 ? 'مدفوع ' + esc(money(row.paid)) + ' من ' + esc(money(row.due)) : 'مدفوع ' + esc(money(row.paid))}</div></a>
          ${row.isPaid ? `<span class="tick">${ICON.check}</span>` : `<button class="iconbtn soft" data-act="remind" data-id="${row.m.id}" aria-label="تذكير">${ICON.chat}</button><a class="btn small" href="#/pay?member=${row.m.id}&from=${p}">تسجيل</a>`}
        </div>`).join('') || '<div class="item muted">لا يوجد أعضاء مطالَبون باشتراك في هذا الشهر</div>'}</div>`,
    };
  },

  txns(M, r) {
    const f = r.q.get('f') || '';
    const q = r.q.get('q') || '';
    const hay = (t) => [M.names.get(t.memberId) || '', t.category || '', t.note || '', String(t.amount), t.period ? fmtP(t.period) : ''].join(' ');
    const list = M.txns.filter((t) => (!f || t.type === f) && (!q || plain(hay(t)).includes(plain(q))));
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
    // new entries from here are expenses and donations; payments go through «استلام اشتراك»
    const type = t ? t.type : (r.q.get('type') === 'DONATION' ? 'DONATION' : 'EXPENSE');
    if (t && t.type === 'EXEMPTION') {
      return {
        title: 'إعفاء',
        back: true,
        actions: `<button class="iconbtn" data-act="delete-txn" data-id="${t.id}" aria-label="حذف">${ICON.trash}</button>`,
        body: `<div class="card"><b>${esc(M.names.get(t.memberId) || '')}</b><div>معفى من اشتراك ${esc(fmtP(t.period))}</div>
          <div class="muted">الإعفاء يكون فقط للأشهر التي سبقت الانتساب. يمكنك حذفه من الزر أعلاه.</div></div>
          ${historyCard(t)}`,
      };
    }
    const types = t ? [type] : ['EXPENSE', 'DONATION'];
    const monthly = type === 'CONTRIBUTION';
    const [item, forWhom] = t && t.type === 'EXPENSE' ? splitFor(t.category) : ['', ''];
    // older entries named a member instead of a text
    const who = t && t.memberId !== null && t.memberId !== undefined ? (M.names.get(t.memberId) || '') : '';
    const donor = t && t.type === 'DONATION' ? (t.category || who) : '';
    const cats = usedCats(M);
    return {
      title: t ? 'تعديل ' + TYPES[type] : TYPES[type] + ' جديد',
      back: true,
      actions: t ? `<button class="iconbtn" data-act="delete-txn" data-id="${t.id}" aria-label="حذف">${ICON.trash}</button>` : '',
      body: `<form class="card" data-form="txn" data-id="${t ? t.id : 0}">
        <div class="chips">${types.map((k) => `<label><input type="radio" name="type" value="${k}" ${k === type ? 'checked' : ''}>
          <span class="chip">${TYPES[k]}</span></label>`).join('')}</div>
        ${monthly ? `<div class="field"><span>العضو</span><div class="static">${esc(who)}</div></div>
          ${monthField('عن شهر', 'period', t.period)}` : ''}
        <label class="field"><span>المبلغ (${esc(M.st.currency)}) *</span>
          <input name="amount" inputmode="numeric" autocomplete="off" value="${t ? t.amount : ''}"><span class="hint" data-amount-hint></span></label>
        ${dateField('التاريخ', 'date', t ? t.epochDay : todayDay())}
        <div data-show="EXPENSE">
          <label class="field"><span>البند</span><input name="category" list="cats" autocomplete="off" value="${esc(item)}"></label>
          <datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
          <div class="quick">${cats.slice(0, 8).map((c) => `<button type="button" class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
          <label class="field"><span>لصالح</span><input name="forWhom" autocomplete="off" placeholder="اسم المستفيد أو الجهة (اختياري)" value="${esc(forWhom || (t && t.type === 'EXPENSE' ? who : ''))}"></label>
        </div>
        <div data-show="DONATION">
          <label class="field"><span>المتبرع</span><input name="donor" list="names" autocomplete="off" placeholder="اسم المتبرع أو الجهة" value="${esc(donor)}"></label>
          <datalist id="names">${M.members.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>
        </div>
        <label class="field"><span>ملاحظة</span><input name="note" value="${esc(t ? t.note : '')}"></label>
        <div class="err" data-err></div>
        <button class="btn block">حفظ</button>
      </form>
        ${historyCard(t)}`,
      after() {
        const form = $('[data-form="txn"]');
        const upd = () => {
          const ty = form.type.value;
          form.querySelectorAll('[data-show]').forEach((el) => el.classList.toggle('hidden', el.dataset.show !== ty));
        };
        form.addEventListener('change', upd);
        upd();
      },
    };
  },

  log(M) {
    const all = ((S.data && S.data.log) || []).slice(0, 300);
    let last = '';
    const rows = all.map((e) => {
      const d = e.at ? new Date(e.at) : null;
      const day = d ? d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) : '';
      const head = day !== last ? `<div class="item group" data-logday>${esc(day)}</div>` : '';
      last = day;
      return head + logRow(e, plain([e.by, e.src, e.action, e.type, e.member, e.text, e.amount, e.period ? fmtP(e.period) : ''].join(' ')));
    }).join('');
    return {
      title: 'سجل التغييرات',
      back: true,
      body: `${all.length ? `<input class="search" type="search" enterkeyhint="search" placeholder="بحث: اسم، عضو، مبلغ…" data-search data-logsearch>
        <p class="muted" style="margin:10px 4px">من سجّل أو عدّل أو حذف، ومتى ومن أين. الأصل في ورقة «السجل» بالجدول ولا يُعدَّل.</p>
        <div class="list">${rows}</div><div class="item muted hidden" data-none>لا نتائج</div>`
        : '<div class="card muted">لا شيء في السجل بعد. يبدأ التسجيل بعد تحديث السكربت في الجدول، ويظهر هنا بعد المزامنة.</div>'}`,
      after() {
        const input = $('[data-logsearch]');
        if (!input) return;
        input.addEventListener('input', () => {
          const q = plain(input.value.trim());
          let any = false;
          document.querySelectorAll('[data-q]').forEach((el) => {
            const hit = !q || el.dataset.q.includes(q);
            el.classList.toggle('hidden', !hit);
            any = any || hit;
          });
          document.querySelectorAll('[data-logday]').forEach((el) => el.classList.toggle('hidden', !!q));
          $('[data-none]').classList.toggle('hidden', any);
        });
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
        ${linked ? `<form class="card" data-form="by">
          <h2 style="margin-top:0">اسمك في السجل</h2>
          <p class="muted">يُكتب مع كل عملية تسجّلها من هذا الهاتف، في ورقة «السجل» بالجدول.</p>
          <label class="field"><span>الاسم</span><input name="by" value="${esc(S.by)}" maxlength="40" autocomplete="name" placeholder="مثلاً: سالم" required></label>
          <div class="err" data-err></div>
          <button class="btn block">حفظ الاسم</button>
          ${s ? `<a class="btn block outline" href="#/log">سجل التغييرات</a>` : ''}
        </form>` : ''}
        ${s ? `<form class="card" data-form="settings">
          <h2 style="margin-top:0">معلومات الصندوق</h2>
          <label class="field"><span>اسم الصندوق</span><input name="fundName" value="${esc(s.fundName)}" required></label>
          <label class="field"><span>العملة</span><input name="currency" value="${esc(s.currency)}" required></label>
          <label class="field"><span>الاشتراك الافتراضي للأعضاء الجدد</span><input name="defaultFee" inputmode="numeric" value="${s.defaultFee || ''}"></label>
          ${monthField('شهر بداية حساب المتأخرات', 'startPeriod', s.startPeriod)}
          <div class="err" data-err></div>
          <button class="btn block">حفظ الإعدادات</button>
        </form>
        <div class="card"><h2 style="margin-top:0">نسخة احتياطية</h2>
          <p class="muted">ملف واحد فيه كل الأعضاء والعمليات. اختر «حفظ في الملفات» أو أرسله لنفسك. يُستعاد من تطبيق أندرويد.</p>
          <button type="button" class="btn block outline" data-act="backup">حفظ نسخة احتياطية</button></div>` : ''}
        ${installHint(true)}
        <div class="muted center">نسخة الآيفون ${APP_VERSION}</div>`,
      after() { SETTINGS_BASE = s ? Object.assign({}, s) : null; },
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
  line('app ' + APP_VERSION + ' • ' + navigator.userAgent);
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
  let d = latin(phone).replace(/\D/g, '');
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

/** «شهر واحد»، «شهران»، «5 أشهر»، «14 شهراً» */
function monthsCount(n, afterPreposition) {
  return n === 1 ? 'شهر واحد' : n === 2 ? (afterPreposition ? 'شهرين' : 'شهران') : n <= 10 ? n + ' أشهر' : n + ' شهراً';
}

function remindText(M, m) {
  const st = M.stats(m);
  // dues = months already over (like the sheet: EOMONTH < TODAY); the running month is only mentioned
  const cur = curPeriod();
  const left = Math.max(0, M.due(m, cur) - M.paidFor(m.id, cur));
  const lines = ['السلام عليكم ' + m.name, 'تذكير ودي من ' + M.st.fundName + ':'];
  if (st.unpaid.length) lines.push('الاشتراكات المستحقة: ' + monthsText(st.unpaid), 'المجموع: ' + money(st.arrears));
  if (left > 0) lines.push((st.unpaid.length ? 'و' : '') + 'اشتراك الشهر الجاري ' + fmtP(cur) + ': ' + money(left) + ' (يُستحق بنهاية الشهر)');
  lines.push('جزاكم الله خيرا');
  return lines.join('\n');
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

/** One member's fiscal year, month by month, ready to send. */
function statementText(M, m, y) {
  const cur = curPeriod();
  const lines = ['📄 كشف حساب — ' + m.name, M.st.fundName + ' • السنة المالية ' + M.fyLabel(y), ''];
  let paidY = 0;
  M.fyMonths(y).forEach((p) => {
    const fee = feeAt(m, p);
    const paid = M.paidFor(m.id, p);
    paidY += paid;
    let st;
    if (M.isExempt(m.id, p)) st = 'معفى';
    else if (p < M.start(m) || (p > cur && !paid)) return;
    else if (fee > 0 && paid >= fee) st = '✅ ' + money(paid);
    else if (M.stats(m).settled.has(p)) st = '✅ مسوّى بدفعات أشهر أخرى';
    else if (paid > 0) st = '🟠 ' + money(paid) + ' من ' + money(fee);
    else if (!m.active) return;
    else st = (p === cur ? '⏳ لم يُدفع بعد (' : '❌ لم يُدفع (') + money(fee) + ')';
    lines.push(fmtP(p) + ': ' + st);
  });
  // «مارس 2026 – نوفمبر 2026: معفى» instead of nine lines
  for (let i = 3; i < lines.length; i++) {
    let j = i;
    while (j + 1 < lines.length && lines[j + 1].endsWith(': معفى') && lines[i].endsWith(': معفى')) j++;
    if (j > i) lines.splice(i, j - i + 1, lines[i].replace(': معفى', '') + ' – ' + lines[j]);
  }
  const ya = M.yearArrears(m, y);
  const all = M.stats(m).arrears;
  lines.push('', 'المدفوع لهذه السنة: ' + money(paidY), 'متأخرات السنة: ' + money(ya));
  if (all !== ya) lines.push('كل المتأخرات حتى نهاية الشهر الماضي: ' + money(all));
  lines.push('جزاكم الله خيرا');
  return lines.join('\n');
}

function unpaidListText(M, p) {
  const mo = M.month(p);
  const lines = ['📋 اشتراكات ' + fmtP(p) + ' — ' + M.st.fundName,
    'دفع ' + mo.paidCount + ' من ' + mo.count + ' • المحصّل ' + money(mo.collected) + ' من ' + money(mo.expected)];
  if (mo.unpaid.length) {
    lines.push('', 'لم يكملوا الدفع بعد:');
    mo.unpaid.forEach((x, i) => lines.push((i + 1) + '. ' + x.m.name + ' — ' + money(x.due - x.paid)));
  } else lines.push('', 'الجميع دفع ✓ جزاكم الله خيرا');
  return lines.join('\n');
}

/** Everything in one file, the same kind the Android app saves and restores. */
async function saveBackup() {
  if (!S.data) return;
  const d = S.data;
  const text = JSON.stringify({ app: 'sandouk-milouz', version: 1, settings: d.settings, members: d.members, transactions: d.transactions }, null, 2);
  const name = 'miloud-backup-' + dayToIso(todayDay()) + '.json';
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function shareText(text) {
  if (navigator.share) {
    try { await navigator.share({ text }); } catch (e) { /* cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    alert('تم نسخ النص. الصقه في واتساب.');
  } catch (e) {
    // no clipboard (or refused): show the text so it can be copied by hand
    prompt('انسخ النص:', text);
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
  backup() { saveBackup(); },
  share() { shareText(report(model())); },
  remind(el) {
    const M = model();
    const m = M.member(Number(el.dataset.id));
    if (!m) return;
    if (!M.stats(m).arrears && !(M.due(m, curPeriod()) > M.paidFor(m.id, curPeriod()))) { toast('لا شيء مستحق على ' + m.name + ' الآن'); return; }
    sendTo(m.phone, remindText(M, m));
  },
  'share-month'(el) { shareText(unpaidListText(model(), Number(el.dataset.p))); },
  'delete-txn'(el) {
    const M = model();
    const id = realId(Number(el.dataset.id));
    const t = M.txns.find((x) => x.id === id);
    if (!t || !ask('حذف هذه العملية؟')) return;
    hold();
    const op = write({ op: 'deleteTxn', id });
    DELETED.set(op, t);
    ACTIONS.back();
    savedToast('حُذفت العملية', [op]);
  },
  statement(el) {
    const M = model();
    const m = M.member(Number(el.dataset.id));
    if (m) sendTo(m.phone, statementText(M, m, Number(el.dataset.y) || M.fyNow));
  },
  'delete-member'(el) {
    const M = model();
    const m = M.member(Number(el.dataset.id));
    if (!m) return;
    if (M.txns.some((t) => t.memberId === m.id)) {
      if (!m.active) { alert('لهذا العضو عمليات مسجلة فلا يمكن حذفه.'); return; }
      if (ask('لهذا العضو عمليات مسجلة، وحذفه يُفسد الحسابات.\nهل توقف عضويته بدلاً من ذلك؟ (تبقى دفعاته محفوظة)')) {
        write({ op: 'member', data: Object.assign({}, m, { active: false }) });
        render();
      }
      return;
    }
    if (!ask('حذف ' + m.name + '؟')) return;
    hold();
    const op = write({ op: 'deleteMember', id: m.id });
    DELETED.set(op, m);
    goInstead('#/members');
    savedToast('حُذف ' + m.name, [op]);
  },
  unlink() {
    const warn = S.outbox.length ? '\nتنبيه: ' + S.outbox.length + ' تغيير لم يُرسل بعد وسيضيع.' : '';
    if (!ask('فك الربط يمسح البيانات من هذا الجهاز (تبقى في الجدول).' + warn)) return;
    S = Object.assign(defaults(), { by: S.by });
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
      linking = true;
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
        linking = false;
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
        linking = false;
      save();
      await sync();
      if (status.state !== 'ok') throw new Error(status.msg);
      go('#/home');
    } catch (e) {
      if (!S.data) { S = defaults(); status.state = 'off'; save(); }
      err(e.message);
      btn.disabled = false;
      btn.textContent = 'اختبار الاتصال والربط';
    } finally {
      linking = false;
    }
  },
  member(form, err) {
    const M = model();
    const id = realId(Number(form.dataset.id));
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
        name, phone: latin(form.phone.value).trim(), notes: form.notes.value.trim(), active: form.active.checked,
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
      id: mid, name, phone: latin(form.phone.value).trim(), monthlyFee: fee, fees: [[0, fee]], active: true,
      joinedEpochDay: Math.round(Date.UTC(Math.floor(joined / 100), (joined % 100) - 1, 1) / DAY), notes: form.notes.value.trim(),
    } }));
    if (form.exempt && form.exempt.checked) {
      M.fyMonths(M.fyOf(joined)).filter((p) => p < joined).forEach((p) => {
        ops.push(write({ op: 'txn', data: { id: tempId(), type: 'EXEMPTION', amount: 0, epochDay: todayDay(), memberId: mid, period: p, category: '', note: 'قبل الانتساب' } }));
      });
    }
    goInstead('#/member/' + mid);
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
    const parts = M.spread(m, amount, from).map(([p, x]) => ({ p, amount: x, full: x >= M.need(m, p) }));
    const note = form.note.value.trim();
    if (M.txns.some((t) => t.memberId === m.id && t.type === 'CONTRIBUTION' && t.epochDay === epochDay && t.period !== null && recOrder(t.id) > IMPORT_LAST_ID && t.epochDay !== firstDay(t.period))
      && !ask('سُجّلت لـ ' + m.name + ' دفعة بنفس التاريخ (' + fmtDate(epochDay) + ').\nهل هذه دفعة أخرى؟')) return;
    const ahead = parts.filter((x) => x.p > curPeriod()).length;
    if (ahead > 12 && !ask('المبلغ ' + money(amount) + ' يغطي ' + monthsCount(ahead, true) + ' مقدماً. هل المبلغ صحيح؟')) return;
    hold();
    const ops = parts.map((x) => write({ op: 'txn', data: {
      id: tempId(), type: 'CONTRIBUTION', amount: x.amount, epochDay, memberId: m.id, period: x.p, category: '', note,
    } }));
    goInstead('#/member/' + m.id);
    savedToast('حُفظت دفعة ' + money(amount) + ' ✓', ops, [{ label: 'إرسال وصل', keep: true, run: () => {
      const M2 = model();
      sendTo(m.phone, receiptText(M2, M2.member(m.id) || m, amount, parts, epochDay));
    } }]);
  },
  txn(form, err) {
    const M = model();
    const id = realId(Number(form.dataset.id));
    const t = id ? M.txns.find((x) => x.id === id) : null;
    if (id && !t) return err('هذه العملية لم تعد موجودة');
    const type = form.type.value;
    const amount = toAmount(form.amount.value);
    const epochDay = isoToDay(form.date.value);
    const period = type === 'CONTRIBUTION' ? isoToP(form.period.value) : null;
    let category = '';
    if (type === 'EXPENSE') category = joinFor(form.category.value, form.forWhom.value);
    else if (type === 'DONATION') category = form.donor.value.replace(/\s+/g, ' ').trim();
    if (!(amount > 0)) return err('أدخل مبلغاً صحيحاً');
    if (type === 'CONTRIBUTION' && !period) return err('اختر الشهر');
    if (epochDay === null) return err('اختر التاريخ');
    if (type === 'EXPENSE' && !category) return err('اكتب البند أو لصالح من');
    if (!id) hold();
    const op = write({ op: 'txn', data: {
      id: id || tempId(), type, amount, epochDay, memberId: type === 'CONTRIBUTION' ? t.memberId : null, period,
      category, note: form.note.value.trim(),
    } });
    ACTIONS.back();
    if (id) toast('حُفظ التعديل ✓');
    else savedToast('حُفظ ' + TYPES[type] + ' ' + money(amount) + ' ✓', [op]);
  },
  by(form, err) {
    const v = form.by.value.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!v) return err('اكتب اسمك');
    S.by = v;
    save();
    err('');
    form.querySelector('[data-err]').innerHTML = '<span class="ok">حُفظ ✓ — العمليات القادمة من هذا الهاتف ستُسجَّل باسم ' + esc(v) + '</span>';
  },
  settings(form, err) {
    const M = model();
    if (!M) return err('لا توجد بيانات بعد');
    const cur = M.st;
    if (S.url && !S.lastSync) return err('لم تكتمل المزامنة الأولى مع الجدول بعد. اضغط «مزامنة الآن» ثم أعد المحاولة.');
    // the sheet changed after this screen was filled: never send the old values back over it
    if (!sameSettings(cur, SETTINGS_BASE)) {
      fillSettingsForm(form, cur);
      return err('تغيّرت الإعدادات في الجدول بعد فتح هذه الشاشة، فوُضعت قيمها الحالية في الحقول. راجعها ثم اضغط «حفظ» من جديد.');
    }
    const next = settingsInForm(form);
    if (!next.fundName || !next.currency || !(next.defaultFee >= 0) || !next.startPeriod) return err('تحقق من الحقول');
    if (sameSettings(next, cur)) {
      form.querySelector('[data-err]').innerHTML = '<span class="ok">لا يوجد تغيير للحفظ</span>';
      return;
    }
    if (next.startPeriod !== cur.startPeriod && !ask('سيتغيّر شهر بداية حساب المتأخرات من ' + fmtP(cur.startPeriod) + ' إلى ' + fmtP(next.startPeriod)
      + '.\nهذا يعيد حساب متأخرات كل الأعضاء في التطبيق وفي الجدول.\nهل أنت متأكد؟')) {
      return err('أُلغي الحفظ');
    }
    write({ op: 'settings', data: Object.assign({}, cur, next) });
    SETTINGS_BASE = Object.assign({}, cur, next);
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
  const err = (msg) => { if (box) box.textContent = msg; if (msg) form.dataset.sent = 0; };
  // two quick taps on «حفظ» must not record the same thing twice
  const now = Date.now();
  if (now - Number(form.dataset.sent || 0) < 1000) return;
  form.dataset.sent = now;
  err('');
  FORMS[form.dataset.form](form, err);
});

/* ------------------------------------------------------------- start */

/* small helpers for every form */
function amountHint(input) {
  const box = input.form && input.form.querySelector('[data-amount-hint]');
  if (!box) return;
  const v = toAmount(input.value);
  box.textContent = input.value.trim() && v > 0 ? '= ' + money(v) : '';
}
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.name === 'amount') amountHint(el);
  if (el.closest && el.closest('.pickbox')) refreshPick(el);
});
document.addEventListener('change', (e) => {
  if (e.target.closest && e.target.closest('.pickbox')) refreshPick(e.target);
});
document.addEventListener('click', (e) => {
  const day = e.target.closest('[data-day]');
  if (day) {
    const input = day.form && day.form.elements[day.dataset.for];
    if (input) {
      input.value = dayToIso(todayDay() - Number(day.dataset.day));
      refreshPick(input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return;
  }
  const cat = e.target.closest('[data-cat]');
  if (cat && cat.form) {
    cat.form.category.value = cat.dataset.cat;
    cat.form.category.dispatchEvent(new Event('input', { bubbles: true }));
  }
});

window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (renderedDay !== todayDay()) renderSafe(); // a new day (or month) began while the app was in the background
    sync();
  } else if (S.outbox.length) { holdUntil = 0; hideToast(); sync(); } // leaving the app: send now, no undo
});
window.addEventListener('online', () => sync());
setInterval(() => { if (document.visibilityState === 'visible') sync(); }, POLL_MS);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
render();
sync();
