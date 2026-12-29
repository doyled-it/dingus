package app.dingus;

import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;
import org.json.JSONObject;

/** The app store edition opens files only and has no internet permission. The browser shows its privacy policy, which the stores ask for. */
final class Engine {
    private final MainActivity app;
    Engine(MainActivity app) { this.app = app; }
    boolean handle(String method, JSONObject a) {
        if (!method.equals("privacy")) return false;
        app.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://dingus.doyled-it.com/store-privacy")));
        return true;
    }
    void rest(boolean on) { }
    boolean lost(WebView v) { return false; }
    void destroy() { }
}
