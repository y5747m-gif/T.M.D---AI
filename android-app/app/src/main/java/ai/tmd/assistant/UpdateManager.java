package ai.tmd.assistant;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * تحديث تطبيق Aso AI من داخل التطبيق نفسه.
 *
 * - يقرأ بيانًا ثابتًا على موقع المشروع (HTTPS فقط) ويقارن versionCode.
 * - يعرض إشعارًا مرة واحدة لكل إصدار جديد، ويمكن فتح شاشة التحديث من الفقاعة.
 * - لا ينزّل شيئًا قبل ضغط المستخدم «تحديث الآن».
 * - بعد التنزيل يتحقق من SHA-256 ومن اسم الحزمة ورقم الإصدار وتوقيع APK،
 *   ثم يفتح مثبّت Android. لا يُحذف التطبيق ولا تُمسّ بياناته.
 *
 * التثبيت الصامت غير مسموح لتطبيقات Android العادية؛ لذلك يبقى تأكيد
 * المستخدم في شاشة النظام خطوة إلزامية، لكن لا يحتاج تنزيلًا يدويًا ولا إعادة تثبيت.
 */
final class UpdateManager {
    static final String ACTION_CHECK = "ai.tmd.assistant.CHECK_UPDATE";
    static final String MANIFEST_URL = "https://t-m-d-ai.vercel.app/android-update.json";
    static final String HOST = "t-m-d-ai.vercel.app";

    private static final String PREFS = "tmd_update_prefs";
    private static final String KEY_LAST_CHECK = "last_check";
    private static final String KEY_PENDING = "pending";
    private static final String KEY_NOTIFIED = "notified_version";
    private static final String KEY_DISMISSED = "dismissed_version";
    private static final long CHECK_INTERVAL_MS = 12L * 60L * 60L * 1000L;
    private static final long MAX_MANIFEST_BYTES = 64L * 1024L;
    private static final long MAX_APK_BYTES = 200L * 1024L * 1024L;
    private static final String CHANNEL = "tmd_updates";
    private static final int NOTIFICATION_ID = 41;

    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private UpdateManager() { }

    interface Callback {
        /** يُستدعى على الخيط الرئيسي. */
        void onResult(Result result);
    }

    interface InstallListener {
        void onProgress(int percent);

        void onVerifying();

        void onReady(File apk);

        void onError(String message);
    }

    static final class Update {
        final int versionCode;
        final String versionName;
        final String notes;
        final String apkUrl;
        final String sha256;
        final long size;

        Update(int versionCode, String versionName, String notes, String apkUrl, String sha256, long size) {
            this.versionCode = versionCode;
            this.versionName = versionName == null || versionName.isEmpty() ? String.valueOf(versionCode) : versionName;
            this.notes = notes == null ? "" : notes;
            this.apkUrl = apkUrl;
            this.sha256 = sha256 == null ? "" : sha256.toLowerCase(Locale.US);
            this.size = size;
        }

        JSONObject toJson() {
            JSONObject json = new JSONObject();
            try {
                json.put("versionCode", versionCode);
                json.put("versionName", versionName);
                json.put("notes", notes);
                json.put("apkUrl", apkUrl);
                json.put("sha256", sha256);
                json.put("size", size);
            } catch (JSONException ignored) { }
            return json;
        }

        static Update fromJson(JSONObject json) throws JSONException {
            return new Update(
                    json.getInt("versionCode"),
                    json.optString("versionName", ""),
                    json.optString("notes", ""),
                    json.getString("apkUrl"),
                    json.optString("sha256", ""),
                    json.optLong("size", 0));
        }
    }

    static final class Result {
        final Update update;
        final String error;
        final String currentVersionName;

        Result(Update update, String error, String currentVersionName) {
            this.update = update;
            this.error = error;
            this.currentVersionName = currentVersionName;
        }

        boolean hasUpdate() {
            return update != null;
        }
    }

    /** التحقق اليدوي: يتجاوز مؤقت الفحص ويعرض النتيجة في الواجهة. */
    static void check(Context context, Callback callback) {
        Context app = context.getApplicationContext();
        IO.execute(() -> {
            Result result = fetch(app);
            prefs(app).edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply();
            if (callback != null) MAIN.post(() -> callback.onResult(result));
        });
    }

    /** فحص صامت (عند فتح التطبيق أو من المنبّه اليومي) لا يزعج المستخدم. */
    static void checkQuietly(Context context) {
        checkQuietly(context, null);
    }

    static void checkQuietly(Context context, Runnable done) {
        Context app = context.getApplicationContext();
        SharedPreferences prefs = prefs(app);
        long now = System.currentTimeMillis();
        if (now - prefs.getLong(KEY_LAST_CHECK, 0L) < CHECK_INTERVAL_MS) {
            if (done != null) done.run();
            return;
        }
        prefs.edit().putLong(KEY_LAST_CHECK, now).apply();
        IO.execute(() -> {
            try {
                Result result = fetch(app);
                if (result.update != null) {
                    int version = result.update.versionCode;
                    boolean dismissed = prefs.getInt(KEY_DISMISSED, 0) == version;
                    boolean alreadyNotified = prefs.getInt(KEY_NOTIFIED, 0) >= version;
                    if (!dismissed && !alreadyNotified && notifyUpdate(app, result.update)) {
                        prefs.edit().putInt(KEY_NOTIFIED, version).apply();
                    }
                }
            } catch (RuntimeException error) {
                Log.w("AsoUpdate", "quiet update check failed", error);
            } finally {
                if (done != null) MAIN.post(done);
            }
        });
    }

    /** أحدث تحديث محفوظ لم يُثبَّت بعد، أو null. */
    static Update pending(Context context) {
        String raw = prefs(context).getString(KEY_PENDING, null);
        if (raw == null) return null;
        try {
            Update update = Update.fromJson(new JSONObject(raw));
            if (update.versionCode <= installedVersionCode(context)) {
                prefs(context).edit().remove(KEY_PENDING).apply();
                return null;
            }
            return update;
        } catch (JSONException invalid) {
            prefs(context).edit().remove(KEY_PENDING).apply();
            return null;
        }
    }

    static void markDismissed(Context context, int versionCode) {
        prefs(context).edit().putInt(KEY_DISMISSED, versionCode).apply();
        try {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.cancel(NOTIFICATION_ID);
        } catch (Exception ignored) { }
    }

    static int installedVersionCode(Context context) {
        try {
            return (int) versionCode(context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0));
        } catch (Exception error) {
            return 0;
        }
    }

    static String installedVersionName(Context context) {
        try {
            String name = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0).versionName;
            return name == null || name.isEmpty() ? String.valueOf(installedVersionCode(context)) : name;
        } catch (Exception error) {
            return String.valueOf(installedVersionCode(context));
        }
    }

    static boolean installAllowed(Context context) {
        try {
            return context.getPackageManager().canRequestPackageInstalls();
        } catch (Exception error) {
            return false;
        }
    }

    static void openInstallSettings(Activity activity, int requestCode) {
        try {
            activity.startActivityForResult(new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + activity.getPackageName())),
                    requestCode);
        } catch (Exception unavailable) {
            try {
                activity.startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS));
            } catch (Exception ignored) { }
        }
    }

    /** ينزّل APK في cache، يتحقق منه، ثم يسلّمه إلى مثبّت Android. */
    static void downloadAndInstall(Context context, Update update, InstallListener listener) {
        Context app = context.getApplicationContext();
        IO.execute(() -> {
            File target = UpdateFileProvider.apkFile(app);
            try {
                if (!trusted(update.apkUrl)) {
                    throw new IllegalStateException("رابط التحديث غير موثوق. لم يُنزَّل أي شيء.");
                }
                if (target.exists() && !target.delete()) {
                    throw new IllegalStateException("تعذّر تجهيز مساحة التحديث. أعد المحاولة.");
                }
                HttpURLConnection connection = open(update.apkUrl, "application/vnd.android.package-archive");
                try {
                    int status = connection.getResponseCode();
                    if (status != HttpURLConnection.HTTP_OK) {
                        throw new IllegalStateException("تعذّر تنزيل التحديث من الموقع (HTTP " + status + ").");
                    }
                    long total = connection.getContentLengthLong();
                    if (total > MAX_APK_BYTES) {
                        throw new IllegalStateException("حجم التحديث أكبر من الحد الآمن.");
                    }
                    MessageDigest digest = MessageDigest.getInstance("SHA-256");
                    long received = 0L;
                    int lastPercent = -1;
                    try (InputStream input = new BufferedInputStream(connection.getInputStream());
                         OutputStream output = new FileOutputStream(target)) {
                        byte[] buffer = new byte[64 * 1024];
                        int read;
                        while ((read = input.read(buffer)) != -1) {
                            output.write(buffer, 0, read);
                            digest.update(buffer, 0, read);
                            received += read;
                            if (received > MAX_APK_BYTES) {
                                throw new IllegalStateException("حجم التحديث أكبر من الحد الآمن.");
                            }
                            if (total > 0L) {
                                int percent = (int) Math.min(100L, (received * 100L) / total);
                                if (percent != lastPercent) {
                                    lastPercent = percent;
                                    progress(listener, percent);
                                }
                            }
                        }
                    }
                    if (received == 0L) {
                        throw new IllegalStateException("وصل ملف تحديث فارغ. أعد المحاولة.");
                    }
                    String actual = hex(digest.digest());
                    if (!update.sha256.isEmpty() && !update.sha256.equalsIgnoreCase(actual)) {
                        throw new IllegalStateException("بصمة ملف التحديث لا تطابق البصمة المنشورة. لم يُثبَّت أي شيء.");
                    }
                    if (listener != null) MAIN.post(listener::onVerifying);
                    verifyApk(app, target, update);
                    if (listener != null) MAIN.post(() -> listener.onReady(target));
                } finally {
                    connection.disconnect();
                }
            } catch (Exception error) {
                if (target.exists()) target.delete();
                Log.w("AsoUpdate", "update download failed", error);
                String message = error.getMessage();
                if (message == null || message.trim().isEmpty()) {
                    message = "تعذّر تنزيل التحديث. تحقق من اتصالك ثم أعد المحاولة.";
                }
                final String shown = message;
                if (listener != null) MAIN.post(() -> listener.onError(shown));
            }
        });
    }

    static boolean launchInstaller(Context context, File apk) {
        try {
            Uri uri = UpdateFileProvider.uriFor(context);
            Intent install = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                            | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(install);
            return true;
        } catch (Exception error) {
            Log.w("AsoUpdate", "no package installer", error);
            return false;
        }
    }

    static void schedule(Context context) {
        try {
            Context app = context.getApplicationContext();
            AlarmManager alarm = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
            if (alarm == null) return;
            Intent intent = new Intent(app, UpdateCheckReceiver.class).setAction(ACTION_CHECK);
            PendingIntent pending = PendingIntent.getBroadcast(app, 0, intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            alarm.setInexactRepeating(
                    AlarmManager.ELAPSED_REALTIME,
                    SystemClock.elapsedRealtime() + 2L * 60L * 60L * 1000L,
                    AlarmManager.INTERVAL_DAY,
                    pending);
        } catch (Exception error) {
            Log.w("AsoUpdate", "could not schedule update check", error);
        }
    }

    /* ==================== القراءة والتحقق ==================== */

    private static Result fetch(Context context) {
        String currentName = installedVersionName(context);
        try {
            String body = readText(MANIFEST_URL, MAX_MANIFEST_BYTES, "application/json");
            JSONObject root = new JSONObject(body);
            int latestCode = root.getInt("versionCode");
            String latestName = root.optString("versionName", String.valueOf(latestCode));
            String notes = notesOf(root);
            JSONObject apks = root.getJSONObject("apk");
            String edition = PhoneControl.isBundled(context) ? "control" : "standard";
            JSONObject apk = apks.optJSONObject(edition);
            if (apk == null) apk = apks.optJSONObject("control");
            if (apk == null) throw new IllegalStateException("بيان التحديث لا يحتوي ملف APK مناسبًا.");
            String url = apk.getString("url");
            if (!trusted(url)) throw new IllegalStateException("رابط التحديث غير موثوق.");
            Update update = latestCode > installedVersionCode(context)
                    ? new Update(latestCode, latestName, notes, url,
                    apk.optString("sha256", ""), apk.optLong("size", 0L))
                    : null;
            SharedPreferences prefs = prefs(context);
            if (update == null) prefs.edit().remove(KEY_PENDING).apply();
            else prefs.edit().putString(KEY_PENDING, update.toJson().toString()).apply();
            return new Result(update, null, currentName);
        } catch (Exception error) {
            Log.w("AsoUpdate", "manifest check failed", error);
            Update cached = pending(context);
            if (cached != null) return new Result(cached, null, currentName);
            return new Result(null, friendly(error), currentName);
        }
    }

    private static String notesOf(JSONObject root) {
        JSONArray list = root.optJSONArray("notes");
        if (list == null) return root.optString("notes", "");
        StringBuilder notes = new StringBuilder();
        for (int i = 0; i < list.length(); i++) {
            String line = list.optString(i, "").trim();
            if (line.isEmpty()) continue;
            if (notes.length() > 0) notes.append('\n');
            notes.append("• ").append(line);
        }
        return notes.toString();
    }

    private static void verifyApk(Context context, File file, Update update) throws Exception {
        PackageManager manager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        PackageInfo archive = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (archive == null) throw new IllegalStateException("ملف التحديث غير صالح أو تالف.");
        if (!context.getPackageName().equals(archive.packageName)) {
            throw new IllegalStateException("ملف التحديث يخص تطبيقًا آخر. لم يُثبَّت أي شيء.");
        }
        if (versionCode(archive) != update.versionCode) {
            throw new IllegalStateException("إصدار الملف لا يطابق بيان التحديث. لم يُثبَّت أي شيء.");
        }
        if (versionCode(archive) <= installedVersionCode(context)) {
            throw new IllegalStateException("الملف ليس أحدث من النسخة المثبّتة.");
        }
        PackageInfo installed = manager.getPackageInfo(context.getPackageName(), flags);
        if (!sameSigner(installed, archive)) {
            throw new IllegalStateException(
                    "توقيع التحديث مختلف عن التطبيق المثبّت، لذلك يرفضه Android. "
                            + "لم يُثبَّت أي شيء ولم تُحذف بياناتك.");
        }
    }

    private static boolean sameSigner(PackageInfo installed, PackageInfo archive) {
        byte[][] installedHashes = signerHashes(installed);
        byte[][] archiveHashes = signerHashes(archive);
        if (installedHashes.length == 0 || archiveHashes.length == 0) return false;
        for (byte[] current : installedHashes) {
            for (byte[] candidate : archiveHashes) {
                if (MessageDigest.isEqual(current, candidate)) return true;
            }
        }
        return false;
    }

    private static byte[][] signerHashes(PackageInfo info) {
        Signature[] signatures;
        if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null) {
            SigningInfo signing = info.signingInfo;
            signatures = signing.hasMultipleSigners()
                    ? signing.getApkContentsSigners()
                    : signing.getSigningCertificateHistory();
        } else {
            signatures = info.signatures;
        }
        if (signatures == null || signatures.length == 0) return new byte[0][];
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[][] hashes = new byte[signatures.length][];
            for (int i = 0; i < signatures.length; i++) {
                hashes[i] = digest.digest(signatures[i].toByteArray());
            }
            return hashes;
        } catch (Exception error) {
            return new byte[0][];
        }
    }

    private static long versionCode(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28) return info.getLongVersionCode();
        return info.versionCode;
    }

    private static String readText(String address, long maxBytes, String accept) throws Exception {
        HttpURLConnection connection = open(address, accept);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + status);
            long length = connection.getContentLengthLong();
            if (length > maxBytes) throw new IOException("response too large");
            try (InputStream input = connection.getInputStream();
                 ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int read;
                int total = 0;
                while ((read = input.read(buffer)) != -1) {
                    total += read;
                    if (total > maxBytes) throw new IOException("response too large");
                    output.write(buffer, 0, read);
                }
                return new String(output.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(String address, String accept) throws Exception {
        if (!trusted(address)) throw new IllegalArgumentException("untrusted update url");
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", accept);
        connection.setRequestProperty("Cache-Control", "no-cache");
        connection.setRequestProperty("User-Agent", "AsoAI-Android-Updater");
        return connection;
    }

    private static boolean trusted(String address) {
        try {
            Uri uri = Uri.parse(address);
            return "https".equalsIgnoreCase(uri.getScheme())
                    && HOST.equalsIgnoreCase(uri.getHost());
        } catch (Exception error) {
            return false;
        }
    }

    private static boolean notifyUpdate(Context context, Update update) {
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL,
                        context.getString(R.string.update_channel_name),
                        NotificationManager.IMPORTANCE_DEFAULT);
                channel.setDescription(context.getString(R.string.update_channel_description));
                channel.setShowBadge(true);
                manager.createNotificationChannel(channel);
            }
            Intent open = new Intent(context, MainActivity.class)
                    .setAction(MainActivity.ACTION_UPDATE)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pending = PendingIntent.getActivity(context, NOTIFICATION_ID, open,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, CHANNEL)
                    : new Notification.Builder(context);
            String body = update.notes.isEmpty()
                    ? context.getString(R.string.update_notification_text, update.versionName)
                    : update.notes;
            builder.setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle(context.getString(R.string.update_notification_title))
                    .setContentText(context.getString(R.string.update_notification_text, update.versionName))
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setContentIntent(pending)
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(true)
                    .setCategory(Notification.CATEGORY_RECOMMENDATION);
            manager.notify(NOTIFICATION_ID, builder.build());
            return true;
        } catch (Exception error) {
            Log.w("AsoUpdate", "could not post update notification", error);
            return false;
        }
    }

    private static void progress(InstallListener listener, int percent) {
        if (listener != null) MAIN.post(() -> listener.onProgress(percent));
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String friendly(Exception error) {
        String raw = error.getMessage();
        if (raw == null) raw = "";
        if (raw.contains("HTTP") || error instanceof IOException) {
            return "تعذّر الوصول إلى خادم التحديثات. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.";
        }
        return "تعذّر التحقق من التحديثات الآن. حاول مرة أخرى بعد قليل.";
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format(Locale.US, "%02x", value));
        return out.toString();
    }
}
