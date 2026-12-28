import type { Metadata, Viewport } from "next";
// Noto Sans, for Latin and Devanagari alike: the typeface the Government of
// India's Digital Brand Identity Manual sets for its websites. It ships inside
// the app (npm @fontsource, OFL): text renders the same offline and in the APK,
// no browser calls Google, and the build needs no network.
import "@fontsource/noto-sans/latin-400.css";
import "@fontsource/noto-sans/latin-500.css";
import "@fontsource/noto-sans/latin-600.css";
import "@fontsource/noto-sans/latin-700.css";
import "@fontsource/noto-sans-devanagari/devanagari-400.css";
import "@fontsource/noto-sans-devanagari/devanagari-500.css";
import "@fontsource/noto-sans-devanagari/devanagari-600.css";
import "@fontsource/noto-sans-devanagari/devanagari-700.css";
import "./globals.css";
import { PRODUCTION } from "@/lib/config/mode";
import { authorityAttribution, DEPLOYMENT, hasDistrict } from "@/lib/config/deployment";
import Header from "@/components/shell/Header";
import Footer from "@/components/shell/Footer";
import AppFrame from "@/components/shell/AppFrame";
import OfflineBanner from "@/components/shell/OfflineBanner";
import UnsentWarning from "@/components/shared/UnsentWarning";
import SocketInit from "@/components/shared/SocketInit";
import PWAInstall from "@/components/shared/PWAInstall";
import ChatAssistant from "@/components/shared/ChatAssistant";
import { REFERRALS_ONLY } from "@/lib/config/scope";
import RouteGuard from "@/components/auth/RouteGuard";
import NetworkSignIn from "@/components/auth/NetworkSignIn";
import SessionLock from "@/components/auth/SessionLock";
import ReferralRuntime from "@/components/referrals/ReferralRuntime";
import NativeDeepLink from "@/components/shared/NativeDeepLink";
import NativeApp from "@/components/shared/NativeApp";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";
import { Toaster } from 'react-hot-toast';
import { contentSecurityPolicy } from "@/lib/security/csp";
import { OPEN_AT_SCRIPT } from "@/lib/native/openAt";
import { PROBE_HEAD_SCRIPT, SMOKE_PROBE_URL } from "@/lib/native/smokeProbe";
import SmokeProbe from "@/components/shared/SmokeProbe";

export const viewport: Viewport = {
    width: "device-width",
    initialScale: 1,
    maximumScale: 5,
    // The page runs under the status bar, a notch and the home indicator, and
    // pads itself by the safe areas (app/globals.css): the Android and iOS apps
    // draw edge to edge, and so does Safari in landscape.
    viewportFit: "cover",
    themeColor: "#11223F",
};

const WHAT = REFERRALS_ONLY
    ? 'Referral of patients between rural health facilities, and what became of them, for health staff, with or without a network. Directory of government health facilities.'
    : 'Directory of government health facilities, services and clinic days. OPD registration, triage, referral and follow-up for health staff, with or without a network.';

export const metadata: Metadata = {
    // Only a build the department deploys may carry its name in the title.
    title: PRODUCTION
        ? `NalamMesh, ${authorityAttribution('en')}`
        : `NalamMesh: rural health services portal${hasDistrict() ? `, ${DEPLOYMENT.district.en} district` : ''} (prototype)`,
    description: PRODUCTION
        ? `${WHAT} ${authorityAttribution('en')}.`
        : `${WHAT} A prototype, not an official ${DEPLOYMENT.government.en} website.`,
    manifest: "/manifest.json",
    // Declared, so browsers use it instead of asking for a /favicon.ico that does not exist.
    icons: { icon: "/icon-192.png", apple: "/icon-192.png" },
    keywords: [
        "NalamMesh", DEPLOYMENT.programme.en, DEPLOYMENT.government.en,
        DEPLOYMENT.authority.mr, "ABDM", "FHIR R4", "OPD Triage",
        DEPLOYMENT.district.en, "eSanjeevani", "108 Ambulance", "Public Healthcare",
    ].filter(Boolean),
};

export default function RootLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <html lang="en">
            <head>
                {/* Production only: the dev server's hot reload needs eval, which the policy forbids. */}
                {process.env.NODE_ENV === "production" && (
                    <meta httpEquiv="Content-Security-Policy" content={contentSecurityPolicy(process.env)} />
                )}
                {/* In the apps only: a page opened at a deep address gets the home
                    screen's HTML, so this moves the address to "/" and NativeDeepLink
                    opens the screen. Next reads the address only once the data at the
                    end of <body> arrives, after this has run (lib/native/openAt.ts). */}
                <script dangerouslySetInnerHTML={{ __html: OPEN_AT_SCRIPT }} />
                {/* CI builds of the apps only (lib/native/smokeProbe.ts). */}
                {SMOKE_PROBE_URL && <script dangerouslySetInnerHTML={{ __html: PROBE_HEAD_SCRIPT }} />}
            </head>
            <body className="flex min-h-[100dvh] flex-col font-sans antialiased">
                {/* First thing the Tab key reaches (GIGW, WCAG 2.4.1). */}
                <a href="#main-content" className="skip-to-content">
                    <span lang="mr">मुख्य मजकुराकडे जा</span> <span lang="en">(Skip to main content)</span>
                </a>

                <NativeDeepLink />
                <NativeApp />
                {SMOKE_PROBE_URL && <SmokeProbe />}
                <Header />
                {/* Asks for the PIN once the referral network can be reached again. */}
                <NetworkSignIn />
                <OfflineBanner />
                {/* Records on this device only for too long (lib/sync/unsentWarning.ts) */}
                <UnsentWarning />

                <ErrorBoundary>
                    <SocketInit />
                    {/* Referral transport, escalation clock, delivery receipts and
                        notification toasts: background only. */}
                    <ReferralRuntime />
                    <AppFrame>
                        {/* Every page passes this gate; the rules are in lib/auth/permissions.ts. */}
                        <RouteGuard>{children}</RouteGuard>
                    </AppFrame>
                    {/* Registers the service worker (offline app shell) and offers to install. */}
                    <PWAInstall />
                    {/* Opened from the header or the menu; open to staff and public alike. */}
                    {!REFERRALS_ONLY && <ChatAssistant />}
                </ErrorBoundary>

                <Footer />

                {/* Covers a signed-in session left unused (lib/auth/idleLock.ts). A
                    direct child of <body>, outside the error boundary, so a crash
                    elsewhere cannot leave a patient screen uncovered. */}
                <SessionLock />

                {/* Messages, below the whole header (--toast-top in app/globals.css). */}
                <Toaster
                    position="top-right"
                    containerStyle={{
                        top: 'var(--toast-top)',
                        right: 'calc(16px + var(--sar))',
                        bottom: 'calc(16px + var(--sab))',
                        left: 'calc(16px + var(--sal))',
                    }}
                    toastOptions={{
                        duration: 4000,
                        style: {
                            maxWidth: '26rem',
                            borderRadius: '2px',
                            border: '1px solid rgb(var(--c-line-strong))',
                            background: 'rgb(var(--c-page))',
                            color: 'rgb(var(--c-ink))',
                            fontSize: '0.875rem',
                            lineHeight: '1.3125rem',
                            boxShadow: '0 4px 16px rgb(0 0 0 / 0.14)',
                        },
                        success: { iconTheme: { primary: 'rgb(var(--c-green))', secondary: 'rgb(var(--c-page))' } },
                        error: { iconTheme: { primary: 'rgb(var(--c-red))', secondary: 'rgb(var(--c-page))' } },
                    }}
                />

                {/* Behind the status bar (and Android's navigation bar) in the apps:
                    a strip of the header's navy, so the light system icons stay
                    readable over any page. Zero size in a browser (app/globals.css). */}
                <div className="system-bar-backdrop system-bar-backdrop--top" aria-hidden="true" />
                <div className="system-bar-backdrop system-bar-backdrop--bottom" aria-hidden="true" />
                <div className="system-bar-backdrop system-bar-backdrop--left" aria-hidden="true" />
                <div className="system-bar-backdrop system-bar-backdrop--right" aria-hidden="true" />
            </body>
        </html>
    );
}
