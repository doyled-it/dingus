package app.dingus;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

/** The only network access in the app: HTTPS requests to YouTube's own hosts, no cookies kept. */
final class Broker {
    static boolean allowed(URL u) {
        String h = u.getHost().toLowerCase(Locale.ROOT);
        return "https".equals(u.getProtocol()) && (u.getPort() == -1 || u.getPort() == 443) && u.getUserInfo() == null
            && (h.equals("www.google.com") || h.equals("jnn-pa.googleapis.com") || h.equals("youtubei.googleapis.com")
                || h.equals("i.ytimg.com") || h.equals("youtube.com") || h.endsWith(".youtube.com") || h.endsWith(".googlevideo.com"));
    }

    static JSONObject run(String json) throws Exception {
        JSONObject q = new JSONObject(json);
        String method = q.getString("method");
        URL url = new URL(q.getString("url"));
        byte[] body = q.isNull("body") ? null : Base64.decode(q.getString("body"), Base64.DEFAULT);
        for (int hop = 0; hop < 6; hop++) {
            if (!allowed(url)) throw new IOException("Blocked address");
            HttpURLConnection c = (HttpURLConnection) url.openConnection();
            boolean whole = false;
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                c.setUseCaches(false);
                c.setRequestMethod(method);
                JSONObject h = q.getJSONObject("headers");
                for (Iterator<String> it = h.keys(); it.hasNext();) {
                    String k = it.next(), l = k.toLowerCase(Locale.ROOT);
                    if (!l.equals("host") && !l.equals("accept-encoding") && !l.equals("content-length") && !l.equals("cookie"))
                        c.setRequestProperty(k, h.getString(k));
                }
                if (body != null) {
                    c.setDoOutput(true);
                    c.setFixedLengthStreamingMode(body.length);
                    c.getOutputStream().write(body);
                }
                int status = c.getResponseCode();
                String next = c.getHeaderField("Location");
                if (status >= 300 && status < 400 && next != null && body == null) {
                    url = new URL(url, next);
                    continue;
                }
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                JSONObject heads = new JSONObject();
                for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                    String k = e.getKey() == null ? "" : e.getKey().toLowerCase(Locale.ROOT);
                    if (k.length() > 0 && !k.equals("content-encoding") && !k.equals("content-length") && !k.equals("set-cookie")
                        && !k.startsWith("x-android"))
                        heads.put(k, e.getValue().get(0));
                }
                String text = in == null ? "" : Base64.encodeToString(readAll(in), Base64.NO_WRAP);
                whole = true;
                return new JSONObject().put("status", status).put("url", url.toString()).put("headers", heads)
                    .put("body", text);
            } finally {
                if (!whole) c.disconnect(); // otherwise the connection is reused for the next part
            }
        }
        throw new IOException("Too many redirects");
    }

    static byte[] readAll(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0;) out.write(b, 0, n);
            return out.toByteArray();
        } finally {
            in.close();
        }
    }
}
