package app.likesgram.update;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

/** Which release on GitHub gets offered, from GitHub's own list. */
public class AppReleaseTest {
    private static final String REPO = "someone/theapp";
    private static final String FILES = "https://github.com/someone/theapp/releases/download/";
    private static final String SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    static JSONObject asset(String name, String url, long size) throws JSONException {
        return new JSONObject().put("name", name).put("browser_download_url", url).put("size", size)
            .put("state", "uploaded").put("digest", "sha256:" + SHA);
    }

    static JSONObject release(String tag, JSONObject... assets) throws JSONException {
        return new JSONObject().put("tag_name", tag).put("draft", false).put("prerelease", false).put("assets", new JSONArray(assets));
    }

    static JSONObject withApk(String tag) throws JSONException {
        return release(tag, asset("theapp.apk", FILES + tag + "/theapp.apk", 1000));
    }

    private static AppRelease newest(String installed, JSONObject... releases) throws JSONException {
        return AppRelease.newest(new JSONArray(releases).toString(), REPO, installed);
    }

    @Test
    public void offersANewerVersionWithItsFile() throws JSONException {
        AppRelease found = newest("0.21.0", withApk("v0.22.0"));
        assertEquals("0.22.0", found.version);
        assertEquals(FILES + "v0.22.0/theapp.apk", found.url);
        assertEquals(1000, found.bytes);
        assertEquals(SHA, found.sha256);
    }

    @Test
    public void offersNothingForTheSameOrAnOlderVersion() throws JSONException {
        assertNull(newest("0.22.0", withApk("v0.22.0")));
        assertNull(newest("0.22.0", withApk("v0.21.9")));
        assertNull(newest("0.22.0"));
    }

    @Test
    public void picksTheHighestVersionWhateverTheOrder() throws JSONException {
        assertEquals("0.10.0", newest("0.2.0", withApk("v0.9.0"), withApk("v0.10.0"), withApk("v0.3.0")).version);
    }

    @Test
    public void comparesNumbersNotText() throws JSONException {
        assertTrue(AppRelease.compare("0.10.0", "0.9.9") > 0);
        assertTrue(AppRelease.compare("1.0", "0.99.99") > 0);
        assertEquals(0, AppRelease.compare("1.2", "v1.2.0"));
        assertTrue(AppRelease.compare("0.0.1", "not a version") > 0);
    }

    @Test
    public void skipsDraftsAndTestReleases() throws JSONException {
        assertNull(newest("0.1.0", withApk("v0.2.0").put("draft", true), withApk("v0.3.0").put("prerelease", true)));
    }

    @Test
    public void skipsTagsThatArentVersions() throws JSONException {
        assertNull(newest("0.1.0", withApk("nightly"), withApk("v2.0.0-beta"), withApk("v1"), withApk("v1.2.3.4"), withApk("")));
    }

    @Test
    public void skipsAReleaseWithoutAnApkForAnOlderOneThatHasIt() throws JSONException {
        JSONObject zipOnly = release("v0.4.0", asset("theapp-0.4.0.zip", FILES + "v0.4.0/theapp-0.4.0.zip", 1000));
        assertEquals("0.3.0", newest("0.2.0", zipOnly, release("v0.5.0"), withApk("v0.3.0")).version);
    }

    @Test
    public void takesFilesOnlyFromThisReposReleases() throws JSONException {
        assertNull(newest("0.1.0", release("v0.2.0", asset("a.apk", "https://example.com/a.apk", 10))));
        assertNull(newest("0.1.0", release("v0.2.0", asset("a.apk", "http://github.com/someone/theapp/releases/download/v0.2.0/a.apk", 10))));
        assertNull(newest("0.1.0", release("v0.2.0", asset("a.apk", "https://github.com/someone/theapp-evil/releases/download/v0.2.0/a.apk", 10))));
        assertNotNull(newest("0.1.0", release("v0.2.0", asset("A.APK", "https://github.com/Someone/TheApp/releases/download/v0.2.0/A.APK", 10))));
    }

    @Test
    public void skipsAFileThatIsEmptyHugeOrStillUploading() throws JSONException {
        String url = FILES + "v0.2.0/theapp.apk";
        assertNull(newest("0.1.0", release("v0.2.0", asset("theapp.apk", url, 0))));
        assertNull(newest("0.1.0", release("v0.2.0", asset("theapp.apk", url, 5_000_000_000L))));
        assertNull(newest("0.1.0", release("v0.2.0", asset("theapp.apk", url, 10).put("state", "starter"))));
    }

    @Test
    public void doesWithoutAChecksumWhenGitHubGivesNone() throws JSONException {
        JSONObject file = asset("theapp.apk", FILES + "v0.2.0/theapp.apk", 10);
        assertNull(newest("0.1.0", release("v0.2.0", file.put("digest", JSONObject.NULL))).sha256);
        assertNull(newest("0.1.0", release("v0.2.0", file.put("digest", "md5:123"))).sha256);
    }

    @Test(expected = JSONException.class)
    public void refusesAnAnswerThatIsntAList() throws JSONException {
        AppRelease.newest("<html>Sign in to this Wi-Fi</html>", REPO, "0.1.0");
    }

    @Test
    public void survivesBeingSaved() throws JSONException {
        AppRelease back = AppRelease.fromJson(new AppRelease("0.2.0", FILES + "x", 12, SHA).toJson());
        assertEquals("0.2.0", back.version);
        assertEquals(FILES + "x", back.url);
        assertEquals(12, back.bytes);
        assertEquals(SHA, back.sha256);
        assertNull(AppRelease.fromJson(new AppRelease("0.2.0", FILES + "x", 12, null).toJson()).sha256);
        assertNull(AppRelease.fromJson(null));
        assertNull(AppRelease.fromJson("{}"));
        assertNull(AppRelease.fromJson("garbage"));
    }
}
