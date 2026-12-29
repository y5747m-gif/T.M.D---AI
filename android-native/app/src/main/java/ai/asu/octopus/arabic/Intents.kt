package ai.asu.octopus.arabic

/** What Aso understood the user wants. Parsed locally — no cloud NLP. */
sealed interface AsuIntent {
    data class OpenApp(val target: String) : AsuIntent
    data class Tap(val target: String) : AsuIntent
    data class LongPress(val target: String) : AsuIntent
    data class DoubleTap(val target: String) : AsuIntent
    /** Find + highlight only, do not tap. ("فين زر الإرسال؟") */
    data class Find(val target: String) : AsuIntent
    data class TypeText(val text: String) : AsuIntent
    /** "اكتب لأحمد أنا جاي" — type into wherever (usually after opening a chat). */
    data class TypeTo(val contact: String, val text: String) : AsuIntent
    /** Send whatever is typed in the current input ("ابعت" / "دوس إرسال"). */
    data object SendCurrent : AsuIntent
    /** "ابعت لأحمد أنا جاي في الطريق" — full multi-step send flow. */
    data class SendTo(val contact: String, val text: String) : AsuIntent
    data class Scroll(val direction: ScrollDirection) : AsuIntent
    data object Back : AsuIntent
    data object Home : AsuIntent
    data object Recents : AsuIntent
    data object Notifications : AsuIntent
    data object ReadScreen : AsuIntent
    data object Stop : AsuIntent
    data class Unknown(val raw: String) : AsuIntent
}

enum class ScrollDirection { DOWN, UP, LEFT, RIGHT }

/**
 * Local Egyptian-dialect intent parser.
 * Understands intent, not literal wording:
 *   افتح/شغل/خش على = OPEN · دوس/اضغط/اختار = TAP · اكتب = TYPE
 *   ابعت/إرسال = SEND · انزل/طلع/اسحب = SCROLL · ارجع/اخرج = BACK
 *   اقرا الشاشة/ايه اللي قدامي = READ_SCREEN · فين/دور على = FIND
 */
object IntentParser {

    private val openVerbs = listOf("افتح", "افتحلي", "شغل", "شغلي", "خش علي", "خوش علي", "روح ل", "روح علي", "هاتلي", "هات")
    private val tapVerbs = listOf("دوس علي", "اضغط علي", "انقر علي", "اختار", "دوس", "اضغط", "انقر", "كر علي")

    /**
     * Split a multi-step sentence into ordered steps:
     * "افتح واتساب وابعت لأحمد أنا جاي في الطريق"
     *  → ["افتح واتساب", "ابعت لأحمد أنا جاي في الطريق"]
     * Splits on وبعدين / ثم / و+verb boundaries. The SEND_TO case is kept intact
     * because the executor itself handles contact+text.
     */
    fun splitSteps(spoken: String): List<String> {
        var s = spoken.trim().trimEnd('.', '!', '؟', '?')
        if (s.isBlank()) return emptyList()
        // Normalize separators first
        s = s.replace(" وبعدين ", " ثم ")
        // If it is a single SEND_TO command, keep whole (contact + message text may contain "و")
        val n = ArabicText.normalize(s)
        if (Regex("^(ابعت|ارسال|ابعتلو|ابعتلها)\\b").containsMatchIn(n) &&
            Regex("\\b(ل|لـ)\\s*\\S+\\s+\\S+").containsMatchIn(n)
        ) {
            return listOf(s)
        }
        val parts = s.split(Regex("\\s+ثم\\s+")).flatMap { chunk ->
            // split "... و <verb> ..." boundaries
            val regex = Regex("\\s+و(?=(افتح|شغل|خش|دوس|اضغط|اختار|اكتب|ابعت|انزل|طلع|ارجع|اقرا|دور|هات|شغلي|افتحلي|كر)\\s)")
            regex.split(chunk)
        }.map { it.trim().trimStart('و', ' ') }.filter { it.isNotBlank() }
        return if (parts.isEmpty()) listOf(s) else parts
    }

    fun parse(spokenRaw: String): AsuIntent {
        val raw = spokenRaw.trim()
        val n = ArabicText.normalize(raw)
        if (n.isBlank()) return AsuIntent.Unknown(raw)

        // STOP has absolute priority
        if (ArabicText.isStopWord(n)) return AsuIntent.Stop

        // --- READ_SCREEN ---
        if (listOf("اقرا الشاشه", "اقرالي الشاشه", "ايه اللي قدامي", "ايه اللي علي الشاشه",
                "شوف الشاشه", "وصف الشاشه", "اقري الشاشه", "اقرا اللي قدامي", "ايه ده").any { n.contains(it) }) {
            return AsuIntent.ReadScreen
        }

        // --- Navigation globals ---
        if (n in setOf("ارجع", "ارجوع", "اخرج", "ارجعلي") || n.startsWith("ارجع ")) return AsuIntent.Back
        if (listOf("الصفحه الرئيسيه", "روح البيت", "هوم", "الشاشه الرئيسيه").any { n.contains(it) } &&
            !n.contains("افتح")
        ) return AsuIntent.Home
        if (listOf("التطبيقات الحديثه", "الاخيره", "ريسنتس").any { n.contains(it) }) return AsuIntent.Recents
        if ((n.contains("الاشعارات") || n.contains("اشعارات")) && listOf("نزل", "افتح", "شوف", "اعرض").any { n.contains(it) }) {
            return AsuIntent.Notifications
        }

        // --- SEND_TO: "ابعت لأحمد أنا جاي في الطريق" / "ابعت لاحمد رساله كذا" ---
        sendToRegex.matchEntire(n)?.let { m ->
            val contact = m.groupValues[1].trim()
            val text = m.groupValues[2].trim()
            if (contact.isNotBlank() && text.isNotBlank()) return AsuIntent.SendTo(contact, text)
        }

        // --- TYPE_TO: "اكتب لأحمد ..." ---
        typeToRegex.matchEntire(n)?.let { m ->
            val contact = m.groupValues[1].trim()
            val text = m.groupValues[2].trim()
            if (contact.isNotBlank() && text.isNotBlank()) return AsuIntent.TypeTo(contact, text)
        }

        // --- TYPE: "اكتب <text>" ---
        Regex("^(اكتب|اكتبلو|اكتبلها)\\s+(.+)$").matchEntire(n)?.let { m ->
            return AsuIntent.TypeText(detokenize(raw, m.groupValues[2]))
        }

        // --- SEND current: bare "ابعت" / "ارسال" / "دوس ارسال" handled as Tap below for named buttons;
        // bare send word = SendCurrent ---
        if (n == "ابعت" || n == "ارسال" || n == "ابعتلو" || n == "يلا ابعت" || n == "ابعت دلوقتي") {
            return AsuIntent.SendCurrent
        }

        // --- LONG / DOUBLE press ---
        Regex("^(دوس|اضغط) (مطول|مرتين) (علي )?(.+)$").matchEntire(n)?.let { m ->
            val kind = m.groupValues[2]
            val target = detokenize(raw, m.groupValues[4])
            return if (kind == "مطول") AsuIntent.LongPress(target) else AsuIntent.DoubleTap(target)
        }

        // --- FIND: "فين X" / "دور على X" / "لاقي X" (highlight only) ---
        Regex("^(فين|دور علي|دور|لاقي|حدد|اعرضلي|وريني) (.+)$").matchEntire(n)?.let { m ->
            return AsuIntent.Find(detokenize(raw, m.groupValues[2]))
        }

        // --- OPEN_APP ---
        for (verb in openVerbs) {
            if (n.startsWith("$verb ")) {
                val targetNorm = n.removePrefix("$verb ").trim()
                return AsuIntent.OpenApp(detokenize(raw, targetNorm))
            }
        }

        // --- TAP ---
        for (verb in tapVerbs) {
            if (n.startsWith("$verb ")) {
                val targetNorm = n.removePrefix("$verb ").trim()
                // "دوس ارسل" → tap the send button
                return AsuIntent.Tap(detokenize(raw, targetNorm))
            }
        }

        // --- SCROLL ---
        if (listOf("انزل", "نزل", "اسحب تحت", "طلع تحت", "لف تحت", "نزل تحت").any { n.startsWith(it) }) {
            return AsuIntent.Scroll(ScrollDirection.DOWN)
        }
        if (listOf("اطلع", "اسحب فوق", "لف فوق", "رجع لفوق", "فوق").any { n.startsWith(it) }) {
            return AsuIntent.Scroll(ScrollDirection.UP)
        }
        if (n.contains("يمين") && listOf("اسحب", "لف", "حرك").any { n.contains(it) }) return AsuIntent.Scroll(ScrollDirection.RIGHT)
        if (n.contains("شمال") && listOf("اسحب", "لف", "حرك").any { n.contains(it) }) return AsuIntent.Scroll(ScrollDirection.LEFT)

        // --- CONTACT-less "ابعت <text>" (type + send in current chat) ---
        Regex("^ابعت\\s+(.+)$").matchEntire(n)?.let { m ->
            // "ابعت رساله ..." without a contact name: treat whole remainder as text to type+send
            if (!Regex("^(ل|لـ)\\s").containsMatchIn(m.groupValues[1])) {
                return AsuIntent.TypeText(detokenize(raw, m.groupValues[1]))
            }
        }

        return AsuIntent.Unknown(raw)
    }

    // "ابعت لاحمد انا جاي في الطريق" (normalized) → contact=احمد text=rest
    private val sendToRegex = Regex("^ابعت\\s+(?:ل|لـ)?\\s*(\\S+)\\s+(.+)$")
    private val typeToRegex = Regex("^اكتب\\s+(?:ل|لـ)?\\s*(\\S+)\\s+(.+)$")

    /**
     * The recognizer returns original Arabic; we parse on the normalized form
     * (diacritics/إ→ا), but for targets/text we prefer returning the normalized
     * tail — matching is normalization-based anyway, and TYPE text typed into
     * apps reads fine in normalized Egyptian spelling. For typed message text
     * we return the tail of the RAW string when it aligns (same token count),
     * so the user's exact words are typed.
     */
    private fun detokenize(raw: String, normalizedTail: String): String {
        val rawTokens = raw.trim().split(Regex("\\s+"))
        val tailTokens = normalizedTail.split(' ').filter { it.isNotBlank() }
        if (tailTokens.isEmpty()) return normalizedTail
        if (rawTokens.size >= tailTokens.size) {
            val rawTail = rawTokens.takeLast(tailTokens.size).joinToString(" ")
            // sanity: normalized raw tail should equal normalizedTail
            if (ArabicText.normalize(rawTail) == normalizedTail) return rawTail
        }
        return normalizedTail
    }
}
