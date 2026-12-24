/**
 * Save a patient's record as a FHIR R4 file, in the shape the Ayushman Bharat
 * Digital Mission (ABDM) asks for. The file is made on this device and goes
 * nowhere by itself: exchange with ABDM waits for the department's ABDM
 * credentials (docs/PRODUCTION_READINESS.md), and the dialog says so.
 */

'use client';

import toast from 'react-hot-toast';
import Dialog from '@/components/ui/Dialog';
import Icon from '@/components/ui/Icon';
import { generateFHIRBundle } from '@/lib/fhir';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { saveTextFile } from '@/lib/native/files';
import { isNativeApp } from '@/lib/native/platform';
import type { Patient } from '@/types/patient';

function partName(type: string, say: Say): string {
    switch (type) {
        case 'Patient': return say('Patient details', 'मरीज़ का विवरण', 'रुग्णाचा तपशील');
        case 'Encounter': return say('Visit', 'मुलाक़ात', 'भेट');
        case 'Observation': return say('Vital signs', 'जाँच के आँकड़े', 'तपासणीचे आकडे');
        case 'Condition': return say('Complaint and triage level', 'शिकायत और ट्राइएज स्तर', 'तक्रार व ट्राइएज स्तर');
        case 'ServiceRequest': return say('Referral', 'रेफरल', 'संदर्भ');
        default: return type;
    }
}

export default function ExportRecord({ patient, onClose }: { patient: Patient; onClose: () => void }) {
    const say = useSay();
    const bundle = generateFHIRBundle(patient);
    const json = JSON.stringify(bundle, null, 2);
    const parts = new Map<string, number>();
    for (const { resource } of bundle.entry) parts.set(resource.resourceType, (parts.get(resource.resourceType) ?? 0) + 1);

    // The whole record would sit on the system clipboard, where keyboards keep
    // a history, Android 13+ shows a preview and iOS hands it to the user's
    // other devices (Universal Clipboard). The apps share it through the share
    // sheet instead, from app-private storage (lib/native/files.ts).
    const canCopy = !isNativeApp();

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(json);
            toast.success(say('Record copied', 'रिकॉर्ड कॉपी हुआ', 'नोंद कॉपी झाली'));
        } catch {
            toast.error(say('This browser did not allow copying. Save the file instead.', 'ब्राउज़र ने कॉपी नहीं करने दिया। फ़ाइल सहेजें।', 'ब्राउझरने कॉपी करू दिले नाही. फाइल जतन करा.'));
        }
    };

    // A download in a browser; the share sheet in the Android and iOS apps.
    const save = async () => {
        try {
            await saveTextFile(`record-${patient.id}.fhir.json`, json, 'application/json');
        } catch {
            toast.error(say('The file could not be saved.', 'फ़ाइल सहेजी नहीं जा सकी।', 'फाइल जतन झाली नाही.'));
        }
    };

    return (
        <Dialog
            title={say('Export record', 'रिकॉर्ड निर्यात', 'नोंद निर्यात')}
            note={patient.name}
            onClose={onClose}
            footer={<>
                {canCopy && <button type="button" onClick={() => void copy()} className="btn">{say('Copy', 'कॉपी करें', 'कॉपी करा')}</button>}
                <button type="button" onClick={() => void save()} className="btn btn-primary">
                    <Icon name="download" />
                    {canCopy ? say('Save file', 'फ़ाइल सहेजें', 'फाइल जतन करा') : say('Share file', 'फ़ाइल साझा करें', 'फाइल शेअर करा')}
                </button>
            </>}
        >
            <p>
                {say('FHIR R4 file in the ABDM format. Created on this device; not sent anywhere.', 'ABDM प्रारूप में FHIR R4 फ़ाइल। इसी डिवाइस पर बनती है; कहीं भेजी नहीं जाती।', 'ABDM स्वरूपातील FHIR R4 फाइल. याच उपकरणावर तयार होते; कोठेही पाठवली जात नाही.')}
            </p>
            <table className="table mt-5">
                <thead>
                    <tr>
                        <th scope="col">{say('Contents', 'सामग्री', 'मजकूर')}</th>
                        <th scope="col">{say('FHIR resource', 'FHIR रिसोर्स', 'FHIR रिसोर्स')}</th>
                        <th scope="col" className="num">{say('Number', 'संख्या', 'संख्या')}</th>
                    </tr>
                </thead>
                <tbody>
                    {[...parts].map(([type, count]) => (
                        <tr key={type}>
                            <th scope="row">{partName(type, say)}</th>
                            <td className="text-ink-2" lang="en">{type}</td>
                            <td className="num">{count}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="mt-3 text-sm text-ink-2">
                {say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक')}: {patient.abhaId || say('not recorded', 'दर्ज नहीं', 'नोंद नाही')}
            </p>
            <details className="mt-5 border">
                <summary className="cursor-pointer px-4 py-2.5 font-medium text-brand hover:bg-brand-tint">{say('View file', 'फ़ाइल देखें', 'फाइल पहा')}</summary>
                <pre tabIndex={0} lang="en" className="max-h-80 overflow-auto border-t bg-wash p-4 font-mono text-xs leading-relaxed">{json}</pre>
            </details>
        </Dialog>
    );
}
