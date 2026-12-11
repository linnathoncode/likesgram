package app.likesgram;

import android.content.Intent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * What the web side (mobile/web/*.js) asks of Android:
 *  - request: an HTTP request to instagram.com with your login (replaces bridge.js).
 *  - cookie: one instagram.com cookie's value (sessionid, ds_user_id).
 *  - login: shows Instagram's own login page (LoginActivity) until it sets a session.
 *  - share: Android's share sheet for a post link (the slide's share button).
 */
@CapacitorPlugin(name = "Instagram")
public class InstagramPlugin extends Plugin {
    static final String IG = "https://www.instagram.com";
    private final ExecutorService pool = Executors.newFixedThreadPool(2);

    @PluginMethod
    public void request(PluginCall call) {
        String url = call.getString("url");
        String method = call.getString("method", "GET");
        if (url == null || !url.startsWith(IG + "/") || !("GET".equals(method) || "POST".equals(method))) {
            call.reject("only GET/POST to " + IG + " are allowed");
            return;
        }
        Map<String, String> headers = new HashMap<>();
        JSObject h = call.getObject("headers", new JSObject());
        for (Iterator<String> it = h.keys(); it.hasNext(); ) {
            String k = it.next();
            headers.put(k, h.getString(k));
        }
        if (Boolean.TRUE.equals(call.getBoolean("document", false))) {
            headers.put("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
            headers.put("Sec-Fetch-Dest", "document");
            headers.put("Sec-Fetch-Mode", "navigate");
            headers.put("Sec-Fetch-Site", "none");
            headers.put("Sec-Fetch-User", "?1");
        } else {
            headers.put("Origin", IG);
            headers.put("Sec-Fetch-Dest", "empty");
            headers.put("Sec-Fetch-Mode", "cors");
            headers.put("Sec-Fetch-Site", "same-origin");
            if (!headers.containsKey("Accept")) headers.put("Accept", "*/*");
        }
        String body = call.getString("body");
        byte[] bytes = body == null ? null : body.getBytes(StandardCharsets.UTF_8);
        pool.execute(() -> {
            try {
                IgHttp.Response r = IgHttp.fetch(getContext(), url, method, headers, bytes);
                JSObject out = new JSObject();
                out.put("status", r.status);
                out.put("url", r.url);
                out.put("body", IgHttp.text(r));
                call.resolve(out);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        });
    }

    @PluginMethod
    public void cookie(PluginCall call) {
        JSObject out = new JSObject();
        out.put("value", IgHttp.cookie(IG + "/", call.getString("name", "")));
        call.resolve(out);
    }

    /** Android's share sheet for a post link. */
    @PluginMethod
    public void share(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith(IG + "/")) { call.reject("only instagram.com links"); return; }
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, url);
        Intent chooser = Intent.createChooser(send, null);
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(chooser);
        call.resolve();
    }

    @PluginMethod
    public void login(PluginCall call) {
        startActivityForResult(call, new Intent(getContext(), LoginActivity.class), "loginDone");
    }

    @ActivityCallback
    private void loginDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject out = new JSObject();
        out.put("loggedIn", IgHttp.cookie(IG + "/", "sessionid") != null);
        call.resolve(out);
    }
}
