package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ahlmilouz.sandouk.data.TxType
import com.ahlmilouz.sandouk.data.Txn
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod
import com.ahlmilouz.sandouk.util.todayEpochDay

/** Month view: who paid, who did not, with one-tap recording. */
@Composable
fun MonthScreen(state: FundState, vm: FundViewModel) {
    var period by rememberSaveable { mutableIntStateOf(currentPeriod()) }
    var payFor by remember { mutableStateOf<MonthRow?>(null) }
    var detailsFor by remember { mutableStateOf<MonthRow?>(null) }
    val summary = state.monthSummary(period)

    AppScaffold(title = "الاشتراكات الشهرية") { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        PeriodSelector(period, { period = it }, Modifier.fillMaxWidth())
                        Text("المحصّل: ${state.money(summary.collected)} من ${state.money(summary.expected)}")
                        Spacer(Modifier.height(6.dp))
                        val progress = if (summary.expected > 0) {
                            (summary.collected.toFloat() / summary.expected).coerceIn(0f, 1f)
                        } else 0f
                        LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "دفع ${summary.paidCount} من ${summary.rows.size} • المتبقي ${summary.unpaid.size}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
            if (summary.rows.isEmpty()) {
                item {
                    EmptyHint("لا يوجد أعضاء مطالَبون باشتراك في هذا الشهر.\nحدد «الاشتراك الشهري» لكل عضو، وتأكد من «شهر بداية الصندوق» في الإعدادات.")
                }
            }
            items(summary.rows, key = { it.member.id }) { row ->
                Card(
                    Modifier.fillMaxWidth().clickable {
                        if (row.paid > 0 || row.exempt) detailsFor = row else payFor = row
                    }
                ) {
                    ListItem(
                        headlineContent = { Text(row.member.name) },
                        supportingContent = {
                            Text(
                                when {
                                    row.exempt -> "معفى هذا الشهر"
                                    row.due > 0 -> "مدفوع ${state.money(row.paid)} من ${state.money(row.due)}"
                                    else -> "مدفوع ${state.money(row.paid)}"
                                }
                            )
                        },
                        trailingContent = {
                            if (row.isPaid) {
                                Icon(Icons.Filled.CheckCircle, contentDescription = "مدفوع", tint = IncomeColor)
                            } else {
                                FilledTonalButton(onClick = { payFor = row }) { Text("تسجيل") }
                            }
                        },
                    )
                }
            }
        }
    }

    payFor?.let { row ->
        QuickPayDialog(
            state = state,
            row = row,
            period = period,
            onDismiss = { payFor = null },
            onExempt = {
                vm.saveTxn(
                    Txn(
                        type = TxType.EXEMPTION,
                        amount = 0,
                        epochDay = todayEpochDay(),
                        memberId = row.member.id,
                        period = period,
                    )
                )
                payFor = null
            },
            onPay = { amount ->
                vm.saveTxn(
                    Txn(
                        type = TxType.CONTRIBUTION,
                        amount = amount,
                        epochDay = todayEpochDay(),
                        memberId = row.member.id,
                        period = period,
                    )
                )
                payFor = null
            },
        )
    }

    detailsFor?.let { row ->
        val payments = state.txns.filter {
            it.type.isMonthly && it.memberId == row.member.id && it.period == period
        }
        AlertDialog(
            onDismissRequest = { detailsFor = null },
            title = { Text("${row.member.name} — ${Fmt.period(period)}") },
            text = {
                Column {
                    payments.forEach { t ->
                        ListItem(
                            headlineContent = {
                                Text(if (t.type == TxType.EXEMPTION) "إعفاء" else state.money(t.amount))
                            },
                            supportingContent = { Text(Fmt.date(t.epochDay) + if (t.note.isNotBlank()) " • ${t.note}" else "") },
                            trailingContent = {
                                IconButton(onClick = { vm.deleteTxn(t); detailsFor = null }) {
                                    Icon(Icons.Filled.Delete, contentDescription = "حذف")
                                }
                            },
                        )
                    }
                }
            },
            confirmButton = {
                if (!row.isPaid) {
                    TextButton(onClick = { payFor = row; detailsFor = null }) { Text("إضافة دفعة") }
                }
            },
            dismissButton = { TextButton(onClick = { detailsFor = null }) { Text("إغلاق") } },
        )
    }
}

@Composable
private fun QuickPayDialog(
    state: FundState,
    row: MonthRow,
    period: Int,
    onDismiss: () -> Unit,
    onExempt: () -> Unit,
    onPay: (Long) -> Unit,
) {
    val remaining = (row.due - row.paid).coerceAtLeast(0)
    var amount by remember { mutableStateOf(if (remaining > 0) remaining.toString() else "") }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("تسجيل اشتراك") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${row.member.name} — عن شهر ${Fmt.period(period)}")
                OutlinedTextField(
                    amount, { amount = it },
                    label = { Text("المبلغ (${state.settings.currency})") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                if (row.paid == 0L) {
                    TextButton(onClick = onExempt) { Text("إعفاؤه من هذا الشهر") }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val v = amount.toAmount()
                if (v == null || v <= 0) error = "أدخل مبلغاً صحيحاً" else onPay(v)
            }) { Text("حفظ") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("إلغاء") } },
    )
}
