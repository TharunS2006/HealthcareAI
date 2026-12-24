/**
 * Asks for a patient's consent from their record: after an emergency
 * registration, or for a record made before the consent step existed.
 */

'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import DataConsentFields from '@/components/shared/DataConsentFields';
import Dialog from '@/components/ui/Dialog';
import { Notice } from '@/components/ui/Page';
import { buildConsent, consentProblems, EMPTY_CONSENT, type ConsentDraft } from '@/lib/consent/dataConsent';
import { useSay } from '@/lib/hooks/useSay';
import type { StaffSession } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import type { Patient } from '@/types/patient';

export default function RecordConsent({ patient, session, onSaved, onClose }: {
    patient: Patient;
    session: StaffSession;
    onSaved: (updated: Patient) => void;
    onClose: () => void;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const updatePatient = usePatientStore(s => s.updatePatient);
    const [draft, setDraft] = useState<ConsentDraft>({ ...EMPTY_CONSENT, language: patient.languagePreference ?? 'mr' });
    const [problems, setProblems] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);

    const save = async () => {
        if (saving) return;
        const found = consentProblems(draft, patient.age, false, language);
        setProblems(found);
        if (found.length > 0) return;
        setSaving(true);
        const updated: Patient = { ...patient, isSynced: false, dataConsent: buildConsent(draft, { staffId: session.staffId, name: session.name }, new Date(), patient.dataConsent) };
        try {
            await updatePatient(updated);
        } catch {
            toast.error(say('The consent could not be saved on this device. Try again.', 'सहमति इस डिवाइस पर सहेजी नहीं जा सकी। फिर कोशिश करें।', 'संमती या उपकरणावर जतन झाली नाही. पुन्हा प्रयत्न करा.'));
            setSaving(false);
            return;
        }
        onSaved(updated);
        onClose();
        toast.success(say('Consent recorded', 'सहमति दर्ज हुई', 'संमती नोंदवली'));
    };

    return (
        <Dialog
            title={say('Record consent', 'सहमति दर्ज करें', 'संमती नोंदवा')}
            note={patient.name}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="button" onClick={() => void save()} disabled={saving} className="btn btn-primary">{say('Save', 'सहेजें', 'जतन करा')}</button>
            </>}
        >
            <DataConsentFields bare idPrefix="record" value={draft} onChange={setDraft} lang={language} allowEmergency={false} />
            {problems.length > 0 && (
                <Notice tone="danger" role="alert" className="mt-4">
                    {problems.map(p => <p key={p}>{p}</p>)}
                </Notice>
            )}
        </Dialog>
    );
}
