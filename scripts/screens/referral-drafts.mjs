/** Text typed for one patient, not saved yet, must not be waiting in the next patient's form. */
export default async function ({ signIn, go, check }) {
    const page = await signIn('Medical Officer');
    await go(page, '/referrals?id=ref-seed-05');
    const action = page.locator('section[aria-label="Action"]');
    const press = name => action.getByRole('button', { name, exact: true }).click();
    const choose = name => page.locator('main li button', { hasText: name }).first().click();
    const message = page.getByRole('textbox', { name: /message/i });

    await press('Reject');
    await action.getByRole('radio').last().check();
    await page.locator('#reject-detail-ref-seed-05').fill('Written about the first patient');
    await message.fill('A message about the first patient');

    await choose('Rukhmini Thorat');
    await press('Reject');
    const detail = await page.locator('#reject-detail-ref-seed-06').inputValue();
    check(detail === '', 'the next patient\'s rejection form starts empty', detail);
    check(!(await action.getByRole('radio').last().isChecked()), '…with the usual reason, not the one chosen for the patient before');
    const typed = await message.inputValue();
    check(typed === '', 'the next patient\'s message box starts empty', typed);
}
