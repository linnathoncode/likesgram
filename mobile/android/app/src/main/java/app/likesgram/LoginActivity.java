package app.likesgram;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Instagram's own login page in a plain WebView. The app never touches the page (no scripts,
 * no reading of fields): it only watches Android's cookie jar, and closes once Instagram has set
 * a sessionid cookie. The jar is shared with the main WebView and with IgHttp.
 */
public class LoginActivity extends Activity {
    private static final String LOGIN = InstagramPlugin.IG + "/accounts/login/";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView web;
    private boolean done;

    private final Runnable poll = new Runnable() {
        @Override public void run() {
            if (checkDone()) return;
            handler.postDelayed(this, 1000);
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Stay on the web: no jumping into the Instagram app via intent:// links.
                String scheme = request.getUrl().getScheme();
                return !("https".equals(scheme) || "http".equals(scheme));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                checkDone();
            }
        });
        setContentView(web);
        setTitle("Log in to Instagram");
        web.loadUrl(LOGIN);
        handler.postDelayed(poll, 1000);
    }

    private boolean checkDone() {
        if (done) return true;
        if (IgHttp.cookie(InstagramPlugin.IG + "/", "sessionid") == null) return false;
        // Logged in. Instagram may still be on a "save your login info?" step; that's fine.
        done = true;
        CookieManager.getInstance().flush();
        setResult(RESULT_OK);
        finish();
        return true;
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) { web.goBack(); return; }
        setResult(RESULT_CANCELED);
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(poll);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
