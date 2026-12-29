plugins { id("com.android.application") }

val generatedAssistantAssets = layout.buildDirectory.dir("generated/tmdAssistantAssets")
val bundleAssistantAssets by tasks.registering(Copy::class) {
    // تضمين واجهة الفقاعة والشعار الجديد داخل APK لتعمل فوراً بشفافية كاملة.
    from(rootProject.projectDir.parentFile) {
        include("floating-assistant.css", "floating-assistant.js", "phone-agent.js", "command-engine.js", "aso-wake.js")
    }
    from(File(rootProject.projectDir.parentFile, "images")) {
        include("aso-bubble-icon.svg", "aura-bubble-logo.svg")
    }
    from("src/main/android-web") { include("assistant.html") }
    into(generatedAssistantAssets)
}

android {
    namespace = "ai.tmd.assistant"
    compileSdk = 35

    defaultConfig {
        applicationId = "ai.tmd.assistant"
        minSdk = 26
        targetSdk = 35
        versionCode = 12
        versionName = "2.5.3"
    }

    // نسختان بالمعرّف والتوقيع نفسهما، فتُثبَّت إحداهما فوق الأخرى دون فقد شيء:
    // standard بلا صلاحية وصول، و control تضيف التحكم في الهاتف من src/control.
    // الفصل مقصود: Google Play Protect يمنع تثبيت أي APK من خارج المتجر يعلن خدمة وصول.
    flavorDimensions += "edition"
    productFlavors {
        create("standard") { dimension = "edition" }
        create("control") {
            dimension = "edition"
            versionNameSuffix = "-control"
        }
    }

    sourceSets {
        getByName("main").assets.srcDir(generatedAssistantAssets)
    }

    signingConfigs {
        // توقيع Release مستقر عبر CI: يُقرأ من متغيرات البيئة عند توفره،
        // وإلا يُولَّد مفتاح ثابت داخل GitHub Actions cache (نفس التوقيع في كل بناء).
        // للنشر على Google Play استخدم مفتاحك الخاص عبر نفس المتغيرات.
        create("release") {
            val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (keystorePath != null && file(keystorePath).exists()) {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // fallback محلي: توقيع debug فقط عند عدم توفّر مفتاح release
            // (ملفات debug لا تُحدَّث فوق بعضها — استخدم مفتاح release للتحديثات).
            signingConfig = if (signingConfigs.getByName("release").storeFile != null) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }
}

tasks.named("preBuild").configure { dependsOn(bundleAssistantAssets) }
