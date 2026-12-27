@file:OptIn(ExperimentalMaterial3Api::class)

package com.ahlmilouz.sandouk.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ahlmilouz.sandouk.data.TxType
import com.ahlmilouz.sandouk.data.Txn
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.nextPeriod
import com.ahlmilouz.sandouk.util.prevPeriod

@Composable
fun AppScaffold(
    title: String,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    fab: @Composable () -> Unit = {},
    content: @Composable (PaddingValues) -> Unit,
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "رجوع")
                        }
                    }
                },
                actions = actions,
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.primary,
                    titleContentColor = MaterialTheme.colorScheme.onPrimary,
                    navigationIconContentColor = MaterialTheme.colorScheme.onPrimary,
                    actionIconContentColor = MaterialTheme.colorScheme.onPrimary,
                ),
            )
        },
        floatingActionButton = fab,
        content = content,
    )
}

@Composable
fun StatCard(
    label: String,
    value: String,
    color: Color,
    modifier: Modifier = Modifier,
    sub: String? = null,
    onClick: (() -> Unit)? = null,
) {
    Card(if (onClick != null) modifier.clickable(onClick = onClick) else modifier) {
        Column(Modifier.fillMaxWidth().padding(12.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium)
            Text(
                value,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = color,
            )
            if (!sub.isNullOrBlank()) {
                Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
fun SectionTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.padding(top = 8.dp),
    )
}

@Composable
fun EmptyHint(text: String) {
    Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
        Text(
            text,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
fun TxnRow(t: Txn, state: FundState, onClick: () -> Unit) {
    val who = t.memberId?.let { state.memberNames[it] ?: "عضو محذوف" }
    val (item, forWhom) = if (t.type == TxType.EXPENSE) splitFor(t.category) else "" to ""
    val beneficiary = forWhom.ifBlank { who.orEmpty() }
    val title = when (t.type) {
        TxType.CONTRIBUTION -> "${t.type.label} — ${who ?: ""}"
        TxType.DONATION -> "${t.type.label} — ${t.category.ifBlank { who ?: "متبرع" }}"
        // the colour says it is an expense: the line shows what it was for
        TxType.EXPENSE -> item.ifBlank { if (beneficiary.isNotBlank()) "لصالح $beneficiary" else "مصروف" }
        TxType.EXEMPTION -> "${t.type.label} — ${who ?: ""}"
    }
    val details = buildList {
        add(Fmt.date(t.epochDay))
        t.period?.let { add("عن شهر ${Fmt.period(it)}") }
        if (t.type == TxType.EXPENSE && item.isNotBlank() && beneficiary.isNotBlank()) add("لصالح $beneficiary")
        if (t.note.isNotBlank()) add(t.note)
    }.joinToString(" • ")
    val color = if (t.type.isIncome) IncomeColor else ExpenseColor
    val sign = if (t.type.isIncome) "+" else "-"
    ListItem(
        modifier = Modifier.clickable(onClick = onClick),
        headlineContent = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        supportingContent = { Text(details, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        trailingContent = {
            if (t.type == TxType.EXEMPTION) {
                Text("معفى", color = MaterialTheme.colorScheme.onSurfaceVariant)
            } else {
                Text(
                    "$sign${state.money(t.amount)}",
                    color = color,
                    fontWeight = FontWeight.Bold,
                )
            }
        },
    )
}

@Composable
fun PeriodSelector(period: Int, onChange: (Int) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        IconButton(onClick = { onChange(period.prevPeriod()) }) {
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = "الشهر السابق")
        }
        Text(
            Fmt.period(period),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        IconButton(onClick = { onChange(period.nextPeriod()) }) {
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = "الشهر التالي")
        }
    }
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = {
            TextButton(onClick = { onConfirm(); onDismiss() }) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("إلغاء") } },
    )
}

fun shareText(context: Context, text: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
    }
    context.startActivity(Intent.createChooser(send, "مشاركة"))
}

/** Arabic and Persian digits as Latin ones: «٥٠٠» → «500». */
fun String.latinDigits(): String = map { c ->
    when (c) {
        in '\u0660'..'\u0669' -> '0' + (c - '\u0660')
        in '\u06F0'..'\u06F9' -> '0' + (c - '\u06F0')
        else -> c
    }
}.joinToString("")

private val THOUSANDS_DOT = Regex("^\\d{1,3}(\\.\\d{3})+$")

/** «1,500»، «1 500»، «١٬٥٠٠» and «1.500» are all one thousand five hundred. */
fun String.toAmount(): Long? {
    var t = latinDigits().replace(Regex("[\\s,\u00A0\u202F\u066C\u060C]"), "").replace('\u066B', '.')
    if (THOUSANDS_DOT.matches(t)) t = t.replace(".", "")
    if (t.isEmpty()) return null
    t.toLongOrNull()?.let { return it }
    val d = t.toDoubleOrNull() ?: return null
    return if (d.isFinite()) Math.round(d) else null
}
