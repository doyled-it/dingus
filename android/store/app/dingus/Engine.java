package app.dingus;

import android.webkit.WebView;
import org.json.JSONObject;

/** The app store edition opens files only. It has no internet permission and nothing to do here. */
final class Engine {
    Engine(MainActivity app) { }
    boolean handle(String method, JSONObject a) { return false; }
    void rest(boolean on) { }
    boolean lost(WebView v) { return false; }
    void destroy() { }
}
