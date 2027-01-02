/**
 * Where a press takes a patient off a list, the next patient moves up under the
 * finger; where it finishes a step, the next step's button takes its place. A
 * double tap must do the first thing only.
 */
const WAITING = 'section[aria-labelledby=waiting]';

export default async function ({ signIn, go, check }) {
    const page = await signIn('Medical Officer');
    const waiting = () => page.locator(`${WAITING} th[scope=row]`).allInnerTexts();
    /** Two presses at one point, as fast as a finger does it, then long enough for a second save to show. */
    const doubleTap = async (on, button) => {
        await button.scrollIntoViewIfNeeded();
        const box = await button.boundingBox();
        await on.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2, { delay: 120 });
        await on.waitForTimeout(700);
    };

    await go(page, '/queue');
    await page.locator(`${WAITING} tbody tr`).first().waitFor();
    const all = await waiting();
    await doubleTap(page, page.getByRole('button', { name: /^Absent/ }).filter({ visible: true }).first());
    const present = await waiting();
    check(present.join() === all.slice(1).join(), 'a double tap on "Absent" marks one patient absent', { all, present });

    await page.waitForTimeout(500);
    const call = page.getByRole('button', { name: /^Call next token/ });
    const next = (await call.innerText()).split(': ')[1];
    await doubleTap(page, call);
    const after = await waiting();
    check(after.join() === present.filter(t => t !== next).join(), 'a double tap on "Call next token" calls one patient', { present, after });

    await page.waitForTimeout(500);
    await call.click();
    await page.waitForTimeout(500);
    check((await waiting()).length === after.length - 1, 'a second later the button calls the next one');

    await go(page, '/diagnostics');
    await page.getByRole('button', { name: 'New test request' }).click();
    const form = page.getByRole('dialog');
    for (const field of await form.locator('select').all()) await field.selectOption({ index: Math.min(1, await field.locator('option').count() - 1) });
    await form.locator('.btn-primary').click();
    const sample = page.getByRole('button', { name: 'Sample collected' });
    await sample.waitFor();
    await doubleTap(page, sample);
    check(await page.getByRole('button', { name: 'Received in laboratory' }).count() === 1, 'a double tap on "Sample collected" does not also record it as received in the laboratory');

    const hospital = await signIn('Hospital Admin');
    await go(hospital, '/referrals?id=ref-seed-01');
    const arrival = hospital.getByRole('button', { name: 'Record arrival', exact: true });
    await arrival.waitFor();
    await doubleTap(hospital, arrival);
    const steps = (await hospital.locator('[role=status]').allInnerTexts()).filter(t => /Arrival recorded|Admitted/.test(t));
    check(steps.length === 1, 'a double tap on "Record arrival" does not also admit the patient', steps);

    const nurse = await signIn('ANM / Nurse');
    await go(nurse, '/followup');
    const visits = nurse.getByRole('button', { name: 'Record visit' });
    await visits.first().waitFor();
    await doubleTap(nurse, visits.first());
    const said = (await nurse.locator('[role=status]').allInnerTexts()).filter(t => /Visit recorded/.test(t));
    check(said.length === 1, 'a double tap on "Record visit" records one visit', said);
}
