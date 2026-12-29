package app.dingus;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.ContactsContract.Contacts;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.provider.Telephony;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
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
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Two web views. "ui" is the editor and holds the bridge to ringtones, contacts and files; it loads only bundled files.
 * "engine" runs YouTube's scripts and holds nothing but Broker, so those scripts cannot reach anything on the phone.
 * The Engine class comes from android/youtube, or from android/store for the app store edition, where it is empty.
 */
@SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
public final class MainActivity extends Activity {
    private static final String UI = "appassets.androidplatform.net";
    private static final int PICK_FILE = 1, PICK_CONTACT = 2, COPY = 3, ALLOW_SETTINGS = 4, ALLOW_CONTACTS = 5;

    final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    FrameLayout root;
    File media;
    private final Engine engine = new Engine(this);
    private WebView ui;
    private boolean uiReady;
    private String queuedEvent;
    private File shared, pcm;
    private FileOutputStream pcmOut; // touched by one bridge thread at a time
    private JSONObject saving;
    private ValueCallback<Uri[]> chooser;
    private int waitId;          // the UI promise waiting on another screen
    private JSONObject waitArgs; // and what it asked for

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        media = new File(getCacheDir(), "media");
        shared = new File(getCacheDir(), "shared");
        pcm = new File(getCacheDir(), "pcm");
        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.ground));
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                int[] p = insets(in);
                v.setPadding(p[0], p[1], p[2], p[3]);
                return in.consumeSystemWindowInsets();
            }
        });
        ui = web(new Client(UI, "ui"));
        ui.getSettings().setMediaPlaybackRequiresUserGesture(false);
        ui.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"audio/*", "video/*", "application/ogg"});
                try {
                    startActivityForResult(i, PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    chooser = null;
                    return false;
                }
                return true;
            }
        });
        ui.addJavascriptInterface(new UiBridge(), "DingusNative");
        root.addView(ui, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        bars(); // after setContentView, which resets these from the theme
        listenForBack();
        ui.loadUrl("https://" + UI + "/index.html");
        if (state == null) take(getIntent());
    }

    private void bars() {
        root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | 0x10); // 0x10: dark buttons on the navigation bar
        for (String bar : new String[] {"setNavigationBarContrastEnforced", "setStatusBarContrastEnforced"}) { // or Android lays its own tint over ours
            try { android.view.Window.class.getMethod(bar, boolean.class).invoke(getWindow(), false); } catch (Exception ignored) { }
        }
    }

    /** Bars, camera cutout and keyboard. The typed API is newer than the stubs, so it is called by name. */
    private static int[] insets(WindowInsets in) {
        try {
            Object i = WindowInsets.class.getMethod("getInsets", int.class).invoke(in, 1 | 2 | 4 | 8 | 128);
            Class<?> c = i.getClass();
            return new int[] {c.getField("left").getInt(i), c.getField("top").getInt(i), c.getField("right").getInt(i), c.getField("bottom").getInt(i)};
        } catch (Exception e) { // Android 10
            return new int[] {in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom()};
        }
    }

    WebView web(WebViewClient client) {
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setGeolocationEnabled(false);
        w.setBackgroundColor(0);
        w.setWebViewClient(client);
        return w;
    }

    /** Serves bundled files for one host and refuses every other load. */
    class Client extends WebViewClient {
        private final String host, dir;
        Client(String host, String dir) { this.host = host; this.dir = dir; }

        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) {
            Uri u = q.getUrl();
            String p = u.getPath();
            if ("data".equals(u.getScheme()) || "blob".equals(u.getScheme())) return null; // Android asks about these too; they never touch the network
            if ("/".equals(p)) p = "/index.html";
            try {
                if (host.equals(u.getHost()) && p != null && !p.contains("..")) {
                    if (dir.equals("ui") && p.equals("/media/current")) return reply(200, "OK", "audio/mp4", new FileInputStream(media));
                    if (dir.equals("ui") && p.equals("/media/shared")) return reply(200, "OK", "audio/mp4", new FileInputStream(shared));
                    if (dir.equals("ui") && p.equals("/media/saved")) return reply(200, "OK", "audio/mp4", Tones.open(MainActivity.this, u.getQueryParameter("uri")));
                    return reply(200, "OK", type(p), getAssets().open(dir + p));
                }
            } catch (Exception e) {
                return reply(404, "Not Found", "text/plain", new ByteArrayInputStream(new byte[0]));
            }
            return reply(403, "Forbidden", "text/plain", new ByteArrayInputStream(new byte[0]));
        }

        WebResourceResponse reply(int code, String why, String type, InputStream body) {
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse(type, type.startsWith("text") ? "utf-8" : null, code, why, h, body);
        }

        private String type(String p) {
            return p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".woff2") ? "font/woff2" : "text/html";
        }

        // The phone took a page's memory back. Without this, Android closes the whole app. (API 26, so no annotation.)
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            if (!engine.lost(v)) main.post(new Runnable() { @Override public void run() { recreate(); } });
            return true;
        }

        // Overrides the API 24 method; no annotation because the stubs are older.
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) { return true; }
    }

    /* ---------- talking to the UI ---------- */

    void js(final WebView w, final String code) {
        main.post(new Runnable() { @Override public void run() { if (w != null) w.evaluateJavascript(code, null); } });
    }
    private void reply(int id, Object value) { js(ui, "dingusBridge.reply(" + id + "," + (value == null ? "null" : value.toString()) + ")"); }
    private void fail(int id, String why) { js(ui, "dingusBridge.reply(" + id + ",null," + JSONObject.quote(why) + ")"); }
    private void say(int id, String message) { reply(id, "{\"message\":" + JSONObject.quote(message) + "}"); }
    void event(String type, String json) { js(ui, "dingusBridge.event('" + type + "'," + json + ")"); }

    private final class UiBridge {
        @JavascriptInterface public void call(final int id, final String method, String json) {
            try {
                final JSONObject a = new JSONObject(json);
                switch (method) {
                    case "info": reply(id, new JSONObject().put("platform", "android").put("maxSeconds", 180)); return;
                    case "tones": reply(id, Tones.all(MainActivity.this)); return;
                    case "delete": Tones.delete(MainActivity.this, a.getString("uri")); reply(id, null); return;
                    case "saveBegin":
                        saving = a;
                        if (pcmOut != null) pcmOut.close();
                        pcmOut = new FileOutputStream(pcm);
                        reply(id, null);
                        return;
                    case "saveChunk": pcmOut.write(Base64.decode(a.getString("b64"), Base64.DEFAULT)); reply(id, null); return;
                    case "saveEnd":
                        pcmOut.close();
                        pcmOut = null;
                        work.execute(new Runnable() { @Override public void run() { finishSave(id); } });
                        return;
                    default:
                        main.post(new Runnable() { @Override public void run() {
                            try { onMain(id, method, a); }
                            catch (ActivityNotFoundException e) { fail(id, "No app on this phone can do that."); }
                            catch (Exception e) { fail(id, why(e)); }
                        } });
                }
            } catch (Exception e) {
                fail(id, why(e));
            }
        }
    }
    static String why(Exception e) { return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(); }

    private void finishSave(int id) {
        File out = new File(getCacheDir(), "tone");
        try {
            boolean aac = Encoder.encode(pcm, out, saving.getInt("rate"), saving.getInt("channels"));
            reply(id, Tones.save(this, out, aac, saving.getString("name"), saving.getString("kind")));
        } catch (Exception e) {
            fail(id, why(e));
        } finally {
            out.delete();
            pcm.delete();
        }
    }

    private void onMain(int id, String method, JSONObject a) throws Exception {
        ClipboardManager clip = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        switch (method) {
            case "ready":
                uiReady = true;
                if (queuedEvent != null) { js(ui, queuedEvent); queuedEvent = null; }
                reply(id, null);
                break;
            case "paste": {
                ClipData d = clip.getPrimaryClip();
                CharSequence t = d == null || d.getItemCount() == 0 ? "" : d.getItemAt(0).coerceToText(this);
                reply(id, new JSONObject().put("text", t == null ? "" : t.toString()));
                break;
            }
            case "copyText": clip.setPrimaryClip(ClipData.newPlainText("Dingus", a.getString("text"))); reply(id, null); break;
            case "default":
                if (Settings.System.canWrite(this)) setDefault(id, a);
                else { hold(id, a); startActivityForResult(new Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:" + getPackageName())), ALLOW_SETTINGS); }
                break;
            case "contact":
                hold(id, a);
                if (checkSelfPermission(Manifest.permission.WRITE_CONTACTS) == PackageManager.PERMISSION_GRANTED) pickContact();
                else requestPermissions(new String[] {Manifest.permission.WRITE_CONTACTS}, ALLOW_CONTACTS);
                break;
            case "messages": {
                String pkg = Telephony.Sms.getDefaultSmsPackage(this);
                if (pkg == null) { fail(id, "No messaging app is set on this phone."); break; }
                startActivity(new Intent("android.settings.APP_NOTIFICATION_SETTINGS").putExtra("android.provider.extra.APP_PACKAGE", pkg));
                reply(id, null);
                break;
            }
            case "copy": {
                Uri u = Uri.parse(a.getString("uri"));
                String type = getContentResolver().getType(u);
                hold(id, a);
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type)
                    .putExtra(Intent.EXTRA_TITLE, fileName(u)), COPY);
                break;
            }
            case "share": {
                Uri u = Uri.parse(a.getString("uri"));
                Intent i = new Intent(Intent.ACTION_SEND).setType(getContentResolver().getType(u)).putExtra(Intent.EXTRA_STREAM, u)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i.setClipData(ClipData.newRawUri(null, u));
                startActivity(Intent.createChooser(i, null));
                reply(id, null);
                break;
            }
            default:
                if (engine.handle(method, a)) reply(id, null); else fail(id, "Unknown request " + method);
        }
    }

    private void hold(int id, JSONObject a) {
        if (waitArgs != null) reply(waitId, null);
        waitId = id;
        waitArgs = a;
    }

    /* ---------- using a tone ---------- */

    private void setDefault(int id, JSONObject a) throws JSONException {
        boolean ring = a.getString("kind").equals("ringtone");
        Uri u = Uri.parse(a.getString("uri"));
        RingtoneManager.setActualDefaultRingtoneUri(this, ring ? RingtoneManager.TYPE_RINGTONE : RingtoneManager.TYPE_NOTIFICATION, u);
        reply(id, new JSONObject().put("message", ring ? "Everyone who calls gets this one." : "Every notification uses this one.").put("set", true));
    }

    private void pickContact() { startActivityForResult(new Intent(Intent.ACTION_PICK, Contacts.CONTENT_URI), PICK_CONTACT); }

    private void setForContact(int id, JSONObject a, Uri who) throws JSONException {
        ContentValues v = new ContentValues();
        v.put(Contacts.CUSTOM_RINGTONE, a.getString("uri"));
        String name = "that contact";
        Cursor q = getContentResolver().query(who, new String[] {Contacts.DISPLAY_NAME}, null, null, null);
        if (q != null) try { if (q.moveToFirst() && q.getString(0) != null) name = q.getString(0); } finally { q.close(); }
        if (getContentResolver().update(who, v, null, null) > 0) reply(id, new JSONObject().put("message", "Set for " + name + ".").put("set", true).put("who", name));
        else fail(id, "Android did not change " + name + ". If Contact Scopes is on for Dingus, turn it off and allow Contacts.");
    }

    private String fileName(Uri u) {
        Cursor q = getContentResolver().query(u, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null);
        if (q != null) try { if (q.moveToFirst() && q.getString(0) != null) return q.getString(0); } finally { q.close(); }
        return "audio";
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        final Uri u = result == RESULT_OK && data != null ? data.getData() : null;
        if (code == PICK_FILE) {
            if (chooser != null) chooser.onReceiveValue(u == null ? null : new Uri[] {u});
            chooser = null;
            return;
        }
        final int id = waitId;
        final JSONObject a = waitArgs;
        waitArgs = null;
        if (a == null) return;
        try {
            if (code == ALLOW_SETTINGS) {
                if (Settings.System.canWrite(this)) setDefault(id, a);
                else fail(id, "Android needs \u201cAllow modifying system settings\u201d turned on to change this.");
            } else if (u == null) {
                reply(id, null);
            } else if (code == PICK_CONTACT) {
                setForContact(id, a, u);
            } else if (code == COPY) {
                work.execute(new Runnable() { @Override public void run() {
                    try {
                        OutputStream o = getContentResolver().openOutputStream(u);
                        if (o == null) throw new IOException("That location would not accept the file.");
                        try { Encoder.copy(getContentResolver().openInputStream(Uri.parse(a.getString("uri"))), o); } finally { o.close(); }
                        say(id, "Copied.");
                    } catch (Exception e) { fail(id, why(e)); }
                } });
            }
        } catch (Exception e) {
            fail(id, why(e));
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code != ALLOW_CONTACTS || waitArgs == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            try { pickContact(); return; } catch (ActivityNotFoundException e) { fail(waitId, "No contacts app was found."); }
        } else {
            fail(waitId, "Dingus needs Contacts access to give one person their own ringtone.");
        }
        waitArgs = null;
    }

    @Override protected void onStart() { super.onStart(); engine.rest(false); }
    @Override protected void onStop() { super.onStop(); engine.rest(true); }

    /* ---------- things shared into the app ---------- */

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); take(i); }

    private void take(Intent i) {
        final String action = i == null ? null : i.getAction();
        final Uri file = Intent.ACTION_VIEW.equals(action) ? i.getData() : Intent.ACTION_SEND.equals(action) ? (Uri) i.getParcelableExtra(Intent.EXTRA_STREAM) : null;
        if (file != null) {
            if (!"content".equals(file.getScheme())) return;
            work.execute(new Runnable() { @Override public void run() {
                try {
                    FileOutputStream o = new FileOutputStream(shared);
                    try { Encoder.copy(getContentResolver().openInputStream(file), o); } finally { o.close(); }
                    deliver("shared-file", new JSONObject().put("name", fileName(file)));
                } catch (Exception e) { android.util.Log.w("Dingus", "Could not open shared file", e); }
            } });
        } else if (Intent.ACTION_SEND.equals(action) && i.getStringExtra(Intent.EXTRA_TEXT) != null) {
            try { deliver("shared-url", new JSONObject().put("text", i.getStringExtra(Intent.EXTRA_TEXT))); } catch (JSONException ignored) { }
        }
    }

    private void deliver(final String type, final JSONObject data) {
        main.post(new Runnable() { @Override public void run() {
            String code = "dingusBridge.event('" + type + "'," + data + ")";
            if (uiReady) js(ui, code); else queuedEvent = code;
        } });
    }

    /* ---------- lifecycle ---------- */

    @Override public void onBackPressed() { back(); } // Android 15 and older

    /** Android 16 and newer ask a callback instead. It is newer than the stubs, so it is made by name. */
    private void listenForBack() {
        if (android.os.Build.VERSION.SDK_INT < 33) return;
        try {
            Class<?> type = Class.forName("android.window.OnBackInvokedCallback");
            Object callback = java.lang.reflect.Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[] {type}, new java.lang.reflect.InvocationHandler() {
                @Override public Object invoke(Object me, java.lang.reflect.Method m, Object[] args) {
                    if (m.getName().equals("onBackInvoked")) back();
                    return m.getName().equals("equals") ? (Object) (me == args[0]) : m.getName().equals("hashCode") ? (Object) System.identityHashCode(me) : m.getName().equals("toString") ? "back" : null;
                }
            });
            Object dispatcher = Activity.class.getMethod("getOnBackInvokedDispatcher").invoke(this);
            Class.forName("android.window.OnBackInvokedDispatcher").getMethod("registerOnBackInvokedCallback", int.class, type).invoke(dispatcher, 0, callback);
        } catch (Exception e) { android.util.Log.w("Dingus", "Back gesture", e); }
    }

    private void back() {
        ui.evaluateJavascript("dingusBridge.back()", new ValueCallback<String>() {
            @Override public void onReceiveValue(String handled) { if (!"true".equals(handled)) moveTaskToBack(true); }
        });
    }

    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        bars();
    }

    @Override protected void onDestroy() {
        work.shutdown();
        root.removeAllViews();
        ui.destroy();
        engine.destroy();
        ui = null;
        media.delete();
        shared.delete();
        super.onDestroy();
    }
}
