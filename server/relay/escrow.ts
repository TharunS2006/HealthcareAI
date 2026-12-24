/**
 * The relay's half of on-device encryption: it holds the private key that
 * opens each device's recovery copy of its data key (lib/security/vault.ts).
 *
 * The key pair is derived from a secret the relay already keeps —
 * NALAMMESH_VAULT_ESCROW_SECRET, or the key it signs tokens with when that is
 * unset (./auth.ts authKeyMaterial) — so nothing new has to be stored, and every
 * instance of a hosted relay derives the same pair. Changing the secret changes the pair: devices notice the new
 * key id at their next check-in and seal a fresh recovery copy to it, and a
 * copy sealed to the old pair can no longer be opened. Set the escrow secret
 * separately to rotate sign-in tokens without that.
 *
 * A recovery copy is an ECIES envelope: an ephemeral P-256 key, ECDH with this
 * key, HKDF-SHA256, AES-256-GCM, with the device's facility and id bound in as
 * associated data — so a copy presented as another facility's does not open.
 *
 * @module server/relay/escrow
 */

import { createDecipheriv, createECDH, createHash, hkdfSync, type ECDH } from 'node:crypto';

const INFO = 'nalammesh vault escrow v1';

export interface EscrowBlob {
    kid: string;
    epk: string;
    iv: string;
    ct: string;
    facilityId: string;
    deviceId: string;
    at?: string;
}

export interface EscrowKeys {
    /** Names the key pair: the first 16 hex digits of SHA-256 of the public key. */
    kid: string;
    /** The public key, uncompressed P-256 point, base64 — what devices seal to. */
    publicKey: string;
    /** Open a device's recovery copy. Throws on anything that does not open. */
    open(blob: EscrowBlob): Buffer;
}

function pairFrom(secret: string): ECDH {
    // HKDF output is a valid P-256 scalar but for about one value in 2^32; the
    // counter steps past one that is not.
    for (let i = 0; i < 16; i++) {
        const scalar = Buffer.from(hkdfSync('sha256', secret, 'nalammesh-vault-escrow', `${INFO} key ${i}`, 32));
        try {
            const ecdh = createECDH('prime256v1');
            ecdh.setPrivateKey(scalar);
            return ecdh;
        } catch {
            continue;
        }
    }
    throw new Error('Could not derive an escrow key from the secret');
}

const isB64 = (v: unknown, min: number, max: number): v is string =>
    typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9+/]+=*$/.test(v);

/** Is this a well-formed recovery copy? (Says nothing about whether it opens.) */
export function isEscrowBlob(v: unknown): v is EscrowBlob {
    const b = v as Partial<EscrowBlob> | null;
    return Boolean(b)
        && typeof b!.kid === 'string' && /^[0-9a-f]{16}$/.test(b!.kid)
        && isB64(b!.epk, 80, 100)
        && isB64(b!.iv, 16, 16)
        && isB64(b!.ct, 40, 80)
        && typeof b!.facilityId === 'string' && b!.facilityId.length > 0 && b!.facilityId.length <= 100
        && typeof b!.deviceId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b!.deviceId);
}

export function createEscrowKeys(secret: string): EscrowKeys {
    const ecdh = pairFrom(secret);
    const publicRaw = ecdh.getPublicKey();
    const kid = createHash('sha256').update(publicRaw).digest('hex').slice(0, 16);
    return {
        kid,
        publicKey: publicRaw.toString('base64'),
        open(blob: EscrowBlob): Buffer {
            const epk = Buffer.from(blob.epk, 'base64');
            const shared = ecdh.computeSecret(epk);
            const key = Buffer.from(hkdfSync('sha256', shared, epk, INFO, 32));
            const sealed = Buffer.from(blob.ct, 'base64');
            if (sealed.length < 17) throw new Error('recovery copy too short');
            const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
            decipher.setAAD(Buffer.from(`${blob.facilityId}|${blob.deviceId}`, 'utf8'));
            decipher.setAuthTag(sealed.subarray(sealed.length - 16));
            const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
            if (plain.length !== 32) throw new Error('recovery copy does not hold a 256-bit key');
            return plain;
        },
    };
}
