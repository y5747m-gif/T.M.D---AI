package ai.asu.octopus.service

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.Looper
import android.util.DisplayMetrics
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/**
 * MediaProjection fallback capture (Android < 11, or when the accessibility
 * screenshot is OEM-blocked). The user grants consent once per session via
 * [ProjectionConsentActivity]. Frames are processed in memory and recycled —
 * never saved, never uploaded.
 */
object ProjectionCapture {

    @Volatile private var deferred: CompletableDeferred<Pair<Int, Intent>?>? = null
    @Volatile private var projection: MediaProjection? = null

    suspend fun capture(context: Context): Bitmap? {
        val proj = ensureProjection(context) ?: return null
        val metrics = screenMetrics(context)
        val width = metrics.widthPixels
        val height = metrics.heightPixels
        val density = metrics.densityDpi

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        val result = CompletableDeferred<Bitmap?>()
        reader.setOnImageAvailableListener({ r ->
            try {
                val image = r.acquireLatestImage()
                if (image != null) {
                    val plane = image.planes[0]
                    val buffer = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val rowPadding = rowStride - pixelStride * width
                    val bmp = Bitmap.createBitmap(width + rowPadding / pixelStride, height, Bitmap.Config.ARGB_8888)
                    buffer.rewind()
                    bmp.copyPixelsFromBuffer(buffer)
                    val cropped = if (rowPadding > 0) {
                        Bitmap.createBitmap(bmp, 0, 0, width, height)
                    } else bmp
                    if (cropped !== bmp) bmp.recycle()
                    image.close()
                    if (!result.isCompleted) result.complete(cropped)
                }
            } catch (_: Exception) {
                if (!result.isCompleted) result.complete(null)
            }
        }, Handler(Looper.getMainLooper()))

        var virtualDisplay: VirtualDisplay? = null
        try {
            @Suppress("DEPRECATION")
            virtualDisplay = proj.createVirtualDisplay(
                "asu-capture", width, height, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface, null, null
            )
            return withTimeoutOrNull(6_000) { result.await() }
        } catch (_: Exception) {
            return null
        } finally {
            try { virtualDisplay?.release() } catch (_: Exception) {}
            try { reader.close() } catch (_: Exception) {}
        }
    }

    private suspend fun ensureProjection(context: Context): MediaProjection? {
        projection?.let { return it }
        val d = CompletableDeferred<Pair<Int, Intent>?>()
        deferred = d
        val intent = Intent(context, ProjectionConsentActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
            context.startActivity(intent)
        } catch (_: Exception) {
            return null
        }
        val granted = withTimeoutOrNull(30_000) { d.await() } ?: return null
        val (resultCode, data) = granted
        if (resultCode != Activity.RESULT_OK) return null
        val manager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager ?: return null
        val proj = try {
            manager.getMediaProjection(resultCode, data)
        } catch (_: Exception) {
            null
        }
        projection = proj
        // A fresh consent is required after each stop() of a projection; register reset.
        proj?.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                projection = null
            }
        }, Handler(Looper.getMainLooper()))
        return proj
    }

    /** Called by ProjectionConsentActivity with the grant result. */
    fun deliverConsent(resultCode: Int, data: Intent?) {
        val d = deferred
        deferred = null
        if (d != null && !d.isCompleted) {
            d.complete(if (data != null) Pair(resultCode, data) else null)
        }
    }

    private fun screenMetrics(context: Context): DisplayMetrics {
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as android.view.WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)
        return metrics
    }
}

/** Transparent activity that forwards the system MediaProjection consent dialog. */
class ProjectionConsentActivity : Activity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        startActivityForResult(manager.createScreenCaptureIntent(), REQUEST_CODE)
    }

    @Deprecated("deprecated in API") // still used: keeps <30 fallback simple and reliable
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_CODE) {
            ProjectionCapture.deliverConsent(resultCode, data?.let { Intent(it) })
        }
        finish()
    }

    companion object { private const val REQUEST_CODE = 7311 }
}
