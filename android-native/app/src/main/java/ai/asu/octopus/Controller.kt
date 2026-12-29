package ai.asu.octopus

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import ai.asu.octopus.arabic.ArabicText
import ai.asu.octopus.control.AsuPhase
import ai.asu.octopus.control.CommandExecutor
import ai.asu.octopus.screen.ScreenMap
import ai.asu.octopus.screen.ScreenRepository
import ai.asu.octopus.session.AsuSessionService
import ai.asu.octopus.voice.Speaker
import ai.asu.octopus.voice.VoiceEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

data class AsuUiState(
    val phase: AsuPhase = AsuPhase.READY,
    val lastCommand: String = "",
    val lastResult: String = "",
    val partialText: String = "",
    val lastMap: ScreenMap? = null,
    val sessionActive: Boolean = false
)

/**
 * Single coordinator: voice session lifecycle, status for UI + bubble arms,
 * stop token. One tap on the bubble = listen once → execute → report.
 * Tap again (or say "قف") = everything stops instantly.
 */
class Controller(context: Context) {
    private val appContext = context.applicationContext
    val settings = AsuSettings(appContext)
    val speaker = Speaker(appContext) { settings.speakRate.value }
    val voice = VoiceEngine(appContext)
    val repo = ScreenRepository(
        appContext = appContext,
        ocrFallbackEnabled = { settings.ocrFallback.value },
        ocrTriggerLabeledCount = { settings.ocrTriggerLabeledCount }
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _state = MutableStateFlow(AsuUiState())
    val state: StateFlow<AsuUiState> = _state

    val executor: CommandExecutor = CommandExecutor(
        appContext = appContext,
        settings = settings,
        speaker = speaker,
        voice = voice,
        repo = repo,
        onPhase = { phase -> _state.value = _state.value.copy(phase = phase) }
    )

    private var sessionJob: Job? = null

    /** Bubble tap / big mic button. */
    fun onBubbleTap() {
        if (_state.value.sessionActive) {
            stopAll()
        } else {
            startListeningSession()
        }
    }

    fun startListeningSession() {
        if (sessionJob?.isActive == true) return
        executor.resetStop()
        startSessionService()
        sessionJob = scope.launch {
            _state.value = _state.value.copy(
                phase = AsuPhase.LISTENING, sessionActive = true, partialText = ""
            )
            if (!voice.isAvailable) {
                speaker.speakAndWait("التعرف الصوتي مش متاح على الموبايل ده")
                finishSession("التعرف الصوتي غير متاح")
                return@launch
            }
            val spoken = voice.listenOnce(
                timeoutMs = 12_000,
                onPartial = { partial ->
                    _state.value = _state.value.copy(partialText = partial)
                    if (ArabicText.isStopWord(ArabicText.normalize(partial))) {
                        executor.stop()
                    }
                },
                onStopWord = { partial ->
                    if (ArabicText.isStopWord(ArabicText.normalize(partial))) executor.stop()
                }
            )
            if (executor.stopped) {
                finishSession("اتوقف")
                return@launch
            }
            if (spoken.isNullOrBlank()) {
                speaker.speakAndWait("مسمعتكش. دوس البابل وقول تاني")
                finishSession("لم يُسمع شيء")
                return@launch
            }
            _state.value = _state.value.copy(lastCommand = spoken, partialText = "")
            val result = executor.executeText(spoken)
            repo.cachedMap?.let { _state.value = _state.value.copy(lastMap = it) }
            finishSession(result)
        }
    }

    fun stopAll() {
        executor.stop()
        _state.value = _state.value.copy(
            phase = AsuPhase.READY, sessionActive = false,
            lastResult = "اتوقف", partialText = ""
        )
        stopSessionService()
    }

    fun readScreenNow() {
        if (sessionJob?.isActive == true) return
        executor.resetStop()
        startSessionService()
        sessionJob = scope.launch {
            _state.value = _state.value.copy(sessionActive = true, phase = AsuPhase.READING)
            val result = executor.executeText("اقرا الشاشه")
            repo.cachedMap?.let { _state.value = _state.value.copy(lastMap = it) }
            finishSession(result)
        }
    }

    fun refreshMap(fused: Boolean) {
        scope.launch {
            val map = if (fused) repo.readFused().first else repo.readPrimary(force = true)
            _state.value = _state.value.copy(lastMap = map ?: _state.value.lastMap)
        }
    }

    private fun finishSession(result: String) {
        _state.value = _state.value.copy(
            phase = AsuPhase.READY, sessionActive = false, lastResult = result
        )
        stopSessionService()
    }

    private fun startSessionService() {
        try {
            ContextCompat.startForegroundService(
                appContext,
                Intent(appContext, AsuSessionService::class.java)
            )
        } catch (_: Exception) { /* never block the voice flow on the service */ }
    }

    private fun stopSessionService() {
        try { appContext.stopService(Intent(appContext, AsuSessionService::class.java)) }
        catch (_: Exception) {}
    }
}

/** Process-wide holder created by AsuApplication. */
object AsuHolder {
    @Volatile lateinit var controller: Controller
}
