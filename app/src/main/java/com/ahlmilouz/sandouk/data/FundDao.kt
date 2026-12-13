package com.ahlmilouz.sandouk.data

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface FundDao {
    @Query("SELECT * FROM members ORDER BY active DESC, name COLLATE NOCASE")
    fun members(): Flow<List<Member>>

    @Query("SELECT * FROM transactions ORDER BY epochDay DESC, id DESC")
    fun txns(): Flow<List<Txn>>

    @Upsert
    suspend fun upsertMember(member: Member): Long

    @Delete
    suspend fun deleteMember(member: Member)

    @Upsert
    suspend fun upsertTxn(txn: Txn): Long

    @Delete
    suspend fun deleteTxn(txn: Txn)

    @Query("SELECT * FROM members")
    suspend fun allMembers(): List<Member>

    @Query("SELECT * FROM transactions")
    suspend fun allTxns(): List<Txn>

    @Query("DELETE FROM members")
    suspend fun clearMembers()

    @Query("DELETE FROM transactions")
    suspend fun clearTxns()

    @Insert
    suspend fun insertMembers(list: List<Member>)

    @Insert
    suspend fun insertTxns(list: List<Txn>)

    @Query("DELETE FROM members WHERE id = :id")
    suspend fun deleteMemberById(id: Long)

    @Query("DELETE FROM transactions WHERE id = :id")
    suspend fun deleteTxnById(id: Long)
}
