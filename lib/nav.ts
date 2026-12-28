/**
 * The app's screens, their names in three languages, and the order they are
 * listed in. The side menu, the phone's tab bar and drawer, and the header all
 * read this list, so a screen has one name everywhere.
 *
 * `navFor` keeps only what a role may open, by the rule the route guard uses
 * (lib/auth/permissions.ts): no link leads to a refusal.
 */

import { canAccessRoute, type StaffRole } from '@/lib/auth/permissions';
import { inScope, REFERRALS_ONLY } from '@/lib/config/scope';
import type { Language } from '@/stores/languageStore';

type Words = Record<Language, string>;

export interface NavItem {
    href: string;
    label: Words;
    /** A shorter name for the phone's tab bar, where there is one. */
    short?: Words;
}

export interface NavGroup {
    title: Words | null;
    items: NavItem[];
}

const SCREENS = {
    today: { href: '/my-dashboard', label: { en: 'My work today', hi: 'आज का मेरा काम', mr: 'माझे आजचे काम' }, short: { en: 'Today', hi: 'आज', mr: 'आज' } },
    opd: { href: '/opd', label: { en: 'OPD registration', hi: 'ओपीडी पंजीकरण', mr: 'ओपीडी नोंदणी' }, short: { en: 'Register', hi: 'पंजीकरण', mr: 'नोंदणी' } },
    queue: { href: '/queue', label: { en: 'OPD queue', hi: 'ओपीडी कतार', mr: 'ओपीडी रांग' }, short: { en: 'Queue', hi: 'कतार', mr: 'रांग' } },
    appointments: { href: '/appointments', label: { en: 'Appointments', hi: 'अपॉइंटमेंट', mr: 'भेटीच्या वेळा' } },
    followup: { href: '/followup', label: { en: 'High-risk follow-up', hi: 'उच्च जोखिम फॉलो-अप', mr: 'अतिजोखीम पाठपुरावा' }, short: { en: 'Follow-up', hi: 'फॉलो-अप', mr: 'पाठपुरावा' } },
    teleconsult: { href: '/teleconsult', label: { en: 'Teleconsultation', hi: 'टेलीकंसल्टेशन', mr: 'टेलिकन्सल्टेशन' }, short: { en: 'Teleconsult', hi: 'टेलीकंसल्ट', mr: 'टेलिकन्सल्ट' } },
    referrals: { href: '/referrals', label: { en: 'Referrals', hi: 'रेफरल', mr: 'संदर्भ सेवा' }, short: { en: 'Referrals', hi: 'रेफरल', mr: 'संदर्भ' } },
    incoming: { href: '/incoming', label: { en: 'Pre-arrival board', hi: 'आगमन-पूर्व बोर्ड', mr: 'आगमनपूर्व फलक' }, short: { en: 'Arriving', hi: 'आने वाले', mr: 'येणारे' } },
    registers: { href: '/registers', label: { en: 'Registers', hi: 'रजिस्टर', mr: 'नोंदवह्या' } },
    beds: { href: '/facility-resources', label: { en: 'Beds and equipment', hi: 'बिस्तर व उपकरण', mr: 'खाटा व उपकरणे' }, short: { en: 'Beds', hi: 'बिस्तर', mr: 'खाटा' } },
    medicine: { href: '/medicine', label: { en: 'Medicine stock', hi: 'दवा स्टॉक', mr: 'औषध साठा' } },
    lab: { href: '/diagnostics', label: { en: 'Laboratory', hi: 'प्रयोगशाला', mr: 'प्रयोगशाळा' }, short: { en: 'Lab', hi: 'लैब', mr: 'लॅब' } },
    command: { href: '/dashboard', label: { en: 'District command centre', hi: 'जिला कमांड सेंटर', mr: 'जिल्हा कमांड केंद्र' }, short: { en: 'District', hi: 'जिला', mr: 'जिल्हा' } },
    audit: { href: '/audit', label: { en: 'Audit trail', hi: 'ऑडिट ट्रेल', mr: 'ऑडिट ट्रेल' }, short: { en: 'Audit', hi: 'ऑडिट', mr: 'ऑडिट' } },
    data: { href: '/data', label: { en: 'Data verification', hi: 'डेटा सत्यापन', mr: 'माहिती पडताळणी' }, short: { en: 'Data', hi: 'डेटा', mr: 'माहिती' } },
    admin: { href: '/admin', label: { en: 'Users and facilities', hi: 'उपयोगकर्ता व केंद्र', mr: 'वापरकर्ते व संस्था' }, short: { en: 'Users', hi: 'उपयोगकर्ता', mr: 'वापरकर्ते' } },
    facilities: { href: '/facilities', label: { en: 'Health facilities', hi: 'स्वास्थ्य केंद्र', mr: 'आरोग्य संस्था' } },
    services: { href: '/services-info', label: { en: 'Services and entitlements', hi: 'सेवाएँ व अधिकार', mr: 'सेवा व हक्क' } },
    abha: { href: '/login', label: { en: 'ABHA number verification', hi: 'ABHA नंबर सत्यापन', mr: 'ABHA क्रमांक पडताळणी' }, short: { en: 'ABHA verification', hi: 'ABHA सत्यापन', mr: 'ABHA पडताळणी' } },
    feedback: { href: '/feedback', label: { en: 'Grievance redressal', hi: 'शिकायत निवारण', mr: 'तक्रार निवारण' } },
    emergency: { href: '/emergency', label: { en: 'Emergency', hi: 'आपातकाल', mr: 'आपत्कालीन' } },
} satisfies Record<string, NavItem>;

const GROUPS: NavGroup[] = [
    { title: null, items: [SCREENS.today] },
    { title: { en: 'Patients', hi: 'मरीज़', mr: 'रुग्ण' }, items: [SCREENS.opd, SCREENS.queue, SCREENS.appointments, SCREENS.followup, SCREENS.teleconsult] },
    { title: { en: 'Referrals', hi: 'रेफरल', mr: 'संदर्भ' }, items: [SCREENS.referrals, SCREENS.incoming, SCREENS.registers, SCREENS.beds] },
    { title: { en: 'Stores and lab', hi: 'दवा व लैब', mr: 'औषधे व प्रयोगशाळा' }, items: [SCREENS.medicine, SCREENS.lab] },
    { title: { en: 'District', hi: 'जिला', mr: 'जिल्हा' }, items: [SCREENS.command, SCREENS.audit, SCREENS.data] },
    { title: { en: 'Administration', hi: 'प्रशासन', mr: 'प्रशासन' }, items: [SCREENS.admin] },
];

/** What the home page lists for staff. Each opens its screen, by way of the login for a visitor. */
export const STAFF_SERVICES: NavItem[] = [
    SCREENS.opd, SCREENS.queue, SCREENS.appointments, SCREENS.followup, SCREENS.referrals,
    SCREENS.incoming, SCREENS.beds, SCREENS.medicine, SCREENS.lab, SCREENS.registers,
].filter(item => inScope(item.href));

/** The pages a government site has to publish about itself (GIGW 3.0). The footer lists them. */
export const POLICIES: NavItem[] = [
    { href: '/privacy', label: { en: 'Privacy policy', hi: 'गोपनीयता नीति', mr: 'गोपनीयता धोरण' } },
    { href: '/terms', label: { en: 'Terms of use', hi: 'उपयोग की शर्तें', mr: 'वापराच्या अटी' } },
    { href: '/hyperlinking', label: { en: 'Hyperlinking policy', hi: 'हाइपरलिंकिंग नीति', mr: 'हायपरलिंकिंग धोरण' } },
    { href: '/copyright', label: { en: 'Copyright policy', hi: 'कॉपीराइट नीति', mr: 'कॉपीराइट धोरण' } },
];

export const RTI: NavItem = { href: '/rti', label: { en: 'Right to Information', hi: 'सूचना का अधिकार', mr: 'माहितीचा अधिकार' } };

export const ABOUT: NavItem[] = [
    { href: '/accessibility', label: { en: 'Accessibility statement', hi: 'सुगम्यता विवरण', mr: 'सुलभता निवेदन' } },
    RTI,
];

/** Pages that no menu lists and that still need a name. */
const UNLISTED: NavItem[] = [
    { href: '/record', label: { en: 'Patient record', hi: 'मरीज़ का रिकॉर्ड', mr: 'रुग्णाची नोंद' } },
    { href: '/demo/simulation', label: { en: 'Two-user demonstration', hi: 'दो उपयोगकर्ता प्रदर्शन', mr: 'दोन वापरकर्ता प्रात्यक्षिक' } },
    { href: '/staff/login', label: { en: 'Staff login', hi: 'कर्मचारी लॉगिन', mr: 'कर्मचारी लॉगिन' } },
    // After the login, which is a page beneath it.
    { href: '/staff', label: { en: 'My work', hi: 'मेरा काम', mr: 'माझे काम' } },
];

export const HOME: NavItem = { href: '/', label: { en: 'Home', hi: 'मुख्य पृष्ठ', mr: 'मुख्य पान' } };

/** The menu bar across the top, the same for visitors and staff. */
export const PUBLIC_NAV: NavItem[] = [SCREENS.facilities, SCREENS.services, SCREENS.abha, SCREENS.feedback].filter(item => inScope(item.href));

export const FEEDBACK: NavItem = SCREENS.feedback;

/** Stands apart in red at the end of the menu bar. */
export const EMERGENCY: NavItem = SCREENS.emergency;

/** The four screens each role opens most: the phone's tab bar. */
const TABS: Record<StaffRole, NavItem[]> = REFERRALS_ONLY ? {
    ANM: [SCREENS.today, SCREENS.referrals, SCREENS.registers],
    MO: [SCREENS.referrals, SCREENS.incoming, SCREENS.registers],
    HOSPITAL_ADMIN: [SCREENS.referrals, SCREENS.incoming, SCREENS.registers],
    SPECIALIST: [SCREENS.referrals, SCREENS.incoming, SCREENS.registers],
    DHO: [SCREENS.command, SCREENS.referrals, SCREENS.registers, SCREENS.audit],
    SUPER_ADMIN: [SCREENS.admin, SCREENS.command, SCREENS.referrals, SCREENS.data],
} : {
    ANM: [SCREENS.today, SCREENS.opd, SCREENS.referrals, SCREENS.followup],
    MO: [SCREENS.referrals, SCREENS.opd, SCREENS.queue, SCREENS.incoming],
    HOSPITAL_ADMIN: [SCREENS.beds, SCREENS.referrals, SCREENS.incoming, SCREENS.command],
    SPECIALIST: [SCREENS.referrals, SCREENS.beds, SCREENS.lab, SCREENS.teleconsult],
    DHO: [SCREENS.command, SCREENS.referrals, SCREENS.incoming, SCREENS.audit],
    SUPER_ADMIN: [SCREENS.admin, SCREENS.command, SCREENS.referrals, SCREENS.data],
};

export function navFor(role: StaffRole | null): NavGroup[] {
    return GROUPS
        .map(group => ({ ...group, items: group.items.filter(item => canAccessRoute(role, item.href)) }))
        .filter(group => group.items.length > 0);
}

export function tabsFor(role: StaffRole | null): NavItem[] {
    return role ? TABS[role].filter(item => canAccessRoute(role, item.href)) : [];
}

/** Is this link the page we are on, or a page beneath it? */
export function isCurrent(pathname: string, href: string): boolean {
    return pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
}

/** A page's name from its path, or null for one that has none here. */
export function screenName(path: string, language: Language): string | null {
    // The command centre opens a patient's record at /dashboard/<id>.
    const at = path.startsWith('/dashboard/') ? '/record' : path;
    const screen = [...Object.values<NavItem>(SCREENS), ...UNLISTED, ...POLICIES, ...ABOUT].find(item => isCurrent(at, item.href));
    return screen ? screen.label[language] : null;
}
