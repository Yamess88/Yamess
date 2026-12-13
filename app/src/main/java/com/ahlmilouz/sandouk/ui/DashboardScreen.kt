package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod

@Composable
fun DashboardScreen(state: FundState, vm: FundViewModel, nav: NavController) {
    val context = LocalContext.current
    val sync by vm.syncStatus.collectAsStateWithLifecycle()
    var picked by rememberSaveable { mutableIntStateOf(state.fyNow) }
    val year = if (picked in state.years) picked else state.fyNow
    val y = state.year(year)
    val isNow = year == state.fyNow
    val period = currentPeriod()
    val month = state.monthSummary(period)

    AppScaffold(
        title = state.settings.fundName,
        actions = {
            if (sync.state != SyncState.OFF) {
                IconButton(onClick = { vm.syncNow() }, enabled = sync.state != SyncState.SYNCING) {
                    Icon(Icons.Filled.Refresh, contentDescription = "مزامنة الآن")
                }
            }
            IconButton(onClick = { shareText(context, state.report()) }) {
                Icon(Icons.Filled.Share, contentDescription = "مشاركة التقرير")
            }
            IconButton(onClick = { nav.navigate("settings") }) {
                Icon(Icons.Filled.Settings, contentDescription = "الإعدادات")
            }
        },
        fab = {
            if (isNow && state.members.isNotEmpty()) {
                ExtendedFloatingActionButton(
                    onClick = { nav.navigate(payRoute()) },
                    icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                    text = { Text("تسجيل دفعة") },
                )
            }
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { YearSwitch(state, year, { picked = it }) }
            item {
                Card(
                    Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                    ),
                ) {
                    Column(Modifier.padding(20.dp)) {
                        Text(if (isNow) "الرصيد الحالي" else "رصيد نهاية السنة", style = MaterialTheme.typography.titleSmall)
                        Text(
                            state.money(y.closing),
                            style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.Bold,
                            color = if (y.closing >= 0) MaterialTheme.colorScheme.onPrimaryContainer else ExpenseColor,
                        )
                        Text("رصيد بداية السنة: ${state.money(y.opening)}", style = MaterialTheme.typography.bodySmall)
                        if (isNow && y.ahead > 0) {
                            Text("+ ${state.money(y.ahead)} دفعات مسبقة لأشهر السنة القادمة", style = MaterialTheme.typography.bodySmall)
                        }
                        if (sync.state != SyncState.OFF) {
                            Text(
                                syncLine(sync),
                                style = MaterialTheme.typography.bodySmall,
                                color = if (sync.state == SyncState.ERROR) ExpenseColor else MaterialTheme.colorScheme.onPrimaryContainer,
                                modifier = Modifier.clickable { nav.navigate("settings") },
                            )
                        }
                    }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StatCard("الاشتراكات", state.money(y.contrib), IncomeColor, Modifier.weight(1f))
                    StatCard(
                        "المصاريف", state.money(y.expenses), ExpenseColor, Modifier.weight(1f),
                        onClick = { nav.openTab("expenses") },
                    )
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    val owed = y.arrears + y.before
                    StatCard(
                        "إجمالي المستحقات", state.money(owed), if (owed > 0) WarnColor else IncomeColor, Modifier.weight(1f),
                        sub = when {
                            y.before > 0 -> "السنة ${state.money(y.arrears)} + السابقة ${state.money(y.before)}"
                            isNow -> "حتى نهاية الشهر الماضي"
                            else -> null
                        },
                        onClick = { nav.openTab("members") },
                    )
                    StatCard(
                        "التبرعات", state.money(y.donations), IncomeColor, Modifier.weight(1f),
                        onClick = { nav.openTab("expenses") },
                    )
                }
            }
            item {
                CollectChart(state, year) { p ->
                    MonthRequest.period = p
                    nav.openTab("month")
                }
            }
            if (isNow) {
                item {
                    Card(Modifier.fillMaxWidth().clickable { nav.openTab("month") }) {
                        Column(Modifier.padding(16.dp)) {
                            Text(
                                "اشتراكات ${Fmt.period(period)}",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                            )
                            Spacer(Modifier.height(8.dp))
                            val progress = if (month.expected > 0) {
                                (month.collected.toFloat() / month.expected).coerceIn(0f, 1f)
                            } else 0f
                            LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(8.dp))
                            Text(
                                "المحصّل ${state.money(month.collected)} من ${state.money(month.expected)} • دفع ${month.paidCount} من ${month.rows.size}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }
            }
            if (state.members.isEmpty()) {
                item {
                    EmptyHint("ابدأ بإضافة الأعضاء من تبويب «الأعضاء»، ثم سجّل الاشتراكات والمصاريف.")
                }
            }
            if (isNow && month.unpaid.isNotEmpty()) {
                item { SectionTitle("لم يدفعوا هذا الشهر (${month.unpaid.size})") }
                items(month.unpaid.take(8), key = { "u" + it.member.id }) { row ->
                    Card(Modifier.fillMaxWidth()) {
                        ListItem(
                            modifier = Modifier.clickable { nav.navigate("member/${row.member.id}") },
                            leadingContent = { Avatar(row.member.name) },
                            headlineContent = { Text(row.member.name) },
                            supportingContent = {
                                // dues stop at last month; the running month is shown apart
                                val arrears = state.stats(row.member).arrears
                                Column {
                                    if (arrears > 0) {
                                        Text("متأخرات ${state.money(arrears)}", color = WarnColor, fontWeight = FontWeight.Bold)
                                    }
                                    Text("${Fmt.monthName(period)}: ${state.money(row.due - row.paid)} (لم\u00A0يُستحق\u00A0بعد)")
                                }
                            },
                            trailingContent = {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = { sendTo(context, row.member.phone, state.remindText(row.member)) }) {
                                        Icon(Icons.Filled.Notifications, contentDescription = "تذكير", tint = WarnColor)
                                    }
                                    TextButton(onClick = { nav.navigate(payRoute(row.member.id)) }) { Text("تسجيل") }
                                }
                            },
                        )
                    }
                }
                if (month.unpaid.size > 8) {
                    item {
                        TextButton(onClick = { nav.openTab("month") }) { Text("عرض الكل (${month.unpaid.size}) ←") }
                    }
                }
            }
            if (y.list.isNotEmpty()) {
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { SectionTitle("عمليات السنة") }
                        TextButton(onClick = { nav.navigate("txns") }) { Text("الكل ←") }
                    }
                }
                items(y.list.take(6), key = { "t" + it.id }) { t ->
                    Card(Modifier.fillMaxWidth()) {
                        TxnRow(t, state) { nav.navigate(txnRoute(id = t.id)) }
                    }
                }
            }
        }
    }
}

/** One line describing the link with the Google sheet. */
fun syncLine(s: SyncStatus): String {
    val time = if (s.lastSync > 0) {
        java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(s.lastSync))
    } else "—"
    val pending = if (s.pending > 0) " • ${s.pending} تغيير بانتظار الإرسال" else ""
    val warn = if (s.warnings.isNotEmpty()) " • ⚠️ ${s.warnings.size} ملاحظة في الجدول" else ""
    return when (s.state) {
        SyncState.OFF -> ""
        SyncState.SYNCING -> "☁️ جارٍ المزامنة مع Google Sheets…"
        SyncState.ERROR -> "⚠️ تعذرت المزامنة: ${s.message}$pending"
        SyncState.IDLE, SyncState.OK -> "☁️ متصل بالجدول • آخر مزامنة $time$pending$warn"
    }
}
