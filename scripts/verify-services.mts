/**
 * Patient-services regression check — `npm run verify:services`
 *
 * The awareness screen shows a patient the NEXT clinic/camp date and what care is free.
 * A wrong date sends someone to a shut clinic; an over-claimed entitlement misleads about
 * cost. Each property below is pinned:
 *
 *   1. NEXT DATE     nextOccurrence must never return a date in the past, must land on the
 *                    requested weekday, and must treat today-is-the-day as today (not +7).
 *                    This is the exact class of bug that made the follow-up screen show a
 *                    stale "due in 2 days" beside a date already gone.
 *   2. NO OVER-CLAIM free-medicine counts come from real stock: in-stock never exceeds total,
 *                    and totals never exceed the facility's essential-medicine records.
 *   3. ENTITLEMENTS  PMJAY admission cover is shown only from CHC upward (where inpatient
 *                    care exists), never at SC/PHC where it would mislead.
 *   4. HEALTH DAYS   the home page's calendar lists the next days in order, none of them
 *                    over, with the antenatal check-up on the 9th in every month.
 *
 * Uses tsx (already a devDependency); dynamic import because lib/ is CJS here.
 */
const { nextOccurrence, getEntitlements, freeEssentialMedicinesAt, TIER_SERVICE_SCHEDULE } =
    await import('../lib/data/patientServices');
const { SEED_MEDICINES, FACILITY_NETWORK } = await import('../lib/data/facilities');
const { HEALTH_DAYS, comingHealthDays } = await import('../lib/data/healthDays');

let failures = 0;
function check(label: string, cond: boolean, detail = ''): void {
    if (cond) { console.log(` PASS ${label}`); }
    else { failures += 1; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// ---------------------------------------------------------------------------
console.log('\n1. NEXT CLINIC DATE');
// ---------------------------------------------------------------------------
// Exhaustive over every weekday and every possible "today" weekday.
let allValid = true, todayCounts = true, correctWeekday = true;
for (let base = 0; base < 7; base++) {
    // A fixed reference date, then shift so its getDay() == base.
    const ref = new Date(2026, 8, 8); // 8 Sep 2026 (a Tuesday)
    ref.setDate(ref.getDate() + ((base - ref.getDay() + 7) % 7));
    const today = midnight(ref);
    for (let wd = 0; wd < 7; wd++) {
        const next = nextOccurrence(wd, today);
        if (next.getTime() < today.getTime()) allValid = false;
        if (next.getDay() !== wd) correctWeekday = false;
        if (wd === base && next.getTime() !== today.getTime()) todayCounts = false;
    }
}
check('next date is never in the past (all weekday combinations)', allValid);
check('next date always lands on the requested weekday', correctWeekday);
check('today counts as today when today is the clinic day', todayCounts);
check('a Wednesday ANC from a Monday resolves to +2 days', (() => {
    const monday = new Date(2026, 8, 7); // 7 Sep 2026 is a Monday
    const next = nextOccurrence(3, monday); // 3 = Wednesday
    return next.getDate() === 9 && next.getDay() === 3;
})());

// ---------------------------------------------------------------------------
console.log('\n2. FREE-MEDICINE COUNTS — NO OVER-CLAIM');
// ---------------------------------------------------------------------------
for (const f of FACILITY_NETWORK) {
    const s = freeEssentialMedicinesAt(f.id, SEED_MEDICINES);
    const essentialHere = SEED_MEDICINES.filter(m => m.facilityId === f.id && m.isEssentialIPHS).length;
    check(`${f.id}: in-stock (${s.inStock}) <= total (${s.total}) <= essential records (${essentialHere})`,
        s.inStock <= s.total && s.total === essentialHere && s.names.length === s.inStock);
}

// ---------------------------------------------------------------------------
console.log('\n3. ENTITLEMENTS BY TIER');
// ---------------------------------------------------------------------------
const mentionsPmjay = (tier: 'SC'|'PHC'|'CHC'|'SDH'|'DH') =>
    getEntitlements(tier).lines.some(l => l.en.includes('PMJAY'));
check('SC does not show PMJAY admission cover', !mentionsPmjay('SC'));
check('PHC does not show PMJAY admission cover', !mentionsPmjay('PHC'));
check('CHC shows PMJAY admission cover', mentionsPmjay('CHC'));
check('DH shows PMJAY admission cover', mentionsPmjay('DH'));
check('every tier states free OPD + free essential meds', (['SC','PHC','CHC','SDH','DH'] as const).every(t => {
    const e = getEntitlements(t);
    return e.freeAtPublicFacility && e.lines.length >= 4;
}));
check('every tier has at least one scheduled clinic/camp', (['SC','PHC','CHC','SDH','DH'] as const).every(
    t => TIER_SERVICE_SCHEDULE[t].length >= 1));

// ---------------------------------------------------------------------------
console.log('\n4. HEALTH DAYS');
// ---------------------------------------------------------------------------
check('every day is a real date, in three languages', HEALTH_DAYS.every(({ month, day, until = day, name, note }) => {
    const real = (d: number) => new Date(2027, month - 1, d).getMonth() === month - 1;
    return real(day) && real(until) && until >= day && [name, ...(note ? [note] : [])].every(text => text.en && text.hi && text.mr);
}));
// Every day of two years, so the turn of the year and a leap day are among them.
let noneOver = true, inOrder = true, fullList = true, ninthListed = true;
for (let from = new Date(2027, 0, 1, 15, 30); from < new Date(2029, 0, 1); from.setDate(from.getDate() + 1)) {
    const today = midnight(from);
    const coming = comingHealthDays(5, from);
    if (coming.length !== 5) fullList = false;
    if (coming.some(d => d.ends < today)) noneOver = false;
    if (coming.some((d, i) => i > 0 && d.starts < coming[i - 1].starts)) inOrder = false;
    const all = comingHealthDays(HEALTH_DAYS.length + 1, from);
    const ninth = all.find(d => d.name.en.includes('PMSMA'));
    if (!ninth || ninth.starts.getDate() !== 9 || ninth.starts < today || (ninth.starts.getTime() - today.getTime()) / 86_400_000 > 31) ninthListed = false;
}
check('five are always listed', fullList);
check('none of them is over', noneOver);
check('they are in order of date', inOrder);
check('the free antenatal check-up is on the next 9th, at most a month away', ninthListed);
const names = (y: number, m: number, d: number) => comingHealthDays(5, new Date(y, m - 1, d, 9)).map(day => day.name.en);
check('a day is still listed on the day itself', names(2027, 2, 10)[0] === 'National Deworming Day');
check('and is gone the day after', names(2027, 2, 11)[0] !== 'National Deworming Day');
check('a week is listed until its last day', names(2027, 4, 30).includes('World Immunization Week') && !names(2027, 5, 1).includes('World Immunization Week'));
check('after the last day of the year comes January', names(2026, 12, 22)[0].includes('PMSMA') && names(2026, 12, 22)[1] === 'Anti-Leprosy Day');

// ---------------------------------------------------------------------------
console.log(failures === 0 ? '\nAll patient-service checks passed.\n' : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);
