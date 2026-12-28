/**
 * The app's icons: one line weight on a 24-unit grid. Use one where it does a
 * job a word cannot (a tab bar, a close button), not beside every heading.
 */

import type { ReactNode, SVGProps } from 'react';

const DRAWINGS = {
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    close: <path d="M6 6l12 12M18 6L6 18" />,
    search: <><circle cx="10.5" cy="10.5" r="6" /><path d="M15 15l5 5" /></>,
    'chevron-down': <path d="M6 9.5l6 6 6-6" />,
    'chevron-right': <path d="M9 6l6 6-6 6" />,
    check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
    phone: <path d="M6.6 3.5h2.9l1.6 4.2-2 1.6a12 12 0 0 0 5.6 5.6l1.6-2 4.2 1.6v2.9a2.1 2.1 0 0 1-2.3 2.1A16.4 16.4 0 0 1 4.5 5.8a2.1 2.1 0 0 1 2.1-2.3z" />,
    bell: <path d="M6 14v-4a6 6 0 0 1 12 0v4l1.5 3h-15zM10 20a2 2 0 0 0 4 0" />,
    chat: <path d="M4 5h16v11h-9.5L6 19.5V16H4z" />,
    mic: <path d="M12 3.5a2.75 2.75 0 0 1 2.75 2.75v5a2.75 2.75 0 0 1-5.5 0v-5A2.75 2.75 0 0 1 12 3.5zM5.75 11.5a6.25 6.25 0 0 0 12.5 0M12 17.75V21" />,
    print: <path d="M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z" />,
    download: <path d="M12 4v11M7.5 10.75L12 15.25l4.5-4.5M5 20h14" />,
    upload: <path d="M12 16V5M7.5 9L12 4.5 16.5 9M5 20h14" />,
    contrast: <><circle cx="12" cy="12" r="8.25" /><path d="M12 3.75a8.25 8.25 0 0 1 0 16.5z" fill="currentColor" /></>,
    warning: <path d="M12 4.25L20.75 19.5H3.25zM12 10v4.25M12 16.75v.25" />,

    // The home page's services.
    centre: <path d="M3.5 20.5h17M5 20.5V9l7-5 7 5v11.5M9.75 20.5V16h4.5v4.5M12 8.5v4M10 10.5h4" />,
    calendar: <path d="M4 5.5h16v15H4zM8 3v5M16 3v5M4 10.5h16M8 14h2M14 14h2M8 17h2" />,
    card: <><path d="M3 5.5h18v13H3z" /><circle cx="8" cy="10.75" r="2" /><path d="M5 16a3 3 0 0 1 6 0M14 9.5h4.5M14 12.5h4.5M14 15.5h2.5" /></>,

    // The phone's menu and tab bar, and the side menu (lib/nav.ts).
    '/': <path d="M3.5 11.5L12 4l8.5 7.5M6 9.75V20h4.25v-5.5h3.5V20H18V9.75" />,
    '/facilities': <path d="M3.5 20.5h17M5 20.5V9l7-5 7 5v11.5M9.75 20.5V16h4.5v4.5M12 8.5v4M10 10.5h4" />,
    '/services-info': <path d="M8 5H5v15.5h14V5h-3M8 3.5h8v3.25H8zM8.5 13.25l2.5 2.5 4.75-5" />,
    '/login': <><path d="M3 5.5h18v13H3z" /><circle cx="8" cy="10.75" r="2" /><path d="M5 16a3 3 0 0 1 6 0M14 9.5h4.500M14 12.5h4.500M14 15.500h2.500" /></>,
    '/feedback': <path d="M3.500 6h17v12.500h-17zM3.500 7l8.500 6.500L20.500 7" />,
    '/my-dashboard': <path d="M4.5 6h15v14h-15zM8 3.5V8M16 3.5V8M4.5 10.5h15M9 15l2.25 2.25L15 13.5" />,
    '/opd': <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" /></>,
    '/queue': <path d="M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.5a1.5 1.5 0 0 0 0-3zM14 7v10" />,
    '/appointments': <path d="M4 5.5h16v15H4zM8 3v5M16 3v5M4 10.5h16M12 13v3l2 1.250" />,
    '/medicine': <path d="M8 3.5h8v3H8zM6.500 9a2.500 2.500 0 0 1 2.500-2.500h6A2.500 2.500 0 0 1 17.500 9v11.500h-11zM6.500 11.500h11M6.500 17h11M12 12.750v3M10.500 14.250h3" />,
    '/followup': <path d="M5 12a7 7 0 1 1 2.4 5.3M5 19.5v-4.25h4.25M12 8.25V12l2.5 1.75" />,
    '/teleconsult': <path d="M3.5 6.5h11v11h-11zM14.5 10.75l6-3v8.5l-6-3" />,
    '/referrals': <><circle cx="5.75" cy="17.5" r="2.5" /><circle cx="18.25" cy="6.5" r="2.5" /><path d="M8.25 17.25c6 0 1.5-10 7.5-10.5" /></>,
    '/registers': <path d="M5 3.5h14v17H5zM9 3.5v17M12 8h4M12 11.5h4M12 15h4" />,
    '/incoming': <><path d="M5 17H2.75V6.5h10.75V17H9M13.5 10h4l3.75 3.75V17H19M14.75 17H13.5M7.5 9v4M5.5 11h4" /><circle cx="7" cy="17.25" r="2" /><circle cx="17" cy="17.25" r="2" /></>,
    '/facility-resources': <><path d="M3 5.5V19M3 16h18M21 19v-5.5a2.5 2.5 0 0 0-2.5-2.5H11v5" /><circle cx="7" cy="12" r="1.75" /></>,
    '/diagnostics': <path d="M9 3.5h6M10 3.5v6L5.2 18.2a1.6 1.6 0 0 0 1.4 2.3h10.8a1.6 1.6 0 0 0 1.4-2.3L14 9.5v-6M7.5 15h9" />,
    '/dashboard': <path d="M4 20V9l8-5 8 5v11zM9.5 20v-5h5v5M12 8.5v3.5M10.25 10.25h3.5" />,
    '/audit': <path d="M6 3.5h12v17H6zM9 8h6M9 11.5h6M9 15h3.5" />,
    '/data': <path d="M4.5 6.5c0-1.7 3.4-3 7.5-3s7.5 1.3 7.5 3-3.4 3-7.5 3-7.5-1.3-7.5-3zM4.5 6.5v11c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-11M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />,
    '/admin': <><circle cx="9" cy="8" r="3.25" /><path d="M3 19.5a6 6 0 0 1 12 0M15.75 5.1a3.25 3.25 0 0 1 0 5.8M17.75 14a6 6 0 0 1 3.25 5.5" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof DRAWINGS;

export function hasIcon(name: string): name is IconName {
    return name in DRAWINGS;
}

export default function Icon({ name, className = 'h-5 w-5', ...rest }: { name: IconName; className?: string } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
    return (
        <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`shrink-0 ${className}`}
            aria-hidden="true"
            {...rest}
        >
            {DRAWINGS[name]}
        </svg>
    );
}
