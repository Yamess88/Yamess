/**
 * صندوق أهل ميلود — ربط التطبيق (أندرويد / آيفون) بملفين على Google Sheets:
 *
 *   ملف المسيّر  «صندوق أهل ميلود»: يبقى على شكله المعتاد (ورقة لكل سنة: الأعضاء × الأشهر،
 *                جدول المصاريف وجدول المتبرعين، والمعادلات). لا يضيف إليه السكربت أي ورقة.
 *   ملف التطبيق  «صندوق أهل ميلود — بيانات التطبيق»: يُنشئه السكربت، وفيه «الأعضاء» و«العمليات»
 *                و«الإعدادات» وتقرير السنة.
 *
 * الملفان متزامنان في الاتجاهين: أي تعديل في أحدهما (من التطبيق أو باليد) يظهر في الآخر
 * خلال ثوانٍ (عند التعديل) أو 5 دقائق على الأكثر. إذا عُدِّل نفس الشيء في الملفين بين مزامنتين،
 * يُعتمد ملف المسيّر.
 *
 * التركيب: الصق هذا الكود، احفظ، شغّل setup مرة واحدة، ثم انشر (Deploy).
 */

// رمز الربط: نفس الرمز الذي تكتبه في إعدادات التطبيق. غيّره إلى رمز خاص بك.
const KEY = 'CHANGE_ME';
// معرّف ملف المسيّر «صندوق أهل ميلود» (من رابطه: docs.google.com/spreadsheets/d/<المعرّف>/edit).
const SHEET_ID = '';

const APP_FILE_NAME = 'صندوق أهل ميلود — بيانات التطبيق';
let APP_BOOK_ = null;

/** The app file (members / transactions / settings tables). */
function ss_() {
  if (APP_BOOK_) return APP_BOOK_;
  const id = PropertiesService.getScriptProperties().getProperty('APP_ID');
  if (!id) throw new Error('ملف التطبيق غير موجود بعد: شغّل setup من محرر السكربت');
  APP_BOOK_ = SpreadsheetApp.openById(id);
  return APP_BOOK_;
}

/** The manager's file (one sheet per fiscal year). */
function manager_() {
  return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

const T_MEMBERS = 'الأعضاء';
const T_TXNS = 'العمليات';
const T_SETTINGS = 'الإعدادات';
const T_REPORT_PREFIX = 'تقرير ';

const MEMBER_HEADERS = ['المعرف', 'الاسم', 'الهاتف', 'الاشتراك الشهري', 'نشط', 'تاريخ الانضمام', 'ملاحظات', 'سجل الاشتراك'];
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
// «السجل»: who recorded, changed or deleted what, and when. Lines are only ever added.
const T_LOG = 'السجل';
const LOG_HEADERS = ['الوقت', 'المصدر', 'بواسطة', 'العملية', 'النوع', 'العضو', 'عن شهر', 'المبلغ', 'التفاصيل', 'المعرف'];
const LOG_SEND = 300; // the latest lines sent to the apps
let EDITOR_ = ''; // who edited a file by hand, when Google says so

/* ------------------------------------------------------------------ web app */

// Browsers (Safari on iPhone) may refuse to let a page read a fetch() reply from
// Apps Script. The web app therefore also answers GET requests as JSONP:
//   ?callback=fn&key=…               → fn({ok, name, members, transactions})
//   ?callback=fn&payload=<json req>  → fn(<same reply as doPost>)
function doGet(e) {
  const p = (e && e.parameter) || {};
  const via = { callback: p.callback, frame: p.frame };
  if (p.payload) {
    let req;
    try {
      req = JSON.parse(p.payload);
    } catch (err) {
      return reply_({ ok: false, error: 'طلب غير صالح' }, via);
    }
    return reply_(handle_(req), via);
  }
  return reply_(info_(p.key), via);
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
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, error: 'الملف مشغول، أعد المحاولة' };
  try {
    const db = load_();
    const ops = req.ops || [];
    const idMap = {};
    const done = loadDoneOps_();
    ops.forEach(function (op) { applyOp_(db, op, idMap, done); });
    const synced = syncManager_(db);
    if (ops.length || db.dirty || synced) {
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

/**
 * The answer, in the form the app asked for: JSON, JSONP (callback=…), or a tiny page that
 * hands the answer to the app with postMessage (frame=…), for phones whose browser will not
 * let a page read the answer any other way.
 */
function reply_(o, via) {
  const cb = String((via && via.callback) || '');
  const frame = String((via && via.frame) || '');
  if (/^[\w-]{1,40}$/.test(frame)) {
    const msg = JSON.stringify({ miloudFrame: frame, r: o }).replace(/</g, '\\u003c');
    return HtmlService.createHtmlOutput('<script>window.top.postMessage(' + msg + ', "*");</script>')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
  if (!/^[A-Za-z_$][\w$]{0,63}$/.test(cb)) return json_(o);
  return ContentService.createTextOutput(cb + '(' + JSON.stringify(o) + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/* ------------------------------------------------------------ setup and triggers */

/**
 * Run once from the editor. Makes a safety copy of the manager's file, creates the app
 * file, moves the app's tables out of the manager's file, does the first sync and installs
 * the triggers that keep both files in step. Running it again is harmless.
 */
function setup() {
  const props = PropertiesService.getScriptProperties();
  const mgr = manager_();
  if (!mgr) throw new Error('اكتب معرّف ملف المسيّر في SHEET_ID');
  const tz = mgr.getSpreadsheetTimeZone();
  if (!props.getProperty('BACKUP_ID')) {
    const copy = mgr.copy(mgr.getName() + ' — نسخة احتياطية قبل الربط ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'));
    props.setProperty('BACKUP_ID', copy.getId());
  }
  let created = false;
  if (!props.getProperty('APP_ID')) {
    const book = SpreadsheetApp.create(APP_FILE_NAME);
    book.setSpreadsheetTimeZone(tz);
    props.setProperty('APP_ID', book.getId());
    created = true;
  }
  APP_BOOK_ = null;
  const app = ss_();
  cleanManager_(mgr);
  const db = load_();
  syncManager_(db);
  save_(db);
  buildReport_(db);
  if (created) {
    app.getSheets().forEach(function (sh) {
      const n = sh.getName();
      if ([T_MEMBERS, T_TXNS, T_SETTINGS, T_BASE].indexOf(n) < 0 && n.indexOf(T_REPORT_PREFIX) !== 0) app.deleteSheet(sh);
    });
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const h = t.getHandlerFunction();
    if (h === 'syncNow' || h === 'refreshReport' || h === 'weeklyBackup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(5).create();
  // the report's arrears follow the date: rebuild it every night, even on days with no entry
  ScriptApp.newTrigger('refreshReport').timeBased().everyDays(1).atHour(0).nearMinute(20).create();
  ScriptApp.newTrigger('weeklyBackup').timeBased().onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(1).create();
  ScriptApp.newTrigger('syncNow').forSpreadsheet(mgr.getId()).onEdit().create();
  ScriptApp.newTrigger('syncNow').forSpreadsheet(app.getId()).onEdit().create();
  Logger.log('ملف التطبيق: ' + app.getUrl());
  Logger.log('النسخة الاحتياطية من ملف المسيّر: https://docs.google.com/spreadsheets/d/' + props.getProperty('BACKUP_ID'));
}

/** The app's tables used to live in the manager's file: take them out. */
function cleanManager_(mgr) {
  mgr.getSheets().forEach(function (sh) {
    const n = sh.getName();
    const ours = n === T_SETTINGS || n === T_BASE || n.indexOf(T_REPORT_PREFIX) === 0;
    if (!ours && n !== T_MEMBERS && n !== T_TXNS) return;
    if (ours || sh.getLastRow() <= 1) mgr.deleteSheet(sh);
    else sh.setName(n + ' (قديم)');
  });
}

/** Trigger: every 5 minutes, and after any edit in either file. */
function syncNow(e) {
  EDITOR_ = editorOf_(e);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    const db = load_();
    const changed = syncManager_(db);
    if (changed || db.dirty) {
      save_(db);
      buildReport_(db);
    }
  } finally {
    lock.releaseLock();
  }
}

/** Sync, then rebuild the report even if nothing changed (a new month makes the last one due). Runs every night. */
function refreshReport() {
  syncNow();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    buildReport_(load_());
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------- model */

function load_() {
  const ss = ss_();
  const tz = ss.getSpreadsheetTimeZone();
  const today = toEpochDay_(new Date(), tz);
  const db = { tz: tz, today: today, dirty: false, settingsDirty: false, warnings: [], members: [], txnRows: [], log: [] };
  db.settings = readSettings_(db);

  // members
  const mv = rows_(sheet_(T_MEMBERS, MEMBER_HEADERS), MEMBER_HEADERS.length);
  let written = {};
  try { written = JSON.parse(PropertiesService.getScriptProperties().getProperty('MEMBER_FEES') || '{}'); } catch (e) { written = {}; }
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
    m.fees = parseFees_(r[7], m.monthlyFee);
    const nowP = periodOfDay_(today);
    const nowFee = feeAt_(m, nowP);
    if (nowFee !== m.monthlyFee) {
      // which column did someone change by hand? compare with what the script wrote last
      const was = written[id];
      const typedFee = was ? was[1] === str_(r[7]) && was[0] !== m.monthlyFee
        : !m.fees.some(function (x) { return x[1] === m.monthlyFee; });
      if (typedFee) m.fees = setFeeFrom_(m.fees, nowP, m.monthlyFee); // a new fee, from this month
      else m.monthlyFee = nowFee; // the history changed, or a new fee from it has started
      db.dirty = true;
    }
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
    settings: { fundName: s.fundName, currency: s.currency, defaultFee: s.defaultFee, startPeriod: s.startPeriod, fyStart: s.fyStart },
    members: db.members,
    transactions: validTxns_(db),
    log: readLog_(db),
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
  const src = str_(op.src) || 'التطبيق';
  const by = norm_(op.by).slice(0, 40);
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
      const oldM = i >= 0 ? db.members[i] : null;
      const nowP = periodOfDay_(db.today);
      if (Array.isArray(d.fees) && d.fees.length) {
        m.fees = normFees_(d.fees);
        // an app that sent the old history back with a new fee: the fee counts from this month
        if (feeAt_(m, nowP) !== m.monthlyFee) m.fees = setFeeFrom_(m.fees, nowP, m.monthlyFee);
      } else {
        // an app that only knows one fee (Android): a new fee counts from this month
        const old = i >= 0 ? db.members[i] : null;
        m.fees = old ? setFeeFrom_(old.fees, nowP, m.monthlyFee) : [[0, m.monthlyFee]];
      }
      m.monthlyFee = feeAt_(m, nowP);
      if (i >= 0) db.members[i] = m; else db.members.push(m);
      logMember_(db, src, by, oldM, m);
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
      const old = i >= 0 ? db.txnRows[i].t : null;
      if (i >= 0) db.txnRows[i] = { t: t }; else db.txnRows.push({ t: t });
      if (!old) logTxn_(db, src, by, 'إضافة', t, '');
      else if (txnText_(old) !== txnText_(t)) logTxn_(db, src, by, 'تعديل', t, 'كان: ' + txnText_(old, db));
      if (id > db.maxT) db.maxT = id;
      result = id;
      break;
    }
    case 'deleteTxn': {
      const id = resolveId_(op.id, idMap, done);
      const gone = db.txnRows.filter(function (x) { return x.t && x.t.id === id; })[0];
      db.txnRows = db.txnRows.filter(function (x) { return !(x.t && x.t.id === id); });
      if (gone) logTxn_(db, src, by, 'حذف', gone.t, '');
      break;
    }
    case 'deleteMember': {
      const id = resolveId_(op.id, idMap, done);
      if (validTxns_(db).some(function (t) { return t.memberId === id; })) {
        db.warnings.push('لم يُحذف عضو له عمليات مسجلة');
      } else {
        const goneM = db.members.filter(function (m) { return m.id === id; })[0];
        db.members = db.members.filter(function (m) { return m.id !== id; });
        if (goneM) logMember_(db, src, by, goneM, null);
      }
      break;
    }
    case 'settings': {
      const before = settingsText_(db.settings);
      db.settings.fundName = str_(d.fundName) || db.settings.fundName;
      db.settings.currency = str_(d.currency) || db.settings.currency;
      db.settings.defaultFee = num_(d.defaultFee) || 0;
      db.settings.startPeriod = num_(d.startPeriod) || db.settings.startPeriod;
      db.settingsDirty = true;
      if (settingsText_(db.settings) !== before) {
        db.log.push([new Date(), src, by, 'تعديل الإعدادات', '', '', '', '', 'كان: ' + before + ' ← صار: ' + settingsText_(db.settings), '']);
      }
      break;
    }
    case 'replaceAll': {
      // Replacing everything would erase the manager's newer entries: not allowed any more.
      db.warnings.push('تم تجاهل «رفع كل البيانات»: الجدول مرتبط بملف المسيّر، والبيانات تؤخذ منه');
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
    return [m.id, m.name, m.phone, m.monthlyFee, m.active ? 'نعم' : 'لا', dateOf_(m.joinedEpochDay, tz), m.notes, feesText_(m.fees)];
  });
  writeTable_(msh, mrows, MEMBER_HEADERS.length, null);
  const written = {};
  mrows.forEach(function (r) { written[r[0]] = [r[3], r[7]]; });
  PropertiesService.getScriptProperties().setProperty('MEMBER_FEES', JSON.stringify(written));
  if (mrows.length) {
    msh.getRange(2, 6, mrows.length, 1).setNumberFormat('dd/mm/yyyy');
    msh.getRange(2, 8, mrows.length, 1).setNumberFormat('@');
  }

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
  appendLog_(db);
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

  // Like the manager's sheet (and the apps), a fiscal year is settled as a whole: the fees of its
  // months already over, less everything paid for any of its months. Years run from March here:
  // dues are only counted from startPeriod (March 2024), when the March year began.
  function yearOwed(m, y0) {
    const start = Math.max(s.startPeriod, periodOfDay_(m.joinedEpochDay));
    let due = 0, got = 0;
    for (let p = y0 * 100 + s.fyStart, i = 0; i < 12; i++, p = nextPeriod_(p)) {
      got += paid[m.id + ':' + p] || 0;
      if (p < start || p > prevP || exempt[m.id + ':' + p]) continue;
      due += feeAt_(m, p);
    }
    return Math.max(0, due - got);
  }
  function owed(m, onlyThisYear) {
    if (!m.active) return 0;
    const start = Math.max(s.startPeriod, periodOfDay_(m.joinedEpochDay));
    const y1 = (start % 100) >= s.fyStart ? Math.floor(start / 100) : Math.floor(start / 100) - 1;
    let sum = 0;
    for (let y = onlyThisYear ? fyYear : y1; y <= fyYear; y++) sum += yearOwed(m, y);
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
    const yo = owed(m, true);
    const to = owed(m, false);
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

/* ============================================================ manager's file sync */
//
// The manager's file has one sheet per fiscal year (titles "26-27", "2022-2023", ...):
//   - a grid: one row per member ("الاسم" column), one column per month; cells hold an
//     amount or "معفى"; a "المجموع" row ends the members;
//   - an expenses table ("المبلغ" | "الملاحظات" | "تاريخ الصرف") and a donors table
//     ("المبلغ" | "التاريخ" | "الاسم"), each ended by a "المجموع" line.
// Facts compared between the two files:
//   C  "name|period"      → amount paid for that month, or 'E' (exempt)
//   X  "amount|note|day"  → how many such expenses
//   D  "amount|name|day"  → how many such donations
// A three-way comparison with the state saved after the previous sync (hidden sheet
// «_مزامنة» in the app file) tells which side changed; when both did, the manager wins.

const T_BASE = '_مزامنة';
const EXEMPT = 'معفى';
const FISCAL_MONTHS = {
  'يناير': 1, 'فبراير': 2, 'مارس': 3, 'ابريل': 4, 'أبريل': 4, 'إبريل': 4, 'مايو': 5, 'يونيو': 6,
  'يوليو': 7, 'اغسطس': 8, 'أغسطس': 8, 'سبتمبر': 9, 'اكتوبر': 10, 'أكتوبر': 10, 'نوفمبر': 11,
  'نفمبر': 11, 'دجمبر': 12, 'ديسمبر': 12,
};
const BASE_CHUNK = 40000;

/** Brings both files to the same state. Returns true if the app file's data changed. */
function syncManager_(db) {
  const book = manager_();
  if (!book) return false;
  const st = { db: db, book: book, tz: db.tz, changed: false, base: loadBase_() };
  readManager_(st);
  if (!st.grids.length) {
    db.warnings.push('لم أجد أوراق السنوات في ملف المسيّر');
    return false;
  }
  st.fyStart = latest_(st).months[0] % 100;
  st.fyNow = fiscalYear_(st, periodOfDay_(db.today));
  if (st.fyNow > latest_(st).y0) addYearsUpTo_(st, st.fyNow); // a new fiscal year has started

  syncNames_(st);
  syncMembers_(st);
  syncFees_(st);
  const sheets = st.grids.length;
  syncFacts_(st);
  if (st.grids.length !== sheets) syncFees_(st); // a new year's sheet was added

  st.base.ids = {};
  db.members.forEach(function (m) { st.base.ids[m.id] = m.name; });
  saveBase_(st.base);
  return st.changed;
}

function latest_(st) {
  return st.grids[st.grids.length - 1];
}

function fiscalYear_(st, p) {
  const y = Math.floor(p / 100);
  return p % 100 >= st.fyStart ? y : y - 1;
}

function yearOfTitle_(title) {
  const m = norm_(title).match(/^(\d{2}|\d{4})\s*-\s*(\d{2}|\d{4})$/);
  if (!m) return 0;
  const y = Number(m[1]);
  return y < 100 ? 2000 + y : y;
}

function three_(m, a, b) {
  if (m === a) return { v: m };
  if (m === b) return { v: a, toM: true };
  if (a === b) return { v: m, toA: true };
  return { v: m, toA: true, conflict: true };
}

/* ------------------------------------------------------------ reading the file */

function readManager_(st) {
  st.grids = [];
  st.book.getSheets().forEach(function (sh) {
    const y0 = yearOfTitle_(sh.getName());
    if (!y0) return;
    const g = parseGrid_(sh, y0, st.tz);
    if (g) st.grids.push(g);
  });
  st.grids.sort(function (a, b) { return a.y0 - b.y0; });
}

function reparse_(st, g) {
  const fresh = parseGrid_(g.sheet, g.y0, st.tz);
  st.grids[st.grids.indexOf(g)] = fresh;
  return fresh;
}

function parseGrid_(sh, y0, tz) {
  const values = sh.getDataRange().getValues();
  let hr = -1, nc = -1;
  for (let r = 0; r < values.length && hr < 0; r++) {
    const row = values[r];
    if (!row.some(function (x) { return FISCAL_MONTHS[norm_(x)]; })) continue;
    for (let c = 0; c < row.length; c++) {
      if (norm_(row[c]) === 'الاسم') { hr = r; nc = c; break; }
    }
  }
  if (hr < 0) return null;
  const g = {
    sheet: sh, title: sh.getName(), y0: y0, values: values, hr: hr, nc: nc,
    months: [], colOf: {}, rows: [], byName: {}, feeCol: -1, sumCol: -1, lastRow: -1, totalRow: -1,
  };
  let year = y0, prev = null;
  for (let c = nc - 1; c >= 0; c--) {
    const m = FISCAL_MONTHS[norm_(values[hr][c])];
    if (!m) break;
    if (prev !== null && m < prev) year++;
    prev = m;
    g.months.push(year * 100 + m);
    g.colOf[year * 100 + m] = c;
  }
  if (!g.months.length) return null;
  for (let c = nc + 1; c < values[hr].length; c++) {
    if (norm_(values[hr][c]).indexOf('مستحقات') === 0) { g.feeCol = c; break; }
  }
  for (let c = nc + 1; c < values[hr].length; c++) {
    if (norm_(values[hr][c]).indexOf('إجمالي المستحقات') === 0) { g.sumCol = c; break; }
  }
  for (let r = hr + 1; r < values.length; r++) {
    const name = norm_(values[r][nc]);
    if (name === 'المجموع') { g.totalRow = r; break; }
    if (!name) continue;
    g.rows.push({ r: r, name: name });
    if (g.byName[name] === undefined) g.byName[name] = r;
    g.lastRow = r;
  }
  const lastP = g.months[g.months.length - 1];
  const fallbackDay = dayFromYmd_(Math.floor(lastP / 100), lastP % 100, 1);
  g.X = findBlock_(values, hr, ['الملاحظات', 'تاريخ الصرف'], function (cols) {
    const t = cols['الملاحظات'];
    return { amt: t - 1, text: t, date: cols['تاريخ الصرف'], stop: t };
  }, tz, fallbackDay);
  g.D = findBlock_(values, hr, ['التاريخ', 'الاسم'], function (cols) {
    const d = cols['التاريخ'];
    return { amt: d - 1, text: cols['الاسم'], date: d, stop: d };
  }, tz, fallbackDay);
  return g;
}

/** The table under the row holding all `labels`, down to its "المجموع" line (row `end`). */
function findBlock_(values, gridHeader, labels, layout, tz, fallbackDay) {
  for (let r = gridHeader + 1; r < values.length; r++) {
    const cols = {};
    values[r].forEach(function (v, c) { const k = norm_(v); if (k && cols[k] === undefined) cols[k] = c; });
    if (!labels.every(function (l) { return cols[l] !== undefined; })) continue;
    const b = layout(cols);
    if (b.amt < 0) return null;
    b.first = r + 1;
    b.end = values.length;
    b.items = [];
    for (let i = r + 1; i < values.length; i++) {
      const row = values[i];
      if (norm_(row[b.stop]) === 'المجموع') { b.end = i; break; }
      const raw = [row[b.amt], row[b.text], row[b.date]];
      const amount = num_(row[b.amt]);
      if (!(amount > 0)) {
        // a line without an amount (a note…): not a fact, but it stays where it is
        if (raw.some(function (v) { return v !== '' && v !== null; })) b.items.push({ keep: true, raw: raw });
        continue;
      }
      const day = toEpochDay_(row[b.date], tz);
      b.items.push({ amount: Math.round(amount), text: norm_(row[b.text]), day: day === null ? fallbackDay : day, raw: raw });
    }
    return b;
  }
  return null;
}

function feeFormulas_(g) {
  if (g.feeF || g.feeCol < 0 || !g.rows.length) return g.feeF || {};
  const first = g.rows[0].r;
  const f = g.sheet.getRange(first + 1, g.feeCol + 1, g.lastRow - first + 1, 1).getFormulas();
  g.feeF = {};
  g.rows.forEach(function (row) { g.feeF[row.name] = f[row.r - first][0]; });
  return g.feeF;
}

function feeOf_(formula) {
  const m = String(formula || '').match(/(\d+)\s*\*\s*SUMPRODUCT/i);
  return m ? Number(m[1]) : null;
}

function withFee_(formula, fee) {
  return String(formula).replace(/(\d+)(\s*\*\s*SUMPRODUCT)/i, fee + '$2');
}

/* ------------------------------------------------------------------ the facts */

function managerFacts_(st) {
  const F = { C: {}, X: {}, D: {} };
  st.grids.forEach(function (g) {
    g.rows.forEach(function (row) {
      g.months.forEach(function (p) {
        const v = g.values[row.r][g.colOf[p]];
        const k = row.name + '|' + p;
        if (typeof v === 'number' && v > 0) F.C[k] = (typeof F.C[k] === 'number' ? F.C[k] : 0) + Math.round(v);
        else if (norm_(v) === EXEMPT && F.C[k] === undefined) F.C[k] = 'E';
      });
    });
    [['X', g.X], ['D', g.D]].forEach(function (pair) {
      if (!pair[1]) return;
      pair[1].items.forEach(function (it) {
        if (it.keep) return;
        const k = it.amount + '|' + it.text + '|' + it.day;
        F[pair[0]][k] = (F[pair[0]][k] || 0) + 1;
      });
    });
  });
  return F;
}

/** Can this month / day be written in the manager's file (now, or by adding next year's sheet)? */
function canHoldPeriod_(st, p) {
  const fy = fiscalYear_(st, p);
  return st.grids.some(function (g) { return g.colOf[p] !== undefined; }) || (fy > latest_(st).y0 && fy <= st.fyNow + 1);
}

function canHoldDay_(st, day) {
  const fy = fiscalYear_(st, periodOfDay_(day));
  return st.grids.some(function (g) { return g.y0 === fy; }) || (fy > latest_(st).y0 && fy <= st.fyNow + 1);
}

function appFacts_(st) {
  const db = st.db;
  const names = {};
  db.members.forEach(function (m) { names[m.id] = m.name; });
  const F = { C: {}, X: {}, D: {} };
  validTxns_(db).forEach(function (t) {
    if (t.type === 'CONTRIBUTION' || t.type === 'EXEMPTION') {
      if (!names[t.memberId] || !t.period || !canHoldPeriod_(st, t.period)) return;
      const k = names[t.memberId] + '|' + t.period;
      if (t.type === 'CONTRIBUTION' && t.amount > 0) F.C[k] = (typeof F.C[k] === 'number' ? F.C[k] : 0) + t.amount;
      else if (t.type === 'EXEMPTION' && F.C[k] === undefined) F.C[k] = 'E';
    } else if (t.type === 'EXPENSE' || t.type === 'DONATION') {
      if (!(t.amount > 0) || !canHoldDay_(st, t.epochDay)) return;
      const k = factKey_(st, t, names);
      const kind = t.type === 'EXPENSE' ? 'X' : 'D';
      F[kind][k] = (F[kind][k] || 0) + 1;
    }
  });
  return F;
}

function factKey_(st, t, names) {
  const text = t.type === 'DONATION' && t.memberId ? names[t.memberId] : t.category;
  return t.amount + '|' + norm_(text) + '|' + t.epochDay;
}

/* -------------------------------------------------------------------- members */

/** A member renamed in the app: rename the rows in the manager's file too. */
function syncNames_(st) {
  let renamed = false;
  st.db.members.forEach(function (m) {
    const old = st.base.ids[m.id];
    if (!old || old === m.name) return;
    const has = function (n) { return st.grids.some(function (g) { return g.byName[n] !== undefined; }); };
    if (!has(old) || has(m.name)) return;
    st.grids.forEach(function (g) {
      g.rows.forEach(function (row) {
        if (row.name === old) g.sheet.getRange(row.r + 1, g.nc + 1).setValue(m.name);
      });
    });
    const b = st.base;
    Object.keys(b.C).forEach(function (k) {
      const i = k.lastIndexOf('|');
      if (k.slice(0, i) === old) { b.C[m.name + k.slice(i)] = b.C[k]; delete b.C[k]; }
    });
    ['active'].forEach(function (f) {
      if (b[f][old] !== undefined) { b[f][m.name] = b[f][old]; delete b[f][old]; }
    });
    Object.keys(b.fees).forEach(function (k) {
      const i = k.lastIndexOf('|');
      if (k.slice(0, i) === old) { b.fees[m.name + k.slice(i)] = b.fees[k]; delete b.fees[k]; }
    });
    renamed = true;
  });
  if (renamed) readManager_(st);
}

function syncMembers_(st) {
  const db = st.db;
  const byName = {};
  db.members.forEach(function (m) { byName[m.name] = m; });
  const F = managerFacts_(st);

  // names in the manager's file that the app does not have yet
  st.grids.forEach(function (g) {
    g.rows.forEach(function (row) {
      if (byName[row.name]) return;
      const m = newMemberFrom_(st, row.name, F.C);
      db.members.push(m);
      byName[row.name] = m;
      st.changed = true;
    });
  });

  // active = has a row in this year's sheet
  const g = latest_(st);
  const toAdd = [];
  db.members.forEach(function (m) {
    const mv = g.byName[m.name] !== undefined;
    const bv = st.base.active[m.name];
    let merged = mv;
    if (mv !== m.active) {
      if (m.active) {
        if (bv === true) { m.active = false; st.changed = true; merged = false; } // removed by the manager
        else { toAdd.push(m); merged = true; } // new in the app
      } else if (bv === true) {
        merged = true; // deactivated in the app: the manager's row stays
      } else {
        m.active = true;
        st.changed = true;
      }
    }
    st.base.active[m.name] = merged;
  });
  if (toAdd.length) {
    toAdd.forEach(function (m) { addMemberRow_(st, latest_(st), m.name, m); });
  }
}

/** A member who appears in the manager's file only: same rules as the Excel import. */
function newMemberFrom_(st, name, C) {
  const db = st.db;
  const paid = [], exempt = [];
  Object.keys(C).forEach(function (k) {
    const i = k.lastIndexOf('|');
    if (k.slice(0, i) !== name) return;
    const p = Number(k.slice(i + 1));
    if (C[k] === 'E') exempt.push(p); else paid.push(p);
  });
  paid.sort(function (a, b) { return a - b; });
  const firstPaid = paid.length ? paid[0] : null;
  const before = exempt.filter(function (p) { return firstPaid === null || p < firstPaid; });
  const firstGrid = st.grids.filter(function (g) { return g.byName[name] !== undefined; })[0];
  const firstMonth = firstGrid.months[0];
  let joined;
  if (before.length) joined = nextPeriod_(Math.max.apply(null, before));
  else if (firstPaid !== null) joined = firstMonth < db.settings.startPeriod ? Math.min(firstPaid, firstMonth) : firstPaid;
  else joined = Math.max(db.settings.startPeriod, firstMonth);

  const g = latest_(st);
  let fee = g.byName[name] !== undefined ? feeOf_(feeFormulas_(g)[name]) : null;
  if (!fee) {
    const counts = {};
    const last = st.grids.filter(function (x) { return x.byName[name] !== undefined; }).pop();
    last.months.forEach(function (p) {
      const v = last.values[last.byName[name]][last.colOf[p]];
      if (typeof v === 'number' && v > 0) counts[v] = (counts[v] || 0) + 1;
    });
    const best = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
    fee = best ? Number(best) : db.settings.defaultFee;
  }
  return {
    id: ++db.maxM, name: name, phone: '', monthlyFee: fee || 0, fees: [[0, fee || 0]], active: g.byName[name] !== undefined,
    joinedEpochDay: dayFromYmd_(Math.floor(joined / 100), joined % 100, 1), notes: '',
  };
}

/** Adds a member at the end of a year's list, with the formulas of the row above. */
function addMemberRow_(st, g, name, member) {
  const sh = g.sheet;
  if (g.lastRow < 0) {
    sh.getRange(g.hr + 2, g.nc + 1).setValue(name);
    return reparse_(st, g);
  }
  const L = g.lastRow + 1; // the last member's row (1-based)
  const width = sh.getLastColumn();
  // Insert inside the list so that the totals' ranges grow, copy the last member up,
  // and give the bottom row (which keeps its own formulas) to the new member.
  sh.insertRowBefore(L);
  sh.getRange(L + 1, 1, 1, width).copyTo(sh.getRange(L, 1, 1, width));
  const row = L + 1;
  const formulas = sh.getRange(row, 1, 1, width).getFormulas()[0];
  g.months.forEach(function (p) {
    const c = g.colOf[p];
    if (!formulas[c]) sh.getRange(row, c + 1).setValue('');
  });
  sh.getRange(row, g.nc + 1).setValue(name);
  if (member && g.feeCol >= 0 && formulas[g.feeCol] && feeOf_(formulas[g.feeCol]) !== null) {
    const sig = appFeeSig_(member, g);
    const f = sig[0][1] > 0 ? formulaWithSig_(formulas[g.feeCol], sig) : null;
    if (f) sh.getRange(row, g.feeCol + 1).setFormula(f);
  }
  return reparse_(st, g);
}

/**
 * The monthly fee lives in each year's arrears formula ("500*SUMPRODUCT…"). A fee that
 * changes during a year is written as one term per fee, each limited to its months.
 * Each year of each member is merged on its own: "500" or "500|202701:300".
 */
function syncFees_(st) {
  const nowP = periodOfDay_(st.db.today);
  delete st.base.fee; // older scripts kept one fee per member
  st.db.members.forEach(function (m) {
    st.grids.forEach(function (g) {
      const r = g.byName[m.name];
      if (r === undefined || g.feeCol < 0) return;
      const f = feeFormulas_(g)[m.name];
      const mSig = formulaFeeSig_(f, g);
      if (!mSig) return;
      const ms = sigText_(mSig), as = sigText_(appFeeSig_(m, g));
      const k = m.name + '|' + g.y0;
      const b = st.base.fees[k];
      let v = ms;
      if (b === undefined && st.newSheets && st.newSheets[g.title]) {
        // a year's sheet made just now from last year's: the app's fees for this year
        const nf = ms === as ? null : formulaWithSig_(f, appFeeSig_(m, g));
        if (nf && appFeeSig_(m, g)[0][1] > 0) {
          g.sheet.getRange(r + 1, g.feeCol + 1).setFormula(nf);
          g.feeF[m.name] = nf;
          v = as;
        }
      } else if (b === undefined) {
        // first time: the manager's file is the reference
        if (ms !== as) { applyFeeSig_(m, g, mSig); st.changed = true; }
      } else {
        const res = three_(ms, as, b);
        if (res.conflict) st.db.warnings.push('تعارض في اشتراك «' + m.name + '» لسنة ' + g.title + ': اعتُمد ملف المسيّر');
        if (res.toM) {
          const nf = formulaWithSig_(f, appFeeSig_(m, g));
          if (nf && appFeeSig_(m, g)[0][1] > 0) {
            g.sheet.getRange(r + 1, g.feeCol + 1).setFormula(nf);
            g.feeF[m.name] = nf;
            v = as;
          } else {
            applyFeeSig_(m, g, mSig);
            st.changed = true;
          }
        } else if (res.toA) {
          applyFeeSig_(m, g, mSig);
          st.changed = true;
        }
      }
      st.base.fees[k] = v;
    });
    const cur = feeAt_(m, nowP);
    if (cur !== m.monthlyFee) { m.monthlyFee = cur; st.changed = true; }
  });
}

/** The fees of one year in the app: [[firstMonth, fee], [p, fee], …]. */
function appFeeSig_(m, g) {
  const months = g.months.slice().sort(function (a, b) { return a - b; });
  const sig = [];
  months.forEach(function (p) {
    const f = feeAt_(m, p);
    if (!sig.length) sig.push([months[0], f]);
    else if (sig[sig.length - 1][1] !== f) sig.push([p, f]);
  });
  return sig;
}

/** The fees of one year in the manager's formula, or null if the formula has none. */
function formulaFeeSig_(f, g) {
  const terms = feeTerms_(f);
  if (!terms) return null;
  const first = g.months.slice().sort(function (a, b) { return a - b; })[0];
  const sig = terms.map(function (t) {
    const m = t.inner.match(/>=\s*DATE\((\d{4})[;,]\s*(\d{1,2})[;,]\s*1\)/);
    return [m ? Number(m[1]) * 100 + Number(m[2]) : first, t.fee];
  }).sort(function (a, b) { return a[0] - b[0]; });
  sig[0][0] = first;
  return sig;
}

function sigText_(sig) {
  return sig.map(function (x, i) { return i ? x[0] + ':' + x[1] : String(x[1]); }).join('|');
}

/** Finds the "N*SUMPRODUCT(…)" terms of a formula: [{fee, inner, start, end}]. */
function feeTerms_(f) {
  f = String(f || '');
  const re = /(\d+(?:\.\d+)?)\s*\*\s*SUMPRODUCT\(/gi;
  const out = [];
  let m;
  while ((m = re.exec(f))) {
    let depth = 1, i = re.lastIndex;
    for (; i < f.length && depth; i++) {
      if (f[i] === '(') depth++;
      else if (f[i] === ')') depth--;
    }
    if (depth) return null;
    out.push({ fee: Number(m[1]), inner: f.slice(re.lastIndex, i - 1), start: m.index, end: i });
    re.lastIndex = i;
  }
  return out.length ? out : null;
}

/** The same formula, with one "fee*SUMPRODUCT" term per fee of `sig`. Null if it cannot. */
function formulaWithSig_(f, sig) {
  const terms = feeTerms_(f);
  if (!terms) return null;
  const MONTH = /DATE\(\d{4}[;,]\s*\d+\s*-\s*COLUMN\([^)]*\)[;,]\s*1\)/;
  const OURS = /\*\((DATE\(\d{4}[;,]\s*\d+\s*-\s*COLUMN\([^)]*\)[;,]\s*1\))(>=|<)DATE\(\d{4}[;,]\s*\d{1,2}[;,]\s*1\)\)/g;
  const base = terms[0].inner.replace(OURS, '');
  const prefix = String(f).slice(0, terms[0].start);
  const tail = String(f).slice(terms[terms.length - 1].end);
  if (sig.length === 1) return prefix + sig[0][1] + '*SUMPRODUCT(' + base + ')' + tail;
  const d = base.match(MONTH);
  if (!d) return null;
  const sep = d[0].indexOf(';') >= 0 ? ';' : ',';
  const date = function (p) { return 'DATE(' + Math.floor(p / 100) + sep + (p % 100) + sep + '1)'; };
  const parts = sig.map(function (x, i) {
    let cond = '';
    if (i > 0) cond += '*(' + d[0] + '>=' + date(x[0]) + ')';
    if (i < sig.length - 1) cond += '*(' + d[0] + '<' + date(sig[i + 1][0]) + ')';
    return x[1] + '*SUMPRODUCT(' + base + cond + ')';
  });
  return prefix + parts.join('+') + tail;
}

/** Puts one year's fees (from the manager's file) into the member's fee history. */
function applyFeeSig_(m, g, sig) {
  const months = g.months.slice().sort(function (a, b) { return a - b; });
  const first = months[0], after = nextPeriod_(months[months.length - 1]);
  const keepAfter = feeAt_(m, after);
  let fees = (m.fees && m.fees.length ? m.fees : [[0, m.monthlyFee]])
    .filter(function (x) { return x[0] < first || x[0] >= after; });
  sig.forEach(function (x) { fees.push([x[0], x[1]]); });
  if (!fees.some(function (x) { return x[0] === after; })) fees.push([after, keepAfter]);
  m.fees = normFees_(fees);
}

/* ------------------------------------------------------------- fee history */

/** "500; 2027-01=300" → [[0, 500], [202701, 300]] */
function parseFees_(v, fallback) {
  const out = [];
  String(v || '').split(/[;؛,،\n]/).forEach(function (part) {
    const s = norm_(part);
    if (!s) return;
    const m = s.match(/^(\d{4})-(\d{1,2})\s*=\s*(\d+)$/);
    if (m) out.push([Number(m[1]) * 100 + Number(m[2]), Number(m[3])]);
    else if (/^\d+$/.test(s)) out.push([0, Number(s)]);
  });
  if (!out.length || out.every(function (x) { return x[0] > 0; })) out.push([0, fallback || 0]);
  return normFees_(out);
}

function feesText_(fees) {
  return (fees || []).map(function (x) { return x[0] ? periodText_(x[0]) + '=' + x[1] : String(x[1]); }).join('; ');
}

/** Sorted by month, one entry per month, no entry that repeats the fee before it. */
function normFees_(fees) {
  const by = {};
  fees.forEach(function (x) {
    const p = Number(x[0]) || 0, f = Math.max(0, Math.round(Number(x[1]) || 0));
    by[p] = f;
  });
  const keys = Object.keys(by).map(Number).sort(function (a, b) { return a - b; });
  const out = [];
  keys.forEach(function (p) {
    if (!out.length) out.push([0, by[p]]);
    else if (out[out.length - 1][1] !== by[p]) out.push([p, by[p]]);
  });
  return out.length ? out : [[0, 0]];
}

function feeAt_(m, p) {
  const fees = m.fees && m.fees.length ? m.fees : [[0, m.monthlyFee || 0]];
  let f = fees[0][1];
  fees.forEach(function (x) { if (x[0] <= p) f = x[1]; });
  return f;
}

function setFeeFrom_(fees, from, fee) {
  const base = fees && fees.length ? fees : [[0, fee]];
  return normFees_(base.filter(function (x) { return x[0] < from; }).concat([[from, fee]]));
}

/* ---------------------------------------------------------------- the facts sync */

function syncFacts_(st) {
  const db = st.db;
  const FM = managerFacts_(st);
  const FA = appFacts_(st);
  const base = st.base;
  const byName = {};
  db.members.forEach(function (m) { byName[m.name] = m; });

  // contributions and exemptions
  const cellWrites = [];
  const keysC = union_(FM.C, FA.C, base.C);
  const newC = {};
  keysC.forEach(function (k) {
    const m = FM.C[k] === undefined ? null : FM.C[k];
    const a = FA.C[k] === undefined ? null : FA.C[k];
    const res = three_(m, a, base.C[k] === undefined ? null : base.C[k]);
    const i = k.lastIndexOf('|');
    const name = k.slice(0, i), p = Number(k.slice(i + 1));
    if (res.conflict) db.warnings.push('تعارض في «' + name + '» شهر ' + periodText_(p) + ': اعتُمد ملف المسيّر');
    if (res.toA) setAppMonth_(st, byName[name], p, res.v);
    if (res.toM) cellWrites.push({ name: name, p: p, v: res.v, k: k });
    if (res.v !== null) newC[k] = res.v;
  });

  // expenses and donations
  const blockChanges = [];
  const newX = {}, newD = {};
  [['X', newX, 'EXPENSE'], ['D', newD, 'DONATION']].forEach(function (kind) {
    const K = kind[0];
    union_(FM[K], FA[K], base[K]).forEach(function (k) {
      const res = three_(FM[K][k] || 0, FA[K][k] || 0, base[K][k] || 0);
      if (res.conflict) db.warnings.push('تعارض في ' + (K === 'X' ? 'مصروف' : 'تبرع') + ' (' + k.split('|')[1] + '): اعتُمد ملف المسيّر');
      if (res.toA) setAppItems_(st, kind[2], k, res.v - (FA[K][k] || 0));
      if (res.toM) blockChanges.push({ K: K, k: k, delta: res.v - (FM[K][k] || 0) });
      if (res.v) kind[1][k] = res.v;
    });
  });

  writeCells_(st, cellWrites, FM.C, byName);
  writeBlocks_(st, blockChanges);

  base.C = newC;
  base.X = newX;
  base.D = newD;
}

function union_() {
  const seen = {};
  const out = [];
  Array.prototype.forEach.call(arguments, function (o) {
    Object.keys(o).forEach(function (k) { if (!seen[k]) { seen[k] = true; out.push(k); } });
  });
  return out;
}

/* ---------------------------------------------------------- writing the app file */

function setAppMonth_(st, member, p, v) {
  const db = st.db;
  if (!member) return;
  let day = null, note = '', was = null;
  db.txnRows = db.txnRows.filter(function (x) {
    const t = x.t;
    if (!t || t.memberId !== member.id || t.period !== p || (t.type !== 'CONTRIBUTION' && t.type !== 'EXEMPTION')) return true;
    if (t.type === 'CONTRIBUTION' && (day === null || t.epochDay < day)) { day = t.epochDay; note = t.note; }
    if (t.type === 'EXEMPTION') { if (was === null) was = 'E'; } else was = (typeof was === 'number' ? was : 0) + t.amount;
    return false;
  });
  const shown = function (v) { return v === 'E' ? 'معفى' : String(v); };
  if (day === null) day = Math.min(dayFromYmd_(Math.floor(p / 100), p % 100, 1), db.today);
  const fromFile = 'ملف المسيّر';
  if (v !== null) {
    const t = {
      id: ++db.maxT, type: v === 'E' ? 'EXEMPTION' : 'CONTRIBUTION', amount: v === 'E' ? 0 : v,
      epochDay: day, memberId: member.id, period: p, category: '', note: v === 'E' ? '' : note,
    };
    db.txnRows.push({ t: t });
    if (was === null) logTxn_(db, fromFile, EDITOR_, 'إضافة', t, '');
    else if (shown(was) !== shown(v)) logTxn_(db, fromFile, EDITOR_, 'تعديل', t, 'كان: ' + shown(was));
  } else if (was !== null) {
    logTxn_(db, fromFile, EDITOR_, 'حذف', {
      id: '', type: was === 'E' ? 'EXEMPTION' : 'CONTRIBUTION', amount: was === 'E' ? 0 : was,
      epochDay: day, memberId: member.id, period: p, category: '', note: '',
    }, '');
  }
  st.changed = true;
}

function setAppItems_(st, type, k, delta) {
  const db = st.db;
  const parts = k.split('|');
  const amount = Number(parts[0]), text = parts.slice(1, parts.length - 1).join('|'), day = Number(parts[parts.length - 1]);
  if (delta > 0) {
    for (let i = 0; i < delta; i++) {
      const t = { id: ++db.maxT, type: type, amount: amount, epochDay: day, memberId: null, period: null, category: text, note: '' };
      db.txnRows.push({ t: t });
      logTxn_(db, 'ملف المسيّر', EDITOR_, 'إضافة', t, '');
    }
  } else if (delta < 0) {
    const names = {};
    db.members.forEach(function (m) { names[m.id] = m.name; });
    let left = -delta;
    for (let i = db.txnRows.length - 1; i >= 0 && left > 0; i--) {
      const t = db.txnRows[i].t;
      if (t && t.type === type && factKey_(st, t, names) === k) { db.txnRows.splice(i, 1); left--; logTxn_(db, 'ملف المسيّر', EDITOR_, 'حذف', t, ''); }
    }
  }
  st.changed = true;
}

/* ------------------------------------------------------ writing the manager's file */

function gridForPeriod_(st, p) {
  const fy = fiscalYear_(st, p);
  if (fy > latest_(st).y0) addYearsUpTo_(st, fy);
  const all = st.grids.filter(function (g) { return g.colOf[p] !== undefined; });
  return all.filter(function (g) { return g.y0 === fy; })[0] || all[all.length - 1] || null;
}

function gridForDay_(st, day) {
  const fy = fiscalYear_(st, periodOfDay_(day));
  if (fy > latest_(st).y0) addYearsUpTo_(st, fy);
  return st.grids.filter(function (g) { return g.y0 === fy; })[0] || null;
}

function writeCells_(st, writes, FMC, byName) {
  if (!writes.length) return;
  // first the sheets and rows that are missing
  writes.forEach(function (w) {
    let g = gridForPeriod_(st, w.p);
    if (g && g.byName[w.name] === undefined) {
      const m = byName[w.name];
      addMemberRow_(st, g, w.name, m);
    }
  });
  writes.forEach(function (w) {
    const g = gridForPeriod_(st, w.p);
    if (!g || g.byName[w.name] === undefined) return;
    // the same month may also sit in another year's sheet: this cell holds the rest
    let other = 0;
    st.grids.forEach(function (x) {
      if (x === g || x.byName[w.name] === undefined || x.colOf[w.p] === undefined) return;
      const v = x.values[x.byName[w.name]][x.colOf[w.p]];
      if (typeof v === 'number') other += v;
    });
    let v = w.v === 'E' ? EXEMPT : w.v === null ? '' : w.v - other;
    if (typeof v === 'number' && v <= 0) v = '';
    const r = g.byName[w.name], c = g.colOf[w.p];
    g.sheet.getRange(r + 1, c + 1).setValue(v);
    g.values[r][c] = v;
  });
}

function writeBlocks_(st, changes) {
  if (!changes.length) return;
  // group by sheet: removals come out of the sheets that hold the item, newest year first
  const plans = [];
  const planOf = function (g, K) {
    let p = plans.filter(function (x) { return x.g.sheet.getName() === g.sheet.getName() && x.K === K; })[0];
    if (!p) {
      p = { g: g, K: K, items: g[K].items.slice(), add: [] };
      plans.push(p);
    }
    return p;
  };
  changes.forEach(function (ch) {
    const parts = ch.k.split('|');
    const day = Number(parts[parts.length - 1]);
    if (ch.delta > 0) {
      const g = gridForDay_(st, day);
      if (!g || !g[ch.K]) { st.db.warnings.push('لا مكان في ملف المسيّر لـ ' + parts[1]); return; }
      const p = planOf(g, ch.K);
      for (let i = 0; i < ch.delta; i++) {
        p.add.push({
          amount: Number(parts[0]), day: day, raw: null,
          text: parts.slice(1, parts.length - 1).join('|'),
        });
      }
    } else {
      let left = -ch.delta;
      const same = function (it) { return !it.keep && it.amount + '|' + it.text + '|' + it.day === ch.k; };
      st.grids.slice().reverse().forEach(function (g) {
        if (!left || !g[ch.K] || !g[ch.K].items.some(same)) return;
        const p = planOf(g, ch.K);
        for (let i = p.items.length - 1; i >= 0 && left > 0; i--) {
          if (same(p.items[i])) { p.items.splice(i, 1); left--; }
        }
      });
    }
  });
  plans.forEach(function (p) {
    p.add.sort(function (a, b) { return a.day - b.day; });
    writeBlock_(st, p.g.sheet.getName(), p.K, p.items.concat(p.add));
  });
}

/** Rewrites a table with `items`, adding lines inside it when it is full. */
function writeBlock_(st, title, K, items) {
  let g = st.grids.filter(function (x) { return x.sheet.getName() === title; })[0];
  let b = g[K];
  const cap = b.end - b.first;
  if (items.length > cap) {
    const n = items.length - cap;
    // inside the table (before its last line) so that its total's range grows
    g.sheet.insertRowsBefore(cap > 0 ? b.end : b.end + 1, n);
    g = reparse_(st, g);
    b = g[K];
  }
  const rows = b.end - b.first;
  if (rows <= 0) return;
  const cols = [[], [], []];
  for (let i = 0; i < rows; i++) {
    const it = items[i];
    let row;
    if (!it) row = ['', '', ''];
    else if (it.raw) row = it.raw;
    else row = [it.amount, it.text, dateOf_(it.day, st.tz)];
    cols[0].push([row[0]]);
    cols[1].push([row[1]]);
    cols[2].push([row[2]]);
  }
  g.sheet.getRange(b.first + 1, b.amt + 1, rows, 1).setValues(cols[0]);
  g.sheet.getRange(b.first + 1, b.text + 1, rows, 1).setValues(cols[1]);
  g.sheet.getRange(b.first + 1, b.date + 1, rows, 1).setValues(cols[2]);
  reparse_(st, g);
}

/* ------------------------------------------------------------- a new year's sheet */

function addYearsUpTo_(st, fy) {
  while (latest_(st).y0 < fy) addYearSheet_(st);
}

/** Copies the last year's sheet: same layout and formulas, empty months and tables. */
function addYearSheet_(st) {
  const src = latest_(st);
  const prev = st.grids.length > 1 ? st.grids[st.grids.length - 2] : null;
  const y0 = src.y0 + 1;
  const long = /^\d{4}/.test(norm_(src.title));
  const title = long ? y0 + '-' + (y0 + 1) : pad_(y0 % 100) + '-' + pad_((y0 + 1) % 100);
  if (!st.book.getSheetByName(title)) {
    st.newSheets = st.newSheets || {};
    st.newSheets[title] = true;
    const sh = src.sheet.copyTo(st.book);
    sh.setName(title);
    const range = sh.getDataRange();
    const formulas = range.getFormulas();
    const values = range.getValues();
    const span = src.y0 + '-' + (src.y0 + 1);
    const firstRow = src.rows.length ? src.rows[0].r + 1 : src.hr + 2;
    const lastRow = src.lastRow + 1;
    const esc = function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
    for (let r = 0; r < formulas.length; r++) {
      for (let c = 0; c < formulas[r].length; c++) {
        const f = formulas[r][c];
        if (!f) {
          if (typeof values[r][c] === 'string' && values[r][c].indexOf(span) >= 0) {
            sh.getRange(r + 1, c + 1).setValue(values[r][c].replace(span, y0 + '-' + (y0 + 1)));
          }
          continue;
        }
        let f2 = f;
        if (c === src.feeCol) {
          // a fee that changed during the year: the new year starts with the last one
          const terms = feeTerms_(f2);
          if (terms && terms.length > 1) {
            const sig = formulaFeeSig_(f2, src);
            f2 = formulaWithSig_(f2, [[0, sig[sig.length - 1][1]]]) || f2;
          }
        }
        f2 = f2.replace(new RegExp('DATE\\(' + src.y0 + '([;,])', 'g'), 'DATE(' + y0 + '$1');
        if (prev) {
          // what pointed at the year before now points at the year just ended
          f2 = f2.split("'" + prev.title + "'!").join("'" + src.title + "'!");
          f2 = f2.replace(new RegExp("('" + esc(src.title) + "'!\\$?[A-Z]+\\$?)(\\d+)(:\\$?[A-Z]+\\$?)(\\d+)", 'g'),
            function (all, a, r1, b) { return a + firstRow + b + lastRow; });
        }
        if (c === src.sumCol && src.feeCol >= 0 && src.sumCol >= 0) {
          // the total of all years: this year's arrears + the TOTAL of the year just ended
          // (that one already holds every year before it), not only its own year
          const from = colLetter_(src.feeCol + 1), to = colLetter_(src.sumCol + 1);
          f2 = f2.replace(new RegExp("('" + esc(src.title) + "'!\\$?)" + from + "(\\$?\\d+:\\$?)" + from + "(\\$?\\d+)", 'g'),
            '$1' + to + '$2' + to + '$3');
        }
        if (f2 !== f) sh.getRange(r + 1, c + 1).setFormula(f2);
      }
    }
    // empty months and tables (values only: formulas stay)
    const clear = function (r1, r2, c) {
      for (let r = r1; r < r2; r++) if (!formulas[r][c] && values[r][c] !== '') sh.getRange(r + 1, c + 1).setValue('');
    };
    const mcols = src.months.map(function (p) { return src.colOf[p]; });
    const c1 = Math.min.apply(null, mcols), c2 = Math.max.apply(null, mcols);
    let plain = true;
    src.rows.forEach(function (row) { for (let c = c1; c <= c2; c++) if (formulas[row.r][c]) plain = false; });
    if (plain && src.rows.length) sh.getRange(firstRow, c1 + 1, lastRow - firstRow + 1, c2 - c1 + 1).clearContent();
    else src.rows.forEach(function (row) { mcols.forEach(function (c) { clear(row.r, row.r + 1, c); }); });
    ['X', 'D'].forEach(function (K) {
      const b = src[K];
      if (!b) return;
      [b.amt, b.text, b.date].forEach(function (c) { clear(b.first, b.end, c); });
    });
  }
  readManager_(st);
}

/* ------------------------------------------------------------- the saved state */

function loadBase_() {
  const sh = ss_().getSheetByName(T_BASE);
  let raw = '';
  if (sh && sh.getLastRow() > 0) {
    raw = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(function (r) { return String(r[0] || '').slice(1); }).join('');
  }
  let b = {};
  try { b = raw ? JSON.parse(raw) : {}; } catch (e) { b = {}; }
  ['C', 'X', 'D', 'active', 'fees', 'ids'].forEach(function (k) { b[k] = b[k] || {}; });
  Object.defineProperty(b, 'loaded', { value: raw, enumerable: false });
  return b;
}

function saveBase_(b) {
  // keys in a fixed order, so that the same state always gives the same text
  const sorted = {};
  Object.keys(b).sort().forEach(function (k) {
    const o = b[k], x = {};
    Object.keys(o).sort().forEach(function (kk) { x[kk] = o[kk]; });
    sorted[k] = x;
  });
  const s = JSON.stringify(sorted);
  if (s === b.loaded) return;
  const book = ss_();
  let sh = book.getSheetByName(T_BASE);
  if (!sh) {
    sh = book.insertSheet(T_BASE);
    sh.hideSheet();
  }
  const rows = [];
  // each piece starts with "#" so that no cell is ever read as a formula
  for (let i = 0; i < s.length; i += BASE_CHUNK) rows.push(['#' + s.slice(i, i + BASE_CHUNK)]);
  sh.clear();
  sh.getRange(1, 1, rows.length, 1).setNumberFormat('@').setValues(rows);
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
  } else {
    // a sheet made by an older script: add the headers of new columns
    const top = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    if (top.some(function (v, i) { return v === '' && headers[i]; })) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers.map(function (h, i) { return top[i] === '' ? h : top[i]; })])
        .setFontWeight('bold').setBackground('#c8e6c9');
    }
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
  const raw = PropertiesService.getScriptProperties().getProperty('doneOps');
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
  PropertiesService.getScriptProperties().setProperty('doneOps', JSON.stringify(list));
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

function colLetter_(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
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

/* ------------------------------------------------------------ weekly backup */

// The folder «أرشيف صندوق أهل ميلود» in Drive. Every week a copy of both files goes into its
// «نسخ أسبوعية» folder. Nothing is ever deleted.
const ARCHIVE_FOLDER_ID = '1RkVI5kB_JRaa-ICvuZ7Y5jgk0KoUSphc';

function weeklyBackup() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('الملف مشغول بالمزامنة، أعد المحاولة');
  try {
    const parent = DriveApp.getFolderById(ARCHIVE_FOLDER_ID);
    const found = parent.getFoldersByName('نسخ أسبوعية');
    const folder = found.hasNext() ? found.next() : parent.createFolder('نسخ أسبوعية');
    const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    [SHEET_ID, PropertiesService.getScriptProperties().getProperty('APP_ID')].forEach(function (id) {
      if (!id) return;
      const file = DriveApp.getFileById(id);
      const name = file.getName() + ' — نسخة ' + day;
      if (!folder.getFilesByName(name).hasNext()) file.makeCopy(name, folder); // once a day at most
    });
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ the log */

/** The name part of the editor's address, when an edit trigger gives one (it often does not). */
function editorOf_(e) {
  try {
    const u = e && e.user;
    const mail = u ? String(typeof u.getEmail === 'function' ? u.getEmail() : u.email || u) : '';
    return mail.split('@')[0].slice(0, 40);
  } catch (err) {
    return '';
  }
}

function memberName_(db, id) {
  const m = db.members.filter(function (x) { return x.id === id; })[0];
  return m ? m.name : '';
}

/** «500 • 01/12/2026 • عن 2026-12 • بند • ملاحظة»: what a change is compared on. */
function txnText_(t, db) {
  const parts = [t.type === 'EXEMPTION' ? 'معفى' : String(t.amount)];
  if (t.epochDay !== null && t.epochDay !== undefined) {
    const d = new Date(t.epochDay * 86400000);
    parts.push(pad_(d.getUTCDate()) + '/' + pad_(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear());
  }
  if (t.period) parts.push('عن ' + periodText_(t.period));
  if (t.category) parts.push(t.category);
  if (t.note) parts.push(t.note);
  if (t.memberId) parts.push(db ? memberName_(db, t.memberId) : '#' + t.memberId);
  return parts.join(' • ');
}

function logTxn_(db, src, by, action, t, details) {
  db.log.push([
    new Date(), src, by || '', action, TYPES[t.type] || t.type, t.memberId ? memberName_(db, t.memberId) : '',
    t.period ? periodText_(t.period) : '', t.type === 'EXEMPTION' ? '' : t.amount,
    [t.category, t.note, details].filter(function (x) { return x; }).join(' — '), t.id || '',
  ]);
}

function logMember_(db, src, by, before, after) {
  const show = function (m) {
    return 'الاسم ' + m.name + '، الهاتف ' + (m.phone || '—') + '، الاشتراك ' + m.monthlyFee + (m.active ? '' : '، موقوف');
  };
  let action, details;
  if (!before) { action = 'عضو جديد'; details = show(after); }
  else if (!after) { action = 'حذف عضو'; details = show(before); }
  else {
    if (show(before) === show(after) && feesText_(before.fees) === feesText_(after.fees)) return;
    action = 'تعديل عضو';
    details = 'كان: ' + show(before) + ' ← صار: ' + show(after);
    if (feesText_(before.fees) !== feesText_(after.fees)) details += ' (سجل الاشتراك: ' + feesText_(after.fees) + ')';
  }
  const m = after || before;
  db.log.push([new Date(), src, by || '', action, 'عضو', m.name, '', m.monthlyFee, details, m.id]);
}

function settingsText_(s) {
  return s.fundName + '، ' + s.currency + '، الاشتراك الافتراضي ' + s.defaultFee + '، بداية المتأخرات ' + periodText_(s.startPeriod);
}

function appendLog_(db) {
  if (!db.log.length) return;
  const sh = sheet_(T_LOG, LOG_HEADERS);
  const start = Math.max(sh.getLastRow(), 1) + 1;
  sh.getRange(start, 1, db.log.length, LOG_HEADERS.length).setValues(db.log);
  sh.getRange(start, 1, db.log.length, 1).setNumberFormat('dd/mm/yyyy hh:mm');
  sh.getRange(start, 7, db.log.length, 1).setNumberFormat('@');
  db.log = [];
}

/** The latest lines, newest first, for the apps. */
function readLog_(db) {
  const sh = ss_().getSheetByName(T_LOG);
  if (!sh) return [];
  const last = sh.getLastRow();
  if (last < 2) return [];
  const n = Math.min(LOG_SEND, last - 1);
  return sh.getRange(last - n + 1, 1, n, LOG_HEADERS.length).getValues().reverse().map(function (r) {
    return {
      at: r[0] instanceof Date ? r[0].getTime() : 0, src: str_(r[1]), by: str_(r[2]), action: str_(r[3]),
      type: str_(r[4]), member: str_(r[5]), period: toPeriod_(r[6], db.tz), amount: num_(r[7]) || 0,
      text: str_(r[8]), id: num_(r[9]) || null,
    };
  });
}
