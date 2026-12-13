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
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Card
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.ahlmilouz.sandouk.util.currentPeriod

/** Month view: who paid, who did not, with reminders and one tap to record a payment. */
@Composable
fun MonthScreen(state: FundState, nav: NavController) {
    val context = LocalContext.current
    var period by rememberSaveable { mutableIntStateOf(currentPeriod()) }
    val asked = MonthRequest.period
    LaunchedEffect(asked) {
        if (asked > 0) {
            period = asked
            MonthRequest.period = 0
        }
    }
    val summary = state.monthSummary(period)

    AppScaffold(
        title = "الاشتراكات الشهرية",
        actions = {
            IconButton(onClick = { shareText(context, state.unpaidListText(period)) }) {
                Icon(Icons.Filled.Share, contentDescription = "مشاركة القائمة")
            }
        },
        fab = {
            if (state.members.isNotEmpty()) {
                ExtendedFloatingActionButton(
                    onClick = { nav.navigate(payRoute()) },
                    icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                    text = { Text("استلام اشتراك") },
                )
            }
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        PeriodSelector(period, { period = it }, Modifier.fillMaxWidth())
                        Text(
                            "السنة المالية ${state.fyLabel(state.fyOf(period))}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.align(Alignment.CenterHorizontally),
                        )
                        Spacer(Modifier.height(6.dp))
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
                    EmptyHint("لا يوجد أعضاء مطالَبون باشتراك في هذا الشهر.")
                }
            }
            items(summary.rows, key = { it.member.id }) { row ->
                Card(Modifier.fillMaxWidth().clickable { nav.navigate("member/${row.member.id}") }) {
                    ListItem(
                        leadingContent = { Avatar(row.member.name) },
                        headlineContent = { Text(row.member.name) },
                        supportingContent = {
                            Text(
                                when {
                                    row.exempt -> "معفى (قبل الانتساب)"
                                    row.due > 0 -> "مدفوع ${state.money(row.paid)} من ${state.money(row.due)}"
                                    else -> "مدفوع ${state.money(row.paid)}"
                                }
                            )
                        },
                        trailingContent = {
                            if (row.isPaid) {
                                Icon(Icons.Filled.CheckCircle, contentDescription = "مدفوع", tint = IncomeColor)
                            } else {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = { sendTo(context, row.member.phone, state.remindText(row.member)) }) {
                                        Icon(Icons.Filled.Notifications, contentDescription = "تذكير", tint = WarnColor)
                                    }
                                    FilledTonalButton(onClick = { nav.navigate(payRoute(row.member.id, period)) }) { Text("تسجيل") }
                                }
                            }
                        },
                    )
                }
            }
        }
    }
}
