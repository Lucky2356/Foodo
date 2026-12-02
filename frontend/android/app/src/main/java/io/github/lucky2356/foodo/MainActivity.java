package io.github.lucky2356.foodo;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import io.github.lucky2356.foodo.files.FoodoFilesPlugin;
import io.github.lucky2356.foodo.update.FoodoUpdaterPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugins must be registered before the bridge is created in super.onCreate.
        registerPlugin(FoodoUpdaterPlugin.class);
        registerPlugin(FoodoFilesPlugin.class);
        super.onCreate(savedInstanceState);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){var s=document.querySelectorAll('.sheet');if(!s.length)return false;var t=s[s.length-1];var b=t.querySelector('.sheet-head .icon-btn');if(b){b.click();return true;}var e=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});document.dispatchEvent(e);return true;})()",
                    value -> {
                        if (isFinishing() || isDestroyed() || "true".equals(value)) {
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        });
    }
}
