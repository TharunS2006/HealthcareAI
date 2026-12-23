/**
 * Dates and times — `npm run verify:dates`
 *
 * The app writes its dates itself (lib/utils/time.ts). The words a browser has
 * for them differ by maker and version ("11 Sep" on an iPhone, "11 Sept" in
 * Chrome and in the Node that builds the pages), and a page built with one and
 * opened in the other does not hydrate: the iOS app test caught it on the
 * dates of the home page's notices. So the browser's words are taken away here
 * before the module loads, and everything must still be written.
 *
 *   1. MONTHS     each month, short and in full, in English, Hindi and Marathi
 *   2. WEEKDAYS   each weekday, alone and before its date
 *   3. TIMES      the clock at midnight, noon and between, with the part of the
 *                 day in Hindi and Marathi
 *   4. NO DATE    a missing or unreadable date writes nothing
 *   5. LAST UPDATED  the build's date, in full
 */

process.env.NEXT_PUBLIC_BUILD_DATE = '2026-09-11';

const refuse = (): never => { throw new Error('asked the browser for its own words'); };
Date.prototype.toLocaleString = refuse;
Date.prototype.toLocaleDateString = refuse;
Date.prototype.toLocaleTimeString = refuse;
Intl.DateTimeFormat = refuse as unknown as typeof Intl.DateTimeFormat;

const time = await import('../lib/utils/time');
const { lastUpdated } = await import('../lib/utils/built');

let failures = 0;
function check(label: string, write: () => string | string[], expected: string | string[]): void {
    let got: string;
    try { got = [write()].flat().join(' | '); } catch (error) { got = `(${(error as Error).message})`; }
    const want = [expected].flat().join(' | ');
    if (got === want) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}\n      got  ${got}\n      want ${want}`);
    }
}

const LANGUAGES = ['en', 'hi', 'mr'] as const;
const NAME = { en: 'English', hi: 'Hindi', mr: 'Marathi' };
const eleventh = (month: number) => new Date(2026, month, 11, 12);
const months = Array.from({ length: 12 }, (_, m) => m);

console.log('\n1. MONTHS');
const SHORT = {
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    hi: ['जन॰', 'फ़र॰', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुल॰', 'अग॰', 'सित॰', 'अक्टू॰', 'नव॰', 'दिस॰'],
    mr: ['जाने', 'फेब्रु', 'मार्च', 'एप्रि', 'मे', 'जून', 'जुलै', 'ऑग', 'सप्टें', 'ऑक्टो', 'नोव्हें', 'डिसें'],
};
const LONG = {
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
    mr: ['जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून', 'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर'],
};
for (const language of LANGUAGES) {
    check(`${NAME[language]}: the month alone, short`, () => months.map(m => time.monthShort(eleventh(m), language)), SHORT[language]);
    check(`${NAME[language]}: day and month, short`, () => months.map(m => time.shortDate(eleventh(m), language)), SHORT[language].map(m => `11 ${m}`));
    check(`${NAME[language]}: day and month, in full`, () => months.map(m => time.dayMonth(eleventh(m), language)), LONG[language].map(m => `11 ${m}`));
}
check('with the year', () => LANGUAGES.map(l => time.fullDate('2026-09-11T12:00', l)), ['11 Sep 2026', '11 सित॰ 2026', '11 सप्टें, 2026']);

console.log('\n2. WEEKDAYS');
const DAYS = {
    en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
    mr: ['रविवार', 'सोमवार', 'मंगळवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
};
for (const language of LANGUAGES) {
    // 1 March 2026 is a Sunday.
    check(`${NAME[language]}: Sunday to Saturday`, () => DAYS.en.map((_, i) => time.dayName(new Date(2026, 2, 1 + i, 12), language)), DAYS[language]);
}
check('before the date', () => LANGUAGES.map(l => time.weekday(new Date(2026, 11, 22, 12), l)), ['Tuesday, 22 December', 'मंगलवार, 22 दिसंबर', 'मंगळवार, 22 डिसेंबर']);

console.log('\n3. TIMES');
const at = (hour: number, minute: number) => new Date(2026, 11, 22, hour, minute);
const NB = '\u00A0';
const CLOCK: [number, number, string, string, string][] = [
    [0, 5, `12:05${NB}am`, `रात${NB}12:05`, `रात्री${NB}12:05`],
    [4, 30, `4:30${NB}am`, `सुबह${NB}4:30`, `पहाटे${NB}4:30`],
    [9, 0, `9:00${NB}am`, `सुबह${NB}9:00`, `सकाळी${NB}9:00`],
    [12, 0, `12:00${NB}pm`, `दोपहर${NB}12:00`, `दुपारी${NB}12:00`],
    [14, 5, `2:05${NB}pm`, `दोपहर${NB}2:05`, `दुपारी${NB}2:05`],
    [17, 45, `5:45${NB}pm`, `शाम${NB}5:45`, `संध्याकाळी${NB}5:45`],
    [23, 59, `11:59${NB}pm`, `रात${NB}11:59`, `रात्री${NB}11:59`],
];
for (const [hour, minute, ...want] of CLOCK) {
    check(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, () => LANGUAGES.map(l => time.clockTime(at(hour, minute), l)), want);
}
check('after the date', () => LANGUAGES.map(l => time.dateTime(at(14, 5), l)), [`22 Dec, 2:05${NB}pm`, `22 दिस॰, दोपहर${NB}2:05`, `22 डिसें, दुपारी${NB}2:05`]);

console.log('\n4. NO DATE');
for (const [label, moment] of [['undefined', undefined], ['null', null], ['an empty text', ''], ['not a date', 'soon']] as const) {
    check(label, () => LANGUAGES.flatMap(l => [
        time.fullDate(moment, l), time.shortDate(moment, l), time.dayMonth(moment, l), time.monthShort(moment, l),
        time.dayName(moment, l), time.weekday(moment, l), time.clockTime(moment, l), time.dateTime(moment, l),
    ]).join(''), '');
}

console.log('\n5. LAST UPDATED');
check('the build date in full', () => LANGUAGES.map(l => lastUpdated(l)), ['11 September 2026', '11 सितंबर 2026', '11 सप्टेंबर, 2026']);

console.log(failures ? `\n${failures} check(s) failed.` : '\nEvery check passed.');
process.exit(failures ? 1 : 0);
