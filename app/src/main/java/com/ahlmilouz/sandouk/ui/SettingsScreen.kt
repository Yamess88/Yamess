package com.ahlmilouz.sandouk.ui

import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.TextButton
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.ahlmilouz.sandouk.util.Fmt
import com.ahlmilouz.sandouk.util.todayEpochDay
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(state: FundState, vm: FundViewModel, nav: NavController) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val s = state.settings
    var name by rememberSaveable { mutableStateOf(s.fundName) }
    var currency by rememberSaveable { mutableStateOf(s.currency) }
    var fee by rememberSaveable { mutableStateOf(if (s.defaultFee > 0) s.defaultFee.toString() else "") }
    var start by rememberSaveable { mutableIntStateOf(s.startPeriod) }
    var restoreConfirm by remember { mutableStateOf(false) }
    val sync by vm.syncStatus.collectAsStateWithLifecycle()
    var linkUrl by rememberSaveable { mutableStateOf("") }
    var linkKey by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var sheetInfo by remember { mutableStateOf<SheetInfo?>(null) }
    var unlinkConfirm by remember { mutableStateOf(false) }


    fun toast(msg: String) = Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
    val stamp = Fmt.date(todayEpochDay()).replace("/", "-")

    fun link(upload: Boolean) {
        sheetInfo = null
        busy = true
        scope.launch {
            val ok = vm.link(linkUrl, linkKey, upload)
            busy = false
            toast(if (ok) "تم الربط مع Google Sheets" else "تم حفظ الربط، لكن المزامنة فشلت: ${vm.syncStatus.value.message}")
        }
    }

    val exportJson = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) scope.launch {
            runCatching { vm.exportJson(uri) }
                .onSuccess { toast("تم حفظ النسخة الاحتياطية") }
                .onFailure { toast("فشل الحفظ: ${it.message}") }
        }
    }
    val exportCsv = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        if (uri != null) scope.launch {
            runCatching { vm.exportCsv(uri) }
                .onSuccess { toast("تم تصدير الملف") }
                .onFailure { toast("فشل التصدير: ${it.message}") }
        }
    }
    val importJson = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            runCatching { vm.importJson(uri) }
                .onSuccess { (m, t) -> toast("تمت الاستعادة: $m عضو و $t عملية") }
                .onFailure { toast("فشلت الاستعادة: ${it.message}") }
        }
    }

    AppScaffold(title = "الإعدادات", onBack = { nav.popBackStack() }) { pad ->
        Column(
            Modifier
                .padding(pad)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("معلومات الصندوق", fontWeight = FontWeight.Bold)
            OutlinedTextField(name, { name = it }, label = { Text("اسم الصندوق") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(currency, { currency = it }, label = { Text("العملة") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            OutlinedTextField(
                fee, { fee = it },
                label = { Text("الاشتراك الشهري الافتراضي للأعضاء الجدد") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
            Text("شهر بداية الصندوق (تُحسب المتأخرات ابتداءً منه)")
            Card { PeriodSelector(start, { start = it }, Modifier.fillMaxWidth()) }
            Button(
                onClick = {
                    val f = if (fee.isBlank()) 0L else fee.toAmount()
                    if (name.isBlank() || currency.isBlank() || f == null || f < 0) {
                        toast("تحقق من الحقول")
                    } else {
                        vm.updateSettings(s.copy(fundName = name.trim(), currency = currency.trim(), defaultFee = f, startPeriod = start))
                        toast("تم الحفظ")
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("حفظ الإعدادات") }

            HorizontalDivider()
            Text("الربط مع Google Sheets", fontWeight = FontWeight.Bold)
            if (sync.state == SyncState.OFF) {
                Text(
                    "اربط التطبيق بملف «صندوق أهل ميلود» على Google Drive: كل تغيير هنا يظهر في الجدول، وكل تعديل في الجدول يصل إلى التطبيق. " +
                        "الصق رابط Web App ورمز الربط من خطوات الإعداد.",
                    style = MaterialTheme.typography.bodySmall,
                )
                OutlinedTextField(
                    linkUrl, { linkUrl = it },
                    label = { Text("رابط Web App (https://script.google.com/…/exec)") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                )
                OutlinedTextField(
                    linkKey, { linkKey = it },
                    label = { Text("رمز الربط") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
                Button(
                    onClick = {
                        busy = true
                        scope.launch {
                            runCatching { vm.testLink(linkUrl, linkKey) }
                                .onSuccess { sheetInfo = it }
                                .onFailure { toast("تعذر الاتصال: ${it.message}") }
                            busy = false
                        }
                    },
                    enabled = !busy && linkUrl.startsWith("https://") && linkKey.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(if (busy) "جارٍ الاتصال…" else "اختبار الاتصال والربط") }
            } else {
                Text(syncLine(sync), style = MaterialTheme.typography.bodyMedium)
                if (sync.warnings.isNotEmpty()) {
                    Text("ملاحظات على أسطر في الجدول (لم تدخل التطبيق حتى تُصحَّح):", color = ExpenseColor)
                    sync.warnings.take(15).forEach { Text("• $it", style = MaterialTheme.typography.bodySmall) }
                }
                Button(onClick = { vm.syncNow() }, enabled = sync.state != SyncState.SYNCING, modifier = Modifier.fillMaxWidth()) {
                    Text("مزامنة الآن")
                }
                OutlinedButton(onClick = { unlinkConfirm = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("فك الربط")
                }
            }

            HorizontalDivider()
            Text("النسخ الاحتياطي", fontWeight = FontWeight.Bold)
            Text(
                "البيانات محفوظة على هذا الهاتف فقط. احفظ نسخة احتياطية بانتظام (في Google Drive أو أرسلها لنفسك على واتساب) حتى لا تضيع إذا ضاع الهاتف.",
                style = MaterialTheme.typography.bodySmall,
            )
            OutlinedButton(onClick = { exportJson.launch("sandouk-miloud-$stamp.json") }, modifier = Modifier.fillMaxWidth()) {
                Text("حفظ نسخة احتياطية")
            }
            OutlinedButton(onClick = { restoreConfirm = true }, modifier = Modifier.fillMaxWidth()) {
                Text("استعادة نسخة احتياطية")
            }
            OutlinedButton(onClick = { exportCsv.launch("sandouk-miloud-$stamp.csv") }, modifier = Modifier.fillMaxWidth()) {
                Text("تصدير العمليات إلى Excel (CSV)")
            }
        }
    }

    if (restoreConfirm) {
        ConfirmDialog(
            title = "استعادة نسخة احتياطية",
            text = "ستُستبدل كل البيانات الحالية (${state.members.size} عضو، ${state.txns.size} عملية) بمحتوى الملف" +
                (if (sync.state != SyncState.OFF) "، وكذلك محتوى جدول Google المرتبط" else "") + ". هل تريد المتابعة؟",
            confirmLabel = "متابعة",
            onConfirm = { importJson.launch(arrayOf("application/json", "application/octet-stream", "text/plain")) },
            onDismiss = { restoreConfirm = false },
        )
    }

    sheetInfo?.let { info ->
        val sheetEmpty = info.members == 0 && info.transactions == 0
        AlertDialog(
            onDismissRequest = { sheetInfo = null },
            title = { Text("تم الاتصال بـ «${info.name}»") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("في الجدول: ${info.members} عضو و ${info.transactions} عملية.")
                    Text("في التطبيق: ${state.members.size} عضو و ${state.txns.size} عملية.")
                    Text("أي البيانات تعتمد؟ الأخرى ستُستبدل.", fontWeight = FontWeight.Bold)
                    Button(onClick = { link(upload = true) }, modifier = Modifier.fillMaxWidth()) {
                        Text("رفع بيانات التطبيق إلى الجدول")
                    }
                    if (!sheetEmpty) {
                        OutlinedButton(onClick = { link(upload = false) }, modifier = Modifier.fillMaxWidth()) {
                            Text("تنزيل بيانات الجدول إلى التطبيق")
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { sheetInfo = null }) { Text("إلغاء") } },
        )
    }

    if (unlinkConfirm) {
        ConfirmDialog(
            title = "فك الربط",
            text = "سيتوقف التطبيق عن المزامنة مع الجدول. البيانات تبقى في الاثنين." +
                (if (sync.pending > 0) " تنبيه: ${sync.pending} تغيير لم يُرسل بعد إلى الجدول وسيضيع منه." else ""),
            confirmLabel = "فك الربط",
            onConfirm = { vm.unlink() },
            onDismiss = { unlinkConfirm = false },
        )
    }
}
