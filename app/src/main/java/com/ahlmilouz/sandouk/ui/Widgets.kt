package com.ahlmilouz.sandouk.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavController
import androidx.navigation.NavGraph.Companion.findStartDestination
import com.ahlmilouz.sandouk.data.Member
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.currentPeriod
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.text.input.KeyboardType
import com.ahlmilouz.sandouk.util.todayEpochDay

val WarnColor = Color(0xFFEF6C00)

/* ------------------------------------------------------------------ toast */

class ToastAction(val label: String, val keep: Boolean = false, val run: () -> Unit)

class ToastMsg(val text: String, val actions: List<ToastAction>, val millis: Long) {
    val id: Long = System.nanoTime()
}

/** A short message above the bottom of the screen, with buttons («تراجع», «إرسال وصل»…). */
class Toaster {
    var current by mutableStateOf<ToastMsg?>(null)
        private set

    fun show(text: String, actions: List<ToastAction> = emptyList(), millis: Long = if (actions.isEmpty()) 3_000 else 8_000) {
        current = ToastMsg(text, actions, millis)
    }

    fun hide() {
        current = null
    }

    /** «Saved» with a «تراجع» button that takes the new entries back while they are still on the phone. */
    fun saved(
        text: String,
        vm: FundViewModel,
        token: UndoToken,
        more: List<ToastAction> = emptyList(),
        afterUndo: () -> Unit = {},
    ) {
        show(text, more + ToastAction("تراجع") {
            vm.undo(token) { ok ->
                if (ok) {
                    afterUndo()
                    show("تم التراجع")
                } else {
                    show("تعذر التراجع: وصلت إلى الجدول. احذفها يدوياً.")
                }
            }
        })
    }
}

val LocalToaster = staticCompositionLocalOf { Toaster() }

@Composable
fun ToastHost(toaster: Toaster, modifier: Modifier = Modifier) {
    val msg = toaster.current ?: return
    LaunchedEffect(msg.id) {
        delay(msg.millis)
        if (toaster.current?.id == msg.id) toaster.hide()
    }
    Surface(
        modifier.padding(12.dp).fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.inverseSurface,
        contentColor = MaterialTheme.colorScheme.inverseOnSurface,
        shadowElevation = 6.dp,
    ) {
        Row(
            Modifier.padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(msg.text, Modifier.weight(1f).padding(vertical = 10.dp))
            msg.actions.forEach { a ->
                TextButton(
                    onClick = {
                        if (!a.keep) toaster.hide()
                        a.run()
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.inversePrimary),
                ) { Text(a.label, fontWeight = FontWeight.Bold) }
            }
        }
    }
}

/* ------------------------------------------------------------- navigation */

/** Opens one of the bottom tabs. */
fun NavController.openTab(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

fun payRoute(member: Long = 0, from: Int = 0) = "pay?member=$member&from=$from"

fun memberEditRoute(id: Long = 0) = "memberEdit?id=$id"

/* ---------------------------------------------------------------- widgets */

/** Fiscal year with arrows to the years before and after. */
@Composable
fun YearSwitch(state: FundState, year: Int, onChange: (Int) -> Unit, sub: String? = null) {
    val i = state.years.indexOf(year)
    val prev = if (i > 0) state.years[i - 1] else null
    val next = if (i >= 0 && i < state.years.size - 1) state.years[i + 1] else null
    val months = state.fyMonths(year)
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { prev?.let(onChange) }, enabled = prev != null) {
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = "السنة السابقة")
            }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    "السنة المالية ${state.fyLabel(year)}" + if (year == state.fyNow) " (الحالية)" else "",
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    sub ?: "${Fmt.period(months.first())} – ${Fmt.period(months.last())}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = { next?.let(onChange) }, enabled = next != null) {
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = "السنة التالية")
            }
        }
    }
}

private val avatarColors = listOf(
    Color(0xFF2E7D32), Color(0xFF00796B), Color(0xFF5E35B1), Color(0xFFC2185B),
    Color(0xFFEF6C00), Color(0xFF1565C0), Color(0xFF6D4C41), Color(0xFF558B2F),
)

@Composable
fun Avatar(name: String, big: Boolean = false) {
    val n = name.trim()
    var h = 0L
    n.forEach { h = (h * 31 + it.code) and 0xFFFFFFFFL }
    val size = if (big) 56.dp else 40.dp
    Box(
        Modifier.size(size).clip(CircleShape).background(avatarColors[(h % avatarColors.size).toInt()]),
        contentAlignment = Alignment.Center,
    ) {
        Text(n.take(1), color = Color.White, fontWeight = FontWeight.Bold, fontSize = if (big) 24.sp else 18.sp)
    }
}

/** The 12 months of a fiscal year for one member: paid, partial, unpaid, exempt, ahead. */
@Composable
fun YearGrid(state: FundState, m: Member, year: Int, onYear: (Int) -> Unit, onPay: (Int) -> Unit) {
    val cur = currentPeriod()
    val start = state.memberStart(m)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        YearSwitch(state, year, onYear, sub = "متأخرات السنة: ${state.money(state.yearArrears(m, year))}")
        state.fyMonths(year).chunked(4).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEach { p ->
                    val fee = state.feeAt(m, p)
                    val paid = state.paidFor(m.id, p)
                    val (kind, note) = when {
                        state.isExempt(m.id, p) -> "ex" to "معفى"
                        p < start || (!m.active && paid == 0L) -> "na" to "—"
                        fee > 0 && paid >= fee -> "ok" to "✓"
                        paid > 0 -> "part" to Fmt.number(paid)
                        p > cur -> "fut" to ""
                        p == cur && fee > 0 -> "fut" to "⏳"
                        fee > 0 -> "due" to "✗"
                        else -> "na" to "—"
                    }
                    val color = when (kind) {
                        "ok" -> IncomeColor
                        "part" -> WarnColor
                        "due" -> ExpenseColor
                        "ex" -> Color(0xFF546E7A)
                        else -> MaterialTheme.colorScheme.onSurfaceVariant
                    }
                    val canPay = m.active && (kind == "due" || kind == "part" || kind == "fut")
                    var mod = Modifier.weight(1f).clip(RoundedCornerShape(10.dp))
                        .background(if (kind == "na" || kind == "fut") Color.Transparent else color.copy(alpha = 0.14f))
                    if (kind == "fut" || p == cur) {
                        mod = mod.border(if (p == cur) 2.dp else 1.dp, if (p == cur) MaterialTheme.colorScheme.primary else color.copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                    }
                    if (canPay) mod = mod.clickable { onPay(p) }
                    Column(mod.padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(Fmt.monthName(p), style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center)
                        Spacer(Modifier.height(2.dp))
                        Text(note, color = color, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            listOf("مدفوع" to IncomeColor, "جزئي" to WarnColor, "غير مدفوع" to ExpenseColor, "معفى" to Color(0xFF546E7A)).forEach { (t, c) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).clip(CircleShape).background(c))
                    Text(" $t", style = MaterialTheme.typography.labelSmall)
                }
            }
        }
    }
}

/* ---------------------------------------------------------------- sending */

/** Digits for wa.me, with Mauritania's 222 added to 8-digit numbers; empty if it is no phone number. */
fun waPhone(phone: String): String {
    var d = phone.latinDigits().filter { it.isDigit() }
    if (d.startsWith("00")) d = d.drop(2)
    if (d.length == 8) d = "222$d"
    return if (d.length >= 10) d else ""
}

/** Opens WhatsApp on the member's number, or the share sheet when there is none. */
fun sendTo(context: Context, phone: String, text: String) {
    val ph = waPhone(phone)
    if (ph.isEmpty()) {
        shareText(context, text)
        return
    }
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$ph?text=" + Uri.encode(text))))
    } catch (e: ActivityNotFoundException) {
        shareText(context, text)
    }
}

fun dial(context: Context, phone: String) {
    try {
        context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone")))
    } catch (e: ActivityNotFoundException) {
        // no phone app
    }
}

/* ------------------------------------------------------------ form fields */

/** Amount, with «= 8,000 أوقية» under it. */
@Composable
fun AmountField(value: String, onChange: (String) -> Unit, state: FundState, label: String = "المبلغ (${state.settings.currency}) *") {
    val v = value.toAmount()
    OutlinedTextField(
        value, onChange,
        label = { Text(label) },
        supportingText = { if (v != null && v > 0) Text("= ${state.money(v)}") },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
    )
}

/** Date in Arabic, with «اليوم» and «أمس». */
@Composable
fun DateField(epochDay: Long, onChange: (Long) -> Unit, onPick: () -> Unit, label: String = "التاريخ") {
    val today = todayEpochDay()
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, fontWeight = FontWeight.Bold)
        OutlinedButton(onClick = onPick, modifier = Modifier.fillMaxWidth()) {
            Text(Fmt.longDate(epochDay))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = epochDay == today, onClick = { onChange(today) }, label = { Text("اليوم") })
            FilterChip(selected = epochDay == today - 1, onClick = { onChange(today - 1) }, label = { Text("أمس") })
        }
    }
}

/* ---------------------------------------------------------------- charts */

/** Asks the month tab to show a month (set by the home chart). */
object MonthRequest {
    var period by mutableIntStateOf(0)
}

/** Set before opening the members tab to show only the members who owe something. */
object MembersRequest {
    var late by mutableStateOf(false)
}

@Composable
private fun BarColumn(label: String, top: String, fraction: Float, color: Color, faded: Boolean, now: Boolean, modifier: Modifier) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(top, fontSize = 8.sp, maxLines = 1, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Box(
            Modifier.fillMaxWidth().height(72.dp).clip(RoundedCornerShape(6.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.BottomCenter,
        ) {
            if (fraction > 0f) {
                Box(
                    Modifier.fillMaxWidth().fillMaxHeight(fraction.coerceIn(0.03f, 1f))
                        .background(if (faded) color.copy(alpha = 0.4f) else color),
                )
            }
        }
        Text(
            label, fontSize = 8.sp, maxLines = 1,
            color = if (now) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            fontWeight = if (now) FontWeight.Bold else FontWeight.Normal,
        )
    }
}

/** Twelve bars: how much of each month's contributions came in. Tapping one opens that month. */
@Composable
fun CollectChart(state: FundState, year: Int, onMonth: (Int) -> Unit) {
    val cur = currentPeriod()
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("تحصيل الاشتراكات", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                Text("المحصّل من المستحق", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                state.fyMonths(year).forEach { p ->
                    val mo = state.monthSummary(p)
                    val pct = when {
                        mo.expected > 0 -> (mo.collected * 100 / mo.expected).coerceAtMost(100).toInt()
                        mo.collected > 0 -> 100
                        else -> 0
                    }
                    val color = when {
                        pct >= 100 -> IncomeColor
                        pct < 50 -> WarnColor
                        else -> Color(0xFF2E8B57)
                    }
                    BarColumn(
                        Fmt.monthName(p),
                        if (p > cur && mo.collected == 0L) "" else "$pct%",
                        pct / 100f, color, faded = p > cur, now = p == cur,
                        modifier = Modifier.weight(1f).clickable { onMonth(p) },
                    )
                }
            }
        }
    }
}

/** Twelve bars: the expenses of each month of the year. */
@Composable
fun ExpenseChart(state: FundState, year: Int) {
    val sums = state.monthlyExpenses(year)
    val max = maxOf(1L, sums.maxOf { it.second })
    val cur = currentPeriod()
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp)) {
            Text("المصاريف حسب الشهر", fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                sums.forEach { (p, v) ->
                    BarColumn(
                        Fmt.monthName(p),
                        if (v > 0) "${(v + 500) / 1000}k" else "",
                        v.toFloat() / max, ExpenseColor, faded = false, now = p == cur,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}
