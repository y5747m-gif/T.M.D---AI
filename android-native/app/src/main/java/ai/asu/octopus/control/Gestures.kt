package ai.asu.octopus.control

import android.accessibilityservice.GestureDescription
import android.graphics.Path
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/**
 * All taps/swipes go through AccessibilityService.dispatchGesture.
 * Every gesture is awaited so the executor can verify the screen changed.
 */
object Gestures {

    suspend fun tap(service: ai.asu.octopus.service.AsuAccessibilityService, x: Float, y: Float): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 90))
            .build()
        return dispatch(service, gesture)
    }

    suspend fun longPress(service: ai.asu.octopus.service.AsuAccessibilityService, x: Float, y: Float): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 650))
            .build()
        return dispatch(service, gesture)
    }

    suspend fun doubleTap(service: ai.asu.octopus.service.AsuAccessibilityService, x: Float, y: Float): Boolean {
        if (!tap(service, x, y)) return false
        kotlinx.coroutines.delay(130)
        return tap(service, x, y)
    }

    /** Swipe from (x1,y1) to (x2,y2) over ~300ms — feels like a finger scroll. */
    suspend fun swipe(
        service: ai.asu.octopus.service.AsuAccessibilityService,
        x1: Float, y1: Float, x2: Float, y2: Float
    ): Boolean {
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 320))
            .build()
        return dispatch(service, gesture)
    }

    /** Vertical scroll gesture centered on [cx],[cy]. Positive distance = content moves up (scroll down). */
    suspend fun scrollVertical(
        service: ai.asu.octopus.service.AsuAccessibilityService,
        cx: Float, cy: Float, distancePx: Float
    ): Boolean = swipe(service, cx, cy, cx, cy - distancePx)

    suspend fun scrollHorizontal(
        service: ai.asu.octopus.service.AsuAccessibilityService,
        cx: Float, cy: Float, distancePx: Float
    ): Boolean = swipe(service, cx, cy, cx - distancePx, cy)

    private suspend fun dispatch(
        service: ai.asu.octopus.service.AsuAccessibilityService,
        gesture: GestureDescription
    ): Boolean {
        val deferred = CompletableDeferred<Boolean>()
        val ok = try {
            service.dispatchGesture(gesture, object : GestureDescription.GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription?) {
                    if (!deferred.isCompleted) deferred.complete(true)
                }
                override fun onCancelled(gestureDescription: GestureDescription?) {
                    if (!deferred.isCompleted) deferred.complete(false)
                }
            }, null)
        } catch (_: Exception) {
            false
        }
        if (!ok) return false
        return withTimeoutOrNull(3_500) { deferred.await() } ?: false
    }
}
