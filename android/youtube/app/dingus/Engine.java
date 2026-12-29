package app.dingus;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Gets audio from YouTube, in a web view of its own whose only ability is Broker. Left out of the app store edition. */
@SuppressLint("AddJavascriptInterface")
final class Engine {
    private static final String YT = "www.youtube.com";
    // bgutils-js USER_AGENT: page, scripts and requests must agree on it.
    private static final String AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36(KHTML, like Gecko)";

    private final MainActivity app;
    private final ExecutorService net = Executors.newFixedThreadPool(4);
    private WebView view;
    private boolean ready;
    private String queued;
    private FileOutputStream mediaOut; // touched by one bridge thread at a time
    private volatile int turn; // goes up with every new or cancelled download
    private volatile boolean hidden;

    Engine(MainActivity app) { this.app = app; }

    /** What the editor may ask for. False when the request is not one of these. */
    boolean handle(String method, JSONObject a) throws JSONException {
        switch (method) {
            case "youtube": turn++; start("dingusEngine.fetch(" + JSONObject.quote(a.getString("url")) + "," + a.optInt("job") + ")"); return true;
            case "youtubeCancel": turn++; queued = null; if (ready) app.js(view, "dingusEngine.cancel()"); return true;
            case "video": {
                String v = a.getString("video");
                if (!v.matches("[\\w-]{11}")) throw new JSONException("That is not a YouTube video.");
                app.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=" + v)));
                return true;
            }
            default: return false;
        }
    }

    void rest(boolean on) { hidden = on; if (ready) app.js(view, "dingusEngine.rest(" + on + ")"); }

    /** The phone took a page's memory back. True when it was this page. */
    boolean lost(WebView v) {
        if (v != view) return false;
        drop();
        app.event("yt-error", "{\"message\":\"The phone ran out of memory for that one.\",\"refused\":true}");
        return true;
    }

    void destroy() { net.shutdownNow(); if (view != null) drop(); }

    private void drop() {
        app.root.removeView(view);
        view.destroy();
        view = null;
        ready = false;
    }

    private void start(String code) {
        if (view != null && !ready) drop(); // it never came up last time: start clean
        if (view == null) {
            view = app.web(new Page());
            view.getSettings().setUserAgentString(AGENT);
            view.setWebChromeClient(new WebChromeClient() {
                @Override public boolean onConsoleMessage(ConsoleMessage m) {
                    if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR)
                        app.event("yt-log", "{\"text\":" + JSONObject.quote(m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")") + "}");
                    return true;
                }
            });
            view.addJavascriptInterface(new Bridge(), "DingusEngine");
            view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            app.root.addView(view, 0, new FrameLayout.LayoutParams(1, 1)); // attached, so its timers are not throttled
            view.loadUrl("https://" + YT + "/"); // Page answers with the bundled page; nothing is fetched
        }
        if (ready) app.js(view, code);
        else queued = code;
    }

    private final class Page extends MainActivity.Client {
        Page() { app.super(YT, "engine"); }

        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) {
            Uri u = q.getUrl();
            if (YT.equals(u.getHost()) && "/generate_204".equals(u.getPath())) { // a picture that YouTube's check loads
                try { Broker.run(new JSONObject().put("method", "GET").put("url", u.toString()).put("headers", new JSONObject().put("user-agent", AGENT)).toString()); } catch (Exception ignored) { }
                return reply(204, "No Content", "text/plain", new ByteArrayInputStream(new byte[0]));
            }
            return super.shouldInterceptRequest(v, q);
        }
    }

    /** Sleeps a moment, and for as long as the app is out of sight. False when nobody wants the answer any more. */
    private boolean waitForNetwork(int mine, long ms) {
        try {
            do { Thread.sleep(ms); } while (hidden && mine == turn);
            return mine == turn;
        } catch (InterruptedException e) { return false; }
    }

    private final class Bridge {
        @JavascriptInterface public void http(final int id, final String json) {
            net.execute(new Runnable() { @Override public void run() {
                String r = null;
                int mine = turn;
                for (int tries = 0; r == null; tries++) {
                    try { r = Broker.run(json).toString(); }
                    catch (Exception e) {
                        // Android may cut the network of an app that is out of sight, so wait to be looked at, then try again.
                        boolean lost = e instanceof java.net.UnknownHostException || e instanceof java.net.SocketException || e instanceof java.net.SocketTimeoutException || e instanceof javax.net.ssl.SSLException;
                        if (!lost || tries >= 3 || !waitForNetwork(mine, 700 << tries))
                            r = "{\"error\":" + JSONObject.quote(e.getClass().getSimpleName() + ": " + MainActivity.why(e)) + "}";
                    }
                }
                final String answer = "dingusEngine.reply(" + id + "," + r + ")";
                app.main.post(new Runnable() { @Override public void run() { if (view != null) view.evaluateJavascript(answer, null); } });
            } });
        }

        @JavascriptInterface public void chunk(String b64) {
            try { if (mediaOut != null) mediaOut.write(Base64.decode(b64, Base64.DEFAULT)); }
            catch (IOException e) {
                app.event("yt-error", "{\"message\":\"The phone is out of space.\",\"refused\":true}");
                app.main.post(new Runnable() { @Override public void run() { if (view != null) view.evaluateJavascript("dingusEngine.cancel()", null); } });
            }
        }

        @JavascriptInterface public void event(final String json) {
            try {
                final String type = new JSONObject(json).getString("type");
                if (type.equals("ready")) {
                    app.main.post(new Runnable() { @Override public void run() {
                        ready = true;
                        if (queued != null) app.js(view, queued);
                        queued = null;
                    } });
                    return;
                }
                if (type.equals("begin") || type.equals("done")) { if (mediaOut != null) mediaOut.close(); mediaOut = null; }
                if (type.equals("begin")) { mediaOut = new FileOutputStream(app.media); return; }
                app.event("yt-" + (type.matches("[a-z]+") ? type : "unknown"), new JSONObject(json).toString());
            } catch (Exception e) {
                app.event("yt-error", "{\"message\":" + JSONObject.quote(MainActivity.why(e)) + "}");
            }
        }
    }
}
