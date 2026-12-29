package ai.asu.octopus.bubble

import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import ai.asu.octopus.AsuHolder
import ai.asu.octopus.MainActivity
import ai.asu.octopus.control.AsuPhase
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * The floating octopus bubble.
 * - Small dark semi-transparent circle docked to the screen edge, draggable,
 *   snaps to the edge, collapses to half after a few idle seconds.
 * - Gold Aso star in the center; four arms glow per active tool:
 *     top-right = listening · right-bottom = reading · bottom-left = acting · top-left = speaking
 * - Tap = start/stop listening. Long-press = open the Aso panel.
 * - Only the bubble itself receives touches (FLAG_NOT_FOCUSABLE window sized
 *   to the bubble) — the app underneath is never blocked.
 */
class BubbleService : Service() {

    private var windowManager: WindowManager? = null
    private var bubbleView: OctopusBubbleView? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        windowManager = wm
        val controller = AsuHolder.controller
        val view = OctopusBubbleView(this)
        val base = (62 * resources.displayMetrics.density * controller.settings.bubbleScale.value).toInt()
        val params = WindowManager.LayoutParams(
            base, base,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = resources.displayMetrics.widthPixels - base - 12
            y = (resources.displayMetrics.heightPixels * 0.38f).toInt()
        }
        view.layoutParams = params
        view.onTap = { controller.onBubbleTap() }
        view.onFlingUp = {
            if (controller.state.value.sessionActive) controller.stopAll() else controller.readScreenNow()
        }
        view.onLongPress = { openPanel() }
        view.onPositionChanged = { nx, ny -> params.x = nx; params.y = ny; wm.updateViewLayout(view, params) }
        view.onSizeChanged = { size ->
            params.width = size; params.height = size
            try { wm.updateViewLayout(view, params) } catch (_: Exception) {}
        }
        try {
            wm.addView(view, params)
            bubbleView = view
        } catch (_: Exception) {
            stopSelf()
            return
        }
        scope.launch {
            controller.state.collectLatest { state ->
                view.phase = state.phase
                view.invalidate()
            }
        }
        scope.launch {
            controller.settings.bubbleScale.collectLatest { scale ->
                val size = (62 * resources.displayMetrics.density * scale).toInt()
                view.onSizeChanged?.invoke(size)
            }
        }
    }

    private fun openPanel() {
        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        try { startActivity(intent) } catch (_: Exception) {}
    }

    override fun onDestroy() {
        markRunning(false)
        scope.cancel()
        bubbleView?.let { v -> try { windowManager?.removeView(v) } catch (_: Exception) {} }
        bubbleView = null
        windowManager = null
        super.onDestroy()
    }

    companion object {
        @Volatile var isRunning: Boolean = false
            private set

        fun start(context: Context) {
            try { context.startService(Intent(context, BubbleService::class.java)) } catch (_: Exception) {}
        }

        fun stop(context: Context) {
            try { context.stopService(Intent(context, BubbleService::class.java)) } catch (_: Exception) {}
        }

        internal fun markRunning(v: Boolean) { isRunning = v }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        BubbleService.markRunning(true)
        return START_NOT_STICKY
    }

}

/**
 * Octopus drawing + touch handling. Arms are drawn as curling strokes
 * around the body; the active arm glows with its tool color and pulses.
 */
class OctopusBubbleView(context: Context) : View(context) {

    var phase: AsuPhase = AsuPhase.READY
        set(value) { field = value; invalidate() }

    var onTap: (() -> Unit)? = null
    var onFlingUp: (() -> Unit)? = null
    var onLongPress: (() -> Unit)? = null
    var onPositionChanged: ((Int, Int) -> Unit)? = null
    var onSizeChanged: ((Int) -> Unit)? = null

    private val handler = Handler(Looper.getMainLooper())
    private var downRawX = 0f
    private var downRawY = 0f
    private var startX = 0
    private var startY = 0
    private var moved = false
    private var longPressed = false
    private var collapsed = false
    private var downTimeMs = 0L

    private val collapseRunnable = Runnable {
        val lp = layoutParams as? WindowManager.LayoutParams ?: return@Runnable
        val screenW = context.resources.displayMetrics.widthPixels
        val half = width / 2
        val newX = if (lp.x + width / 2 < screenW / 2) -half + 8 else screenW - half - 8
        collapsed = true
        onPositionChanged?.invoke(newX, lp.y)
    }

    private val longPressRunnable = Runnable {
        longPressed = true
        onLongPress?.invoke()
    }

    private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#D90A2230") // dark semi-transparent
        style = Paint.Style.FILL
    }
    private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#19F0C3")
        style = Paint.Style.STROKE
        strokeWidth = 2.5f
    }
    private val starPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#FFC857")
        style = Paint.Style.FILL
    }
    private val eyePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#19F0C3")
        style = Paint.Style.FILL
    }
    private val armPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 7f
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }

    init {
        // A little life: gentle breathing pulse of the active arm.
        post(object : Runnable {
            override fun run() {
                if (phase != AsuPhase.READY) {
                    invalidate()
                    postDelayed(this, 140)
                }
            }
        })
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val lp = layoutParams as? WindowManager.LayoutParams ?: return super.onTouchEvent(event)
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downTimeMs = event.eventTime
                haptic()
                downRawX = event.rawX; downRawY = event.rawY
                startX = lp.x; startY = lp.y
                moved = false; longPressed = false
                handler.removeCallbacks(collapseRunnable)
                if (collapsed) {
                    collapsed = false
                    val screenW = context.resources.displayMetrics.widthPixels
                    val expandedX = if (lp.x < 0) 8 else screenW - width - 8
                    onPositionChanged?.invoke(expandedX, lp.y)
                }
                handler.postDelayed(longPressRunnable, 520)
                performClick()
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = (event.rawX - downRawX).toInt()
                val dy = (event.rawY - downRawY).toInt()
                if (abs(dx) > 10 || abs(dy) > 10) {
                    moved = true
                    handler.removeCallbacks(longPressRunnable)
                }
                val screenW = context.resources.displayMetrics.widthPixels
                val screenH = context.resources.displayMetrics.heightPixels
                val nx = (startX + dx).coerceIn(-width / 2, screenW - width / 2)
                val ny = (startY + dy).coerceIn(0, screenH - height)
                onPositionChanged?.invoke(nx, ny)
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                handler.removeCallbacks(longPressRunnable)
                // Quick upward flick: read the screen aloud (or stop when busy)
                val flingUp = moved && !longPressed &&
                    event.eventTime - downTimeMs < 320 &&
                    (downRawY - event.rawY) > 70 &&
                    abs(downRawY - event.rawY) > abs(downRawX - event.rawX)
                if (flingUp) {
                    onFlingUp?.invoke()
                } else {
                    if (!moved && !longPressed) {
                        onTap?.invoke()
                    }
                    if (moved) snapToEdge()
                }
                handler.postDelayed(collapseRunnable, 4_000)
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    private fun haptic() {
        try {
            val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
            vibrator.vibrate(VibrationEffect.createOneShot(18, VibrationEffect.DEFAULT_AMPLITUDE))
        } catch (_: Exception) {}
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    private fun snapToEdge() {
        val lp = layoutParams as? WindowManager.LayoutParams ?: return
        val screenW = context.resources.displayMetrics.widthPixels
        val nx = if (lp.x + width / 2 < screenW / 2) 0 else screenW - width
        onPositionChanged?.invoke(nx, lp.y)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val r = minOf(width, height) * 0.30f
        val t = System.currentTimeMillis()

        // ---- arms (behind body) ----
        // angles: 45° listening · 135° reading · 225° acting · 315° speaking (canvas coords, y down)
        drawArm(canvas, cx, cy, r, -45.0, phase == AsuPhase.LISTENING, Color.parseColor("#19F0C3"), t)
        drawArm(canvas, cx, cy, r, 225.0, phase == AsuPhase.ACTING, Color.parseColor("#FFC857"), t)
        drawArm(canvas, cx, cy, r, 45.0, phase == AsuPhase.READING, Color.parseColor("#7CFFB2"), t)
        drawArm(canvas, cx, cy, r, 135.0, phase == AsuPhase.SPEAKING, Color.parseColor("#B8FFF0"), t)

        // ---- body ----
        canvas.drawCircle(cx, cy, r, bodyPaint)
        canvas.drawCircle(cx, cy, r, rimPaint)

        // ---- eyes ----
        val eyeDx = r * 0.34f
        val eyeY = cy - r * 0.30f
        val eyeR = r * 0.11f
        canvas.drawCircle(cx - eyeDx, eyeY, eyeR, eyePaint)
        canvas.drawCircle(cx + eyeDx, eyeY, eyeR, eyePaint)

        // ---- golden Aso star ----
        val starR = r * 0.42f
        val starCy = cy + r * 0.18f
        canvas.drawPath(starPath(cx, starCy, starR), starPaint)

        if (phase != AsuPhase.READY) postInvalidateDelayed(140)
    }

    private fun drawArm(
        canvas: Canvas, cx: Float, cy: Float, r: Float,
        angleDeg: Double, active: Boolean, color: Int, nowMs: Long
    ) {
        val rad = Math.toRadians(angleDeg)
        val dirX = cos(rad).toFloat(); val dirY = sin(rad).toFloat()
        // tangent for the curl direction
        val tanX = -dirY; val tanY = dirX

        val startX = cx + dirX * r * 0.82f
        val startY = cy + dirY * r * 0.82f
        val midX = cx + dirX * r * 1.35f + tanX * r * 0.30f
        val midY = cy + dirY * r * 1.35f + tanY * r * 0.30f
        val endX = cx + dirX * r * 1.15f - tanX * r * 0.18f
        val endY = cy + dirY * r * 1.15f - tanY * r * 0.18f

        val path = Path().apply {
            moveTo(startX, startY)
            quadTo(midX, midY, endX, endY)
            quadTo(endX + tanX * r * 0.22f, endY + tanY * r * 0.22f, endX - dirX * r * 0.10f, endY - dirY * r * 0.10f)
        }
        armPaint.color = if (active) color else Color.parseColor("#0E5B53")
        armPaint.strokeWidth = if (active) 9f else 6.5f
        if (active) {
            val pulse = 0.75f + 0.25f * sin(nowMs / 220.0).toFloat()
            armPaint.alpha = (255 * pulse).toInt()
            armPaint.setShadowLayer(18f, 0f, 0f, color)
        } else {
            armPaint.alpha = 255
            armPaint.clearShadowLayer()
        }
        canvas.drawPath(path, armPaint)
        armPaint.clearShadowLayer()
        armPaint.alpha = 255
    }

    private fun starPath(cx: Float, cy: Float, r: Float): Path {
        // 4-point sparkle star (the Aso star)
        val p = Path()
        val pts = 8
        for (i in 0 until pts * 2) {
            val angle = (Math.PI / 2.0) * i / pts - Math.PI / 2.0 + Math.PI / 8.0
            val radius = if (i % 2 == 0) r else r * 0.38f
            val x = cx + (cos(angle) * radius).toFloat()
            val y = cy + (sin(angle) * radius).toFloat()
            if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
        }
        p.close()
        return p
    }
}
