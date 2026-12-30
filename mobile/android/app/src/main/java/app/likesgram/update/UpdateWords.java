package app.likesgram.update;

/** What went wrong, for the person holding the phone. */
final class UpdateWords {
    static final String OFFLINE = "Couldn't reach GitHub. Check your connection and try again.";
    static final String BUSY = "GitHub is turning down checks from this network for now. Try again in an hour.";
    static final String UNREADABLE = "GitHub's answer didn't make sense. Try again later.";
    static final String BROKEN_DOWNLOAD = "The download didn't arrive whole. Try again.";
    static final String NOT_AN_APP = "Android can't read the downloaded file.";
    static final String NO_SPACE = "There isn't enough free space on the phone.";
    static final String OTHER_KEY = "This version was signed with a different key, so Android won't put it over the app you have.";
    static final String CANCELLED = "Not installed. The app you have is unchanged.";

    private UpdateWords() {}

    // PackageInstaller's STATUS_ numbers, written out so that this stays testable off a phone.
    static final int BLOCKED = 2, ABORTED = 3, INVALID = 4, CONFLICT = 5, STORAGE = 6, INCOMPATIBLE = 7;

    /** Android's reason for not installing, from PackageInstaller's status and message. */
    static String forStatus(int status, String message) {
        switch (status) {
            case ABORTED: return CANCELLED;
            case BLOCKED: return "Android blocked the install.";
            case INVALID: return "Android says the file is damaged.";
            case CONFLICT: return OTHER_KEY;
            case STORAGE: return NO_SPACE;
            case INCOMPATIBLE: return "This version doesn't run on this phone.";
            default: return "Android couldn't install it" + (message == null || message.isEmpty() ? "." : ": " + message);
        }
    }
}
