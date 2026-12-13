/**
 * صندوق أهل ميلود — ربط تطبيق أندرويد بملف Google Sheets هذا.
 *
 * الجداول التي يديرها هذا السكربت (تُنشأ تلقائياً إن لم توجد):
 *   «الأعضاء»   سطر لكل عضو.
 *   «العمليات»  سطر لكل اشتراك / تبرع / مصروف / إعفاء.
 *   «الإعدادات» اسم الصندوق، العملة، ...
 *   «تقرير 26-27» (مثلاً) ورقة السنة الحالية بالشكل المعتاد، تُبنى تلقائياً. لا تعدّل فيها.
 *
 * يمكن التعديل يدوياً في «العمليات» و«الأعضاء»: أضف سطراً واترك عمود «المعرف» فارغاً.
 * التطبيق يأخذ التعديلات في المزامنة التالية.
 */

// رمز الربط: نفس الرمز الذي تكتبه في إعدادات التطبيق. غيّره إلى رمز خاص بك.
const KEY = 'CHANGE_ME';
// معرّف ملف «صندوق أهل ميلود» (من رابطه: docs.google.com/spreadsheets/d/<المعرّف>/edit).
// يسمح للسكربت بالعمل حتى لو أُنشئ خارج الملف.
const SHEET_ID = '';

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(SHEET_ID);
}

const T_MEMBERS = 'الأعضاء';
const T_TXNS = 'العمليات';
const T_SETTINGS = 'الإعدادات';
const T_REPORT_PREFIX = 'تقرير ';

const MEMBER_HEADERS = ['المعرف', 'الاسم', 'الهاتف', 'الاشتراك الشهري', 'نشط', 'تاريخ الانضمام', 'ملاحظات'];
const TXN_HEADERS = ['المعرف', 'التاريخ', 'النوع', 'العضو', 'عن شهر', 'المبلغ', 'البند / المصدر', 'ملاحظة'];
const TYPES = { CONTRIBUTION: 'اشتراك', DONATION: 'تبرع', EXPENSE: 'مصروف', EXEMPTION: 'إعفاء' };
const TYPE_ALIASES = {
  'اشتراك': 'CONTRIBUTION', 'اشتراكات': 'CONTRIBUTION',
  'تبرع': 'DONATION', 'تبرعات': 'DONATION',
  'مصروف': 'EXPENSE', 'مصاريف': 'EXPENSE',
  'إعفاء': 'EXEMPTION', 'اعفاء': 'EXEMPTION', 'معفى': 'EXEMPTION',
  CONTRIBUTION: 'CONTRIBUTION', DONATION: 'DONATION', EXPENSE: 'EXPENSE', EXEMPTION: 'EXEMPTION',
};
// [key, label, default]
const SETTING_ROWS = [
  ['fundName', 'اسم الصندوق', 'صندوق أهل ميلود'],
  ['currency', 'العملة', 'أوقية'],
  ['defaultFee', 'الاشتراك الافتراضي للأعضاء الجدد', 100],
  ['startPeriod', 'شهر بداية حساب المتأخرات (سنة-شهر)', '2025-03'],
  ['fyStart', 'أول شهر في السنة المالية (رقم)', 3],
];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const DONE_OPS_LIMIT = 400;

/* ------------------------------------------------------------------ web app */

// Browsers (Safari on iPhone) may refuse to let a page read a fetch() reply from
// Apps Script. The web app therefore also answers GET requests as JSONP:
//   ?callback=fn&key=…               → fn({ok, name, members, transactions})
//   ?callback=fn&payload=<json req>  → fn(<same reply as doPost>)
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.payload) {
    let req;
    try {
      req = JSON.parse(p.payload);
    } catch (err) {
      return reply_({ ok: false, error: 'طلب غير صالح' }, p.callback);
    }
    return reply_(handle_(req), p.callback);
  }
  return reply_(info_(p.key), p.callback);
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'طلب غير صالح' });
  }
  return json_(handle_(req));
}

function info_(key) {
  if (String(key || '') !== KEY) return { ok: false, error: 'رمز الربط غير صحيح' };
  try {
    const db = load_();
    return { ok: true, name: db.settings.fundName, members: db.members.length, transactions: validTxns_(db).length };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/** req: {key, hash, ops, noData}. Applies the ops and returns the sheet's data. */
function handle_(req) {
  if (String(req.key || '') !== KEY) return { ok: false, error: 'رمز الربط غير صحيح' };
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(25000)) return { ok: false, error: 'الملف مشغول، أعد المحاولة' };
  try {
    const db = load_();
    const ops = req.ops || [];
    const idMap = {};
    const done = loadDoneOps_();
    ops.forEach(function (op) { applyOp_(db, op, idMap, done); });
    if (ops.length || db.dirty) {
      save_(db);
      saveDoneOps_(done);
      buildReport_(db);
    }
    if (req.noData) return { ok: true, idMap: idMap, warnings: db.warnings };
    const data = serialize_(db);
    const hash = Utilities.base64Encode(
      Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(data), Utilities.Charset.UTF_8));
    if (!ops.length && req.hash === hash) return { ok: true, unchanged: true, hash: hash, warnings: db.warnings };
    return { ok: true, hash: hash, idMap: idMap, data: data, warnings: db.warnings };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    lock.releaseLock();
  }
}

function reply_(o, callback) {
  const cb = String(callback || '');
  if (!/^[A-Za-z_$][\w$]{0,63}$/.test(cb)) return json_(o);
  return ContentService.createTextOutput(cb + '(' + JSON.stringify(o) + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/* ------------------------------------------------------- menu and triggers */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('الصندوق')
    .addItem('تحديث التقرير الآن', 'refreshReport')
    .addItem('إعداد الجداول', 'setup')
    .addToUi();
}

/** Run once from the editor: creates the tabs and asks for permissions. */
function setup() {
  const db = load_();
  save_(db);
  buildReport_(db);
}

function refreshReport() {
  const db = load_();
  if (db.dirty) save_(db);
  buildReport_(db);
}

/** Simple trigger: keep the report and the ids up to date after manual edits. */
function onEdit(e) {
  const name = e && e.range && e.range.getSheet().getName();
  if ([T_MEMBERS, T_TXNS, T_SETTINGS].indexOf(name) < 0) return;
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(5000)) return;
  try {
    refreshReport();
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------- model */

function load_() {
  const ss = ss_();
  const tz = ss.getSpreadsheetTimeZone();
  const today = toEpochDay_(new Date(), tz);
  const db = { tz: tz, today: today, dirty: false, settingsDirty: false, warnings: [], members: [], txnRows: [] };
  db.settings = readSettings_(db);

  // members
  const mv = rows_(sheet_(T_MEMBERS, MEMBER_HEADERS), MEMBER_HEADERS.length);
  let maxM = 0;
  mv.forEach(function (r) { const id = num_(r[0]); if (id > maxM) maxM = id; });
  const byName = {};
  const seenIds = {};
  mv.forEach(function (r, i) {
    const name = norm_(r[1]);
    if (!name) return;
    let id = num_(r[0]);
    if (!(id > 0) || seenIds[id]) { id = ++maxM; db.dirty = true; }
    seenIds[id] = true;
    if (byName[name]) db.warnings.push('الأعضاء، السطر ' + (i + 2) + ': الاسم «' + name + '» مكرر');
    const joined = toEpochDay_(r[5], tz);
    if (joined === null) db.dirty = true;
    const m = {
      id: id, name: name, phone: str_(r[2]), monthlyFee: num_(r[3]) || 0, active: !isNo_(r[4]),
      joinedEpochDay: joined === null ? today : joined, notes: str_(r[6]),
    };
    byName[name] = m;
    db.members.push(m);
  });
  db.maxM = maxM;

  // transactions
  const tv = rows_(sheet_(T_TXNS, TXN_HEADERS), TXN_HEADERS.length);
  let maxT = 0;
  tv.forEach(function (r) { const id = num_(r[0]); if (id > maxT) maxT = id; });
  const seenT = {};
  tv.forEach(function (r, i) {
    if (r.every(function (c) { return c === '' || c === null; })) return;
    const line = 'العمليات، السطر ' + (i + 2) + ': ';
    const type = TYPE_ALIASES[norm_(r[2])];
    const memberName = norm_(r[3]);
    const member = memberName ? byName[memberName] : null;
    let epochDay = toEpochDay_(r[1], tz);
    let period = toPeriod_(r[4], tz);
    let amount = num_(r[5]);
    let err = null;
    if (!type) err = 'النوع غير معروف (اكتب: اشتراك، تبرع، مصروف، أو إعفاء)';
    else if (memberName && !member) err = 'العضو «' + memberName + '» غير موجود في «الأعضاء»';
    else if ((type === 'CONTRIBUTION' || type === 'EXEMPTION') && !member) err = 'اكتب اسم العضو';
    else if (type !== 'EXEMPTION' && !(amount > 0)) err = 'المبلغ غير صحيح';
    if (err) {
      db.warnings.push(line + err);
      db.txnRows.push({ raw: r });
      return;
    }
    if (epochDay === null) { epochDay = today; db.dirty = true; }
    if (type === 'CONTRIBUTION' || type === 'EXEMPTION') {
      if (period === null) { period = periodOfDay_(epochDay); db.dirty = true; }
    } else {
      period = null;
    }
    if (type === 'EXEMPTION') amount = 0;
    let id = num_(r[0]);
    if (!(id > 0) || seenT[id]) { id = ++maxT; db.dirty = true; }
    seenT[id] = true;
    db.txnRows.push({
      t: {
        id: id, type: type, amount: Math.round(amount), epochDay: epochDay,
        memberId: member ? member.id : null, period: period,
        category: str_(r[6]), note: str_(r[7]),
      },
    });
  });
  db.maxT = maxT;
  return db;
}

function validTxns_(db) {
  return db.txnRows.filter(function (x) { return x.t; }).map(function (x) { return x.t; });
}

function serialize_(db) {
  const s = db.settings;
  return {
    settings: { fundName: s.fundName, currency: s.currency, defaultFee: s.defaultFee, startPeriod: s.startPeriod },
    members: db.members,
    transactions: validTxns_(db),
  };
}

function resolveId_(id, idMap, done) {
  if (id === null || id === undefined) return null;
  if (id > 0) return id;
  return idMap[id] || done.temp[id] || null;
}

function applyOp_(db, op, idMap, done) {
  if (op.opId && done.ops[op.opId] !== undefined) {
    // Already applied (the app did not get the previous answer).
    const prev = done.ops[op.opId];
    if (op.data && op.data.id < 0 && prev) idMap[op.data.id] = prev;
    return;
  }
  let result = 0;
  const d = op.data || {};
  switch (op.op) {
    case 'member': {
      let id = d.id;
      if (id < 0) {
        id = resolveId_(id, idMap, done) || ++db.maxM;
        idMap[d.id] = id;
        done.temp[d.id] = id;
      }
      const m = {
        id: id, name: norm_(d.name), phone: str_(d.phone), monthlyFee: num_(d.monthlyFee) || 0,
        active: d.active !== false, joinedEpochDay: d.joinedEpochDay, notes: str_(d.notes),
      };
      const i = db.members.findIndex(function (x) { return x.id === id; });
      if (i >= 0) db.members[i] = m; else db.members.push(m);
      if (id > db.maxM) db.maxM = id;
      result = id;
      break;
    }
    case 'txn': {
      let id = d.id;
      if (id < 0) {
        id = resolveId_(id, idMap, done) || ++db.maxT;
        idMap[d.id] = id;
        done.temp[d.id] = id;
      }
      const memberId = d.memberId === null || d.memberId === undefined ? null : resolveId_(d.memberId, idMap, done);
      if (d.memberId && !memberId) {
        db.warnings.push('عملية من التطبيق لعضو غير معروف لم تُحفظ');
        break;
      }
      const t = {
        id: id, type: d.type, amount: num_(d.amount) || 0, epochDay: d.epochDay, memberId: memberId,
        period: d.period === undefined ? null : d.period, category: str_(d.category), note: str_(d.note),
      };
      const i = db.txnRows.findIndex(function (x) { return x.t && x.t.id === id; });
      if (i >= 0) db.txnRows[i] = { t: t }; else db.txnRows.push({ t: t });
      if (id > db.maxT) db.maxT = id;
      result = id;
      break;
    }
    case 'deleteTxn': {
      const id = resolveId_(op.id, idMap, done);
      db.txnRows = db.txnRows.filter(function (x) { return !(x.t && x.t.id === id); });
      break;
    }
    case 'deleteMember': {
      const id = resolveId_(op.id, idMap, done);
      if (validTxns_(db).some(function (t) { return t.memberId === id; })) {
        db.warnings.push('لم يُحذف عضو له عمليات مسجلة');
      } else {
        db.members = db.members.filter(function (m) { return m.id !== id; });
      }
      break;
    }
    case 'settings': {
      db.settings.fundName = str_(d.fundName) || db.settings.fundName;
      db.settings.currency = str_(d.currency) || db.settings.currency;
      db.settings.defaultFee = num_(d.defaultFee) || 0;
      db.settings.startPeriod = num_(d.startPeriod) || db.settings.startPeriod;
      db.settingsDirty = true;
      break;
    }
    case 'replaceAll': {
      if (d.settings) applyOp_(db, { op: 'settings', data: d.settings }, idMap, done);
      db.members = (d.members || []).map(function (m) {
        return {
          id: m.id, name: norm_(m.name), phone: str_(m.phone), monthlyFee: num_(m.monthlyFee) || 0,
          active: m.active !== false, joinedEpochDay: m.joinedEpochDay, notes: str_(m.notes),
        };
      });
      db.txnRows = (d.transactions || []).map(function (t) {
        return {
          t: {
            id: t.id, type: t.type, amount: num_(t.amount) || 0, epochDay: t.epochDay,
            memberId: t.memberId === undefined ? null : t.memberId, period: t.period === undefined ? null : t.period,
            category: str_(t.category), note: str_(t.note),
          },
        };
      });
      db.maxM = Math.max.apply(null, [0].concat(db.members.map(function (m) { return m.id; })));
      db.maxT = Math.max.apply(null, [0].concat(db.txnRows.map(function (x) { return x.t.id; })));
      break;
    }
    default:
      db.warnings.push('عملية غير معروفة: ' + op.op);
  }
  if (op.opId) {
    done.ops[op.opId] = result;
    done.added.push([op.opId, d.id < 0 ? d.id : 0, result]);
  }
}

function save_(db) {
  const tz = db.tz;
  const names = {};
  db.members.forEach(function (m) { names[m.id] = m.name; });

  const msh = sheet_(T_MEMBERS, MEMBER_HEADERS);
  const mrows = db.members.map(function (m) {
    return [m.id, m.name, m.phone, m.monthlyFee, m.active ? 'نعم' : 'لا', dateOf_(m.joinedEpochDay, tz), m.notes];
  });
  writeTable_(msh, mrows, MEMBER_HEADERS.length, null);
  if (mrows.length) msh.getRange(2, 6, mrows.length, 1).setNumberFormat('dd/mm/yyyy');

  const tsh = sheet_(T_TXNS, TXN_HEADERS);
  const trows = db.txnRows.map(function (x) {
    if (x.raw) return x.raw;
    const t = x.t;
    return [
      t.id, dateOf_(t.epochDay, tz), TYPES[t.type] || t.type,
      t.memberId ? (names[t.memberId] || '') : '',
      t.period ? periodText_(t.period) : '', t.amount, t.category, t.note,
    ];
  });
  if (trows.length) tsh.getRange(2, 5, trows.length, 1).setNumberFormat('@');
  writeTable_(tsh, trows, TXN_HEADERS.length, db.txnRows.map(function (x) { return x.raw ? '#ffcdd2' : null; }));
  if (trows.length) {
    tsh.getRange(2, 2, trows.length, 1).setNumberFormat('dd/mm/yyyy');
    tsh.getRange(2, 6, trows.length, 1).setNumberFormat('#,##0');
  }

  if (db.settingsDirty || db.dirty) writeSettings_(db.settings);
}

function writeTable_(sh, rows, ncols, colors) {
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, ncols).clearContent().setBackground(null);
  if (!rows.length) return;
  sh.getRange(2, 1, rows.length, ncols).setValues(rows);
  if (colors && colors.some(function (c) { return c; })) {
    sh.getRange(2, 1, rows.length, ncols).setBackgrounds(colors.map(function (c) {
      return new Array(ncols).fill(c);
    }));
  }
}

/* ---------------------------------------------------------------- settings */

function readSettings_(db) {
  const sh = sheet_(T_SETTINGS, ['البند', 'القيمة']);
  const values = rows_(sh, 2);
  const byLabel = {};
  values.forEach(function (r) { byLabel[norm_(r[0])] = r[1]; });
  const s = {};
  SETTING_ROWS.forEach(function (row) {
    const v = byLabel[norm_(row[1])];
    if (v === undefined || v === '') db.settingsDirty = true;
    s[row[0]] = v === undefined || v === '' ? row[2] : v;
  });
  return {
    fundName: str_(s.fundName),
    currency: str_(s.currency),
    defaultFee: num_(s.defaultFee) || 0,
    startPeriod: toPeriod_(s.startPeriod, db.tz) || 202503,
    fyStart: Math.min(12, Math.max(1, num_(s.fyStart) || 3)),
  };
}

function writeSettings_(s) {
  const sh = sheet_(T_SETTINGS, ['البند', 'القيمة']);
  const values = {
    fundName: s.fundName, currency: s.currency, defaultFee: s.defaultFee,
    startPeriod: periodText_(s.startPeriod), fyStart: s.fyStart,
  };
  const rows = SETTING_ROWS.map(function (row) { return [row[1], values[row[0]]]; });
  sh.getRange(2, 2, rows.length, 1).setNumberFormat('@');
  writeTable_(sh, rows, 2, null);
}

/* ------------------------------------------------------------------ report */

function buildReport_(db) {
  const s = db.settings;
  const txns = validTxns_(db);
  const nowP = periodOfDay_(db.today);
  const fyYear = (nowP % 100) >= s.fyStart ? Math.floor(nowP / 100) : Math.floor(nowP / 100) - 1;
  const first = fyYear * 100 + s.fyStart;
  const periods = [];
  for (let p = first, i = 0; i < 12; i++, p = nextPeriod_(p)) periods.push(p);
  const last = periods[11];
  const prevP = prevPeriod_(nowP);
  const label = (fyYear % 100) + '-' + ((fyYear + 1) % 100);
  const name = T_REPORT_PREFIX + label;

  const paid = {};
  const exempt = {};
  let balance = 0, yearContrib = 0, yearDon = 0, yearExp = 0;
  const firstDay = toEpochDay_(Utilities.parseDate(Math.floor(first / 100) + '-' + pad_(first % 100) + '-01', db.tz, 'yyyy-MM-dd'), db.tz);
  const endP = nextPeriod_(last);
  const endDay = toEpochDay_(Utilities.parseDate(Math.floor(endP / 100) + '-' + pad_(endP % 100) + '-01', db.tz, 'yyyy-MM-dd'), db.tz);
  const yearExpenses = [], yearDonations = [];
  txns.forEach(function (t) {
    if (t.type === 'CONTRIBUTION' || t.type === 'DONATION') balance += t.amount;
    if (t.type === 'EXPENSE') balance -= t.amount;
    if (t.type === 'CONTRIBUTION') {
      const k = t.memberId + ':' + t.period;
      paid[k] = (paid[k] || 0) + t.amount;
      if (t.period >= first && t.period <= last) yearContrib += t.amount;
    }
    if (t.type === 'EXEMPTION') exempt[t.memberId + ':' + t.period] = true;
    const inYear = t.epochDay >= firstDay && t.epochDay < endDay;
    if (t.type === 'EXPENSE' && inYear) { yearExp += t.amount; yearExpenses.push(t); }
    if (t.type === 'DONATION' && inYear) { yearDon += t.amount; yearDonations.push(t); }
  });
  const opening = balance - yearContrib - yearDon + yearExp;

  function owed(m, from, to) {
    let sum = 0;
    if (!m.active || !(m.monthlyFee > 0)) return 0;
    const start = Math.max(s.startPeriod, periodOfDay_(m.joinedEpochDay), from);
    for (let p = start; p <= to; p = nextPeriod_(p)) {
      if (exempt[m.id + ':' + p]) continue;
      sum += Math.max(0, m.monthlyFee - (paid[m.id + ':' + p] || 0));
    }
    return sum;
  }

  const header = ['الاسم'].concat(periods.map(function (p) { return MONTHS[p % 100 - 1]; }))
    .concat(['المجموع', 'متأخرات السنة', 'إجمالي المتأخرات']);
  const body = [];
  let totalYearOwed = 0, totalOwed = 0;
  db.members.forEach(function (m) {
    let rowSum = 0;
    const cells = periods.map(function (p) {
      const v = paid[m.id + ':' + p] || 0;
      rowSum += v;
      if (v) return v;
      return exempt[m.id + ':' + p] ? 'معفى' : '';
    });
    if (!m.active && !rowSum) return;
    const yo = owed(m, first, Math.min(prevP, last));
    const to = owed(m, 0, prevP);
    totalYearOwed += yo;
    totalOwed += to;
    body.push([m.name].concat(cells).concat([rowSum, yo, to]));
  });
  const colTotals = ['المجموع'].concat(periods.map(function (p, i) {
    return body.reduce(function (a, r) { return a + (typeof r[i + 1] === 'number' ? r[i + 1] : 0); }, 0);
  })).concat([yearContrib, totalYearOwed, totalOwed]);

  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name, 0);
    sh.setRightToLeft(true);
  }
  sh.clear();
  const width = header.length;
  const top = [
    ['الرصيد الحالي', balance, 'رصيد بداية السنة', opening, 'اشتراكات السنة', yearContrib,
      'تبرعات السنة', yearDon, 'مصاريف السنة', yearExp, 'إجمالي المتأخرات', totalOwed],
  ];
  sh.getRange(1, 1, 1, top[0].length).setValues(top);
  sh.getRange(2, 1).setValue('⚠️ هذه الورقة تُبنى تلقائياً من «العمليات» و«الأعضاء». أي تعديل هنا سيُمحى. آخر تحديث: ' +
    Utilities.formatDate(new Date(), db.tz, 'dd/MM/yyyy HH:mm'));
  sh.getRange(4, 1, 1, width).setValues([header]).setFontWeight('bold').setBackground('#c8e6c9');
  if (body.length) sh.getRange(5, 1, body.length, width).setValues(body);
  const totalRow = 5 + body.length;
  sh.getRange(totalRow, 1, 1, width).setValues([colTotals]).setFontWeight('bold').setBackground('#eeeeee');

  sh.getRange(1, 1, totalRow, Math.max(width, 12)).setNumberFormat('#,##0');

  const names = {};
  db.members.forEach(function (m) { names[m.id] = m.name; });
  let r = totalRow + 2;
  r = writeList_(sh, r, 'المصاريف', ['التاريخ', 'البند', 'المبلغ', 'ملاحظة'], '#ffcdd2',
    yearExpenses.map(function (t) {
      return [dateOf_(t.epochDay, db.tz), t.category || (t.memberId ? 'لصالح ' + names[t.memberId] : ''), t.amount, t.note];
    }), yearExp);
  writeList_(sh, r + 1, 'التبرعات', ['التاريخ', 'المتبرع', 'المبلغ', 'ملاحظة'], '#c8e6c9',
    yearDonations.map(function (t) {
      return [dateOf_(t.epochDay, db.tz), t.memberId ? names[t.memberId] : t.category, t.amount, t.note];
    }), yearDon);
  sh.setFrozenRows(4);
  sh.setFrozenColumns(1);
}

/** Writes a titled 4-column list with a total line; returns the next free row. */
function writeList_(sh, row, title, header, color, rows, total) {
  sh.getRange(row, 1).setValue(title).setFontWeight('bold');
  sh.getRange(row + 1, 1, 1, 4).setValues([header]).setFontWeight('bold').setBackground(color);
  const all = rows.concat([['المجموع', '', total, '']]);
  const range = sh.getRange(row + 2, 1, all.length, 4);
  range.setValues(all);
  sh.getRange(row + 2, 1, all.length, 1).setNumberFormat('dd/mm/yyyy');
  sh.getRange(row + 2, 3, all.length, 1).setNumberFormat('#,##0');
  sh.getRange(row + 1 + all.length, 1, 1, 4).setFontWeight('bold');
  return row + 2 + all.length;
}

/* --------------------------------------------------------------- helpers */

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name, headers) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.setRightToLeft(true);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#c8e6c9');
    sh.setFrozenRows(1);
  }
  return sh;
}

function rows_(sh, ncols) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, ncols).getValues();
}

/** Operations already applied, so a retried request is not applied twice: [opId, tempId, realId]. */
function loadDoneOps_() {
  const raw = PropertiesService.getDocumentProperties().getProperty('doneOps');
  const list = raw ? JSON.parse(raw) : [];
  const done = { ops: {}, temp: {}, list: list, added: [] };
  list.forEach(function (e) {
    done.ops[e[0]] = e[2];
    if (e[1]) done.temp[e[1]] = e[2];
  });
  return done;
}

function saveDoneOps_(done) {
  if (!done.added.length) return;
  let list = done.list.concat(done.added);
  if (list.length > DONE_OPS_LIMIT) list = list.slice(list.length - DONE_OPS_LIMIT);
  PropertiesService.getDocumentProperties().setProperty('doneOps', JSON.stringify(list));
}

function norm_(v) {
  return v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim();
}

function str_(v) {
  return v === null || v === undefined ? '' : String(v).trim();
}

function num_(v) {
  if (typeof v === 'number') return v;
  const s = norm_(v).replace(/[\s  ,]/g, '');
  if (!s) return 0;
  const n = Number(s);
  return isNaN(n) ? 0 : n;
}

function isNo_(v) {
  const s = norm_(v).toLowerCase();
  return v === false || s === 'لا' || s === 'false' || s === 'no' || s === '0' || s === 'موقوف';
}

function pad_(n) {
  return (n < 10 ? '0' : '') + n;
}

function dayFromYmd_(y, m, d) {
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function toEpochDay_(v, tz) {
  if (v instanceof Date) {
    const p = Utilities.formatDate(v, tz, 'yyyy-MM-dd').split('-');
    return dayFromYmd_(Number(p[0]), Number(p[1]), Number(p[2]));
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) return Math.round(v - 25569); // sheet serial
  if (typeof v === 'number') return v; // already an epoch day (from the app)
  const s = norm_(v);
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
  if (m) return dayFromYmd_(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/);
  if (m) return dayFromYmd_(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

function dateOf_(epochDay, tz) {
  const d = new Date(epochDay * 86400000);
  const ymd = d.getUTCFullYear() + '-' + pad_(d.getUTCMonth() + 1) + '-' + pad_(d.getUTCDate());
  return Utilities.parseDate(ymd, tz, 'yyyy-MM-dd');
}

function periodOfDay_(epochDay) {
  const d = new Date(epochDay * 86400000);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
}

function toPeriod_(v, tz) {
  if (v instanceof Date) {
    const p = Utilities.formatDate(v, tz, 'yyyy-MM').split('-');
    return Number(p[0]) * 100 + Number(p[1]);
  }
  if (typeof v === 'number' && v > 190001 && v < 300012) return v;
  const s = norm_(v);
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})$/);
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  m = s.match(/^(\d{1,2})[-\/.](\d{4})$/);
  if (m) return Number(m[2]) * 100 + Number(m[1]);
  return null;
}

function periodText_(p) {
  return Math.floor(p / 100) + '-' + pad_(p % 100);
}

function nextPeriod_(p) {
  return p % 100 === 12 ? (Math.floor(p / 100) + 1) * 100 + 1 : p + 1;
}

function prevPeriod_(p) {
  return p % 100 === 1 ? (Math.floor(p / 100) - 1) * 100 + 12 : p - 1;
}
