package io.langya.moffmusic;

import java.util.ArrayList;
import java.util.List;

import android.content.*;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import org.json.JSONObject;

public final class MainActivity extends ComponentActivity {
    private static final int STARTUP_TIMEOUT_MS = 30000;
    private FrameLayout root;
    private WebView web;
    private Button retry;
    private String origin;
    private ValueCallback<Uri[]> chooser;
    private final ActivityResultLauncher<Intent> picker = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), result -> filesSelected(result.getResultCode(), result.getData()));
    private boolean started;
    private final Runnable timeout = () -> showFailure("啟動時間過長，請確認 Android System WebView 已更新。");

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.surface));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bounds = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                view.setPadding(bounds.left, bounds.top, bounds.right, bounds.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { back(); }
        });
        if (WebView.getCurrentWebViewPackage() == null) {
            showFailure("請安裝或啟用 Android System WebView。");
            return;
        }
        var loading = new LinearLayout(this);
        loading.setGravity(Gravity.CENTER);
        loading.setOrientation(LinearLayout.VERTICAL);
        var logo = new ImageView(this);
        logo.setImageResource(R.drawable.icon);
        int size = Math.round(getResources().getDisplayMetrics().density * 80);
        loading.addView(logo, size, size);
        var label = new TextView(this);
        label.setText(R.string.app_name);
        label.setTextSize(20);
        label.setPadding(0, size / 6, 0, 0);
        loading.addView(label);
        root.addView(loading);
        root.postDelayed(timeout, STARTUP_TIMEOUT_MS);
        RuntimeHost.launch(getApplicationContext()).whenCompleteAsync((server, failure) -> {
            if (isDestroyed()) return;
            if (failure != null) {
                showFailure("無法啟動本機服務，請確認裝置儲存空間後重新開啟。");
                return;
            }
            open(server);
        }, getMainExecutor());
    }

    private void open(RuntimeHost.Endpoint server) {
        origin = server.origin();
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.surface));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        web.addJavascriptInterface(new Controls(), "MoffAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri.toString();
                if (url.startsWith(origin + "/")) return false;
                if (request.isForMainFrame() && request.hasGesture() &&
                        (url.equals("https://github.com/LangYa466/MoffMusic/releases") ||
                         url.equals("https://amllhub.bikonoo.com/") ||
                         url.equals("https://amll-ttml-tool.stevexmh.net/"))) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException e) {
                        Toast.makeText(MainActivity.this, "找不到可開啟連結的瀏覽器。", Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri.toString().startsWith(origin + "/") || (!request.isForMainFrame() && "https".equals(uri.getScheme()))) {
                    return null;
                }
                return new WebResourceResponse("text/plain", "utf-8", null);
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showFailure("無法開啟播放器，請重新載入。");
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showFailure("無法連線至本機服務，請重新載入。");
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                chooser = null;
                root.removeView(view);
                view.destroy();
                web = null;
                stopService(new Intent(MainActivity.this, PlaybackService.class));
                showFailure("播放器已停止，請重新載入。");
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    picker.launch(open);
                } catch (ActivityNotFoundException e) {
                    chooser = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "找不到系統檔案選擇器。", Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        root.addView(web, 0);
        RuntimeHost.onAccountChanged = () -> evaluate("window.dispatchEvent(new Event('moff-account'))");
        PlaybackService.command = (action, value) -> evaluate("window.moffCommand?.(" + JSONObject.quote(action) + "," + value + ")");
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptThirdPartyCookies(web, false);
        cookies.setCookie(origin, "moff_app=" + server.key() + "; Path=/; HttpOnly; SameSite=Strict", ok -> {
            if (isDestroyed() || web == null) return;
            if (ok) web.loadUrl(origin + "/");
            else showFailure("無法初始化播放器，請重新開啟。");
        });
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        evaluate("window.dispatchEvent(new Event('moff-appearance'))");
    }

    private final class Controls {
        @JavascriptInterface public boolean systemDark() {
            int mode = getResources().getConfiguration().uiMode;
            return (mode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        }

        @JavascriptInterface public void ready() {
            runOnUiThread(() -> {
                if (web == null || started) return;
                started = true;
                root.removeCallbacks(timeout);
                retry = null;
                web.setVisibility(View.VISIBLE);
                web.bringToFront();
                root.removeViews(0, root.getChildCount() - 1);
            });
        }

        @JavascriptInterface public void theme(boolean dark) {
            runOnUiThread(() -> {
                if (web == null) return;
                int color = dark ? 0xff19191b : 0xffffffff;
                root.setBackgroundColor(color);
                if (Build.VERSION.SDK_INT >= 30) {
                    int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : flags, flags);
                } else {
                    getWindow().setStatusBarColor(color);
                    getWindow().setNavigationBarColor(color);
                    root.setSystemUiVisibility(dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
                }
            });
        }

        @JavascriptInterface public void publish(String message) {
            runOnUiThread(() -> {
                if (web != null) PlaybackService.publish(MainActivity.this, message);
            });
        }
    }

    private void filesSelected(int result, Intent data) {
        if (chooser == null) return;
        List<Uri> files = new ArrayList<>();
        if (result == RESULT_OK && data != null) {
            ClipData items = data.getClipData();
            if (items == null) files.add(data.getData());
            else for (int i = 0; i < items.getItemCount(); i++) files.add(items.getItemAt(i).getUri());
            files.removeIf(uri -> uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()));
        }
        chooser.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
        chooser = null;
    }

    private void showFailure(String message) {
        root.removeCallbacks(timeout);
        if (web != null) web.setVisibility(View.GONE);
        if (retry == null) {
            retry = new Button(this);
            retry.setOnClickListener(view -> recreate());
            root.addView(retry, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT));
        }
        retry.setText(getString(R.string.retry, message));
    }

    private void evaluate(String action) {
        if (web != null) web.evaluateJavascript(action, null);
    }

    private void back() {
        if (!started || web == null || retry != null) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript("window.moffBack()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override protected void onDestroy() {
        root.removeCallbacks(timeout);
        if (chooser != null) chooser.onReceiveValue(null);
        RuntimeHost.onAccountChanged = null;
        PlaybackService.command = null;
        stopService(new Intent(this, PlaybackService.class));
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
