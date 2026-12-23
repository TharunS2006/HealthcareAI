/**
 * What sign-in and the lock screen say when a PIN is refused, in the reader's
 * language (at the moment it is said; none of these stays on screen for long).
 */

import { sayNow } from '@/lib/hooks/useSay';

/** How long a lock still lasts, as it reads before "प्रयत्न करा" and after "in": minutes, and hours from two hours on. */
function waitWords(ms: number): [en: string, hi: string, mr: string] {
    const minutes = Math.max(1, Math.ceil(ms / 60_000));
    if (minutes >= 120) {
        const hours = Math.ceil(minutes / 60);
        return [`${hours} hours`, `${hours} घंटे`, `${hours} तासांनंतर`];
    }
    return minutes === 1
        ? ['1 minute', '1 मिनट', '1 मिनिटानंतर']
        : [`${minutes} minutes`, `${minutes} मिनट`, `${minutes} मिनिटांनंतर`];
}

export const pinWords = {
    shape: () => sayNow('Enter your PIN, 4 to 8 digits.', 'अपना पिन डालें, 4 से 8 अंक।', 'तुमचा पिन टाका, 4 ते 8 अंक.'),
    wrong: (left: number) => sayNow(
        `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
        `पिन गलत है। ${left} बार और कोशिश कर सकते हैं।`,
        `पिन चुकीचा आहे. आणखी ${left} वेळा प्रयत्न करता येईल.`
    ),
    /** `ms`: how long until the next try is taken. */
    tooMany: (ms: number) => {
        const [en, hi, mr] = waitWords(ms);
        return sayNow(
            `Too many wrong PINs on this device. Try again in ${en}.`,
            `इस डिवाइस पर बहुत बार गलत पिन डाला गया। ${hi} बाद कोशिश करें।`,
            `या उपकरणावर अनेक वेळा चुकीचा पिन टाकला. ${mr} प्रयत्न करा.`
        );
    },
    inactive: () => sayNow('This account is no longer active.', 'यह खाता अब सक्रिय नहीं है।', 'हे खाते आता सक्रिय नाही.'),
    noPin: () => sayNow(
        'No PIN set for this account. Contact the Super Admin.',
        'इस खाते का पिन निर्धारित नहीं है। सुपर एडमिन से संपर्क करें।',
        'या खात्याचा पिन निश्चित केलेला नाही. सुपर ॲडमिनशी संपर्क साधा.'
    ),
    postedElsewhere: () => sayNow(
        'Your place of posting is not the facility of this device. Sign in when connected to a network.',
        'आपकी तैनाती इस डिवाइस के केंद्र पर नहीं है। नेटवर्क होने पर साइन इन करें।',
        'तुमची नेमणूक या उपकरणाच्या संस्थेत नाही. नेटवर्क असताना साइन इन करा.'
    ),
    unknownHere: () => sayNow(
        'No network. Your PIN cannot be checked on this device. Sign out, and sign in again when connected.',
        'नेटवर्क नहीं है। इस डिवाइस पर आपके पिन की जाँच नहीं हो सकती। साइन आउट करें, और नेटवर्क होने पर फिर साइन इन करें।',
        'नेटवर्क नाही. या उपकरणावर तुमचा पिन तपासता येत नाही. साइन आउट करा, आणि नेटवर्क असताना पुन्हा साइन इन करा.'
    ),
    noStaffId: () => sayNow('Enter your staff ID.', 'अपनी स्टाफ़ आईडी डालें।', 'तुमचा स्टाफ आयडी टाका.'),
    newStaffId: () => sayNow(
        'No network. This staff ID has not been used on this device. Sign in once when connected.',
        'नेटवर्क नहीं है। यह स्टाफ़ आईडी इस डिवाइस पर उपयोग नहीं हुई है। नेटवर्क होने पर एक बार साइन इन करें।',
        'नेटवर्क नाही. हा स्टाफ आयडी या उपकरणावर वापरलेला नाही. नेटवर्क असताना एकदा साइन इन करा.'
    ),
};

/** The relay refuses in English. What everyone may meet is said in the reader's words; anything else as it came. */
export function relayRefusal(status: number, error: string | undefined): string {
    const number = Number(error?.match(/\d+/)?.[0]);
    if (status === 401 && number) return pinWords.wrong(number);
    if (status === 423 && number) {
        return sayNow(
            `Too many wrong PINs. This account is locked for up to ${number} minutes.`,
            `बहुत बार गलत पिन डाला गया। यह खाता ${number} मिनट तक बंद रहेगा।`,
            `अनेक वेळा चुकीचा पिन टाकला. हे खाते ${number} मिनिटांपर्यंत बंद राहील.`
        );
    }
    if (status === 423) {
        return sayNow(
            'Too many wrong PINs today. This account is locked until tomorrow, or until the Super Admin sets a new PIN.',
            'आज बहुत बार गलत पिन डाला गया। यह खाता कल तक, या सुपर एडमिन के नया पिन देने तक बंद रहेगा।',
            'आज अनेक वेळा चुकीचा पिन टाकला. हे खाते उद्यापर्यंत, किंवा सुपर ॲडमिनने नवीन पिन देईपर्यंत बंद राहील.'
        );
    }
    if (status === 429 && number) {
        return sayNow(
            `Too many failed sign-ins from this device or network. Try again in ${number} minutes.`,
            `इस डिवाइस या नेटवर्क से बहुत बार साइन इन विफल हुआ। ${number} मिनट बाद कोशिश करें।`,
            `या उपकरणावरून किंवा नेटवर्कवरून अनेक वेळा साइन इन अयशस्वी झाले. ${number} मिनिटांनंतर प्रयत्न करा.`
        );
    }
    if (status === 403 && /no pin/i.test(error ?? '')) return pinWords.noPin();
    return error ?? sayNow(`Sign-in refused (${status}).`, `साइन इन अस्वीकृत (${status})।`, `साइन इन नाकारले (${status}).`);
}
