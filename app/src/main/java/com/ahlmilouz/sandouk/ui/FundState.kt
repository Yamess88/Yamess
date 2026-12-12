package com.ahlmilouz.sandouk.ui

import com.ahlmilouz.sandouk.data.FundSettings
import com.ahlmilouz.sandouk.data.Member
import com.ahlmilouz.sandouk.data.TxType
import com.ahlmilouz.sandouk.data.Txn
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod
import com.ahlmilouz.sandouk.util.periodOfEpochDay
import com.ahlmilouz.sandouk.util.periodsBetween
import com.ahlmilouz.sandouk.util.prevPeriod
import com.ahlmilouz.sandouk.util.todayEpochDay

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
    val paidCount: Int get() = rows.count { it.isPaid }
    val unpaid: List<MonthRow> get() = rows.filter { !it.isPaid && it.due > 0 }
}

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

    val totalArrears: Long by lazy { members.filter { it.active }.sumOf { stats(it).arrears } }

    fun isExempt(memberId: Long, period: Int): Boolean = (memberId to period) in exemptions

    fun money(v: Long): String = Fmt.money(v, settings.currency)

    fun member(id: Long): Member? = members.find { it.id == id }

    /** First month a member owes a contribution. */
    fun memberStart(m: Member): Int = maxOf(settings.startPeriod, periodOfEpochDay(m.joinedEpochDay))

    fun paidFor(memberId: Long, period: Int): Long = contributionsByMemberPeriod[memberId to period] ?: 0

    fun dueFor(m: Member, period: Int): Long =
        if (m.active && m.monthlyFee > 0 && period >= memberStart(m) && !isExempt(m.id, period)) m.monthlyFee else 0

    fun stats(m: Member): MemberStats {
        val payments = txns.filter { it.memberId == m.id && it.type.isIncome }
        // Like the fund's spreadsheet: a month is overdue once it is over.
        val unpaid = periodsBetween(memberStart(m), currentPeriod().prevPeriod())
            .filter { dueFor(m, it) > paidFor(m.id, it) }
        val arrears = unpaid.sumOf { dueFor(m, it) - paidFor(m.id, it) }
        return MemberStats(m, payments.sumOf { it.amount }, unpaid, arrears, payments)
    }

    fun monthSummary(period: Int): MonthSummary {
        val rows = members.mapNotNull { m ->
            val paid = paidFor(m.id, period)
            val due = dueFor(m, period)
            val exempt = isExempt(m.id, period)
            if (due > 0 || paid > 0 || exempt) MonthRow(m, paid, due, exempt) else null
        }.sortedWith(compareBy<MonthRow> { it.isPaid }.thenBy { it.member.name })
        return MonthSummary(period, rows)
    }

    /** Plain-text report, ready to paste in a WhatsApp group. */
    fun report(): String {
        val p = currentPeriod()
        val month = monthSummary(p)
        val sb = StringBuilder()
        sb.appendLine("📊 ${settings.fundName}")
        sb.appendLine("التاريخ: ${Fmt.date(todayEpochDay())}")
        sb.appendLine()
        sb.appendLine("💰 الرصيد الحالي: ${money(balance)}")
        sb.appendLine("⬆️ إجمالي المداخيل: ${money(income)}")
        sb.appendLine("⬇️ إجمالي المصاريف: ${money(expense)}")
        if (totalArrears > 0) sb.appendLine("⏳ إجمالي المتأخرات: ${money(totalArrears)}")
        sb.appendLine()
        sb.appendLine("📅 اشتراكات ${Fmt.period(p)}: ${money(month.collected)} من ${money(month.expected)}")
        val paid = month.rows.filter { it.isPaid }
        if (paid.isNotEmpty()) {
            sb.appendLine("✅ دفعوا (${paid.size}): " + paid.joinToString("، ") { it.member.name })
        }
        if (month.unpaid.isNotEmpty()) {
            sb.appendLine("⏳ لم يدفعوا بعد (${month.unpaid.size}): " + month.unpaid.joinToString("، ") { it.member.name })
        }
        val lastExpenses = txns.filter { it.type == TxType.EXPENSE }.take(5)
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
}
