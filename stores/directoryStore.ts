/**
 * Staff directory — who works where, in what role.
 *
 * The referral store reads it to address notifications ("the PHC's Medical
 * Officer" is whoever is posted there with the right role today), the sign-in
 * screen lists it, and Super Admin edits it at /admin.
 *
 * The relay owns the directory. A Super Admin's edit goes to the relay first
 * and is applied on this device (and told to its other tabs) only once the
 * relay has accepted it: a deactivation or a PIN reset that exists on one
 * phone protects nothing — the relay would still sign that account in — and
 * the next catch-up would quietly undo it here anyway.
 */

import { create } from 'zustand';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';
import { getUsers, saveUser, storeFromMesh } from '@/lib/db';
import { SEED_USERS, type StaffUser } from '@/lib/auth/users';
import { PRODUCTION } from '@/lib/config/mode';
import { directoryNotTaken, publishUser, type DirectoryWrite, type WireActor } from '@/lib/referrals/transport';
import { forgetVaultUser, mayKeepCopyFor } from '@/lib/security/vault';

/** What became of a Super Admin's edit (shared with the facility directory, stores/facilityStore.ts). */
export type { DirectoryWrite };

/**
 * A deactivated account, or one re-posted away from the facility this
 * device's records belong to, loses its copy of the key to them. Judged on
 * the directory's posting, not on whether this sync carried the PIN hash:
 * the relay leaves hashes out by who is asking, not by who may keep them.
 */
function retireVaultCopy(user: StaffUser): void {
    if (!user.active || !mayKeepCopyFor({ userId: user.id, facilityId: user.facilityId })) void forgetVaultUser(user.id);
}

interface DirectoryStore {
    users: StaffUser[];
    loaded: boolean;
    load: () => Promise<void>;
    /** Super Admin: add or change a user — on the relay first, then here. Never throws. */
    upsert: (user: StaffUser, actor: WireActor) => Promise<DirectoryWrite>;
    /** A user record changed on another tab or device. False when it could not be stored here. */
    ingest: (user: StaffUser) => Promise<boolean>;
}

/**
 * A record that says nothing about the PIN — neither a hash nor that one is
 * withheld, as the relay's sign-in answer — keeps what this device holds, so
 * signing in by Staff ID does not wipe the hash offline sign-in needs.
 */
function keepPin(incoming: StaffUser, held: StaffUser | undefined): StaffUser {
    if (incoming.pinHash || incoming.pinHashWithheld || !held) return incoming;
    if (held.pinHash) return { ...incoming, pinHash: held.pinHash };
    if (held.pinHashWithheld) return { ...incoming, pinHashWithheld: true };
    return incoming;
}

/**
 * What a Super Admin's edit sends to the relay. With no new PIN it carries no
 * hash at all. The one on screen may be this device's stale copy, and the relay
 * takes any hash that differs from its own as a PIN reset: it stores it and
 * clears the account's lockout.
 */
export function editForRelay(user: StaffUser, newPinHash: string | null): StaffUser {
    const { pinHash: _held, pinHashWithheld: _withheld, ...rest } = user;
    return newPinHash ? { ...rest, pinHash: newPinHash } : rest;
}

export const useDirectoryStore = create<DirectoryStore>((set, get) => ({
    // Seeded users until IndexedDB answers, so the sign-in screen is usable at
    // once — an evaluation build only; production has no seeded roster.
    users: PRODUCTION ? [] : SEED_USERS,
    loaded: false,

    load: async () => {
        try {
            set({ users: await getUsers(), loaded: true });
        } catch (error) {
            console.error('Failed to load staff directory:', error);
            toast.error(sayNow('User list on this device could not be read', 'इस डिवाइस की उपयोगकर्ता सूची पढ़ी नहीं जा सकी', 'या उपकरणावरील वापरकर्ता यादी वाचता आली नाही'));
            set({ loaded: true });
        }
    },

    upsert: async (user, actor) => {
        // A session signed in offline has no token, so the relay is never asked.
        if (!actor.token) return { ok: false, kind: 'NEEDS_SIGN_IN' };
        const notTaken = directoryNotTaken(await publishUser(user, actor), actor);
        if (notTaken) return notTaken;
        retireVaultCopy(user);
        // An edit that set no PIN carried no hash (editForRelay): keep the one
        // this device holds, which offline sign-in needs.
        const kept = keepPin(user, get().users.find(u => u.id === user.id));
        try {
            await saveUser(kept);
        } catch (error) {
            // Left off the screen too, so the next catch-up's copy is not taken for one already held.
            console.error('The relay accepted a directory change this device could not store:', error);
            return { ok: true, storedHere: false };
        }
        set(state => ({ users: [...state.users.filter(u => u.id !== kept.id), kept] }));
        return { ok: true, storedHere: true };
    },

    ingest: async (incoming) => {
        const onScreen = get().users.find(u => u.id === incoming.id);
        // In production the list is empty until load() answers: ask the device.
        const held = onScreen ?? (incoming.pinHash || incoming.pinHashWithheld
            ? undefined
            : (await getUsers().catch(() => [] as StaffUser[])).find(u => u.id === incoming.id));
        const user = keepPin(incoming, held);
        if (onScreen && JSON.stringify(onScreen) === JSON.stringify(user)) return true;
        try {
            await storeFromMesh('users', user);
        } catch (error) {
            console.error('Failed to store a directory change from the mesh:', error);
            return false;
        }
        set(state => ({ users: [...state.users.filter(u => u.id !== user.id), user] }));
        retireVaultCopy(user);
        return true;
    },
}));
