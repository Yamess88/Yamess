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
import com.ahlmilouz.sandouk.data.TxType
import com.ahlmilouz.sandouk.data.Txn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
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

/** Entries just made, which «تراجع» can take back while they have not left the phone. */
data class UndoToken(
    val opIds: List<String>,
    val memberIds: List<Long>,
    val txnIds: List<Long>,
    /** What a delete took away, put back by «تراجع». */
    val restoreMembers: List<Member> = emptyList(),
    val restoreTxns: List<Txn> = emptyList(),
)

/** What the sheet holds, as answered by the link test. */
data class SheetInfo(val name: String, val members: Int, val transactions: Int)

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

    /** New entries wait a few seconds before they are sent, so «تراجع» can take them back. */
    @Volatile
    private var holdUntil = 0L

    private fun hold() {
        holdUntil = System.currentTimeMillis() + HOLD_MS
    }

    private var syncJob: Job? = null
    private var syncing = false
    private var again = false

    /** Syncs soon: 1.5 s after the last change, or once the hold is over. Runs on the main thread. */
    private fun requestSync() {
        if (!syncStore.linked) return
        if (syncing) {
            again = true
            return
        }
        syncJob?.cancel()
        syncJob = viewModelScope.launch {
            delay(maxOf(1_500L, holdUntil - System.currentTimeMillis() + 300))
            syncing = true
            val ok = try {
                withContext(NonCancellable) { sync() }
            } finally {
                syncing = false
            }
            val more = again || (syncStore.outbox().isNotEmpty() && (ok || System.currentTimeMillis() < holdUntil))
            again = false
            if (more) requestSync()
        }
    }

    /** The app goes to the background: send what waits now. */
    fun flush() {
        holdUntil = 0
        if (syncStore.linked && syncStore.outbox().isNotEmpty()) viewModelScope.launch { sync() }
    }

    /** Phone-made ids and the ids the sheet gave them. */
    private val idMap = HashMap<Long, Long>()

    /** The id an entry has now (a screen opened on a phone-made id still finds it after a sync). */
    fun realId(id: Long): Long = idMap[id] ?: id

    private var lastTemp = 0L
    private var nextLocal = 0L

    /** Ids made on the phone are negative until the sheet gives the real one. */
    private fun tempId(): Long {
        val t = -(System.currentTimeMillis() * 1000 + Random.nextInt(1000))
        lastTemp = if (t < lastTemp) t else lastTemp - 1
        return lastTemp
    }

    /** An id for a new entry, known at once (so it can be shown and taken back). */
    private fun newId(): Long {
        if (syncStore.linked) return tempId()
        val s = state.value
        val max = maxOf(s?.members?.maxOfOrNull { it.id } ?: 0L, s?.txns?.maxOfOrNull { it.id } ?: 0L)
        nextLocal = maxOf(nextLocal, max + 1)
        return nextLocal++
    }

    private fun enqueue(op: String, data: JSONObject? = null, id: Long? = null, opId: String = UUID.randomUUID().toString()) {
        if (!syncStore.linked) return
        // «السجل» in the sheet: who recorded it, from which app
        val o = JSONObject().put("op", op).put("opId", opId).put("by", syncStore.by).put("src", "أندرويد")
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

    /** Adds a member, with the months of the year before they joined exempted. Returns (id, undo). */
    fun addMember(m: Member, exempt: List<Int>, epochDay: Long): Pair<Long, UndoToken> {
        hold()
        val member = m.copy(id = newId())
        val txns = exempt.map {
            Txn(id = newId(), type = TxType.EXEMPTION, amount = 0, epochDay = epochDay, memberId = member.id, period = it, note = "قبل الانتساب")
        }
        val opIds = List(txns.size + 1) { UUID.randomUUID().toString() }
        write {
            dao.upsertMember(member)
            enqueue("member", Backup.memberJson(member), opId = opIds[0])
            txns.forEachIndexed { i, t ->
                dao.upsertTxn(t)
                enqueue("txn", Backup.txnJson(t), opId = opIds[i + 1])
            }
        }
        return member.id to UndoToken(opIds, listOf(member.id), txns.map { it.id })
    }

    /** Saves new transactions (ids are given here). */
    fun addTxns(list: List<Txn>): UndoToken {
        hold()
        val txns = list.map { it.copy(id = newId()) }
        val opIds = txns.map { UUID.randomUUID().toString() }
        write {
            txns.forEachIndexed { i, t ->
                dao.upsertTxn(t)
                enqueue("txn", Backup.txnJson(t), opId = opIds[i])
            }
        }
        return UndoToken(opIds, emptyList(), txns.map { it.id })
    }

    /** Takes back entries just made. False (through [done]) if they have already been sent. */
    fun undo(token: UndoToken, done: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = mutex.withLock {
                if (syncStore.linked && !syncStore.hasAll(token.opIds)) return@withLock false
                if (syncStore.linked) syncStore.remove(token.opIds)
                token.txnIds.forEach { dao.deleteTxnById(it) }
                token.memberIds.forEach { dao.deleteMemberById(it) }
                token.restoreMembers.forEach { dao.upsertMember(it) }
                token.restoreTxns.forEach { dao.upsertTxn(it) }
                true
            }
            holdUntil = 0
            _sync.update { it.copy(pending = syncStore.outbox().size) }
            done(ok)
        }
    }

    /** Deletes a member (one without transactions); «تراجع» can bring it back for a few seconds. */
    fun deleteMember(m: Member): UndoToken {
        hold()
        val opId = UUID.randomUUID().toString()
        write {
            dao.deleteMember(m)
            enqueue("deleteMember", id = m.id, opId = opId)
        }
        return UndoToken(listOf(opId), emptyList(), emptyList(), restoreMembers = listOf(m))
    }

    fun saveTxn(t: Txn) = write {
        val txn = if (t.id == 0L && syncStore.linked) t.copy(id = tempId()) else t
        dao.upsertTxn(txn)
        enqueue("txn", Backup.txnJson(txn))
    }

    /** Deletes a transaction; «تراجع» can bring it back for a few seconds. */
    fun deleteTxn(t: Txn): UndoToken {
        hold()
        val opId = UUID.randomUUID().toString()
        write {
            dao.deleteTxn(t)
            enqueue("deleteTxn", id = t.id, opId = opId)
        }
        return UndoToken(listOf(opId), emptyList(), emptyList(), restoreTxns = listOf(t))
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

    val recorderName: String get() = syncStore.by

    fun setRecorderName(name: String) {
        syncStore.by = name.trim().replace(Regex("\\s+"), " ").take(40)
    }

    fun syncNow() {
        viewModelScope.launch { sync() }
    }

    /** Sends pending changes, then takes the sheet's data. Returns false on failure. */
    suspend fun sync(): Boolean = mutex.withLock {
        if (!syncStore.linked) return@withLock false
        // entries that «تراجع» can still take back stay on the phone a little longer
        if (System.currentTimeMillis() < holdUntil && syncStore.outbox().isNotEmpty()) return@withLock false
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
            r.optJSONObject("idMap")?.let { o ->
                o.keys().forEach { k -> k.toLongOrNull()?.let { idMap[it] = o.optLong(k) } }
            }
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

private const val HOLD_MS = 8_000L
