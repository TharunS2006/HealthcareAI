/**
 * Make the relay's token signing key pair — `npm run auth:keygen [-- <file>]`
 *
 * Writes an Ed25519 private key (PEM, readable by its owner only) and prints
 * the public key. The relay signs session tokens with the private key
 * (NALAMMESH_AUTH_PRIVATE_KEY_FILE, or the PEM itself in
 * NALAMMESH_AUTH_PRIVATE_KEY on a hosted relay); the district service is given
 * only the public key (NALAMMESH_AUTH_PUBLIC_KEY or _FILE), so it can check a
 * token and cannot make one. Never overwrites an existing key: replacing it
 * signs every member of staff out.
 */

import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const target = resolve(process.argv[2] ?? 'nalammesh-auth-private.pem');
if (existsSync(target)) {
    console.error(`${target} already exists — not overwritten. Name another file, or move the old key away first.`);
    process.exit(1);
}
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
writeFileSync(`${target}.pub`, publicPem, { flag: 'wx' });

console.log(`Private key: ${target}  (keep on the relay only; never commit it)`);
console.log(`Public key:  ${target}.pub\n`);
console.log('Relay:             NALAMMESH_AUTH_PRIVATE_KEY_FILE=' + target);
console.log('District service:  NALAMMESH_AUTH_PUBLIC_KEY_FILE=' + target + '.pub');
console.log('\nOr inline (hosted), with \\n for line breaks:');
console.log('NALAMMESH_AUTH_PUBLIC_KEY=' + JSON.stringify(publicPem.trim()).slice(1, -1));
