/**
 * What is open around the page: the menu drawer and the assistant. The header,
 * the drawer and pages that offer the assistant all switch them from here.
 */

import { create } from 'zustand';

interface ShellState {
    menuOpen: boolean;
    assistantOpen: boolean;
    setMenuOpen: (open: boolean) => void;
    setAssistantOpen: (open: boolean) => void;
}

export const useShellStore = create<ShellState>()(set => ({
    menuOpen: false,
    assistantOpen: false,
    setMenuOpen: menuOpen => set(menuOpen ? { menuOpen, assistantOpen: false } : { menuOpen }),
    setAssistantOpen: assistantOpen => set(assistantOpen ? { assistantOpen, menuOpen: false } : { assistantOpen }),
}));
