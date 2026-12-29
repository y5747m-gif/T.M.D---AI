package ai.asu.octopus.voice

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.CompletableDeferred
import java.util.Locale
import java.util.UUID

/**
 * On-device Arabic TextToSpeech (no network, no cloud voice).
 * Egyptian Arabic voice when available; falls back to generic Arabic.
 */
class Speaker(context: Context, private val rateProvider: () -> Float) {
    private val appContext = context.applicationContext
    private var tts: TextToSpeech? = null
    @Volatile private var ready = false
    private val pending = mutableMapOf<String, CompletableDeferred<Unit>>()
    private val pendingLock = Any()

    init {
        tts = TextToSpeech(appContext) { status ->
            if (status == TextToSpeech.SUCCESS) {
                applyArabicVoice()
                ready = true
            }
        }
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) = complete(utteranceId)
            override fun onError(utteranceId: String?) = complete(utteranceId)
            @Deprecated("deprecated in API 21")
            override fun onError(utteranceId: String?, errorCode: Int) = complete(utteranceId)
        })
    }

    private fun complete(id: String?) {
        if (id == null) return
        val d = synchronized(pendingLock) { pending.remove(id) }
        d?.complete(Unit)
    }

    private fun applyArabicVoice() {
        val engine = tts ?: return
        val egyptian = Locale("ar", "EG")
        val arabic = Locale("ar")
        val chosen = when {
            engine.isLanguageAvailable(egyptian) >= TextToSpeech.LANG_AVAILABLE -> egyptian
            engine.isLanguageAvailable(arabic) >= TextToSpeech.LANG_AVAILABLE -> arabic
            else -> Locale.getDefault()
        }
        engine.language = chosen
        engine.setSpeechRate(rateProvider().coerceIn(0.6f, 1.5f))
    }

    /** Speak and wait until finished (so confirmations sequence correctly). */
    suspend fun speakAndWait(text: String) {
        if (text.isBlank()) return
        val engine = tts ?: return
        if (!ready) {
            // give init a brief moment; still queue the utterance
            applyArabicVoice()
        }
        engine.setSpeechRate(rateProvider().coerceIn(0.6f, 1.5f))
        val id = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<Unit>()
        synchronized(pendingLock) { pending[id] = deferred }
        val result = engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, id)
        if (result != TextToSpeech.SUCCESS) {
            synchronized(pendingLock) { pending.remove(id) }
            return
        }
        // Never hang forever if the device TTS stalls.
        kotlinx.coroutines.withTimeoutOrNull(15_000) { deferred.await() }
    }

    fun stop() {
        tts?.stop()
        synchronized(pendingLock) {
            pending.values.forEach { it.complete(Unit) }
            pending.clear()
        }
    }

    fun shutdown() {
        stop()
        tts?.shutdown()
        tts = null
    }
}
