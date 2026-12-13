package com.ahlmilouz.sandouk.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(entities = [Member::class, Txn::class], version = 2, exportSchema = true)
abstract class FundDatabase : RoomDatabase() {
    abstract fun dao(): FundDao

    companion object {
        /** Version 2: members keep their fee history. */
        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE members ADD COLUMN fees TEXT NOT NULL DEFAULT ''")
            }
        }

        @Volatile
        private var instance: FundDatabase? = null

        fun get(context: Context): FundDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    FundDatabase::class.java,
                    "fund.db",
                ).addMigrations(MIGRATION_1_2).build().also { instance = it }
            }
    }
}
