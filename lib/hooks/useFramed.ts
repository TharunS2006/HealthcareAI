/**
 * The signed-in session when the page on screen is a staff screen, with the
 * side menu beside it, and null everywhere else. Home and the two login pages
 * look the same to everyone.
 */

'use client';

import { usePathname } from 'next/navigation';
import { useAuthStore, type StaffSession } from '@/stores/authStore';

const PLAIN = ['/', '/login', '/staff/login'];

export function useFramed(): StaffSession | null {
    const pathname = usePathname() ?? '/';
    const session = useAuthStore(s => s.session);
    return session && !PLAIN.includes(pathname) ? session : null;
}
