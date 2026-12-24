/**
 * TLS for the relay on a facility network.
 *
 *   NALAMMESH_TLS_CERT_FILE   PEM certificate (with any chain)
 *   NALAMMESH_TLS_KEY_FILE    PEM private key
 *   NALAMMESH_PLAIN_HTTP      "behind-tls-proxy": this process speaks plain
 *                             HTTP because a reverse proxy on the same machine
 *                             (nginx, Caddy) terminates TLS in front of it
 *
 * Session tokens, PINs at sign-in and patient records cross this connection.
 * An evaluation relay may run plain HTTP on a laptop. A production relay does
 * not start that way: it is given a certificate, or told in so many words that
 * something in front of it holds one. The hosted relay is always behind the
 * platform's TLS and does not use this.
 *
 * @module server/relay/tls
 */

import fs from 'fs';

export interface TlsSetting {
    /** Certificate and key when this process serves HTTPS itself. */
    credentials: { cert: string; key: string } | null;
    /** Plain HTTP was chosen on purpose, with TLS terminated in front. */
    behindProxy: boolean;
    /** Why the relay cannot start; null when it can. */
    problem: string | null;
}

export function tlsFromEnv(env: Record<string, string | undefined>, production: boolean, read: (path: string) => string = path => fs.readFileSync(path, 'utf8')): TlsSetting {
    const certFile = env.NALAMMESH_TLS_CERT_FILE?.trim();
    const keyFile = env.NALAMMESH_TLS_KEY_FILE?.trim();
    const behindProxy = env.NALAMMESH_PLAIN_HTTP?.trim().toLowerCase() === 'behind-tls-proxy';
    if (certFile || keyFile) {
        if (!certFile || !keyFile) return { credentials: null, behindProxy, problem: 'both NALAMMESH_TLS_CERT_FILE and NALAMMESH_TLS_KEY_FILE (only one is set)' };
        try {
            const cert = read(certFile);
            const key = read(keyFile);
            if (!cert.includes('BEGIN CERTIFICATE') || !/BEGIN [A-Z ]*PRIVATE KEY/.test(key)) {
                return { credentials: null, behindProxy, problem: 'NALAMMESH_TLS_CERT_FILE to a PEM certificate and NALAMMESH_TLS_KEY_FILE to its PEM private key' };
            }
            return { credentials: { cert, key }, behindProxy: false, problem: null };
        } catch (error) {
            return { credentials: null, behindProxy, problem: `TLS files that can be read (${(error as Error).message})` };
        }
    }
    if (production && !behindProxy) {
        return { credentials: null, behindProxy, problem: 'NALAMMESH_TLS_CERT_FILE and NALAMMESH_TLS_KEY_FILE — a production relay does not carry PINs, tokens and patient records over plain HTTP (or NALAMMESH_PLAIN_HTTP=behind-tls-proxy when a reverse proxy on this machine terminates TLS)' };
    }
    return { credentials: null, behindProxy, problem: null };
}
