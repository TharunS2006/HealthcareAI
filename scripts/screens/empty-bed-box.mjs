/** A bed box cleared by mistake must not be saved as 0: referring centres would read free beds that do not exist. */
export default async function ({ signIn, go, check }) {
    const page = await signIn('Hospital Admin');
    await go(page, '/facility-resources');
    const general = page.getByRole('row', { name: /^General/ }).first();
    const occupied = general.getByRole('textbox', { name: /occupied beds/ });
    await occupied.waitFor();
    const free = async () => Number(await general.getByRole('cell').last().innerText());
    const [taken, freeBefore] = [Number(await occupied.inputValue()), await free()];
    const save = page.getByRole('button', { name: 'Save bed position' });
    const saidNow = async () => {
        await page.waitForTimeout(500);
        return (await page.getByRole('status').allInnerTexts()).filter(Boolean).join(' / ');
    };

    await occupied.fill('');
    await save.click();
    const said = await saidNow();
    check(/Occupied beds must be a whole number/.test(said), 'an empty box is not saved, and the message says what is missing', said);
    check(await free() === freeBefore, 'the free beds stay as they were', `${freeBefore} became ${await free()}`);

    await occupied.fill(String(taken - 1));
    await save.click();
    await saidNow();
    check(await free() === freeBefore + 1, 'a number is still saved', await free());
}
