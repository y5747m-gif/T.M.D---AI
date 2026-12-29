package ai.asu.octopus.control

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import ai.asu.octopus.arabic.ArabicText

data class InstalledApp(val label: String, val packageName: String, val className: String)

/**
 * Opens any installed app by its Arabic or English spoken name.
 * Fuzzy-matches against launcher labels; suggests close names when unsure —
 * never opens the wrong app silently at low confidence.
 */
object AppOpener {

    private var cache: List<InstalledApp>? = null

    fun listLaunchableApps(context: Context): List<InstalledApp> {
        cache?.let { return it }
        val pm = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved: List<ResolveInfo> = try {
            pm.queryIntentActivities(intent, PackageManager.MATCH_ALL)
        } catch (_: Exception) {
            emptyList()
        }
        val apps = resolved.mapNotNull { info ->
            val label = info.loadLabel(pm)?.toString()?.trim().orEmpty()
            if (label.isBlank()) null else InstalledApp(label, info.activityInfo.packageName, info.activityInfo.name)
        }.distinctBy { it.packageName }
        cache = apps
        return apps
    }

    data class OpenResult(val app: InstalledApp?, val score: Int, val suggestions: List<String>)

    /** Best matching app for a spoken name. score = match quality 0..100. */
    fun findBest(context: Context, spokenName: String): OpenResult {
        val apps = listLaunchableApps(context)
        var best: InstalledApp? = null
        var bestScore = -1
        for (app in apps) {
            val s = ArabicText.matchScore(spokenName, app.label)
            if (s > bestScore) { bestScore = s; best = app }
        }
        if (best != null && bestScore >= 70) return OpenResult(best, bestScore, emptyList())
        val suggestions = apps
            .map { it.label to ArabicText.matchScore(spokenName, it.label) }
            .sortedByDescending { it.second }
            .take(3)
            .map { it.first }
        return OpenResult(null, bestScore.coerceAtLeast(0), suggestions)
    }

    fun open(context: Context, app: InstalledApp): Boolean {
        val intent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
            setClassName(app.packageName, app.className)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun packageLabel(context: Context, packageName: String): String? =
        listLaunchableApps(context).firstOrNull { it.packageName == packageName }?.label
}
