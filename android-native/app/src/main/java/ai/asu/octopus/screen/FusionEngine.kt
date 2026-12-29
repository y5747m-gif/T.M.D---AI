package ai.asu.octopus.screen

import ai.asu.octopus.arabic.ArabicText

/**
 * FUSION ENGINE — merges Method 1 (Accessibility) and Method 2 (OCR/eye)
 * into one unified ScreenMap.
 *
 * Rules:
 * 1. Same element (labels match OR bounds overlap > 60%) → one item,
 *    source=MERGED, confidence=100, Accessibility bounds win (exact tap point).
 * 2. Accessibility clickable with NO label + OCR text inside its bounds →
 *    attach OCR text as label (very important for icon buttons).
 * 3. OCR-only items keep OCR confidence.
 * 4. Drop duplicates, invisible, off-screen items.
 * 5. Sort by confidence descending.
 */
object FusionEngine {

    fun fuse(
        accessibility: List<ScreenItem>,
        ocr: List<OcrReading>,
        screenWidth: Int,
        screenHeight: Int
    ): ScreenMap {
        val screen = Bounds(0, 0, screenWidth, screenHeight)
        val onScreen = { b: Bounds ->
            b.width > 0 && b.height > 0 && b.overlapRatio(screen) > 0.25f &&
                b.left < screenWidth && b.top < screenHeight && b.right > 0 && b.bottom > 0
        }

        val merged = ArrayList<ScreenItem>()
        val consumedOcr = BooleanArray(ocr.size)

        for (a11y in accessibility) {
            if (!a11y.isVisible || !onScreen(a11y.bounds)) continue

            // Find best matching OCR reading: label match or overlap > 60%
            var bestIdx = -1
            var bestIsLabelMatch = false
            var bestOverlap = 0f
            for ((i, o) in ocr.withIndex()) {
                if (consumedOcr[i]) continue
                val overlap = a11y.bounds.overlapRatio(o.bounds)
                val labelMatch = a11y.label.isNotBlank() && o.label.isNotBlank() &&
                    ArabicText.matchScore(a11y.label, o.label) >= 85
                if (labelMatch && !bestIsLabelMatch) {
                    bestIdx = i; bestIsLabelMatch = true; bestOverlap = overlap
                } else if (!bestIsLabelMatch && overlap > bestOverlap) {
                    bestIdx = i; bestOverlap = overlap
                }
            }

            val chosen = if (bestIdx >= 0 && (bestIsLabelMatch || bestOverlap > 0.6f)) bestIdx else -1
            if (chosen >= 0) {
                consumedOcr[chosen] = true
                val o = ocr[chosen]
                merged.add(
                    a11y.copy(
                        // Rule 2: unlabeled a11y button gets the OCR text as its label
                        label = if (a11y.label.isBlank()) o.label else a11y.label,
                        source = ItemSource.MERGED,
                        confidence = 100,
                        type = if (a11y.type == ItemType.OTHER) o.type else a11y.type
                    )
                )
            } else {
                merged.add(a11y)
            }
        }

        // Rule 3: OCR-only leftovers
        for ((i, o) in ocr.withIndex()) {
            if (consumedOcr[i]) continue
            if (!onScreen(o.bounds)) continue
            // Skip OCR items already (near-)fully inside a merged item with a label
            val insideLabeled = merged.any {
                it.label.isNotBlank() && it.bounds.contains(o.bounds) && it.bounds.overlapRatio(o.bounds) > 0.6f
            }
            if (insideLabeled) continue
            merged.add(
                ScreenItem(
                    label = o.label,
                    bounds = o.bounds,
                    type = o.type,
                    source = ItemSource.OCR,
                    confidence = o.confidence,
                    isClickable = o.type == ItemType.ICON,
                    className = "OCR"
                )
            )
        }

        // Rule 4+5: dedupe near-identical items, sort by confidence desc.
        val deduped = merged
            .sortedByDescending { it.confidence }
            .filter { item -> merged.none { other ->
                other !== item && other.label.isNotBlank() &&
                    other.label == item.label && other.bounds.overlapRatio(item.bounds) > 0.85f &&
                    other.confidence >= item.confidence
            } }

        return ScreenMap(
            items = deduped,
            packageName = accessibility.firstOrNull()?.packageName,
            usedOcr = true
        )
    }

    /** Method-1-only map (no fusion needed). Applies same cleanup. */
    fun fromAccessibility(accessibility: List<ScreenItem>, screenWidth: Int, screenHeight: Int): ScreenMap {
        val screen = Bounds(0, 0, screenWidth, screenHeight)
        val items = accessibility
            .filter { it.isVisible && it.bounds.width > 0 && it.bounds.height > 0 && it.bounds.overlapRatio(screen) > 0.25f }
            .sortedByDescending { it.confidence }
        return ScreenMap(
            items = items,
            packageName = accessibility.firstOrNull()?.packageName,
            usedOcr = false
        )
    }
}
