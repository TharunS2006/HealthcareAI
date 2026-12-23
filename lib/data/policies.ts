/**
 * The statutory pages a government health site must publish (GIGW 3.0).
 *
 * They describe what this app does, not what another department's site does.
 * So when a data flow is added or changed (the pre-arrival upload, ABHA,
 * Bhashini, the cloud assistant), the privacy policy has to change with it. An
 * earlier version still said records never left the device after they did.
 */

import { DEPLOYMENT } from '@/lib/config/deployment';

export interface PolicySection {
    heading: string;
    body: string[];
    /** Facts better set out side by side; the first column names the row. */
    table?: { head: [string, string, string]; rows: [string, string, string][] };
}

export interface PolicyDoc {
    slug: string;
    title: string;
    intro: string;
    /** Numbered on the page, so that one clause can refer to another. */
    sections: PolicySection[];
}

const AUTHORITY = `${DEPLOYMENT.authority.en}, ${DEPLOYMENT.government.en}`;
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
                    'The Hindi and Marathi texts are drafts and have not yet been reviewed. The policy pages are in English only.',
                    'Some wide tables for staff scroll sideways on a small phone.',
                    'Difficulties in using this portal may be reported to the nodal officer. See Grievance redressal.',
                    OFFICER,
                ],
            },
        ],
    },

    copyright: {
        slug: 'copyright',
        title: 'Copyright policy',
        intro: 'Material on this portal may be reproduced on the following conditions.',
        sections: [
            {
                heading: 'Reproduction of material',
                body: [
                    'Material may be reproduced free of charge in any form, provided that it is reproduced accurately and is not used in a derogatory manner or in a misleading context.',
                    `Where the material is published or issued to others, the source shall be acknowledged: ${AUTHORITY}.`,
                ],
            },
            {
                heading: 'Exceptions',
                body: [
                    'This permission does not extend to material identified as the copyright of a third party.',
                    'The State Emblem of India is protected under the State Emblem of India (Prohibition of Improper Use) Act, 2005, and shall not be reused.',
                    'The village, taluka and district boundaries on the map of health facilities contain information from Indian Village Boundaries by DataMeet, which is made available here under the Open Database License (ODbL).',
                    OFFICER,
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
