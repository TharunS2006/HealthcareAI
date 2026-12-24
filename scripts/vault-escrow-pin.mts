/**
 * Shared by scripts/android-network-config.mts and scripts/ios-network-config.mts.
 *
 * A production app that reaches its relay over plain HTTP must pin the relay's
 * recovery key (NEXT_PUBLIC_VAULT_ESCROW_KEY, which the relay prints at start):
 * a key fetched over plain HTTP could be anyone's on the LAN, so without the pin
 * the device keeps no recovery copy, and a device whose staff all forget or
 * reset their PINs would lose any record still waiting to upload
 * (lib/security/vault.ts). Only this machine counts as local: the emulator's
 * 10.0.2.2 can be a real machine on a facility's 10.x network.
 */
export function requirePinnedEscrowKey(platform: string): void {
    const production = process.env.NEXT_PUBLIC_DEPLOYMENT_MODE?.trim().toLowerCase() === 'production';
    const relay = process.env.NEXT_PUBLIC_MESH_URL?.trim();
    if (!production || !relay || process.env.NEXT_PUBLIC_VAULT_ESCROW_KEY?.trim()) return;
    const url = new URL(relay);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (url.protocol === 'http:' && !local) {
        console.error(`\nA production ${platform} build that reaches its relay over plain HTTP (${relay}) must pin the relay's recovery key: set NEXT_PUBLIC_VAULT_ESCROW_KEY to the key the relay prints at start, and build again.\n`);
        process.exit(1);
    }
}
