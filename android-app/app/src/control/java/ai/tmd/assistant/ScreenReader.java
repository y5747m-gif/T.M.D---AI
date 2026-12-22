package ai.tmd.assistant;

import android.accessibilityservice.AccessibilityService;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.util.DisplayMetrics;
import android.util.SparseArray;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;
import java.util.Locale;

/**
 * لقطة نصية للشاشة المفتوحة: نصوصها، وكل عنصر يمكن استخدامه مع رقم تعتمد عليه الخطوة التالية.
 * القائمة مختصرة عمدًا لأنها تُرسل إلى النموذج في كل خطوة.
 */
final class ScreenReader {
    private static final int MAX_ELEMENTS = 110;
    private static final int MAX_CHARS = 5200;
    private static final int MAX_NODES = 2500;
    private static final int MAX_DEPTH = 70;
    private static final int LABEL_CHARS = 140;
    private static final int TEXT_CHARS = 400;

    private final AccessibilityService service;
    private final SparseArray<AccessibilityNodeInfo> targets = new SparseArray<>();
    private final SparseArray<String> labels = new SparseArray<>();
    private final JSONArray elements = new JSONArray();
    private final Rect screen = new Rect();
    private AccessibilityNodeInfo scrollArea;
    private int scrollAreaSize;
    private String packageName = "";
    private boolean keyboard;
    private boolean truncated;
    private int visited;
    private int chars;

    ScreenReader(AccessibilityService service) {
        this.service = service;
        DisplayMetrics display = service.getResources().getDisplayMetrics();
        screen.set(0, 0, display.widthPixels, display.heightPixels);
        try {
            readWindows();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /**
     * العنصر إن كان ما زال هو نفسه، وإلا null. قائمة المحادثات تترتب من جديد مع كل رسالة
     * تصل، فيحمل الصف نفسه اسم شخص آخر بين قراءة الشاشة وتنفيذ الخطوة.
     */
    AccessibilityNodeInfo target(int id) {
        AccessibilityNodeInfo node = targets.get(id);
        if (node == null || !node.refresh()) return null;
        return withoutTimes(labelOf(node)).equals(labels.get(id)) ? node : null;
    }

    /** أكبر منطقة قابلة للتمرير، وتُستخدم عندما لا يحدد النموذج منطقة. */
    AccessibilityNodeInfo mainScrollArea() {
        return scrollArea;
    }

    String packageName() {
        return packageName;
    }

    boolean isEmpty() {
        return elements.length() == 0;
    }

    /** نص يتغير كلما تغيّر أي شيء ظاهر؛ يكشف استقرار الشاشة وأثر الخطوة. */
    String fingerprint() {
        return packageName + keyboard + elements;
    }

    /** المحتوى بلا حالة التركيز: الضغط ينقل التركيز فورًا، والصفحة الجديدة تصل بعده بلحظات. */
    String content() {
        return fingerprint().replace(",\"state\":[\"focused\"]", "").replace(",\"focused\"", "");
    }

    JSONObject toJson() throws JSONException {
        return new JSONObject()
                .put("app", appLabel())
                .put("package", packageName)
                .put("keyboard", keyboard)
                .put("elements", elements)
                .put("more", truncated);
    }

    /** حزمة التطبيق الظاهر الآن، دون قراءة محتواه. */
    static String frontPackage(AccessibilityService service) {
        AccessibilityWindowInfo front = frontWindow(service, service.getWindows());
        AccessibilityNodeInfo root = front == null ? service.getRootInActiveWindow() : front.getRoot();
        return root == null ? "" : orEmpty(root.getPackageName()).toString();
    }

    private void readWindows() throws JSONException {
        List<AccessibilityWindowInfo> windows = service.getWindows();
        AccessibilityWindowInfo front = frontWindow(service, windows);
        if (front == null) {
            readRoot(service.getRootInActiveWindow());
            return;
        }
        // القوائم المنسدلة نوافذ مستقلة فوق نافذة التطبيق، فتُقرأ معها.
        for (AccessibilityWindowInfo window : windows) {
            if (window.getType() == AccessibilityWindowInfo.TYPE_INPUT_METHOD) {
                keyboard = true;
            } else if (window.getId() == front.getId()
                    || (window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION
                    && window.getLayer() > front.getLayer())) {
                readRoot(window.getRoot());
            }
        }
    }

    private static AccessibilityWindowInfo frontWindow(
            AccessibilityService service, List<AccessibilityWindowInfo> windows) {
        AccessibilityWindowInfo topApp = null;
        for (AccessibilityWindowInfo window : windows) {
            // نوافذ النظام (شريط الحالة والفقاعة) لا تهم إلا إذا كانت هي المفتوحة، مثل الإشعارات.
            boolean app = window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION;
            boolean openSystem = window.getType() == AccessibilityWindowInfo.TYPE_SYSTEM && window.isFocused();
            if (!app && !openSystem || window.isInPictureInPictureMode()) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || isOwnPackage(service, root)) continue;
            if (window.isFocused()) return window;
            if (topApp == null) topApp = window;
        }
        return topApp;
    }

    private static boolean isOwnPackage(AccessibilityService service, AccessibilityNodeInfo node) {
        return service.getPackageName().contentEquals(orEmpty(node.getPackageName()));
    }

    private void readRoot(AccessibilityNodeInfo root) throws JSONException {
        if (root == null || isOwnPackage(service, root)) return;
        packageName = orEmpty(root.getPackageName()).toString();
        walk(root, 0, false);
    }

    private void walk(AccessibilityNodeInfo node, int depth, boolean labelled) throws JSONException {
        if (node == null || !node.isVisibleToUser()) return;
        if (depth > MAX_DEPTH || visited >= MAX_NODES || elements.length() >= MAX_ELEMENTS || chars >= MAX_CHARS) {
            truncated = true;
            return;
        }
        visited++;

        if (node.isScrollable()) rememberScrollArea(node);
        if (isTarget(node)) {
            // نصوص الصف (الاسم وآخر رسالة والوقت) تصير عنوانًا واحدًا بدل عناصر متفرقة،
            // وما كان أطول من عنوان يُكتب بعده كاملًا.
            addTarget(node, kindOf(node));
            labelled = labelled || collectText(node, 0, new StringBuilder());
        } else if (node.isScrollable()) {
            addTarget(node, "scroll area");
        } else if (!labelled) {
            String text = ownText(node);
            if (!text.isEmpty()) add(new JSONObject().put("text", clip(text, TEXT_CHARS)));
        }
        for (int i = 0; i < node.getChildCount(); i++) walk(node.getChild(i), depth + 1, labelled);
    }

    private void addTarget(AccessibilityNodeInfo node, String kind) throws JSONException {
        int id = targets.size() + 1;
        String label = labelOf(node);
        targets.put(id, node);
        labels.put(id, withoutTimes(label));
        JSONObject item = new JSONObject().put("id", id).put("kind", kind);
        if (!label.isEmpty()) item.put("text", label);

        String name = orEmpty(node.getViewIdResourceName()).toString();
        if (!name.isEmpty()) item.put("res", name.substring(name.indexOf('/') + 1));
        if (label.isEmpty()) {
            Rect bounds = boundsOf(node);
            item.put("at", String.format(Locale.US, "%d%%,%d%%",
                    100 * bounds.centerX() / Math.max(1, screen.width()),
                    100 * bounds.centerY() / Math.max(1, screen.height())));
        }

        JSONArray state = new JSONArray();
        if (node.isEditable()) {
            boolean hintOnly = node.isShowingHintText();
            String value = hintOnly ? "" : orEmpty(node.getText()).toString();
            if (node.isPassword()) state.put("password");
            else if (!value.isEmpty()) item.put("value", clip(value, TEXT_CHARS));
            if (node.isFocused()) state.put("focused");
        }
        if (node.isCheckable()) state.put(node.isChecked() ? "on" : "off");
        if (node.isSelected()) state.put("selected");
        if (!node.isEnabled()) state.put("disabled");
        if (state.length() > 0) item.put("state", state);
        add(item);
    }

    private void add(JSONObject item) {
        elements.put(item);
        chars += item.optString("text").length() + item.optString("value").length() + 12;
    }

    private void rememberScrollArea(AccessibilityNodeInfo node) {
        Rect bounds = boundsOf(node);
        int size = bounds.width() * bounds.height();
        if (size > scrollAreaSize) {
            scrollAreaSize = size;
            scrollArea = node;
        }
    }

    private static boolean isTarget(AccessibilityNodeInfo node) {
        return node.isEditable() || node.isClickable() || node.isLongClickable() || node.isCheckable();
    }

    /** ما يقرؤه المستخدم على العنصر. */
    private static String labelOf(AccessibilityNodeInfo node) {
        if (!isTarget(node)) return clip(ownText(node), LABEL_CHARS);
        if (node.isEditable()) return clip(fieldLabel(node), LABEL_CHARS);
        StringBuilder inner = new StringBuilder();
        collectText(node, 0, inner);
        return clip(inner.toString(), LABEL_CHARS);
    }

    /** الأوقات والعدّادات تتغير وحدها، فلا تدخل في مقارنة العنصر بنفسه. */
    private static String withoutTimes(String label) {
        return label.replaceAll("\\p{Nd}{1,2}(:\\p{Nd}{2})+", "");
    }

    /** يجمع نص العنصر وما بداخله، ويتوقف عند أي عنصر آخر له فعله الخاص. يعيد false إذا كان أطول من عنوان. */
    private static boolean collectText(AccessibilityNodeInfo node, int depth, StringBuilder out) {
        if (node == null || !node.isVisibleToUser() || depth > 12) return true;
        if (depth > 0 && isTarget(node)) return true;
        String own = ownText(node);
        if (!own.isEmpty() && out.indexOf(own) < 0) {
            if (out.length() > 0) out.append(" · ");
            out.append(own);
        }
        if (out.length() > LABEL_CHARS) return false;
        for (int i = 0; i < node.getChildCount(); i++) {
            if (!collectText(node.getChild(i), depth + 1, out)) return false;
        }
        return true;
    }

    private static String ownText(AccessibilityNodeInfo node) {
        if (node.isPassword()) return "";
        String description = oneLine(node.getContentDescription());
        return description.isEmpty() ? oneLine(node.getText()) : description;
    }

    private static String fieldLabel(AccessibilityNodeInfo node) {
        String hint = oneLine(node.getHintText());
        return hint.isEmpty() ? oneLine(node.getContentDescription()) : hint;
    }

    private static String kindOf(AccessibilityNodeInfo node) {
        if (node.isEditable()) return "field";
        String type = orEmpty(node.getClassName()).toString();
        if (type.endsWith("Switch") || type.endsWith("ToggleButton")) return "switch";
        if (type.endsWith("CheckBox")) return "checkbox";
        if (type.endsWith("RadioButton")) return "option";
        if (type.endsWith("SeekBar")) return "slider";
        if (type.endsWith("Button") || type.endsWith("ImageView")) return "button";
        return "item";
    }

    private String appLabel() {
        PackageManager packages = service.getPackageManager();
        try {
            return packages.getApplicationLabel(packages.getApplicationInfo(packageName, 0)).toString();
        } catch (PackageManager.NameNotFoundException hidden) {
            return packageName;
        }
    }

    static Rect boundsOf(AccessibilityNodeInfo node) {
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        return bounds;
    }

    private static CharSequence orEmpty(CharSequence text) {
        return text == null ? "" : text;
    }

    private static String oneLine(CharSequence text) {
        return orEmpty(text).toString().replaceAll("\\s+", " ").trim();
    }

    private static String clip(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max - 1) + "…";
    }
}
