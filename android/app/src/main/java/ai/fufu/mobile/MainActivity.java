package ai.fufu.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.net.http.SslError;

import java.net.URI;
import java.util.Locale;

/**
 * 芙芙 · Android 原生 WebView 壳。
 *
 * 本文件只负责：保存服务器地址、承载官方手机网页、处理返回键/外链/错误重试。
 * 不包含模型密钥或账户数据库；登录、邀请码、同步、版权与首用声明全部由电脑网关的网页提供。
 * 源码遵循 Fufu Public Source Non-Commercial License 1.0，版权归 GitHub JJJJJJJJaz。
 */
public class MainActivity extends Activity {
    private static final String PREFS = "fufu_mobile_prefs";
    private static final String KEY_SERVER = "server_url";
    private static final String REPO_URL = "https://github.com/JJJJJJJJaz/fufu-local-ai";
    private static final String VERSION = "0.1.0";

    private WebView webView;
    private View setupView;
    private View errorView;
    private EditText serverInput;
    private TextView setupStatus;
    private TextView errorDetail;
    private ProgressBar progress;
    private SharedPreferences prefs;
    private String currentServer = "";
    private String currentHost = "";

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void pad(View v, int left, int top, int right, int bottom) {
        v.setPadding(dp(left), dp(top), dp(right), dp(bottom));
    }

    private TextView textView(String text, float sizeSp, int color, int style) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(sizeSp);
        tv.setTextColor(color);
        if (style != 0) tv.setTypeface(Typeface.DEFAULT, style);
        tv.setLineSpacing(dp(2), 1.12f);
        return tv;
    }

    private LinearLayout.LayoutParams matchWrap(int topMargin) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(topMargin);
        return p;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(16f);
        b.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        b.setTextColor(primary ? Color.parseColor("#061E35") : getColor(R.color.fufu_cyan_strong));
        b.setBackgroundResource(primary ? R.drawable.bg_button_primary : R.drawable.bg_button_ghost);
        b.setStateListAnimator(null);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setGravity(Gravity.CENTER);
        b.setPadding(dp(16), dp(15), dp(16), dp(15));
        b.setBackgroundTintList(null);
        b.setFocusable(true);
        return b;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundResource(R.drawable.bg_setup);
        root.setFitsSystemWindows(true);

        // 原生顶栏：品牌 + 刷新 + 服务器设置
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setBackgroundResource(R.drawable.bg_toolbar);
        pad(toolbar, 18, 8, 8, 8);
        ImageView brandLogo = new ImageView(this);
        brandLogo.setImageResource(R.drawable.fufu_logo);
        brandLogo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        brandLogo.setContentDescription("芙芙图标");
        LinearLayout.LayoutParams logoLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        logoLp.rightMargin = dp(9);
        toolbar.addView(brandLogo, logoLp);
        LinearLayout brand = new LinearLayout(this);
        brand.setOrientation(LinearLayout.VERTICAL);
        TextView brandName = textView("芙芙", 23f, getColor(R.color.fufu_pearl), Typeface.BOLD);
        brandName.setTypeface(Typeface.create("serif", Typeface.BOLD));
        brandName.setLetterSpacing(0.10f);
        brand.addView(brandName);
        TextView brandSub = textView(getString(R.string.brand_sub), 8.5f, getColor(R.color.fufu_cyan), Typeface.NORMAL);
        brandSub.setLetterSpacing(0.15f);
        brand.addView(brandSub);
        toolbar.addView(brand, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView refresh = textView(getString(R.string.toolbar_refresh), 13f, getColor(R.color.fufu_soft), Typeface.NORMAL);
        refresh.setGravity(Gravity.CENTER);
        refresh.setClickable(true);
        refresh.setFocusable(true);
        refresh.setBackgroundResource(R.drawable.bg_button_ghost);
        pad(refresh, 13, 8, 13, 8);
        refresh.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { onRefreshPressed(); } });
        toolbar.addView(refresh);

        TextView serverBtn = textView(getString(R.string.toolbar_server), 13f, getColor(R.color.fufu_cyan_strong), Typeface.BOLD);
        serverBtn.setGravity(Gravity.CENTER);
        serverBtn.setClickable(true);
        serverBtn.setFocusable(true);
        pad(serverBtn, 14, 8, 10, 8);
        serverBtn.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { showSetup(serverInput.getText().toString().trim().isEmpty() ? currentServer : serverInput.getText().toString().trim()); } });
        toolbar.addView(serverBtn);
        root.addView(toolbar, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setIndeterminate(false);
        progress.setProgressTintList(ColorStateList.valueOf(getColor(R.color.fufu_cyan)));
        progress.setVisibility(View.GONE);
        root.addView(progress, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(3)));

        FrameLayout content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        // WebView：现代 Chromium，持久化登录态与站点数据
        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(getColor(R.color.fufu_navy));
        webView.setVisibility(View.GONE);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSafeBrowsingEnabled(true);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " FufuAndroid/" + VERSION);
        CookieManager.getInstance().setAcceptCookie(true);
        webView.setWebViewClient(new FufuWebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                if (newProgress >= 100) progress.setVisibility(View.GONE);
            }
        });
        content.addView(webView);

        setupView = buildSetupView();
        content.addView(setupView);
        errorView = buildErrorView();
        errorView.setVisibility(View.GONE);
        content.addView(errorView);

        String saved = prefs.getString(KEY_SERVER, "");
        String initial = saved.trim().isEmpty() ? getString(R.string.default_server_url).trim() : saved.trim();
        String normalized = normalizeServer(initial);
        if (normalized == null) {
            showSetup("");
        } else {
            serverInput.setText(normalized);
            loadServer(normalized);
        }
    }

    private View buildSetupView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setLayoutParams(new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        pad(box, 24, 36, 24, 28);
        scroll.addView(box, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.WRAP_CONTENT));

        ImageView heroLogo = new ImageView(this);
        heroLogo.setImageResource(R.drawable.fufu_logo);
        heroLogo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        heroLogo.setContentDescription("芙芙");
        box.addView(heroLogo, new LinearLayout.LayoutParams(dp(108), dp(108)));
        TextView hero = textView("芙芙", 42f, getColor(R.color.fufu_pearl), Typeface.BOLD);
        hero.setTypeface(Typeface.create("serif", Typeface.BOLD));
        hero.setGravity(Gravity.CENTER);
        hero.setLetterSpacing(0.12f);
        box.addView(hero, matchWrap(13));
        TextView kicker = textView("FUFU  ·  LOCAL  AI", 10f, getColor(R.color.fufu_cyan), Typeface.BOLD);
        kicker.setGravity(Gravity.CENTER);
        kicker.setLetterSpacing(0.18f);
        kicker.setPadding(dp(6), 0, 0, 0);
        box.addView(kicker, matchWrap(5));
        TextView tagline = textView(getString(R.string.setup_tagline), 17f, getColor(R.color.fufu_soft), Typeface.NORMAL);
        tagline.setGravity(Gravity.CENTER);
        box.addView(tagline, matchWrap(17));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_card);
        pad(card, 23, 25, 23, 23);
        TextView title = textView(getString(R.string.setup_title), 24f, getColor(R.color.fufu_pearl), Typeface.BOLD);
        card.addView(title);
        TextView body = textView(getString(R.string.setup_body), 14f, getColor(R.color.fufu_soft), Typeface.NORMAL);
        body.setLineSpacing(dp(3), 1.18f);
        card.addView(body, matchWrap(10));
        TextView label = textView(getString(R.string.server_label), 12f, getColor(R.color.fufu_cyan_strong), Typeface.BOLD);
        label.setLetterSpacing(0.06f);
        card.addView(label, matchWrap(22));

        serverInput = new EditText(this);
        serverInput.setTextSize(15f);
        serverInput.setTextColor(getColor(R.color.fufu_pearl));
        serverInput.setHintTextColor(Color.parseColor("#7894B2"));
        serverInput.setHint(getString(R.string.server_hint));
        serverInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        serverInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        serverInput.setSingleLine(true);
        serverInput.setSelectAllOnFocus(false);
        serverInput.setBackgroundResource(R.drawable.bg_input);
        pad(serverInput, 15, 14, 15, 14);
        serverInput.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) { connectClicked(); return true; }
                return false;
            }
        });
        card.addView(serverInput, matchWrap(8));

        Button connect = button(getString(R.string.connect), true);
        connect.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { connectClicked(); } });
        card.addView(connect, matchWrap(19));

        setupStatus = textView(getString(R.string.setup_hint), 12f, getColor(R.color.fufu_soft), Typeface.NORMAL);
        setupStatus.setGravity(Gravity.CENTER);
        setupStatus.setLineSpacing(dp(3), 1.15f);
        card.addView(setupStatus, matchWrap(15));
        LinearLayout.LayoutParams cardLp = matchWrap(30);
        cardLp.leftMargin = dp(8);
        cardLp.rightMargin = dp(8);
        box.addView(card, cardLp);

        TextView footer = textView(getString(R.string.footer_license), 11.5f, Color.parseColor("#8FAACA"), Typeface.NORMAL);
        footer.setGravity(Gravity.CENTER);
        footer.setLineSpacing(dp(4), 1.1f);
        footer.setClickable(true);
        footer.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { openExternal(Uri.parse(REPO_URL)); } });
        box.addView(footer, matchWrap(25));
        return scroll;
    }

    private View buildErrorView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setLayoutParams(new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        scroll.setFillViewport(true);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        pad(box, 32, 60, 32, 32);
        scroll.addView(box, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.WRAP_CONTENT));

        TextView orb = textView("≈", 52f, getColor(R.color.fufu_cyan), Typeface.BOLD);
        orb.setGravity(Gravity.CENTER);
        box.addView(orb);
        TextView title = textView(getString(R.string.error_title), 28f, getColor(R.color.fufu_pearl), Typeface.BOLD);
        title.setGravity(Gravity.CENTER);
        box.addView(title, matchWrap(12));
        TextView body = textView(getString(R.string.error_body), 14.5f, getColor(R.color.fufu_soft), Typeface.NORMAL);
        body.setGravity(Gravity.CENTER);
        body.setLineSpacing(dp(4), 1.15f);
        box.addView(body, matchWrap(14));
        errorDetail = textView("", 11f, getColor(R.color.fufu_rose), Typeface.NORMAL);
        errorDetail.setTypeface(Typeface.MONOSPACE);
        errorDetail.setGravity(Gravity.CENTER);
        errorDetail.setLineSpacing(dp(3), 1.1f);
        box.addView(errorDetail, matchWrap(16));

        Button retry = button(getString(R.string.retry), true);
        retry.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { String target = currentServer.isEmpty() ? normalizeServer(serverInput.getText().toString()) : currentServer; if (target == null) showSetup(""); else loadServer(target); } });
        LinearLayout.LayoutParams retryLp = matchWrap(26);
        retryLp.leftMargin = dp(12);
        retryLp.rightMargin = dp(12);
        box.addView(retry, retryLp);
        Button change = button(getString(R.string.change_server), false);
        change.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { showSetup(currentServer.isEmpty() ? serverInput.getText().toString() : currentServer); } });
        LinearLayout.LayoutParams changeLp = matchWrap(10);
        changeLp.leftMargin = dp(12);
        changeLp.rightMargin = dp(12);
        box.addView(change, changeLp);

        TextView about = textView("免费公开源代码 · 非商业许可 · © JJJJJJJJaz", 11.5f, Color.parseColor("#8FAACA"), Typeface.NORMAL);
        about.setGravity(Gravity.CENTER);
        about.setClickable(true);
        about.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { new AlertDialog.Builder(MainActivity.this).setTitle(getString(R.string.lic_title)).setMessage(getString(R.string.lic_text)).setPositiveButton("知道了", null).setNeutralButton("官方仓库", new android.content.DialogInterface.OnClickListener() { @Override public void onClick(android.content.DialogInterface d, int w) { openExternal(Uri.parse(REPO_URL)); } }).show(); } });
        box.addView(about, matchWrap(26));
        return scroll;
    }

    private String normalizeServer(String raw) {
        if (raw == null) return null;
        String value = raw.trim();
        if (value.isEmpty() || value.length() > 2000) return null;
        if (!value.matches("(?i)^[a-z][a-z0-9+.-]*://.*")) {
            boolean local = value.matches("^(\\d{1,3}\\.){3}\\d{1,3}(:\\d+)?(/.*)?$") || value.matches("(?i)^(localhost|127\\.0\\.0\\.1)(:\\d+)?(/.*)?$") || value.endsWith(".local") || value.contains(".local:");
            value = (local ? "http://" : "https://") + value;
        }
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (!("http".equals(scheme) || "https".equals(scheme)) || uri.getHost() == null || uri.getHost().isEmpty()) return null;
            while (value.endsWith("/") && value.length() > (scheme + "://").length() + 1) value = value.substring(0, value.length() - 1);
            return value;
        } catch (Exception ignored) { return null; }
    }

    private void connectClicked() {
        String normalized = normalizeServer(serverInput.getText() == null ? "" : serverInput.getText().toString());
        if (normalized == null) {
            setupStatus.setText(getString(R.string.url_invalid));
            setupStatus.setTextColor(getColor(R.color.fufu_rose));
            return;
        }
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(serverInput.getWindowToken(), 0);
        prefs.edit().putString(KEY_SERVER, normalized).apply();
        serverInput.setText(normalized);
        setupStatus.setText(getString(R.string.setup_hint));
        setupStatus.setTextColor(getColor(R.color.fufu_soft));
        loadServer(normalized);
    }

    private void loadServer(String url) {
        currentServer = url;
        try { currentHost = new URI(url).getHost(); } catch (Exception ignored) { currentHost = ""; }
        setupView.setVisibility(View.GONE);
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        progress.setVisibility(View.VISIBLE);
        progress.setProgress(0);
        webView.loadUrl(url);
    }

    private void showSetup(String value) {
        webView.stopLoading();
        webView.setVisibility(View.GONE);
        errorView.setVisibility(View.GONE);
        setupView.setVisibility(View.VISIBLE);
        progress.setVisibility(View.GONE);
        if (value == null) value = "";
        serverInput.setText(value);
        serverInput.setSelection(serverInput.getText().length());
        setupStatus.setText(getString(R.string.setup_hint));
        setupStatus.setTextColor(getColor(R.color.fufu_soft));
    }

    private void showError(String message) {
        progress.setVisibility(View.GONE);
        webView.setVisibility(View.GONE);
        setupView.setVisibility(View.GONE);
        errorView.setVisibility(View.VISIBLE);
        errorDetail.setText(message == null ? "" : message);
    }

    private void onRefreshPressed() {
        if (errorView.getVisibility() == View.VISIBLE) {
            if (!currentServer.isEmpty()) loadServer(currentServer);
        } else if (webView.getVisibility() == View.VISIBLE) {
            webView.reload();
        }
    }

    private void openExternal(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) { /* 设备没有浏览器时静默失败，不崩溃 */ }
    }

    private class FufuWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) return true;
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost();
            if (("http".equals(scheme) || "https".equals(scheme)) && !currentHost.isEmpty() && host.equalsIgnoreCase(currentHost)) return false;
            openExternal(uri);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            progress.setVisibility(View.VISIBLE);
            progress.setProgress(Math.max(5, progress.getProgress()));
            errorView.setVisibility(View.GONE);
            setupView.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            progress.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request != null && request.isForMainFrame()) {
                String desc = error == null || error.getDescription() == null ? "" : error.getDescription().toString();
                String code = error == null ? "" : "错误代码 " + error.getErrorCode() + " · ";
                showError(code + desc + "\n" + currentServer);
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            showError("TLS 证书校验失败 · 请确认服务器地址正确\n" + currentServer);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        if ((setupView.getVisibility() == View.VISIBLE || errorView.getVisibility() == View.VISIBLE) && !currentServer.isEmpty()) {
            loadServer(currentServer);
            return;
        }
        // 在聊天首页按返回只把芙芙放入后台，不销毁 WebView 登录态。
        moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
        super.onDestroy();
    }
}
