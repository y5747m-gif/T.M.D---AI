# ML Kit object detection / text recognition — keep model classes
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_** { *; }
# Tesseract (tess-two) JNI entry points
-keep class com.googlecode.tesseract.android.** { *; }
-dontwarn org.apache.commons.lang3.**
