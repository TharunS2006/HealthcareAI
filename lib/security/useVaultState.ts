'use client';

/**
 * The vault's state for a component: re-renders on every change, and starts
 * reading the vault on first use. See lib/security/vault.ts.
 */

import { useEffect, useState } from 'react';
import { initVault, onVaultChange, vaultState, type VaultState } from './vault';

export function useVaultState(): VaultState {
    const [state, setState] = useState<VaultState>(vaultState);
    useEffect(() => {
        const stop = onVaultChange(setState);
        setState(vaultState());
        void initVault()
            .then(setState)
            .catch(() => setState(vaultState()));
        return stop;
    }, []);
    return state;
}
