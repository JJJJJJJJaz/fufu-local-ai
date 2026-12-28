package ai.fufu.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.ProgressDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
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
import android.webkit.JavascriptInterface;
import android.util.Base64;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.net.http.SslError;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.NoSuchProviderException;
import java.security.InvalidAlgorithmParameterException;
import java.security.ProviderException;
import java.util.Locale;

import org.json.JSONObject;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

/**
 * 芙芙 · Android 原生 WebView 壳。
 *
 * 本文件只负责：保存服务器地址、承载官方手机网页、处理返回键/外链/错误重试。
 * 不包含模型密钥或账户数据库；登录、邀请码、同步、版权与首用声明全部由电脑网关的网页提供。
 * 源码遵循 AGPL-3.0-or-later 或商业双许可，版权归 GitHub JJJJJJJJaz。
 */
public class MainActivity extends Activity {
    private static final String PREFS = "fufu_mobile_prefs";
    private static final String KEY_SERVER = "server_url";
    private static final int REQ_SCAN_CONNECT = 0x51;
    private static final String REPO_URL = "https://github.com/JJJJJJJJaz/fufu-local-ai";
    private static final String VERSION = "0.3.4";
    private static final String KEY_SKIPPED_UPDATE_CODE = "skipped_update_version_code";
    private static final long UPDATE_CHECK_COOLDOWN_MS = 30_000L;
    private static final long UPDATE_LATER_COOLDOWN_MS = 30 * 60_000L;
    private static final long UPDATE_SUPPRESS_AFTER_INSTALL_LAUNCH_MS = 5 * 60_000L;
    private static final long MAX_UPDATE_APK_BYTES = 100L * 1024 * 1024;
    private static final String KEY_ADMIN_CREDENTIAL_ID = "admin_trusted_credential_id";
    private static final String KEY_ADMIN_KEY_STRONGBOX = "admin_trusted_key_strongbox";
    private static final String ADMIN_KEY_ALIAS = "fufu_admin_device_v1";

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
    private boolean updateCheckRunning = false;
    private boolean updateDownloading = false;
    private long lastUpdateCheckAt = 0;
    private long laterUpdateCode = -1;
    private long laterUpdateUntil = 0;
    private long suppressUpdateUntil = 0;
    private AlertDialog updateDialog = null;
    private ProgressDialog updateProgress = null;
    private File pendingInstallFile = null;
    private String pendingInstallVersion = "";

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

    // ============================ 管理员可信设备：AndroidKeyStore（v0.8） ============================
    // 私钥只存在 AndroidKeyStore，不导出、不写 App 文件、不上传。服务端只得到 SPKI 公钥与 DER 签名。
    private synchronized KeyPair getOrCreateAdminDeviceKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
        if (ks.containsAlias(ADMIN_KEY_ALIAS)) {
            java.security.Key existing = ks.getKey(ADMIN_KEY_ALIAS, null);
            if (existing instanceof PrivateKey && ks.getCertificate(ADMIN_KEY_ALIAS) != null) {
                return new KeyPair(ks.getCertificate(ADMIN_KEY_ALIAS).getPublicKey(), (PrivateKey) existing);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                KeyPairGenerator strong = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
                KeyGenParameterSpec.Builder sb = new KeyGenParameterSpec.Builder(ADMIN_KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
                    .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setUserAuthenticationRequired(false);
                try { sb.setIsStrongBoxBacked(true); } catch (Throwable ignored) { /* 厂商实现不支持时退回普通 Keystore */ }
                try {
                    strong.initialize(sb.build());
                    KeyPair kp = strong.generateKeyPair();
                    prefs.edit().putBoolean(KEY_ADMIN_KEY_STRONGBOX, true).apply();
                    return kp;
                } catch (ProviderException | InvalidAlgorithmParameterException strongUnavailable) { /* fall through to normal AndroidKeyStore */ }
            } catch (Exception ignored) { /* fallback below */ }
        }
        KeyPairGenerator normal = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
        normal.initialize(new KeyGenParameterSpec.Builder(ADMIN_KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(false).build());
        KeyPair kp = normal.generateKeyPair();
        prefs.edit().putBoolean(KEY_ADMIN_KEY_STRONGBOX, false).apply();
        return kp;
    }

    public final class FufuNativeBridge {
        @JavascriptInterface public String getCredentialId() { return prefs.getString(KEY_ADMIN_CREDENTIAL_ID, ""); }
        @JavascriptInterface public String getPublicKeySpki() {
            try { return Base64.encodeToString(getOrCreateAdminDeviceKey().getPublic().getEncoded(), Base64.NO_WRAP); } catch (Throwable e) { return ""; }
        }
        @JavascriptInterface public String signBase64(String payloadBase64) {
            try {
                byte[] data = Base64.decode(payloadBase64, Base64.DEFAULT);
                Signature signer = Signature.getInstance("SHA256withECDSA");
                signer.initSign(getOrCreateAdminDeviceKey().getPrivate()); signer.update(data);
                return Base64.encodeToString(signer.sign(), Base64.NO_WRAP);
            } catch (Throwable e) { return ""; }
        }
        @JavascriptInterface public String getKeyProtection() { return prefs.getBoolean(KEY_ADMIN_KEY_STRONGBOX, false) ? "AndroidKeyStore StrongBox 请求已成功" : "AndroidKeyStore（未确认 StrongBox）"; }
        @JavascriptInterface public String getAppVersion() { return installedVersionName() + "（" + installedVersionCode() + "）"; }
        /** 手机设置页「检查更新」：绕过自动检查冷却与被忽略版本，始终给出明确结果；发现新版显示原生下载/校验/安装确认对话框。 */
        @JavascriptInterface public void checkForUpdatesNow() { runOnUiThread(new Runnable() { @Override public void run() { maybeCheckForUpdate(true); } }); }
        /** 原顶部「服务器」：从设置按需打开；仍使用原生已保存的服务器配置页，不被网页读取或改写任意 URL。 */
        @JavascriptInterface public void openServerSettings() { runOnUiThread(new Runnable() { @Override public void run() { showSetup(currentServer.isEmpty() ? serverInput.getText().toString().trim() : currentServer); } }); }
        @JavascriptInterface public void reloadFromServer() { runOnUiThread(new Runnable() { @Override public void run() { if (webView != null) webView.reload(); } }); }
        @JavascriptInterface public void openAdminPairingDialog() { runOnUiThread(new Runnable() { @Override public void run() { openAdminPairingDialogNative(); } }); }
    }

    private String readConnectionText(HttpURLConnection conn) throws Exception {
        InputStream stream; try { stream = conn.getInputStream(); } catch (IOException e) { stream = conn.getErrorStream(); }
        if (stream == null) return "";
        try { return new String(readAll(stream), StandardCharsets.UTF_8); } finally { stream.close(); }
    }
    private byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    private void pairAdminDeviceNative(String raw) {
        final String value = raw == null ? "" : raw.trim();
        final String server = currentServer == null ? "" : currentServer.trim();
        if (server.isEmpty()) { android.widget.Toast.makeText(this, "请先配置并连接你的电脑服务器", android.widget.Toast.LENGTH_LONG).show(); return; }
        android.widget.Toast.makeText(this, "正在生成设备密钥并配对…", android.widget.Toast.LENGTH_SHORT).show();
        new Thread(new Runnable() { @Override public void run() {
            String message;
            try {
                String code = value;
                if (value.startsWith("fufu://")) { Uri link = Uri.parse(value); code = link.getQueryParameter("code"); }
                if (code == null || code.trim().isEmpty()) throw new Exception("配对内容为空，请粘贴电脑控制台复制的 fufu:// 内容或配对码");
                String publicKey = Base64.encodeToString(getOrCreateAdminDeviceKey().getPublic().getEncoded(), Base64.NO_WRAP);
                JSONObject body = new JSONObject(); body.put("code", code.trim()); body.put("name", "管理员可信手机"); body.put("publicKeySpki", publicKey);
                HttpURLConnection conn = (HttpURLConnection) new URL(server + "/api/auth/admin-device/pair").openConnection();
                conn.setRequestMethod("POST"); conn.setConnectTimeout(12000); conn.setReadTimeout(15000); conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8); try (OutputStream out = conn.getOutputStream()) { out.write(bytes); }
                String response = readConnectionText(conn); int status = conn.getResponseCode(); conn.disconnect();
                JSONObject json = new JSONObject(response);
                if (status != 200 || !json.optBoolean("ok", false)) throw new Exception(json.optJSONObject("error") != null ? json.getJSONObject("error").optString("message", "配对失败") : "配对失败");
                String credentialId = json.getString("credentialId");
                prefs.edit().putString(KEY_ADMIN_CREDENTIAL_ID, credentialId).apply();
                message = "管理员可信手机已绑定。下次打开可直接用本机密钥登录。";
            } catch (Exception e) { message = "配对未完成：" + (e.getMessage() == null ? e.toString() : e.getMessage()); }
            final String shown = message; runOnUiThread(new Runnable() { @Override public void run() { android.widget.Toast.makeText(MainActivity.this, shown, android.widget.Toast.LENGTH_LONG).show(); } });
        } }).start();
    }

    private void openAdminPairingDialogNative() {
        EditText input = new EditText(this); input.setHint("粘贴 fufu://admin-pair?... 或一次性配对码"); input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI); input.setSingleLine(false);
        new AlertDialog.Builder(this).setTitle("绑定管理员可信手机").setMessage("在电脑芙芙控制台「管理员可信手机」生成配对码，用手机相机扫描二维码打开本 App，或复制配对内容粘贴到这里。每码只能使用一次。").setView(input).setNegativeButton("取消", null).setPositiveButton("配对", new android.content.DialogInterface.OnClickListener() { @Override public void onClick(android.content.DialogInterface dialog, int which) { pairAdminDeviceNative(input.getText().toString()); } }).show();
    }

    private void handleAdminPairingIntent(Intent intent) {
        if (intent == null) return; Uri data = intent.getData();
        if (data != null && "fufu".equalsIgnoreCase(data.getScheme()) && "admin-pair".equalsIgnoreCase(data.getHost())) { final String raw = data.toString(); runOnUiThread(new Runnable() { @Override public void run() { pairAdminDeviceNative(raw); } }); }
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); handleAdminPairingIntent(intent); handleConnectIntent(intent); }

    private void startConnectScanner() {
        try {
            Intent camera = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
            startActivityForResult(camera, REQ_SCAN_CONNECT);
        } catch (ActivityNotFoundException e) {
            setupStatus.setText("没有可用的系统相机。可用系统相机扫描电脑端“连接手机”二维码，或手动填写 HTTPS 地址。");
            setupStatus.setTextColor(Color.parseColor("#FFB454"));
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_SCAN_CONNECT || resultCode != RESULT_OK || data == null) return;
        try {
            Object thumb = data.getExtras() == null ? null : data.getExtras().get("data");
            if (!(thumb instanceof Bitmap)) throw new Exception("no image");
            Bitmap image = (Bitmap) thumb;
            int w = image.getWidth(), h = image.getHeight(); int[] pixels = new int[w * h]; image.getPixels(pixels, 0, w, 0, 0, w, h);
            Result decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(w, h, pixels))));
            if (!acceptConnectValue(decoded.getText())) { setupStatus.setText("这不是可用的芙芙电脑绑定二维码。请扫描电脑控制台“连接手机”中带本机 HTTPS 地址的二维码。"); setupStatus.setTextColor(Color.parseColor("#FFB454")); }
        } catch (Exception e) {
            setupStatus.setText("没有识别到清晰的二维码。请靠近屏幕、保持稳定后重试，或手动填写服务器地址。"); setupStatus.setTextColor(Color.parseColor("#FFB454"));
        }
    }

    private boolean acceptConnectValue(String raw) {
        if (raw == null) return false; String text = raw.trim(); String value = text;
        if (text.startsWith("fufu://connect")) {
            Uri link = Uri.parse(text);
            if (!"fufu".equalsIgnoreCase(link.getScheme()) || !"connect".equalsIgnoreCase(link.getHost())) return false;
            value = link.getQueryParameter("server");
        } else if (!text.matches("(?i)^https://.*")) return false;
        String normalized = normalizeServer(value);
        if (normalized == null || !normalized.matches("(?i)^https://.*")) return false;
        prefs.edit().putString(KEY_SERVER, normalized).apply();
        serverInput.setText(normalized);
        loadServer(normalized);
        return true;
    }

    private void handleConnectIntent(Intent intent) {
        if (intent == null) return; Uri data = intent.getData();
        if (data != null && "fufu".equalsIgnoreCase(data.getScheme()) && "connect".equalsIgnoreCase(data.getHost())) {
            final String raw = data.toString(); runOnUiThread(new Runnable() { @Override public void run() { if (!acceptConnectValue(raw)) { showSetup(currentServer); setupStatus.setText("绑定链接无效：只接受电脑生成的 fufu://connect HTTPS 地址。"); } } });
        }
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

        // v0.8.2：不再创建原生品牌/刷新/绑定/服务器顶栏。保留 Android 系统状态栏（root.fitsSystemWindows）与网页自己的左侧抽屉/页面头部。
        // 服务器切换与管理员绑定改由 WebView 设置的 FufuNative 桥按需打开；品牌及更新/关于留在设置内。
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
        webView.addJavascriptInterface(new FufuNativeBridge(), "FufuNative");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                if (newProgress >= 100) progress.setVisibility(View.GONE);
            }
        });
        content.addView(webView);
        webView.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override public void onLayoutChange(View v, int left, int top, int right, int bottom, int oldLeft, int oldTop, int oldRight, int oldBottom) { updateDrawerGestureExclusion(); }
        });
        webView.post(new Runnable() { @Override public void run() { updateDrawerGestureExclusion(); } });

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
            handleAdminPairingIntent(getIntent());
            handleConnectIntent(getIntent());
        }
    }

    /** Android 10+ 手势返回会抢占屏幕左边缘；按用户手感反馈扩大为左侧96dp抽屉起手区（系统单边上限200dp内），右边缘/按钮/系统返回键仍可返回。 */
    private void updateDrawerGestureExclusion() {
        if (Build.VERSION.SDK_INT < 29 || webView == null) return;
        int width = webView.getWidth(); int height = webView.getHeight(); if (width <= 0 || height <= 0) return;
        int edge = Math.min(width, (int) Math.ceil(96f * getResources().getDisplayMetrics().density));
        try { webView.setSystemGestureExclusionRects(java.util.Collections.singletonList(new android.graphics.Rect(0, 0, edge, height))); } catch (Throwable ignored) { /* 个别ROM不支持排除时仍保留三横线按钮 */ }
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
        Button scanBind = button("扫码绑定电脑", false);
        scanBind.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { startConnectScanner(); } });
        card.addView(scanBind, matchWrap(10));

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

        TextView about = textView("GNU AGPL v3.0+ · 商业双许可 · © JJJJJJJJaz", 11.5f, Color.parseColor("#8FAACA"), Typeface.NORMAL);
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
        maybeCheckForUpdate();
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

    // ============================ 与电脑端适配的手机 APK 自动更新 ============================
    // Android 安全模型不允许普通应用静默覆盖安装：本应用只负责发现版本、下载、SHA-256 校验并调起系统安装器，
    // 最终“安装/更新”必须由用户在 Android 系统界面确认；不申请设备所有者/Root，不绕过系统签名校验。
    private long installedVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : (long) info.versionCode;
        } catch (Exception e) { return 0L; }
    }

    private String installedVersionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return VERSION; }
    }

    private String httpText(HttpURLConnection conn) throws Exception {
        InputStream in = conn.getInputStream();
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                if (out.size() > 128 * 1024) throw new IOException("更新清单响应过大");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } finally { try { in.close(); } catch (Exception ignored) { } }
    }

    private void maybeCheckForUpdate() { maybeCheckForUpdate(false); }
    private void maybeCheckForUpdate(final boolean manual) {
        long now = System.currentTimeMillis();
        if (currentServer.isEmpty() || updateDownloading || pendingInstallFile != null) { if (manual) showUpdateError("请先连接你的电脑服务器。"); return; }
        if (updateCheckRunning) { if (manual) android.widget.Toast.makeText(this, "正在检查更新，请稍候…", android.widget.Toast.LENGTH_SHORT).show(); return; }
        if (!manual && now < suppressUpdateUntil) return;
        if (!manual && now - lastUpdateCheckAt < UPDATE_CHECK_COOLDOWN_MS) return;
        lastUpdateCheckAt = now;
        updateCheckRunning = true;
        if (manual) android.widget.Toast.makeText(this, "正在检查手机端更新…", android.widget.Toast.LENGTH_SHORT).show();
        final String base = currentServer.endsWith("/") ? currentServer : currentServer + "/";
        new Thread(new Runnable() {
            @Override public void run() {
                JSONObject found = null;
                boolean reachable = false;
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(base + "api/mobile/update").openConnection();
                    conn.setConnectTimeout(5000); conn.setReadTimeout(5000);
                    conn.setRequestProperty("Accept", "application/json");
                    conn.setRequestProperty("User-Agent", "FufuAndroid/" + VERSION);
                    if (conn.getResponseCode() == 200) {
                        JSONObject root = new JSONObject(httpText(conn));
                        JSONObject update = root.optJSONObject("update");
                        reachable = true;
                        if (update != null) {
                            String pkg = update.optString("package", "");
                            long code = update.optLong("versionCode", -1);
                            long size = update.optLong("apkSize", -1);
                            String sha = update.optString("apkSha256", "").toLowerCase(Locale.ROOT);
                            String versionName = update.optString("versionName", "").trim();
                            String apkUrl = update.optString("apkUrl", "").trim();
                            boolean validShape = pkg.equals(getPackageName()) && versionName.length() > 0 && versionName.length() <= 40
                                    && sha.matches("[0-9a-f]{64}") && size > 0 && size <= MAX_UPDATE_APK_BYTES && !apkUrl.isEmpty();
                            long installed = installedVersionCode();
                            long skipped = prefs.getLong(KEY_SKIPPED_UPDATE_CODE, 0);
                            if (validShape && code > installed && (manual || code > skipped)) {
                                if (manual || !(laterUpdateCode == code && System.currentTimeMillis() < laterUpdateUntil)) {
                                    URL resolved = new URL(new URL(base), apkUrl);
                                    if ("https".equalsIgnoreCase(resolved.getProtocol()) || "http".equalsIgnoreCase(resolved.getProtocol())) {
                                        update.put("_downloadUrl", resolved.toString());
                                        found = update;
                                    }
                                }
                            }
                        }
                    }
                } catch (Exception ignored) { /* 离线/旧电脑没有更新接口：静默跳过，不影响聊天 */ }
                finally { if (conn != null) conn.disconnect(); }
                final JSONObject offer = found;
                final boolean reached = reachable;
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        updateCheckRunning = false;
                        if (offer != null && !isFinishing() && !isDestroyed()) showUpdateAvailable(offer);
                        else if (manual && !isFinishing() && !isDestroyed()) {
                            if (reached) new AlertDialog.Builder(MainActivity.this).setTitle("已是最新版本").setMessage("当前手机端版本：" + installedVersionName() + "（" + installedVersionCode() + "）。\n电脑端暂未提供比当前更新的手机端安装包。").setPositiveButton("知道了", null).show();
                            else showUpdateError("无法读取电脑端的手机更新信息。请确认电脑芙芙已启动、手机网络可访问当前服务器地址。");
                        }
                    }
                });
            }
        }, "fufu-update-check").start();
    }

    private void showUpdateAvailable(final JSONObject update) {
        if (isFinishing() || isDestroyed()) return;
        if (updateDialog != null && updateDialog.isShowing()) return;
        final long code = update.optLong("versionCode", 0);
        final String versionName = update.optString("versionName", "");
        long size = update.optLong("apkSize", 0);
        String notes = update.optString("notes", "").trim();
        String message = "电脑端已准备好与你当前电脑适配的新版芙芙手机端。\n\n"
                + "当前版本：" + installedVersionName() + "（" + installedVersionCode() + "）\n"
                + "最新版本：" + versionName + "（" + code + "）\n"
                + "下载大小：" + String.format(Locale.ROOT, "%.1f", size / 1024.0 / 1024.0) + " MB\n"
                + (notes.isEmpty() ? "" : "\n更新内容：\n" + notes + "\n")
                + "\n点击“立即更新”后，将先从你的电脑下载 APK 并校验 SHA-256，随后由 Android 系统安装器确认安装。你的本机登录状态会保留。";
        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle("发现手机端新版本 v" + versionName)
                .setMessage(message)
                .setPositiveButton("立即更新", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface dialog, int which) { downloadUpdate(update); }
                })
                .setNegativeButton("稍后", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface dialog, int which) { laterUpdateCode = code; laterUpdateUntil = System.currentTimeMillis() + UPDATE_LATER_COOLDOWN_MS; }
                })
                .setNeutralButton("忽略此版本", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface dialog, int which) { prefs.edit().putLong(KEY_SKIPPED_UPDATE_CODE, code).apply(); }
                });
        updateDialog = b.create();
        updateDialog.setOnDismissListener(new android.content.DialogInterface.OnDismissListener() { @Override public void onDismiss(android.content.DialogInterface dialog) { updateDialog = null; } });
        updateDialog.show();
    }

    private void showUpdateError(String message) {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this).setTitle("手机端更新未完成")
                .setMessage(message + "\n\n当前版本仍可正常使用。请检查网络后下次打开时重试。")
                .setPositiveButton("知道了", null).show();
    }

    private void downloadUpdate(final JSONObject update) {
        if (updateDownloading || isFinishing() || isDestroyed()) return;
        updateDownloading = true;
        final String versionName = update.optString("versionName", "");
        final ProgressDialog pd = new ProgressDialog(this);
        pd.setTitle("正在更新芙芙手机端");
        pd.setMessage("正在从你的电脑下载 v" + versionName + "…");
        pd.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);
        pd.setIndeterminate(false);
        pd.setMax(100);
        pd.setProgress(0);
        pd.setCancelable(false);
        pd.show();
        updateProgress = pd;
        new Thread(new Runnable() {
            @Override public void run() {
                File apk = null;
                String error = null;
                try { apk = downloadUpdateApk(update, pd); }
                catch (Exception e) { error = e.getMessage() == null ? e.toString() : e.getMessage(); }
                final File downloaded = apk;
                final String failure = error;
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        updateDownloading = false;
                        if (updateProgress != null && updateProgress.isShowing()) updateProgress.dismiss();
                        updateProgress = null;
                        if (isFinishing() || isDestroyed()) return;
                        if (downloaded == null) showUpdateError(failure == null ? "下载或校验失败。请稍后重试。" : failure);
                        else showInstallReady(downloaded, versionName);
                    }
                });
            }
        }, "fufu-update-download").start();
    }

    private String sha256Hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return sb.toString();
    }

    private File downloadUpdateApk(JSONObject update, final ProgressDialog pd) throws Exception {
        final String downloadUrl = update.getString("_downloadUrl");
        final long expectedSize = update.getLong("apkSize");
        final String expectedSha = update.getString("apkSha256").toLowerCase(Locale.ROOT);
        final long code = update.getLong("versionCode");
        if (expectedSize <= 0 || expectedSize > MAX_UPDATE_APK_BYTES || !expectedSha.matches("[0-9a-f]{64}")) throw new IOException("更新清单校验参数无效");
        File dir = new File(getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建更新缓存目录");
        File[] oldFiles = dir.listFiles();
        if (oldFiles != null) for (File old : oldFiles) { if (old.isFile()) old.delete(); }
        File tmp = new File(dir, "fufu-mobile-" + code + ".apk.part");
        File dest = new File(dir, "fufu-mobile-" + code + ".apk");
        HttpURLConnection conn = null;
        InputStream in = null;
        FileOutputStream out = null;
        boolean ok = false;
        try {
            conn = (HttpURLConnection) new URL(downloadUrl).openConnection();
            conn.setConnectTimeout(10000); conn.setReadTimeout(30000);
            conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream");
            conn.setRequestProperty("User-Agent", "FufuAndroid/" + VERSION);
            int status = conn.getResponseCode();
            if (status != 200) throw new IOException("电脑端返回 HTTP " + status + "，暂时无法下载更新");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            in = conn.getInputStream();
            out = new FileOutputStream(tmp);
            byte[] buffer = new byte[16384];
            long total = 0;
            int lastPct = -1;
            int n;
            while ((n = in.read(buffer)) != -1) {
                total += n;
                if (total > expectedSize) throw new IOException("下载数据超过预期大小，已中止");
                out.write(buffer, 0, n);
                digest.update(buffer, 0, n);
                final int pct = (int) Math.min(100L, total * 100L / expectedSize);
                if (pct >= lastPct + 4 || pct == 100) {
                    lastPct = pct;
                    runOnUiThread(new Runnable() { @Override public void run() { if (updateProgress != null && updateProgress.isShowing()) updateProgress.setProgress(pct); } });
                }
            }
            out.flush(); out.close(); out = null;
            if (total != expectedSize) throw new IOException("下载大小与版本清单不符");
            String actualSha = sha256Hex(digest.digest());
            if (!expectedSha.equals(actualSha)) throw new IOException("APK 的 SHA-256 校验失败，更新包可能损坏或被篡改");
            if (dest.exists()) dest.delete();
            if (!tmp.renameTo(dest)) throw new IOException("无法保存已下载的更新包");
            ok = true;
            return dest;
        } finally {
            try { if (out != null) out.close(); } catch (Exception ignored) { }
            try { if (in != null) in.close(); } catch (Exception ignored) { }
            if (conn != null) conn.disconnect();
            if (!ok) { try { tmp.delete(); } catch (Exception ignored) { } }
        }
    }

    private void showInstallReady(final File apk, String versionName) {
        new AlertDialog.Builder(this).setTitle("更新已下载并通过 SHA-256 校验")
                .setMessage("芙芙手机端 v" + versionName + " 已准备好安装。\n\n接下来会打开 Android 系统安装器；请按系统提示确认更新。系统与芙芙将校验升级包签名，旧版登录状态会保留。")
                .setPositiveButton("打开系统安装器", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface dialog, int which) { installDownloadedApk(apk, versionName); }
                }).setNegativeButton("稍后安装", null).show();
    }

    private void installDownloadedApk(final File apk, final String versionName) {
        if (!apk.isFile()) { showUpdateError("更新缓存文件不存在，请重新检查更新。"); return; }
        if (!getPackageManager().canRequestPackageInstalls()) {
            pendingInstallFile = apk;
            pendingInstallVersion = versionName;
            new AlertDialog.Builder(this).setTitle("需要允许安装未知应用")
                    .setMessage("Android 要求你授予“安装未知应用”权限，才能用电脑端下发的新版本更新芙芙。\n\n点击“前往授权”，在系统设置中允许来自芙芙的安装请求；返回后会自动继续打开系统安装器。")
                    .setPositiveButton("前往授权", new android.content.DialogInterface.OnClickListener() {
                        @Override public void onClick(android.content.DialogInterface dialog, int which) {
                            try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); }
                            catch (Exception e) { try { startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS)); } catch (Exception ignored) { pendingInstallFile = null; showUpdateError("无法打开安装授权设置，请手动在系统设置中允许芙芙安装未知应用。"); } }
                        }
                    }).setNegativeButton("取消", new android.content.DialogInterface.OnClickListener() {
                        @Override public void onClick(android.content.DialogInterface dialog, int which) { pendingInstallFile = null; pendingInstallVersion = ""; }
                    }).setOnCancelListener(new android.content.DialogInterface.OnCancelListener() { @Override public void onCancel(android.content.DialogInterface dialog) { pendingInstallFile = null; pendingInstallVersion = ""; } }).show();
            return;
        }
        try {
            suppressUpdateUntil = System.currentTimeMillis() + UPDATE_SUPPRESS_AFTER_INSTALL_LAUNCH_MS;
            Uri uri = new Uri.Builder().scheme("content").authority(UpdateFileProvider.AUTHORITY).appendPath(apk.getName()).build();
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            showUpdateError("无法打开系统安装器：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        long now = System.currentTimeMillis();
        if (pendingInstallFile != null) {
            if (getPackageManager().canRequestPackageInstalls()) {
                File pending = pendingInstallFile;
                String pendingVersion = pendingInstallVersion;
                pendingInstallFile = null; pendingInstallVersion = "";
                installDownloadedApk(pending, pendingVersion);
                return;
            }
            // 用户从授权页返回但尚未允许：不强行循环弹窗，让它当前版本继续可用。
            pendingInstallFile = null; pendingInstallVersion = "";
            lastUpdateCheckAt = now;
        }
        maybeCheckForUpdate();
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
        if (updateProgress != null && updateProgress.isShowing()) { try { updateProgress.dismiss(); } catch (Exception ignored) { } }
        updateProgress = null;
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
        super.onDestroy();
    }
}
