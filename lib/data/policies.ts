/**
 * The statutory pages a government health site must publish (GIGW 3.0).
 *
 * They describe what this app does, not what another department's site does.
 * So when a data flow is added or changed (the pre-arrival upload, ABHA,
 * Bhashini, the cloud assistant), the privacy policy has to change with it. An
 * earlier version still said records never left the device after they did.
 */

import { authorityAttribution, DEPLOYMENT } from '@/lib/config/deployment';

/** Words in English only, or in the three languages. */
export type PolicyText = string | { en: string; hi: string; mr: string };

export interface PolicySection {
    heading: PolicyText;
    body: PolicyText[];
    /** Facts better set out side by side; the first column names the row. */
    table?: { head: [string, string, string]; rows: [string, string, string][] };
}

export interface PolicyDoc {
    slug: string;
    title: string;
    /** In the three languages when the whole page is. */
    intro: PolicyText;
    /** Numbered on the page, so that one clause can refer to another. */
    sections: PolicySection[];
}

const AUTHORITY = authorityAttribution('en');
const OFFICER = `Nodal officer for this portal: ${DEPLOYMENT.nodalOfficer.en}.`;
const DHO = DEPLOYMENT.district.en ? `District Health Office, ${DEPLOYMENT.district.en}` : 'District Health Office';

export const POLICIES: Record<string, PolicyDoc> = {
    privacy: {
        slug: 'privacy',
        title: 'Privacy policy',
        intro:
            `NalamMesh is a service of the ${AUTHORITY}, under the ${DEPLOYMENT.programme.en}. This policy sets out the personal information it handles, where that information is stored, when it is transmitted, and who has access to it.`,
        sections: [
            {
                heading: 'Storage of health records',
                body: [
                    'Patient records, triage results, referrals, the OPD queue, appointments and medicine stock are stored on the devices of the health facility where they are recorded, so that services continue without a network. Records that identify a patient are encrypted on the device.',
                    'A session is locked after a period without use and is opened again with the PIN of the user. In the Android application, this information is excluded from device backups and transfers, and screenshots of patient screens are blocked.',
                ],
            },
            {
                heading: 'Transmission of information',
                body: ['Information leaves the device only in the following cases.'],
                table: {
                    head: ['Purpose', 'Information sent', 'Recipient'],
                    rows: [
                        ['Records of the health facility', 'Patient records, the OPD queue, appointments and medicine stock, when they are saved or changed.', 'The district service of the department, from which the records of a lost or replaced device are restored.'],
                        ['Referral of a patient', 'The referral and the patient record, which identifies the patient.', 'The receiving facility, which prepares for the arrival of the patient.'],
                        ['ABHA verification', 'The ABHA number and the OTP. No patient account is created on this portal.', 'Ayushman Bharat Digital Mission.'],
                        ['Voice input and translation of referral notes', 'The voice recording or the text.', 'Bhashini, Ministry of Electronics and Information Technology.'],
                        ['A question the help assistant cannot answer on the device', 'The question. Phone, Aadhaar and ABHA numbers and email addresses are removed. Names are not removed and should not be entered.', 'A cloud language model selected by the department, which may be operated by another company.'],
                    ],
                },
            },
            {
                heading: 'Information not collected',
                body: [
                    'This portal has no advertising trackers and no third-party analytics. Fonts and maps are part of the application, and no other company is contacted when a page is displayed. Visitors to the public pages provide no personal information other than that sent by a browser to any website.',
                    'No payment information is collected.',
                ],
            },
            {
                heading: 'Access to records',
                body: [
                    'Access depends on the role of the user (ANM or nurse, Medical Officer, specialist, hospital administrator, District Health Officer, Super Admin) and on the place of posting. Each user signs in with a personal PIN. The account is locked for five minutes after five wrong PINs.',
                    'Every sign-in, and every change to referrals, the OPD queue, appointments and medicine stock, is recorded in an audit trail with the time and the staff ID. The audit trail identifies the record changed. It does not contain a second copy of patient details.',
                ],
            },
            {
                heading: 'Rights of patients',
                body: [
                    'Health information is processed for the delivery of public health services, under the Digital Personal Data Protection Act, 2023. Only the clinical details necessary for care are recorded, and records are shared only as set out in clause 2.',
                    'A patient may request access to the record or the correction of an error, or submit a grievance about the handling of personal information, by writing to the nodal officer. Records are retained for the period required by the rules of the department.',
                    OFFICER,
                ],
            },
        ],
    },

    terms: {
        slug: 'terms',
        title: 'Terms of use',
        intro: `NalamMesh supports the health facilities of the ${DEPLOYMENT.government.en} and the people they serve. Use of this portal is subject to the following terms.`,
        sections: [
            {
                heading: 'Clinical decisions',
                body: [
                    'Triage in this application assigns a priority and suggests a level of care. It is not a diagnosis, and it is not a substitute for examination by a registered medical practitioner. All clinical decisions are taken by the Medical Officer or health worker treating the patient.',
                    'In an emergency, call 108 for an ambulance, or 102 for a mother or child. An ambulance cannot be requested through this portal.',
                ],
            },
            {
                heading: 'Accuracy of information',
                body: [
                    'Details of facilities, staff, beds and medicine stock are as reported by each facility. Confirm with the facility before travelling.',
                    'Information on free services and schemes is general in nature and does not decide the eligibility of any person. Eligibility is confirmed at the facility.',
                ],
            },
            {
                heading: 'Conduct of users',
                body: [
                    'Staff shall not share their PIN, and shall open a patient record only for the care of that patient.',
                    'Unauthorised access to records, or interference with the portal, may be an offence.',
                    OFFICER,
                ],
            },
        ],
    },

    accessibility: {
        slug: 'accessibility',
        title: 'Accessibility statement',
        intro: 'This portal is intended for use by all persons, including persons with disabilities, persons who read little, and users with an old phone or a slow connection.',
        sections: [
            {
                heading: 'Standards',
                body: [
                    'The portal is designed as per the Guidelines for Indian Government Websites (GIGW 3.0) and the Web Content Accessibility Guidelines (WCAG) 2.1, level AA.',
                    'The language is selected in the bar at the top of the page: English, Hindi (हिन्दी) or Marathi (मराठी).',
                ],
            },
            {
                heading: 'Accessibility features',
                body: [
                    'Larger text and high contrast are switched on in the bar at the top of the page, or in the menu on a phone.',
                    'Every page begins with a “Skip to main content” link for users of a keyboard or a screen reader. All functions can be operated from the keyboard, and the item in focus is marked.',
                    'Information is never given by colour alone. Every priority and status is also written in words.',
                    'The list of free services can be read aloud by the device.',
                ],
            },
            {
                heading: 'Known limitations',
                body: [
                    'The Hindi and Marathi texts are drafts and have not yet been reviewed. The policy pages, except the copyright policy, are in English only.',
                    'Some wide tables for staff scroll sideways on a small phone.',
                    'Difficulties in using this portal may be reported to the nodal officer. See Grievance redressal.',
                    OFFICER,
                ],
            },
        ],
    },

    /**
     * Two things with different terms: the software, under the Apache License
     * 2.0 (LICENSE), and what the department publishes with it. The conditions
     * on the second must never read as conditions on the first.
     */
    copyright: {
        slug: 'copyright',
        title: 'Copyright policy',
        intro: {
            en: 'The software of this portal is open source. Information that the department publishes on the portal may be reproduced on the conditions in clause 2.',
            hi: 'इस पोर्टल का सॉफ़्टवेयर ओपन सोर्स है। विभाग द्वारा पोर्टल पर प्रकाशित जानकारी का पुनरुत्पादन खंड 2 की शर्तों पर किया जा सकता है।',
            mr: 'या पोर्टलचे सॉफ्टवेअर ओपन सोर्स आहे. विभागाने पोर्टलवर प्रसिद्ध केलेल्या माहितीचे पुनरुत्पादन कलम 2 मधील अटींवर करता येईल.',
        },
        sections: [
            {
                heading: { en: 'Software', hi: 'सॉफ़्टवेयर', mr: 'सॉफ्टवेअर' },
                body: [
                    {
                        en: 'The NalamMesh software, including the wording of its screens, is copyright 2026 Team TechDevs_6 and is licensed under the Apache License, Version 2.0. The source code, the licence and the notices are at github.com/TharunS2006/HealthcareAI.',
                        hi: 'NalamMesh सॉफ़्टवेयर का, उसकी स्क्रीनों के शब्दों सहित, कॉपीराइट 2026 टीम TechDevs_6 के पास है और इसका लाइसेंस Apache License, Version 2.0 है। सोर्स कोड, लाइसेंस और सूचनाएँ github.com/TharunS2006/HealthcareAI पर हैं।',
                        mr: 'NalamMesh सॉफ्टवेअरचा, त्याच्या स्क्रीनवरील शब्दांसह, कॉपीराइट 2026 टीम TechDevs_6 यांच्याकडे आहे आणि त्याचा परवाना Apache License, Version 2.0 आहे. सोर्स कोड, परवाना आणि सूचना github.com/TharunS2006/HealthcareAI येथे आहेत.',
                    },
                    {
                        en: 'Nothing on this page limits the rights given by that licence.',
                        hi: 'इस पृष्ठ की कोई बात उस लाइसेंस से मिले अधिकारों को सीमित नहीं करती।',
                        mr: 'या पानावरील कोणतीही बाब त्या परवान्याने दिलेल्या अधिकारांवर मर्यादा आणत नाही.',
                    },
                    {
                        en: 'The licence does not give a right to use the NalamMesh name or logo, except to state the origin of the software.',
                        hi: 'यह लाइसेंस NalamMesh नाम या लोगो के उपयोग का अधिकार नहीं देता, सिवाय सॉफ़्टवेयर का स्रोत बताने के लिए।',
                        mr: 'हा परवाना NalamMesh नाव किंवा लोगो वापरण्याचा अधिकार देत नाही; सॉफ्टवेअरचा स्रोत सांगण्यापुरता त्याला अपवाद आहे.',
                    },
                ],
            },
            {
                heading: { en: 'Information published by the department', hi: 'विभाग द्वारा प्रकाशित जानकारी', mr: 'विभागाने प्रसिद्ध केलेली माहिती' },
                body: [
                    {
                        en: 'Information that the department publishes on this portal may be reproduced free of charge in any form, provided that it is reproduced accurately and is not used in a derogatory manner or in a misleading context.',
                        hi: 'विभाग द्वारा इस पोर्टल पर प्रकाशित जानकारी का किसी भी रूप में निःशुल्क पुनरुत्पादन किया जा सकता है, बशर्ते वह सही-सही दी जाए और अपमानजनक ढंग से या भ्रामक संदर्भ में उपयोग न की जाए।',
                        mr: 'विभागाने या पोर्टलवर प्रसिद्ध केलेल्या माहितीचे कोणत्याही स्वरूपात विनामूल्य पुनरुत्पादन करता येईल, मात्र ती अचूक दिलेली असावी आणि अपमानकारक रीतीने किंवा दिशाभूल करणाऱ्या संदर्भात वापरू नये.',
                    },
                    {
                        en: `Where the information is published or issued to others, the source shall be acknowledged: ${authorityAttribution('en')}.`,
                        hi: `जहाँ यह जानकारी प्रकाशित की जाए या दूसरों को दी जाए, वहाँ स्रोत का उल्लेख किया जाए: ${authorityAttribution('hi')}।`,
                        mr: `ही माहिती प्रसिद्ध केल्यास किंवा इतरांना दिल्यास स्रोताचा उल्लेख करावा: ${authorityAttribution('mr')}.`,
                    },
                ],
            },
            {
                heading: { en: 'Exceptions', hi: 'अपवाद', mr: 'अपवाद' },
                body: [
                    {
                        en: 'Clauses 1 and 2 do not extend to material identified as the copyright of a third party.',
                        hi: 'खंड 1 और 2 उस सामग्री पर लागू नहीं होते जिसका कॉपीराइट किसी तीसरे पक्ष का बताया गया है।',
                        mr: 'ज्या साहित्याचा कॉपीराइट त्रयस्थ पक्षाचा असल्याचे नमूद आहे, त्याला कलम 1 आणि 2 लागू होत नाहीत.',
                    },
                    {
                        en: 'The State Emblem of India is protected under the State Emblem of India (Prohibition of Improper Use) Act, 2005, and shall not be reused.',
                        hi: 'भारत का राज्य प्रतीक, भारत का राज्य प्रतीक (अनुचित प्रयोग प्रतिषेध) अधिनियम, 2005 के अधीन संरक्षित है और उसका पुनः उपयोग नहीं किया जाएगा।',
                        mr: 'भारताचे राज्य प्रतीक हे भारताचे राज्य प्रतीक (अनुचित वापरास प्रतिबंध) अधिनियम, 2005 अन्वये संरक्षित आहे आणि त्याचा पुन्हा वापर करू नये.',
                    },
                    {
                        en: 'The village, taluka and district boundaries on the map of health facilities contain information from Indian Village Boundaries by DataMeet, which is made available here under the Open Database License (ODbL).',
                        hi: 'स्वास्थ्य संस्थानों के मानचित्र पर गाँव, तालुका और जिले की सीमाओं में DataMeet के Indian Village Boundaries की जानकारी है, जो यहाँ Open Database License (ODbL) के अंतर्गत उपलब्ध कराई गई है।',
                        mr: 'आरोग्य संस्थांच्या नकाशावरील गाव, तालुका आणि जिल्हा सीमांमध्ये DataMeet यांच्या Indian Village Boundaries मधील माहिती आहे, जी येथे Open Database License (ODbL) अंतर्गत उपलब्ध करून दिली आहे.',
                    },
                    {
                        en: `Nodal officer for this portal: ${DEPLOYMENT.nodalOfficer.en}.`,
                        hi: `इस पोर्टल के नोडल अधिकारी: ${DEPLOYMENT.nodalOfficer.hi}।`,
                        mr: `या पोर्टलचे नोडल अधिकारी: ${DEPLOYMENT.nodalOfficer.mr}.`,
                    },
                ],
            },
        ],
    },

    hyperlinking: {
        slug: 'hyperlinking',
        title: 'Hyperlinking policy',
        intro: 'This policy covers links from this portal to other websites, and links from other websites to this portal.',
        sections: [
            {
                heading: 'Links to other websites',
                body: [
                    'This portal links to government bodies and national programmes, such as the Ayushman Bharat Digital Mission, the National Health Mission and eSanjeevani, and to the source of the boundaries on its map. The links are provided for convenience.',
                    'The department is not responsible for the content of linked websites, and a link is not an endorsement. The working of links at all times is not guaranteed.',
                ],
            },
            {
                heading: 'Links to this portal',
                body: [
                    'Prior permission is not required to link to the pages of this portal. The nodal officer may be informed of the link, so that changes of address can be notified.',
                    'Pages of this portal shall not be loaded in frames on another website. They shall open in the browser window of the user.',
                    OFFICER,
                ],
            },
        ],
    },

    rti: {
        slug: 'rti',
        title: 'Right to Information',
        intro: 'Information about this portal, and the health services it supports, may be requested under the Right to Information Act, 2005.',
        sections: [
            {
                heading: 'Application',
                body: [
                    `An application under section 6(1) of the Act may be addressed to the Public Information Officer, ${DHO}, or submitted on the RTI website of the ${DEPLOYMENT.government.en}.`,
                    'The application should state the information required and be accompanied by the prescribed fee. An applicant below the poverty line submits proof of it in place of the fee.',
                ],
            },
            {
                heading: 'Time limit and appeal',
                body: [
                    'Information is ordinarily provided within 30 days of receipt of the application, or within 48 hours where it concerns the life or liberty of a person.',
                    'An appeal may be made to the First Appellate Authority within 30 days.',
                ],
            },
            {
                heading: 'Information already published',
                body: [
                    'The list of health facilities, the services they offer and the services free of charge are published on this portal. An application is not required for these.',
                    OFFICER,
                ],
            },
        ],
    },
};
