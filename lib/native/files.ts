/**
 * Saving a file the user asked for: a stock requisition, the pilot export, a
 * patient's FHIR bundle.
 *
 * In a browser the file downloads, as before. The Android and iOS apps have no
 * downloads folder a page can write to (a download link there does nothing at
 * all), so the app writes the file to its own cache and opens the system share
 * sheet, where the user chooses Files, Drive, a printer or another app. Exports
 * live only in cache/exports/ — the single folder the Android FileProvider
 * exposes (android/app/src/main/res/xml/file_paths.xml) — and each new export,
 * and every start of the app (components/shared/NativeApp.tsx), empties it. So
 * a shared record stays in the app's private cache only until the next export
 * or the next start; it is not deleted the moment the share sheet closes,
 * because the app it was shared to may still be reading it.
 */

import { isNativeApp } from '@/lib/native/platform';

const EXPORTS = 'exports';

/** What happened: the browser downloaded it, the user shared it, or closed the share sheet. */
export type SaveOutcome = 'downloaded' | 'shared' | 'cancelled';

/** A name safe on every file system and in a content:// URI. */
export function safeFileName(name: string): string {
    const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '');
    return cleaned || 'export';
}

export async function saveTextFile(filename: string, text: string, mimeType: string): Promise<SaveOutcome> {
    if (!isNativeApp()) {
        const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Revoked after the browser has taken the file, not before.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return 'downloaded';
    }

    const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
    ]);
    await clearExports();
    const { uri } = await Filesystem.writeFile({
        path: `${EXPORTS}/${safeFileName(filename)}`,
        data: text,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
        recursive: true,
    });
    try {
        await Share.share({ title: filename, dialogTitle: filename, files: [uri] });
        return 'shared';
    } catch (error) {
        if (error instanceof Error && /cancel/i.test(error.message)) return 'cancelled';
        throw error;
    }
}

/** Remove every earlier export from the app's cache. Never throws. */
export async function clearExports(): Promise<void> {
    if (!isNativeApp()) return;
    try {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        await Filesystem.rmdir({ path: EXPORTS, directory: Directory.Cache, recursive: true });
    } catch {
        // Nothing exported yet: no folder to remove.
    }
}
