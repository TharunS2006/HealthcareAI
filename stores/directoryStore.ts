/**
 * Staff directory — who works where, in what role.
 *
 * The referral store reads it to address notifications ("the PHC's Medical
 * Officer" is whoever is posted there with the right role today), the sign-in
 * screen lists it, and Super Admin edits it at /admin. Changes are published to
 * other tabs and devices so a newly posted officer starts receiving referrals
 * everywhere, not just on the admin's screen.
 */

import { create } from 'zustand';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';
import { getUsers, saveUser, storeFromMesh } from '@/lib/db';
import { SEED_USERS, type StaffUser } from '@/lib/auth/users';
import { PRODUCTION } from '@/lib/config/mode';
import { publishUser, type WireActor } from '@/lib/referrals/transport';
import { forgetVaultUser, mayKeepCopyFor } from '@/lib/security/vault';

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
    /** Super Admin: add or change a user. Throws on a failed write. */
    upsert: (user: StaffUser, actor: WireActor) => Promise<void>;
    /** A user record changed on another tab or device. */
    ingest: (user: StaffUser) => Promise<void>;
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
        await saveUser(user);
        set(state => ({ users: [...state.users.filter(u => u.id !== user.id), user] }));
        retireVaultCopy(user);
        void publishUser(user, actor);
    },

    ingest: async (user) => {
        const existing = get().users.find(u => u.id === user.id);
        if (existing && JSON.stringify(existing) === JSON.stringify(user)) return;
        try {
            await storeFromMesh('users', user);
        } catch (error) {
            console.error('Failed to store a directory change from the mesh:', error);
            return;
        }
        set(state => ({ users: [...state.users.filter(u => u.id !== user.id), user] }));
        retireVaultCopy(user);
    },
}));
