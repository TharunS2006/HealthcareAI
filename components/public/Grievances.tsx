/**
 * Where a complaint about a health service goes, and to whom next if it is not
 * settled. In the menu bar, so it is in three languages, unlike the policies.
 */

'use client';

import Link from 'next/link';
import { Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { dep } from '@/lib/config/deployment';
import { PRODUCTION } from '@/lib/config/mode';
import { inScope } from '@/lib/config/scope';
import { useSay } from '@/lib/hooks/useSay';
import { RTI } from '@/lib/nav';
import { useLanguageStore } from '@/stores/languageStore';

/** The State's own grievance portal, as listed by the National e-Governance Division (negd.gov.in/isl). */
const AAPLE_SARKAR = 'https://grievances.maharashtra.gov.in';

export default function Grievances() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const district = dep('district', language);

    const levels = [
        {
            authority: say('Medical Officer in charge', 'प्रभारी चिकित्सा अधिकारी', 'प्रभारी वैद्यकीय अधिकारी'),
            office: say('The health facility concerned', 'संबंधित स्वास्थ्य केंद्र', 'संबंधित आरोग्य संस्था'),
        },
        {
            authority: say('District Health Officer', 'जिला स्वास्थ्य अधिकारी', 'जिल्हा आरोग्य अधिकारी'),
            office: [say('District Health Office', 'जिला स्वास्थ्य कार्यालय', 'जिल्हा आरोग्य कार्यालय'), district].filter(Boolean).join(', '),
        },
        {
            authority: dep('government', language),
            office: (
                <a href={AAPLE_SARKAR} target="_blank" rel="noreferrer" className="link">
                    {say('Aaple Sarkar grievance portal', 'आपले सरकार शिकायत पोर्टल', 'आपले सरकार तक्रार निवारण पोर्टल')}
                </a>
            ),
        },
    ];
    const subjects = [
        say('Payment demanded for a free service', 'नि:शुल्क सेवा के लिए पैसे की माँग', 'मोफत सेवेसाठी पैशांची मागणी'),
        say('Medicine or test not provided', 'दवा या जाँच उपलब्ध न कराना', 'औषध किंवा तपासणी उपलब्ध न करणे'),
        say('Refusal of treatment', 'इलाज से इनकार', 'उपचारास नकार'),
        say('Conduct of staff', 'कर्मचारियों का व्यवहार', 'कर्मचाऱ्यांची वर्तणूक'),
    ];

    return (
        <Page>
            <PageHead
                title={say('Grievance redressal', 'शिकायत निवारण', 'तक्रार निवारण')}
                note={say('Services of government health facilities', 'सरकारी स्वास्थ्य केंद्रों की सेवाएँ', 'शासकीय आरोग्य संस्थांच्या सेवा')}
            />

            {!PRODUCTION && (
                <Notice className="mb-5">
                    {say('Demonstration: grievances are not received through this portal.', 'प्रदर्शन: इस पोर्टल से शिकायतें प्राप्त नहीं की जातीं।', 'प्रात्यक्षिक: या पोर्टलद्वारे तक्रारी स्वीकारल्या जात नाहीत.')}
                </Notice>
            )}

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-6">
                <div className="min-w-0 space-y-5 lg:space-y-6">
                    <Section main id="levels" title={say('Levels of redressal', 'निवारण के स्तर', 'निवारणाचे स्तर')}>
                        <table className="table">
                            <thead>
                                <tr>
                                    <th scope="col" className="w-16">{say('Level', 'स्तर', 'स्तर')}</th>
                                    <th scope="col">{say('Authority', 'प्राधिकारी', 'प्राधिकारी')}</th>
                                    <th scope="col">{say('To be submitted at', 'शिकायत देने का स्थान', 'तक्रार देण्याचे ठिकाण')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {levels.map((level, i) => (
                                    <tr key={level.authority}>
                                        <td className="tnum">{i + 1}</td>
                                        <th scope="row">{level.authority}</th>
                                        <td>{level.office}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <p className="mt-3 text-sm text-ink-2">
                            {say('A grievance not resolved at one level may be submitted at the next.', 'एक स्तर पर समाधान न होने पर शिकायत अगले स्तर पर दी जा सकती है।', 'एका स्तरावर निवारण न झाल्यास तक्रार पुढील स्तरावर देता येते.')}
                        </p>
                    </Section>

                    <Section id="subjects" title={say('Subjects', 'शिकायत के विषय', 'तक्रारीचे विषय')}>
                        <ul className="flush grid grid-cols-1 gap-px border-b border-line bg-line sm:grid-cols-2">
                            {subjects.map(subject => <li key={subject} className="bg-page px-4 py-2">{subject}</li>)}
                        </ul>
                        <p className="mt-3 text-sm text-ink-2">
                            {say('State the name of the facility, the date of the visit and brief particulars.', 'केंद्र का नाम, आने की तिथि और संक्षिप्त विवरण लिखें।', 'संस्थेचे नाव, भेटीची तारीख आणि थोडक्यात तपशील लिहावा.')}
                        </p>
                    </Section>
                </div>

                <div className="space-y-5 lg:space-y-6">
                    <Section side id="portal-errors" title={say('Errors on this portal', 'इस पोर्टल की त्रुटियाँ', 'या पोर्टलवरील त्रुटी')}>
                        <p className="text-sm">{say('To be reported to the nodal officer, with the address of the page:', 'पेज के पते के साथ नोडल अधिकारी को सूचित करें:', 'पानाच्या पत्त्यासह नोडल अधिकाऱ्यांना कळवावे:')}</p>
                        <p className="mt-1 text-sm font-semibold">{dep('nodalOfficer', language)}</p>
                    </Section>
                    <Section side id="related" title={say('Related pages', 'संबंधित पृष्ठ', 'संबंधित पाने')}>
                        <ul className="rows quick-links text-sm">
                            {inScope('/services-info') && <li><Link href="/services-info">{say('Services free of charge', 'नि:शुल्क सेवाएँ', 'मोफत सेवा')}</Link></li>}
                            <li><Link href={RTI.href}>{RTI.label[language]}</Link></li>
                        </ul>
                    </Section>
                </div>
            </div>
        </Page>
    );
}
