# توقيع الـ APK — ASO Octopus Arms

الملفات `Aso-AI.apk` و`Aso-AI-Control.apk` في جذر المستودع هي نفس الـ APK القديم
(نفس الكود الأصلي Java بدون تغيير) مع حقن التطويرات الجديدة في الأصول المضمّنة
داخله بدون إعادة بناء المشروع:

- `assets/floating-assistant.css` و`assets/floating-assistant.js` — نسخ المستودع الحالية (ألوان موحدة، اسم ASO)
- `assets/phone-agent.js`، `assets/command-engine.js`، `assets/aso-wake.js` — النسخ الحالية
- `assets/assistant.html` — نسخة `android-app/app/src/main/android-web/assistant.html` الحالية
- `assets/aso-bubble-icon.svg` و`assets/aura-bubble-logo.svg` — أيقونة الفقاعة الجديدة (تيل موحّد)
- `resources.arsc` — تبديل النص `Aso AI` إلى `ASO AI` بنفس الطول (لا يكسر جدول النصوص)

وأعيد توقيع الـ APK بنظام **APK Signature Scheme v2** من الصفر (RSA-2048 + شهادة ذاتية).

## ⚠️ مهم جدًا

1. **المفتاح تغيّر** — عشان الـ APK الأصلي كان موقّعًا بمفتاح غير موجود هنا.
   نتيجة: عشان تثبّت النسخة الجديدة لازم **تحذف النسخة القديمة من الهاتف الأول مرة واحدة**،
   وبعدها أي تحديث قادم بنفس المفتاح هيثبت فوقها طبيعي.
2. **احتفظ بنسخة من المفتاح**: الملفان `aso-octopus-signing-key.pem` و`aso-octopus-signing-cert.der`
   في جذر المشروع ومستبعدان من Git (`.gitignore`) عمدًا — **لا ترفعهما لأي مكان عام أبدًا**،
   وانسخهم في مكان آمن عندك. لو ضاع المفتاح، أي APK قادم هيحتاج حذف وتثبيت من جديد.
3. إعادة التوقيع اتحققت داخليًا بالكامل (التوقيع الإلكتروني + بصمة المحتوى + سلامة
   الـ ZIP + محاذاة `resources.arsc`)، لكن الإثبات النهائي هو التثبيت على هاتف حقيقي.
   لو أندويد رفض الملف لأي سبب، البديل السريع بناء المشروع من Android Studio
   (الأصول الجديدة كلها في مصادر `android-app` جاهزة) وتوقيعه بنفس المفتاح عبر apksigner:
   `apksigner sign --key aso-octopus-signing-key.pem --cert aso-octopus-signing-cert.der Aso-AI.apk`

## ملاحظة

`android-update.json` محدّث بالحجم والبصمة SHA-256 الجديدين للملفين،
فالتحقق التلقائي في التطبيق هيطابق النسخ المنشورة على Vercel.
