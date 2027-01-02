/**
 * One page that fails must stay one page: the others open, Help opens, and an
 * emergency that arrives meanwhile is still announced.
 */
export default async function ({ signIn, go, check }) {
    const page = await signIn('Medical Officer');
    // Two bookings with no date, which the appointments page cannot sort.
    await page.evaluate(() => new Promise((done, fail) => {
        const open = indexedDB.open('nalammesh-rural-db');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction('appointments', 'readwrite');
            for (const id of ['broken-1', 'broken-2']) tx.objectStore('appointments').put({ id, patientId: 'x', patientName: 'Broken row', facilityId: 'phc-bhamragad', facilityName: 'x', department: 'General OPD', slot: '09:00', status: 'CONFIRMED' });
            tx.oncomplete = () => { open.result.close(); done(); };
        };
    }));
    page.removeAllListeners('pageerror'); // this page is meant to fail
    await go(page, '/appointments');
    const stopped = page.getByRole('heading', { name: 'Page not available' });
    await stopped.waitFor();

    // As the relay or another tab hands it over (lib/referrals/transport.ts).
    await page.evaluate(() => {
        const user = Object.values(sessionStorage).map(v => { try { return JSON.parse(v).state?.session; } catch { return null; } }).find(Boolean);
        const at = new Date().toISOString();
        const sender = { userId: 'u-test', name: 'Test Nurse', role: 'ANM', facilityId: 'sc-kothi', facilityName: 'SC Kothi' };
        new BroadcastChannel('nalammesh-sync').postMessage({
            kind: 'referral',
            referral: {
                id: 'ref-test', patientId: 'p-test', patientName: 'Test Patient', patientAge: 30, patientGender: 'F', priority: 'EMERGENCY', status: 'SENT', reason: 'Test',
                fromFacilityId: 'sc-kothi', fromFacilityName: 'SC Kothi', toFacilityId: user.facilityId, toFacilityName: user.facilityName,
                referredAt: at, updatedAt: at, comments: [], timeline: [{ id: 'ev-test', action: 'SEND', at, actor: sender }],
            },
            notifications: [{ id: 'n-test', recipient_user_id: user.userId, facility_id: user.facilityId, referral_id: 'ref-test', type: 'NEW_REFERRAL', message: 'Test Patient, emergency', is_read: false, created_at: at, priority: 'EMERGENCY' }],
        });
    });
    const announced = await page.getByRole('status').filter({ hasText: 'Test Patient' }).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
    check(announced, 'an emergency that arrives while the broken page is open is announced');

    await page.getByRole('button', { name: 'Help' }).first().click();
    const help = page.getByRole('dialog', { name: 'Help' });
    check(await help.waitFor({ timeout: 3000 }).then(() => true, () => false), 'Help opens');
    await page.keyboard.press('Escape');

    await page.getByRole('link', { name: 'My work' }).first().click();
    await page.waitForURL(url => url.pathname !== '/appointments');
    await page.waitForTimeout(500);
    check(await stopped.count() === 0, 'the next page opens, without reloading the app', await page.locator('h1').allInnerTexts());
}
