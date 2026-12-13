package com.ahlmilouz.sandouk.util

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** A month is stored as an Int: year * 100 + month, e.g. 202612 = December 2026. */
object Fmt {
    private val months = listOf(
        "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
        "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"
    )
    private val dateFmt = DateTimeFormatter.ofPattern("yyyy/MM/dd", Locale.US)

    fun number(v: Long): String = String.format(Locale.US, "%,d", v)
    fun money(v: Long, currency: String): String = "${number(v)} $currency"
    fun period(p: Int): String = "${months[(p % 100) - 1]} ${p / 100}"
    fun monthName(p: Int): String = months[(p % 100) - 1]

    /** «شهر واحد»، «شهران»، «5 أشهر»، «14 شهراً» */
    fun monthsCount(n: Int): String = when {
        n == 1 -> "شهر واحد"
        n == 2 -> "شهران"
        n <= 10 -> "$n أشهر"
        else -> "$n شهراً"
    }

    private val weekdays = listOf("الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد")

    /** «الجمعة 11 ديسمبر 2026» */
    fun longDate(epochDay: Long): String {
        val d = LocalDate.ofEpochDay(epochDay)
        return "${weekdays[d.dayOfWeek.value - 1]} ${d.dayOfMonth} ${months[d.monthValue - 1]} ${d.year}"
    }
    fun date(epochDay: Long): String = LocalDate.ofEpochDay(epochDay).format(dateFmt)
}

fun periodOf(d: LocalDate): Int = d.year * 100 + d.monthValue
fun periodOfEpochDay(epochDay: Long): Int = periodOf(LocalDate.ofEpochDay(epochDay))
fun currentPeriod(): Int = periodOf(LocalDate.now())
fun todayEpochDay(): Long = LocalDate.now().toEpochDay()
fun epochDayOfPeriod(p: Int): Long = LocalDate.of(p / 100, p % 100, 1).toEpochDay()

fun Int.nextPeriod(): Int {
    val y = this / 100
    val m = this % 100
    return if (m == 12) (y + 1) * 100 + 1 else this + 1
}

fun Int.prevPeriod(): Int {
    val y = this / 100
    val m = this % 100
    return if (m == 1) (y - 1) * 100 + 12 else this - 1
}

fun periodsBetween(from: Int, to: Int): List<Int> {
    val out = mutableListOf<Int>()
    var p = from
    while (p <= to) {
        out += p
        p = p.nextPeriod()
    }
    return out
}
