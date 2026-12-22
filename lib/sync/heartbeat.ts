/**
 * Device check-ins: how the district learns which phones are holding records
 * back, before one is lost.
 *
 * A record made offline exists on one device until the outbox uploads it. If
 * that device is lost first, nothing anywhere says the record existed. So the
 * device reports, whenever it can, how many records it is still holding and
 * since when — counts and times, never a record — and the district service
 * keeps the last report per device (POST /api/v1/devices/heartbeat). A device
 * that stops reporting with records still waiting shows up on the Medical
 * Officer's and the District Health Officer's devices panel as quiet, while
 * there may still be time to find it.
 *
 * The check-in also says whether the device's records are encrypted at rest
 * (lib/security/vault.ts), so a device that cannot (an old browser, a page
 * served over plain HTTP) is visible rather than assumed.
 *
 * Like the outbox, it never throws and never blocks anything: a failed
 * check-in is simply tried at the next tick.
 *
 * @module lib/sync/heartbeat
 */

import { deviceId, deviceSecret, renewDeviceIdentity } from '@/lib/device/deviceId';
import { escrowIfDue, initVault, onVaultChange, vaultState, vaultSummary } from '@/lib/security/vault';
import { hasCloudIdentity, sendHeartbeat, type DeviceReport } from './cloudRecords';
import { onOutboxChange, outboxSummary, type OutboxSummary } from './outbox';

/** Every 15 minutes, and soon after anything changes. */
export const HEARTBEAT_INTERVAL_MS = 15 * 60_000;
/** Changes in a burst (a flush draining twenty records) send one check-in, not twenty. */
const SETTLE_MS = 5_000;

/** The check-in for this device, from what its outbox holds. */
export function buildReport(
    summary: OutboxSummary,
    encrypted: boolean | null,
    id: string = deviceId(),
    recoverable: boolean | null = null,
    secret: string = deviceSecret(),
): DeviceReport {
    return {
        device_id: id,
        pending: summary.pending,
        blocked: summary.blocked,
        oldest_pending_at: summary.oldestPendingAt,
        last_upload_at: summary.lastUploadAt,
        encrypted,
        recoverable,
        app_version: process.env.NEXT_PUBLIC_BUILD_DATE ? `build ${process.env.NEXT_PUBLIC_BUILD_DATE}` : null,
        device_secret: secret,
    };
}

/** True: encrypted at rest. False: this device cannot, or its vault is switched off. */
function encryptedAtRest(): boolean | null {
    const state = vaultState();
    if (state === 'unlocked' || state === 'locked') return true;
    if (state === 'none' || state === 'unsupported') return false;
    return null;
}

/**
 * Send one check-in now, if it can be: online and signed in with a token. It
 * works while the records are locked too (the counts are read from the fields
 * kept readable beside each queued change): a phone reloaded and left at the
 * lock screen is exactly one the district should still hear from. Resolves to
 * whether the district service took it.
 */
export async function checkIn(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    if (!hasCloudIdentity()) return false;
    await initVault().catch(() => undefined);
    if (vaultState() === 'pending') return false;
    const summary = await outboxSummary();
    if (!summary) return false;
    const state = vaultState();
    const recoverable = state === 'locked' || state === 'unlocked' ? vaultSummary().escrowed : null;
    // The secret first: one that cannot be kept gives this page an id of its own too.
    const report = () => {
        const secret = deviceSecret();
        return buildReport(summary, encryptedAtRest(), deviceId(), recoverable, secret);
    };
    let outcome = await sendHeartbeat(report());
    // Another device checks in under this id: start again under a new one
    // rather than be shut out (backend/app/main.py device_heartbeat).
    if (!outcome.ok && outcome.reason === 'rejected' && outcome.detail.startsWith('HTTP 409')) {
        renewDeviceIdentity();
        outcome = await sendHeartbeat(report());
    }
    // A good moment to make sure the relay holds this device's recovery key copy.
    if (outcome.ok) void escrowIfDue();
    return outcome.ok;
}

let started = false;

/**
 * Check in on start, every 15 minutes, when the network returns, when the
 * vault opens and shortly after the outbox changes. Idempotent; returns a stop
 * function. Mounted once from the app shell.
 */
export function startHeartbeat(): () => void {
    if (typeof window === 'undefined' || started) return () => {};
    started = true;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
        if (settle) clearTimeout(settle);
        settle = setTimeout(() => void checkIn(), SETTLE_MS);
    };
    const timer = window.setInterval(() => void checkIn(), HEARTBEAT_INTERVAL_MS);
    window.addEventListener('online', soon);
    const stopVault = onVaultChange(state => {
        if (state === 'unlocked') soon();
    });
    const stopOutbox = onOutboxChange(() => soon());
    soon();
    return () => {
        if (settle) clearTimeout(settle);
        window.clearInterval(timer);
        window.removeEventListener('online', soon);
        stopVault();
        stopOutbox();
        started = false;
    };
}

/** Send a check-in now, e.g. right after sign-in, when the token has just arrived. */
export function checkInSoon(): void {
    void checkIn();
}
