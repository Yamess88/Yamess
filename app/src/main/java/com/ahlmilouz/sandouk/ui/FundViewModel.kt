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
import com.ahlmilouz.sandouk.data.Txn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class FundViewModel(app: Application) : AndroidViewModel(app) {
    private val db = FundDatabase.get(app)
    private val dao = db.dao()
    private val settingsStore = SettingsStore(app)

    val state: StateFlow<FundState?> =
        combine(dao.members(), dao.txns(), settingsStore.state) { m, t, s -> FundState(s, m, t) }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun saveMember(m: Member) {
        viewModelScope.launch { dao.upsertMember(m) }
    }

    fun deleteMember(m: Member) {
        viewModelScope.launch { dao.deleteMember(m) }
    }

    fun saveTxn(t: Txn) {
        viewModelScope.launch { dao.upsertTxn(t) }
    }

    fun deleteTxn(t: Txn) {
        viewModelScope.launch { dao.deleteTxn(t) }
    }

    fun updateSettings(s: FundSettings) = settingsStore.update(s)

    private suspend fun snapshot() = BackupData(settingsStore.state.value, dao.allMembers(), dao.allTxns())

    suspend fun exportJson(uri: Uri) = write(uri, Backup.toJson(snapshot()))

    suspend fun exportCsv(uri: Uri) = write(uri, Backup.toCsv(snapshot()))

    /** Replaces all data with the backup. Returns (members, transactions) counts. */
    suspend fun importJson(uri: Uri): Pair<Int, Int> {
        val text = withContext(Dispatchers.IO) {
            getApplication<Application>().contentResolver.openInputStream(uri)?.use {
                it.readBytes().toString(Charsets.UTF_8)
            } ?: error("تعذر فتح الملف")
        }
        val data = Backup.fromJson(text)
        db.withTransaction {
            dao.clearTxns()
            dao.clearMembers()
            dao.insertMembers(data.members)
            dao.insertTxns(data.txns)
        }
        settingsStore.update(data.settings)
        return data.members.size to data.txns.size
    }

    private suspend fun write(uri: Uri, text: String) = withContext(Dispatchers.IO) {
        getApplication<Application>().contentResolver.openOutputStream(uri, "wt")?.use {
            it.write(text.toByteArray(Charsets.UTF_8))
        } ?: error("تعذر إنشاء الملف")
    }
}
