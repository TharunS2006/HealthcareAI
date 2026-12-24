/**
 * Texts the District Health Officer about an Emergency nobody has answered.
 *
 * The app's own alert is seen only by someone who has the app open. A text
 * message reaches the officer's phone whatever is on it, so where a message
 * service is set up the relay's clock (./clock.ts) uses it too.
 *
 *   NALAMMESH_DHO_ALERT_PHONES     who is texted: mobile numbers with their
 *                                  country code, comma-separated
 *
 * and one service:
 *
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM (or
 *   TWILIO_MESSAGING_SERVICE_SID)
 *                                  Twilio's Messages API
 *   NALAMMESH_ALERT_WEBHOOK_URL    a gateway of the department's own: receives
 *                                  POST { "to", "text" } as JSON
 *   NALAMMESH_ALERT_WEBHOOK_TOKEN  optional, sent as a Bearer token
 *
 * Without them nobody is texted, and /health says "not configured". In India a
 * text to the public network from a registered sender needs its wording
 * registered (TRAI, DLT); dhoAlertText below is that wording.
 *
 * A text is not private: it never names the patient or the complaint.
 *
 * @module server/relay/alerts
 */

import { shortFacilityName } from '../../lib/utils/shortFacilityName';
import type { ReferralRecord } from '../../types/patient';

export interface Alerts {
    /** Who is texted. Never logged. */
    phones: readonly string[];
    /** Resolves once the service has taken the message; throws with its reason otherwise. */
    send(to: string, text: string): Promise<void>;
}

export const createAlerts = (alerts: Alerts): Alerts => alerts;

const SEND_TIMEOUT_MS = 5000;
const SMS_LENGTH = 160;

/** One plain English message: what, how long, which referral, where, and the number to phone. */
export function dhoAlertText(ref: Pick<ReferralRecord, 'id' | 'fromFacilityName' | 'toFacilityName'>, minutes: number, hospitalPhone?: string): string {
    const plain = (s: string) => s.replace(/[^\x20-\x7e]+/g, ' ').replace(/\s+/g, ' ').trim();
    const waited = minutes < 120 ? `${minutes} min` : `${Math.floor(minutes / 60)} hours`;
    const lead = `NalamMesh: Emergency referral ${ref.id} not acknowledged for ${waited}. `;
    const phone = plain(hospitalPhone ?? '');
    const tail = phone ? ` Phone ${phone}.` : '';
    const room = SMS_LENGTH - lead.length - tail.length - ' to .'.length;
    const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 2)).trim()}..`);
    const from = cut(plain(shortFacilityName(ref.fromFacilityName)), Math.floor(room / 2));
    const to = cut(plain(shortFacilityName(ref.toFacilityName)), room - from.length);
    return `${lead}${from} to ${to}.${tail}`.slice(0, SMS_LENGTH);
}

/** The service's own reason, without any telephone number it repeats. */
async function reasonOf(response: Response): Promise<string> {
    const body = await response.text().catch(() => '');
    let reason = body;
    try {
        const json = JSON.parse(body) as { message?: unknown; error?: unknown };
        reason = String(json.message ?? json.error ?? body);
    } catch {
        /* not JSON: the text as it came */
    }
    return reason.replace(/\+?\d[\d\s-]{6,}\d/g, '(number)').slice(0, 200);
}

/** The message service set in the environment; null, and why if something is half set. */
export function alertsFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): { alerts: Alerts | null; problem: string | null } {
    const value = (name: string) => env[name]?.trim() ?? '';
    const phones = value('NALAMMESH_DHO_ALERT_PHONES').split(',').map(p => p.replace(/[\s-]/g, '')).filter(Boolean);
    const twilio = { sid: value('TWILIO_ACCOUNT_SID'), token: value('TWILIO_AUTH_TOKEN'), from: value('TWILIO_FROM'), service: value('TWILIO_MESSAGING_SERVICE_SID') };
    const webhook = { url: value('NALAMMESH_ALERT_WEBHOOK_URL'), token: value('NALAMMESH_ALERT_WEBHOOK_TOKEN') };
    const useTwilio = Boolean(twilio.sid && twilio.token && (twilio.from || twilio.service));

    const off = (problem: string | null) => ({ alerts: null, problem });
    if (!phones.length && !webhook.url && !twilio.sid) return off(null);
    if (!webhook.url && !useTwilio) return off('No message service: set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM (or TWILIO_MESSAGING_SERVICE_SID), or NALAMMESH_ALERT_WEBHOOK_URL');
    if (!phones.length) return off('Nobody to text: set NALAMMESH_DHO_ALERT_PHONES');
    if (phones.some(p => !/^\+[1-9]\d{7,14}$/.test(p))) return off('NALAMMESH_DHO_ALERT_PHONES: write each number with its country code, such as +91 and ten digits');
    if (webhook.url && !/^https:\/\//i.test(webhook.url)) return off('NALAMMESH_ALERT_WEBHOOK_URL must be an https address');

    const post = async (url: string, headers: Record<string, string>, body: string) => {
        const response = await fetchImpl(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
        if (!response.ok) throw new Error(`The message service answered ${response.status}: ${await reasonOf(response)}`);
    };
    const send: Alerts['send'] = webhook.url
        ? (to, text) => post(webhook.url, { 'Content-Type': 'application/json', ...(webhook.token ? { Authorization: `Bearer ${webhook.token}` } : {}) }, JSON.stringify({ to, text }))
        : (to, text) => post(
            `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilio.sid)}/Messages.json`,
            { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${twilio.sid}:${twilio.token}`).toString('base64')}` },
            new URLSearchParams({ To: to, ...(twilio.service ? { MessagingServiceSid: twilio.service } : { From: twilio.from }), Body: text }).toString(),
        );
    return { alerts: createAlerts({ phones, send }), problem: null };
}
