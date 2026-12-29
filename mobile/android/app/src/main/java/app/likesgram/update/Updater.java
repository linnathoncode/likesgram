package app.likesgram.update;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

import org.json.JSONException;

import app.likesgram.update.UpdateState.Phase;

/**
 * Finds a newer version on GitHub, downloads it when the person asks, and hands it to Android.
 * Nothing is downloaded or installed by itself.
 *
 * What touches the phone or the network is behind Phone, Web and Memory, so the tests can run
 * the whole thing without either.
 */
final class Updater {
    interface Phone {
        ApkInfo installed();
        /** Whether the person lets this app install apps. */
        boolean mayInstall();
        /** What's in the file, or null when it isn't a readable APK. */
        ApkInfo read(File apk);
        /** Copies the file into a new install session and returns the session's number. */
        int prepare(File apk) throws IOException;
        /** Asks Android to install it. The answer comes to result(). */
        void commit(int session) throws IOException;
        void abandon(int session);
    }

    interface Web {
        Answer open(String url) throws IOException;
    }

    interface Answer extends Closeable {
        int status() throws IOException;
        InputStream body() throws IOException;
    }

    /** A few short strings that outlive the app. */
    interface Memory {
        String get(String key);
        void put(String key, String value);
    }

    private static final String FOUND = "found", CHECKED_AT = "checkedAt", WANTED_AT = "wantedAt";
    /** Opening the app again within this time doesn't ask GitHub again. */
    static final long CHECK_EVERY_MS = 60 * 60_000L;
    /** Android can close the app when the permission is given. Back within this time, the update goes on by itself. */
    static final long WANTED_FOR_MS = 10 * 60_000L;
    private static final int NO_SESSION = -1;
    private static final int MAX_LIST_BYTES = 4 * 1024 * 1024;

    private final String repo;
    private final Phone phone;
    private final Web web;
    private final Memory memory;
    private final File file;
    private final Executor background;
    private final LongSupplier clock;
    private final ApkInfo installed;
    private Consumer<UpdateState> listener = state -> {};

    private Phase phase = Phase.IDLE;
    private AppRelease release;
    private int percent;
    private boolean checking;
    private String error;
    private int session = NO_SESSION;
    /** Goes up when a download is started or cancelled, so an old one can tell it's no longer wanted. */
    private int turn;

    /**
     * @param repo OWNER/NAME on GitHub
     * @param file where to keep the download until Android has it
     */
    Updater(String repo, Phone phone, Web web, Memory memory, File file, Executor background, LongSupplier clock) {
        this.repo = repo;
        this.phone = phone;
        this.web = web;
        this.memory = memory;
        this.file = file;
        this.background = background;
        this.clock = clock;
        installed = phone.installed();
        release = AppRelease.fromJson(memory.get(FOUND));
        if (release != null && AppRelease.compare(release.version, installed.versionName) <= 0) {
            release = null; // this is the version that was on offer
            memory.put(FOUND, null);
        }
        file.delete();
    }

    synchronized void listen(Consumer<UpdateState> listener) {
        this.listener = listener;
    }

    synchronized UpdateState state() {
        return new UpdateState(phase, installed.versionName, release, percent, checking,
            release == null && recent(CHECKED_AT, CHECK_EVERY_MS), error);
    }

    private void changed() {
        listener.accept(state());
    }

    /** The app came to the front: goes on with an update that waited for the permission, or looks for a new one. */
    void opened() {
        boolean goOn;
        synchronized (this) {
            boolean waiting = phase == Phase.PERMISSION || recent(WANTED_AT, WANTED_FOR_MS);
            goOn = waiting && release != null && (phase == Phase.IDLE || phase == Phase.PERMISSION) && phone.mayInstall();
            if (phase == Phase.PERMISSION && !goOn) {
                memory.put(WANTED_AT, null); // back without giving it
            }
        }
        if (goOn) update();
        else check(false);
    }

    /**
     * Asks GitHub for newer versions.
     *
     * @param asked true when the person pressed the button: always asks, and says so when it fails
     */
    void check(boolean asked) {
        synchronized (this) {
            if (checking || phase != Phase.IDLE) return;
            if (!asked && recent(CHECKED_AT, CHECK_EVERY_MS)) return;
            checking = true;
            if (asked) error = null;
            changed();
        }
        background.execute(() -> {
            AppRelease found = null;
            String problem = null;
            try {
                found = AppRelease.newest(releases(), repo, installed.versionName);
            } catch (Busy e) {
                problem = UpdateWords.BUSY;
            } catch (IOException e) {
                problem = UpdateWords.OFFLINE;
            } catch (JSONException e) {
                problem = UpdateWords.UNREADABLE;
            }
            synchronized (this) {
                checking = false;
                if (problem == null) {
                    memory.put(CHECKED_AT, Long.toString(clock.getAsLong()));
                    // A download started meanwhile keeps the version it's getting.
                    if (phase == Phase.IDLE) {
                        release = found;
                        memory.put(FOUND, found == null ? null : found.toJson());
                    }
                } else if (asked) {
                    error = problem;
                }
                changed();
            }
        });
    }

    private static final class Busy extends IOException {}

    private String releases() throws IOException {
        try (Answer answer = web.open("https://api.github.com/repos/" + repo + "/releases?per_page=20")) {
            int status = answer.status();
            if (status == 403 || status == 429) throw new Busy();
            if (status != 200) throw new IOException("GitHub answered " + status);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            InputStream in = answer.body();
            for (int n; (n = in.read(buffer)) > 0; ) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_LIST_BYTES) throw new IOException("too long");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** The person pressed Update (or Try again, or Ask again). */
    void update() {
        AppRelease wanted;
        int mine;
        synchronized (this) {
            if (release == null || phase == Phase.DOWNLOADING || phase == Phase.INSTALLING) return;
            dropSession();
            error = null;
            if (!phone.mayInstall()) {
                phase = Phase.PERMISSION;
                memory.put(WANTED_AT, Long.toString(clock.getAsLong()));
                changed();
                return;
            }
            memory.put(WANTED_AT, null);
            phase = Phase.DOWNLOADING;
            percent = 0;
            wanted = release;
            mine = ++turn;
            changed();
        }
        background.execute(() -> {
            String problem = null;
            try {
                download(wanted, mine);
                ApkInfo apk = phone.read(file);
                problem = apk == null ? UpdateWords.NOT_AN_APP : apk.problemOver(installed);
                if (problem == null) install(mine);
            } catch (Stopped e) {
                // cancelled: cancel() has already put things back
            } catch (UpdateFailure e) {
                problem = e.getMessage();
            } catch (IOException e) {
                problem = file.getParentFile().getUsableSpace() < wanted.bytes ? UpdateWords.NO_SPACE : UpdateWords.OFFLINE;
            } catch (RuntimeException e) {
                problem = UpdateWords.forStatus(-1, e.getMessage()); // the installer refused
            } finally {
                file.delete();
            }
            if (problem != null) fail(mine, problem);
        });
    }

    private static final class Stopped extends IOException {}

    /** A failure whose message is meant for the person. */
    private static final class UpdateFailure extends IOException {
        UpdateFailure(String message) { super(message); }
    }

    private void download(AppRelease wanted, int mine) throws IOException {
        MessageDigest digest = sha256();
        long got = 0;
        try (Answer answer = web.open(wanted.url)) {
            if (answer.status() != 200) throw new UpdateFailure("GitHub wouldn't send the file (" + answer.status() + "). Try again later.");
            try (InputStream in = answer.body(); OutputStream out = new FileOutputStream(file)) {
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) > 0; ) {
                    got += n;
                    if (got > wanted.bytes) break;
                    out.write(buffer, 0, n);
                    digest.update(buffer, 0, n);
                    progress(mine, (int) (got * 100 / wanted.bytes));
                }
            }
        }
        if (got != wanted.bytes || wanted.sha256 != null && !wanted.sha256.equals(hex(digest.digest()))) {
            throw new UpdateFailure(UpdateWords.BROKEN_DOWNLOAD);
        }
    }

    private synchronized void progress(int mine, int now) throws Stopped {
        if (mine != turn) throw new Stopped();
        if (now == percent) return;
        percent = now;
        changed();
    }

    private void install(int mine) throws IOException {
        int id = phone.prepare(file);
        synchronized (this) {
            if (mine != turn) {
                phone.abandon(id);
                throw new Stopped();
            }
            session = id;
            phase = Phase.INSTALLING;
            changed();
        }
        phone.commit(id);
    }

    private synchronized void fail(int mine, String problem) {
        if (mine != turn) return;
        dropSession();
        phase = Phase.IDLE;
        error = problem;
        changed();
    }

    private void dropSession() {
        if (session != NO_SESSION) phone.abandon(session);
        session = NO_SESSION;
    }

    /** Stops a download, or gives up waiting for the permission. */
    synchronized void cancel() {
        if (phase != Phase.DOWNLOADING && phase != Phase.PERMISSION) return;
        turn++;
        memory.put(WANTED_AT, null);
        phase = Phase.IDLE;
        error = null;
        changed();
    }

    /** Android needs the person's yes. Returns false for a session that's no longer wanted. */
    synchronized boolean confirming(int id) {
        if (id != session) return false;
        phase = Phase.CONFIRMING;
        changed();
        return true;
    }

    /** Android didn't install it. When it does, the app is closed, so there's nothing to hear. */
    synchronized void failed(int id, int status, String message) {
        if (id != session) return; // one that was replaced by a newer try
        session = NO_SESSION;
        phase = Phase.IDLE;
        error = UpdateWords.forStatus(status, message);
        changed();
    }

    private boolean recent(String key, long within) {
        String at = memory.get(key);
        if (at == null) return false;
        long age = clock.getAsLong() - Long.parseLong(at);
        return age >= 0 && age < within;
    }

    private static MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e); // every Android has it
        }
    }

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        return out.toString();
    }
}
