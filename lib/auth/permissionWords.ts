/** What each permission lets someone do, in the reader's language. The permissions themselves are in permissions.ts. */

import type { Language } from '@/stores/languageStore';
import type { Permission } from './permissions';

type Words = readonly [en: string, hi: string, mr: string];

const WORDS: Record<Permission, Words> = {
    'staff:workspace': ['Staff sign-in', 'कर्मचारी साइन इन', 'कर्मचारी साइन इन'],
    'dashboard:my': ['Own daily dashboard', 'अपना दैनिक डैशबोर्ड', 'स्वतःचा दैनिक डॅशबोर्ड'],
    'patient:register': ['Register patients', 'मरीज़ों का पंजीकरण', 'रुग्णांची नोंदणी'],
    'patient:vitals': ['Record vital signs and run triage', 'जीवन संकेत दर्ज करना व ट्राइएज', 'जीवनचिन्हे नोंदवणे व ट्राइएज'],
    'patient:view': ['View patient records', 'मरीज़ रिकॉर्ड देखना', 'रुग्ण नोंदी पाहणे'],
    'treatment:notes': ['Record treatment notes', 'उपचार नोट दर्ज करना', 'उपचाराच्या नोंदी करणे'],
    'referral:view': ['View referrals', 'रेफरल देखना', 'संदर्भ पाहणे'],
    'referral:create': ['Refer patients', 'मरीज़ रेफर करना', 'रुग्ण संदर्भित करणे'],
    'referral:receive': ['Receive referrals', 'रेफरल प्राप्त करना', 'संदर्भ प्राप्त करणे'],
    'referral:acknowledge': ['Acknowledge referrals', 'रेफरल की पावती देना', 'संदर्भाची पोच देणे'],
    'referral:accept_reject': ['Accept or reject referrals', 'रेफरल स्वीकार या अस्वीकार करना', 'संदर्भ स्वीकारणे किंवा नाकारणे'],
    'referral:escalate': ['Refer patients onward', 'मरीज़ को आगे रेफर करना', 'रुग्णाला पुढे संदर्भित करणे'],
    'referral:arrival': ['Record arrival and admission', 'आगमन व भर्ती दर्ज करना', 'आगमन व दाखल नोंदवणे'],
    'referral:discharge': ['Discharge patients', 'मरीज़ को छुट्टी देना', 'रुग्णाला डिस्चार्ज देणे'],
    'referral:comment': ['Send messages on referrals', 'रेफरल पर संदेश भेजना', 'संदर्भावर संदेश पाठवणे'],
    'capacity:view': ['View beds at other facilities', 'दूसरे केंद्रों के बिस्तर देखना', 'इतर संस्थांतील खाटा पाहणे'],
    'resources:view': ['View beds and equipment', 'बिस्तर व उपकरण देखना', 'खाटा व उपकरणे पाहणे'],
    'capacity:manage': ['Update beds and staff on duty', 'बिस्तर व ड्यूटी पर कर्मचारी अद्यतन करना', 'खाटा व कर्तव्यावरील कर्मचारी अद्ययावत करणे'],
    'maintenance:manage': ['Record faults and repairs', 'ख़राबी व मरम्मत दर्ज करना', 'बिघाड व दुरुस्ती नोंदवणे'],
    'command_center:view': ['View the command centre', 'कमांड सेंटर देखना', 'कमांड केंद्र पाहणे'],
    'analytics:view': ['View district indicators', 'जिले के संकेतक देखना', 'जिल्ह्याचे निर्देशक पाहणे'],
    'audit:view': ['View the audit trail', 'ऑडिट ट्रेल देखना', 'ऑडिट ट्रेल पाहणे'],
    'data:inspect': ['View stored data for verification', 'सत्यापन के लिए सहेजा गया डेटा देखना', 'पडताळणीसाठी साठवलेली माहिती पाहणे'],
    'queue:manage': ['Manage the OPD queue', 'ओपीडी कतार का प्रबंधन', 'ओपीडी रांगेचे व्यवस्थापन'],
    'appointments:manage': ['Manage appointments', 'अपॉइंटमेंट का प्रबंधन', 'भेटीच्या वेळांचे व्यवस्थापन'],
    'stock:manage': ['Update medicine stock', 'दवा स्टॉक अद्यतन करना', 'औषध साठा अद्ययावत करणे'],
    'diagnostics:manage': ['Request tests and enter results', 'जाँच का अनुरोध व परिणाम दर्ज करना', 'तपासणीची विनंती व निकाल नोंदवणे'],
    'teleconsult:use': ['Teleconsultation', 'टेलीकंसल्टेशन', 'टेलिकन्सल्टेशन'],
    'followup:manage': ['Record follow-up visits', 'फॉलो-अप दर्ज करना', 'पाठपुरावा भेटी नोंदवणे'],
    'admin:users': ['Manage user accounts', 'उपयोगकर्ता खातों का प्रबंधन', 'वापरकर्ता खात्यांचे व्यवस्थापन'],
    'admin:roles': ['View role permissions', 'भूमिकाओं के अधिकार देखना', 'भूमिकांचे अधिकार पाहणे'],
    'admin:facilities': ['Manage facility details', 'केंद्रों के विवरण का प्रबंधन', 'संस्थांच्या तपशिलाचे व्यवस्थापन'],
    'demo:simulate': ['Two-user demonstration', 'दो उपयोगकर्ता प्रदर्शन', 'दोन वापरकर्ता प्रात्यक्षिक'],
};

export function permissionWord(permission: Permission, language: Language): string {
    const words = WORDS[permission];
    return language === 'hi' ? words[1] : language === 'mr' ? words[2] : words[0];
}
