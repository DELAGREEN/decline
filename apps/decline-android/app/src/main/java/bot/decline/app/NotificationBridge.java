package bot.decline.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

/**
 * Exposes the Android notification system to the page (see the JS shim in
 * MainActivity): the mobile web UI already calls the standard Notification
 * API for "turn finished / approval needed / question", which a plain WebView
 * does not implement. The shim forwards those calls here.
 */
public class NotificationBridge {

    private static final String PREFS = "decline";
    private static final String KEY_DENIED = "notifications_denied";
    static final String CHANNEL_ID = "decline-events";
    static final String CHANNEL_SILENT_ID = "decline-events-silent";
    private static final int REQUEST_POST_NOTIFICATIONS = 2003;
    private static final String FALLBACK_TAG = "decline";

    private final Activity activity;
    private final WebView webView;

    NotificationBridge(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    static void ensureChannel(Context context) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.notification_channel),
                NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription(context.getString(R.string.notification_channel_description));
        manager.createNotificationChannel(channel);
        // A separate low-importance channel is the only way to have silent
        // notifications on Android 8+: channel sound cannot be overridden per
        // notification.
        NotificationChannel silent = new NotificationChannel(
                CHANNEL_SILENT_ID,
                context.getString(R.string.notification_channel_silent),
                NotificationManager.IMPORTANCE_LOW);
        silent.setDescription(context.getString(R.string.notification_channel_description));
        manager.createNotificationChannel(silent);
    }

    private boolean postNotificationsGranted() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private NotificationManager manager() {
        return (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private String currentPermission() {
        if (!postNotificationsGranted()) {
            // Android 13+: distinguish "never asked" from "the user said no"
            // so the page stops asking after a refusal (denied in Settings
            // still flips this back to granted through checkSelfPermission).
            boolean denied = activity
                    .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .getBoolean(KEY_DENIED, false);
            return denied ? "denied" : "default";
        }
        NotificationManager manager = manager();
        if (manager == null || !manager.areNotificationsEnabled()) {
            return "denied";
        }
        return "granted";
    }

    @JavascriptInterface
    public String notificationPermission() {
        return currentPermission();
    }

    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 33 && !postNotificationsGranted()) {
                activity.requestPermissions(
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQUEST_POST_NOTIFICATIONS);
                return;
            }
            deliverPermission(currentPermission());
        });
    }

    /** Called from MainActivity.onRequestPermissionsResult. */
    static boolean isPermissionRequest(int requestCode) {
        return requestCode == REQUEST_POST_NOTIFICATIONS;
    }

    void onPermissionResult(boolean granted) {
        activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_DENIED, !granted)
                .apply();
        // The permission state is read on the main thread right after the
        // system dialog result arrives; pass the known outcome explicitly so
        // the page's Promise cannot see the pre-grant value.
        String value = granted ? "granted" : "denied";
        NotificationManager manager = manager();
        if (granted && (manager == null || !manager.areNotificationsEnabled())) {
            value = "denied";
        }
        deliverPermission(value);
    }

    private void deliverPermission(String value) {
        final String js = "window.__declineNotifyPermissionResult && "
                + "window.__declineNotifyPermissionResult('" + value + "')";
        activity.runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    @JavascriptInterface
    public void notify(String tag, String title, String body, boolean silent) {
        NotificationManager manager = manager();
        if (manager == null) return;
        String safeTag = (tag == null || tag.trim().isEmpty()) ? FALLBACK_TAG : tag.trim();
        String safeTitle = (title == null || title.trim().isEmpty())
                ? activity.getString(R.string.app_name)
                : title.trim();
        String safeBody = body == null ? "" : body.trim();

        Intent open = new Intent(activity, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentIntent = PendingIntent.getActivity(activity, 0, open, flags);

        String channelId = silent ? CHANNEL_SILENT_ID : CHANNEL_ID;
        Notification.Builder builder = new Notification.Builder(activity, channelId)
                .setSmallIcon(R.drawable.ic_stat_decline)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                .setAutoCancel(true)
                .setContentIntent(contentIntent);
        manager.notify(safeTag, 0, builder.build());
    }

    @JavascriptInterface
    public void cancelNotification(String tag) {
        NotificationManager manager = manager();
        if (manager == null) return;
        String safeTag = (tag == null || tag.trim().isEmpty()) ? FALLBACK_TAG : tag.trim();
        manager.cancel(safeTag, 0);
    }
}
