package ai.asu.octopus.control

import android.accessibilityservice.AccessibilityService
import android.content.Context
import ai.asu.octopus.AsuSettings
import ai.asu.octopus.arabic.ArabicText
import ai.asu.octopus.arabic.AsuIntent
import ai.asu.octopus.arabic.IntentParser
import ai.asu.octopus.arabic.ScrollDirection
import ai.asu.octopus.screen.MatchResult
import ai.asu.octopus.screen.ScreenItem
import ai.asu.octopus.screen.ScreenMap
import ai.asu.octopus.screen.ScreenRepository
import ai.asu.octopus.service.AsuAccessibilityService
import ai.asu.octopus.voice.Speaker
import ai.asu.octopus.voice.VoiceEngine
import kotlinx.coroutines.delay

/** Session phases driving the bubble arms + home status. */
enum class AsuPhase(val arabicLabel: String) {
    READY("جاهز"),
    LISTENING("بيسمع"),
    READING("بيقرا الشاشة"),
    ACTING("بينفذ"),
    SPEAKING("بيكلم")
}

/**
 * DECISION FLOW + execution.
 * Method 1 first → fuzzy search → tap at confidence ≥ threshold →
 * Method 2 fused → search again → tap → verify screen changed (retry once) →
 * never tap randomly: speak what IS visible instead.
 * SEND/DELETE/PAY-style actions ask "أبعت؟" first when confirmation is ON.
 */
class CommandExecutor(
    private val appContext: Context,
    private val settings: AsuSettings,
    private val speaker: Speaker,
    private val voice: VoiceEngine,
    private val repo: ScreenRepository,
    private val onPhase: (AsuPhase) -> Unit
) {
    @Volatile var stopped: Boolean = false
        private set

    fun resetStop() { stopped = false }

    fun stop() {
        stopped = true
        speaker.stop()
    }

    private fun service(): AsuAccessibilityService? = AsuAccessibilityService.instance

    private suspend fun say(text: String) {
        if (stopped) return
        onPhase(AsuPhase.SPEAKING)
        speaker.speakAndWait(text)
    }

    private suspend fun waitMs(ms: Long) {
        var remaining = ms
        while (remaining > 0 && !stopped) {
            val step = minOf(120L, remaining)
            delay(step)
            remaining -= step
        }
    }

    /** Entry point: a full spoken sentence, possibly multi-step. */
    suspend fun executeText(spoken: String): String {
        if (spoken.isBlank()) {
            say("مسمعتكش. قول تاني لو سمحت")
            return "لم يُسمع أمر"
        }
        val steps = IntentParser.splitSteps(spoken)
        var lastResult = "تم"
        for (stepText in steps) {
            if (stopped) { lastResult = "اتوقف"; break }
            val intent = IntentParser.parse(stepText)
            lastResult = executeIntent(intent, stepText)
            if (stopped) { lastResult = "اتوقف"; break }
        }
        return lastResult
    }

    private suspend fun executeIntent(intent: AsuIntent, rawStep: String): String {
        return when (intent) {
            is AsuIntent.Stop -> {
                stop()
                "اتوقف"
            }
            is AsuIntent.OpenApp -> openAppBySpokenName(intent.target)
            is AsuIntent.Tap -> tapByLabel(intent.target, GestureKind.TAP)
            is AsuIntent.LongPress -> tapByLabel(intent.target, GestureKind.LONG)
            is AsuIntent.DoubleTap -> tapByLabel(intent.target, GestureKind.DOUBLE)
            is AsuIntent.Find -> findAndHighlight(intent.target)
            is AsuIntent.TypeText -> typeText(intent.text)
            is AsuIntent.TypeTo -> typeToContact(intent.contact, intent.text)
            is AsuIntent.SendCurrent -> sendCurrent()
            is AsuIntent.SendTo -> sendTo(intent.contact, intent.text)
            is AsuIntent.Scroll -> scroll(intent.direction)
            is AsuIntent.Back -> globalAction(AccessibilityService.GLOBAL_ACTION_BACK, "رجعت")
            is AsuIntent.Home -> globalAction(AccessibilityService.GLOBAL_ACTION_HOME, "في الصفحة الرئيسية")
            is AsuIntent.Recents -> globalAction(AccessibilityService.GLOBAL_ACTION_RECENTS, "فتحت التطبيقات الأخيرة")
            is AsuIntent.Notifications -> globalAction(AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS, "فتحت الإشعارات")
            is AsuIntent.ReadScreen -> readScreenAloud()
            is AsuIntent.Unknown -> unknownFallback(intent.raw)
        }
    }

    // ------------------------------------------------------------------ open app

    private suspend fun openAppBySpokenName(target: String): String {
        val result = AppOpener.findBest(appContext, target)
        val app = result.app
        if (app == null) {
            val suggestions = result.suggestions.joinToString("، ")
            say("مش لاقي تطبيق باسم $target. قصدك: $suggestions؟")
            return "التطبيق مش موجود"
        }
        val opened = AppOpener.open(appContext, app)
        repo.invalidate()
        if (!opened) {
            say("مقدرتش أفتح ${app.label}")
            return "فشل فتح التطبيق"
        }
        waitMs(1500) // give low-end phones time to launch
        say("فتحت ${app.label}")
        return "فتحت ${app.label}"
    }

    // ------------------------------------------------------------------ tap by label (decision flow)

    private enum class GestureKind { TAP, LONG, DOUBLE }

    private suspend fun tapByLabel(target: String, kind: GestureKind): String {
        if (service() == null) {
            say("خدمة الوصول مش شغالة. فعّلها من الإعدادات الأول")
            return "خدمة الوصول متوقفة"
        }
        onPhase(AsuPhase.READING)
        // 1) Method 1
        val primary = repo.readPrimary()
        val threshold = settings.fuzzyThreshold.value
        var match = primary?.let { repo.find(it, target) }
        if (match != null && match.score >= threshold) {
            return tapItem(match.item, match.score, kind, beforeMap = primary)
        }
        // 2) Method 2 fused (only if OCR fallback is on)
        if (settings.ocrFallback.value) {
            val (fused, protectedScreen) = repo.readFused()
            val fusedMatch = fused?.let { repo.find(it, target) }
            if (fusedMatch != null && fusedMatch.score >= threshold) {
                return tapItem(fusedMatch.item, fusedMatch.score, kind, beforeMap = fused)
            }
            if (protectedScreen && (fused == null || fused.labeledCount < 3)) {
                say("الشاشة دي محمية ومش قادر أقراها")
                return "شاشة محمية"
            }
            match = fusedMatch
            if (match != null) {
                // Found but below tap confidence — never tap blindly.
                say("شايف حاجة قريبة من $target بس مش متأكد منها. مش هدوس.")
                return "ثقة منخفضة"
            }
            val visible = fused?.let { repo.suggestVisible(it) }.orEmpty()
            say(notFoundMessage(target, visible))
            return "مش موجود على الشاشة"
        }
        val visible = primary?.let { repo.suggestVisible(it) }.orEmpty()
        say(notFoundMessage(target, visible))
        return "مش موجود على الشاشة"
    }

    private fun notFoundMessage(target: String, visible: List<String>): String =
        if (visible.isEmpty()) "مش شايف $target على الشاشة دي"
        else "مش شايف $target على الشاشة دي. شايف: ${visible.joinToString("، ")}"

    /** Highlight → gesture → verify the screen changed → retry once if not. */
    private suspend fun tapItem(
        item: ScreenItem,
        score: Int,
        kind: GestureKind,
        beforeMap: ScreenMap?
    ): String {
        val svc = service() ?: return "خدمة الوصول متوقفة"
        onPhase(AsuPhase.ACTING)
        val beforeSig = beforeMap?.signature()
        var tapped = gestureOn(item, kind, svc)
        if (!tapped) return "الدوسة ماوصلتش"
        waitMs(650)
        if (stopped) return "اتوقف"
        val after = repo.readPrimary(force = true)
        val changed = after != null && beforeSig != null && after.signature() != beforeSig
        if (!changed) {
            // Retry exactly once (spec step 7).
            tapped = gestureOn(item, kind, svc)
            waitMs(650)
            if (!tapped) {
                say("دوست ومفيش حاجة حصلت")
                return "لم تتغير الشاشة"
            }
            val afterRetry = repo.readPrimary(force = true)
            if (afterRetry != null && afterRetry.signature() == beforeSig) {
                say("دوست مرتين ومفيش حاجة اتغيرت. ممكن الزر ده مش بيستجيب")
                return "لم تتغير الشاشة"
            }
        }
        return "دوست ${item.label}"
    }

    private suspend fun gestureOn(item: ScreenItem, kind: GestureKind, svc: AsuAccessibilityService): Boolean {
        HighlightOverlay.show(appContext, item.bounds)
        waitMs(480)
        HighlightOverlay.hide()
        if (stopped) return false
        return when (kind) {
            GestureKind.TAP -> Gestures.tap(svc, item.centerX, item.centerY)
            GestureKind.LONG -> Gestures.longPress(svc, item.centerX, item.centerY)
            GestureKind.DOUBLE -> Gestures.doubleTap(svc, item.centerX, item.centerY)
        }
    }

    // ------------------------------------------------------------------ find & highlight only

    private suspend fun findAndHighlight(target: String): String {
        onPhase(AsuPhase.READING)
        val threshold = settings.fuzzyThreshold.value
        var map = repo.readPrimary()
        var match: MatchResult? = map?.let { repo.find(it, target) }
        if ((match == null || match.score < threshold) && settings.ocrFallback.value) {
            val (fused, _) = repo.readFused()
            map = fused
            match = fused?.let { repo.find(it, target) }
        }
        val m = match
        if (m == null || m.score < threshold) {
            val visible = map?.let { repo.suggestVisible(it) }.orEmpty()
            say(notFoundMessage(target, visible))
            return "مش موجود"
        }
        HighlightOverlay.show(appContext, m.item.bounds)
        val where = describePosition(m.item)
        say("لقيته: ${m.item.label}. $where")
        waitMs(1400)
        HighlightOverlay.hide()
        return "لقيت ${m.item.label}"
    }

    private fun describePosition(item: ScreenItem): CharSequence {
        val metrics = appContext.resources.displayMetrics
        val fy = item.centerY / metrics.heightPixels.coerceAtLeast(1)
        val vertical = when {
            fy < 0.3f -> "فوق"
            fy > 0.7f -> "تحت"
            else -> "في النص"
        }
        val fx = item.centerX / metrics.widthPixels.coerceAtLeast(1)
        val horizontal = when {
            fx < 0.35f -> "على الشمال"
            fx > 0.65f -> "على اليمين"
            else -> ""
        }
        return "هو $vertical $horizontal".trim()
    }

    // ------------------------------------------------------------------ typing & sending

    private suspend fun typeText(text: String): String {
        val svc = service()
        if (svc == null) { say("خدمة الوصول مش شغالة"); return "خدمة الوصول متوقفة" }
        onPhase(AsuPhase.ACTING)
        if (svc.typeIntoFocused(text)) {
            say("كتبت: $text")
            return "كتب: $text"
        }
        // No focused field: try to tap the first input we can see, then type.
        onPhase(AsuPhase.READING)
        val map = repo.readPrimary(force = true)
        val input = map?.items?.firstOrNull { it.isEditable || it.type == ai.asu.octopus.screen.ItemType.INPUT }
        if (input != null) {
            tapItem(input, 90, GestureKind.TAP, map)
            waitMs(500)
            if (svc.typeIntoFocused(text)) {
                say("كتبت: $text")
                return "كتب: $text"
            }
        }
        say("مش لاقي مكان أكتب فيه على الشاشة دي")
        return "لا يوجد حقل إدخال"
    }

    private suspend fun typeToContact(contact: String, text: String): String {
        val tapped = tapContact(contact)
        if (!tapped) return "مش لاقي $contact"
        waitMs(1200)
        return typeText(text)
    }

    private suspend fun tapContact(contact: String): Boolean {
        onPhase(AsuPhase.READING)
        val threshold = settings.fuzzyThreshold.value
        var map = repo.readPrimary(force = true)
        var match = map?.let { repo.find(it, contact) }
        if ((match == null || match.score < threshold) && settings.ocrFallback.value) {
            val (fused, _) = repo.readFused()
            map = fused
            match = fused?.let { repo.find(it, contact) }
        }
        val m = match
        if (m == null || m.score < threshold) {
            val visible = map?.let { repo.suggestVisible(it) }.orEmpty()
            say(notFoundMessage(contact, visible))
            return false
        }
        tapItem(m.item, m.score, GestureKind.TAP, map)
        return true
    }

    private fun findSendButton(map: ScreenMap): MatchResult? {
        for (label in listOf("ارسال", "إرسال", "ابعت", "Send", "send")) {
            val m = repo.find(map, label)
            if (m != null && m.score >= 70) return m
        }
        return null
    }

    private suspend fun sendCurrent(): String {
        onPhase(AsuPhase.READING)
        var map = repo.readPrimary(force = true)
        var send = map?.let { findSendButton(it) }
        if (send == null && settings.ocrFallback.value) {
            val (fused, _) = repo.readFused()
            map = fused
            send = fused?.let { findSendButton(it) }
        }
        val s = send
        if (s == null) {
            say("مش شايف زر إرسال على الشاشة دي")
            return "لا يوجد زر إرسال"
        }
        if (settings.confirmBeforeSend.value) {
            if (!askConfirmation("أبعت؟")) {
                say("تمام ما بعتش")
                return "أُلغي الإرسال"
            }
        }
        tapItem(s.item, s.score, GestureKind.TAP, map)
        say("اتبعت")
        return "اتبعت"
    }

    private suspend fun sendTo(contact: String, text: String): String {
        if (!tapContact(contact)) return "مش لاقي جهة الاتصال"
        waitMs(1300)
        if (stopped) return "اتوقف"
        val typeResult = typeTextInternal(text)
        if (!typeResult) return "مقدرتش أكتب الرسالة"
        // Find send + confirm before the irreversible tap.
        onPhase(AsuPhase.READING)
        val map = repo.readPrimary(force = true)
        val s = map?.let { findSendButton(it) }
        if (s == null) {
            say("كتبت الرسالة بس مش شايف زر الإرسال. الرسالة جاهزة وماتبعتتش")
            return "الرسالة مكتوبة ولم تُرسل"
        }
        if (settings.confirmBeforeSend.value) {
            if (!askConfirmation("أبعت لـ$contact: $text؟")) {
                say("تمام ما بعتش. الرسالة لسه مكتوبة")
                return "أُلغي الإرسال"
            }
        }
        tapItem(s.item, s.score, GestureKind.TAP, map)
        say("اتبعت لـ$contact")
        return "اتبعت الرسالة"
    }

    /** Type without the spoken "كتبت…" echo (used mid-send-flow). */
    private suspend fun typeTextInternal(text: String): Boolean {
        val svc = service() ?: return false
        if (svc.typeIntoFocused(text)) return true
        onPhase(AsuPhase.READING)
        val map = repo.readPrimary(force = true)
        val input = map?.items?.firstOrNull { it.isEditable || it.type == ai.asu.octopus.screen.ItemType.INPUT }
        if (input != null) {
            tapItem(input, 90, GestureKind.TAP, map)
            waitMs(500)
            return svc.typeIntoFocused(text)
        }
        return false
    }

    /** Voice confirmation for irreversible actions. Default answer = NO. */
    private suspend fun askConfirmation(prompt: String): Boolean {
        say(prompt)
        waitMs(350)
        val answer = voice.listenOnce(
            timeoutMs = 9_000,
            onStopWord = { partial ->
                if (ArabicText.isStopWord(ArabicText.normalize(partial))) stop()
            }
        ) ?: return false
        if (stopped) return false
        val n = ArabicText.normalize(answer)
        return ArabicText.isYes(n) && !ArabicText.isNo(n)
    }

    // ------------------------------------------------------------------ scroll & globals

    private suspend fun scroll(direction: ScrollDirection): String {
        val svc = service()
        if (svc == null) { say("خدمة الوصول مش شغالة"); return "خدمة الوصول متوقفة" }
        onPhase(AsuPhase.ACTING)
        val metrics = appContext.resources.displayMetrics
        val (cx, cy) = (svc.largestScrollableBounds()?.let { it.centerX to it.centerY })
            ?: (metrics.widthPixels / 2f to metrics.heightPixels / 2f)
        val distY = metrics.heightPixels * 0.55f
        val distX = metrics.widthPixels * 0.55f
        // Prefer the scrollable node's own action (exact in lists/WebViews);
        // fall back to a finger-like swipe for games/custom-drawn UI.
        val nodeOk = svc.scrollByAction(direction)
        val ok = nodeOk || when (direction) {
            ScrollDirection.DOWN -> Gestures.swipe(svc, cx, cy, cx, cy - distY)
            ScrollDirection.UP -> Gestures.swipe(svc, cx, cy, cx, cy + distY)
            ScrollDirection.LEFT -> Gestures.swipe(svc, cx, cy, cx - distX, cy)
            ScrollDirection.RIGHT -> Gestures.swipe(svc, cx, cy, cx + distX, cy)
        }
        waitMs(500)
        if (!ok) say("مقدرتش أعمل سكرول")
        return if (ok) "عملت سكرول" else "فشل السكرول"
    }

    private suspend fun globalAction(action: Int, spoken: String): String {
        val svc = service()
        if (svc == null) { say("خدمة الوصول مش شغالة"); return "خدمة الوصول متوقفة" }
        onPhase(AsuPhase.ACTING)
        val ok = svc.performGlobal(action)
        repo.invalidate()
        if (ok) say(spoken)
        return spoken
    }

    // ------------------------------------------------------------------ read screen aloud

    private suspend fun readScreenAloud(): String {
        if (service() == null) {
            say("خدمة الوصول مش شغالة. فعّلها من الإعدادات عشان أقرا الشاشة")
            return "خدمة الوصول متوقفة"
        }
        onPhase(AsuPhase.READING)
        var map = repo.readPrimary(force = true)
        var protectedScreen = false
        val labeled = map?.labeledCount ?: 0
        // Photo/game/custom UI: Method 1 sees almost nothing → bring in the eyes.
        if (settings.ocrFallback.value && labeled < settings.ocrTriggerLabeledCount()) {
            val (fused, prot) = repo.readWithEyes()
            if (fused != null) map = fused
            protectedScreen = prot
        }
        val m = map
        if (m == null || m.items.isEmpty()) {
            say(if (protectedScreen) "الشاشة دي محمية ومش قادر أقراها" else "الشاشة فاضية، مش شايف حاجة")
            return if (protectedScreen) "شاشة محمية" else "شاشة فارغة"
        }
        val ordered = m.items
            .filter { it.label.isNotBlank() }
            .sortedWith(compareBy<ScreenItem>({ it.bounds.top / 40 }, { it.bounds.left }))
            .take(14)
        if (ordered.isEmpty()) {
            say(if (protectedScreen) "الشاشة دي محمية ومش قادر أقراها" else "مش شايف نصوص على الشاشة دي")
            return "لا نصوص مقروءة"
        }
        val text = ordered.joinToString("، ") { it.label }
        say("شايف: $text")
        return "قرأ ${ordered.size} عنصر"
    }

    // ------------------------------------------------------------------ fallback

    private suspend fun unknownFallback(raw: String): String {
        // Maybe the user just named an app ("واتساب")…
        val appGuess = AppOpener.findBest(appContext, raw)
        if (appGuess.app != null && appGuess.score >= 85) {
            return openAppBySpokenName(raw)
        }
        // …or just named a button ("إرسال").
        if (service() != null) {
            onPhase(AsuPhase.READING)
            val map = repo.readPrimary()
            val match = map?.let { repo.find(it, raw) }
            if (match != null && match.score >= settings.fuzzyThreshold.value) {
                return tapItem(match.item, match.score, GestureKind.TAP, map)
            }
        }
        say("مش فاهم قصدك. جرب تقول: افتح واتساب، أو دوس إرسال، أو اقرا الشاشة")
        return "لم يُفهم الأمر"
    }
}
