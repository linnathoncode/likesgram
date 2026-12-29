package app.likesgram.update;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/** Hears from Android how the install went. */
public final class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Updater updater = AndroidPhone.updater(context);
        int session = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_SUCCESS) return;
        if (status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
            updater.failed(session, status, intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            return;
        }
        Intent question = question(intent);
        if (question == null || !updater.confirming(session)) return;
        // Android shows this only while the app is in front, which it is right after Update is pressed.
        // Otherwise the panel still says that Android is asking, with a button to ask again.
        context.startActivity(question.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @SuppressWarnings("deprecation")
    private static Intent question(Intent answer) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return answer.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        return answer.getParcelableExtra(Intent.EXTRA_INTENT);
    }
}
