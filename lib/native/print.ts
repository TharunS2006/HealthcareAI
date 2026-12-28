/**
 * Printing a self-contained HTML document (the patient wristband).
 *
 * A browser prints it from a window of its own. The Android and iOS web views
 * ignore window.print() and cannot open that window, so the apps hand the
 * document to their own NalamPrint plugin (android/app/src/main/java/com/
 * nalammesh/app/PrintPlugin.java, ios/App/App/PrintPlugin.swift), which lays it
 * out with JavaScript off and opens the system print dialog — AirPrint or
 * Mopria printers, or a PDF. Android's print view also blocks network loads.
 *
 * The document must carry everything it shows (styles inline, images as inline
 * SVG or data URLs) and no script, and every value typed by a person must be
 * escaped by the caller. As a second line of defence, every printout carries a
 * Content Security Policy that lets it load nothing at all (PRINT_POLICY), so
 * a value that escaped escaping still could not fetch or run anything — in the
 * browser's print window and in both apps' print views.
 */

import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '@/lib/native/platform';

interface NalamPrintPlugin {
    printHtml(options: { html: string; jobName?: string }): Promise<{ completed?: boolean }>;
}

const NalamPrint = registerPlugin<NalamPrintPlugin>('NalamPrint');

/** Inline styles and data: images only: no request leaves a printout, and no script runs. */
export const PRINT_POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`;

/** Text a person typed, made safe to place in a printed document. */
export const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The document with PRINT_POLICY first in its <head>, before anything it could load. */
export function withPrintPolicy(html: string): string {
    const head = /<head\b[^>]*>/i.exec(html);
    if (!head) return `${PRINT_POLICY}${html}`;
    const at = head.index + head[0].length;
    return `${html.slice(0, at)}${PRINT_POLICY}${html.slice(at)}`;
}

/**
 * jobName shows in the system print queue and its notifications, which can be
 * read on a locked phone: never put a patient's name or id in it.
 */
export async function printHtmlDocument(markup: string, jobName: string): Promise<void> {
    const html = withPrintPolicy(markup);
    if (isNativeApp()) {
        await NalamPrint.printHtml({ html, jobName });
        return;
    }
    const printWindow = window.open('', '_blank', 'width=520,height=360');
    if (!printWindow) throw new Error('The browser blocked the print window');
    // No inline script: the page's Content Security Policy carries over to this
    // window, so printing is started from here.
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
}
