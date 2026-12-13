package com.ahlmilouz.sandouk.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import com.ahlmilouz.sandouk.util.todayEpochDay

@Entity(tableName = "members")
data class Member(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    val phone: String = "",
    /** Expected contribution each month; 0 = no fixed contribution. */
    val monthlyFee: Long = 0,
    val active: Boolean = true,
    val joinedEpochDay: Long = todayEpochDay(),
    val notes: String = "",
    /** Fee history, "from:fee;from:fee" (from = yyyyMM, 0 = from the start). Empty = monthlyFee always. */
    val fees: String = "",
)

enum class TxType(val label: String) {
    CONTRIBUTION("اشتراك"),
    DONATION("تبرع"),
    EXPENSE("مصروف"),
    /** A month the member is excused from paying (amount is 0). */
    EXEMPTION("إعفاء");

    val isIncome: Boolean get() = this == CONTRIBUTION || this == DONATION
    val isExpense: Boolean get() = this == EXPENSE
    /** Types tied to one member and one month. */
    val isMonthly: Boolean get() = this == CONTRIBUTION || this == EXEMPTION
}

@Entity(
    tableName = "transactions",
    indices = [Index("memberId"), Index("period")],
)
data class Txn(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val type: TxType,
    /** Whole currency units. */
    val amount: Long,
    val epochDay: Long,
    val memberId: Long? = null,
    /** For contributions and exemptions: the month concerned (yyyyMM). */
    val period: Int? = null,
    /** Expense item, or donation source. */
    val category: String = "",
    val note: String = "",
)
