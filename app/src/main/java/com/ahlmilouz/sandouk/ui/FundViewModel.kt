package com.ahlmilouz.sandouk.ui

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.room.withTransaction
import com.ahlmilouz.sandouk.data.Backup
import com.ahlmilouz.sandouk.data.BackupData
import com.ahlmilouz.sandouk.data.FundDatabase
import com.ahlmilouz.sandouk.data.FundSettings
import com.ahlmilouz.sandouk.data.Member
import com.ahlmilouz.sandouk.data.SettingsStore
import com.ahlmilouz.sandouk.data.SyncClient
import com.ahlmilouz.sandouk.data.SyncStore
import com.ahlmilouz.sandouk.data.Txn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.random.Random

enum class SyncState { OFF, IDLE, SYNCING, OK, ERROR }

data class SyncStatus(
    val state: SyncState = SyncState.OFF,
    val lastSync: Long = 0,
    val message: String = "",
    val pending: Int = 0,
    val warnings: List<String> = emptyList(),
)

/** What the sheet holds, as answered by the link test. */
data class SheetInfo(val name: String, val members: Int, val transactions: Int)

@OptIn(FlowPreview::class)
class FundViewModel(app: Application) : AndroidViewModel(app) {
    private val db = FundDatabase.get(app)
    private val dao = db.dao()
    private val settingsStore = SettingsStore(app)
    private val syncStore = SyncStore(app)

    /** Every local write and every sync run one at a time. */
    private val mutex = Mutex()

    val state: StateFlow<FundState?> =
        combine(dao.members(), dao.txns(), settingsStore.state) { m, t, s -> FundState(s, m, t) }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    private val _sync = MutableStateFlow(
        if (syncStore.linked) SyncStatus(SyncState.IDLE, syncStore.lastSync, pending = syncStore.outbox().size)
        else SyncStatus()
    )
    val syncStatus: StateFlow<SyncStatus> = _sync.asStateFlow()

    val linkedUrl: String get() = syncStore.url
    val linkedKey: String get() = syncStore.key

    private val syncRequests = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    init {
        viewModelScope.launch {
            syncRequests.debounce(1_500).collect { sync() }
        }
    }

    private fun requestSync() {
        if (syncStore.linked) syncRequests.tryEmit(Unit)
    }

    /** Ids made on the phone are negative until the sheet gives the real one. */
    private fun tempId(): Long = -(System.currentTimeMillis() * 1000 + Random.nextInt(1000))

    private fun enqueue(op: String, data: JSONObject? = null, id: Long? = null) {
        if (!syncStore.linked) return
        val o = JSONObject().put("op", op).put("opId", UUID.randomUUID().toString())
        if (data != null) o.put("data", data)
        if (id != null) o.put("id", id)
        syncStore.enqueue(o)
        _sync.update { it.copy(pending = it.pending + 1) }
    }

    private fun write(block: suspend () -> Unit) {
        viewModelScope.launch {
            mutex.withLock { block() }
            requestSync()
        }
    }

    fun saveMember(m: Member) = write {
        val member = if (m.id == 0L && syncStore.linked) m.copy(id = tempId()) else m
        dao.upsertMember(member)
        enqueue("member", Backup.memberJson(member))
    }

    fun deleteMember(m: Member) = write {
        dao.deleteMember(m)
        enqueue("deleteMember", id = m.id)
    }

    fun saveTxn(t: Txn) = write {
        val txn = if (t.id == 0L && syncStore.linked) t.copy(id = tempId()) else t
        dao.upsertTxn(txn)
        enqueue("txn", Backup.txnJson(txn))
    }

    fun deleteTxn(t: Txn) = write {
        dao.deleteTxn(t)
        enqueue("deleteTxn", id = t.id)
    }

    fun updateSettings(s: FundSettings) = write {
        settingsStore.update(s)
        enqueue("settings", Backup.settingsJson(s))
    }

    private suspend fun snapshot() = BackupData(settingsStore.state.value, dao.allMembers(), dao.allTxns())

    suspend fun exportJson(uri: Uri) = writeFile(uri, Backup.toJson(snapshot()))

    suspend fun exportCsv(uri: Uri) = writeFile(uri, Backup.toCsv(snapshot()))

    /** Replaces all data with the backup (and the sheet's too, when linked). Returns (members, transactions). */
    suspend fun importJson(uri: Uri): Pair<Int, Int> {
        val text = withContext(Dispatchers.IO) {
            getApplication<Application>().contentResolver.openInputStream(uri)?.use {
                it.readBytes().toString(Charsets.UTF_8)
            } ?: error("تعذر فتح الملف")
        }
        val data = Backup.fromJson(text)
        mutex.withLock {
            replaceLocal(data)
            enqueue("replaceAll", Backup.dataJson(data))
        }
        requestSync()
        return data.members.size to data.txns.size
    }

    private suspend fun replaceLocal(data: BackupData) {
        db.withTransaction {
            dao.clearTxns()
            dao.clearMembers()
            dao.insertMembers(data.members)
            dao.insertTxns(data.txns)
        }
        settingsStore.update(data.settings)
    }

    private suspend fun writeFile(uri: Uri, text: String) = withContext(Dispatchers.IO) {
        getApplication<Application>().contentResolver.openOutputStream(uri, "wt")?.use {
            it.write(text.toByteArray(Charsets.UTF_8))
        } ?: error("تعذر إنشاء الملف")
    }

    /* ------------------------------------------------------- Google Sheets */

    /** Checks the link and tells what the sheet holds. */
    suspend fun testLink(url: String, key: String): SheetInfo {
        val r = withContext(Dispatchers.IO) { SyncClient.get(SyncClient.cleanUrl(url), SyncClient.cleanKey(key)) }
        if (!r.optBoolean("ok")) throw IllegalStateException(r.optString("error", "خطأ غير معروف"))
        return SheetInfo(r.optString("name"), r.optInt("members"), r.optInt("transactions"))
    }

    /**
     * Links the app to the sheet. With [upload] the sheet's content is replaced by the app's data;
     * otherwise the app's data is replaced by the sheet's.
     */
    suspend fun link(url: String, key: String, upload: Boolean): Boolean {
        mutex.withLock {
            syncStore.clear()
            syncStore.url = SyncClient.cleanUrl(url)
            syncStore.key = SyncClient.cleanKey(key)
            _sync.value = SyncStatus(SyncState.IDLE)
            if (upload) enqueue("replaceAll", Backup.dataJson(snapshot()))
        }
        return sync()
    }

    fun unlink() {
        viewModelScope.launch {
            mutex.withLock {
                syncStore.clear()
                _sync.value = SyncStatus()
            }
        }
    }

    fun syncNow() {
        viewModelScope.launch { sync() }
    }

    /** Sends pending changes, then takes the sheet's data. Returns false on failure. */
    suspend fun sync(): Boolean = mutex.withLock {
        if (!syncStore.linked) return@withLock false
        val ops = syncStore.outbox()
        _sync.update { it.copy(state = SyncState.SYNCING, pending = ops.size) }
        try {
            val body = JSONObject()
                .put("key", syncStore.key)
                .put("hash", syncStore.lastHash)
                .put("ops", JSONArray(ops))
            val r = withContext(Dispatchers.IO) { SyncClient.post(syncStore.url, body) }
            if (!r.optBoolean("ok")) throw IllegalStateException(r.optString("error", "خطأ غير معروف"))
            syncStore.drop(ops.size)
            if (!r.optBoolean("unchanged")) {
                replaceLocal(Backup.parseData(r.getJSONObject("data")))
            }
            syncStore.lastHash = r.optString("hash")
            val now = System.currentTimeMillis()
            syncStore.lastSync = now
            val w = r.optJSONArray("warnings") ?: JSONArray()
            _sync.value = SyncStatus(
                state = SyncState.OK,
                lastSync = now,
                pending = syncStore.outbox().size,
                warnings = (0 until w.length()).map { w.getString(it) },
            )
            true
        } catch (e: Exception) {
            _sync.update {
                it.copy(
                    state = SyncState.ERROR,
                    message = e.message ?: e.javaClass.simpleName,
                    pending = syncStore.outbox().size,
                )
            }
            false
        }
    }
}
