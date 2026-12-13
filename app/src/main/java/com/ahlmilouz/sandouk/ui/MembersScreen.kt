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
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import com.ahlmilouz.sandouk.data.withFeeFrom
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod
import com.ahlmilouz.sandouk.util.epochDayOfPeriod
import com.ahlmilouz.sandouk.util.periodOfEpochDay
import com.ahlmilouz.sandouk.util.todayEpochDay

private enum class MemberFilter(val label: String) { ALL("الكل"), LATE("عليهم متأخرات"), OK("منتظمون"), OFF("موقوفون") }

@Composable
fun MembersScreen(state: FundState, nav: NavController) {
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(MemberFilter.ALL) }
    val askedLate = MembersRequest.late
    LaunchedEffect(askedLate) {
        if (askedLate) {
            filter = MemberFilter.LATE
            MembersRequest.late = false
        }
    }
    val rows = state.members.map { it to state.stats(it) }
    fun matches(f: MemberFilter, m: Member, st: MemberStats) = when (f) {
        MemberFilter.ALL -> true
        MemberFilter.LATE -> m.active && st.arrears > 0
        MemberFilter.OK -> m.active && st.arrears == 0L
        MemberFilter.OFF -> !m.active
    }
    val late = rows.filter { (m, st) -> matches(MemberFilter.LATE, m, st) }
    val q = query.trim()
    val list = rows
        .filter { (m, st) -> matches(filter, m, st) }
        .filter { (m, _) -> q.isEmpty() || m.name.contains(q, ignoreCase = true) || m.phone.contains(q) }
        .let { l -> if (filter == MemberFilter.LATE) l.sortedByDescending { it.second.arrears } else l }

    AppScaffold(
        title = "الأعضاء",
        actions = {
            IconButton(onClick = { nav.navigate(memberEditRoute()) }) {
                Icon(Icons.Filled.Add, contentDescription = "عضو جديد")
            }
        },
        fab = {
            ExtendedFloatingActionButton(
                onClick = { nav.navigate(memberEditRoute()) },
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("عضو جديد") },
            )
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StatCard(
                        "الأعضاء النشطون",
                        "${state.members.count { it.active }} من ${state.members.size}",
                        IncomeColor,
                        Modifier.weight(1f),
                    )
                    StatCard(
                        "المتأخرات حتى الآن",
                        state.money(late.sumOf { it.second.arrears }),
                        ExpenseColor,
                        Modifier.weight(1f),
                        sub = "${late.size} عضو",
                        onClick = { filter = MemberFilter.LATE },
                    )
                }
            }
            item {
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    MemberFilter.entries.forEach { f ->
                        FilterChip(
                            selected = filter == f,
                            onClick = { filter = f },
                            label = { Text("${f.label} ${rows.count { (m, st) -> matches(f, m, st) }}") },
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
                    placeholder = { Text("بحث بالاسم أو الهاتف") },
                    singleLine = true,
                )
            }
            if (state.members.isEmpty()) {
                item { EmptyHint("لا يوجد أعضاء بعد. اضغط «عضو جديد» لإضافة أول عضو.") }
            } else if (list.isEmpty()) {
                item { EmptyHint("لا يوجد أعضاء") }
            }
            items(list, key = { it.first.id }) { (m, st) ->
                Card(Modifier.fillMaxWidth().clickable { nav.navigate("member/${m.id}") }) {
                    ListItem(
                        leadingContent = { Avatar(m.name) },
                        headlineContent = {
                            Text(
                                if (m.active) m.name else "${m.name} (موقوف)",
                                fontWeight = FontWeight.Bold,
                            )
                        },
                        supportingContent = {
                            Text("${state.money(state.feeNow(m))} / شهر • المدفوع ${state.money(st.totalPaid)}")
                        },
                        trailingContent = {
                            when {
                                !m.active -> {}
                                st.arrears == 0L -> Text("منتظم", color = IncomeColor)
                                else -> Text(state.money(st.arrears), color = ExpenseColor, fontWeight = FontWeight.Bold)
                            }
                        },
                    )
                }
            }
        }
    }
}

@Composable
fun MemberDetailScreen(state: FundState, vm: FundViewModel, nav: NavController, id: Long) {
    val context = LocalContext.current
    val toaster = LocalToaster.current
    val member = state.member(id)
    var gridYear by rememberSaveable { mutableIntStateOf(state.fyNow) }
    var deleting by remember { mutableStateOf(false) }
    if (member == null) {
        AppScaffold("العضو", onBack = { nav.popBackStack() }) { pad ->
            Column(Modifier.padding(pad)) { EmptyHint("هذا العضو غير موجود") }
        }
        return
    }
    val st = state.stats(member)
    val hasTxns = state.txns.any { it.memberId == member.id }
    val steps = state.feeSteps(member)
    val last = state.lastPaid(member)
    val shownYear = if (gridYear in state.years) gridYear else state.fyNow

    AppScaffold(
        title = member.name,
        onBack = { nav.popBackStack() },
        actions = {
            IconButton(onClick = { nav.navigate(memberEditRoute(member.id)) }) {
                Icon(Icons.Filled.Edit, contentDescription = "تعديل")
            }
            IconButton(onClick = { deleting = true }) {
                Icon(Icons.Filled.Delete, contentDescription = "حذف")
            }
        },
        fab = {
            if (member.active) {
                ExtendedFloatingActionButton(
                    onClick = { nav.navigate(payRoute(member.id)) },
                    icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                    text = { Text("استلام اشتراك") },
                )
            }
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Avatar(member.name, big = true)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(
                                member.name + if (member.active) "" else " (موقوف)",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                            )
                            Text(
                                "منتسب منذ ${Fmt.period(periodOfEpochDay(member.joinedEpochDay))}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            if (member.phone.isNotBlank()) {
                                Text(member.phone, color = IncomeColor, modifier = Modifier.clickable { dial(context, member.phone) })
                            } else {
                                Text(
                                    "＋ أضف رقم الهاتف",
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.clickable { nav.navigate(memberEditRoute(member.id)) },
                                )
                            }
                        }
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (member.active && st.unpaidPeriods.isNotEmpty()) {
                            OutlinedButton(
                                onClick = { sendTo(context, member.phone, state.remindText(member)) },
                                modifier = Modifier.weight(1f),
                            ) {
                                Icon(Icons.Filled.Notifications, contentDescription = null)
                                Spacer(Modifier.width(4.dp))
                                Text("تذكير", maxLines = 1)
                            }
                        }
                        OutlinedButton(
                            onClick = { sendTo(context, member.phone, state.statementText(member, shownYear)) },
                            modifier = Modifier.weight(1f),
                        ) {
                            Icon(Icons.AutoMirrored.Filled.List, contentDescription = null)
                            Spacer(Modifier.width(4.dp))
                            Text("كشف حساب", maxLines = 1)
                        }
                        if (member.phone.isNotBlank()) {
                            OutlinedButton(onClick = { dial(context, member.phone) }, modifier = Modifier.weight(1f)) {
                                Icon(Icons.Filled.Phone, contentDescription = null)
                                Spacer(Modifier.width(4.dp))
                                Text("اتصال", maxLines = 1)
                            }
                        }
                }
            }
            item {
                YearGrid(state, member, shownYear, { gridYear = it }) { p -> nav.navigate(payRoute(member.id, p)) }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StatCard("الاشتراك الشهري", state.money(state.feeNow(member)), MaterialTheme.colorScheme.onSurface, Modifier.weight(1f))
                    StatCard(
                        "المتأخرات",
                        state.money(st.arrears),
                        if (st.arrears > 0) ExpenseColor else IncomeColor,
                        Modifier.weight(1f),
                    )
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StatCard("مجموع ما دفعه", state.money(st.totalPaid), IncomeColor, Modifier.weight(1f))
                    StatCard(
                        "آخر شهر مدفوع",
                        if (last > 0) Fmt.period(last) else "لا يوجد",
                        MaterialTheme.colorScheme.onSurface,
                        Modifier.weight(1f),
                    )
                }
            }
            if (steps.size > 1) {
                item { SectionTitle("سجل مبلغ الاشتراك") }
                item {
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(vertical = 4.dp)) {
                            steps.reversed().forEach { s ->
                                ListItem(
                                    headlineContent = { Text(if (s.from > 0) "ابتداءً من ${Fmt.period(s.from)}" else "في البداية") },
                                    trailingContent = { Text(state.money(s.fee), fontWeight = FontWeight.Bold) },
                                )
                            }
                        }
                    }
                }
            }
            if (member.notes.isNotBlank()) {
                item {
                    Card(Modifier.fillMaxWidth()) {
                        Text(member.notes, Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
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
                                        onClick = { nav.navigate(payRoute(member.id, p)) },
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
                text = "هل تريد حذف ${member.name}؟",
                confirmLabel = "حذف",
                onConfirm = {
                    val token = vm.deleteMember(member)
                    nav.popBackStack()
                    toaster.saved("حُذف ${member.name}", vm, token)
                },
                onDismiss = { deleting = false },
            )
        }
    }
}

/** Adds a member, or edits one. A new fee counts from a chosen month; the months before keep theirs. */
@Composable
fun MemberEditScreen(state: FundState, vm: FundViewModel, nav: NavController, id: Long) {
    val toaster = LocalToaster.current
    // the latest copy (a sync may have brought a newer fee history)
    val initial = if (id != 0L) state.member(id) else null
    val cur = currentPeriod()
    var name by rememberSaveable { mutableStateOf(initial?.name ?: "") }
    var phone by rememberSaveable { mutableStateOf(initial?.phone ?: "") }
    var fee by rememberSaveable {
        mutableStateOf(if (initial == null && state.settings.defaultFee > 0) state.settings.defaultFee.toString() else "")
    }
    var feeFrom by rememberSaveable { mutableIntStateOf(cur) }
    var joined by rememberSaveable { mutableIntStateOf(cur) }
    var exempt by rememberSaveable { mutableStateOf(true) }
    var notes by rememberSaveable { mutableStateOf(initial?.notes ?: "") }
    var active by rememberSaveable { mutableStateOf(initial?.active ?: true) }
    var error by remember { mutableStateOf<String?>(null) }
    val before = state.fyMonths(state.fyOf(joined)).filter { it < joined }

    AppScaffold(
        title = if (initial == null) "عضو جديد" else "تعديل العضو",
        onBack = { nav.popBackStack() },
    ) { pad ->
        Column(
            Modifier
                .padding(pad)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            OutlinedTextField(name, { name = it }, label = { Text("الاسم *") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(
                phone, { phone = it },
                label = { Text("الهاتف") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
            )
            if (initial != null) {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row {
                            Text("الاشتراك الشهري الآن", Modifier.weight(1f))
                            Text(state.money(state.feeNow(initial)), fontWeight = FontWeight.Bold)
                        }
                        OutlinedTextField(
                            fee, { fee = it },
                            label = { Text("مبلغ جديد (اتركه فارغاً إن لم يتغير)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        )
                        if (fee.isNotBlank()) {
                            Text("ابتداءً من شهر", fontWeight = FontWeight.Bold)
                            PeriodSelector(feeFrom, { feeFrom = it }, Modifier.fillMaxWidth())
                            Text(
                                "الأشهر التي قبله تبقى بالمبلغ القديم.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            } else {
                OutlinedTextField(
                    fee, { fee = it },
                    label = { Text("الاشتراك الشهري *") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
                Text("شهر الانتساب", fontWeight = FontWeight.Bold)
                Card { PeriodSelector(joined, { joined = it }, Modifier.fillMaxWidth()) }
                if (before.isNotEmpty()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = exempt, onCheckedChange = { exempt = it })
                        Text(
                            "إعفاء الأشهر التي سبقت انتسابه في السنة المالية ${state.fyLabel(state.fyOf(joined))} " +
                                "(${before.size} ${if (before.size == 1) "شهر" else "أشهر"}: ${Fmt.period(before.first())}" +
                                (if (before.size > 1) " – ${Fmt.period(before.last())}" else "") + ")",
                            Modifier.weight(1f),
                        )
                    }
                }
            }
            OutlinedTextField(notes, { notes = it }, label = { Text("ملاحظات") }, modifier = Modifier.fillMaxWidth())
            if (initial != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("عضو نشط", Modifier.weight(1f))
                    Switch(checked = active, onCheckedChange = { active = it })
                }
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(
                onClick = {
                    val n = name.replace(Regex("\\s+"), " ").trim()
                    val feeValue = if (fee.isBlank()) null else fee.toAmount()
                    when {
                        n.isEmpty() -> error = "الاسم مطلوب"
                        fee.isNotBlank() && (feeValue == null || feeValue < 0) -> error = "مبلغ الاشتراك غير صحيح"
                        state.members.any { it.name == n && it.id != initial?.id } -> error = "يوجد عضو بنفس الاسم"
                        initial != null && feeValue != null && feeFrom < state.memberStart(initial) ->
                            error = "الشهر قبل انتساب العضو"
                        initial == null && (feeValue == null || feeValue <= 0) -> error = "أدخل مبلغ الاشتراك الشهري"
                        initial != null -> {
                            var m = initial.copy(name = n, phone = phone.trim(), notes = notes.trim(), active = active)
                            if (feeValue != null) m = m.withFeeFrom(feeFrom, feeValue)
                            vm.saveMember(m)
                            nav.popBackStack()
                            toaster.show("حُفظت بيانات $n ✓")
                        }
                        else -> {
                            val f = feeValue ?: 0L
                            val (newId, token) = vm.addMember(
                                Member(
                                    name = n,
                                    phone = phone.trim(),
                                    monthlyFee = f,
                                    fees = "0:$f",
                                    active = true,
                                    joinedEpochDay = epochDayOfPeriod(joined),
                                    notes = notes.trim(),
                                ),
                                if (exempt) before else emptyList(),
                                todayEpochDay(),
                            )
                            nav.popBackStack()
                            nav.navigate("member/$newId")
                            toaster.saved("أُضيف $n ✓", vm, token, afterUndo = { nav.popBackStack() })
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("حفظ") }
        }
    }
}
