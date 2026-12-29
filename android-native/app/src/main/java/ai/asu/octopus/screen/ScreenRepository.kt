package ai.asu.octopus.screen

import android.content.Context
import android.graphics.Bitmap
import ai.asu.octopus.arabic.ArabicText
import ai.asu.octopus.service.AsuAccessibilityService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class MatchResult(val item: ScreenItem, val score: Int)

/**
 * Owns screen reading: cache (re-reads only when the window content changed),
 * the two-method decision flow, and fuzzy search over the ScreenMap.
 */
class ScreenRepository(
    private val appContext: Context,
    private val ocrFallbackEnabled: () -> Boolean,
    private val ocrTriggerLabeledCount: () -> Int
) {
    @Volatile var cachedMap: ScreenMap? = null
        private set
    @Volatile private var cachedVersion: Long = -1

    private fun metrics(): Pair<Int, Int> {
        val m = appContext.resources.displayMetrics
        return m.widthPixels to m.heightPixels
    }

    /** Is the accessibility service actually connected? */
    val serviceConnected: Boolean get() = AsuAccessibilityService.isConnected

    /**
     * METHOD 1 only — fast, accurate, almost no battery.
     * Uses the cache unless the window content changed since last read.
     */
    suspend fun readPrimary(force: Boolean = false): ScreenMap? = withContext(Dispatchers.IO) {
        val service = AsuAccessibilityService.instance ?: return@withContext null
        if (!force && cachedMap != null && cachedVersion == service.contentVersion && cachedMap?.usedOcr == false) {
            return@withContext cachedMap
        }
        val (w, h) = metrics()
        val items = service.readScreenTree()
        val map = FusionEngine.fromAccessibility(items, w, h)
        cachedMap = map
        cachedVersion = service.contentVersion
        map
    }

    /**
     * Full hybrid read: Method 1, then Method 2 (screenshot+OCR) fused in,
     * but only when needed (target missing or screen has too few labeled
     * elements — games, photos, custom-drawn UI). Battery saver raises the bar.
     * Returns Pair(map, protectedScreen).
     */
    suspend fun readFused(forceOcr: Boolean = false): Pair<ScreenMap?, Boolean> = withContext(Dispatchers.IO) {
        val service = AsuAccessibilityService.instance ?: return@withContext Pair(null, false)
        val (w, h) = metrics()
        val primary = service.readScreenTree()

        val needsOcr = forceOcr || primary.count { it.label.isNotBlank() } < ocrTriggerLabeledCount()
        if (!ocrFallbackEnabled() || !needsOcr) {
            val map = FusionEngine.fromAccessibility(primary, w, h)
            cachedMap = map; cachedVersion = service.contentVersion
            return@withContext Pair(map, false)
        }

        val bitmap: Bitmap? = service.takeScreenshotBitmap()
        if (bitmap == null) {
            // Screenshot denied — FLAG_SECURE / banking / OEM block. Report honestly.
            val map = FusionEngine.fromAccessibility(primary, w, h)
            cachedMap = map; cachedVersion = service.contentVersion
            return@withContext Pair(map, true)
        }
        return@withContext try {
            val readings = OcrEngine.read(bitmap, appContext)
            val fused = FusionEngine.fuse(primary, readings, w, h)
            cachedMap = fused; cachedVersion = service.contentVersion
            Pair(fused, false)
        } finally {
            bitmap.recycle() // processed in memory only — deleted immediately
        }
    }

    /**
     * Force an eye-read even if Method 1 found things (READ_SCREEN on a photo).
     * If the screenshot is denied we report a protected screen.
     */
    suspend fun readWithEyes(): Pair<ScreenMap?, Boolean> = readFused(forceOcr = true)

    fun invalidate() {
        cachedMap = null
        cachedVersion = -1
    }

    /**
     * Fuzzy Egyptian search over a ScreenMap. Returns the best match and its
     * score (0..100). Interactive items win ties — a tap must land on something
     * tappable when possible.
     */
    fun find(map: ScreenMap, query: String): MatchResult? {
        if (query.isBlank()) return null
        var best: MatchResult? = null
        var bestScore = -1
        for (item in map.items) {
            if (item.label.isBlank()) continue
            var score = ArabicText.matchScore(query, item.label)
            if (score <= 0) continue
            // Small nudge: prefer tappable elements at equal text score.
            val adjusted = score + if (item.isClickable || item.isEditable) 1 else 0
            if (adjusted > bestScore) {
                bestScore = adjusted
                best = MatchResult(item, score)
            }
        }
        return best
    }

    /** Top visible labels, top-to-bottom — for "مش شايف كذا… شايف: كذا وكذا". */
    fun suggestVisible(map: ScreenMap, count: Int = 3): List<String> =
        map.items
            .filter { it.label.isNotBlank() }
            .sortedWith(compareBy<ScreenItem>({ it.bounds.top }, { it.bounds.left }))
            .map { it.label }
            .distinct()
            .take(count)
}
