pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // tess-two (Tesseract OCR) is published on JitPack
        maven("https://jitpack.io")
    }
}
rootProject.name = "AsoOctopusArms"
include(":app")
