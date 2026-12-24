/**
 * National helplines, in one place: the footer, the emergency page and the
 * policy pages all print these.
 *
 * Tele-MANAS is 14416 (also 1800-89-14416): Directorate General of Health
 * Services, dghs.mohfw.gov.in/national-mental-health-programme.php, and PIB
 * release 1866498. Earlier versions of this app printed 14477, which is wrong.
 */

export interface Helpline {
    number: string;
    name: { en: string; hi: string; mr: string };
    /** For the header, where three of them stand side by side. */
    short?: { en: string; hi: string; mr: string };
}

export const HELPLINES: Helpline[] = [
    { number: '108', name: { en: 'Ambulance', hi: 'एम्बुलेंस', mr: 'रुग्णवाहिका' } },
    { number: '102', name: { en: 'Mother and child transport', hi: 'जननी-शिशु वाहन', mr: 'माता व बालक वाहन' }, short: { en: 'Mother and child', hi: 'जननी-शिशु वाहन', mr: 'माता व बालक' } },
    { number: '104', name: { en: 'Health advice', hi: 'स्वास्थ्य सलाह', mr: 'आरोग्य सल्ला' } },
    { number: '14416', name: { en: 'Mental health (Tele-MANAS)', hi: 'मानसिक स्वास्थ्य (टेली-मानस)', mr: 'मानसिक आरोग्य (टेली-मानस)' } },
    { number: '1098', name: { en: 'Child helpline', hi: 'बाल हेल्पलाइन', mr: 'बाल हेल्पलाइन' } },
];
