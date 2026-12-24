/**
 * A printable tag that a scanner can read.
 *
 * The QR code holds the patient's record id (lib/qr.ts). A handheld scanner
 * types it into the registration page's search box, which finds the record.
 * The tag also shows who the patient is, so a nurse can check it against the
 * person wearing it. It does not carry the place of registration or the vital
 * signs: one is private, the other is out of date by the next shift.
 */

'use client';

import { useMemo } from 'react';
import toast from 'react-hot-toast';
import Icon from '@/components/ui/Icon';
import { ColourTag } from '@/components/ui/Tag';
import { useSay } from '@/lib/hooks/useSay';
import { printHtmlDocument } from '@/lib/native/print';
import { qrSvg } from '@/lib/qr';
import { recordNumber } from '@/lib/utils/recordNumber';
import { clockTime, fullDate } from '@/lib/utils/time';
import type { Patient } from '@/types/patient';

const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export default function QRWristband({ patient }: { patient: Patient }) {
    const say = useSay();
    const svg = useMemo(() => qrSvg(patient.id, 144), [patient.id]);
    // On the printed band, which other centres read, so always in English.
    const registeredText = [fullDate(patient.timestamp), clockTime(patient.timestamp)].filter(Boolean).join(', ');

    // A print window in a browser; the system print dialog in the Android and
    // iOS apps (lib/native/print.ts), where window.print() does nothing.
    const print = async () => {
        // Every patient field is escaped: a name is typed by a person and goes
        // into markup here. The title names no patient: it becomes the print
        // job's name, which a shared printer's queue shows to anyone.
        const html = `<!doctype html><html><head><meta charset="utf-8">
            <title>NalamMesh wristband</title>
            <style>
                body { font-family: Arial, sans-serif; margin: 0; padding: 16px; color: #000; }
                .band { border: 1px dashed #000; padding: 12px; width: 440px; display: flex; gap: 14px; align-items: center; }
                .level { display: inline-block; border: 2px solid #000; padding: 1px 8px; font-size: 17px; font-weight: bold; }
                .name { font-size: 17px; font-weight: bold; margin-top: 6px; }
                .field { font-size: 12px; margin-top: 3px; }
                .hint { font-size: 12px; margin: 0 0 8px; }
                @media print { .hint { display: none; } }
            </style></head><body>
            <p class="hint">Cut along the dashed line and fasten to the patient.</p>
            <div class="band">
                <div>${svg}</div>
                <div>
                    <div class="level">${escapeHtml(patient.triageStatus)}</div>
                    <div class="name">${escapeHtml(patient.name)}</div>
                    <div class="field">${escapeHtml(String(patient.age))} years, ${escapeHtml(patient.gender)}</div>
                    <div class="field">Registration no. ${escapeHtml(recordNumber(patient.id))}</div>
                    <div class="field">Registered ${escapeHtml(registeredText)}</div>
                </div>
            </div></body></html>`;
        try {
            await printHtmlDocument(html, 'NalamMesh wristband');
        } catch {
            toast.error(say(
                'The wristband could not be printed. In a browser, allow pop-ups for this site. In the app, check that a printer is set up.',
                'रिस्टबैंड नहीं छपा। ब्राउज़र में इस साइट के लिए पॉप-अप चालू करें। ऐप में देखें कि प्रिंटर जुड़ा है।',
                'मनगटपट्टी छापता आली नाही. ब्राउझरमध्ये या साइटसाठी पॉप-अप सुरू करा. ॲपमध्ये प्रिंटर जोडलेला आहे का ते पहा.'
            ));
        }
    };

    return (
        <div>
            <div className="flex items-center gap-4 border border-dashed border-line-strong p-3">
                {/* Generated from the module grid only (lib/qr.ts): no patient text in this markup. */}
                <div className="shrink-0 bg-[#fff]" dangerouslySetInnerHTML={{ __html: svg }} />
                <div className="min-w-0">
                    <ColourTag level={patient.triageStatus} />
                    <p className="mt-1 text-lg font-semibold leading-snug">{patient.name}</p>
                    <p>{say(`${patient.age} years`, `${patient.age} वर्ष`, `${patient.age} वर्षे`)}, {patient.gender}</p>
                    <p className="tnum text-sm text-ink-2">{say('Registration no.', 'पंजीकरण सं.', 'नोंदणी क्र.')} {recordNumber(patient.id)}</p>
                </div>
            </div>
            <p className="mt-2 text-sm text-ink-2">
                {say('To open this record, scan in the search box of OPD registration.', 'रिकॉर्ड खोलने के लिए ओपीडी पंजीकरण के खोज बॉक्स में स्कैन करें।', 'नोंद उघडण्यासाठी ओपीडी नोंदणीच्या शोध चौकटीत स्कॅन करा.')}
            </p>
            <button type="button" onClick={() => void print()} className="btn mt-4"><Icon name="print" />{say('Print', 'छापें', 'छापा')}</button>
        </div>
    );
}
