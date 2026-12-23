/**
 * Larger text and high contrast (GIGW 3.0). Kept on this device and applied to
 * <html>, where app/globals.css picks them up. The strip under the header and
 * the menu drawer both switch them.
 */

import { create } from 'zustand';

const TEXT_KEY = 'gov-font-size';
const CONTRAST_KEY = 'gov-contrast';

interface DisplayState {
    largeText: boolean;
    highContrast: boolean;
    /** Read what this device was set to. Called once, after the page loads. */
    restore: () => void;
    setLargeText: (on: boolean) => void;
    setHighContrast: (on: boolean) => void;
}

function keep(key: string, value: string) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // A private window may refuse storage; the setting then lasts for this visit.
    }
}

function applyText(on: boolean) {
    document.documentElement.classList.toggle('text-lg-scale', on);
}

function applyContrast(on: boolean) {
    if (on) document.documentElement.setAttribute('data-contrast', 'high');
    else document.documentElement.removeAttribute('data-contrast');
}

export const useDisplayStore = create<DisplayState>()(set => ({
    largeText: false,
    highContrast: false,
    restore: () => {
        let largeText = false;
        let highContrast = false;
        try {
            largeText = localStorage.getItem(TEXT_KEY) === 'large';
            highContrast = localStorage.getItem(CONTRAST_KEY) === 'true';
        } catch {
            return;
        }
        applyText(largeText);
        applyContrast(highContrast);
        set({ largeText, highContrast });
    },
    setLargeText: largeText => {
        applyText(largeText);
        keep(TEXT_KEY, largeText ? 'large' : 'normal');
        set({ largeText });
    },
    setHighContrast: highContrast => {
        applyContrast(highContrast);
        keep(CONTRAST_KEY, String(highContrast));
        set({ highContrast });
    },
}));
