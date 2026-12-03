package io.github.kay1111a.familyreunion;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/assets/index.html";
    private static final String POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; " +
        "connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'none'; " +
        "object-src 'none'; base-uri 'none'; form-action 'none'";
    private static final int OPEN = 1, SAVE = 2;
    private WebView web;
    private FrameLayout frame;
    private AttachmentExport exports;
    private ValueCallback<Uri[]> fileCallback;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(32, 61, 50));
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return insets;
            });
        }
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::handleBack);
        openArchive();
    }

    private void openArchive() {
        web = new WebView(this);
        frame.addView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        exports = new AttachmentExport(this);
        web.addJavascriptInterface(exports, "ReunionDocuments");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                return !("https".equals(u.getScheme()) && HOST.equals(u.getHost())
                    && "/assets/index.html".equals(u.getPath()) && u.getPort() == -1);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String path = u.getPath();
                if ("GET".equals(request.getMethod()) && "https".equals(u.getScheme())
                    && HOST.equals(u.getHost()) && u.getPort() == -1
                    && path != null && path.matches("/assets/[A-Za-z0-9._/-]+") && !path.contains("..")) {
                    try {
                        String asset = path.substring("/assets/".length());
                        InputStream stream = getAssets().open("www/" + asset);
                        Map<String,String> headers = new HashMap<>();
                        headers.put("X-Content-Type-Options", "nosniff");
                        if (asset.endsWith(".html")) headers.put("Content-Security-Policy", POLICY);
                        String type = mime(asset);
                        return new WebResourceResponse(type, type.startsWith("text/") ? "UTF-8" : null,
                            200, "OK", headers, stream);
                    } catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                frame.removeView(view);
                exports.close();
                view.destroy();
                web = null;
                if (!isFinishing()) new AlertDialog.Builder(MainActivity.this)
                    .setMessage("Android closed the archive view. Reopen your saved reunion folders?")
                    .setPositiveButton("Reopen", (d, w) -> openArchive())
                    .setNegativeButton("Close", (d, w) -> finish()).setCancelable(false).show();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                String accept = String.join(",", params.getAcceptTypes()).toLowerCase(Locale.ROOT);
                String type = accept.contains("xlsx") || accept.contains("spreadsheet") ? AttachmentExport.XLSX :
                    accept.contains("image") ? "image/*" : "*/*";
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type);
                try { startActivityForResult(intent, OPEN); }
                catch (ActivityNotFoundException e) { fileCallback.onReceiveValue(null); fileCallback = null; }
                return true;
            }
        });
        web.loadUrl(HOME);
    }

    private static String mime(String name) {
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".woff2")) return "font/woff2";
        if (name.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }
    void chooseDestination(String name, String type) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(type).putExtra(Intent.EXTRA_TITLE, name);
        try { startActivityForResult(intent, SAVE); }
        catch (ActivityNotFoundException e) { exports.complete("Unable to open the Android file picker."); }
    }
    void notifyExport(String result) {
        if (web != null) web.evaluateJavascript("window.familyReunionAndroid?.finished(" +
            org.json.JSONObject.quote(result) + ")", null);
    }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (code == OPEN && fileCallback != null) {
            fileCallback.onReceiveValue(uri == null ? null : new Uri[]{uri});
            fileCallback = null;
        } else if (code == SAVE && exports != null) exports.writeTo(uri);
    }
    private void handleBack() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("!!window.familyReunionAndroid?.back()", handled -> {
            if ("true".equals(handled)) return;
            if (web != null && web.canGoBack()) web.goBack();
            else finish();
        });
    }
    @Override public void onBackPressed() { handleBack(); }
    @Override protected void onDestroy() {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        if (exports != null) exports.close();
        if (web != null) { frame.removeView(web); web.destroy(); }
        super.onDestroy();
    }
}
