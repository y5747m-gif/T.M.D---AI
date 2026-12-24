package ai.tmd.assistant;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;

/**
 * نقطة تشغيل شفافة تمامًا (100% Transparent Activity).
 * - إذا كانت صلاحية الظهور فوق النظام مفعّلة عند فتح الأيقونة: تُطلق الفقاعة فورًا
 *   فوق النظام دون إظهار شاشة سوداء معتمة.
 * - عند أول تثبيت (لطلب الإذن) أو عند فتح لوحة الإدارة من الإشعار: تعرض بطاقة
 *   زجاجية شفافة طافية أسفل الشاشة مع بقاء خلفية الهاتف مرئية بالكامل.
 */
public class MainActivity extends Activity {
    public static final String ACTION_SHARE = "ai.tmd.assistant.SHARE_SCREEN";
    public static final String ACTION_PICK_IMAGE = "ai.tmd.assistant.PICK_IMAGE";
    public static final String ACTION_VOICE = "ai.tmd.assistant.VOICE_INPUT";
    public static final String ACTION_MANAGE = "ai.tmd.assistant.MANAGE";
    public static final String ACTION_CONTROL_SETUP = "ai.tmd.assistant.CONTROL_SETUP";
    public static final String ACTION_LOCATION = "ai.tmd.assistant.LOCATION";
    public static final String ACTION_WAKE = "ai.tmd.assistant.WAKE";

    private static final int OVERLAY_REQUEST = 100;
    private static final int CAPTURE_REQUEST = 101;
    private static final int NOTIFICATIONS_REQUEST = 102;
    private static final int IMAGE_REQUEST = 103;
    private static final int VOICE_REQUEST = 104;
    private static final int MICROPHONE_REQUEST = 105;
    private static final int LOCATION_REQUEST = 106;
    private static final int WAKE_MICROPHONE_REQUEST = 107;

    private String pendingAction;
    private boolean controlSheetShown;
    private boolean enablingControl;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().getDecorView().setBackgroundColor(Color.TRANSPARENT);
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        pendingAction = intent == null ? null : intent.getAction();
        if (needsNotificationPermission()) {
            showGlassSheet(false);
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS_REQUEST);
            return;
        }
        continuePendingAction();
    }

    private void continuePendingAction() {
        String action = pendingAction;
        if (ACTION_SHARE.equals(action)) {
            requestCapture();
        } else if (ACTION_PICK_IMAGE.equals(action)) {
            requestImage();
        } else if (ACTION_VOICE.equals(action)) {
            requestVoice();
        } else if (ACTION_MANAGE.equals(action)) {
            showGlassSheet(true);
        } else if (ACTION_CONTROL_SETUP.equals(action)) {
            showControlSheet();
        } else if (ACTION_LOCATION.equals(action)) {
            requestLocationPermission();
        } else if (ACTION_WAKE.equals(action)) {
            requestWakePermission();
        } else {
            // التشغيل الفوري: إن كانت الصلاحية ممنوحة تنزل الفقاعة مباشرة فوق النظام بلا نافذة معتمة
            if (hasOverlayPermission()) {
                startAssistantService(OverlayService.ACTION_SHOW, RESULT_CANCELED, null);
                dismissSilently();
            } else {
                showGlassSheet(false);
            }
        }
    }

    /** الفقاعة نافذة فوق كل شيء وتغطي أزرار البطاقة، فتختفي طالما البطاقة ظاهرة. */
    @Override
    protected void onResume() {
        super.onResume();
        enablingControl = false;
        if (!controlSheetShown) return;
        if (PhoneControl.active() != null) returnToDock();
        else OverlayService.setOverlayHidden(true);
    }

    @Override
    protected void onPause() {
        if (controlSheetShown) {
            if (enablingControl) OverlayService.hideDuringSetup();
            else OverlayService.setOverlayHidden(false);
        }
        super.onPause();
    }

    private void returnToDock() {
        if (hasOverlayPermission()) {
            startAssistantService(OverlayService.ACTION_OPEN_DOCK, RESULT_CANCELED, null);
        }
        dismissSilently();
    }

    @SuppressWarnings("deprecation")
    private void dismissSilently() {
        finish();
        overridePendingTransition(0, 0);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == NOTIFICATIONS_REQUEST) {
            continuePendingAction();
        } else if (requestCode == LOCATION_REQUEST) {
            boolean granted = results.length > 0;
            for (int r : results) granted = granted && r == PackageManager.PERMISSION_GRANTED;
            OverlayService.notifyLocationPermission(granted && hasLocationPermission());
            dismissSilently();
        } else if (requestCode == MICROPHONE_REQUEST) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
                launchVoiceRecognizer();
            } else {
                OverlayService.notifyVoiceError("تم رفض إذن الميكروفون. فعّله لاستخدام التحدث الصوتي.");
                dismissSilently();
            }
        } else if (requestCode == WAKE_MICROPHONE_REQUEST) {
            boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            OverlayService.notifyWakePermission(granted);
            dismissSilently();
        }
    }

    private boolean needsNotificationPermission() {
        return Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED;
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private LinearLayout glassCard(int topColor, int bottomColor) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setClickable(true);
        card.setPadding(dp(22), dp(22), dp(22), dp(20));

        GradientDrawable glassBg = new GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                new int[]{topColor, bottomColor});
        glassBg.setCornerRadius(dp(28));
        glassBg.setStroke(dp(1), 0x66E8C766);
        card.setBackground(glassBg);
        return card;
    }

    private void showCard(View card) {
        FrameLayout backdrop = new FrameLayout(this);
        backdrop.setBackgroundColor(Color.TRANSPARENT);
        backdrop.setFitsSystemWindows(true);
        backdrop.setOnClickListener(v -> {
            if (hasOverlayPermission() && OverlayService.isRunning()) {
                dismissSilently();
            }
        });
        FrameLayout.LayoutParams cardParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        cardParams.setMargins(dp(14), dp(14), dp(14), dp(22));
        backdrop.addView(card, cardParams);
        setContentView(backdrop);
    }

    /** موافقة التحكم في الهاتف: ماذا يفعل وماذا يُرسل، قبل فتح إعدادات الوصول. */
    private void showControlSheet() {
        controlSheetShown = true;
        // شبه معتمة: نص الموافقة يجب أن يُقرأ مهما كان التطبيق المفتوح خلفه.
        LinearLayout card = glassCard(0xFA171410, 0xFA100E0B);

        TextView title = new TextView(this);
        title.setText("السماح لآسو بالتحكم في الهاتف");
        title.setTextSize(20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(Color.WHITE);
        title.setGravity(Gravity.CENTER);
        card.addView(title);

        card.addView(paragraph(
                "بعد التفعيل يفتح آسو التطبيقات ويضغط ويكتب ويمرّر بدلًا منك، في المهام التي تطلبها منه فقط.\n\n"
                        + "• أثناء المهمة يُرسل النص الظاهر على شاشتك إلى خادم Aso AI ومزوّد الذكاء الاصطناعي ليختار الخطوة التالية، وإذا لم يجد تطبيقًا بالاسم يُرسل أسماء تطبيقاتك المثبتة.\n"
                        + "• يسألك قبل الإرسال والشراء والحذف، ولا يقرأ كلمات المرور ولا يكتبها.\n"
                        + "• زر «إيقاف» يظهر طوال المهمة."));

        Button agree = styledButton(
                "موافق، افتح تسهيل الاستخدام",
                new int[]{0xFFF0D695, 0xFFE8C766, 0xFFC9A227},
                0xFF211A08);
        agree.setOnClickListener(v -> {
            enablingControl = true;
            startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
        });
        card.addView(agree, buttonLayout());
        card.addView(paragraph("في الصفحة التالية اختر «" + getString(R.string.control_service_label)
                + "» وشغّل المفتاح. قد تجده داخل «التطبيقات التي تم تنزيلها» أو «التطبيقات المثبتة»."));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Button restricted = styledButton(
                    "ظهرت رسالة «الإعداد محظور»؟",
                    new int[]{0x44E8C766, 0x44C9A227},
                    0xFFFFF3D6);
            restricted.setOnClickListener(v -> startActivity(new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName()))));
            card.addView(restricted, buttonLayout());
            card.addView(paragraph("يفتح هذا الزر معلومات التطبيق: اضغط ⋮ ثم «السماح بالإعدادات المحظورة» (أو «المقيّدة»)، ثم ارجع وشغّل المفتاح."));
        }

        Button later = styledButton("ليس الآن", new int[]{0x22FFFFFF, 0x22FFFFFF}, 0xFFF0E6CC);
        later.setOnClickListener(v -> returnToDock());
        card.addView(later, buttonLayout());

        // الشاشات القصيرة والخط الكبير: البطاقة أطول من الشاشة، فتُمرَّر.
        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.addView(card);
        showCard(scroll);
    }

    private TextView paragraph(String text) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(13.5f);
        view.setLineSpacing(0, 1.15f);
        view.setTextColor(0xFFF0E6CC);
        view.setPadding(dp(4), dp(6), dp(4), dp(8));
        return view;
    }

    private void showGlassSheet(boolean manageMode) {
        controlSheetShown = false;
        LinearLayout card = glassCard(0xD8171410, 0xE2100E0B);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.ic_app_logo);
        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(64), dp(64));
        logoParams.bottomMargin = dp(10);
        card.addView(logo, logoParams);

        TextView title = new TextView(this);
        title.setText("فقاعة Aso AI الذكية");
        title.setTextSize(21);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(Color.WHITE);
        title.setGravity(Gravity.CENTER);
        card.addView(title);

        TextView credit = new TextView(this);
        credit.setText("ياسين عمرو");
        credit.setTextSize(13f);
        credit.setTypeface(Typeface.DEFAULT_BOLD);
        credit.setTextColor(0xFFE8C766);
        credit.setGravity(Gravity.CENTER);
        credit.setPadding(dp(8), dp(4), dp(8), dp(2));
        card.addView(credit);

        TextView subtitle = new TextView(this);
        subtitle.setText(manageMode
                ? "فقاعة عائمة بشفافية كاملة على وجه النظام، مع إضاءة ملونة لحدود الشاشة وبث مباشر للشاشة."
                : "امنح إذن «الظهور فوق التطبيقات» مرة واحدة فقط لتستقر الفقاعة الذكية على شاشة هاتفك فوراً.");
        subtitle.setTextSize(13.5f);
        subtitle.setTextColor(0xFFF0E6CC);
        subtitle.setGravity(Gravity.CENTER);
        subtitle.setPadding(dp(6), dp(8), dp(6), dp(16));
        card.addView(subtitle);

        Button primaryBtn = styledButton(
                hasOverlayPermission() ? "فتح شريط الشات والإضاءة الآن" : "تفعيل الفقاعة فوق النظام",
                new int[]{0xFFF0D695, 0xFFE8C766, 0xFFC9A227},
                0xFF211A08);
        primaryBtn.setOnClickListener(v -> {
            if (!hasOverlayPermission()) {
                openOverlayPermissionScreen();
            } else {
                startAssistantService(OverlayService.ACTION_OPEN_DOCK, RESULT_CANCELED, null);
                dismissSilently();
            }
        });
        card.addView(primaryBtn, buttonLayout());

        Button liveBtn = styledButton(
                "بدء بث مباشر للشاشة مع الذكاء الاصطناعي",
                new int[]{0x44E8C766, 0x44C9A227},
                0xFFFFF3D6);
        liveBtn.setOnClickListener(v -> {
            pendingAction = ACTION_SHARE;
            requestCapture();
        });
        card.addView(liveBtn, buttonLayout());

        if (manageMode || OverlayService.isRunning()) {
            Button stopBtn = styledButton(
                    "إيقاف الفقاعة العائمة",
                    new int[]{0x33FF3B7F, 0x33FF6B4A},
                    0xFFFFC8D8);
            stopBtn.setOnClickListener(v -> {
                OverlayService.setBubbleEnabledPref(this, false);
                stopService(new Intent(this, OverlayService.class));
                dismissSilently();
            });
            card.addView(stopBtn, buttonLayout());
        }
        showCard(card);
    }

    private Button styledButton(String label, int[] colors, int textColor) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(14);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setTextColor(textColor);
        GradientDrawable bg = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, colors);
        bg.setCornerRadius(dp(999));
        bg.setStroke(dp(1), 0x44FFFFFF);
        btn.setBackground(bg);
        btn.setPadding(dp(16), dp(12), dp(16), dp(12));
        return btn;
    }

    private LinearLayout.LayoutParams buttonLayout() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        p.setMargins(0, dp(5), 0, dp(5));
        return p;
    }

    private boolean hasOverlayPermission() {
        return Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(this);
    }

    private void openOverlayPermissionScreen() {
        startActivityForResult(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getPackageName())), OVERLAY_REQUEST);
    }

    private boolean ensureOverlayPermission() {
        if (hasOverlayPermission()) return true;
        showGlassSheet(false);
        openOverlayPermissionScreen();
        return false;
    }

    private void requestCapture() {
        if (!ensureOverlayPermission()) return;
        startAssistantService(OverlayService.ACTION_SHOW, RESULT_CANCELED, null);
        MediaProjectionManager manager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
        startActivityForResult(manager.createScreenCaptureIntent(), CAPTURE_REQUEST);
    }

    private void requestImage() {
        if (!ensureOverlayPermission()) return;
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/*");
        startActivityForResult(picker, IMAGE_REQUEST);
    }

    private void requestVoice() {
        if (!ensureOverlayPermission()) return;
        if (Build.VERSION.SDK_INT >= 23
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE_REQUEST);
            return;
        }
        launchVoiceRecognizer();
    }

    private boolean hasLocationPermission() {
        return Build.VERSION.SDK_INT < 23
                || (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED);
    }

    /** إذن الموقع لا يُطلب إلا بعد ضغط المستخدم زر «الموقع» في فقاعة Aso AI صراحةً. */
    private void requestLocationPermission() {
        overlayShownForPermission();
        if (hasLocationPermission()) {
            OverlayService.notifyLocationPermission(true);
            dismissSilently();
            return;
        }
        if (Build.VERSION.SDK_INT >= 23) {
            requestPermissions(new String[]{
                    Manifest.permission.ACCESS_COARSE_LOCATION,
                    Manifest.permission.ACCESS_FINE_LOCATION}, LOCATION_REQUEST);
        } else {
            OverlayService.notifyLocationPermission(true);
            dismissSilently();
        }
    }

    private void overlayShownForPermission() {
        if (hasOverlayPermission()) {
            startAssistantService(OverlayService.ACTION_SHOW, RESULT_CANCELED, null);
        }
    }

    /** نداء آسو يحتاج الميكروفون؛ يُطلب مرة واحدة صراحةً ثم يبدأ المحرك في الخدمة. */
    private void requestWakePermission() {
        if (Build.VERSION.SDK_INT >= 23
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, WAKE_MICROPHONE_REQUEST);
            return;
        }
        OverlayService.notifyWakePermission(true);
        dismissSilently();
    }

    private void launchVoiceRecognizer() {
        Intent voice = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ar-SA")
                .putExtra(RecognizerIntent.EXTRA_PROMPT, "تحدّث إلى Aso AI");
        try {
            startActivityForResult(voice, VOICE_REQUEST);
        } catch (Exception error) {
            OverlayService.notifyVoiceError("لا توجد خدمة تعرّف صوتي متاحة على هذا الهاتف.");
            dismissSilently();
        }
    }

    private void startAssistantService(String action, int resultCode, Intent source) {
        OverlayService.setBubbleEnabledPref(this, true);
        Intent service = new Intent(this, OverlayService.class).setAction(action);
        if (source != null) {
            service.putExtra(OverlayService.EXTRA_RESULT_CODE, resultCode);
            service.putExtra(OverlayService.EXTRA_RESULT_DATA, source);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(service);
        else startService(service);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == OVERLAY_REQUEST) {
            if (hasOverlayPermission()) {
                if (ACTION_SHARE.equals(pendingAction)) {
                    requestCapture();
                } else {
                    startAssistantService(OverlayService.ACTION_OPEN_DOCK, RESULT_CANCELED, null);
                    dismissSilently();
                }
            } else {
                OverlayService.notifyPermissionError("يلزم السماح بالظهور فوق التطبيقات لتشغيل الفقاعة.");
            }
            return;
        }
        if (request == CAPTURE_REQUEST) {
            if (result == RESULT_OK && data != null) {
                startAssistantService(OverlayService.ACTION_CAPTURE, result, data);
            } else {
                OverlayService.notifyShareDenied();
            }
            dismissSilently();
            return;
        }
        if (request == IMAGE_REQUEST) {
            if (result == RESULT_OK && data != null && data.getData() != null) {
                OverlayService.deliverPickedImage(data.getData());
            } else {
                OverlayService.notifyImageError("لم يتم اختيار صورة.");
            }
            dismissSilently();
            return;
        }
        if (request == VOICE_REQUEST) {
            if (result == RESULT_OK && data != null) {
                ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (matches != null && !matches.isEmpty()) OverlayService.deliverVoiceText(matches.get(0));
                else OverlayService.notifyVoiceError("لم أتمكن من سماع كلام واضح.");
            } else {
                OverlayService.notifyVoiceError("أُلغي الإدخال الصوتي.");
            }
            dismissSilently();
        }
    }
}
