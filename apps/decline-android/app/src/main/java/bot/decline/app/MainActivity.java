package bot.decline.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Decline for Android: a thin WebView client for the Decline desktop's mobile
 * web page (Settings -> Mobile access on the desktop gives a pairing link).
 *
 * The agent keeps running on the desktop; this app is the control surface.
 * Features that matter on a phone: the pairing link is remembered, pasted
 * from the clipboard or received via "Share -> Decline"; the self-signed
 * HTTPS certificate can be accepted per session with a confirmation; file
 * inputs (attachments) open the system picker; the back button walks the
 * WebView history.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "decline";
    private static final String KEY_URL = "pairing_url";
    private static final int REQUEST_FILE = 1001;
    private static final int REQUEST_QR = 1002;

    /**
     * The mobile web UI notifications go through the standard Notification
     * API; a plain WebView has none. This shim forwards them to the Android
     * notification shade through the DeclineAndroid bridge. Injected on every
     * page start (and again on finish, in case the page raced ahead).
     */
    private static final String NOTIFICATION_SHIM_JS =
            "(function(){"
            + "if(window.__declineNotificationShim){return;}"
            + "var b=window.DeclineAndroid;"
            + "if(!b||typeof b.notify!=='function'){return;}"
            + "window.__declineNotificationShim=true;"
            + "function N(t,o){if(!(this instanceof N)){return new N(t,o);}"
            + "o=o||{};this.title=t==null?'':String(t);"
            + "this.body=o.body==null?'':String(o.body);"
            + "this.tag=o.tag==null?'':String(o.tag);"
            + "this.silent=o.silent===true;this.onclick=null;this.onclose=null;"
            + "this.closed=false;try{b.notify(this.tag,this.title,this.body,this.silent);}catch(e){}}"
            + "try{Object.defineProperty(N,'permission',{get:function(){"
            + "try{return String(b.notificationPermission());}catch(e){return 'default';}}});"
            + "}catch(e){}"
            + "N.requestPermission=function(){return new Promise(function(r){"
            + "window.__declineNotifyPermissionResult=function(v){"
            + "try{delete window.__declineNotifyPermissionResult;}catch(e){}"
            + "r(String(v||'default'));};"
            + "try{b.requestNotificationPermission();}catch(e){r('denied');}});};"
            + "N.prototype.close=function(){this.closed=true;"
            + "try{b.cancelNotification(this.tag);}catch(e){}"
            + "if(typeof this.onclose==='function'){try{this.onclose();}catch(e){}}};"
            + "window.Notification=N;"
            + "})();";

    /**
     * Reads the page's own colours so the strips the system bars reserve above
     * and below it blend in, and the status/navigation icons keep contrast.
     * Canvas resolves CSS Color 4 values (the web UI paints with lab()/oklch())
     * to sRGB bytes for us.
     */
    private static final String PAGE_CHROME_JS =
            "(function(){try{"
            + "var canvas=document.createElement('canvas');"
            + "canvas.width=1;canvas.height=1;"
            + "var ctx=canvas.getContext('2d');"
            + "function rgb(value){ctx.clearRect(0,0,1,1);ctx.fillStyle='#000';"
            + "ctx.fillStyle=value;ctx.fillRect(0,0,1,1);"
            + "var d=ctx.getImageData(0,0,1,1).data;return [d[0],d[1],d[2]];}"
            + "var s=getComputedStyle(document.body);"
            + "return JSON.stringify({bg:rgb(s.backgroundColor),fg:rgb(s.color)});"
            + "}catch(e){return '';}})()";

    private WebView webView;
    private View webContainer;
    private TextView overflowButton;
    private EditText urlInput;
    private String pairingHost;
    private String currentUrl;
    private ValueCallback<Uri[]> fileCallback;
    private AlertDialog sslDialog;
    private NotificationBridge notificationBridge;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        NotificationBridge.ensureChannel(this);
        String fromIntent = readUrlFromIntent(getIntent());
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = prefs.getString(KEY_URL, null);
        String initial = fromIntent != null ? fromIntent : saved;
        if (initial != null && !initial.isEmpty()) {
            connect(initial);
        } else {
            showConnect(null);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String fromIntent = readUrlFromIntent(intent);
        if (fromIntent != null) {
            connect(fromIntent);
        }
    }

    /** A pairing link handed to us by "Share -> Decline" (text/plain). */
    private String readUrlFromIntent(Intent intent) {
        if (intent == null) return null;
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text == null) return null;
            for (String part : text.trim().split("\\s+")) {
                if (part.startsWith("http://") || part.startsWith("https://")) {
                    return part;
                }
            }
            return null;
        }
        Uri data = intent.getData();
        return data != null ? data.toString() : null;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    // ---------------------------------------------------------------- connect

    /** The pairing screen: paste a link, connect, remember it. */
    private void showConnect(String prefill) {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(dp(24), dp(24), dp(24), dp(24));

        TextView title = new TextView(this);
        title.setText(R.string.app_name);
        title.setTextSize(28f);
        title.setGravity(Gravity.CENTER);
        root.addView(title);

        TextView hint = new TextView(this);
        hint.setText(R.string.connect_hint);
        hint.setTextSize(15f);
        hint.setPadding(0, dp(12), 0, dp(16));
        root.addView(hint);

        urlInput = new EditText(this);
        urlInput.setHint(R.string.connect_url_hint);
        urlInput.setInputType(
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setSingleLine(true);
        if (prefill != null) {
            urlInput.setText(prefill);
        } else if (currentUrl != null) {
            urlInput.setText(currentUrl);
        }
        root.addView(urlInput, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        Button paste = new Button(this);
        paste.setText(R.string.paste_button);
        paste.setOnClickListener(v -> pasteFromClipboard());
        root.addView(paste, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        Button scan = new Button(this);
        scan.setText(R.string.scan_qr_button);
        scan.setOnClickListener(v ->
                startActivityForResult(new Intent(this, QrScanActivity.class), REQUEST_QR));
        root.addView(scan, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        Button connect = new Button(this);
        connect.setText(R.string.connect_button);
        connect.setOnClickListener(v -> {
            String raw = urlInput.getText().toString().trim();
            if (raw.isEmpty()) {
                Toast.makeText(this, R.string.connect_invalid, Toast.LENGTH_SHORT).show();
                return;
            }
            connect(raw);
        });
        root.addView(connect, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));

        FrameLayout wrapper = new FrameLayout(this);
        wrapper.addView(root, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(applySystemBarInsets(wrapper));
    }

    private void pasteFromClipboard() {
        ClipboardManager clipboard =
                (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (clipboard == null || !clipboard.hasPrimaryClip()) {
            Toast.makeText(this, R.string.paste_empty, Toast.LENGTH_SHORT).show();
            return;
        }
        ClipData clip = clipboard.getPrimaryClip();
        if (clip == null || clip.getItemCount() == 0) {
            Toast.makeText(this, R.string.paste_empty, Toast.LENGTH_SHORT).show();
            return;
        }
        CharSequence text = clip.getItemAt(0).coerceToText(this);
        if (text == null || text.length() == 0) {
            Toast.makeText(this, R.string.paste_empty, Toast.LENGTH_SHORT).show();
            return;
        }
        String value = text.toString().trim();
        for (String part : value.split("\\s+")) {
            if (part.startsWith("http://") || part.startsWith("https://")) {
                value = part;
                break;
            }
        }
        if (urlInput != null) {
            urlInput.setText(value);
            urlInput.setSelection(value.length());
        }
    }

    private void connect(String raw) {
        final String url = normalizeUrl(raw);
        Uri uri = Uri.parse(url);
        if (uri.getHost() == null) {
            Toast.makeText(this, R.string.connect_invalid, Toast.LENGTH_SHORT).show();
            return;
        }
        pairingHost = uri.getHost();
        currentUrl = url;
        getSharedPreferences(PREFS, MODE_PRIVATE)
                .edit()
                .putString(KEY_URL, url)
                .apply();
        ensureWebView();
        setContentView(buildWebContainer());
        clearWebViewCookies(() -> {
            if (webView != null) {
                webView.loadUrl(url);
            }
        });
    }

    /**
     * The web page fills the window; the overflow menu is a small button over
     * the empty title-bar row the web UI reserves at its top (28px on phones),
     * opposite the page's own sidebar toggle. There is no native action bar any
     * more: it duplicated the row and pushed the page's toggle out of sight.
     */
    private View buildWebContainer() {
        FrameLayout container = new FrameLayout(this);
        container.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        overflowButton = new TextView(this);
        overflowButton.setText("\u22EE");
        overflowButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        overflowButton.setGravity(Gravity.CENTER);
        overflowButton.setContentDescription(getString(R.string.menu_more));
        overflowButton.setTextColor(0xB01F1F25);
        TypedValue ripple = new TypedValue();
        if (getTheme().resolveAttribute(
                android.R.attr.selectableItemBackgroundBorderless, ripple, true)) {
            overflowButton.setBackgroundResource(ripple.resourceId);
        }
        overflowButton.setOnClickListener(this::showOverflowMenu);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                dp(40), dp(28), Gravity.TOP | Gravity.END);
        params.setMarginEnd(dp(2));
        container.addView(overflowButton, params);
        webContainer = applySystemBarInsets(container);
        return webContainer;
    }

    /** The three page actions the native action bar used to carry. */
    private void showOverflowMenu(View anchor) {
        PopupMenu menu = new PopupMenu(this, anchor);
        menu.getMenu().add(Menu.NONE, 1, Menu.NONE, R.string.menu_refresh);
        menu.getMenu().add(Menu.NONE, 2, Menu.NONE, R.string.menu_address);
        menu.getMenu().add(Menu.NONE, 3, Menu.NONE, R.string.menu_browser);
        menu.setOnMenuItemClickListener(this::onOptionsItemSelected);
        menu.show();
    }

    /**
     * Android 15+ (targetSdk 35 and up) lays the window out behind the system
     * bars whether the app asks for it or not. With the WebView as the whole
     * content its y=0 was the top of the screen, so the first row of the web UI
     * — where the sidebar toggle lives — sat behind the status bar and the old
     * native action bar and was neither visible nor tappable. The window is now
     * edge-to-edge on purpose (the same on every Android 11+ device) and the
     * content is padded by the system bar and keyboard insets: page coordinates
     * start right below the status bar and the composer stays above the
     * keyboard.
     */
    private View applySystemBarInsets(View content) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return EdgeToEdge.bind(this, content);
        }
        return content;
    }

    /** Paints the inset strips and picks status/navigation icon contrast. */
    private void applyPageChrome(String result) {
        if (result == null || result.isEmpty() || "null".equals(result)) return;
        int background;
        int foreground;
        try {
            String payload = new JSONArray("[" + result + "]").getString(0);
            JSONObject colours = new JSONObject(payload);
            JSONArray bg = colours.getJSONArray("bg");
            JSONArray fg = colours.getJSONArray("fg");
            background = Color.rgb(bg.getInt(0), bg.getInt(1), bg.getInt(2));
            foreground = Color.rgb(fg.getInt(0), fg.getInt(1), fg.getInt(2));
        } catch (Exception error) {
            return;
        }
        if (webContainer != null) {
            webContainer.setBackgroundColor(background);
        }
        if (overflowButton != null) {
            overflowButton.setTextColor((foreground & 0x00FFFFFF) | 0xB0000000);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            double luminance = (0.299 * Color.red(background)
                    + 0.587 * Color.green(background)
                    + 0.114 * Color.blue(background)) / 255.0;
            EdgeToEdge.styleSystemBars(this, luminance > 0.5);
        }
    }

    /** API 30+ only: kept in its own class so older runtimes never load it. */
    private static final class EdgeToEdge {
        static View bind(Activity activity, View content) {
            Window window = activity.getWindow();
            window.setDecorFitsSystemWindows(false);
            // Decline's web UI opens in the light theme: dark status bar icons
            // until the page reports its own colours.
            styleSystemBars(activity, true);
            content.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars()
                                | WindowInsets.Type.ime()
                                | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
            content.requestApplyInsets();
            return content;
        }

        static void styleSystemBars(Activity activity, boolean darkIcons) {
            WindowInsetsController controller =
                    activity.getWindow().getInsetsController();
            if (controller == null) return;
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            controller.setSystemBarsAppearance(darkIcons ? mask : 0, mask);
        }
    }

    /**
     * A pairing link served by the HTTPS listener stores {@code decline_mobile}
     * as a Secure cookie; Chromium then refuses the plain-HTTP listener's
     * Set-Cookie for the same name ("leave secure cookies alone") and every
     * asset request answers 401, so the app never boots. The pairing link
     * carries the token itself, so drop the jar first: the page sets a fresh
     * cookie for the listener it is actually served from.
     */
    private void clearWebViewCookies(Runnable onCleared) {
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        final boolean[] cleared = {false};
        final Runnable once = () -> {
            if (cleared[0]) return;
            cleared[0] = true;
            cookies.flush();
            onCleared.run();
        };
        cookies.removeAllCookies(removed -> once.run());
        // A WebView that never answers the callback must not leave the app blank.
        new Handler(Looper.getMainLooper()).postDelayed(once, 1000);
    }

    private String normalizeUrl(String raw) {
        String url = raw.trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "http://" + url;
        }
        return url;
    }

    // ---------------------------------------------------------------- webview

    private void ensureWebView() {
        if (webView != null) return;
        WebView.setWebContentsDebuggingEnabled(true);
        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " DeclineAndroid/1.0");
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);
        notificationBridge = new NotificationBridge(this, webView);
        webView.addJavascriptInterface(notificationBridge, "DeclineAndroid");
        webView.setWebViewClient(new DeclineWebViewClient());
        webView.setWebChromeClient(new DeclineWebChromeClient());
    }

    /** Links to other hosts open in the browser; the paired host stays here. */
    private boolean handleUri(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        if (("http".equals(scheme) || "https".equals(scheme))
                && pairingHost != null
                && pairingHost.equalsIgnoreCase(uri.getHost())) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
            // No handler for the scheme on this device.
        }
        return true;
    }

    private class DeclineWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleUri(request.getUrl());
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            // Runs before the page scripts do in practice; harmless when late
            // because the shim is idempotent and re-injected on finish.
            view.evaluateJavascript(NOTIFICATION_SHIM_JS, null);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            currentUrl = url;
            view.evaluateJavascript(NOTIFICATION_SHIM_JS, null);
            view.evaluateJavascript(PAGE_CHROME_JS, MainActivity.this::applyPageChrome);
        }

        @Override
        public void onReceivedError(
                WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                Toast.makeText(MainActivity.this, R.string.load_error, Toast.LENGTH_SHORT).show();
            }
        }

        @Override
        public void onReceivedHttpError(
                WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            // The desktop sidecar answers 401 with a static "Pair this device"
            // page when the pairing token is gone (regenerated on the desktop,
            // or the page was opened without one). That page has no app UI, so
            // fall back to the pairing screen instead of a dead end.
            if (request.isForMainFrame()
                    && errorResponse != null
                    && errorResponse.getStatusCode() == 401) {
                Toast.makeText(MainActivity.this, R.string.pairing_invalid, Toast.LENGTH_LONG).show();
                showConnect(currentUrl);
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            // Self-signed local certificate: ask once per navigation. Installing
            // the Decline CA on the phone avoids this dialog entirely.
            if (sslDialog != null && sslDialog.isShowing()) {
                handler.cancel();
                return;
            }
            String url = error.getUrl() == null ? "" : error.getUrl();
            sslDialog = new AlertDialog.Builder(MainActivity.this)
                    .setTitle(R.string.ssl_title)
                    .setMessage(getString(R.string.ssl_message, url))
                    .setPositiveButton(R.string.ssl_proceed, (dialog, which) -> handler.proceed())
                    .setNegativeButton(R.string.ssl_cancel, (dialog, which) -> handler.cancel())
                    .setOnCancelListener(dialog -> handler.cancel())
                    .show();
        }
    }

    private class DeclineWebChromeClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(
                WebView view,
                ValueCallback<Uri[]> callback,
                FileChooserParams params) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(null);
            }
            fileCallback = callback;
            Intent intent = params.createIntent();
            if (intent == null) {
                intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
            }
            try {
                startActivityForResult(intent, REQUEST_FILE);
                return true;
            } catch (Exception error) {
                fileCallback = null;
                return false;
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (NotificationBridge.isPermissionRequest(requestCode) && notificationBridge != null) {
            boolean granted = grantResults.length > 0
                    && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            notificationBridge.onPermissionResult(granted);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(
                    WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
            return;
        }
        if (requestCode == REQUEST_QR && resultCode == RESULT_OK && data != null) {
            String scanned = data.getStringExtra(QrScanActivity.EXTRA_RESULT);
            if (scanned != null) {
                String url = extractUrl(scanned);
                if (url != null) {
                    connect(url);
                } else {
                    Toast.makeText(this, R.string.connect_invalid, Toast.LENGTH_SHORT).show();
                }
            }
        }
    }

    /** First http(s) URL in a scanned QR payload, or null. */
    private static String extractUrl(String text) {
        if (text == null) return null;
        for (String part : text.trim().split("\\s+")) {
            if (part.startsWith("http://") || part.startsWith("https://")) {
                return part;
            }
        }
        return null;
    }

    // ------------------------------------------------------------------- menu

    /** Handles the overflow menu items ({@link #showOverflowMenu}). */
    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        switch (item.getItemId()) {
            case 1:
                if (webView != null) {
                    webView.reload();
                }
                return true;
            case 2:
                showConnect(currentUrl);
                return true;
            case 3:
                if (currentUrl != null) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(currentUrl)));
                    } catch (Exception ignored) {
                        // No browser installed.
                    }
                }
                return true;
            default:
                return super.onOptionsItemSelected(item);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (sslDialog != null) {
            sslDialog.dismiss();
            sslDialog = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        overflowButton = null;
        webContainer = null;
        super.onDestroy();
    }
}
