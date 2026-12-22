/**
 * The citizen's side of ABHA verification: ask the relay (server/relay/abha.ts),
 * which holds the ABDM sandbox credentials, to send and check the OTP.
 *
 * @module lib/abha/client
 */

import { relayBaseUrl } from '@/lib/socket';
import { blockedAsMixedContent } from '@/lib/cloudEndpoint';
import { sayNow } from '@/lib/hooks/useSay';

export interface VerifiedAbha {
    name: string;
    /** As ABDM returns it, partly masked. */
    abhaNumber: string;
    abhaAddress: string | null;
    status: string;
    verifiedAt: string;
}

export type AbhaAnswer<T> =
    | { ok: true; value: T }
    | { ok: false; kind: 'unavailable' | 'not-configured' | 'refused'; message: string };

const CITIZEN_KEY = 'nalammesh-citizen';

const notReached = () => sayNow(
    'The ABHA service did not answer. Check the connection and try again.',
    'ABHA सेवा से जवाब नहीं मिला। कनेक्शन जाँचें और फिर कोशिश करें।',
    'ABHA सेवेकडून उत्तर मिळाले नाही. कनेक्शन तपासा आणि पुन्हा प्रयत्न करा.'
);

async function post<T>(path: string, body: object): Promise<AbhaAnswer<T>> {
    const url = `${relayBaseUrl()}${path}`;
    if (blockedAsMixedContent(url)) return { ok: false, kind: 'unavailable', message: notReached() };
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(20_000),
        });
        const data = (await response.json().catch(() => ({}))) as T & { error?: string };
        if (response.ok) return { ok: true, value: data };
        if (response.status === 503) return { ok: false, kind: 'not-configured', message: sayNow('ABHA numbers cannot be checked here yet.', 'यहाँ अभी ABHA नंबर की जाँच नहीं हो सकती।', 'येथे अद्याप ABHA क्रमांक तपासता येत नाही.') };
        if (response.status >= 500 || response.status === 404) return { ok: false, kind: 'unavailable', message: notReached() };
        return { ok: false, kind: 'refused', message: data.error ?? sayNow(`The ABHA service refused (${response.status}).`, `ABHA सेवा ने मना किया (${response.status})।`, `ABHA सेवेने नकार दिला (${response.status}).`) };
    } catch {
        return { ok: false, kind: 'unavailable', message: notReached() };
    }
}

export const requestAbhaOtp = (abhaNumber: string) => post<{ txnId: string; message: string }>('/api/abha/otp', { abhaNumber });

export async function verifyAbhaOtp(txnId: string, otp: string): Promise<AbhaAnswer<VerifiedAbha>> {
    const answer = await post<{ verified: boolean; account: Omit<VerifiedAbha, 'verifiedAt'> }>('/api/abha/verify', { txnId, otp });
    if (!answer.ok) return answer;
    const citizen: VerifiedAbha = { ...answer.value.account, verifiedAt: new Date().toISOString() };
    try {
        sessionStorage.setItem(CITIZEN_KEY, JSON.stringify(citizen));
    } catch {
        /* private mode: verified for this page only */
    }
    return { ok: true, value: citizen };
}

/** The citizen verified in this tab, if any. */
export function verifiedCitizen(): VerifiedAbha | null {
    try {
        return JSON.parse(sessionStorage.getItem(CITIZEN_KEY) ?? 'null') as VerifiedAbha | null;
    } catch {
        return null;
    }
}
