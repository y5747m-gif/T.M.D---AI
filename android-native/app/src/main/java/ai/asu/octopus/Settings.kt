package ai.asu.octopus

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** User settings — persisted locally, never leaves the device. */
class AsuSettings(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("asu_octopus_settings", Context.MODE_PRIVATE)

    private val _speakRate = MutableStateFlow(prefs.getFloat(KEY_RATE, 1.0f))
    val speakRate: StateFlow<Float> = _speakRate

    private val _confirmBeforeSend = MutableStateFlow(prefs.getBoolean(KEY_CONFIRM, true))
    val confirmBeforeSend: StateFlow<Boolean> = _confirmBeforeSend

    private val _batterySaver = MutableStateFlow(prefs.getBoolean(KEY_BATTERY, false))
    val batterySaver: StateFlow<Boolean> = _batterySaver

    private val _ocrFallback = MutableStateFlow(prefs.getBoolean(KEY_OCR, true))
    val ocrFallback: StateFlow<Boolean> = _ocrFallback

    private val _bubbleScale = MutableStateFlow(prefs.getFloat(KEY_BUBBLE, 1.0f))
    val bubbleScale: StateFlow<Float> = _bubbleScale

    /** Fuzzy-match sensitivity: minimum match score (0..100) required to tap. Default 70. */
    private val _fuzzyThreshold = MutableStateFlow(prefs.getInt(KEY_FUZZY, 70))
    val fuzzyThreshold: StateFlow<Int> = _fuzzyThreshold

    fun setSpeakRate(v: Float) { _speakRate.value = v; prefs.edit().putFloat(KEY_RATE, v).apply() }
    fun setConfirmBeforeSend(v: Boolean) { _confirmBeforeSend.value = v; prefs.edit().putBoolean(KEY_CONFIRM, v).apply() }
    fun setBatterySaver(v: Boolean) { _batterySaver.value = v; prefs.edit().putBoolean(KEY_BATTERY, v).apply() }
    fun setOcrFallback(v: Boolean) { _ocrFallback.value = v; prefs.edit().putBoolean(KEY_OCR, v).apply() }
    fun setBubbleScale(v: Float) { _bubbleScale.value = v; prefs.edit().putFloat(KEY_BUBBLE, v).apply() }
    fun setFuzzyThreshold(v: Int) { _fuzzyThreshold.value = v; prefs.edit().putInt(KEY_FUZZY, v).apply() }

    /** OCR trigger threshold: in battery saver we only OCR when almost nothing was read. */
    val ocrTriggerLabeledCount: Int get() = if (_batterySaver.value) 2 else 4

    companion object {
        private const val KEY_RATE = "speak_rate"
        private const val KEY_CONFIRM = "confirm_before_send"
        private const val KEY_BATTERY = "battery_saver"
        private const val KEY_OCR = "ocr_fallback"
        private const val KEY_BUBBLE = "bubble_scale"
        private const val KEY_FUZZY = "fuzzy_threshold"
    }
}
