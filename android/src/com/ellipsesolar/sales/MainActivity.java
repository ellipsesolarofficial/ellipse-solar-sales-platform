package com.ellipsesolar.sales;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Opens the live sales portal full screen. No rates or portal code are stored in the app, so
 * every push to the portal reaches it without a new APK. The app only adds what a WebView
 * lacks: saving and sharing PDFs (called from public/app-bridge.js), opening WhatsApp, and a
 * retry screen.
 */
public class MainActivity extends Activity {
    private static final String PDF = "application/pdf";

    private String portal;
    private WebView web;
    private View offline;
    private boolean loadFailed;
    private Runnable afterPermission;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        portal = getString(R.string.portal_url);

        FrameLayout root = new FrameLayout(this);
        root.setFitsSystemWindows(true); // stay clear of the status bar and the keyboard
        web = createWebView();
        offline = createOfflineView();
        root.addView(web);
        root.addView(offline);
        setContentView(root);

        web.loadUrl(portal);
    }

    private WebView createWebView() {
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        WebView view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true); // WhatsApp opens through window.open
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        view.setWebViewClient(new PortalClient());
        view.setWebChromeClient(new Dialogs());
        view.addJavascriptInterface(new Bridge(), "EllipseApp");
        return view;
    }

    private View createOfflineView() {
        int space = Math.round(24 * getResources().getDisplayMetrics().density);
        TextView title = new TextView(this);
        title.setText(R.string.offline_title);
        title.setTextSize(22);
        title.setTextColor(0xFF2C3345);
        title.setGravity(Gravity.CENTER);
        TextView text = new TextView(this);
        text.setText(R.string.offline_text);
        text.setTextSize(16);
        text.setTextColor(0xFF5A6376);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, space / 2, 0, space);
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(v -> web.reload());

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(space, space, space, space);
        box.setBackgroundColor(0xFFFFFFFF);
        box.setClickable(true); // keep taps off the page behind
        box.addView(title);
        box.addView(text);
        box.addView(retry, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        box.setVisibility(View.GONE);
        return box;
    }

    private void showOffline() {
        loadFailed = true;
        offline.setVisibility(View.VISIBLE);
    }

    private class PortalClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (url.toString().startsWith(portal)) return false;
            openOutside(url);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            loadFailed = false;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!loadFailed) offline.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (isNeeded(request)) showOffline();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (isNeeded(request)) showOffline();
        }

        // The page may come from the cache while its code or rates.json cannot load.
        private boolean isNeeded(WebResourceRequest request) {
            String path = String.valueOf(request.getUrl().getPath());
            return request.isForMainFrame() || path.endsWith(".js") || path.endsWith(".json");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate(); // Android stopped the page to free memory: open a fresh one
            return true;
        }
    }

    private class Dialogs extends WebChromeClient {
        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            if (isFinishing()) return false;
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, null)
                    .setOnDismissListener(d -> result.confirm())
                    .show();
            return true;
        }
    }

    /** window.EllipseApp in the page. These calls arrive on a background thread. */
    private class Bridge {
        @JavascriptInterface
        public void savePdf(String base64, String filename) {
            storePdf(base64, filename, (uri, name) -> new AlertDialog.Builder(MainActivity.this)
                    .setTitle(R.string.saved_title)
                    .setMessage(getString(R.string.saved_text, name))
                    .setPositiveButton(R.string.share, (d, w) -> share(uri, null))
                    .setNeutralButton(R.string.open, (d, w) -> open(uri))
                    .setNegativeButton(R.string.close, null)
                    .show());
        }

        @JavascriptInterface
        public void sharePdf(String base64, String filename, String text) {
            storePdf(base64, filename, (uri, name) -> share(uri, text));
        }
    }

    private interface Stored {
        void done(Uri uri, String name);
    }

    private void storePdf(String base64, String filename, Stored next) {
        Runnable store = () -> {
            String name = cleanName(filename);
            Uri uri = null;
            try {
                uri = writeToDownloads(Base64.decode(base64, Base64.DEFAULT), name);
            } catch (IOException | RuntimeException e) {
                android.util.Log.e("EllipseSolar", "PDF not saved", e);
            }
            Uri saved = uri;
            String savedName = saved == null ? name : savedName(saved, name);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                if (saved == null) toast(R.string.save_failed);
                else next.done(saved, savedName);
            });
        };
        if (Build.VERSION.SDK_INT <= 28 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            runOnUiThread(() -> {
                afterPermission = store;
                requestPermissions(new String[] {Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
            });
        } else {
            store.run();
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        Runnable store = afterPermission;
        afterPermission = null;
        if (store == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) new Thread(store).start();
        else toast(R.string.save_failed);
    }

    private Uri writeToDownloads(byte[] pdf, String name) throws IOException {
        ContentResolver resolver = getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.MIME_TYPE, PDF);
        Uri uri;
        if (Build.VERSION.SDK_INT >= 29) {
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        } else {
            File folder = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            folder.mkdirs();
            File file = new File(folder, name);
            String base = name.substring(0, name.length() - 4);
            for (int i = 1; file.exists(); i++) file = new File(folder, base + " (" + i + ").pdf");
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, file.getName());
            values.put(MediaStore.MediaColumns.DATA, file.getPath());
            uri = resolver.insert(MediaStore.Files.getContentUri("external"), values);
        }
        if (uri == null) throw new IOException("No place in Downloads");
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new IOException("Downloads cannot be written");
            out.write(pdf);
        } catch (IOException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
        return uri;
    }

    // Android adds (1), (2) when the name is already in Downloads.
    private String savedName(Uri uri, String wanted) {
        String[] column = {MediaStore.MediaColumns.DISPLAY_NAME};
        try (Cursor row = getContentResolver().query(uri, column, null, null, null)) {
            return row != null && row.moveToFirst() && row.getString(0) != null ? row.getString(0) : wanted;
        } catch (RuntimeException e) {
            return wanted;
        }
    }

    private static String cleanName(String filename) {
        String name = filename == null ? "" : filename.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (name.toLowerCase().endsWith(".pdf")) name = name.substring(0, name.length() - 4);
        if (name.length() > 100) name = name.substring(0, 100);
        return (name.isEmpty() ? "document" : name) + ".pdf";
    }

    private void share(Uri uri, String text) {
        Intent send = new Intent(Intent.ACTION_SEND).setType(PDF).putExtra(Intent.EXTRA_STREAM, uri);
        if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
        send.setClipData(ClipData.newRawUri(null, uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        start(Intent.createChooser(send, null));
    }

    private void open(Uri uri) {
        start(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, PDF)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }

    private void openOutside(Uri url) {
        String scheme = String.valueOf(url.getScheme());
        if (scheme.matches("https?|tel|mailto|whatsapp")) start(new Intent(Intent.ACTION_VIEW, url));
    }

    private void start(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            toast(R.string.no_app);
        }
    }

    private void toast(int text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true); // keep a half-filled form
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume(); // the page sees this and looks for a newer version
        if (offline.getVisibility() == View.VISIBLE) web.reload();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
