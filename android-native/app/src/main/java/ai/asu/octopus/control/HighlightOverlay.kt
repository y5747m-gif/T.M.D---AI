package ai.asu.octopus.control

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.view.View
import android.view.WindowManager
import ai.asu.octopus.screen.Bounds

/**
 * Draws a glowing circle around the target element for ~450ms before tapping,
 * so the user can see exactly what Aso is about to press ("فين" uses it too).
 */
object HighlightOverlay {

    private var view: HighlightView? = null
    private var windowManager: WindowManager? = null

    fun show(context: Context, bounds: Bounds) {
        hide()
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val v = HighlightView(context, bounds)
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        )
        try {
            wm.addView(v, params)
            view = v
            windowManager = wm
        } catch (_: Exception) { /* overlay permission missing — tap still works */ }
    }

    fun hide() {
        try { view?.let { windowManager?.removeView(it) } } catch (_: Exception) {}
        view = null
        windowManager = null
    }

    private class HighlightView(context: Context, private val bounds: Bounds) : View(context) {
        private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 6f
            color = Color.parseColor("#19F0C3")
            setShadowLayer(24f, 0f, 0f, Color.parseColor("#19F0C3"))
        }
        private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.parseColor("#3319F0C3")
        }
        private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.WHITE
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val pad = 14f
            val rect = RectF(
                bounds.left - pad, bounds.top - pad,
                bounds.right + pad, bounds.bottom + pad
            )
            canvas.drawRoundRect(rect, 36f, 36f, fillPaint)
            canvas.drawRoundRect(rect, 36f, 36f, ringPaint)
            val cx = (bounds.left + bounds.right) / 2f
            val cy = (bounds.top + bounds.bottom) / 2f
            canvas.drawCircle(cx, cy, 8f, dotPaint)
            canvas.drawCircle(cx, cy, 26f, ringPaint)
        }
    }
}
