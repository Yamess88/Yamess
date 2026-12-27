package com.ahlmilouz.sandouk.ui

import com.ahlmilouz.sandouk.data.FeeStep
import com.ahlmilouz.sandouk.data.Fees
import com.ahlmilouz.sandouk.data.FundSettings
import com.ahlmilouz.sandouk.data.Member
import com.ahlmilouz.sandouk.data.TxType
import com.ahlmilouz.sandouk.data.Txn
import com.ahlmilouz.sandouk.data.feeSteps
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod
import com.ahlmilouz.sandouk.util.epochDayOfPeriod
import com.ahlmilouz.sandouk.util.nextPeriod
import com.ahlmilouz.sandouk.util.periodOfEpochDay
import com.ahlmilouz.sandouk.util.prevPeriod
import com.ahlmilouz.sandouk.util.todayEpochDay
import java.text.Collator
import java.util.Locale

data class MemberStats(
    val member: Member,
    val totalPaid: Long,
    /** Past months (before the current one) not fully paid. */
    val unpaidPeriods: List<Int>,
    /** Amount still owed for those months. */
    val arrears: Long,
    val payments: List<Txn>,
)

data class MonthRow(val member: Member, val paid: Long, val due: Long, val exempt: Boolean = false) {
    val isPaid: Boolean get() = exempt || (if (due > 0) paid >= due else paid > 0)
}

data class MonthSummary(val period: Int, val rows: List<MonthRow>) {
    val expected: Long get() = rows.sumOf { it.due }
    val collected: Long get() = rows.sumOf { it.paid }
    /** Members who owe this month (an exempt member is not counted, neither as paid nor as owing). */
    val count: Int get() = rows.count { !it.exempt }
    val paidCount: Int get() = rows.count { !it.exempt && it.isPaid }
    val unpaid: List<MonthRow> get() = rows.filter { !it.isPaid && it.due > 0 }
}

/** One fiscal year, counted as the manager's sheet counts it. */
data class YearSummary(
    val year: Int,
    val label: String,
    val months: List<Int>,
    val opening: Long,
    val contrib: Long,
    val donations: Long,
    val expenses: Long,
    /** Paid in advance for months after this year. */
    val ahead: Long,
    val list: List<Txn>,
    /** Arrears of this year's months already over. */
    val arrears: Long,
    /** Arrears left from the years before. */
    val before: Long,
) {
    val closing: Long get() = opening + contrib + donations - expenses
}

/** One month of a payment: how much goes to it, and whether that completes it. */
/** Every contribution due since dues are counted, up to last month, and how much of it came in. */
data class Overall(val from: Int, val to: Int, val expected: Long, val collected: Long) {
    val pct: Int
        get() {
            if (expected <= 0) return 0
            val p = Math.round(collected * 100.0 / expected).toInt()
            return if (collected < expected) minOf(p, 99) else p // never «100%» while something is still owed
        }
}

/** The fund's fiscal year starts in March since March 2024; before that it started in May. */
const val FY_SWITCH = 202403
const val OLD_FY_START = 5

data class PayPart(val period: Int, val amount: Long, val full: Boolean)

data class FundState(
    val settings: FundSettings,
    val members: List<Member>,
    val txns: List<Txn>,
) {
    val income: Long by lazy { txns.filter { it.type.isIncome }.sumOf { it.amount } }
    val expense: Long by lazy { txns.filter { it.type.isExpense }.sumOf { it.amount } }
    val balance: Long get() = income - expense
    val memberNames: Map<Long, String> by lazy { members.associate { it.id to it.name } }

    private val contributionsByMemberPeriod: Map<Pair<Long, Int>, Long> by lazy {
        txns.filter { it.type == TxType.CONTRIBUTION && it.memberId != null && it.period != null }
            .groupBy { it.memberId!! to it.period!! }
            .mapValues { (_, l) -> l.sumOf { it.amount } }
    }

    private val exemptions: Set<Pair<Long, Int>> by lazy {
        txns.filter { it.type == TxType.EXEMPTION && it.memberId != null && it.period != null }
            .map { it.memberId!! to it.period!! }
            .toSet()
    }

    private val lastPaidById: Map<Long, Int> by lazy {
        val out = HashMap<Long, Int>()
        contributionsByMemberPeriod.forEach { (k, v) ->
            if (v > 0 && k.second > (out[k.first] ?: 0)) out[k.first] = k.second
        }
        out
    }

    private val feeCache = HashMap<Long, List<FeeStep>>()
    private val statsCache = HashMap<Long, MemberStats>()

    fun isExempt(memberId: Long, period: Int): Boolean = (memberId to period) in exemptions

    fun money(v: Long): String = Fmt.money(v, settings.currency)

    fun member(id: Long): Member? = members.find { it.id == id }

    /* ------------------------------------------------------------ fees */

    fun feeSteps(m: Member): List<FeeStep> = feeCache.getOrPut(m.id) { m.feeSteps }

    fun feeAt(m: Member, period: Int): Long = Fees.at(feeSteps(m), period)

    fun feeNow(m: Member): Long = feeAt(m, currentPeriod())

    /* ---------------------------------------------------- fiscal years */

    val fyStart: Int get() = settings.fyStart.coerceIn(1, 12)

    /**
     * First month of fiscal year [y]. The fund's years start in March since March 2024; before
     * that they started in May ("2022-2023" = May 2022 – April 2023), so "23-24" ends in February 2024.
     */
    private fun fyFirst(y: Int): Int =
        if (y * 100 + fyStart >= FY_SWITCH) y * 100 + fyStart else y * 100 + OLD_FY_START

    fun fyOf(p: Int): Int {
        val y = p / 100
        return if (p >= fyFirst(y)) y else y - 1
    }

    fun fyMonths(y: Int): List<Int> {
        val out = ArrayList<Int>(12)
        var p = fyFirst(y)
        val end = fyFirst(y + 1)
        while (p < end) { out += p; p = p.nextPeriod() }
        return out
    }

    fun fyLabel(y: Int): String = String.format(Locale.US, "%02d-%02d", y % 100, (y + 1) % 100)

    val fyNow: Int get() = fyOf(currentPeriod())

    /** Years that hold data, up to next year. */
    val years: List<Int> by lazy {
        val set = sortedSetOf(fyNow, fyOf(settings.startPeriod))
        txns.forEach { set += fyOf(it.period ?: periodOfEpochDay(it.epochDay)) }
        set.filter { it <= fyNow + 1 }
    }

    /* -------------------------------------------------------- members */

    /** First month a member owes a contribution. */
    fun memberStart(m: Member): Int = maxOf(settings.startPeriod, periodOfEpochDay(m.joinedEpochDay))

    fun paidFor(memberId: Long, period: Int): Long = contributionsByMemberPeriod[memberId to period] ?: 0

    fun dueFor(m: Member, period: Int): Long =
        if (m.active && period >= memberStart(m) && !isExempt(m.id, period)) feeAt(m, period) else 0

    /** Latest month with a payment, or 0. */
    fun lastPaid(m: Member): Int = lastPaidById[m.id] ?: 0

    /** Where a new payment starts: the oldest month still owed, else the month after the last one paid. */
    fun payFrom(m: Member): Int {
        stats(m).unpaidPeriods.firstOrNull()?.let { return it }
        val last = lastPaid(m)
        if (last == 0) return memberStart(m)
        val p = if (paidFor(m.id, last) < feeAt(m, last)) last else last.nextPeriod()
        return maxOf(p, memberStart(m))
    }

    /** Spreads an amount over the months, oldest first. */
    fun spread(m: Member, amount: Long, from: Int): List<PayPart> {
        val out = mutableListOf<Pair<Int, Long>>()
        var left = amount
        var p = from
        var i = 0
        while (left > 0 && i < 240) {
            if (!isExempt(m.id, p)) {
                val fee = feeAt(m, p)
                if (fee <= 0) break
                val need = fee - paidFor(m.id, p)
                if (need > 0) {
                    val x = minOf(need, left)
                    out += p to x
                    left -= x
                }
            }
            p = p.nextPeriod()
            i++
        }
        if (left > 0) {
            // no fee left to fill: the rest goes with the last month
            if (out.isNotEmpty()) out[out.size - 1] = out.last().first to out.last().second + left
            else out += from to left
        }
        return out.map { (q, x) -> PayPart(q, x, x + paidFor(m.id, q) >= feeAt(m, q)) }
    }

    /** What is still owed for the months [from]..[to]. */
    fun owed(m: Member, from: Int, to: Int): Long {
        var sum = 0L
        var p = from
        while (p <= to) {
            sum += maxOf(0L, dueFor(m, p) - paidFor(m.id, p))
            p = p.nextPeriod()
        }
        return sum
    }

    /** The amount that pays the next [n] unpaid months from [from]. */
    fun forMonths(m: Member, from: Int, n: Int): Long {
        var sum = 0L
        var p = from
        var k = 0
        var i = 0
        while (k < n && i < 240) {
            if (!isExempt(m.id, p)) {
                val need = feeAt(m, p) - paidFor(m.id, p)
                if (need > 0) { sum += need; k++ }
            }
            p = p.nextPeriod()
            i++
        }
        return sum
    }

    fun stats(m: Member): MemberStats = statsCache.getOrPut(m.id) {
        val payments = txns.filter { it.memberId == m.id && it.type.isIncome }
        // Like the fund's spreadsheet: a month is overdue once it is over, and a year is settled as
        // a whole: what was paid for any month of a fiscal year covers that year's months already
        // over, oldest first (600 in February makes up for 400 in January).
        val unpaid = mutableListOf<Int>()
        var arrears = 0L
        val end = currentPeriod().prevPeriod()
        val s0 = memberStart(m)
        if (s0 <= end) {
            for (y in fyOf(s0)..fyOf(end)) {
                val months = fyMonths(y)
                var pool = months.sumOf { paidFor(m.id, it) }
                months.forEach { p ->
                    if (p < s0 || p > end) return@forEach
                    val due = dueFor(m, p)
                    if (due <= 0) return@forEach
                    val x = minOf(pool, due)
                    pool -= x
                    if (x < due) { unpaid += p; arrears += due - x }
                }
            }
        }
        MemberStats(m, payments.sumOf { it.amount }, unpaid, arrears, payments)
    }

    val totalArrears: Long by lazy { members.filter { it.active }.sumOf { stats(it).arrears } }

    val overall: Overall by lazy {
        val to = currentPeriod().prevPeriod()
        var expected = 0L
        members.forEach { m ->
            var p = memberStart(m)
            while (p <= to) { expected += dueFor(m, p); p = p.nextPeriod() }
        }
        Overall(settings.startPeriod, to, expected, maxOf(0L, expected - totalArrears))
    }

    /** Active members who owe something, the biggest amount first. */
    fun lateList(): List<MemberStats> = members.filter { it.active }.map { stats(it) }.filter { it.arrears > 0 }
        .sortedWith(compareByDescending<MemberStats> { it.arrears }.thenBy(arabic) { it.member.name })

    fun monthSummary(period: Int): MonthSummary {
        val rows = members.mapNotNull { m ->
            val paid = paidFor(m.id, period)
            val due = dueFor(m, period)
            val exempt = isExempt(m.id, period)
            if (due > 0 || paid > 0 || exempt) MonthRow(m, paid, due, exempt) else null
        }.sortedWith(compareBy<MonthRow> { it.isPaid }.thenBy(arabic) { it.member.name })
        return MonthSummary(period, rows)
    }

    /** A member's arrears for one fiscal year: fees of the months already over, less all paid for that year. */
    fun yearArrears(m: Member, y: Int): Long {
        val end = currentPeriod().prevPeriod()
        var due = 0L
        var got = 0L
        fyMonths(y).forEach { p ->
            if (p <= end) due += dueFor(m, p)
            got += paidFor(m.id, p)
        }
        return maxOf(0L, due - got)
    }

    fun year(y: Int): YearSummary {
        val months = fyMonths(y)
        val first = months.first()
        val last = months.last()
        val d0 = epochDayOfPeriod(first)
        val d1 = epochDayOfPeriod(last.nextPeriod())
        var opening = 0L
        var contrib = 0L
        var donations = 0L
        var expenses = 0L
        var ahead = 0L
        val list = mutableListOf<Txn>()
        txns.forEach { t ->
            when (t.type) {
                TxType.CONTRIBUTION -> {
                    val p = t.period ?: periodOfEpochDay(t.epochDay)
                    when {
                        p < first -> opening += t.amount
                        p <= last -> contrib += t.amount
                        else -> ahead += t.amount
                    }
                }
                TxType.DONATION, TxType.EXPENSE -> {
                    val sign = if (t.type == TxType.EXPENSE) -1 else 1
                    when {
                        t.epochDay < d0 -> { opening += sign * t.amount }
                        t.epochDay < d1 -> {
                            if (sign > 0) donations += t.amount else expenses += t.amount
                        }
                    }
                }
                TxType.EXEMPTION -> {}
            }
            val p = t.period
            val inYear = if (p != null) p in first..last else t.epochDay in d0 until d1
            if (inYear) list += t
        }
        var arrears = 0L
        var before = 0L
        members.filter { it.active }.forEach { m ->
            arrears += yearArrears(m, y)
            for (x in fyOf(memberStart(m)) until y) before += yearArrears(m, x)
        }
        return YearSummary(y, fyLabel(y), months, opening, contrib, donations, expenses, ahead, list, arrears, before)
    }

    /** Expense items used before, most used first, then the usual ones. */
    fun usedCategories(): List<String> {
        val n = txns.filter { it.type == TxType.EXPENSE }
            .map { splitFor(it.category).first }
            .filter { it.isNotBlank() }
            .groupingBy { it }.eachCount()
        val seen = n.entries.sortedByDescending { it.value }.take(40).map { it.key }
        return seen + EXPENSE_CATEGORIES.filter { it !in n }
    }

    /* ---------------------------------------------------------- texts */

    /** Plain-text report, ready to paste in a WhatsApp group. */
    fun report(): String {
        val p = currentPeriod()
        val y = year(fyNow)
        val month = monthSummary(p)
        val sb = StringBuilder()
        sb.appendLine("📊 ${settings.fundName} — السنة المالية ${y.label}")
        sb.appendLine("التاريخ: ${Fmt.date(todayEpochDay())}")
        sb.appendLine()
        sb.appendLine("💰 الرصيد: ${money(y.closing)}")
        sb.appendLine("⬆️ اشتراكات السنة: ${money(y.contrib)}")
        if (y.donations > 0) sb.appendLine("🎁 تبرعات السنة: ${money(y.donations)}")
        sb.appendLine("⬇️ مصاريف السنة: ${money(y.expenses)}")
        if (y.arrears + y.before > 0) {
            val split = if (y.before > 0) " (السنة ${money(y.arrears)} + السنوات السابقة ${money(y.before)})" else ""
            sb.appendLine("⏳ إجمالي المستحقات: ${money(y.arrears + y.before)}$split")
        }
        sb.appendLine()
        sb.appendLine("📅 اشتراكات ${Fmt.period(p)}: ${money(month.collected)} من ${money(month.expected)}")
        val paid = month.rows.filter { it.isPaid && !it.exempt }
        if (paid.isNotEmpty()) {
            sb.appendLine("✅ دفعوا (${paid.size}): " + paid.joinToString("، ") { it.member.name })
        }
        if (month.unpaid.isNotEmpty()) {
            sb.appendLine("⏳ لم يدفعوا بعد (${month.unpaid.size}): " + month.unpaid.joinToString("، ") { it.member.name })
        }
        val lastExpenses = y.list.filter { it.type == TxType.EXPENSE }.take(5)
        if (lastExpenses.isNotEmpty()) {
            sb.appendLine()
            sb.appendLine("🧾 آخر المصاريف:")
            lastExpenses.forEach { t ->
                val what = t.category.ifBlank { t.note }.ifBlank { "مصروف" }
                sb.appendLine("- ${Fmt.date(t.epochDay)}: $what — ${money(t.amount)}")
            }
        }
        return sb.toString().trim()
    }

    private fun monthsText(list: List<Int>): String =
        if (list.size <= 6) list.joinToString("، ") { Fmt.period(it) }
        else "من ${Fmt.period(list.first())} إلى ${Fmt.period(list.last())} (${list.size} شهراً)"

    fun remindText(m: Member): String {
        val st = stats(m)
        // dues = months already over (like the sheet: EOMONTH < TODAY); the running month is only mentioned
        val cur = currentPeriod()
        val left = maxOf(0L, dueFor(m, cur) - paidFor(m.id, cur))
        val lines = mutableListOf("السلام عليكم ${m.name}", "تذكير ودي من ${settings.fundName}:")
        if (st.unpaidPeriods.isNotEmpty()) {
            lines += "الاشتراكات المستحقة: ${monthsText(st.unpaidPeriods)}"
            lines += "المجموع: ${money(st.arrears)}"
        }
        if (left > 0) {
            lines += (if (st.unpaidPeriods.isNotEmpty()) "و" else "") +
                "اشتراك الشهر الجاري ${Fmt.period(cur)}: ${money(left)} (يُستحق بنهاية الشهر)"
        }
        lines += "جزاكم الله خيرا"
        return lines.joinToString("\n")
    }

    fun receiptText(m: Member, amount: Long, parts: List<PayPart>, epochDay: Long): String {
        val st = stats(m)
        return listOf(
            "🧾 وصل استلام — ${settings.fundName}",
            "الاسم: ${m.name}",
            "المبلغ: ${money(amount)}",
            "عن: " + parts.joinToString("، ") { Fmt.period(it.period) + if (it.full) "" else " (جزئي ${money(it.amount)})" },
            "التاريخ: ${Fmt.date(epochDay)}",
            if (st.arrears > 0) "المتبقي عليه: ${money(st.arrears)}" else "لا متأخرات عليه ✓",
            "جزاكم الله خيرا",
        ).joinToString("\n")
    }

    /** One member's fiscal year, month by month, ready to send. */
    fun statementText(m: Member, y: Int): String {
        val cur = currentPeriod()
        val rows = mutableListOf<Pair<Int, String>>()
        var paidY = 0L
        fyMonths(y).forEach { p ->
            val fee = feeAt(m, p)
            val paid = paidFor(m.id, p)
            paidY += paid
            val st = when {
                isExempt(m.id, p) -> "معفى"
                p < memberStart(m) || (p > cur && paid == 0L) -> null
                fee > 0 && paid >= fee -> "✅ ${money(paid)}"
                paid > 0 -> "🟠 ${money(paid)} من ${money(fee)}"
                !m.active -> null
                p == cur -> "⏳ لم يُدفع بعد (${money(fee)})"
                else -> "❌ لم يُدفع (${money(fee)})"
            }
            if (st != null) rows += p to st
        }
        val lines = mutableListOf("📄 كشف حساب — ${m.name}", "${settings.fundName} • السنة المالية ${fyLabel(y)}", "")
        var i = 0
        while (i < rows.size) {
            var j = i
            // a run of exempt months on one line
            while (rows[i].second == "معفى" && j + 1 < rows.size && rows[j + 1].second == "معفى") j++
            lines += if (j > i) "${Fmt.period(rows[i].first)} – ${Fmt.period(rows[j].first)}: معفى"
            else "${Fmt.period(rows[i].first)}: ${rows[i].second}"
            i = j + 1
        }
        val ya = yearArrears(m, y)
        val all = stats(m).arrears
        lines += ""
        lines += "المدفوع لهذه السنة: ${money(paidY)}"
        lines += "متأخرات السنة: ${money(ya)}"
        if (all != ya) lines += "كل المتأخرات حتى نهاية الشهر الماضي: ${money(all)}"
        lines += "جزاكم الله خيرا"
        return lines.joinToString("\n")
    }

    /** Expenses of each month of a fiscal year. */
    fun monthlyExpenses(y: Int): List<Pair<Int, Long>> {
        val sums = txns.filter { it.type == TxType.EXPENSE }.groupBy { periodOfEpochDay(it.epochDay) }
        return fyMonths(y).map { p -> p to (sums[p]?.sumOf { it.amount } ?: 0L) }
    }

    fun unpaidListText(p: Int): String {
        val mo = monthSummary(p)
        val lines = mutableListOf(
            "📋 اشتراكات ${Fmt.period(p)} — ${settings.fundName}",
            "دفع ${mo.paidCount} من ${mo.count} • المحصّل ${money(mo.collected)} من ${money(mo.expected)}",
            "",
        )
        if (mo.unpaid.isNotEmpty()) {
            lines += "لم يكملوا الدفع بعد:"
            mo.unpaid.forEachIndexed { i, r -> lines += "${i + 1}. ${r.member.name} — ${money(r.due - r.paid)}" }
        } else {
            lines += "الجميع دفع ✓ جزاكم الله خيرا"
        }
        return lines.joinToString("\n")
    }
}

/* An expense has one text in the manager's file: «البند — لصالح فلان». */
private const val FOR_SEP = " — لصالح "

/** (item, for whom) out of an expense's text. */
fun splitFor(text: String): Pair<String, String> {
    val i = text.indexOf(FOR_SEP)
    if (i >= 0) return text.substring(0, i) to text.substring(i + FOR_SEP.length)
    if (text.startsWith("لصالح ")) return "" to text.removePrefix("لصالح ")
    return text to ""
}

fun joinFor(item: String, who: String): String {
    val a = item.replace(Regex("\\s+"), " ").trim()
    val b = who.replace(Regex("\\s+"), " ").trim()
    return when {
        b.isEmpty() -> a
        a.isEmpty() -> "لصالح $b"
        else -> a + FOR_SEP + b
    }
}

/** Sorts names as the iPhone app does. */
private val arabic: Collator = Collator.getInstance(Locale("ar"))

val EXPENSE_CATEGORIES = listOf("مساعدة اجتماعية", "علاج", "مناسبة", "تعليم", "مصاريف إدارية", "أخرى")
