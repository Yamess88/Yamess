package com.ahlmilouz.sandouk.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(entities = [Member::class, Txn::class], version = 1, exportSchema = true)
abstract class FundDatabase : RoomDatabase() {
    abstract fun dao(): FundDao

    companion object {
        @Volatile
        private var instance: FundDatabase? = null

        fun get(context: Context): FundDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    FundDatabase::class.java,
                    "fund.db",
                ).build().also { instance = it }
            }
    }
}
