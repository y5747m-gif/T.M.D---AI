package ai.tmd.assistant;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * يد آسو على الهاتف: تنفّذ خطوة واحدة في كل طلب (فتح تطبيق، ضغط، كتابة، تمرير) ثم تقرأ الشاشة.
 * لا تقرأ شيئًا من تلقاء نفسها؛ كل قراءة تأتي من مهمة طلبها المستخدم في phone-agent.js.
 * رسائل الخطأ هنا بالإنجليزية لأنها موجهة إلى النموذج ليختار خطوة بديلة.
 */
public class PhoneControlService extends AccessibilityService implements PhoneControl.Handler {
    private static final long SETTLE_STEP_MS = 200;
    private static final long REACTION_MS = 2500;
    private static final long SETTLE_MAX_MS = 5000;
    private static final long APP_START_MAX_MS = 8000;
    private static final int MAX_LISTED_APPS = 90;

    private static final class StepFailed extends Exception {
        StepFailed(String message) {
            super(message);
        }
    }

    private HandlerThread thread;
    private Handler worker;
    private ScreenReader current;
    private String unresponsiveTap = "";

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        thread = new HandlerThread("aso-phone-control");
        thread.start();
        worker = new Handler(thread.getLooper());
        PhoneControl.connect(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // لا شيء: الشاشة لا تُقرأ إلا داخل مهمة.
    }

    @Override
    public void onInterrupt() { }

    @Override
    public boolean onUnbind(Intent intent) {
        shutDown();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        shutDown();
        super.onDestroy();
    }

    private void shutDown() {
        PhoneControl.disconnect(this);
        if (thread != null) thread.quitSafely();
        thread = null;
        current = null;
    }

    @Override
    public void handle(JSONObject request, PhoneControl.Reply reply) {
        HandlerThread current = thread;
        if (worker == null || current == null || !current.isAlive()) {
            JSONObject failed = new JSONObject();
            try {
                failed.put("ok", false).put("fatal", "silent").put("message", "Phone control is stopping.");
            } catch (JSONException ignored) { }
            reply.send(failed);
            return;
        }
        worker.post(() -> reply.send(run(request)));
    }

    @Override
    public WindowManager windows() {
        return getSystemService(WindowManager.class);
    }

    private JSONObject run(JSONObject request) {
        JSONObject result = new JSONObject();
        try {
            if (!isUnlocked()) return result.put("ok", false).put("fatal", "locked");
            ScreenReader before = "look".equals(request.optString("action")) ? null : current;
            String failure = "";
            try {
                perform(request, before);
            } catch (StepFailed failed) {
                failure = failed.getMessage();
            } catch (RuntimeException error) {
                failure = "The phone rejected this step (" + error.getClass().getSimpleName() + ").";
            }
            current = readSettledScreen(before);
            boolean changed = before == null || !current.fingerprint().equals(before.fingerprint());
            if (changed) unresponsiveTap = "";
            return result.put("ok", failure.isEmpty())
                    .put("message", failure)
                    .put("changed", changed)
                    .put("screen", current.toJson());
        } catch (JSONException | RuntimeException error) {
            // خطأ في قراءة الشاشة يوقف المهمة برسالة، ولا يُغلق التطبيق.
            Log.e("AsoPhoneControl", "step failed", error);
            return new JSONObject(Collections.singletonMap("fatal", "silent"));
        }
    }

    private boolean isUnlocked() {
        PowerManager power = getSystemService(PowerManager.class);
        KeyguardManager lock = getSystemService(KeyguardManager.class);
        return power.isInteractive() && !lock.isKeyguardLocked();
    }

    private void perform(JSONObject request, ScreenReader before) throws StepFailed {
        String action = request.optString("action");
        switch (action) {
            case "look":
                return;
            case "wait":
                SystemClock.sleep(1500);
                return;
            case "open_app":
                openApp(request.optString("app"), request.optString("package"));
                return;
            case "tap":
                tap(targetOf(request));
                return;
            case "long_press":
                longPress(targetOf(request));
                return;
            case "type":
                type(targetOf(request), request.optString("text"), request.optBoolean("enter"));
                return;
            case "scroll":
                scroll(targetOf(request), request.optString("direction", "down"), before);
                return;
            case "back":
                global(GLOBAL_ACTION_BACK);
                return;
            case "home":
                global(GLOBAL_ACTION_HOME);
                return;
            case "recents":
                global(GLOBAL_ACTION_RECENTS);
                return;
            case "split_screen":
                // قائمة التطبيقات المفتوحة: منها يظهر خيار «تقسيم الشاشة» في كثير من الأجهزة،
                // فيضغطه النموذج إن ظهر عنصره على الشاشة، ثم يفتح التطبيق الثاني.
                global(GLOBAL_ACTION_RECENTS);
                SystemClock.sleep(800);
                return;
            case "notifications":
                global(GLOBAL_ACTION_NOTIFICATIONS);
                return;
            default:
                throw new StepFailed("Unknown action.");
        }
    }

    /**
     * بين قراءة الشاشة والتنفيذ ثوانٍ (رد النموذج ثم موافقة المستخدم)، فقد تظهر مكالمة واردة
     * أو تطبيق آخر أو يتبدل محتوى العنصر. عندها لا يُلمس شيء، ويختار النموذج من الشاشة الجديدة.
     */
    private AccessibilityNodeInfo targetOf(JSONObject request) throws StepFailed {
        forgetCachedScreen();
        if (current != null && !ScreenReader.frontPackage(this).equals(current.packageName())) {
            throw new StepFailed("Another app came to the front. Use the elements listed now.");
        }
        if (!request.has("id")) return null;
        AccessibilityNodeInfo node = current == null ? null : current.target(request.optInt("id"));
        if (node == null) {
            throw new StepFailed("That element changed or left the screen. Use the elements listed now.");
        }
        return node;
    }

    private void global(int action) throws StepFailed {
        if (!performGlobalAction(action)) throw new StepFailed("Android refused this action.");
    }

    /* ============ انتظار استقرار الشاشة ============ */

    /**
     * لقطتان متتاليتان متطابقتان تعنيان أن الشاشة استقرت. وإذا لم تتغير بعد الخطوة ننتظر
     * أطول قليلًا، لأن فتح صفحة جديدة قد يتأخر عن الضغطة نفسها.
     */
    private ScreenReader readSettledScreen(ScreenReader before) {
        String contentBefore = before == null ? "" : before.content();
        long started = SystemClock.uptimeMillis();
        String last = freshScreen().fingerprint();
        while (true) {
            SystemClock.sleep(SETTLE_STEP_MS);
            ScreenReader now = freshScreen();
            String seen = now.fingerprint();
            long waited = SystemClock.uptimeMillis() - started;
            boolean settled = !now.isEmpty() && seen.equals(last);
            boolean reacted = !now.content().equals(contentBefore) || waited >= REACTION_MS;
            // شاشة فارغة تعني تطبيقًا ما زال يحمّل، ولا تفيد النموذج في شيء.
            if ((settled && reacted) || waited >= (now.isEmpty() ? APP_START_MAX_MS : SETTLE_MAX_MS)) return now;
            last = seen;
        }
    }

    private ScreenReader freshScreen() {
        forgetCachedScreen();
        return new ScreenReader(this);
    }

    /** النظام يحتفظ بنسخة من عناصر الشاشة قد تتأخر عن الواقع. */
    private void forgetCachedScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) clearCache();
    }

    /* ============ فتح التطبيقات ============ */

    private void openApp(String app, String packageName) throws StepFailed {
        PackageManager packages = getPackageManager();
        Intent launchable = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        String wanted = normalize(app);
        ResolveInfo best = null;
        int bestScore = 0;
        List<String> names = new ArrayList<>();
        for (ResolveInfo candidate : packages.queryIntentActivities(launchable, 0)) {
            String label = String.valueOf(candidate.loadLabel(packages));
            int score = matchScore(wanted, packageName, normalize(label), candidate.activityInfo.packageName);
            if (score > bestScore) {
                best = candidate;
                bestScore = score;
            }
            if (names.size() < MAX_LISTED_APPS && !names.contains(label)) names.add(label);
        }
        if (best == null) {
            throw new StepFailed("No installed app is called \"" + app + "\". Use open_app again with one of: "
                    + String.join(", ", names) + ".");
        }

        String previous = freshScreen().packageName();
        String opening = best.activityInfo.packageName;
        startActivity(new Intent(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .setClassName(opening, best.activityInfo.name)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED));

        long deadline = SystemClock.uptimeMillis() + APP_START_MAX_MS;
        while (SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(SETTLE_STEP_MS);
            ScreenReader now = freshScreen();
            // بعض التطبيقات تعرض أولًا شاشة إذن أو تسجيل دخول من حزمة أخرى.
            boolean front = now.packageName().equals(opening) || !now.packageName().equals(previous);
            if (front && !now.isEmpty()) return;
        }
        // لم يتغير شيء: ربما كان مفتوحًا أصلًا. الشاشة التي تصل إلى النموذج تكفي ليقرر.
    }

    private static int matchScore(String wanted, String wantedPackage, String label, String packageName) {
        if (!wantedPackage.isEmpty() && wantedPackage.equals(packageName)) return 100;
        if (wanted.isEmpty() || label.isEmpty()) return 0;
        if (label.equals(wanted)) return 90;
        // اسم من حرف أو حرفين (مثل X) لا يُطابق إلا كاملًا، وإلا فتح تطبيقًا آخر.
        if (wanted.length() >= 3 && label.startsWith(wanted)) return 70;
        if (wanted.length() >= 3 && label.contains(wanted)) return 60;
        if (label.length() >= 3 && wanted.contains(label)) return 50;
        if (wanted.length() >= 3 && packageName.toLowerCase(Locale.ROOT).contains(wanted)) return 40;
        return 0;
    }

    private static String normalize(String text) {
        return text.toLowerCase(Locale.ROOT)
                .replaceAll("[\\u064B-\\u065F\\u0640]", "")
                .replaceAll("[أإآ]", "ا")
                .replace('ة', 'ه')
                .replace('ى', 'ي')
                .replaceAll("[^\\p{L}\\p{N}]+", "");
    }

    /* ============ الضغط والكتابة والتمرير ============ */

    private void tap(AccessibilityNodeInfo node) throws StepFailed {
        if (node == null) throw new StepFailed("tap needs an element id.");
        String key = node.getViewIdResourceName() + "|" + node.getContentDescription() + "|" + node.getText();
        // بعض التطبيقات تقبل أمر الضغط ولا تفعل شيئًا، فتكون المحاولة الثانية لمسة حقيقية.
        boolean ignoredBefore = key.equals(unresponsiveTap);
        unresponsiveTap = key;
        if (!ignoredBefore) {
            for (AccessibilityNodeInfo at = node; at != null; at = at.getParent()) {
                if (at.isClickable()) {
                    if (at.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return;
                    break;
                }
            }
        }
        touch(node, 60);
    }

    private void longPress(AccessibilityNodeInfo node) throws StepFailed {
        if (node == null) throw new StepFailed("long_press needs an element id.");
        if (node.isLongClickable() && node.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)) return;
        touch(node, 750);
    }

    private void type(AccessibilityNodeInfo node, String text, boolean enter) throws StepFailed {
        AccessibilityNodeInfo field = node != null ? node : findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (field == null || !field.isEditable()) {
            throw new StepFailed("That is not a text field. Tap it, then use the field on the next screen.");
        }
        if (field.isPassword()) {
            throw new StepFailed("Password fields are off limits. Ask the user to fill it in themself.");
        }
        field.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle value = new Bundle();
        value.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, value)) {
            throw new StepFailed("The app did not accept the text. Tap the field first, then type again.");
        }
        if (!enter) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            throw new StepFailed("The text is typed, but this Android version cannot press Enter. Tap the search or go button.");
        }
        SystemClock.sleep(SETTLE_STEP_MS);
        field.refresh();
        if (!field.performAction(AccessibilityAction.ACTION_IME_ENTER.getId())) {
            throw new StepFailed("The text is typed, but Enter did not work. Tap the search or go button.");
        }
    }

    private void scroll(AccessibilityNodeInfo node, String direction, ScreenReader before) throws StepFailed {
        AccessibilityNodeInfo area = node != null && node.isScrollable() ? node
                : current == null ? null : current.mainScrollArea();
        // بعض الشاشات تقبل أمر التمرير ولا تتحرك، فتأتي بعده سحبة حقيقية.
        if (scrollByCommand(area, direction) && before != null
                && !readSettledScreen(before).content().equals(before.content())) return;
        swipe(area, direction);
    }

    private static boolean scrollByCommand(AccessibilityNodeInfo area, String direction) {
        if (area == null || !area.refresh()) return false;
        AccessibilityAction exact = "down".equals(direction) ? AccessibilityAction.ACTION_SCROLL_DOWN
                : "up".equals(direction) ? AccessibilityAction.ACTION_SCROLL_UP
                : "left".equals(direction) ? AccessibilityAction.ACTION_SCROLL_LEFT
                : AccessibilityAction.ACTION_SCROLL_RIGHT;
        List<AccessibilityAction> offered = area.getActionList();
        if (offered.contains(exact) && area.performAction(exact.getId())) return true;
        // للأعلى والأسفل فقط: اتجاه «التالي» أفقيًا ينعكس في الواجهات العربية.
        AccessibilityAction page = "down".equals(direction) ? AccessibilityAction.ACTION_SCROLL_FORWARD
                : "up".equals(direction) ? AccessibilityAction.ACTION_SCROLL_BACKWARD : null;
        return page != null && offered.contains(page) && area.performAction(page.getId());
    }

    private void swipe(AccessibilityNodeInfo area, String direction) throws StepFailed {
        Rect bounds = screenBounds();
        if (area != null && !bounds.intersect(ScreenReader.boundsOf(area))) bounds = screenBounds();
        float x = bounds.exactCenterX();
        float y = bounds.exactCenterY();
        float dx = bounds.width() * 0.28f;
        float dy = bounds.height() * 0.24f;
        Path path = new Path();
        switch (direction) {
            case "up": path.moveTo(x, y - dy); path.lineTo(x, y + dy); break;
            case "left": path.moveTo(x - dx, y); path.lineTo(x + dx, y); break;
            case "right": path.moveTo(x + dx, y); path.lineTo(x - dx, y); break;
            default: path.moveTo(x, y + dy); path.lineTo(x, y - dy); break;
        }
        gesture(path, 320);
    }

    private void touch(AccessibilityNodeInfo node, long durationMs) throws StepFailed {
        Rect visible = ScreenReader.boundsOf(node);
        if (!visible.intersect(screenBounds())) {
            throw new StepFailed("That element is outside the screen. Scroll to it first.");
        }
        Path path = new Path();
        path.moveTo(visible.exactCenterX(), visible.exactCenterY());
        gesture(path, durationMs);
    }

    private Rect screenBounds() {
        DisplayMetrics display = getResources().getDisplayMetrics();
        return new Rect(0, 0, display.widthPixels, display.heightPixels);
    }

    /** يخفي شريط آسو لحظة اللمسة حتى تصل إلى التطبيق المفتوح تحته. */
    private void gesture(Path path, long durationMs) throws StepFailed {
        CountDownLatch finished = new CountDownLatch(1);
        boolean[] completed = {false};
        GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, durationMs))
                .build();
        OverlayService.setOverlayHidden(true);
        try {
            SystemClock.sleep(120);
            boolean sent = dispatchGesture(gesture, new GestureResultCallback() {
                @Override
                public void onCompleted(GestureDescription done) {
                    completed[0] = true;
                    finished.countDown();
                }

                @Override
                public void onCancelled(GestureDescription cancelled) {
                    finished.countDown();
                }
            }, null);
            if (sent) finished.await(durationMs + 2000, TimeUnit.MILLISECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } finally {
            OverlayService.setOverlayHidden(false);
        }
        if (!completed[0]) throw new StepFailed("The touch was cancelled by the phone.");
    }
}
