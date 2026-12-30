package app.likesgram.update;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import app.likesgram.update.UpdateState.Phase;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

import org.json.JSONArray;
import org.json.JSONException;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** A whole update, from GitHub's list to Android's answer, with a made-up phone and network. */
public class UpdaterTest {
    private static final String REPO = "someone/theapp";
    private static final String LIST = "https://api.github.com/repos/someone/theapp/releases?per_page=20";
    private static final String APK = "https://github.com/someone/theapp/releases/download/v0.2.0/theapp.apk";
    private static final String PACKAGE = "com.someone.theapp";

    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private final byte[] apk = new byte[300_000];
    private final FakePhone phone = new FakePhone();
    private final FakeWeb web = new FakeWeb();
    private final FakeMemory memory = new FakeMemory();
    private final ArrayDeque<Runnable> waiting = new ArrayDeque<>();
    private final List<UpdateState> seen = new ArrayList<>();
    private long now = 1_800_000_000_000L;
    private File file;
    private Updater updater;

    @Before
    public void setUp() throws Exception {
        new Random(1).nextBytes(apk);
        file = new File(folder.getRoot(), "update.apk");
        web.files.put(LIST, list("v0.2.0", apk.length, sha(apk)).getBytes("UTF-8"));
        web.files.put(APK, apk);
        updater = start();
    }

    private Updater start() {
        Updater u = new Updater(REPO, phone, web, memory, file, waiting::add, () -> now);
        u.listen(seen::add);
        return u;
    }

    private void work() {
        while (!waiting.isEmpty()) waiting.remove().run();
    }

    private void found() {
        updater.check(false);
        work();
        assertEquals("0.2.0", updater.state().available);
    }

    private static String sha(byte[] bytes) throws Exception {
        return Updater.hex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    private static String list(String tag, long size, String sha) throws JSONException {
        return new JSONArray().put(AppReleaseTest.release(tag, AppReleaseTest.asset("theapp.apk", APK, size).put("digest", "sha256:" + sha))).toString();
    }

    private void isIdleWith(String error) {
        UpdateState s = updater.state();
        assertEquals(Phase.IDLE, s.phase);
        assertEquals(error, s.error);
        assertEquals("the offer stays", "0.2.0", s.available);
        assertFalse("the download is cleared away", file.exists());
        assertTrue("no half-made install is left", phone.open.isEmpty());
    }

    // ---------- looking ----------

    @Test
    public void findsAnUpdateWithoutDownloadingIt() {
        found();
        assertEquals("0.1.0", updater.state().installed);
        assertEquals(apk.length, updater.state().bytes);
        assertEquals(Collections.singletonList(LIST), web.asked);
    }

    @Test
    public void asksGitHubAtMostOnceAnHourUnlessAsked() {
        found();
        now += Updater.CHECK_EVERY_MS - 1;
        updater.opened();
        work();
        assertEquals(1, web.asked.size());
        updater.check(true);
        work();
        assertEquals(2, web.asked.size());
        now += Updater.CHECK_EVERY_MS;
        updater.opened();
        work();
        assertEquals(3, web.asked.size());
    }

    @Test
    public void aClockSetBackDoesntStopTheChecks() {
        found();
        now -= 400L * 24 * 60 * 60_000;
        updater.opened();
        work();
        assertEquals(2, web.asked.size());
    }

    @Test
    public void twoChecksAtOnceAreOne() {
        updater.check(true);
        updater.check(true);
        assertTrue(updater.state().checking);
        work();
        assertEquals(1, web.asked.size());
        assertFalse(updater.state().checking);
    }

    @Test
    public void saysNothingWhenItsOwnCheckFailsAndTriesAgainNextTime() {
        web.offline = true;
        updater.opened();
        work();
        assertNull(updater.state().error);
        assertFalse("not claimed without an answer", updater.state().newest);
        web.offline = false;
        updater.opened();
        work();
        assertEquals("0.2.0", updater.state().available);
    }

    @Test
    public void saysWhyWhenACheckThePersonAskedForFails() {
        web.offline = true;
        updater.check(true);
        work();
        assertEquals(UpdateWords.OFFLINE, updater.state().error);
        web.offline = false;
        web.status = 403;
        updater.check(true);
        assertNull("the old error goes when a new check starts", updater.state().error);
        work();
        assertEquals(UpdateWords.BUSY, updater.state().error);
        web.status = 200;
        web.files.put(LIST, "<html>".getBytes());
        updater.check(true);
        work();
        assertEquals(UpdateWords.UNREADABLE, updater.state().error);
    }

    @Test
    public void remembersTheOfferUntilItsInstalled() {
        found();
        web.offline = true;
        updater = start();
        assertEquals("0.2.0", updater.state().available);
        phone.installed = new ApkInfo(PACKAGE, "0.2.0", 2000, Collections.singleton("key"));
        updater = start();
        assertNull(updater.state().available);
        assertNull(memory.get("found"));
        assertTrue("GitHub was asked just now", updater.state().newest);
    }

    @Test
    public void dropsAnOfferThatWasTakenDown() {
        found();
        web.files.put(LIST, "[]".getBytes());
        updater.check(true);
        work();
        assertNull(updater.state().available);
    }

    // ---------- updating ----------

    @Test
    public void downloadsAndHandsTheExactFileToAndroid() {
        found();
        seen.clear();
        updater.update();
        assertEquals(Phase.DOWNLOADING, updater.state().phase);
        work();
        assertEquals(Phase.INSTALLING, updater.state().phase);
        assertArrayEquals(apk, phone.committed);
        assertFalse(file.exists());
        int last = -1;
        for (UpdateState s : seen) {
            assertTrue(s.percent >= last && s.percent <= 100);
            last = s.percent;
        }
        assertEquals(100, last);
    }

    @Test
    public void doesNothingWithoutAnOffer() {
        updater.update();
        work();
        assertEquals(Phase.IDLE, updater.state().phase);
        assertTrue(web.asked.isEmpty());
    }

    @Test
    public void pressingTwiceDownloadsOnce() {
        found();
        updater.update();
        updater.update();
        work();
        updater.update();
        work();
        assertEquals(Arrays.asList(LIST, APK), web.asked);
    }

    @Test
    public void refusesADownloadThatIsCutShortTooLongOrChanged() {
        found();
        for (byte[] wrong : new byte[][] { Arrays.copyOf(apk, apk.length - 1), Arrays.copyOf(apk, apk.length + 1), flipped(), {} }) {
            web.files.put(APK, wrong);
            updater.update();
            work();
            isIdleWith(UpdateWords.BROKEN_DOWNLOAD);
        }
        assertNull(phone.committed);
        web.files.put(APK, apk);
        updater.update();
        work();
        assertEquals("and trying again works", Phase.INSTALLING, updater.state().phase);
        assertNull(updater.state().error);
    }

    @Test
    public void checksTheSizeEvenWithoutAChecksum() throws Exception {
        web.files.put(LIST, list("v0.2.0", apk.length, "none").getBytes("UTF-8"));
        found();
        for (byte[] wrong : new byte[][] { Arrays.copyOf(apk, 100), Arrays.copyOf(apk, apk.length * 3) }) {
            seen.clear();
            web.files.put(APK, wrong);
            updater.update();
            work();
            isIdleWith(UpdateWords.BROKEN_DOWNLOAD);
            for (UpdateState s : seen) assertTrue("stops at the size GitHub gave", s.percent <= 100);
        }
        assertNull(phone.committed);
    }

    private byte[] flipped() {
        byte[] out = apk.clone();
        out[150_000] ^= 1;
        return out;
    }

    @Test
    public void saysSoWhenTheConnectionDropsHalfway() {
        found();
        web.dropAfter = 100_000;
        updater.update();
        work();
        isIdleWith(UpdateWords.OFFLINE);
    }

    @Test
    public void saysSoWhenGitHubWontSendTheFile() {
        found();
        web.status = 404;
        updater.update();
        work();
        isIdleWith("GitHub wouldn't send the file (404). Try again later.");
    }

    @Test
    public void refusesAnAppThatAndroidWouldRefuse() {
        found();
        Object[][] cases = {
            { null, UpdateWords.NOT_AN_APP },
            { new ApkInfo("com.other", "0.2.0", 2000, Collections.singleton("key")), "The file on GitHub is a different app." },
            { new ApkInfo(PACKAGE, "0.2.0", 2000, Collections.singleton("other key")), UpdateWords.OTHER_KEY },
            { new ApkInfo(PACKAGE, "0.1.0", 1000, Collections.singleton("key")), "The file on GitHub isn't newer than the app you have." },
        };
        for (Object[] c : cases) {
            phone.inFile = (ApkInfo) c[0];
            updater.update();
            work();
            isIdleWith((String) c[1]);
        }
        assertNull(phone.committed);
    }

    @Test
    public void leavesTheKeyToAndroidWhenItCantBeRead() {
        found();
        phone.inFile = new ApkInfo(PACKAGE, "0.2.0", 2000, Collections.emptySet());
        updater.update();
        work();
        assertEquals(Phase.INSTALLING, updater.state().phase);
    }

    @Test
    public void cancelStopsADownload() {
        found();
        web.onRead = () -> updater.cancel();
        updater.update();
        work();
        isIdleWith(null);
        assertNull(phone.committed);
        web.onRead = null;
        updater.update();
        work();
        assertEquals(Phase.INSTALLING, updater.state().phase);
    }

    @Test
    public void aCancelledDownloadThatBreaksSaysNothing() {
        found();
        web.onRead = () -> updater.cancel();
        web.dropAfter = 0;
        updater.update();
        work();
        isIdleWith(null);
    }

    @Test
    public void aCancelledDownloadCantDisturbTheNextOne() {
        found();
        updater.update();
        updater.cancel();
        updater.update();
        work();
        assertEquals(Phase.INSTALLING, updater.state().phase);
        assertEquals("the first one stops at its first bytes", 1, phone.sessions);
    }

    @Test
    public void saysSoWhenTheInstallerRefuses() {
        found();
        phone.refuse = new SecurityException("no");
        updater.update();
        work();
        isIdleWith("Android couldn't install it: no");
    }

    @Test
    public void aCheckDuringADownloadDoesntSwapTheVersion() throws JSONException {
        found();
        updater.check(true);
        updater.update();
        web.files.put(LIST, list("v0.3.0", 1, "0").getBytes());
        work();
        assertEquals("0.2.0", updater.state().available);
        assertArrayEquals(apk, phone.committed);
    }

    // ---------- the permission ----------

    @Test
    public void waitsForThePermissionAndGoesOnWhenItsGiven() {
        found();
        phone.allowed = false;
        updater.update();
        work();
        assertEquals(Phase.PERMISSION, updater.state().phase);
        assertEquals("nothing is downloaded before", 1, web.asked.size());
        updater.opened();
        work();
        assertEquals("back without giving it", Phase.PERMISSION, updater.state().phase);
        phone.allowed = true;
        updater.opened();
        work();
        assertEquals(Phase.INSTALLING, updater.state().phase);
    }

    @Test
    public void goesOnAfterAndroidClosesTheAppForThePermission() {
        found();
        phone.allowed = false;
        updater.update();
        phone.allowed = true;
        updater = start();
        updater.opened();
        work();
        assertEquals(Phase.INSTALLING, updater.state().phase);
    }

    @Test
    public void doesntUpdateByItselfLongAfterwards() {
        found();
        phone.allowed = false;
        updater.update();
        phone.allowed = true;
        now += Updater.WANTED_FOR_MS;
        updater = start();
        updater.opened();
        work();
        assertEquals(Phase.IDLE, updater.state().phase);
        assertNull(phone.committed);
    }

    @Test
    public void doesntUpdateByItselfAfterAFinishedOrCancelledTry() {
        found();
        phone.allowed = false;
        updater.update();
        updater.cancel();
        phone.allowed = true;
        updater.opened();
        work();
        isIdleWith(null);
        assertNull(phone.committed);
    }

    // ---------- Android's answer ----------

    @Test
    public void showsThatAndroidIsAskingAndTakesNoForAnAnswer() {
        found();
        updater.update();
        work();
        assertTrue(updater.confirming(phone.sessions));
        assertEquals(Phase.CONFIRMING, updater.state().phase);
        updater.failed(phone.sessions, UpdateWords.ABORTED, "INSTALL_FAILED_ABORTED: User rejected permissions");
        phone.open.clear(); // Android ends the session itself
        isIdleWith(UpdateWords.CANCELLED);
    }

    @Test
    public void canAskAgainWhenAndroidsQuestionIsGone() {
        found();
        updater.update();
        work();
        updater.confirming(1);
        updater.update();
        // Android reports the end of the first session while the second try is under way.
        updater.failed(1, UpdateWords.ABORTED, "Session was abandoned");
        assertEquals(Phase.DOWNLOADING, updater.state().phase);
        work();
        assertEquals(Collections.singleton(2), phone.open.keySet());
        assertFalse(updater.confirming(1));
        assertTrue(updater.confirming(2));
    }

    @Test
    public void namesAndroidsReasons() {
        assertEquals(UpdateWords.OTHER_KEY, UpdateWords.forStatus(UpdateWords.CONFLICT, "x"));
        assertEquals(UpdateWords.NO_SPACE, UpdateWords.forStatus(UpdateWords.STORAGE, "x"));
        assertEquals("Android couldn't install it: why", UpdateWords.forStatus(1, "why"));
        assertEquals("Android couldn't install it.", UpdateWords.forStatus(1, null));
    }

    // ---------- the made-up parts ----------

    private final class FakePhone implements Updater.Phone {
        ApkInfo installed = new ApkInfo(PACKAGE, "0.1.0", 1000, Collections.singleton("key"));
        ApkInfo inFile = new ApkInfo(PACKAGE, "0.2.0", 2000, Collections.singleton("key"));
        boolean allowed = true;
        RuntimeException refuse;
        int sessions;
        final Map<Integer, byte[]> open = new HashMap<>();
        byte[] committed;

        @Override public ApkInfo installed() { return installed; }
        @Override public boolean mayInstall() { return allowed; }
        @Override public ApkInfo read(File apk) { return inFile; }
        @Override public int prepare(File apk) throws IOException {
            byte[] bytes = new byte[(int) apk.length()];
            try (InputStream in = new FileInputStream(apk)) {
                assertEquals(bytes.length, in.read(bytes));
            }
            open.put(++sessions, bytes);
            return sessions;
        }
        @Override public void commit(int session) {
            if (refuse != null) throw refuse;
            committed = open.get(session);
        }
        @Override public void abandon(int session) { open.remove(session); }
    }

    private static final class FakeWeb implements Updater.Web {
        final Map<String, byte[]> files = new HashMap<>();
        final List<String> asked = new ArrayList<>();
        boolean offline;
        int status = 200;
        int dropAfter = Integer.MAX_VALUE;
        Runnable onRead;

        @Override public Updater.Answer open(String url) throws IOException {
            asked.add(url);
            if (offline) throw new IOException("no network");
            byte[] bytes = files.get(url);
            return new Updater.Answer() {
                @Override public int status() { return status; }
                @Override public void close() {}
                @Override public InputStream body() {
                    return new ByteArrayInputStream(bytes) {
                        @Override public synchronized int read(byte[] into, int offset, int length) {
                            if (onRead != null) onRead.run();
                            if (pos >= dropAfter) sneak(new IOException("reset"));
                            return super.read(into, offset, length);
                        }
                    };
                }
            };
        }

        /** ByteArrayInputStream.read doesn't declare the IOException that a real connection throws. */
        @SuppressWarnings("unchecked")
        private static <E extends Exception> void sneak(Exception e) throws E {
            throw (E) e;
        }
    }

    private static final class FakeMemory implements Updater.Memory {
        final Map<String, String> kept = new HashMap<>();
        @Override public String get(String key) { return kept.get(key); }
        @Override public void put(String key, String value) {
            if (value == null) kept.remove(key); else kept.put(key, value);
        }
    }
}
