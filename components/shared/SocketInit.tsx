'use client';

import { useEffect } from 'react';
import { usePatientStore } from '@/stores/patientStore';
import { flushOutbox, startOutbox } from '@/lib/sync/outbox';
import { startHeartbeat } from '@/lib/sync/heartbeat';
import { initVault, onVaultChange } from '@/lib/security/vault';

/**
 * App-shell background sync. Mounted once in the root layout.
 *
 * Two independent channels, neither of which the app depends on to function:
 * the mesh socket (device-to-device on the same LAN) and the cloud outbox
 * (records uploaded to the district service when connectivity returns, so a
 * receiving facility can prepare before the patient arrives). Beside them, the
 * device check-in (lib/sync/heartbeat.ts) that tells the district how much this
 * device is still holding back.
 *
 * While this device's records are locked (lib/security/vault.ts) the outbox
 * and the check-in wait; the moment they open, the outbox is flushed.
 */
export default function SocketInit() {
    const { initSocket } = usePatientStore();

    useEffect(() => {
        initSocket();
    }, [initSocket]);

    useEffect(() => startOutbox(), []);
    useEffect(() => startHeartbeat(), []);
    useEffect(() => {
        void initVault().catch(() => undefined);
        return onVaultChange(state => {
            if (state === 'unlocked') void flushOutbox();
        });
    }, []);

    return null;
}
