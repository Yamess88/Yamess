package com.ahlmilouz.sandouk.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Card
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.material3.MaterialTheme
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.periodOfEpochDay
import androidx.navigation.NavController
import com.ahlmilouz.sandouk.data.TxType

/** Expenses and donations of one fiscal year. */
@Composable
fun ExpensesScreen(state: FundState, nav: NavController) {
    var picked by rememberSaveable { mutableIntStateOf(state.fyNow) }
    val year = if (picked in state.years) picked else state.fyNow
    val y = state.year(year)
    val expenses = y.list.filter { it.type == TxType.EXPENSE }.sortedByDescending { it.epochDay }
    val donations = y.list.filter { it.type == TxType.DONATION }.sortedByDescending { it.epochDay }

    AppScaffold(
        title = "المصاريف",
        actions = {
            IconButton(onClick = { nav.navigate("txns") }) {
                Icon(Icons.AutoMirrored.Filled.List, contentDescription = "كل العمليات")
            }
        },
        fab = {
            ExtendedFloatingActionButton(
                onClick = { nav.navigate(txnRoute(type = "EXPENSE")) },
                icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                text = { Text("مصروف") },
            )
        },
    ) { pad ->
        LazyColumn(
            Modifier.padding(pad).fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item { YearSwitch(state, year, { picked = it }) }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StatCard("مصاريف السنة", state.money(y.expenses), ExpenseColor, Modifier.weight(1f), sub = "${expenses.size} عملية")
                    StatCard("تبرعات السنة", state.money(y.donations), IncomeColor, Modifier.weight(1f), sub = "${donations.size} عملية")
                }
            }
            if (expenses.isNotEmpty()) item { ExpenseChart(state, year) }
            item { SectionTitle("المصاريف (${expenses.size})") }
            if (expenses.isEmpty()) item { EmptyHint("لا توجد مصاريف في هذه السنة") }
            expenses.groupBy { periodOfEpochDay(it.epochDay) }.forEach { (p, list) ->
                item(key = "m$p") {
                    Row(Modifier.fillMaxWidth().padding(top = 6.dp, start = 4.dp, end = 4.dp)) {
                        Text(Fmt.period(p), fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        Text(state.money(list.sumOf { it.amount }), color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                items(list, key = { "e" + it.id }) { t ->
                    Card(Modifier.fillMaxWidth()) { TxnRow(t, state) { nav.navigate(txnRoute(id = t.id)) } }
                }
            }
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) { SectionTitle("التبرعات (${donations.size})") }
                    TextButton(onClick = { nav.navigate(txnRoute(type = "DONATION")) }) { Text("＋ تبرع") }
                }
            }
            if (donations.isEmpty()) item { EmptyHint("لا توجد تبرعات في هذه السنة") }
            items(donations, key = { "d" + it.id }) { t ->
                Card(Modifier.fillMaxWidth()) { TxnRow(t, state) { nav.navigate(txnRoute(id = t.id)) } }
            }
        }
    }
}
