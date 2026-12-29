plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "ai.asu.octopus"
    compileSdk = 35

    defaultConfig {
        applicationId = "ai.asu.octopus"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            // debug stays unminified so ML Kit/Tesseract reflectors always work
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        aidl = false
        renderScript = false
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    // Jetpack Compose (BOM pinned)
    val composeBom = platform("androidx.compose:compose-bom:2024.10.01")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.6")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // ML Kit — standalone bundled models, 100% on-device, works offline.
    // Text Recognition (Latin/CJK/Devanagari scripts, bundled model)
    implementation("com.google.mlkit:text-recognition:16.0.1")
    // Object Detection (icons/shapes with no text) — bundled, on-device
    implementation("com.google.mlkit:object-detection:17.0.0")

    // Tesseract OCR (tess-two) — for Arabic text in photos/games.
    // ML Kit has no Arabic script model, so Arabic OCR is handled here,
    // fully offline with bundled ara/eng traineddata in assets/tessdata.
    implementation("com.github.rmtheis:tess-two:9.1.0")
}
