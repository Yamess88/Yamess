package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
            ExtendedFloatingActionButton(
                onClick = { nav.navigate(txnRoute()) },
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("عملية جديدة") },
            )
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Card(
                    Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                    ),
                ) {
                    Column(Modifier.padding(20.dp)) {
                        Text("الرصيد الحالي", style = MaterialTheme.typography.titleSmall)
                        Text(
                            state.money(state.balance),
                            style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.Bold,
                            color = if (state.balance >= 0) MaterialTheme.colorScheme.onPrimaryContainer else ExpenseColor,
                        )
                        Text(
                            "${state.members.count { it.active }} عضو نشط • ${state.txns.size} عملية",
                            style = MaterialTheme.typography.bodySmall,
                        )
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
                    StatCard("إجمالي المداخيل", state.money(state.income), IncomeColor, Modifier.weight(1f))
                    StatCard("إجمالي المصاريف", state.money(state.expense), ExpenseColor, Modifier.weight(1f))
                }
            }
            if (state.totalArrears > 0) {
                item {
                    StatCard(
                        "إجمالي المتأخرات على الأعضاء (حتى نهاية الشهر الماضي)",
                        state.money(state.totalArrears),
                        ExpenseColor,
                        Modifier.fillMaxWidth(),
                    )
                }
            }
            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp)) {
                        Text(
                            "اشتراكات ${Fmt.period(period)}",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                        )
                        Spacer(Modifier.height(8.dp))
                        Text("المحصّل: ${state.money(month.collected)} من ${state.money(month.expected)}")
                        Spacer(Modifier.height(8.dp))
                        val progress = if (month.expected > 0) {
                            (month.collected.toFloat() / month.expected).coerceIn(0f, 1f)
                        } else 0f
                        LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(8.dp))
                        Text(
                            "دفع ${month.paidCount} من ${month.rows.size} عضو",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
            if (state.members.isEmpty()) {
                item {
                    EmptyHint("ابدأ بإضافة الأعضاء من تبويب «الأعضاء»، ثم سجّل الاشتراكات والمصاريف.")
                }
            }
            if (month.unpaid.isNotEmpty()) {
                item { SectionTitle("لم يدفعوا بعد هذا الشهر (${month.unpaid.size})") }
                items(month.unpaid, key = { "u" + it.member.id }) { row ->
                    Card(Modifier.fillMaxWidth()) {
                        ListItem(
                            headlineContent = { Text(row.member.name) },
                            supportingContent = {
                                Text("المستحق: ${state.money(row.due - row.paid)}")
                            },
                            trailingContent = {
                                TextButton(onClick = {
                                    nav.navigate(txnRoute(type = "CONTRIBUTION", member = row.member.id, period = period))
                                }) { Text("تسجيل دفع") }
                            },
                        )
                    }
                }
            }
            if (state.txns.isNotEmpty()) {
                item { SectionTitle("آخر العمليات") }
                items(state.txns.take(5), key = { "t" + it.id }) { t ->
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
