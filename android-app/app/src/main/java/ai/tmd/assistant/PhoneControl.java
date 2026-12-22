package ai.tmd.assistant;

import android.content.Context;
import android.view.WindowManager;

import org.json.JSONObject;

/**
 * نقطة الربط بين الفقاعة وخدمة التحكم في الهاتف.
 * الخدمة نفسها (PhoneControlService) في نسخة control وحدها، فتبقى النسخة العادية
 * بلا أي صلاحية إمكانية وصول.
 */
final class PhoneControl {
    interface Handler {
        /** ينفّذ خطوة واحدة خارج الخيط الرئيسي ثم يرد بالشاشة الجديدة. */
        void handle(JSONObject request, Reply reply);

        /** يعرض نوافذ باسم خدمة الوصول نفسها: لا تخفيها إعدادات أندرويد ولا نوافذ الأذونات. */
        WindowManager windows();
    }

    interface Reply {
        void send(JSONObject result);
    }

    private static volatile Handler active;

    private PhoneControl() { }

    static Handler active() {
        return active;
    }

    static void connect(Handler handler) {
        active = handler;
        OverlayService.notifyPhoneControlChanged();
    }

    static void disconnect(Handler handler) {
        if (active != handler) return;
        active = null;
        OverlayService.notifyPhoneControlChanged();
    }

    /** هل هذه نسخة التحكم؟ القيمة من res/values/bools.xml لكل نسخة. */
    static boolean isBundled(Context context) {
        return context.getResources().getBoolean(R.bool.phone_control);
    }
}
