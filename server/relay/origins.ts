/**
 * Which web origins may call the relay from a browser.
 *
 *   NALAMMESH_ALLOWED_ORIGINS   comma-separated origins (https://app.example.in),
 *                               or "*" for any
 *
 * Unset, an evaluation relay answers any origin, as before. A production relay
 * answers only pages served from its own host (any port — the app beside the
 * relay on a facility server) and the installed app's own shell
 * (capacitor://localhost, https://localhost); the app on another host must be
 * named. Identity is a bearer token, not a cookie, so this is not what keeps a
 * stranger out — it stops a page on some other site from driving a signed-in
 * browser's relay on the same network. A request with no Origin header is not
 * a browser's cross-site request and is judged on its token alone.
 *
 * @module server/relay/origins
 */

export type OriginPolicy =
    | { any: true }
    | { any: false; allowed: ReadonlySet<string>; ownHost: boolean };

const normal = (origin: string) => origin.trim().toLowerCase().replace(/\/+$/, '');

export function originPolicyFromEnv(env: Record<string, string | undefined>, production: boolean): OriginPolicy {
    const raw = env.NALAMMESH_ALLOWED_ORIGINS?.trim();
    if (!raw) return production ? { any: false, allowed: new Set(), ownHost: true } : { any: true };
    const list = raw.split(',').map(normal).filter(Boolean);
    if (list.includes('*')) return { any: true };
    return { any: false, allowed: new Set(list), ownHost: false };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function hostnameOf(value: string): string | null {
    try {
        return new URL(value.includes('://') ? value : `http://${value}`).hostname.toLowerCase();
    } catch {
        return null;
    }
}

/** May a request with this Origin header (and this Host header) be answered? */
export function originAllowed(policy: OriginPolicy, origin: string | undefined | null, host?: string | null): boolean {
    if (policy.any || !origin) return true;
    if (policy.allowed.has(normal(origin))) return true;
    if (!policy.ownHost) return false;
    const from = hostnameOf(origin);
    if (!from) return false;
    if (LOOPBACK.has(from)) return true; // the installed app's shell, or a page on this machine
    return Boolean(host) && from === hostnameOf(host as string);
}

/** How /health describes the policy. */
export function describeOrigins(policy: OriginPolicy): string {
    if (policy.any) return 'any';
    return policy.ownHost ? 'own host and the installed app' : `${policy.allowed.size} named`;
}
