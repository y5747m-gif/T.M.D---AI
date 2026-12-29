package ai.asu.octopus.service

import android.accessibilityservice.AccessibilityService
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.annotation.RequiresApi
import ai.asu.octopus.screen.Bounds
import ai.asu.octopus.screen.ItemSource
import ai.asu.octopus.screen.ItemType
import ai.asu.octopus.screen.ScreenItem
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.Executors

/**
 * Method 1 — INSIDE READING.
 * Reads the active window UI tree (text, contentDescription, hintText,
 * className, boundsInScreen, clickable/editable/scrollable states,
 * viewIdResourceName, packageName), performs gestures and typing,
 * and takes screenshots (Android 11+) for Method 2 fallback.
 *
 * Data never leaves the device. Events are debounced before the cache
 * version bumps, so we never re-read 100×/second.
 */
class AsuAccessibilityService : AccessibilityService() {

    @Volatile var contentVersion: Long = 0
        private set

    private var lastEventMs = 0L
    private val screenshotExecutor = Executors.newSingleThreadExecutor()

    override fun onServiceConnected() {
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val now = System.currentTimeMillis()
        if (now - lastEventMs < 250) return // debounce: cache stays valid between bursts
        lastEventMs = now
        contentVersion++
    }

    override fun onInterrupt() { /* nothing to interrupt */ }

    override fun onDestroy() {
        if (instance === this) instance = null
        screenshotExecutor.shutdownNow()
        super.onDestroy()
    }

    // ------------------------------------------------------------------
    // Method 1: read the UI tree
    // ------------------------------------------------------------------

    fun readScreenTree(): List<ScreenItem> {
        val root = rootInActiveWindow ?: windows.firstOrNull()?.root ?: return emptyList()
        val metrics = resources.displayMetrics
        val screen = Bounds(0, 0, metrics.widthPixels, metrics.heightPixels)
        val out = ArrayList<ScreenItem>()
        val pkg = root.packageName?.toString()
        try {
            traverse(root, out, screen, pkg, depth = 0)
        } catch (_: Exception) {
            // Never crash on a weird/protected window — return what we have.
        }
        return out
    }

    private fun traverse(
        node: AccessibilityNodeInfo,
        out: MutableList<ScreenItem>,
        screen: Bounds,
        pkg: String?,
        depth: Int
    ) {
        if (out.size >= 400 || depth > 40) return
        try {
            val rect = Rect()
            node.getBoundsInScreen(rect)
            val bounds = Bounds.of(rect)
            val visibleOnScreen = node.isVisibleToUser &&
                bounds.width > 0 && bounds.height > 0 &&
                bounds.overlapRatio(screen) > 0.3f

            if (visibleOnScreen) {
                val cn = node.className?.toString() ?: ""
                val type = classify(cn, node)
                val coversWholeScreen = bounds.width >= screen.width * 0.98 &&
                    bounds.height >= screen.height * 0.98
                val interesting = node.isClickable || node.isEditable || node.isScrollable ||
                    type != ItemType.OTHER || node.text.isNullOrBlank().not() ||
                    !node.contentDescription.isNullOrBlank() || !node.hintText.isNullOrBlank()
                if (interesting && !(coversWholeScreen && !node.isScrollable)) {
                    val label = firstNonBlank(
                        node.text?.toString(),
                        node.contentDescription?.toString(),
                        node.hintText?.toString()
                    )
                    out.add(
                        ScreenItem(
                            label = label,
                            bounds = bounds,
                            type = type,
                            source = ItemSource.ACCESSIBILITY,
                            confidence = when {
                                label.isNotBlank() && (node.isClickable || node.isEditable) -> 96
                                label.isNotBlank() -> 90
                                node.isClickable || node.isEditable -> 70
                                else -> 65
                            },
                            isClickable = node.isClickable,
                            isEditable = node.isEditable,
                            isScrollable = node.isScrollable,
                            isEnabled = node.isEnabled,
                            isVisible = true,
                            isChecked = node.isChecked,
                            className = cn.ifBlank { null },
                            viewId = node.viewIdResourceName,
                            packageName = pkg
                        )
                    )
                }
            }
            for (i in 0 until node.childCount) {
                val child = node.getChild(i) ?: continue
                traverse(child, out, screen, pkg, depth + 1)
                child.recycle()
            }
        } catch (_: Exception) {
            // recycled node raced with the app — skip silently
        }
    }

    private fun classify(cn: String, node: AccessibilityNodeInfo): ItemType = when {
        cn.contains("EditText") || node.isEditable -> ItemType.INPUT
        cn.contains("Button") || cn.contains("ImageButton") ||
            cn.contains("CheckBox") || cn.contains("Switch") || cn.contains("Toggle") -> ItemType.BUTTON
        cn.contains("ImageView") || cn.contains("ImageButton") -> ItemType.ICON
        node.isScrollable || cn.contains("ScrollView") || cn.contains("RecyclerView") ||
            cn.contains("ListView") || cn.contains("GridView") || cn.contains("ViewPager") -> ItemType.SCROLLABLE
        cn.contains("TextView") || cn.contains("Text") -> ItemType.TEXT
        node.isClickable -> ItemType.BUTTON
        else -> ItemType.OTHER
    }

    private fun firstNonBlank(vararg values: String?): String =
        values.firstOrNull { !it.isNullOrBlank() }?.trim() ?: ""

    // ------------------------------------------------------------------
    // Typing: ACTION_SET_TEXT, fallback clipboard paste
    // ------------------------------------------------------------------

    fun typeIntoFocused(text: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val target = findEditable(root, focusedOnly = true) ?: findEditable(root, focusedOnly = false)
        target ?: run { root.recycle(); return false }
        return setTextOnNode(target, text).also { target.recycle(); root.recycle() }
    }

    private fun setTextOnNode(node: AccessibilityNodeInfo, text: String): Boolean {
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        if (node.isEditable && node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true
        // Fallback: clipboard + paste
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText("asu", text))
        return node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
    }

    private fun findEditable(node: AccessibilityNodeInfo, focusedOnly: Boolean): AccessibilityNodeInfo? {
        if (node.isEditable && node.isEnabled && (!focusedOnly || node.isFocused)) return node
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val found = findEditable(child, focusedOnly)
            if (found != null) {
                if (found !== child) child.recycle()
                return found
            }
            child.recycle()
        }
        return null
    }

    /** Bounds of the largest scrollable area on screen (for gestures), or null. */
    fun largestScrollableBounds(): Bounds? {
        val root = rootInActiveWindow ?: return null
        var best: Bounds? = null
        var bestArea = 0
        fun walk(n: AccessibilityNodeInfo, depth: Int) {
            if (depth > 30) return
            try {
                if (n.isScrollable && n.isVisibleToUser) {
                    val r = Rect(); n.getBoundsInScreen(r)
                    val b = Bounds.of(r)
                    if (b.area > bestArea) { bestArea = b.area; best = b }
                }
                for (i in 0 until n.childCount) {
                    val c = n.getChild(i) ?: continue
                    walk(c, depth + 1); c.recycle()
                }
            } catch (_: Exception) {}
        }
        try { walk(root, 0) } catch (_: Exception) {}
        root.recycle()
        return best
    }

    /**
     * Scroll via the node's own ACTION_SCROLL_* — precise in lists/WebViews.
     * Returns false when no scrollable node exists so the caller can fall
     * back to a swipe gesture (games/custom-drawn UI).
     */
    fun scrollByAction(direction: ai.asu.octopus.arabic.ScrollDirection): Boolean {
        val root = rootInActiveWindow ?: return false
        val target = findScrollableNode(root) ?: run { root.recycle(); return false }
        val action = when (direction) {
            ai.asu.octopus.arabic.ScrollDirection.DOWN -> AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
            ai.asu.octopus.arabic.ScrollDirection.UP -> AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            ai.asu.octopus.arabic.ScrollDirection.LEFT -> AccessibilityNodeInfo.ACTION_SCROLL_LEFT
            ai.asu.octopus.arabic.ScrollDirection.RIGHT -> AccessibilityNodeInfo.ACTION_SCROLL_RIGHT
        }
        val ok = try { target.performAction(action) } catch (_: Exception) { false }
        target.recycle()
        if (target !== root) root.recycle()
        return ok
    }

    private fun findScrollableNode(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (node.isScrollable && node.isEnabled) return node
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            val found = findScrollableNode(child)
            if (found != null) {
                if (found !== child) child.recycle()
                return found
            }
            child.recycle()
        }
        return null
    }

    fun performGlobal(action: Int): Boolean =
        try { performGlobalAction(action) } catch (_: Exception) { false }

    // ------------------------------------------------------------------
    // Method 2 capture: screenshot (API 30+) → MediaProjection fallback
    // ------------------------------------------------------------------

    suspend fun takeScreenshotBitmap(): Bitmap? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            takeAccessibilityScreenshot()?.let { return it }
        }
        // Older Android, or screenshot unallowed by OEM/secure window:
        // fall back to MediaProjection (consent screen appears once per session).
        return ProjectionCapture.capture(this)
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private suspend fun takeAccessibilityScreenshot(): Bitmap? {
        val deferred = CompletableDeferred<Bitmap?>()
        try {
            takeScreenshot(
                android.view.Display.DEFAULT_DISPLAY,
                screenshotExecutor,
                object : ScreenshotCallback {
                    override fun onSuccess(screenshot: android.hardware.HardwareBuffer) {
                        try {
                            val wrapped = Bitmap.wrapHardwareBuffer(screenshot, null)
                            // Hardware buffers can't be fed to OCR directly — copy to ARGB.
                            val copy = wrapped?.copy(Bitmap.Config.ARGB_8888, false)
                            if (!deferred.isCompleted) deferred.complete(copy)
                        } catch (_: Exception) {
                            if (!deferred.isCompleted) deferred.complete(null)
                        } finally {
                            screenshot.close()
                        }
                    }
                    override fun onFailure(errorCode: Int) {
                        // e.g. secure/FLAG_SECURE window or OEM-blocked — caller reports honestly
                        if (!deferred.isCompleted) deferred.complete(null)
                    }
                }
            )
        } catch (_: Exception) {
            return null
        }
        return withTimeoutOrNull(8_000) { deferred.await() }
    }

    companion object {
        @Volatile var instance: AsuAccessibilityService? = null
            private set

        val isConnected: Boolean get() = instance != null
    }
}
