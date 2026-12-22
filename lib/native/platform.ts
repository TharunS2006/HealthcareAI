/**
 * Where the app is running: the Android or iOS app (Capacitor, capacitor.config.ts)
 * or a browser. One static export serves all three, so features that differ —
 * saving a file, printing, the back button — ask here rather than guess from the
 * user agent.
 */

import { Capacitor } from '@capacitor/core';

export type AppPlatform = 'android' | 'ios' | 'web';

/** True inside the Android or iOS app, false in any browser (an installed PWA included). */
export function isNativeApp(): boolean {
    return Capacitor.isNativePlatform();
}

export function appPlatform(): AppPlatform {
    const platform = Capacitor.getPlatform();
    return platform === 'android' || platform === 'ios' ? platform : 'web';
}
