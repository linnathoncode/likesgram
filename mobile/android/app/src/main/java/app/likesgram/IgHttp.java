package app.likesgram;

import android.content.Context;
import android.webkit.CookieManager;
import android.webkit.WebSettings;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

/**
 * Plain HTTP with the WebView's instagram.com login: every request carries the cookies Android's
 * CookieManager holds for its address (the login screen and the post frames share that jar), and
 * cookies the answer sets go back into it. Redirects are followed by hand so each hop's cookies
 * are kept. Requests look like the WebView's own (same User-Agent).
 */
final class IgHttp {
    static final class Response {
        int status;
        String url;
        byte[] body;
        Map<String, List<String>> headers;
        String contentType;
    }

    private static String userAgent;

    static String userAgent(Context context) {
        if (userAgent == null) userAgent = WebSettings.getDefaultUserAgent(context);
        return userAgent;
    }

    static String cookie(String url, String name) {
        String all = CookieManager.getInstance().getCookie(url);
        if (all == null) return null;
        for (String part : all.split(";")) {
            int eq = part.indexOf('=');
            if (eq > 0 && part.substring(0, eq).trim().equals(name)) return part.substring(eq + 1).trim();
        }
        return null;
    }

    static boolean allowedHost(String host) {
        if (host == null) return false;
        return host.equals("instagram.com") || host.endsWith(".instagram.com")
            || host.endsWith(".cdninstagram.com") || host.endsWith(".fbcdn.net");
    }

    /** headers: extra request headers (may be null). body: for POST, else null. */
    static Response fetch(Context context, String url, String method, Map<String, String> headers, byte[] body) throws IOException {
        CookieManager jar = CookieManager.getInstance();
        String current = url;
        for (int hop = 0; hop < 8; hop++) {
            URL u = new URL(current);
            if (!"https".equals(u.getProtocol()) || !allowedHost(u.getHost())) {
                throw new IOException("refusing to fetch " + u.getProtocol() + "://" + u.getHost());
            }
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(40000);
            c.setRequestMethod(method);
            c.setRequestProperty("User-Agent", userAgent(context));
            c.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
            if (headers != null) for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
            String cookies = jar.getCookie(current);
            if (cookies != null && !cookies.isEmpty()) c.setRequestProperty("Cookie", cookies);
            if (body != null && "POST".equals(method)) {
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream out = c.getOutputStream()) { out.write(body); }
            }
            int status = c.getResponseCode();
            List<String> setCookies = c.getHeaderFields().get("Set-Cookie");
            if (setCookies == null) setCookies = c.getHeaderFields().get("set-cookie");
            if (setCookies != null) for (String sc : setCookies) jar.setCookie(current, sc);

            String location = c.getHeaderField("Location");
            if (status >= 300 && status < 400 && location != null) {
                c.disconnect();
                current = new URL(u, location).toString();
                if (status == 303 || ((status == 301 || status == 302) && "POST".equals(method))) {
                    method = "GET";
                    body = null;
                }
                continue;
            }
            Response r = new Response();
            r.status = status;
            r.url = current;
            r.headers = c.getHeaderFields();
            r.contentType = c.getContentType();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            r.body = in == null ? new byte[0] : readAll(in);
            c.disconnect();
            jar.flush();
            return r;
        }
        throw new IOException("too many redirects");
    }

    static byte[] readAll(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = s.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    static String text(Response r) {
        return new String(r.body, StandardCharsets.UTF_8);
    }

    private IgHttp() {}
}
