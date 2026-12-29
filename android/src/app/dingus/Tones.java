package app.dingus;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.media.RingtoneManager;
import android.net.Uri;
import android.provider.MediaStore;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Saved tones live in the phone's own Ringtones and Notifications folders, so Files and the system sound picker both show them. */
final class Tones {
    // Column names newer than the API 23 stubs this compiles against.
    private static final String PATH = "relative_path", PENDING = "is_pending";
    private static final Uri STORE = MediaStore.Audio.Media.getContentUri("external_primary");

    static String folder(String kind) { return ("notification".equals(kind) ? "Notifications" : "Ringtones") + "/Dingus"; }

    static JSONObject save(Context c, File audio, boolean aac, String name, String kind) throws IOException, JSONException {
        ContentResolver r = c.getContentResolver();
        boolean ring = !"notification".equals(kind);
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name + (aac ? ".m4a" : ".wav"));
        v.put(MediaStore.MediaColumns.TITLE, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, aac ? "audio/mp4" : "audio/x-wav");
        v.put(PATH, folder(kind) + "/");
        v.put(MediaStore.Audio.AudioColumns.IS_RINGTONE, ring);
        v.put(MediaStore.Audio.AudioColumns.IS_NOTIFICATION, !ring);
        v.put(MediaStore.Audio.AudioColumns.IS_MUSIC, false);
        v.put(PENDING, 1);
        Uri u = r.insert(STORE, v);
        if (u == null) throw new IOException("Android refused to create the file.");
        try {
            OutputStream o = r.openOutputStream(u);
            if (o == null) throw new IOException("Android refused to open the file.");
            try { Encoder.copy(new FileInputStream(audio), o); } finally { o.close(); }
            v = new ContentValues();
            v.put(PENDING, 0);
            r.update(u, v, null, null);
        } catch (IOException e) {
            r.delete(u, null, null);
            throw e;
        }
        JSONArray a = list(r, u, null, null);
        if (a.length() == 0) throw new IOException("The saved file could not be found again.");
        return a.getJSONObject(0);
    }

    static JSONArray all(Context c) throws JSONException {
        JSONArray a = list(c.getContentResolver(), STORE, PATH + " IN (?,?)", new String[] {"Ringtones/Dingus/", "Notifications/Dingus/"});
        Uri ring = RingtoneManager.getActualDefaultRingtoneUri(c, RingtoneManager.TYPE_RINGTONE);
        Uri ding = RingtoneManager.getActualDefaultRingtoneUri(c, RingtoneManager.TYPE_NOTIFICATION);
        for (int i = 0; i < a.length(); i++) {
            JSONObject t = a.getJSONObject(i);
            t.put("current", same(Uri.parse(t.getString("uri")), "notification".equals(t.getString("kind")) ? ding : ring));
        }
        return a;
    }

    /** The address of one of our own saved sounds. Anything else is refused, whatever the page asks for. */
    private static Uri mine(Context c, String uri) throws IOException, JSONException {
        JSONArray a = all(c);
        for (int i = 0; i < a.length(); i++) if (a.getJSONObject(i).getString("uri").equals(uri)) return Uri.parse(uri);
        throw new IOException("That ding is no longer on this phone.");
    }

    static InputStream open(Context c, String uri) throws IOException, JSONException {
        InputStream in = c.getContentResolver().openInputStream(mine(c, uri));
        if (in == null) throw new IOException("Android refused to open the file.");
        return in;
    }

    static void delete(Context c, String uri) throws IOException, JSONException {
        if (c.getContentResolver().delete(mine(c, uri), null, null) < 1) throw new IOException("Android did not delete the file.");
    }

    /** Android may add a user id or a ?title= to the address it gives back, so compare the provider and the row only. */
    private static boolean same(Uri mine, Uri theirs) {
        if (theirs == null || theirs.getAuthority() == null) return false;
        String host = theirs.getAuthority();
        return host.substring(host.indexOf('@') + 1).equals(mine.getAuthority()) && mine.getLastPathSegment().equals(theirs.getLastPathSegment());
    }

    private static JSONArray list(ContentResolver r, Uri from, String where, String[] args) throws JSONException {
        JSONArray out = new JSONArray();
        Cursor q = r.query(from, new String[] {"_id", MediaStore.MediaColumns.DISPLAY_NAME, PATH}, where, args, "date_added DESC");
        if (q == null) return out;
        try {
            while (q.moveToNext()) {
                String file = q.getString(1), path = q.getString(2);
                int dot = file.lastIndexOf('.');
                String kind = path != null && path.startsWith("Notifications") ? "notification" : "ringtone";
                out.put(new JSONObject().put("uri", Uri.withAppendedPath(STORE, q.getString(0)).toString())
                    .put("name", dot > 0 ? file.substring(0, dot) : file).put("kind", kind).put("folder", folder(kind)));
            }
        } finally {
            q.close();
        }
        return out;
    }
}
