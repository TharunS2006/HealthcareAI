package com.nalammesh.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.WindowManager;

import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugins, registered before the bridge starts.
        registerPlugin(PrintPlugin.class);

        super.onCreate(savedInstanceState);

        // Draw behind the status and navigation bars on every Android version,
        // not only on 15+, where the system insists. Capacitor's SystemBars
        // (capacitor.config.ts) then tells the page how much of the screen the
        // bars cover, and app/globals.css keeps the header and buttons clear.
        // Both bars are transparent with light icons over the page's navy
        // strips; the default would lay a near-white scrim under light icons
        // on Android 10 to 14.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));

        // Patient records are on this screen. FLAG_SECURE keeps them out of
        // screenshots, screen recordings, casting to an untrusted display and
        // the recent-apps thumbnail, where anyone picking up the phone could
        // read the last record without unlocking anything.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
    }
}
