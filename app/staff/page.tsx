/**
 * A staff member's start page: what is waiting for them, and the screens their
 * role may open. Every number is counted from the records on this device for
 * their own centre, or for the district if they see all of it.
 */

'use client';

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { Figures, Page, PageHead, Section, type Figure } from '@/components/ui/Page';
import { isDistrictWide } from '@/lib/auth/permissions';
import { roleName } from '@/lib/auth/roleNames';
import { useSession } from '@/lib/auth/session';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { useSay } from '@/lib/hooks/useSay';
import { navFor } from '@/lib/nav';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import { useResourceStore } from '@/stores/resourceStore';

export default function StaffHome() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const referrals = useReferralStore(s => s.referrals);
    const notifications = useReferralStore(s => s.notifications);
    const tickets = useResourceStore(s => s.tickets);
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);

    useEffect(() => {
        void loadPatients();
    }, [loadPatients]);

    const figures = useMemo<Figure[]>(() => {
        if (!session) return [];
        const all = isDistrictWide(session.role);
        const waiting = referrals.filter(r => (all || r.toFacilityId === session.facilityId) && r.status !== 'CREATED' && wf.stageOf(r) === 'AWAITING');
        const emergencies = waiting.filter(r => r.priority === 'EMERGENCY').length;
        const unread = notifications.filter(n => n.recipient_user_id === session.userId && !n.is_read).length;
        const faults = tickets.filter(t => t.status !== 'RESOLVED' && (all || t.facilityId === session.facilityId)).length;
        const today = new Date().toDateString();
        const registered = patients.filter(p => (all || p.registeredAtFacilityId === session.facilityId) && new Date(p.timestamp).toDateString() === today).length;
        return [
            { label: say('Emergencies pending', 'लंबित आपातकालीन मामले', 'प्रलंबित आपत्कालीन'), value: emergencies, urgent: emergencies > 0 },
            { label: say('Referrals pending', 'लंबित रेफरल', 'प्रलंबित संदर्भ'), value: waiting.length },
            { label: say('Unread notifications', 'अनपढ़ सूचनाएँ', 'न वाचलेल्या सूचना'), value: unread },
            ...(REFERRALS_ONLY ? [] : [
                { label: say('Equipment faults', 'उपकरण ख़राबियाँ', 'उपकरणांतील बिघाड'), value: faults },
                { label: say('Patients registered today', 'आज पंजीकृत मरीज़', 'आज नोंदणी झालेले रुग्ण'), value: registered },
            ]),
        ];
    }, [session, referrals, notifications, tickets, patients, say]);

    if (!session) return null;

    return (
        <Page>
            <PageHead title={session.name} note={`${roleName(session.role, language)}, ${centreLabel(session.facilityId, session.facilityName ?? '', language)}`} />
            <Figures items={figures} className="mb-5" />
            <div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {navFor(session.role).map((group, i) => (
                    <Section key={i} title={group.title?.[language] ?? say('My work', 'मेरा काम', 'माझे काम')}>
                        <ul className="rows">
                            {group.items.map(item => (
                                <li key={item.href}><Link href={item.href} className="link">{item.label[language]}</Link></li>
                            ))}
                        </ul>
                    </Section>
                ))}
            </div>
        </Page>
    );
}
