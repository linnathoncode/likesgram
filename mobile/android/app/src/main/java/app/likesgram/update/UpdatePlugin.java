package app.likesgram.update;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.Locale;

/**
 * The update for the page: what to show ("state"), and the buttons. The page never says what to
 * download; that comes from GitHub, checked in Updater.
 */
@CapacitorPlugin(name = "AppUpdate")
public class UpdatePlugin extends Plugin {
    private Updater updater;

    @Override
    public void load() {
        updater = AndroidPhone.updater(getContext());
        updater.listen(state -> notifyListeners("state", json(state)));
    }

    @Override
    protected void handleOnResume() {
        updater.opened();
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(json(updater.state()));
    }

    @PluginMethod
    public void check(PluginCall call) {
        updater.check(true);
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        updater.update();
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        updater.cancel();
        call.resolve();
    }

    @PluginMethod
    public void openPermission(PluginCall call) {
        getActivity().startActivity(AndroidPhone.permissionPage(getContext()));
        call.resolve();
    }

    private static JSObject json(UpdateState s) {
        JSObject out = new JSObject();
        out.put("phase", s.phase.name().toLowerCase(Locale.ROOT));
        out.put("installed", s.installed);
        out.put("available", s.available == null ? JSONObject.NULL : s.available);
        out.put("bytes", s.bytes);
        out.put("percent", s.percent);
        out.put("checking", s.checking);
        out.put("newest", s.newest);
        out.put("error", s.error == null ? JSONObject.NULL : s.error);
        return out;
    }
}
