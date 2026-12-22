/**
 * Write the iOS app's plain-HTTP allow-list for this build — run before
 * `npx cap sync ios` (`npm run ios:network-config`). The iOS twin of
 * scripts/android-network-config.mts.
 *
 * App Transport Security refuses plain HTTP unless the host is exempt.
 * NSAllowsLocalNetworking in ios/App/App/Info.plist exempts .local and
 * single-label host names. IP addresses were exempt by default up to iOS 16;
 * from iOS 17 Apple asks for each address to be listed, and a dotted host
 * name (relay.phc.example) always needed an entry. So this lists exactly the
 * plain-HTTP hosts baked into the build (NEXT_PUBLIC_MESH_URL,
 * NEXT_PUBLIC_REPORTING_URL), as Android's allow-list does. Every other host
 * still needs HTTPS.
 *
 * Rewrites the NSAppTransportSecurity dictionary of Info.plist in place, so
 * running it twice, or for another deployment, leaves only that build's hosts.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { requirePinnedEscrowKey } from './vault-escrow-pin.mjs';

requirePinnedEscrowKey('iOS');

const PLIST = new URL('../ios/App/App/Info.plist', import.meta.url);

const isIpAddress = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');

/** True when NSAllowsLocalNetworking already lets this host use plain HTTP. */
const coveredByLocalNetworking = (host: string) => !isIpAddress(host) && (!host.includes('.') || host.endsWith('.local'));

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const exceptions = new Set<string>();
const notes: string[] = [];
for (const name of ['NEXT_PUBLIC_MESH_URL', 'NEXT_PUBLIC_REPORTING_URL'] as const) {
    const value = process.env[name]?.trim();
    if (!value) continue;
    const url = new URL(value);
    // An IPv6 host comes in brackets ([fd00::5]); ATS wants the bare address.
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (url.protocol !== 'http:') notes.push(`${name} (${url.protocol} needs no exception)`);
    else if (coveredByLocalNetworking(host)) notes.push(`${name} (${host} is a local network name)`);
    else exceptions.add(host);
}

const exceptionDomains = exceptions.size === 0 ? '' : `
\t\t<key>NSExceptionDomains</key>
\t\t<dict>
${[...exceptions].map(host => `\t\t\t<key>${xml(host)}</key>
\t\t\t<dict>
\t\t\t\t<key>NSExceptionAllowsInsecureHTTPLoads</key>
\t\t\t\t<true/>
\t\t\t</dict>`).join('\n')}
\t\t</dict>`;

const block = `\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<true/>${exceptionDomains}
\t</dict>
`;

// The dictionary runs from its key to the first </dict> at its own depth (one
// tab): the dictionaries inside it are indented further. Xcode keeps tabs
// when it saves the file.
const ats = /^\t<key>NSAppTransportSecurity<\/key>\n\t<dict>\n[\s\S]*?^\t<\/dict>\n/m;
const plist = readFileSync(PLIST, 'utf8');
if (!ats.test(plist)) {
    console.error('ios/App/App/Info.plist: no NSAppTransportSecurity dictionary in the expected layout; add the exceptions by hand.');
    process.exit(1);
}
writeFileSync(PLIST, plist.replace(ats, block));
console.log(`Plain HTTP allowed to .local and single-label hosts${exceptions.size ? `, and ${[...exceptions].join(', ')}` : ''}${notes.length ? `; ${notes.join('; ')}` : ''}`);
