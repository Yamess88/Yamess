package com.ahlmilouz.sandouk.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Link settings and the queue of changes not yet sent to the sheet. */
class SyncStore(context: Context) {
    private val prefs = context.getSharedPreferences("sheet_sync", Context.MODE_PRIVATE)

    var url: String
        get() = prefs.getString("url", "") ?: ""
        set(v) = prefs.edit().putString("url", v).apply()
    var key: String
        get() = prefs.getString("key", "") ?: ""
        set(v) = prefs.edit().putString("key", v).apply()
    var lastHash: String
        get() = prefs.getString("hash", "") ?: ""
        set(v) = prefs.edit().putString("hash", v).apply()
    var lastSync: Long
        get() = prefs.getLong("lastSync", 0)
        set(v) = prefs.edit().putLong("lastSync", v).apply()

    /** The name written with each change in the sheet's «السجل». Kept when the link is undone. */
    var by: String
        get() = prefs.getString("by", "") ?: ""
        set(v) = prefs.edit().putString("by", v).apply()

    val linked: Boolean get() = url.isNotBlank()

    @Synchronized
    fun outbox(): List<JSONObject> {
        val a = JSONArray(prefs.getString("outbox", "[]"))
        return (0 until a.length()).map { a.getJSONObject(it) }
    }

    @Synchronized
    fun enqueue(op: JSONObject) {
        val a = JSONArray(prefs.getString("outbox", "[]"))
        a.put(op)
        prefs.edit().putString("outbox", a.toString()).commit()
    }

    /** Removes the first [n] operations (the ones just sent). */
    @Synchronized
    fun drop(n: Int) {
        val a = JSONArray(prefs.getString("outbox", "[]"))
        val rest = JSONArray()
        for (i in n until a.length()) rest.put(a.get(i))
        prefs.edit().putString("outbox", rest.toString()).commit()
    }

    /** True if none of these operations has been sent yet. */
    @Synchronized
    fun hasAll(opIds: Collection<String>): Boolean {
        val pending = outbox().map { it.optString("opId") }.toSet()
        return pending.containsAll(opIds)
    }

    /** Takes back operations that have not been sent yet. */
    @Synchronized
    fun remove(opIds: Collection<String>) {
        val a = JSONArray(prefs.getString("outbox", "[]"))
        val rest = JSONArray()
        for (i in 0 until a.length()) {
            val o = a.getJSONObject(i)
            if (o.optString("opId") !in opIds) rest.put(o)
        }
        prefs.edit().putString("outbox", rest.toString()).commit()
    }

    @Synchronized
    fun clear() {
        val name = by
        prefs.edit().clear().putString("by", name).commit()
    }
}

/** Minimal HTTP client for the Apps Script web app (which answers through a redirect). */
object SyncClient {
    private val INVISIBLE = Regex("[\\s\u00A0\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]")
    private val SCRIPT_URL = Regex("^https://script\\.google\\.com/(a/[^/]+/)?macros/(?:u/\\d+/)?s/([\\w-]+)/(exec|dev)")

    /** Links pasted from WhatsApp may carry invisible direction marks; keep only the real link. */
    fun cleanUrl(raw: String): String {
        val s = raw.replace(INVISIBLE, "")
        val m = SCRIPT_URL.find(s) ?: return s.substringBefore('?')
        return "https://script.google.com/" + m.groupValues[1] + "macros/s/" + m.groupValues[2] + "/" + m.groupValues[3]
    }

    fun cleanKey(raw: String): String = raw.replace(INVISIBLE, "")

    fun get(url: String, key: String): JSONObject {
        val sep = if (url.contains('?')) '&' else '?'
        return parse(request(url + sep + "key=" + URLEncoder.encode(key, "UTF-8"), "GET", null))
    }

    fun post(url: String, body: JSONObject): JSONObject = parse(request(url, "POST", body.toString()))

    private fun parse(text: String): JSONObject = try {
        JSONObject(text)
    } catch (e: JSONException) {
        throw IOException("الرابط لا يعيد بيانات الصندوق. تأكد أنه رابط Web App المنشور بصلاحية «Anyone».")
    }

    private fun request(start: String, startMethod: String, startBody: String?): String {
        var url = URL(start.trim())
        var method = startMethod
        var body = startBody
        repeat(6) {
            val c = url.openConnection() as HttpURLConnection
            try {
                c.instanceFollowRedirects = false
                c.connectTimeout = 20_000
                c.readTimeout = 90_000
                c.requestMethod = method
                if (body != null) {
                    c.doOutput = true
                    c.setRequestProperty("Content-Type", "text/plain; charset=utf-8")
                    c.outputStream.use { it.write(body!!.toByteArray(Charsets.UTF_8)) }
                }
                val code = c.responseCode
                if (code in 300..399) {
                    val location = c.getHeaderField("Location") ?: throw IOException("تحويل بدون عنوان")
                    url = URL(url, location)
                    if (code != 307 && code != 308) {
                        method = "GET"
                        body = null
                    }
                    return@repeat
                }
                val stream = if (code in 200..299) c.inputStream else c.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                if (code !in 200..299) throw IOException("خطأ من الخادم ($code)")
                return text
            } finally {
                c.disconnect()
            }
        }
        throw IOException("تحويلات كثيرة")
    }
}
