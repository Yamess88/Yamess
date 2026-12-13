package com.ahlmilouz.sandouk.data

import com.ahlmilouz.sandouk.util.currentPeriod

/** One step of a member's fee history: from this month (yyyyMM; 0 = from the start), this monthly fee. */
data class FeeStep(val from: Int, val fee: Long)

object Fees {
    fun parse(text: String, fallback: Long): List<FeeStep> {
        val steps = text.split(';').mapNotNull { part ->
            val bits = part.split(':')
            val p = bits.getOrNull(0)?.trim()?.toIntOrNull()
            val f = bits.getOrNull(1)?.trim()?.toLongOrNull()
            if (bits.size == 2 && p != null && f != null) FeeStep(p, f) else null
        }
        return if (steps.isEmpty()) listOf(FeeStep(0, fallback)) else norm(steps)
    }

    fun format(steps: List<FeeStep>): String = steps.joinToString(";") { "${it.from}:${it.fee}" }

    /** Sorted, the first step from 0, no two steps in a row with the same fee. */
    fun norm(steps: List<FeeStep>): List<FeeStep> {
        val by = sortedMapOf<Int, Long>()
        steps.forEach { by[it.from] = maxOf(0L, it.fee) }
        val out = mutableListOf<FeeStep>()
        for ((p, f) in by) {
            if (out.isEmpty()) out += FeeStep(0, f)
            else if (out.last().fee != f) out += FeeStep(p, f)
        }
        return out.ifEmpty { listOf(FeeStep(0, 0)) }
    }

    fun at(steps: List<FeeStep>, p: Int): Long {
        var f = steps.firstOrNull()?.fee ?: 0L
        steps.forEach { if (it.from <= p) f = it.fee }
        return f
    }
}

val Member.feeSteps: List<FeeStep> get() = Fees.parse(fees, monthlyFee)

/** The member with a new fee from [from] on; the months before keep their fees. */
fun Member.withFeeFrom(from: Int, fee: Long): Member {
    val steps = Fees.norm(feeSteps.filter { it.from < from } + FeeStep(from, fee))
    return copy(fees = Fees.format(steps), monthlyFee = Fees.at(steps, currentPeriod()))
}
