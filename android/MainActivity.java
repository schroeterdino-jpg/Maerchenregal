package de.dino.maerchenregal;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

/** Zeigt das Maerchenregal (die Webseite) im eigenen Fenster. Der eingebaute Schluessel ersetzt die Spotify-Anmeldung. */
public class MainActivity extends Activity {

    private WebView web;
    private int ro, ru; // Platz fuer Statusleiste und Navigationsleiste (CSS-Pixel)

    private static boolean eigeneSeite(Uri u) {
        try { return u != null && "https".equals(u.getScheme()) && u.getHost() != null && u.getHost().equalsIgnoreCase(Uri.parse(Konfig.URL).getHost()); } catch (Throwable e) { return false; }
    }

    private void raender() {
        if (web == null) return;
        web.evaluateJavascript("(function(){var s=document.documentElement.style;s.setProperty('--sit','" + ro + "px');s.setProperty('--sib','" + ru + "px')})()", null);
    }

    /** Bruecke fuer die Seite: Schluessel, Version (fuer die Update-Meldung), Download oeffnen */
    public class Bruecke {
        @JavascriptInterface public String schluessel() { return Konfig.SCHLUESSEL; }
        @JavascriptInterface public String version() {
            try { return new JSONObject().put("code", getPackageManager().getPackageInfo(getPackageName(), 0).versionCode).put("repo", Konfig.REPO).toString(); } catch (Throwable t) { return "{}"; }
        }
        @JavascriptInterface public void oeffnen(String url) {
            try { if (url != null && url.startsWith("https://")) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (Throwable ignored) { }
        }
    }

    @Override
    protected void onCreate(Bundle s) {
        super.onCreate(s);
        getWindow().setStatusBarColor(Color.parseColor("#0b0920"));
        getWindow().setNavigationBarColor(Color.parseColor("#0b0920"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b0920"));
        setContentView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setOnApplyWindowInsetsListener((v, ins) -> {
            float d = getResources().getDisplayMetrics().density;
            ro = Math.round(ins.getSystemWindowInsetTop() / d);
            ru = Math.round(ins.getSystemWindowInsetBottom() / d);
            raender();
            return v.onApplyWindowInsets(ins);
        });

        WebSettings st = web.getSettings();
        st.setJavaScriptEnabled(true);
        st.setDomStorageEnabled(true);
        st.setCacheMode(WebSettings.LOAD_NO_CACHE); // immer die aktuelle Seite vom Server
        st.setAllowFileAccess(false);
        web.addJavascriptInterface(new Bruecke(), "MRApp");

        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { raender(); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (eigeneSeite(u)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Throwable ignored) { }
                return true; // fremde Seiten nie im App-Fenster (die Bruecke bleibt bei der eigenen Seite)
            }
        });
        web.loadUrl(Konfig.URL);
    }

    @Override
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        // erst offene Fenster in der Seite schliessen (Spieler, Reinschauen, Menue), sonst App verlassen
        web.evaluateJavascript("(function(){try{return !!(window.mrZurueck&&window.mrZurueck())}catch(e){return false}})()", r -> {
            if (!"true".equals(r)) { if (web.canGoBack()) web.goBack(); else finish(); }
        });
    }
}
