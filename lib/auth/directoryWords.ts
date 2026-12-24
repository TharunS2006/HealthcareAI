/**
 * What the Super Admin reads when a change to the staff or the facility list
 * was not taken (stores/directoryStore.ts, stores/facilityStore.ts). Both
 * lists belong to the network: a change that did not reach it has changed
 * nothing, on this device either, and the message has to say so.
 */

import type { DirectoryWrite } from '@/lib/referrals/transport';

type Say = (en: string, hi: string, mr: string) => string;

export function notTaken(result: Exclude<DirectoryWrite, { ok: true }>, say: Say): string {
    switch (result.kind) {
        case 'UNREACHABLE':
            return say(
                'Not saved. The network could not be reached. Try again when connected.',
                'सहेजा नहीं गया। नेटवर्क से संपर्क नहीं हो सका। नेटवर्क होने पर फिर कोशिश करें।',
                'जतन झाले नाही. नेटवर्कशी संपर्क झाला नाही. नेटवर्क असताना पुन्हा प्रयत्न करा.'
            );
        case 'NEEDS_SIGN_IN':
            return say(
                'Not saved. You are signed in on this device only. Enter your PIN again when connected, then save.',
                'सहेजा नहीं गया। आप केवल इस डिवाइस पर साइन इन हैं। नेटवर्क होने पर अपना पिन फिर डालें, फिर सहेजें।',
                'जतन झाले नाही. तुम्ही फक्त या उपकरणावर साइन इन आहात. नेटवर्क असताना तुमचा पिन पुन्हा टाका, मग जतन करा.'
            );
        case 'NO_ANSWER':
            return say(
                'Not confirmed. The network did not answer in time, so the change may or may not have been made. Check the list when connected again, or save again.',
                'पुष्टि नहीं हुई। नेटवर्क ने समय पर उत्तर नहीं दिया। बदलाव हुआ भी हो सकता है, नहीं भी। नेटवर्क आने पर सूची देखें, या फिर से सहेजें।',
                'पुष्टी झाली नाही. नेटवर्कने वेळेत उत्तर दिले नाही. बदल झाला असेल किंवा नसेल. नेटवर्क आल्यावर यादी पाहा, किंवा पुन्हा जतन करा.'
            );
        case 'REFUSED':
            // The reason comes from the relay, in English.
            return say(
                `Not saved. The network refused the change: ${result.reason}`,
                `सहेजा नहीं गया। नेटवर्क ने बदलाव स्वीकार नहीं किया: ${result.reason}`,
                `जतन झाले नाही. नेटवर्कने बदल स्वीकारला नाही: ${result.reason}`
            );
    }
}

/** The change is on the network, and this device could not write its own copy. */
export const notStoredHere = (say: Say) => say(
    'This device could not keep its own copy. It arrives at the next connection.',
    'यह डिवाइस अपनी प्रति नहीं रख सका। वह अगले कनेक्शन पर आएगी।',
    'हे उपकरण स्वतःची प्रत ठेवू शकले नाही. ती पुढील जोडणीच्या वेळी येईल.'
);
