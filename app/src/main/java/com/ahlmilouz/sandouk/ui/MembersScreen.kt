package com.ahlmilouz.sandouk.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Card
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import com.ahlmilouz.sandouk.data.Member
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod

@Composable
fun MembersScreen(state: FundState, vm: FundViewModel, nav: NavController) {
    var query by rememberSaveable { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    val list = state.members.filter {
        query.isBlank() || it.name.contains(query.trim(), ignoreCase = true) || it.phone.contains(query.trim())
    }

    AppScaffold(
        title = "الأعضاء (${state.members.size})",
        fab = {
            FloatingActionButton(onClick = { adding = true }) {
                Icon(Icons.Filled.Add, contentDescription = "إضافة عضو")
            }
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                    placeholder = { Text("بحث بالاسم أو الهاتف") },
                    singleLine = true,
                )
            }
            if (state.members.isEmpty()) {
                item { EmptyHint("لا يوجد أعضاء بعد. اضغط + لإضافة أول عضو.") }
            }
            items(list, key = { it.id }) { m ->
                val st = state.stats(m)
                Card(Modifier.fillMaxWidth().clickable { nav.navigate("member/${m.id}") }) {
                    ListItem(
                        headlineContent = {
                            Text(
                                if (m.active) m.name else "${m.name} (موقوف)",
                                fontWeight = FontWeight.Bold,
                            )
                        },
                        supportingContent = {
                            Text(
                                buildString {
                                    if (m.monthlyFee > 0) append("الاشتراك: ${state.money(m.monthlyFee)}/شهر • ")
                                    append("المدفوع: ${state.money(st.totalPaid)}")
                                }
                            )
                        },
                        trailingContent = {
                            when {
                                !m.active || m.monthlyFee == 0L -> {}
                                st.unpaidPeriods.isEmpty() -> Text("منتظم", color = IncomeColor)
                                else -> Text("متأخر ${st.unpaidPeriods.size} شهر", color = ExpenseColor)
                            }
                        },
                    )
                }
            }
        }
    }

    if (adding) {
        MemberDialog(
            initial = null,
            defaultFee = state.settings.defaultFee,
            onDismiss = { adding = false },
            onSave = { vm.saveMember(it); adding = false },
        )
    }
}

@Composable
fun MemberDetailScreen(state: FundState, vm: FundViewModel, nav: NavController, id: Long) {
    val context = LocalContext.current
    val member = state.member(id)
    if (member == null) {
        AppScaffold("العضو", onBack = { nav.popBackStack() }) { pad ->
            Column(Modifier.padding(pad)) { EmptyHint("هذا العضو غير موجود") }
        }
        return
    }
    val st = state.stats(member)
    var editing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val hasTxns = state.txns.any { it.memberId == member.id }

    AppScaffold(
        title = member.name,
        onBack = { nav.popBackStack() },
        actions = {
            if (st.unpaidPeriods.isNotEmpty()) {
                IconButton(onClick = {
                    val months = st.unpaidPeriods.joinToString("، ") { Fmt.period(it) }
                    val total = member.monthlyFee * st.unpaidPeriods.size
                    shareText(
                        context,
                        "السلام عليكم ${member.name}\nتذكير ودي من ${state.settings.fundName}:\n" +
                            "الاشتراكات غير المسددة: $months\nالمجموع: ${state.money(total)}\nجزاكم الله خيرا",
                    )
                }) { Icon(Icons.Filled.Share, contentDescription = "إرسال تذكير") }
            }
            IconButton(onClick = { editing = true }) {
                Icon(Icons.Filled.Edit, contentDescription = "تعديل")
            }
            IconButton(onClick = { deleting = true }) {
                Icon(Icons.Filled.Delete, contentDescription = "حذف")
            }
        },
        fab = {
            ExtendedFloatingActionButton(
                onClick = {
                    val p = st.unpaidPeriods.firstOrNull() ?: currentPeriod()
                    nav.navigate(txnRoute(type = "CONTRIBUTION", member = member.id, period = p))
                },
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("تسجيل دفعة") },
            )
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (member.phone.isNotBlank()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("الهاتف: ${member.phone}", Modifier.weight(1f))
                                IconButton(onClick = {
                                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${member.phone}")))
                                }) { Icon(Icons.Filled.Phone, contentDescription = "اتصال") }
                            }
                        }
                        Text(
                            if (member.monthlyFee > 0) "الاشتراك الشهري: ${state.money(member.monthlyFee)}"
                            else "بدون اشتراك شهري ثابت"
                        )
                        Text("تاريخ الانضمام: ${Fmt.date(member.joinedEpochDay)}")
                        Text("الحالة: " + if (member.active) "نشط" else "موقوف")
                        if (member.notes.isNotBlank()) Text("ملاحظات: ${member.notes}")
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StatCard("مجموع ما دفعه", state.money(st.totalPaid), IncomeColor, Modifier.weight(1f))
                    StatCard(
                        "المتأخرات",
                        state.money(member.monthlyFee * st.unpaidPeriods.size),
                        if (st.unpaidPeriods.isEmpty()) IncomeColor else ExpenseColor,
                        Modifier.weight(1f),
                    )
                }
            }
            if (st.unpaidPeriods.isNotEmpty()) {
                item { SectionTitle("أشهر غير مسددة (${st.unpaidPeriods.size})") }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        st.unpaidPeriods.chunked(3).forEach { chunk ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                chunk.forEach { p ->
                                    AssistChip(
                                        onClick = {
                                            nav.navigate(txnRoute(type = "CONTRIBUTION", member = member.id, period = p))
                                        },
                                        label = { Text(Fmt.period(p)) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            item { SectionTitle("سجل الدفعات (${st.payments.size})") }
            if (st.payments.isEmpty()) item { EmptyHint("لا توجد دفعات مسجلة") }
            items(st.payments, key = { it.id }) { t ->
                Card(Modifier.fillMaxWidth()) {
                    TxnRow(t, state) { nav.navigate(txnRoute(id = t.id)) }
                }
            }
        }
    }

    if (editing) {
        MemberDialog(
            initial = member,
            defaultFee = state.settings.defaultFee,
            onDismiss = { editing = false },
            onSave = { vm.saveMember(it); editing = false },
        )
    }
    if (deleting) {
        if (hasTxns) {
            AlertDialog(
                onDismissRequest = { deleting = false },
                title = { Text("لا يمكن حذف هذا العضو") },
                text = {
                    Text("لهذا العضو عمليات مسجلة، وحذفه يُفسد الحسابات. يمكنك إيقاف عضويته بدلاً من ذلك؛ تبقى دفعاته محفوظة ولا تُحسب عليه أشهر جديدة.")
                },
                confirmButton = {
                    if (member.active) {
                        TextButton(onClick = {
                            vm.saveMember(member.copy(active = false))
                            deleting = false
                        }) { Text("إيقاف العضوية") }
                    }
                },
                dismissButton = { TextButton(onClick = { deleting = false }) { Text("إغلاق") } },
            )
        } else {
            ConfirmDialog(
                title = "حذف العضو",
                text = "هل تريد حذف ${member.name} نهائياً؟",
                confirmLabel = "حذف",
                onConfirm = {
                    vm.deleteMember(member)
                    nav.popBackStack()
                },
                onDismiss = { deleting = false },
            )
        }
    }
}

@Composable
fun MemberDialog(
    initial: Member?,
    defaultFee: Long,
    onDismiss: () -> Unit,
    onSave: (Member) -> Unit,
) {
    var name by rememberSaveable { mutableStateOf(initial?.name ?: "") }
    var phone by rememberSaveable { mutableStateOf(initial?.phone ?: "") }
    var fee by rememberSaveable {
        mutableStateOf((initial?.monthlyFee ?: defaultFee).let { if (it > 0) it.toString() else "" })
    }
    var notes by rememberSaveable { mutableStateOf(initial?.notes ?: "") }
    var active by rememberSaveable { mutableStateOf(initial?.active ?: true) }
    var error by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) "عضو جديد" else "تعديل العضو") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(name, { name = it }, label = { Text("الاسم *") }, singleLine = true)
                OutlinedTextField(
                    phone, { phone = it },
                    label = { Text("الهاتف") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                )
                OutlinedTextField(
                    fee, { fee = it },
                    label = { Text("الاشتراك الشهري") },
                    supportingText = { Text("اتركه فارغاً إذا لم يكن له اشتراك ثابت") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
                OutlinedTextField(notes, { notes = it }, label = { Text("ملاحظات") })
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("عضو نشط", Modifier.weight(1f))
                    Switch(checked = active, onCheckedChange = { active = it })
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val feeValue = if (fee.isBlank()) 0L else fee.toAmount()
                when {
                    name.isBlank() -> error = "الاسم مطلوب"
                    feeValue == null || feeValue < 0 -> error = "مبلغ الاشتراك غير صحيح"
                    else -> {
                        val base = initial ?: Member(name = "")
                        onSave(
                            base.copy(
                                name = name.trim(),
                                phone = phone.trim(),
                                monthlyFee = feeValue,
                                notes = notes.trim(),
                                active = active,
                            )
                        )
                    }
                }
            }) { Text("حفظ") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("إلغاء") } },
    )
}
