package ai.asu.octopus

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import ai.asu.octopus.ui.AsuRoot
import ai.asu.octopus.ui.AsuTheme

/**
 * Aso — Aso the Octopus Arms 🐙
 * Native Android (Kotlin + Jetpack Compose). Free, on-device, offline.
 * Screens: onboarding → home / screen-map debug / commands guide / settings.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            AsuTheme {
                AsuRoot(AsuHolder.controller)
            }
        }
    }
}
