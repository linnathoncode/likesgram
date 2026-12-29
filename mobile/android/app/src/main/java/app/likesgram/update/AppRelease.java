package app.likesgram.update;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A release on GitHub that has an APK in it. */
final class AppRelease {
    /** v1.2.3, or 1.2. Tags that look like anything else aren't app versions. */
    private static final Pattern VERSION = Pattern.compile("v?(\\d{1,4})\\.(\\d{1,3})(?:\\.(\\d{1,3}))?");
    private static final Pattern SHA256 = Pattern.compile("sha256:([0-9a-fA-F]{64})");
    private static final long MAX_BYTES = 300L * 1024 * 1024;

    final String version;
    final String url;
    final long bytes;
    /** What GitHub says the file's SHA-256 is, or null when it doesn't say. */
    final String sha256;

    AppRelease(String version, String url, long bytes, String sha256) {
        this.version = version;
        this.url = url;
        this.bytes = bytes;
        this.sha256 = sha256;
    }

    /**
     * The newest release above the installed version that a phone can install, or null.
     *
     * @param json GitHub's list of releases (GET /repos/OWNER/NAME/releases)
     * @param repo OWNER/NAME. Files anywhere else are ignored.
     */
    static AppRelease newest(String json, String repo, String installed) throws JSONException {
        AppRelease best = null;
        JSONArray releases = new JSONArray(json);
        for (int i = 0; i < releases.length(); i++) {
            JSONObject release = releases.getJSONObject(i);
            if (release.optBoolean("draft") || release.optBoolean("prerelease")) continue;
            String version = clean(release.optString("tag_name"));
            if (version == null || compare(version, best == null ? installed : best.version) <= 0) continue;
            AppRelease found = apkIn(release.optJSONArray("assets"), version, repo);
            if (found != null) best = found;
        }
        return best;
    }

    private static AppRelease apkIn(JSONArray assets, String version, String repo) {
        if (assets == null) return null;
        String from = "https://github.com/" + repo.toLowerCase(Locale.ROOT) + "/releases/download/";
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.optJSONObject(i);
            if (asset == null) continue;
            String url = asset.optString("browser_download_url");
            long bytes = asset.optLong("size");
            if (!asset.optString("name").toLowerCase(Locale.ROOT).endsWith(".apk")) continue;
            if (!"uploaded".equals(asset.optString("state", "uploaded"))) continue;
            if (!url.toLowerCase(Locale.ROOT).startsWith(from) || bytes <= 0 || bytes > MAX_BYTES) continue;
            Matcher digest = SHA256.matcher(asset.optString("digest"));
            return new AppRelease(version, url, bytes, digest.matches() ? digest.group(1).toLowerCase(Locale.ROOT) : null);
        }
        return null;
    }

    /** "v0.22.0" as "0.22.0", or null when it isn't a version. */
    private static String clean(String tag) {
        if (tag == null || !VERSION.matcher(tag).matches()) return null;
        return tag.startsWith("v") ? tag.substring(1) : tag;
    }

    /** Above 0 when a is the newer version. Something that isn't a version is older than everything. */
    static int compare(String a, String b) {
        int[] x = numbers(a), y = numbers(b);
        for (int i = 0; i < x.length; i++) {
            if (x[i] != y[i]) return Integer.compare(x[i], y[i]);
        }
        return 0;
    }

    private static int[] numbers(String version) {
        Matcher m = VERSION.matcher(version == null ? "" : version);
        if (!m.matches()) return new int[] { -1, -1, -1 };
        String patch = m.group(3);
        return new int[] { Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), patch == null ? 0 : Integer.parseInt(patch) };
    }

    String toJson() {
        try {
            return new JSONObject().put("version", version).put("url", url).put("bytes", bytes).put("sha256", sha256).toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e); // only for NaN and infinite numbers
        }
    }

    /** What toJson wrote, or null when there's nothing usable. */
    static AppRelease fromJson(String json) {
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            return new AppRelease(o.getString("version"), o.getString("url"), o.getLong("bytes"), o.has("sha256") ? o.getString("sha256") : null);
        } catch (JSONException e) {
            return null;
        }
    }
}
