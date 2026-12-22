/**
 * Where the mesh relay is. Kept apart from lib/socket.ts, which pulls in the
 * socket client and the session store, so modules beneath the database layer
 * (lib/security/vault.ts) can find the relay without importing either.
 *
 * @module lib/relayUrl
 */

/**
 * The relay's address. Resolving from window.location.hostname works in a browser
 * on the same machine, but NOT in the Android build: Capacitor serves the app from
 * a local origin inside the phone, so the hostname is "localhost" and the device
 * would dial its own loopback. Set NEXT_PUBLIC_MESH_URL to the relay's LAN address
 * (e.g. http://192.168.1.20:3001) when building the APK.
 */
export const relayBaseUrl = (): string => {
    const configured = process.env.NEXT_PUBLIC_MESH_URL?.trim();
    if (configured) return configured.replace(/\/+$/, '');
    if (typeof window !== 'undefined') {
        const host = window.location.hostname;
        // A Capacitor/localhost origin cannot reach a relay on another machine.
        const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '';
        return isLoopback ? 'http://localhost:3001' : `http://${host}:3001`;
    }
    return 'http://localhost:3001';
};
