package com.ahlmilouz.sandouk.data

import com.ahlmilouz.sandouk.util.Fmt
import org.json.JSONArray
import org.json.JSONObject

data class BackupData(
    val settings: FundSettings,
    val members: List<Member>,
    val txns: List<Txn>,
)

/** JSON format shared by backup files and the Google Sheets link. */
object Backup {
    private const val APP_TAG = "sandouk-milouz" // kept as is so older backups still restore

    fun settingsJson(s: FundSettings): JSONObject = JSONObject().apply {
        put("fundName", s.fundName)
        put("currency", s.currency)
        put("defaultFee", s.defaultFee)
        put("startPeriod", s.startPeriod)
        put("fyStart", s.fyStart)
    }

    fun memberJson(m: Member): JSONObject = JSONObject().apply {
        put("id", m.id)
        put("name", m.name)
        put("phone", m.phone)
        put("monthlyFee", m.monthlyFee)
        put("active", m.active)
        put("joinedEpochDay", m.joinedEpochDay)
        put("notes", m.notes)
        // Sent only once the history is known (it comes from the sheet); without it the sheet keeps its own.
        if (m.fees.isNotBlank()) {
            put("fees", JSONArray().also { a -> m.feeSteps.forEach { a.put(JSONArray().put(it.from).put(it.fee)) } })
        }
    }

    fun txnJson(t: Txn): JSONObject = JSONObject().apply {
        put("id", t.id)
        put("type", t.type.name)
        put("amount", t.amount)
        put("epochDay", t.epochDay)
        put("memberId", t.memberId ?: JSONObject.NULL)
        put("period", t.period ?: JSONObject.NULL)
        put("category", t.category)
        put("note", t.note)
    }

    fun dataJson(data: BackupData): JSONObject = JSONObject().apply {
        put("settings", settingsJson(data.settings))
        put("members", JSONArray().also { a -> data.members.forEach { a.put(memberJson(it)) } })
        put("transactions", JSONArray().also { a -> data.txns.forEach { a.put(txnJson(it)) } })
    }

    fun toJson(data: BackupData): String =
        dataJson(data).put("app", APP_TAG).put("version", 1).toString(2)

    /** Throws IllegalArgumentException if the file is not a backup of this app. */
    fun fromJson(text: String): BackupData {
        val root = JSONObject(text)
        require(root.optString("app") == APP_TAG) { "الملف ليس نسخة احتياطية لهذا التطبيق" }
        return parseData(root)
    }

    fun parseData(root: JSONObject): BackupData {
        val s = root.getJSONObject("settings")
        val defaults = FundSettings()
        val settings = FundSettings(
            fundName = s.optString("fundName", defaults.fundName).replace("ميلوز", "ميلود"),
            currency = s.optString("currency", defaults.currency),
            defaultFee = s.optLong("defaultFee", 0),
            startPeriod = s.optInt("startPeriod", defaults.startPeriod),
            fyStart = s.optInt("fyStart", defaults.fyStart).coerceIn(1, 12),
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
                fees = o.optJSONArray("fees")?.let { fa ->
                    Fees.format(
                        Fees.norm(
                            (0 until fa.length()).mapNotNull { j ->
                                fa.optJSONArray(j)?.let { x -> FeeStep(x.optInt(0), x.optLong(1)) }
                            }
                        )
                    )
                } ?: "",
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
            val signed = if (t.type.isExpense) -t.amount else t.amount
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
