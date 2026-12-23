/**
 * The staff roles in the reader's language. The English names are ROLE_LABELS
 * in permissions.ts, which the audit trail and the relay also write.
 */

import { ROLE_LABELS, ROLE_POSTING_LABEL, type StaffRole } from '@/lib/auth/permissions';
import type { Language } from '@/stores/languageStore';

const HI: Record<StaffRole, string> = {
    ANM: 'एएनएम / नर्स',
    MO: 'चिकित्सा अधिकारी',
    HOSPITAL_ADMIN: 'अस्पताल प्रशासक / बेड मैनेजर',
    SPECIALIST: 'विशेषज्ञ डॉक्टर',
    DHO: 'जिला स्वास्थ्य अधिकारी',
    SUPER_ADMIN: 'सुपर एडमिन',
};

const MR: Record<StaffRole, string> = {
    ANM: 'एएनएम / परिचारिका',
    MO: 'वैद्यकीय अधिकारी',
    HOSPITAL_ADMIN: 'रुग्णालय प्रशासक / बेड मॅनेजर',
    SPECIALIST: 'तज्ज्ञ डॉक्टर',
    DHO: 'जिल्हा आरोग्य अधिकारी',
    SUPER_ADMIN: 'सुपर ॲडमिन',
};

export function roleName(role: StaffRole, language: Language): string {
    return language === 'hi' ? HI[role] : language === 'mr' ? MR[role] : ROLE_LABELS[role];
}

/** Where someone with no centre of their own works: the district office, or the system. */
export function officeName(role: StaffRole, language: Language): string {
    if (role === 'DHO') return language === 'hi' ? 'जिला स्वास्थ्य कार्यालय' : language === 'mr' ? 'जिल्हा आरोग्य कार्यालय' : 'District Health Office';
    if (role === 'SUPER_ADMIN') return language === 'hi' ? 'सिस्टम प्रशासन' : language === 'mr' ? 'प्रणाली प्रशासन' : 'System administration';
    return ROLE_POSTING_LABEL[role] ?? '';
}
