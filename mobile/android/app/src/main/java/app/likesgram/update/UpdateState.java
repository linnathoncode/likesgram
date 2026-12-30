package app.likesgram.update;

/** Everything the update panel shows. */
final class UpdateState {
    enum Phase {
        /** Nothing going on. There may be a newer version to offer. */
        IDLE,
        /** Waiting for the person to let this app install apps, in Android's settings. */
        PERMISSION,
        DOWNLOADING,
        /** Android has the file. The app closes when it's installed. */
        INSTALLING,
        /** Android is asking the person whether to install it. */
        CONFIRMING,
    }

    final Phase phase;
    final String installed;
    /** The newer version on offer, or null. */
    final String available;
    final long bytes;
    final int percent;
    final boolean checking;
    /** GitHub was asked not long ago and had nothing newer. */
    final boolean newest;
    /** What went wrong with the last thing the person asked for, or null. */
    final String error;

    UpdateState(Phase phase, String installed, AppRelease release, int percent, boolean checking, boolean newest, String error) {
        this.phase = phase;
        this.installed = installed;
        this.available = release == null ? null : release.version;
        this.bytes = release == null ? 0 : release.bytes;
        this.percent = percent;
        this.checking = checking;
        this.newest = newest;
        this.error = error;
    }
}
