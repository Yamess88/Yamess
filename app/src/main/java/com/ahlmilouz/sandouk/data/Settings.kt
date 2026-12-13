package com.ahlmilouz.sandouk.data

import android.content.Context
import com.ahlmilouz.sandouk.util.currentPeriod
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class FundSettings(
    val fundName: String = "صندوق أهل ميلود",
    val currency: String = "أوقية",
    val defaultFee: Long = 0,
    /** First month the fund tracks contributions from (yyyyMM). */
    val startPeriod: Int = currentPeriod(),
    /** First month of the fiscal year: 3 = March, so "26-27" runs from March 2026 to February 2027. */
    val fyStart: Int = 3,
)

class SettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("fund_settings", Context.MODE_PRIVATE)
    private val _state = MutableStateFlow(read())
    val state: StateFlow<FundSettings> = _state.asStateFlow()

    private fun read(): FundSettings {
        val d = FundSettings()
        if (!prefs.contains("startPeriod")) prefs.edit().putInt("startPeriod", d.startPeriod).apply()
        return FundSettings(
            // The first versions misspelled the fund's name.
            fundName = (prefs.getString("fundName", null) ?: d.fundName).replace("ميلوز", "ميلود"),
            currency = prefs.getString("currency", null) ?: d.currency,
            defaultFee = prefs.getLong("defaultFee", d.defaultFee),
            startPeriod = prefs.getInt("startPeriod", d.startPeriod),
            fyStart = prefs.getInt("fyStart", d.fyStart),
        )
    }

    fun update(s: FundSettings) {
        prefs.edit()
            .putString("fundName", s.fundName)
            .putString("currency", s.currency)
            .putLong("defaultFee", s.defaultFee)
            .putInt("startPeriod", s.startPeriod)
            .putInt("fyStart", s.fyStart)
            .apply()
        _state.value = s
    }
}
