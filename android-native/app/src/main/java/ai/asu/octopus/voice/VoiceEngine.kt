package ai.asu.octopus.voice

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/**
 * On-device Egyptian Arabic listening via the framework SpeechRecognizer.
 * Language ar-EG, partial results ON. Wake = tap the bubble (no always-on mic).
 *
 * Note: whether recognition itself runs fully offline depends on the device's
 * recognizer (most Android builds ship an on-device ar-EG recognizer since
 * Android 13; when it needs a network and none exists, we report it honestly).
 */
class VoiceEngine(context: Context) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())

    val isAvailable: Boolean
        get() = SpeechRecognizer.isRecognitionAvailable(appContext)

    /** One-shot listen. Returns final text, or null on silence/error/timeout. */
    suspend fun listenOnce(
        timeoutMs: Long = 12_000,
        onPartial: ((String) -> Unit)? = null,
        onStopWord: ((String) -> Unit)? = null
    ): String? {
        if (!isAvailable) return null
        val deferred = CompletableDeferred<String?>()
        mainHandler.post {
            val recognizer = SpeechRecognizer.createSpeechRecognizer(appContext)
            var finished = false
            fun finish(value: String?) {
                if (finished) return
                finished = true
                try { recognizer.destroy() } catch (_: Exception) {}
                if (!deferred.isCompleted) deferred.complete(value)
            }
            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onError(error: Int) {
                    // ERROR_NO_MATCH / ERROR_SPEECH_TIMEOUT etc → plain null, caller explains
                    finish(null)
                }
                override fun onResults(results: Bundle?) {
                    val texts = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    finish(texts?.firstOrNull())
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    val texts = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val text = texts?.firstOrNull() ?: return
                    onPartial?.invoke(text)
                    onStopWord?.invoke(text)
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            try {
                recognizer.startListening(buildIntent())
            } catch (_: Exception) {
                finish(null)
            }
            mainHandler.postDelayed({ finish(null) }, timeoutMs)
        }
        return withTimeoutOrNull(timeoutMs + 2_000) { deferred.await() }
    }

    private fun buildIntent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-EG")
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.packageName)
    }
}
