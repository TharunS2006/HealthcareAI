import type { Metadata, Viewport } from "next";
// Fonts ship inside the app (npm @fontsource, OFL): text renders the same offline
// and in the APK, no browser calls Google, and the build needs no network.
import "@fontsource/noto-sans/400.css";
import "@fontsource/noto-sans/500.css";
import "@fontsource/noto-sans/600.css";
import "@fontsource/noto-sans/700.css";
import "@fontsource/noto-sans/800.css";
import "@fontsource/noto-sans-devanagari/400.css";
import "@fontsource/noto-sans-devanagari/500.css";
import "@fontsource/noto-sans-devanagari/600.css";
import "@fontsource/noto-sans-devanagari/700.css";
import "@fontsource/noto-sans-devanagari/800.css";
import "./globals.css";
import { PRODUCTION } from "@/lib/config/mode";
import GovPortalHeader from "@/components/gov/GovPortalHeader";
import GovPortalFooter from "@/components/gov/GovPortalFooter";
import OfflineBanner from "@/components/gov/OfflineBanner";
import UnsentWarning from "@/components/shared/UnsentWarning";
import SocketInit from "@/components/shared/SocketInit";
import PWAInstall from "@/components/shared/PWAInstall";
import ChatAssistant from "@/components/shared/ChatAssistant";
import RouteGuard from "@/components/auth/RouteGuard";
import NetworkSignIn from "@/components/auth/NetworkSignIn";
import SessionLock from "@/components/auth/SessionLock";
import ReferralRuntime from "@/components/referrals/ReferralRuntime";
import NativeDeepLink from "@/components/shared/NativeDeepLink";
import NativeApp from "@/components/shared/NativeApp";
import EvaluationBanner from "@/components/gov/EvaluationBanner";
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
    themeColor: "#1F3A6E",
};

export const metadata: Metadata = {
    // Only a build the department deploys may carry its name in the title.
    title: PRODUCTION
        ? "NalamMesh — National Rural Public Healthcare Platform | Government of Maharashtra"
        : "NalamMesh — Rural Public Healthcare Platform (prototype, SIH 2026)",
    description: PRODUCTION
        ? "National Rural Public Healthcare Access, Continuity & Quality Platform. Department of Public Health, Government of Maharashtra & National Health Mission (NHM)."
        : "Prototype rural public healthcare platform built for Smart India Hackathon 2026 (PS 26133). Not an official Government of Maharashtra website.",
    manifest: "/manifest.json",
    // Declared, so browsers use it instead of asking for a /favicon.ico that does not exist.
    icons: { icon: "/icon-192.png", apple: "/icon-192.png" },
    keywords: [
        "NalamMesh", "National Health Mission", "Government of Maharashtra",
        "सार्वजनिक आरोग्य विभाग", "ABDM", "FHIR R4", "OPD Triage",
        "Ahilyanagar", "eSanjeevani", "108 Ambulance", "Public Healthcare",
    ],
};

export default function RootLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <html lang="en" className="h-full">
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
            <body className="font-sans antialiased bg-[#F4F6FA] text-[#0F172A] min-h-screen flex flex-col">
                {/* Skip to Content — Mandatory Accessibility Requirement */}
                <a href="#main-content" className="skip-to-content">
                    मुख्य मजकुराकडे जा (Skip to main content)
                </a>

                {/* Portal header, laid out to GIGW 3.0 */}
                <NativeDeepLink />
                <NativeApp />
                {SMOKE_PROBE_URL && <SmokeProbe />}
                <GovPortalHeader />
                <EvaluationBanner />
                <NetworkSignIn />

                {/* Offline Connectivity Notification Strip */}
                <OfflineBanner />
                {/* Records on this device only for too long (lib/sync/unsentWarning.ts) */}
                <UnsentWarning />

                {/* Main Content Area */}
                <ErrorBoundary>
                    <SocketInit />
                    {/* Referral transport, escalation clock, delivery receipts and
                        notification toasts — background only. */}
                    <ReferralRuntime />
                    <div id="main-content" className="flex-1 pb-20">
                        {/* Every page passes this gate; the rules are in lib/auth/permissions.ts. */}
                        <RouteGuard>{children}</RouteGuard>
                    </div>
                    {/* Registers the service worker (offline app shell) + install prompt */}
                    <PWAInstall />
                    {/* Assistant, open to staff and public alike — offline first, cloud
                        only as fallback. It occupies the screen corner that used to hold
                        the Emergency SOS launcher, so it carries the 108/102 numbers and
                        links /emergency itself; the dispatch screen is still in the nav. */}
                    <ChatAssistant />
                </ErrorBoundary>

                {/* Portal footer */}
                <GovPortalFooter />

                {/* Covers a signed-in session left unused (lib/auth/idleLock.ts). A
                    direct child of <body>, outside the error boundary, so a crash
                    elsewhere cannot leave a patient screen uncovered. */}
                <SessionLock />

                {/* Toast Notification Provider, kept clear of the status bar and a notch */}
                <Toaster
                    position="top-right"
                    containerStyle={{
                        top: 'calc(16px + var(--sat))',
                        right: 'calc(16px + var(--sar))',
                        bottom: 'calc(16px + var(--sab))',
                        left: 'calc(16px + var(--sal))',
                    }}
                    toastOptions={{
                        duration: 4000,
                        style: {
                            borderRadius: '4px',
                            fontSize: '0.8125rem',
                            border: '1px solid #CBD5E1',
                        },
                    }}
                />

                {/* Behind the status bar (and Android's navigation bar) in the apps:
                    a navy strip, so the light system icons stay readable over any
                    page. Zero size in a browser (app/globals.css). */}
                <div className="system-bar-backdrop system-bar-backdrop--top" aria-hidden="true" />
                <div className="system-bar-backdrop system-bar-backdrop--bottom" aria-hidden="true" />
                <div className="system-bar-backdrop system-bar-backdrop--left" aria-hidden="true" />
                <div className="system-bar-backdrop system-bar-backdrop--right" aria-hidden="true" />
            </body>
        </html>
    );
}
