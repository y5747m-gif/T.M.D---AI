package ai.tmd.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * فحص يومي هادئ للتحديثات. يبقى الإشعار فقط عند وجود إصدار أحدث،
 * ولا يُنزَّل شيء قبل موافقة المستخدم داخل شاشة التحديث.
 */
public class UpdateCheckReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!UpdateManager.ACTION_CHECK.equals(intent.getAction())) return;
        PendingResult pending = goAsync();
        UpdateManager.checkQuietly(context.getApplicationContext(), pending::finish);
        UpdateManager.schedule(context);
    }
}
