@file:OptIn(ExperimentalMaterial3Api::class)

package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.ahlmilouz.sandouk.data.TxType
import com.ahlmilouz.sandouk.data.Txn
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod
import com.ahlmilouz.sandouk.util.todayEpochDay

private const val DAY_MS = 86_400_000L

/** Records a payment: the amount is spread over the months, oldest first. */
@Composable
fun PayScreen(state: FundState, vm: FundViewModel, nav: NavController, memberId: Long, presetFrom: Int) {
    val m = if (memberId != 0L) state.member(memberId) else null
    if (m == null) {
        PickMember(state, nav)
        return
    }
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val st = state.stats(m)
    val last = state.lastPaid(m)
    val startFrom = remember(m.id) { if (presetFrom > 0) presetFrom else state.payFrom(m) }
    var from by rememberSaveable { mutableIntStateOf(startFrom) }
    val owedToNow = state.owed(m, from, currentPeriod())
    var amount by rememberSaveable {
        mutableStateOf(
            (if (owedToNow > 0) owedToNow else state.feeAt(m, startFrom)).let { if (it > 0) it.toString() else "" }
        )
    }
    var epochDay by rememberSaveable { mutableLongStateOf(todayEpochDay()) }
    var note by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var datePicker by remember { mutableStateOf(false) }
    val value = amount.toAmount()
    val parts = if (value != null && value > 0) state.spread(m, value, from) else emptyList()

    AppScaffold(title = "دفعة — ${m.name}", onBack = { nav.popBackStack() }) { pad ->
        Column(
            Modifier
                .padding(pad)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Avatar(m.name)
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(m.name, fontWeight = FontWeight.Bold)
                            Text(
                                "الاشتراك الآن: ${state.money(state.feeNow(m))} / شهر",
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        Text(
                            if (st.arrears > 0) "متأخرات ${state.money(st.arrears)}" else "منتظم",
                            color = if (st.arrears > 0) ExpenseColor else IncomeColor,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    Text(
                        "آخر شهر مدفوع: " + if (last > 0) {
                            Fmt.period(last) + if (state.paidFor(m.id, last) < state.feeAt(m, last)) " (جزئياً)" else ""
                        } else "لا يوجد",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }

            OutlinedTextField(
                amount, { amount = it; error = null },
                label = { Text("المبلغ المدفوع (${state.settings.currency}) *") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
            Row(
                Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (owedToNow > 0) {
                    SuggestionChip(onClick = { amount = owedToNow.toString() }, label = { Text("كل المستحق") })
                }
                listOf(1, 2, 3, 6, 12).forEach { n ->
                    SuggestionChip(
                        onClick = {
                            val sum = state.forMonths(m, from, n)
                            amount = if (sum > 0) sum.toString() else ""
                        },
                        label = { Text(if (n == 1) "شهر" else "$n أشهر") },
                    )
                }
            }

            Text("يُحسب ابتداءً من شهر", fontWeight = FontWeight.Bold)
            Card { PeriodSelector(from, { from = it }, Modifier.fillMaxWidth()) }

            Text("تاريخ الدفع", fontWeight = FontWeight.Bold)
            OutlinedButton(onClick = { datePicker = true }, modifier = Modifier.fillMaxWidth()) {
                Text(Fmt.date(epochDay))
            }

            OutlinedTextField(note, { note = it }, label = { Text("ملاحظة") }, modifier = Modifier.fillMaxWidth())

            if (parts.isNotEmpty()) {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        val ahead = parts.count { it.period > currentPeriod() }
                        Text(
                            "يوزَّع على ${parts.size} ${if (parts.size == 1) "شهر" else "أشهر"}" +
                                (if (ahead > 0) " (منها $ahead مقدماً)" else "") + ":",
                            fontWeight = FontWeight.Bold,
                        )
                        parts.forEach { x ->
                            Row {
                                Text(Fmt.period(x.period), Modifier.weight(1f))
                                Text(
                                    state.money(x.amount) + if (x.full) "" else " (جزئي)",
                                    color = if (x.full) IncomeColor else WarnColor,
                                )
                            }
                        }
                    }
                }
            }

            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }

            Button(
                onClick = {
                    if (value == null || value <= 0) {
                        error = "أدخل مبلغاً صحيحاً"
                        return@Button
                    }
                    val txt = note.trim()
                    val day = epochDay
                    val token = vm.addTxns(
                        parts.map {
                            Txn(type = TxType.CONTRIBUTION, amount = it.amount, epochDay = day, memberId = m.id, period = it.period, note = txt)
                        }
                    )
                    nav.popBackStack()
                    if (nav.currentDestination?.route != "member/{id}") nav.navigate("member/${m.id}")
                    val paid = value
                    val savedParts = parts
                    toaster.saved(
                        "حُفظت دفعة ${state.money(paid)} ✓",
                        vm,
                        token,
                        more = listOf(
                            ToastAction("إرسال وصل", keep = true) {
                                val now = vm.state.value ?: state
                                val who = now.member(vm.realId(m.id)) ?: m
                                sendTo(context, who.phone, now.receiptText(who, paid, savedParts, day))
                            }
                        ),
                    )
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("حفظ الدفعة") }
        }
    }

    if (datePicker) {
        val pickerState = rememberDatePickerState(initialSelectedDateMillis = epochDay * DAY_MS)
        DatePickerDialog(
            onDismissRequest = { datePicker = false },
            confirmButton = {
                TextButton(onClick = {
                    pickerState.selectedDateMillis?.let { epochDay = it / DAY_MS }
                    datePicker = false
                }) { Text("تم") }
            },
            dismissButton = { TextButton(onClick = { datePicker = false }) { Text("إلغاء") } },
        ) {
            DatePicker(state = pickerState)
        }
    }
}

@Composable
private fun PickMember(state: FundState, nav: NavController) {
    var query by rememberSaveable { mutableStateOf("") }
    val q = query.trim()
    val list = state.members.filter { it.active && (q.isEmpty() || it.name.contains(q, ignoreCase = true)) }
    AppScaffold(title = "تسجيل دفعة", onBack = { nav.popBackStack() }) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                    placeholder = { Text("ابحث عن العضو") },
                    singleLine = true,
                )
            }
            if (list.isEmpty()) item { EmptyHint("لا يوجد أعضاء") }
            items(list, key = { it.id }) { m ->
                val st = state.stats(m)
                Card(
                    Modifier.fillMaxWidth().clickable {
                        nav.navigate(payRoute(m.id)) {
                            popUpTo("pay?member={member}&from={from}") { inclusive = true }
                        }
                    }
                ) {
                    ListItem(
                        leadingContent = { Avatar(m.name) },
                        headlineContent = { Text(m.name, fontWeight = FontWeight.Bold) },
                        supportingContent = { Text("${state.money(state.feeNow(m))} / شهر") },
                        trailingContent = {
                            if (st.arrears > 0) Text(state.money(st.arrears), color = ExpenseColor, fontWeight = FontWeight.Bold)
                            else Text("منتظم", color = IncomeColor)
                        },
                    )
                }
            }
        }
    }
}
