import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Android and iOS apps: the same static export (out/) inside a native shell.
 * docs/MOBILE.md covers building, signing and releasing both.
 */
const config: CapacitorConfig = {
  appId: 'com.nalammesh.app',
  appName: 'NalamMesh',
  webDir: 'out',
  // The page background (app/layout.tsx), shown while the first screen loads.
  backgroundColor: '#F4F6FA',
  server: {
    // http://localhost, not https://localhost: the facility relay is plain HTTP on
    // the LAN, and an https page may not call it (mixed content). localhost is
    // still a secure context, so WebCrypto, the microphone and the service
    // worker work; cleartext is limited to the hosts in
    // android/app/src/main/res/xml/network_security_config.xml, generated per
    // build by scripts/android-network-config.mts.
    androidScheme: 'http',
    // iOS keeps Capacitor's own capacitor://localhost: WKWebView cannot serve the
    // app over http://. App Transport Security allows plain HTTP to .local and
    // single-label hosts (NSAllowsLocalNetworking); from iOS 17 an IP address or
    // any other host needs its own exception, which scripts/ios-network-config.mts
    // writes into ios/App/App/Info.plist for this build's relay and district service.
  },
  // WebView debugging and Capacitor's console logging stay at their defaults:
  // on in debug builds (CI drives the debug APK through it), off in release builds.
  ios: {
    // Safe areas (notch, Dynamic Island, home indicator) are padded in CSS
    // (app/globals.css), so the web view itself is not inset.
    contentInset: 'never',
    // iPad: the phone/tablet layouts are chosen by screen width alone, as on
    // Android; the desktop content mode would identify the iPad as a Mac.
    preferredContentMode: 'mobile',
  },
  plugins: {
    // Built into Capacitor 8. The app draws edge to edge on both platforms and
    // reads the system bar sizes from --safe-area-inset-* (Android) or
    // env(safe-area-inset-*) (iOS); app/globals.css takes whichever is set.
    SystemBars: {
      insetsHandling: 'css',
      // The status bar sits on the header's dark navy strip: light icons.
      style: 'DARK',
      initialViewportFitValueHint: 'cover',
    },
  },
};

export default config;
