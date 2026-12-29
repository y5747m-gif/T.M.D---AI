package ai.asu.octopus.screen

/** Where a ScreenMap item was read from. */
enum class ItemSource { ACCESSIBILITY, OCR, MERGED }

/** What kind of screen element this is. */
enum class ItemType { BUTTON, INPUT, TEXT, ICON, SCROLLABLE, OTHER }

data class Bounds(
    val left: Int,
    val top: Int,
    val right: Int,
    val bottom: Int
) {
    val width: Int get() = (right - left).coerceAtLeast(0)
    val height: Int get() = (bottom - top).coerceAtLeast(0)
    val centerX: Float get() = (left + right) / 2f
    val centerY: Float get() = (top + bottom) / 2f
    val area: Int get() = width * height

    /** Overlap ratio (intersection over smaller area) — used by the fusion engine. 0..1 */
    fun overlapRatio(other: Bounds): Float {
        val l = maxOf(left, other.left)
        val t = maxOf(top, other.top)
        val r = minOf(right, other.right)
        val b = minOf(bottom, other.bottom)
        if (r <= l || b <= t) return 0f
        val inter = (r - l) * (b - t)
        val smaller = minOf(area, other.area)
        if (smaller <= 0) return 0f
        return inter.toFloat() / smaller.toFloat()
    }

    /** True when this bounds fully contains [other]. */
    fun contains(other: Bounds): Boolean =
        other.left >= left && other.top >= top && other.right <= right && other.bottom <= bottom

    companion object {
        fun of(androidRect: android.graphics.Rect): Bounds =
            Bounds(androidRect.left, androidRect.top, androidRect.right, androidRect.bottom)
    }
}

/**
 * One unified element of the fused ScreenMap — the single source of truth
 * the executor searches. Every reading (accessibility tree or OCR/eye)
 * is normalized into this shape.
 */
data class ScreenItem(
    /** Text the user would say: text / contentDescription / hintText, or OCR text. */
    val label: String,
    val bounds: Bounds,
    val type: ItemType,
    val source: ItemSource,
    /** 0..100 */
    val confidence: Int,
    val isClickable: Boolean = false,
    val isEditable: Boolean = false,
    val isScrollable: Boolean = false,
    val isEnabled: Boolean = true,
    val isVisible: Boolean = true,
    /** Toggle/switch state when the node exposes it — used to verify taps on switches. */
    val isChecked: Boolean = false,
    val className: String? = null,
    val viewId: String? = null,
    /** Set when this item came from an accessibility node (bounds trusted over OCR). */
    val packageName: String? = null
) {
    val centerX: Float get() = bounds.centerX
    val centerY: Float get() = bounds.centerY
}

/** An OCR-only raw reading before fusion. */
data class OcrReading(
    val label: String,
    val bounds: Bounds,
    val type: ItemType = ItemType.TEXT,
    /** 0..100 */
    val confidence: Int
)

/** A whole fused reading of one screen, plus provenance. */
data class ScreenMap(
    val items: List<ScreenItem>,
    val packageName: String? = null,
    val readAtMs: Long = System.currentTimeMillis(),
    /** True when Method 2 (eye/OCR) was used to build this map. */
    val usedOcr: Boolean = false,
    /** Screen was protected (FLAG_SECURE / screenshot denied) — say so honestly. */
    val isProtected: Boolean = false
) {
    val labeledCount: Int get() = items.count { it.label.isNotBlank() }
    val interactiveCount: Int get() = items.count { it.isClickable || it.isEditable || it.type == ItemType.INPUT }

    /** Compact signature used to verify a screen actually changed after an action. */
    fun signature(): String {
        val sb = StringBuilder(packageName ?: "?")
        items.take(24).sortedWith(compareBy<ScreenItem>({ it.bounds.top }, { it.bounds.left })).forEach {
            sb.append('|').append(it.label.take(24)).append('@')
                .append(it.bounds.left / 8).append(',').append(it.bounds.top / 8)
                .append(if (it.isChecked) '#' else '.')
        }
        return sb.toString()
    }
}
