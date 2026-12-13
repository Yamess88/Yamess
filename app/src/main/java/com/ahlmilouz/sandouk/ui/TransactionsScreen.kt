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
import androidx.compose.material.icons.filled.Search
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
import androidx.compose.ui.platform.LocalContext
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
    var query by rememberSaveable { mutableStateOf("") }
    val q = query.trim()
    fun hay(t: Txn) = listOf(
        t.memberId?.let { state.memberNames[it] }.orEmpty(),
        t.category,
        t.note,
        t.amount.toString(),
        t.period?.let { Fmt.period(it) }.orEmpty(),
    ).joinToString(" ")
    val list = state.txns.filter { (filter == null || it.type.name == filter) && (q.isEmpty() || hay(it).contains(q, ignoreCase = true)) }
    val total = list.sumOf { if (it.type.isIncome) it.amount else -it.amount }

    AppScaffold(
        title = "العمليات",
        onBack = { nav.popBackStack() },
        fab = {
            FloatingActionButton(onClick = { nav.navigate(txnRoute(type = if (filter == "DONATION") "DONATION" else "EXPENSE")) }) {
                Icon(Icons.Filled.Add, contentDescription = "مصروف أو تبرع جديد")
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
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                    placeholder = { Text("بحث: اسم، بند، مبلغ، شهر…") },
                    singleLine = true,
                )
            }
            item {
                Text(
                    "${list.size} عملية • المجموع: ${state.money(kotlin.math.abs(total))}",
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Bold,
                )
            }
            if (list.isEmpty()) item { EmptyHint("لا توجد عمليات") }
            items(list.take(300), key = { it.id }) { t ->
                Card(Modifier.fillMaxWidth()) {
                    TxnRow(t, state) { nav.navigate(txnRoute(id = t.id)) }
                }
            }
            if (list.size > 300) item { EmptyHint("يظهر آخر 300 عملية فقط؛ الكل موجود في جدول «العمليات».") }
        }
    }
}

/**
 * Adds an expense or a donation, or edits any transaction.
 * New payments go through «تسجيل دفعة»; exemptions are only for the months before a member joined.
 */
@Composable
fun TxnEditorScreen(
    state: FundState,
    vm: FundViewModel,
    nav: NavController,
    id: Long,
    presetType: String,
) {
    val toaster = LocalToaster.current
    val existing = remember(id) { if (id != 0L) state.txns.find { it.id == id } else null }
    if (id != 0L && existing == null) {
        AppScaffold("العملية", onBack = { nav.popBackStack() }) { pad ->
            Column(Modifier.padding(pad)) { EmptyHint("هذه العملية غير موجودة") }
        }
        return
    }
    var deleting by remember { mutableStateOf(false) }
    if (existing != null && existing.type == TxType.EXEMPTION) {
        AppScaffold(
            title = "إعفاء",
            onBack = { nav.popBackStack() },
            actions = {
                IconButton(onClick = { deleting = true }) { Icon(Icons.Filled.Delete, contentDescription = "حذف") }
            },
        ) { pad ->
            Card(Modifier.padding(pad).padding(16.dp).fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(existing.memberId?.let { state.memberNames[it] }.orEmpty(), fontWeight = FontWeight.Bold)
                    Text("معفى من اشتراك ${existing.period?.let { Fmt.period(it) }.orEmpty()}")
                    Text(
                        "الإعفاء يكون فقط للأشهر التي سبقت الانتساب. يمكنك حذفه من الزر أعلاه.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        if (deleting) {
            ConfirmDialog(
                title = "حذف الإعفاء",
                text = "سيُحسب هذا الشهر على العضو. متابعة؟",
                confirmLabel = "حذف",
                onConfirm = { vm.deleteTxn(existing); nav.popBackStack() },
                onDismiss = { deleting = false },
            )
        }
        return
    }

    val type = existing?.type ?: if (presetType == "DONATION") TxType.DONATION else TxType.EXPENSE
    var chosen by rememberSaveable { mutableStateOf(type) }
    var memberId by rememberSaveable { mutableLongStateOf(existing?.memberId ?: 0L) }
    var period by rememberSaveable { mutableIntStateOf(existing?.period ?: currentPeriod()) }
    var amount by rememberSaveable { mutableStateOf(existing?.amount?.toString() ?: "") }
    var epochDay by rememberSaveable { mutableLongStateOf(existing?.epochDay ?: todayEpochDay()) }
    var category by rememberSaveable { mutableStateOf(existing?.category ?: "") }
    var note by rememberSaveable { mutableStateOf(existing?.note ?: "") }
    var error by remember { mutableStateOf<String?>(null) }
    var memberMenu by remember { mutableStateOf(false) }
    var datePicker by remember { mutableStateOf(false) }
    val monthly = chosen == TxType.CONTRIBUTION

    AppScaffold(
        title = if (existing == null) "${chosen.label} جديد" else "تعديل ${chosen.label}",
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
            if (existing == null) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(TxType.EXPENSE, TxType.DONATION).forEach { t ->
                        FilterChip(selected = chosen == t, onClick = { chosen = t }, label = { Text(t.label) })
                    }
                }
            }

            if (monthly) {
                Text("العضو", fontWeight = FontWeight.Bold)
                Text(state.memberNames[memberId] ?: "—")
                Text("عن شهر", fontWeight = FontWeight.Bold)
                Card { PeriodSelector(period, { period = it }, Modifier.fillMaxWidth()) }
            } else {
                Text(if (chosen == TxType.DONATION) "العضو المتبرع (اختياري)" else "لصالح عضو (اختياري)", fontWeight = FontWeight.Bold)
                Box {
                    OutlinedButton(onClick = { memberMenu = true }, modifier = Modifier.fillMaxWidth()) {
                        Text(state.memberNames[memberId] ?: "— بدون عضو —")
                    }
                    DropdownMenu(expanded = memberMenu, onDismissRequest = { memberMenu = false }) {
                        DropdownMenuItem(
                            text = { Text("— بدون عضو —") },
                            onClick = { memberId = 0; memberMenu = false },
                        )
                        state.members.filter { it.active || it.id == memberId }.forEach { m ->
                            DropdownMenuItem(
                                text = { Text(m.name) },
                                onClick = { memberId = m.id; memberMenu = false },
                            )
                        }
                    }
                }
            }

            OutlinedTextField(
                amount, { amount = it },
                label = { Text("المبلغ (${state.settings.currency}) *") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )

            Text("التاريخ", fontWeight = FontWeight.Bold)
            OutlinedButton(onClick = { datePicker = true }, modifier = Modifier.fillMaxWidth()) {
                Text(Fmt.date(epochDay))
            }

            if (chosen == TxType.EXPENSE) {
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
                    state.usedCategories().take(15).forEach { c ->
                        SuggestionChip(onClick = { category = c }, label = { Text(c) })
                    }
                }
            }
            if (chosen == TxType.DONATION && memberId == 0L) {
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
                    val v = amount.toAmount()
                    if (v == null || v <= 0) {
                        error = "أدخل مبلغاً صحيحاً"
                        return@Button
                    }
                    val t = Txn(
                        id = existing?.id ?: 0L,
                        type = chosen,
                        amount = v,
                        epochDay = epochDay,
                        memberId = memberId.takeIf { it != 0L },
                        period = if (monthly) period else null,
                        category = when {
                            chosen == TxType.EXPENSE -> category.trim()
                            chosen == TxType.DONATION && memberId == 0L -> category.trim()
                            else -> ""
                        },
                        note = note.trim(),
                    )
                    nav.popBackStack()
                    if (existing != null) {
                        vm.saveTxn(t)
                        toaster.show("حُفظ التعديل ✓")
                    } else {
                        val token = vm.addTxns(listOf(t))
                        toaster.saved("حُفظ ${chosen.label} ${state.money(v)} ✓", vm, token)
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
