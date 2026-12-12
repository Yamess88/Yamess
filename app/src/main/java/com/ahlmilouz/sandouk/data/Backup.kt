package com.ahlmilouz.sandouk.data

import com.ahlmilouz.sandouk.util.Fmt
import org.json.JSONArray
import org.json.JSONObject

data class BackupData(
    val settings: FundSettings,
    val members: List<Member>,
    val txns: List<Txn>,
)

object Backup {
    private const val APP_TAG = "sandouk-milouz"

    fun toJson(data: BackupData): String {
        val root = JSONObject()
        root.put("app", APP_TAG)
        root.put("version", 1)
        root.put("settings", JSONObject().apply {
            put("fundName", data.settings.fundName)
            put("currency", data.settings.currency)
            put("defaultFee", data.settings.defaultFee)
            put("startPeriod", data.settings.startPeriod)
        })
        val members = JSONArray()
        data.members.forEach { m ->
            members.put(JSONObject().apply {
                put("id", m.id)
                put("name", m.name)
                put("phone", m.phone)
                put("monthlyFee", m.monthlyFee)
                put("active", m.active)
                put("joinedEpochDay", m.joinedEpochDay)
                put("notes", m.notes)
            })
        }
        root.put("members", members)
        val txns = JSONArray()
        data.txns.forEach { t ->
            txns.put(JSONObject().apply {
                put("id", t.id)
                put("type", t.type.name)
                put("amount", t.amount)
                put("epochDay", t.epochDay)
                put("memberId", t.memberId ?: JSONObject.NULL)
                put("period", t.period ?: JSONObject.NULL)
                put("category", t.category)
                put("note", t.note)
            })
        }
        root.put("transactions", txns)
        return root.toString(2)
    }

    /** Throws IllegalArgumentException if the file is not a backup of this app. */
    fun fromJson(text: String): BackupData {
        val root = JSONObject(text)
        require(root.optString("app") == APP_TAG) { "الملف ليس نسخة احتياطية لهذا التطبيق" }
        val s = root.getJSONObject("settings")
        val defaults = FundSettings()
        val settings = FundSettings(
            fundName = s.optString("fundName", defaults.fundName),
            currency = s.optString("currency", defaults.currency),
            defaultFee = s.optLong("defaultFee", 0),
            startPeriod = s.optInt("startPeriod", defaults.startPeriod),
        )
        val ma = root.getJSONArray("members")
        val members = (0 until ma.length()).map { i ->
            val o = ma.getJSONObject(i)
            Member(
                id = o.getLong("id"),
                name = o.getString("name"),
                phone = o.optString("phone"),
                monthlyFee = o.optLong("monthlyFee", 0),
                active = o.optBoolean("active", true),
                joinedEpochDay = o.getLong("joinedEpochDay"),
                notes = o.optString("notes"),
            )
        }
        val ta = root.getJSONArray("transactions")
        val txns = (0 until ta.length()).map { i ->
            val o = ta.getJSONObject(i)
            Txn(
                id = o.getLong("id"),
                type = TxType.valueOf(o.getString("type")),
                amount = o.getLong("amount"),
                epochDay = o.getLong("epochDay"),
                memberId = if (o.isNull("memberId")) null else o.getLong("memberId"),
                period = if (o.isNull("period")) null else o.getInt("period"),
                category = o.optString("category"),
                note = o.optString("note"),
            )
        }
        return BackupData(settings, members, txns)
    }

    /** CSV with a UTF-8 BOM so Excel shows Arabic correctly. */
    fun toCsv(data: BackupData): String {
        val names = data.members.associate { it.id to it.name }
        fun esc(v: String) = "\"" + v.replace("\"", "\"\"") + "\""
        val sb = StringBuilder("﻿")
        sb.append("التاريخ,النوع,العضو,الشهر,المبلغ,البند/المصدر,ملاحظة\n")
        data.txns.sortedBy { it.epochDay }.forEach { t ->
            val signed = if (t.type.isIncome) t.amount else -t.amount
            sb.append(
                listOf(
                    Fmt.date(t.epochDay),
                    t.type.label,
                    t.memberId?.let { names[it] } ?: "",
                    t.period?.let { Fmt.period(it) } ?: "",
                    signed.toString(),
                    t.category,
                    t.note,
                ).joinToString(",") { esc(it) }
            ).append('\n')
        }
        return sb.toString()
    }
}
