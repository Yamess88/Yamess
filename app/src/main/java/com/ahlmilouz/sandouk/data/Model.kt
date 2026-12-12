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
)

enum class TxType(val label: String) {
    CONTRIBUTION("اشتراك"),
    DONATION("تبرع"),
    EXPENSE("مصروف");

    val isIncome: Boolean get() = this != EXPENSE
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
    /** For contributions: the month being paid (yyyyMM). */
    val period: Int? = null,
    /** Expense item, or donation source. */
    val category: String = "",
    val note: String = "",
)
