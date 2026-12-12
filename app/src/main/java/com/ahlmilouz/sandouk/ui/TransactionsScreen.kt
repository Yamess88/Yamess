@file:OptIn(ExperimentalMaterial3Api::class)

package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.Modifier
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

@Composable
fun TransactionsScreen(state: FundState, nav: NavController) {
    // null = all types
    var filter by rememberSaveable { mutableStateOf<String?>(null) }
    val list = state.txns.filter { filter == null || it.type.name == filter }
    val total = list.sumOf { if (it.type.isIncome) it.amount else -it.amount }

    AppScaffold(
        title = "العمليات",
        fab = {
            FloatingActionButton(onClick = { nav.navigate(txnRoute(type = filter.orEmpty())) }) {
                Icon(Icons.Filled.Add, contentDescription = "عملية جديدة")
            }
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text("الكل") })
                    TxType.entries.forEach { t ->
                        FilterChip(
                            selected = filter == t.name,
                            onClick = { filter = t.name },
                            label = { Text(t.label) },
                        )
                    }
                }
            }
            item {
                Text(
                    "${list.size} عملية • المجموع: ${state.money(kotlin.math.abs(total))}",
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Bold,
                )
            }
            if (list.isEmpty()) item { EmptyHint("لا توجد عمليات") }
            items(list, key = { it.id }) { t ->
                Card(Modifier.fillMaxWidth()) {
                    TxnRow(t, state) { nav.navigate(txnRoute(id = t.id)) }
                }
            }
        }
    }
}

private val expenseCategories = listOf("مساعدة اجتماعية", "علاج", "مناسبة", "تعليم", "مصاريف إدارية", "أخرى")

@Composable
fun TxnEditorScreen(
    state: FundState,
    vm: FundViewModel,
    nav: NavController,
    id: Long,
    presetType: String,
    presetMember: Long,
    presetPeriod: Int,
) {
    val existing = remember(id) { state.txns.find { it.id == id } }
    val initialType = existing?.type
        ?: TxType.entries.find { it.name == presetType }
        ?: TxType.CONTRIBUTION

    fun defaultAmountFor(memberId: Long, period: Int): String {
        val m = state.member(memberId) ?: return ""
        val left = m.monthlyFee - state.paidFor(m.id, period)
        return if (left > 0) left.toString() else ""
    }

    var type by rememberSaveable { mutableStateOf(initialType) }
    var memberId by rememberSaveable { mutableLongStateOf(existing?.memberId ?: presetMember) }
    var period by rememberSaveable {
        mutableIntStateOf(existing?.period ?: presetPeriod.takeIf { it > 0 } ?: currentPeriod())
    }
    var amount by rememberSaveable {
        mutableStateOf(
            existing?.amount?.toString()
                ?: if (initialType == TxType.CONTRIBUTION && presetMember != 0L) defaultAmountFor(presetMember, period) else ""
        )
    }
    var epochDay by rememberSaveable { mutableLongStateOf(existing?.epochDay ?: todayEpochDay()) }
    var category by rememberSaveable { mutableStateOf(existing?.category ?: "") }
    var note by rememberSaveable { mutableStateOf(existing?.note ?: "") }
    var error by remember { mutableStateOf<String?>(null) }
    var memberMenu by remember { mutableStateOf(false) }
    var datePicker by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    AppScaffold(
        title = if (existing == null) "عملية جديدة" else "تعديل العملية",
        onBack = { nav.popBackStack() },
        actions = {
            if (existing != null) {
                IconButton(onClick = { deleting = true }) {
                    Icon(Icons.Filled.Delete, contentDescription = "حذف")
                }
            }
        },
    ) { pad ->
        Column(
            Modifier
                .padding(pad)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("نوع العملية", fontWeight = FontWeight.Bold)
            Row(
                Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                TxType.entries.forEach { t ->
                    FilterChip(selected = type == t, onClick = { type = t }, label = { Text(t.label) })
                }
            }

            val memberLabel = when (type) {
                TxType.CONTRIBUTION, TxType.EXEMPTION -> "العضو *"
                TxType.DONATION -> "العضو المتبرع (اختياري)"
                TxType.EXPENSE -> "لصالح عضو (اختياري)"
            }
            Text(memberLabel, fontWeight = FontWeight.Bold)
            Box {
                OutlinedButton(onClick = { memberMenu = true }, modifier = Modifier.fillMaxWidth()) {
                    Text(state.memberNames[memberId] ?: "اختر العضو")
                }
                DropdownMenu(expanded = memberMenu, onDismissRequest = { memberMenu = false }) {
                    if (!type.isMonthly) {
                        DropdownMenuItem(
                            text = { Text("— بدون عضو —") },
                            onClick = { memberId = 0; memberMenu = false },
                        )
                    }
                    state.members.filter { it.active || it.id == memberId }.forEach { m ->
                        DropdownMenuItem(
                            text = { Text(m.name) },
                            onClick = {
                                memberId = m.id
                                memberMenu = false
                                if (type == TxType.CONTRIBUTION && existing == null) {
                                    amount = defaultAmountFor(m.id, period)
                                }
                            },
                        )
                    }
                }
            }

            if (type.isMonthly) {
                Text("عن شهر", fontWeight = FontWeight.Bold)
                Card {
                    PeriodSelector(period, { period = it }, Modifier.fillMaxWidth())
                }
                if (memberId != 0L) {
                    val paid = state.paidFor(memberId, period) -
                        (existing?.takeIf { it.period == period && it.memberId == memberId }?.amount ?: 0L)
                    if (paid > 0) {
                        Text(
                            "سبق تسجيل ${state.money(paid)} لهذا العضو عن هذا الشهر",
                            color = MaterialTheme.colorScheme.secondary,
                        )
                    }
                }
            }

            if (type != TxType.EXEMPTION) {
                OutlinedTextField(
                    amount, { amount = it },
                    label = { Text("المبلغ (${state.settings.currency}) *") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
            }

            Text("التاريخ", fontWeight = FontWeight.Bold)
            OutlinedButton(onClick = { datePicker = true }, modifier = Modifier.fillMaxWidth()) {
                Text(Fmt.date(epochDay))
            }

            if (type == TxType.EXPENSE) {
                OutlinedTextField(
                    category, { category = it },
                    label = { Text("البند") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    expenseCategories.forEach { c ->
                        SuggestionChip(onClick = { category = c }, label = { Text(c) })
                    }
                }
            }
            if (type == TxType.DONATION && memberId == 0L) {
                OutlinedTextField(
                    category, { category = it },
                    label = { Text("اسم المتبرع / الجهة") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
            }

            OutlinedTextField(
                note, { note = it },
                label = { Text("ملاحظة") },
                modifier = Modifier.fillMaxWidth(),
            )

            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }

            Button(
                onClick = {
                    val v = if (type == TxType.EXEMPTION) 0L else amount.toAmount()
                    when {
                        v == null || (v <= 0 && type != TxType.EXEMPTION) -> error = "أدخل مبلغاً صحيحاً"
                        type.isMonthly && memberId == 0L -> error = "اختر العضو"
                        else -> {
                            val base = existing ?: Txn(type = type, amount = v, epochDay = epochDay)
                            vm.saveTxn(
                                base.copy(
                                    type = type,
                                    amount = v,
                                    epochDay = epochDay,
                                    memberId = memberId.takeIf { it != 0L },
                                    period = if (type.isMonthly) period else null,
                                    category = when {
                                        type == TxType.EXPENSE -> category.trim()
                                        type == TxType.DONATION && memberId == 0L -> category.trim()
                                        else -> ""
                                    },
                                    note = note.trim(),
                                )
                            )
                            nav.popBackStack()
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("حفظ") }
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

    if (deleting && existing != null) {
        ConfirmDialog(
            title = "حذف العملية",
            text = "هل تريد حذف هذه العملية (${existing.type.label} ${state.money(existing.amount)})؟",
            confirmLabel = "حذف",
            onConfirm = {
                vm.deleteTxn(existing)
                nav.popBackStack()
            },
            onDismiss = { deleting = false },
        )
    }
}
