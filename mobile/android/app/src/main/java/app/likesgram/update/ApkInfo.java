package app.likesgram.update;

import java.util.Set;

/** What Android reads out of an APK, or knows about the installed app. */
final class ApkInfo {
    final String packageName;
    final String versionName;
    final long versionCode;
    /** SHA-256 of each signing certificate. Empty when Android couldn't read them. */
    final Set<String> signers;

    ApkInfo(String packageName, String versionName, long versionCode, Set<String> signers) {
        this.packageName = packageName;
        this.versionName = versionName;
        this.versionCode = versionCode;
        this.signers = signers;
    }

    /**
     * Why this APK can't go over the installed app, or null when it can. Android checks the same
     * things itself; asking first gives a reason a person can read.
     */
    String problemOver(ApkInfo installed) {
        if (!installed.packageName.equals(packageName)) return "The file on GitHub is a different app.";
        if (!signers.isEmpty() && !installed.signers.isEmpty() && !signers.equals(installed.signers)) return UpdateWords.OTHER_KEY;
        if (versionCode <= installed.versionCode) return "The file on GitHub isn't newer than the app you have.";
        return null;
    }
}
