package app.likesgram.update;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;

/** The Android side of Updater: the package manager, the network and a few saved strings. */
final class AndroidPhone implements Updater.Phone, Updater.Web, Updater.Memory {
    static final String REPO = "linnathoncode/likesgram";
    private static Updater updater;

    /** One for the whole app, so the installer's answer finds the update that asked. */
    static synchronized Updater updater(Context context) {
        if (updater == null) {
            Context app = context.getApplicationContext();
            AndroidPhone phone = new AndroidPhone(app);
            updater = new Updater(REPO, phone, phone, phone, new File(app.getCacheDir(), "update.apk"),
                Executors.newSingleThreadExecutor(), System::currentTimeMillis);
        }
        return updater;
    }

    private final Context context;
    private final PackageManager packages;
    private final SharedPreferences saved;

    private AndroidPhone(Context context) {
        this.context = context;
        packages = context.getPackageManager();
        saved = context.getSharedPreferences("update", Context.MODE_PRIVATE);
    }

    // ---------- packages ----------

    @SuppressWarnings("deprecation")
    private static int signerFlags() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    @Override
    public ApkInfo installed() {
        try {
            return info(packages.getPackageInfo(context.getPackageName(), signerFlags()));
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e); // this app is running, so it's installed
        }
    }

    @Override
    public ApkInfo read(File apk) {
        PackageInfo found = packages.getPackageArchiveInfo(apk.getPath(), signerFlags());
        return found == null ? null : info(found);
    }

    @SuppressWarnings("deprecation")
    private static ApkInfo info(PackageInfo p) {
        long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? p.getLongVersionCode() : p.versionCode;
        Signature[] signers = p.signatures;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            SigningInfo signing = p.signingInfo;
            signers = signing == null ? null : signing.getApkContentsSigners();
        }
        Set<String> prints = new HashSet<>();
        if (signers != null) for (Signature s : signers) prints.add(fingerprint(s.toByteArray()));
        return new ApkInfo(p.packageName, p.versionName, code, prints);
    }

    private static String fingerprint(byte[] certificate) {
        try {
            return Updater.hex(MessageDigest.getInstance("SHA-256").digest(certificate));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---------- installing ----------

    @Override
    public boolean mayInstall() {
        return packages.canRequestPackageInstalls();
    }

    /** Android's page where the person lets this app install apps. */
    static Intent permissionPage(Context context) {
        return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", context.getPackageName(), null));
    }

    @Override
    public int prepare(File apk) throws IOException {
        PackageInstaller installer = packages.getPackageInstaller();
        // Left over from a time the app was closed halfway.
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) abandon(old.getSessionId());

        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        // An app updating itself doesn't have to ask again on Android 12 and newer. Android decides, and asks when it wants to.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id);
             InputStream in = new FileInputStream(apk);
             OutputStream out = session.openWrite("app.apk", 0, apk.length())) {
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            session.fsync(out);
        } catch (IOException | RuntimeException e) {
            abandon(id);
            throw e;
        }
        return id;
    }

    // The installer adds its answer to the intent, so it has to be a mutable one. It names our own
    // unexported receiver, so nobody else gets it.
    @Override
    public void commit(int id) throws IOException {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent answer = PendingIntent.getBroadcast(context, id, new Intent(context, UpdateReceiver.class), flags);
        try (PackageInstaller.Session session = packages.getPackageInstaller().openSession(id)) {
            session.commit(answer.getIntentSender());
        }
    }

    @Override
    public void abandon(int id) {
        try {
            packages.getPackageInstaller().abandonSession(id);
        } catch (RuntimeException e) {
            // already finished or gone
        }
    }

    // ---------- network ----------

    @Override
    public Updater.Answer open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(30_000);
        connection.setRequestProperty("User-Agent", "likesgram-android");
        // The size of the file is checked against GitHub's, so it has to come as it is.
        connection.setRequestProperty("Accept-Encoding", "identity");
        return new Updater.Answer() {
            @Override
            public int status() throws IOException { return connection.getResponseCode(); }

            @Override
            public InputStream body() throws IOException { return connection.getInputStream(); }

            @Override
            public void close() { connection.disconnect(); }
        };
    }

    // ---------- memory ----------

    @Override
    public String get(String key) {
        return saved.getString(key, null);
    }

    @Override
    public void put(String key, String value) {
        saved.edit().putString(key, value).apply();
    }
}
