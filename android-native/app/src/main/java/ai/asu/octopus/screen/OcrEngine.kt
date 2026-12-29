package ai.asu.octopus.screen

import android.content.Context
import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.objects.ObjectDetection
import com.google.mlkit.vision.objects.defaults.ObjectDetectorOptions
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.googlecode.tesseract.android.TessBaseAPI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.resume

/**
 * Method 2 — EYE READING. Everything on-device, in memory, deleted right after.
 *
 * 1) ML Kit Text Recognition (bundled model) — Latin/CJK/Devanagari text.
 * 2) ML Kit Object Detection — icons/shapes with no text (games, custom UI).
 * 3) Tesseract (tess-two, bundled ara+eng traineddata) — Arabic text in
 *    photos/games. ML Kit has no Arabic script model, so Arabic OCR runs
 *    locally here instead. Same on-device guarantee, same "in memory only".
 */
object OcrEngine {

    suspend fun read(bitmap: Bitmap, appContext: Context): List<OcrReading> {
        val out = ArrayList<OcrReading>()
        out += readMlKitText(bitmap)
        out += readMlKitObjects(bitmap)
        if (out.isEmpty()) {
            // Arabic script (or mixed) is invisible to ML Kit — run local Tesseract.
            out += readTesseract(bitmap, appContext, "ara")
            if (out.isEmpty()) out += readTesseract(bitmap, appContext, "eng")
        }
        return out.distinctBy { it.label + "@" + it.bounds.left + "," + it.bounds.top }
    }

    // ---------------------------------------------------------------- ML Kit text

    private suspend fun readMlKitText(bitmap: Bitmap): List<OcrReading> {
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        val image = InputImage.fromBitmap(bitmap, 0)
        val result = try {
            suspendCancellableCoroutine { cont ->
                recognizer.process(image)
                    .addOnSuccessListener { cont.resume(it) }
                    .addOnFailureListener { cont.resume(null) }
            }
        } catch (_: Exception) {
            null
        }
        recognizer.close()
        result ?: return emptyList()
        val out = ArrayList<OcrReading>()
        for (block in result.textBlocks) {
            // Prefer whole blocks (lines of text) — easier for the user to refer to.
            for (line in block.lines) {
                val box = line.boundingBox ?: continue
                val text = line.text.trim()
                if (text.isBlank()) continue
                out.add(
                    OcrReading(
                        label = text,
                        bounds = Bounds(box.left, box.top, box.right, box.bottom),
                        type = ItemType.TEXT,
                        confidence = 82
                    )
                )
            }
        }
        return out
    }

    // ---------------------------------------------------------------- ML Kit objects (icons)

    private suspend fun readMlKitObjects(bitmap: Bitmap): List<OcrReading> {
        val detector = ObjectDetection.getClient(
            ObjectDetectorOptions.Builder()
                .setDetectorMode(ObjectDetectorOptions.STREAM_MODE)
                .enableMultipleObjects()
                .enableClassification()
                .build()
        )
        val image = InputImage.fromBitmap(bitmap, 0)
        val result = try {
            suspendCancellableCoroutine { cont ->
                detector.process(image)
                    .addOnSuccessListener { cont.resume(it) }
                    .addOnFailureListener { cont.resume(null) }
            }
        } catch (_: Exception) {
            null
        }
        detector.close()
        result ?: return emptyList()
        return result.mapNotNull { obj ->
            val box = obj.boundingBox ?: return@mapNotNull null
            val best = obj.labels.maxByOrNull { it.confidence }
            OcrReading(
                label = best?.text ?: "أيقونة",
                bounds = Bounds(box.left, box.top, box.right, box.bottom),
                type = ItemType.ICON,
                confidence = ((best?.confidence ?: 0.5f) * 100).toInt().coerceIn(30, 90)
            )
        }
    }

    // ---------------------------------------------------------------- Tesseract (Arabic + English)

    private suspend fun readTesseract(bitmap: Bitmap, appContext: Context, lang: String): List<OcrReading> =
        withContext(Dispatchers.IO) {
            val api = TessBaseAPI()
            try {
                val dataDir = ensureTessData(appContext) ?: return@withContext emptyList()
                val ok = api.init(dataDir.absolutePath, lang)
                if (!ok) return@withContext emptyList()
                api.setImage(bitmap)
                val hocr = api.getHOCRText(0) ?: return@withContext emptyList()
                parseHocr(hocr)
            } catch (_: Exception) {
                emptyList()
            } finally {
                try { api.end() } catch (_: Exception) {}
            }
        }

    /** Copy bundled traineddata from assets → filesDir/tessdata (once). */
    private fun ensureTessData(context: Context): File? {
        val dir = File(context.filesDir, "tessdata")
        try {
            if (!dir.exists()) dir.mkdirs()
            for (lang in listOf("ara", "eng")) {
                val target = File(dir, "$lang.traineddata")
                if (target.exists() && target.length() > 0) continue
                context.assets.open("tessdata/$lang.traineddata").use { input ->
                    target.outputStream().use { output -> input.copyTo(output) }
                }
            }
        } catch (_: Exception) {
            return null
        }
        return context.filesDir
    }

    /**
     * Parse HOCR words: <span class='ocrx_word' title='bbox x0 y0 x1 y1; x_wconf 92'>word</span>
     * Words are grouped into lines by near-identical vertical position so the
     * user can refer to a phrase, not single letters.
     */
    private fun parseHocr(hocr: String): List<OcrReading> {
        data class Word(val text: String, val b: Bounds, val conf: Int)
        val words = ArrayList<Word>()
        val regex = Regex("""bbox\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)(?:;\s*x_wconf\s+(\d+))?[^']*'[^>]*>([^<]+)<""")
        for (m in regex.findAll(hocr)) {
            val (x0, y0, x1, y1, conf, text) = m.destructured
            val t = text.trim()
            if (t.isBlank()) continue
            words.add(
                Word(
                    text = t,
                    b = Bounds(
                        x0.toInt(), y0.toInt(), x1.toInt(), y1.toInt()
                    ),
                    conf = (conf.toIntOrNull() ?: 70).coerceIn(20, 98)
                )
            )
        }
        if (words.isEmpty()) return emptyList()

        // Group into lines: same page band (top within ~60% of line height) & sorted by x.
        val sorted = words.sortedWith(compareBy<Word>({ it.b.top }, { it.b.left }))
        val lines = ArrayList<MutableList<Word>>()
        for (w in sorted) {
            val line = lines.lastOrNull()
            if (line != null && kotlin.math.abs(line[0].b.top - w.b.top) <= maxOf(14, w.b.height)) {
                line.add(w)
            } else {
                lines.add(mutableListOf(w))
            }
        }
        return lines.map { line ->
            val l = line.minOf { it.b.left }
            val t = line.minOf { it.b.top }
            val r = line.maxOf { it.b.right }
            val b = line.maxOf { it.b.bottom }
            val label = line.sortedBy { it.b.left }.joinToString(" ") { it.text }
            OcrReading(
                label = label,
                bounds = Bounds(l, t, r, b),
                type = ItemType.TEXT,
                confidence = line.map { it.conf }.average().toInt().coerceIn(30, 95)
            )
        }
    }
}
