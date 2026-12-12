"""Convert the fund's Excel workbook (one sheet per year) into a backup file
that the app restores via Settings > "استعادة نسخة احتياطية".

Usage: python3 tools/excel_to_backup.py fund.xlsx backup.json [--start 202503] [--check]

Sheet layout expected (as in the fund's workbook):
  - a header row containing "الاسم", with Arabic month names to its right-to-left
    (chronological order: the column next to "الاسم" is the first month);
  - one row per member until the "المجموع" row; cells are amounts or "معفى";
  - an expenses table: columns "المبلغ" / "الملاحظات" / "تاريخ الصرف";
  - a donors table: columns "المبلغ" / "التاريخ" / "الاسم".
Sheet titles give the starting year: "2022-2023", "24-25", ...
"""
import argparse
import datetime as dt
import json
import re
import sys
from collections import Counter, defaultdict

import openpyxl

MONTHS = {
    "يناير": 1, "فبراير": 2, "مارس": 3, "ابريل": 4, "أبريل": 4, "إبريل": 4, "مايو": 5,
    "يونيو": 6, "يوليو": 7, "اغسطس": 8, "أغسطس": 8, "سبتمبر": 9, "اكتوبر": 10,
    "أكتوبر": 10, "نوفمبر": 11, "نفمبر": 11, "دجمبر": 12, "ديسمبر": 12,
}
EXEMPT = "معفى"


def norm(v):
    return re.sub(r"\s+", " ", str(v)).strip() if v is not None else ""


def start_year(title):
    first = re.findall(r"\d+", title)[0]
    y = int(first)
    return y + 2000 if y < 100 else y


def period_add(p, n):
    y, m = divmod(p, 100)
    m += n
    while m > 12:
        m -= 12
        y += 1
    return y * 100 + m


def epoch_day(d):
    return (d - dt.date(1970, 1, 1)).days


def parse_sheet(ws):
    rows = [[c for c in r] for r in ws.iter_rows()]
    out = {"title": ws.title, "members": [], "expenses": [], "donations": []}
    # --- contributions grid
    hdr = None
    for r in rows:
        for c in r:
            if norm(c.value) == "الاسم" and any(norm(x.value) in MONTHS for x in r):
                hdr = (c.row, c.column)
                break
        if hdr:
            break
    if not hdr:
        raise ValueError(f"sheet {ws.title}: header not found")
    hrow, name_col = hdr
    y0 = start_year(ws.title)
    month_cols = []  # (column, period) chronological
    col = name_col - 1
    year = y0
    prev_m = None
    while col >= 1:
        label = norm(ws.cell(hrow, col).value)
        if label not in MONTHS:
            break
        m = MONTHS[label]
        if prev_m is not None and m < prev_m:
            year += 1
        prev_m = m
        month_cols.append((col, year * 100 + m))
        col -= 1
    r = hrow + 1
    while r <= ws.max_row:
        name = norm(ws.cell(r, name_col).value)
        if name == "المجموع":
            break
        if name:
            cells = {}
            for c, p in month_cols:
                v = ws.cell(r, c).value
                if isinstance(v, (int, float)) and v > 0:
                    cells[p] = int(round(v))
                elif norm(v) == EXEMPT:
                    cells[p] = EXEMPT
            out["members"].append((name, cells, r))
        r += 1
    out["months"] = [p for _, p in month_cols]
    out["name_col"] = name_col
    out["header_row"] = hrow

    # --- expenses & donations tables
    for row in rows:
        labels = {norm(c.value): c.column for c in row if c.value is not None}
        if "الملاحظات" in labels and "تاريخ الصرف" in labels:
            amt_col, note_col, date_col = labels["الملاحظات"] - 1, labels["الملاحظات"], labels["تاريخ الصرف"]
            rr = row[0].row + 1
            while rr <= ws.max_row:
                a, n, d = ws.cell(rr, amt_col).value, ws.cell(rr, note_col).value, ws.cell(rr, date_col).value
                if norm(n) == "المجموع" or norm(ws.cell(rr, amt_col + 1).value) == "المجموع":
                    break
                if isinstance(a, (int, float)) and a > 0:
                    out["expenses"].append((int(round(a)), norm(n), d))
                rr += 1
        if "التاريخ" in labels and "الاسم" in labels:
            dcol = labels["التاريخ"]
            amt_col, name_col2 = dcol - 1, labels["الاسم"]
            rr = row[0].row + 1
            while rr <= ws.max_row:
                a = ws.cell(rr, amt_col).value
                if norm(ws.cell(rr, dcol).value) == "المجموع":
                    break
                if isinstance(a, (int, float)) and a > 0:
                    out["donations"].append((int(round(a)), norm(ws.cell(rr, name_col2).value), ws.cell(rr, dcol).value))
                rr += 1
    return out


def as_date(v, fallback):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    return fallback


def build(path, start_period, today):
    wb = openpyxl.load_workbook(path, data_only=True)
    sheets = [parse_sheet(ws) for ws in wb.worksheets]
    order, cells, last_seen = [], defaultdict(dict), {}
    for s in sheets:
        for name, c, _ in s["members"]:
            if name not in order:
                order.append(name)
            for p, v in c.items():
                prev = cells[name].get(p)
                if isinstance(prev, int) and isinstance(v, int):
                    cells[name][p] = prev + v  # same month listed in two sheets: both were collected
                elif v != EXEMPT or prev is None:
                    cells[name][p] = v
            last_seen[name] = s

    members, txns = [], []
    today_day = epoch_day(today)
    for i, name in enumerate(order, 1):
        c = cells[name]
        paid = sorted(p for p, v in c.items() if isinstance(v, int))
        first_paid = paid[0] if paid else None
        exempt_before = [p for p, v in c.items() if v == EXEMPT and (first_paid is None or p < first_paid)]
        if exempt_before:
            joined = period_add(max(exempt_before), 1)
        elif first_paid:
            first_sheet = next(s for s in sheets if any(n == name for n, _, _ in s["members"]))
            joined = min(first_paid, first_sheet["months"][0]) if first_sheet["months"][0] < start_period else first_paid
        else:
            joined = start_period
        # fee: most common amount in the most recent sheet that has payments for this member
        fee = 0
        for s in reversed(sheets):
            row = next((cc for n, cc, _ in s["members"] if n == name), None)
            vals = [v for v in (row or {}).values() if isinstance(v, int)]
            if vals:
                fee = Counter(vals).most_common(1)[0][0]
                break
        y, m = divmod(joined, 100)
        members.append({
            "id": i, "name": name, "phone": "", "monthlyFee": fee, "active": True,
            "joinedEpochDay": epoch_day(dt.date(y, m, 1)), "notes": "",
        })
        for p, v in sorted(c.items()):
            y, m = divmod(p, 100)
            day = min(epoch_day(dt.date(y, m, 1)), today_day)
            if isinstance(v, int):
                txns.append({"type": "CONTRIBUTION", "amount": v, "epochDay": day, "memberId": i,
                             "period": p, "category": "", "note": "من ملف Excel"})
            elif p >= joined:
                txns.append({"type": "EXEMPTION", "amount": 0, "epochDay": day, "memberId": i,
                             "period": p, "category": "", "note": "من ملف Excel"})
    for s in sheets:
        last_month = s["months"][-1]
        y, m = divmod(last_month, 100)
        fallback = dt.date(y, m, 1)
        for a, note, d in s["expenses"]:
            txns.append({"type": "EXPENSE", "amount": a, "epochDay": epoch_day(as_date(d, fallback)),
                         "memberId": None, "period": None, "category": note, "note": f"من ملف Excel ({s['title']})"})
        for a, who, d in s["donations"]:
            txns.append({"type": "DONATION", "amount": a, "epochDay": epoch_day(as_date(d, fallback)),
                         "memberId": None, "period": None, "category": who, "note": f"من ملف Excel ({s['title']})"})
    for k, t in enumerate(txns, 1):
        t["id"] = k
    backup = {
        "app": "sandouk-milouz", "version": 1,
        "settings": {"fundName": "صندوق أهل ميلود", "currency": "أوقية",
                     "defaultFee": 100, "startPeriod": start_period},
        "members": members, "transactions": txns,
    }
    return backup, sheets, wb


def check(backup, sheets, wb, start_period, through):
    """Compare totals and arrears with the workbook's own figures."""
    ok = True
    txns = backup["transactions"]
    for s, ws in zip(sheets, wb.worksheets):
        months = set(s["months"])
        contrib = sum(v for _, c, _ in s["members"] for v in c.values() if isinstance(v, int))
        exp = sum(a for a, _, _ in s["expenses"])
        # workbook summary cells: row 2, under "الاشتراكات" / "المصاريف"
        want = {norm(ws.cell(1, c).value): ws.cell(2, c).value for c in range(1, ws.max_column + 1)}
        print(f"{s['title']}: months {min(months)}-{max(months)} contributions {contrib} (sheet {want.get('الاشتراكات')})"
              f" expenses {exp} (sheet {want.get('المصاريف')}) balance-sheet {want.get('الرصيد')}")
        ok &= contrib == want.get("الاشتراكات") and exp == want.get("المصاريف")
    income = sum(t["amount"] for t in txns if t["type"] in ("CONTRIBUTION", "DONATION"))
    expense = sum(t["amount"] for t in txns if t["type"] == "EXPENSE")
    print(f"TOTAL income {income} expense {expense} balance {income - expense}")
    # arrears as the app computes them, vs the last sheet's cumulative column
    paid = defaultdict(int)
    exempt = set()
    for t in txns:
        if t["type"] == "CONTRIBUTION":
            paid[(t["memberId"], t["period"])] += t["amount"]
        if t["type"] == "EXEMPTION":
            exempt.add((t["memberId"], t["period"]))
    ws = wb.worksheets[-1]
    s = sheets[-1]
    cum_col = None
    for c in range(1, ws.max_column + 1):
        if "إجمالي المستحقات" in norm(ws.cell(s["header_row"], c).value):
            cum_col = c
    mism = 0
    for mbr in backup["members"]:
        d = dt.date(1970, 1, 1) + dt.timedelta(days=mbr["joinedEpochDay"])
        start = max(start_period, d.year * 100 + d.month)
        owed, p = 0, start
        while p <= through:
            if (mbr["id"], p) not in exempt and mbr["monthlyFee"] > 0:
                owed += max(0, mbr["monthlyFee"] - paid[(mbr["id"], p)])
            p = period_add(p, 1)
        row = next((r for n, _, r in s["members"] if n == mbr["name"]), None)
        sheet_val = ws.cell(row, cum_col).value if (row and cum_col) else None
        flag = "" if sheet_val == owed else "   <-- MISMATCH"
        if flag:
            mism += 1
        print(f"  {mbr['name']:<22} fee {mbr['monthlyFee']:>4} from {start}  app {owed:>5}  sheet {sheet_val}{flag}")
    print(f"arrears mismatches: {mism}")
    return ok and mism == 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx")
    ap.add_argument("out")
    ap.add_argument("--start", type=int, default=202503, help="first month arrears are counted from (yyyyMM)")
    ap.add_argument("--through", type=int, help="last month counted in the check (default: previous month)")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    today = dt.date.today()
    backup, sheets, wb = build(a.xlsx, a.start, today)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(backup, f, ensure_ascii=False, indent=1)
    print(f"{len(backup['members'])} members, {len(backup['transactions'])} transactions -> {a.out}")
    if a.check:
        through = a.through or period_add(today.year * 100 + today.month, -1)
        sys.exit(0 if check(backup, sheets, wb, a.start, through) else 1)
