package app.likesgram;

import android.graphics.Bitmap;
import android.os.Bundle;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import app.likesgram.update.UpdatePlugin;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app page is index.html from the extension (served by Capacitor). This does natively what
 * the extension's declarativeNetRequest rules and content script do in Chrome:
 *  - Post frames: the viewer loads https://www.instagram.com/p/CODE/ in iframes. On the phone
 *    those get the light Reels-style slide (web/slide.html + slide.js, with frame.js), answered
 *    here without any request to Instagram; the slide then reads the post from Instagram's
 *    media info. Instagram's own pages are still loaded for comments, for the embed, and when
 *    the slide asks for the full page (?lgm=page), and for the Reels feed the viewer branches
 *    off into (/reels/CODE/). Those are pages Instagram
 *    forbids (X-Frame-Options, CSP frame-ancestors) and answers with "Page not found" when asked
 *    for a frame. Those document loads are fetched here with your login, as a normal page
 *    open, their framing headers dropped, and frame.js (the extension's content script)
 *    injected at the top of <head>.
 *  - Thumbnails: Instagram's image servers may refuse to serve other sites
 *    (Cross-Origin-Resource-Policy); image loads from them are fetched here without that header.
 */
public class MainActivity extends BridgeActivity {
    private static final String TAG = "likesgram";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(InstagramPlugin.class);
        registerPlugin(UpdatePlugin.class);
        super.onCreate(savedInstanceState);
        WebView web = bridge.getWebView();
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        bridge.setWebViewClient(new Client(bridge));
        // Before a video's first frame, Android draws a grey "play" picture over it. Draw
        // nothing instead: the post's own poster image shows through.
        web.setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public Bitmap getDefaultVideoPoster() {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            }
        });

        // Back closes what's open in the page (the viewer, the date picker), like the
        // extension's Back/Esc. On the grid it sends the app to the background, keeping its state.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                web.evaluateJavascript(BACK_JS, value -> {
                    if (!"1".equals(value)) moveTaskToBack(true);
                });
            }
        });
    }

    private static final String BACK_JS = "(function () {"
        + "var v = document.getElementById('viewer');"
        + "if (v && !v.hidden) { document.getElementById('back').click(); return 1; }"
        + "var p = document.getElementById('date-panel');"
        + "if (p && !p.hidden) { document.querySelector('#dates .date-btn').click(); return 1; }"
        + "var u = document.getElementById('update-panel');"
        + "if (u && !u.hidden) { document.querySelector('.brand').click(); return 1; }"
        + "return 0; })()";

    static class Client extends BridgeWebViewClient {
        private static final Pattern SLIDE = Pattern.compile("^/(p|reel)/[A-Za-z0-9_-]+/$");
        private static final Pattern POST_PAGE = Pattern.compile("^/(p|reels?)/[A-Za-z0-9_-]+/(embed/captioned/|comments/)?$");
        private static final Pattern HEAD = Pattern.compile("<head[^>]*>", Pattern.CASE_INSENSITIVE);
        private final Bridge bridge;
        private String frameScript, slidePage;

        Client(Bridge bridge) {
            super(bridge);
            this.bridge = bridge;
        }

        // Capacitor sends navigations away from the app to other apps, frames included. A post
        // frame moving within instagram.com (the slide opening the comments or the full post
        // page) stays in its frame.
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame() && "https".equals(request.getUrl().getScheme())
                    && "www.instagram.com".equals(request.getUrl().getHost())) return false;
            return super.shouldOverrideUrlLoading(view, request);
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            try {
                if ("GET".equals(request.getMethod()) && !request.isForMainFrame()) {
                    String host = request.getUrl().getHost();
                    String path = request.getUrl().getPath();
                    Map<String, String> h = lower(request.getRequestHeaders());
                    String accept = h.get("accept");
                    boolean html = accept == null || accept.contains("text/html");
                    if ("www.instagram.com".equals(host) && path != null && html) {
                        // A post the viewer opens: the light slide (no request to Instagram here).
                        // Instagram's own page only when the slide asks for it (?lgm=page), for
                        // comments, for the embed, and for the Reels feed (/reels/CODE/).
                        if (SLIDE.matcher(path).matches() && request.getUrl().getQuery() == null) return slide();
                        if (POST_PAGE.matcher(path).matches()) return postPage(request.getUrl().toString());
                    }
                    if (host != null && (host.endsWith(".cdninstagram.com") || host.endsWith(".fbcdn.net"))
                            && accept != null && accept.startsWith("image/") && !h.containsKey("range")) {
                        return image(request.getUrl().toString());
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "intercept failed for " + request.getUrl(), e);
            }
            return super.shouldInterceptRequest(view, request);
        }

        private WebResourceResponse postPage(String url) throws IOException {
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
            headers.put("Sec-Fetch-Dest", "document");
            headers.put("Sec-Fetch-Mode", "navigate");
            headers.put("Sec-Fetch-Site", "none");
            headers.put("Sec-Fetch-User", "?1");
            headers.put("Upgrade-Insecure-Requests", "1");
            IgHttp.Response r = IgHttp.fetch(bridge.getContext(), url, "GET", headers, null);
            String html = IgHttp.text(r);
            String tag = "<script>" + frameScript() + "</script>";
            Matcher m = HEAD.matcher(html);
            html = m.find() ? html.substring(0, m.end()) + tag + html.substring(m.end()) : tag + html;
            return response(r, "text/html", html.getBytes(StandardCharsets.UTF_8));
        }

        private WebResourceResponse slide() throws IOException {
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            byte[] body = slidePage().getBytes(StandardCharsets.UTF_8);
            return new WebResourceResponse("text/html", "utf-8", 200, "OK", headers, new ByteArrayInputStream(body));
        }

        private synchronized String slidePage() throws IOException {
            if (slidePage == null) {
                String page = asset("slide.html");
                String scripts = "<script>" + frameScript() + "</script>\n<script>" + asset("slide.js") + "</script>";
                slidePage = page.replace("<!--SCRIPTS-->", scripts);
            }
            return slidePage;
        }

        private String asset(String name) throws IOException {
            try (InputStream in = bridge.getContext().getAssets().open("public/mobile/" + name)) {
                return new String(IgHttp.readAll(in), StandardCharsets.UTF_8);
            }
        }

        private WebResourceResponse image(String url) throws IOException {
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept", "image/avif,image/webp,image/*,*/*;q=0.8");
            IgHttp.Response r = IgHttp.fetch(bridge.getContext(), url, "GET", headers, null);
            String type = r.contentType == null ? "image/jpeg" : r.contentType.split(";")[0].trim();
            return response(r, type, r.body);
        }

        private WebResourceResponse response(IgHttp.Response r, String mime, byte[] body) {
            Map<String, String> out = new HashMap<>();
            if (r.headers != null) {
                for (Map.Entry<String, List<String>> e : r.headers.entrySet()) {
                    if (e.getKey() == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                    String k = e.getKey().toLowerCase(Locale.ROOT);
                    if (k.equals("x-frame-options") || k.startsWith("content-security-policy")
                            || k.startsWith("cross-origin-") || k.equals("content-length")
                            || k.equals("content-encoding") || k.equals("transfer-encoding")
                            || k.equals("set-cookie") || k.equals("content-type")) continue;
                    out.put(e.getKey(), e.getValue().get(e.getValue().size() - 1));
                }
            }
            int status = r.status >= 200 && r.status < 300 || r.status >= 400 && r.status < 600 ? r.status : 200;
            String reason = status < 300 ? "OK" : "Error";
            InputStream in = new ByteArrayInputStream(body);
            return new WebResourceResponse(mime, "text/html".equals(mime) ? "utf-8" : null, status, reason, out, in);
        }

        private synchronized String frameScript() throws IOException {
            if (frameScript == null) frameScript = asset("frame.js");
            return frameScript;
        }

        private static Map<String, String> lower(Map<String, String> h) {
            Map<String, String> out = new HashMap<>();
            if (h != null) for (Map.Entry<String, String> e : h.entrySet()) out.put(e.getKey().toLowerCase(Locale.ROOT), e.getValue());
            return out;
        }
    }
}
