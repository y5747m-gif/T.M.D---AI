package ai.asu.octopus.control

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.view.View
import android.view.WindowManager
import ai.asu.octopus.screen.Bounds
import kotlin.math.cos
import kotlin.math.sin

/**
 * Shows the target before Aso presses it: a glowing ring around the element
 * plus a **mini octopus** sitting at its center that visibly *presses* down
 * (squash animation synced to the ~480ms pre-tap window) right before the
 * real gesture fires. "فين" (find) uses the same overlay without pressing.
 */
object HighlightOverlay {

    private var view: TouchOctopusView? = null
    private var windowManager: WindowManager? = null

    fun show(context: Context, bounds: Bounds) {
        hide()
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val v = TouchOctopusView(context, bounds)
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

    private class TouchOctopusView(context: Context, private val bounds: Bounds) : View(context) {
        private val startMs = System.currentTimeMillis()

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
        private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.parseColor("#E60A2230")
        }
        private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 3f
            color = Color.parseColor("#19F0C3")
        }
        private val armPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 6f
            strokeCap = Paint.Cap.ROUND
            color = Color.parseColor("#2BE8D6")
        }
        private val eyePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.parseColor("#19F0C3")
        }
        private val starPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = Color.parseColor("#FFC857")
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

            // Press cycle synced to the executor's ~480ms pre-tap window:
            // idle hover, then squash down (the press), then release.
            val elapsed = (System.currentTimeMillis() - startMs) % 480L
            val t = elapsed / 480f
            val press = when {
                t < 0.55f -> 0f
                t < 0.8f -> (t - 0.55f) / 0.25f
                else -> 1f - (t - 0.8f) / 0.2f
            }.coerceIn(0f, 1f)
            drawMiniOctopus(canvas, cx, cy - 6f + press * 12f, press)

            // keep animating while visible (executor hides us right after the press)
            postInvalidateDelayed(16)
        }

        /** A small octopus: dome head, four curling arms, eyes, gold star. */
        private fun drawMiniOctopus(canvas: Canvas, cx: Float, cy: Float, press: Float) {
            val r = 30f
            val squashY = 1f - press * 0.18f
            val stretchX = 1f + press * 0.10f

            // arms first (behind the body), curling down-out like little legs
            val armAngles = listOf(-55.0, -20.0, 20.0, 55.0) // degrees from vertical-down-ish spread
            for (deg in armAngles) {
                val rad = Math.toRadians(deg + 90.0) // 90° = pointing down
                val dirX = cos(rad).toFloat(); val dirY = sin(rad).toFloat()
                val tanX = -dirY; val tanY = dirX
                val sx = cx + dirX * r * 0.75f
                val sy = cy + dirY * r * 0.55f
                val mx = cx + dirX * r * 1.35f + tanX * r * 0.35f
                val my = cy + dirY * r * 1.15f + tanY * r * 0.35f
                val ex = cx + dirX * r * 1.05f - tanX * r * 0.15f
                val ey = cy + dirY * r * 1.30f - tanY * r * 0.15f
                val path = Path().apply {
                    moveTo(sx, sy)
                    quadTo(mx, my, ex, ey)
                }
                canvas.drawPath(path, armPaint)
            }

            // head dome (squashes as it presses)
            val head = Path().apply {
                addArc(
                    RectF(cx - r * stretchX, cy - r * squashY, cx + r * stretchX, cy + r * squashY),
                    180f, 180f
                )
                close()
            }
            canvas.drawPath(head, bodyPaint)
            canvas.drawPath(head, rimPaint)

            // eyes
            canvas.drawCircle(cx - r * 0.34f, cy - r * 0.18f, r * 0.11f, eyePaint)
            canvas.drawCircle(cx + r * 0.34f, cy - r * 0.18f, r * 0.11f, eyePaint)

            // gold star on the head
            val starR = r * 0.34f
            val star = Path()
            for (i in 0 until 16) {
                val a = (Math.PI / 2.0) * i / 8.0 - Math.PI / 2.0 + Math.PI / 8.0
                val rr = if (i % 2 == 0) starR else starR * 0.38f
                val x = cx + (cos(a) * rr).toFloat()
                val y = cy - r * 0.48f + (sin(a) * rr).toFloat()
                if (i == 0) star.moveTo(x, y) else star.lineTo(x, y)
            }
            star.close()
            canvas.drawPath(star, starPaint)
        }
    }
}
