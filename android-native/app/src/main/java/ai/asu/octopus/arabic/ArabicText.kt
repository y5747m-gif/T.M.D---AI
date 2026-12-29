package ai.asu.octopus.arabic

/**
 * Egyptian Arabic text utilities: normalization + fuzzy matching.
 * Everything here is local/offline — pure string math, no models, no battery cost.
 */
object ArabicText {

    /**
     * Normalize Arabic for comparison:
     * - إ أ آ ٱ → ا, ة → ه, ى → ي, ؤ/ئ handling
     * - strip tatweel (ـ) and diacritics (ً-ٟ ٰ)
     * - collapse spaces, trim leading "ال" per word is handled separately in [defArticleStripped]
     */
    fun normalize(raw: String): String {
        if (raw.isBlank()) return ""
        val sb = StringBuilder(raw.length)
        for (ch in raw) {
            when (ch) {
                'إ', 'أ', 'آ', 'ٱ', 'َ' -> sb.append('ا')
                'ة' -> sb.append('ه')
                'ى' -> sb.append('ي')
                'ؤ' -> sb.append('و')
                'ئ' -> sb.append('ي')
                'ـ' -> { /* tatweel: drop */ }
                in 'ً'..'ٟ', 'ٰ', 'ْ' -> { /* diacritic: drop */ }
                else -> sb.append(ch.lowercaseChar())
            }
        }
        return sb.toString()
            // NOTE: explicit Unicode ranges for Arabic blocks — Java \p{L} is ASCII-only by default
            .replace(Regex("[^\\u0600-\\u06FF\\u0750-\\u077F\\u08A0-\\u08FF\\uFB50-\\uFDFF\\uFE70-\\uFEFFA-Za-z0-9\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    /** Strip the definite article "ال" from each word (when the word is long enough). */
    fun stripDefiniteArticle(normalized: String): String =
        normalized.split(' ').joinToString(" ") { w ->
            if (w.length > 3 && w.startsWith("ال")) w.drop(2) else w
        }.trim()

    /** Full comparison form. */
    fun canon(raw: String): String = stripDefiniteArticle(normalize(raw))

    /**
     * Egyptian synonym expansion. Maps common spoken variants to one canonical
     * form so "دوس/اضغط" matches a button labelled "إرسال" when the user says
     * "ابعت", and "واتس" matches an app named "WhatsApp"/"واتساب".
     */
    private val synonyms: Map<String, String> = mapOf(
        "ابعت" to "ارسال", "ابعتلو" to "ارسال", "ابعتلها" to "ارسال", "ودي" to "ارسال",
        "شغل" to "افتح", "شغلي" to "افتح", "افتحلي" to "افتح", "خش" to "افتح",
        "انقر" to "دوس", "اضغط" to "دوس", "كر" to "دوس",
        "رجعني" to "ارجع", "اطلع" to "انزل", // Egyptian "طلّع" often means scroll down the feed
        "واتساب" to "واتس", "وتساب" to "واتس", "فيسبوك" to "فيس",
        "يوتيوب" to "يوتيوب", "انستا" to "انستجرام", "انستجرام" to "انستجرام",
        "تيكتوك" to "تيك", "تلجرام" to "تيليجرام", "تيليغرام" to "تيليجرام",
        "ايه" to "ما", "إيه" to "ما",
        "عايز" to "اريد", "عاوز" to "اريد", "محتاج" to "اريد",
        "دور" to "ابحث", "لاقي" to "ابحث", "هات" to "ابحث",
        "اكتبلو" to "اكتب", "اكتبلها" to "اكتب",
        "قولي" to "اقرا", "قراتلي" to "اقرا", "وريني" to "اقرا"
    )

    fun expandSynonyms(normalized: String): String =
        normalized.split(' ').joinToString(" ") { synonyms[it] ?: it }.trim()

    /** Comparison form with synonyms expanded — use on BOTH query and label. */
    fun matchForm(raw: String): String = expandSynonyms(canon(raw))

    /** Levenshtein distance — small strings only, fine on low-end phones. */
    fun editDistance(a: String, b: String): Int {
        if (a == b) return 0
        if (a.isEmpty()) return b.length
        if (b.isEmpty()) return a.length
        var prev = IntArray(b.length + 1) { it }
        var curr = IntArray(b.length + 1)
        for (i in 1..a.length) {
            curr[0] = i
            for (j in 1..b.length) {
                val cost = if (a[i - 1] == b[j - 1]) 0 else 1
                curr[j] = minOf(
                    curr[j - 1] + 1,          // insert
                    prev[j] + 1,              // delete
                    prev[j - 1] + cost        // substitute
                )
            }
            val tmp = prev; prev = curr; curr = tmp
        }
        return prev[b.length]
    }

    /** Similarity ratio 0..1 based on edit distance. */
    fun similarityRatio(a: String, b: String): Float {
        if (a.isEmpty() || b.isEmpty()) return 0f
        val maxLen = maxOf(a.length, b.length)
        return 1f - editDistance(a, b).toFloat() / maxLen.toFloat()
    }

    /**
     * Match score 0..100 between a spoken query and an on-screen label.
     * exact=100, normalized-equal=97, contains=90..95, synonym=92, fuzzy scaled.
     * Callers gate taps at >= 70 (configurable via sensitivity setting).
     */
    fun matchScore(queryRaw: String, labelRaw: String): Int {
        if (queryRaw.isBlank() || labelRaw.isBlank()) return 0
        if (queryRaw == labelRaw) return 100
        val q = matchForm(queryRaw)
        val l = matchForm(labelRaw)
        if (q == l) return 97
        if (q.isNotEmpty() && l.contains(q)) return 95
        if (l.isNotEmpty() && q.contains(l) && l.length >= 2) return 90
        // token overlap (word-by-word) — handles "ارسال الرساله" vs label "ارسال"
        val qTokens = q.split(' ').filter { it.length >= 2 }
        val lTokens = l.split(' ').filter { it.length >= 2 }
        if (qTokens.isNotEmpty() && lTokens.isNotEmpty()) {
            var best = 0
            for (qt in qTokens) for (lt in lTokens) {
                val s = (similarityRatio(qt, lt) * 100).toInt()
                if (s > best) best = s
            }
            if (best >= 80) return best
        }
        val whole = (similarityRatio(q, l) * 100).toInt()
        return whole
    }

    /** True when [normalized] is a stop word ("قف" / "استنى" …) — checked on partials too. */
    fun isStopWord(normalized: String): Boolean {
        if (normalized.isBlank()) return false
        val tokens = normalized.split(' ')
        val stops = setOf("قف", "استني", "استنى", "بطل", "بس", "خلاص", "وقف", "سيبك")
        return tokens.any { it in stops } || normalized == "قف"
    }

    /** Confirmation answers. */
    fun isYes(normalized: String): Boolean {
        val yes = setOf("ايوه", "ايوا", "اه", "تمام", "ماشي", "ابعت", "اكد", "اكيد", "نعم", "يلا", "اوكي")
        return normalized.split(' ').any { it in yes }
    }

    fun isNo(normalized: String): Boolean {
        val no = setOf("لا", "لأ", "مش", "متابعتش", "متبعتش", "الغي", "الغاء", "لاء")
        return normalized.split(' ').any { it in no }
    }
}
