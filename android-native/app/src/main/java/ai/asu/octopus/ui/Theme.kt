package ai.asu.octopus.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** Abyss theme — "الظلام البيولوجي": near-black + neon teal/green bioluminescence. */
object Abyss {
    val Bg = Color(0xFF02050A)
    val Panel = Color(0xFF0A2230)
    val PanelSoft = Color(0xFF0D2B3D)
    val Teal = Color(0xFF19F0C3)
    val Green = Color(0xFF7CFFB2)
    val Gold = Color(0xFFFFC857)
    val TextMuted = Color(0xFF8FB8C9)
    val Danger = Color(0xFFFF6B7A)
}

private val AbyssScheme = darkColorScheme(
    primary = Abyss.Teal,
    secondary = Abyss.Green,
    tertiary = Abyss.Gold,
    background = Abyss.Bg,
    surface = Abyss.Panel,
    surfaceVariant = Abyss.PanelSoft,
    onPrimary = Color(0xFF00251C),
    onBackground = Color(0xFFE8FBF7),
    onSurface = Color(0xFFE8FBF7),
    onSurfaceVariant = Abyss.TextMuted,
    error = Abyss.Danger
)

@Composable
fun AsuTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = AbyssScheme, content = content)
}
