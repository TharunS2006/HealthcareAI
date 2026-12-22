/**
 * Users, roles and centres, for the Super Admin.
 *
 * Users are added, moved, given another role or switched off here. Each change
 * is written to the audit trail and sent to every device, so a Medical Officer
 * posted today receives referrals today. What a role may do is only shown:
 * lib/auth/permissions.ts decides it, for the screens, the relay and the
 * district service together, so this page cannot disagree with them.
 */

'use client';

import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Tabs } from '@/components/ui/Choice';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import Icon from '@/components/ui/Icon';
import { Empty, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { permissionWord } from '@/lib/auth/permissionWords';
import {
    can,
    DISTRICT_WIDE_ROLES,
    ROLE_FACILITY_TIERS,
    ROLE_PERMISSIONS,
    STAFF_ROLES,
    type Permission,
    type StaffRole,
} from '@/lib/auth/permissions';
import { hashPin, PIN_PATTERN } from '@/lib/auth/pin';
import { officeName, roleName } from '@/lib/auth/roleNames';
import { useSession } from '@/lib/auth/session';
import type { StaffUser } from '@/lib/auth/users';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import { wireOf } from '@/lib/referrals/transport';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import type { Facility } from '@/types/facility';

const PERMISSIONS = Array.from(new Set(STAFF_ROLES.flatMap(role => ROLE_PERMISSIONS[role]))) as Permission[];

export default function AdminPage() {
    const say = useSay();
    const session = useSession();
    const users = useDirectoryStore(s => s.users);
    const stored = useFacilityStore(s => s.facilities);
    const facilities = stored.length ? stored : FACILITY_NETWORK;
    const [view, setView] = useState<'USERS' | 'ROLES' | 'CENTRES'>('USERS');
    if (!session) return null;

    return (
        <Page>
            <PageHead
                title={say('Users and facilities', 'उपयोगकर्ता व केंद्र', 'वापरकर्ते व संस्था')}
                note={say('Changes reach each device at its next connection.', 'बदलाव हर डिवाइस पर उसके अगले कनेक्शन के समय पहुँचते हैं।', 'बदल प्रत्येक उपकरणावर पुढील जोडणीच्या वेळी पोहोचतात.')}
            />
            <Tabs
                label={say('What to show', 'क्या देखना है', 'काय पाहायचे')}
                value={view}
                onChange={setView}
                className={view === 'USERS' ? '' : 'mb-5'}
                options={[
                    { value: 'USERS', label: say('Users', 'उपयोगकर्ता', 'वापरकर्ते'), count: users.length },
                    { value: 'ROLES', label: say('Role permissions', 'भूमिकाओं के अधिकार', 'भूमिकांचे अधिकार') },
                    { value: 'CENTRES', label: say('Facilities', 'केंद्र', 'संस्था'), count: facilities.length },
                ]}
            />
            {view === 'USERS' && <Users facilities={facilities} />}
            {view === 'ROLES' && <Roles />}
            {view === 'CENTRES' && <Centres facilities={facilities} />}
        </Page>
    );
}

// ── users ───────────────────────────────────────────────────────────────────

function Users({ facilities }: { facilities: readonly Facility[] }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession()!;
    const users = useDirectoryStore(s => s.users);
    const [search, setSearch] = useState('');
    const [editing, setEditing] = useState<{ user: StaffUser; isNew: boolean } | null>(null);

    const posting = (u: StaffUser) => {
        const centre = facilities.find(f => f.id === u.facilityId);
        return centre ? shortName(centre, language) : u.facilityId ?? officeName(u.role, language);
    };
    const found = useMemo(
        () => users
            .filter(u => !search || `${u.name} ${u.staffId} ${u.role} ${roleName(u.role, language)} ${u.facilityId ?? ''} ${facilities.find(f => f.id === u.facilityId)?.name ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()))
            .sort((a, b) => STAFF_ROLES.indexOf(a.role) - STAFF_ROLES.indexOf(b.role) || a.name.localeCompare(b.name)),
        [users, search, language, facilities]
    );

    return (
        <>
            <div className="filters joined one-line mb-5">
                <p aria-hidden="true" className="label">{say('Search', 'खोजें', 'शोधा')}</p>
                <input type="search" value={search} onChange={e => setSearch(e.target.value)} aria-label={say('Search users by name, staff ID, role or facility', 'नाम, स्टाफ़ आईडी, भूमिका या केंद्र से उपयोगकर्ता खोजें', 'नाव, स्टाफ आयडी, भूमिका किंवा संस्थेने वापरकर्ते शोधा')} className="input" />
                <button
                    type="button"
                    className="btn btn-primary ml-auto max-sm:mt-3"
                    onClick={() => setEditing({ isNew: true, user: { id: `u-${Date.now().toString(36)}`, name: '', role: 'ANM', facilityId: facilities.find(f => ROLE_FACILITY_TIERS.ANM.includes(f.type))?.id ?? null, staffId: '', active: true } })}
                >
                    {say('Add a user', 'उपयोगकर्ता जोड़ें', 'वापरकर्ता जोडा')}
                </button>
            </div>

            <Section main title={say('Users', 'उपयोगकर्ता', 'वापरकर्ते')} aside={search.trim() && say(`Total: ${found.length}`, `कुल: ${found.length}`, `एकूण: ${found.length}`)}>
                {found.length === 0 ? <Empty>{say('No matching users.', 'कोई मिलता उपयोगकर्ता नहीं।', 'जुळणारे वापरकर्ते नाहीत.')}</Empty> : (
                    <div className="table-scroll" tabIndex={0} role="region" aria-label={say('Users', 'उपयोगकर्ता', 'वापरकर्ते')}>
                        <table className="table">
                            <thead>
                                <tr>
                                    <th scope="col">{say('Name', 'नाम', 'नाव')}</th>
                                    <th scope="col" className="max-sm:hidden">{say('Role', 'भूमिका', 'भूमिका')}</th>
                                    <th scope="col" className="max-sm:hidden">{say('Place of posting', 'तैनाती का स्थान', 'नेमणुकीचे ठिकाण')}</th>
                                    <th scope="col" className="max-sm:hidden">{say('Staff ID', 'स्टाफ़ आईडी', 'स्टाफ आयडी')}</th>
                                    <th scope="col" className="w-24">{say('Action', 'कार्रवाई', 'कृती')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {found.map(u => (
                                    <tr key={u.id} className="sm:[&>*]:align-middle">
                                        <th scope="row" className={u.active ? '' : 'font-normal text-ink-2'}>
                                            {u.name}
                                            {u.id === session.userId && <span className="font-normal text-ink-2"> {say('(you)', '(आप)', '(तुम्ही)')}</span>}
                                            {!u.active && <span className="block text-sm">{say('Inactive', 'निष्क्रिय', 'निष्क्रिय')}</span>}
                                            <span className="block text-sm font-normal text-ink-2 sm:hidden">{roleName(u.role, language)}, {posting(u)}<br />{u.staffId}</span>
                                        </th>
                                        <td className="max-sm:hidden">{roleName(u.role, language)}</td>
                                        <td className="max-sm:hidden">{posting(u)}</td>
                                        <td className="whitespace-nowrap max-sm:hidden">{u.staffId}</td>
                                        <td>
                                            <button type="button" className="btn btn-sm" onClick={() => setEditing({ user: u, isNew: false })}>
                                                {say('Edit', 'बदलें', 'बदला')}<span className="sr-only"> {u.name}</span>
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Section>
            {editing && <UserForm key={editing.user.id} {...editing} facilities={facilities} onClose={() => setEditing(null)} />}
        </>
    );
}

function UserForm({ user, isNew, facilities, onClose }: { user: StaffUser; isNew: boolean; facilities: readonly Facility[]; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession()!;
    const users = useDirectoryStore(s => s.users);
    const upsert = useDirectoryStore(s => s.upsert);
    const [draft, setDraft] = useState(user);
    /** A PIN typed here is hashed before it is saved, and never stored as typed. */
    const [pin, setPin] = useState('');
    const [wrong, setWrong] = useState<{ field: 'name' | 'staffId' | 'posting' | 'pin' | 'active' | 'save'; text: string } | null>(null);

    const levels = ROLE_FACILITY_TIERS[draft.role];
    const centresFor = (role: StaffRole) => facilities.filter(f => ROLE_FACILITY_TIERS[role].includes(f.type));
    const centre = (id: string | null) => {
        const f = facilities.find(x => x.id === id);
        return f ? shortName(f, language) : id ?? '';
    };
    const error = (field: NonNullable<typeof wrong>['field']) => (wrong?.field === field ? wrong.text : null);

    const setRole = (role: StaffRole) => {
        const options = centresFor(role);
        setDraft({ ...draft, role, facilityId: ROLE_FACILITY_TIERS[role].length === 0 ? null : options.some(f => f.id === draft.facilityId) ? draft.facilityId : options[0]?.id ?? null });
    };

    const save = async () => {
        const u: StaffUser = { ...draft, name: draft.name.trim(), staffId: draft.staffId.trim(), facilityId: levels.length === 0 ? null : draft.facilityId };
        if (u.name.length < 2) return setWrong({ field: 'name', text: say('Name is required.', 'नाम आवश्यक है।', 'नाव आवश्यक आहे.') });
        if (!u.staffId) return setWrong({ field: 'staffId', text: say('Staff ID is required.', 'स्टाफ़ आईडी आवश्यक है।', 'स्टाफ आयडी आवश्यक आहे.') });
        const taken = users.find(x => x.id !== u.id && x.staffId.toLowerCase() === u.staffId.toLowerCase());
        if (taken) return setWrong({ field: 'staffId', text: say(`Staff ID already assigned to ${taken.name}.`, `यह स्टाफ़ आईडी ${taken.name} के नाम पर है।`, `हा स्टाफ आयडी ${taken.name} यांच्या नावे आहे.`) });
        if (levels.length > 0 && !centresFor(u.role).some(f => f.id === u.facilityId)) return setWrong({ field: 'posting', text: say('Select a facility for this role.', 'इस भूमिका के लिए केंद्र चुनें।', 'या भूमिकेसाठी संस्था निवडा.') });
        if (!u.active && u.id === session.userId) return setWrong({ field: 'active', text: say('Your own account cannot be deactivated.', 'अपना खाता निष्क्रिय नहीं किया जा सकता।', 'स्वतःचे खाते निष्क्रिय करता येत नाही.') });
        if (pin && !PIN_PATTERN.test(pin)) return setWrong({ field: 'pin', text: say('The PIN must have 4 to 6 digits.', 'पिन 4 से 6 अंकों का होना चाहिए।', 'पिन 4 ते 6 अंकी असावा.') });
        // Only a new account needs a PIN. A device holds the PINs of its own
        // centre only, and the relay keeps the stored one when an edit sends
        // none, so moving someone or switching them off must not ask for it.
        if (isNew && !pin) return setWrong({ field: 'pin', text: say('PIN is required for a new user.', 'नए उपयोगकर्ता के लिए पिन आवश्यक है।', 'नवीन वापरकर्त्यासाठी पिन आवश्यक आहे.') });
        try {
            if (pin) u.pinHash = await hashPin(pin);
            await upsert(u, wireOf(session)!);
            toast.success(say(`${u.name} saved`, `${u.name} सहेजा गया`, `${u.name} जतन केले`));
            const left = users.some(x => x.id !== u.id && x.active && x.role === user.role && x.facilityId === user.facilityId);
            if (!isNew && user.facilityId && !left && (!u.active || u.facilityId !== user.facilityId || u.role !== user.role)) {
                const role = roleName(user.role, language), at = centre(user.facilityId);
                toast.error(say(
                    `No active ${role} at ${at}. Referrals sent there will not be received.`,
                    `${at} में कोई सक्रिय ${role} नहीं। वहाँ भेजे गए रेफरल प्राप्त नहीं होंगे।`,
                    `${at} येथे सक्रिय ${role} नाही. तेथे पाठवलेले संदर्भ प्राप्त होणार नाहीत.`
                ), { duration: 9000 });
            }
            onClose();
        } catch (e) {
            setWrong({ field: 'save', text: say(`Not saved. ${(e as Error).message}`, `सहेजा नहीं गया। ${(e as Error).message}`, `जतन झाले नाही. ${(e as Error).message}`) });
        }
    };

    return (
        <Dialog
            title={isNew ? say('Add a user', 'उपयोगकर्ता जोड़ें', 'वापरकर्ता जोडा') : user.name}
            onClose={onClose}
            footer={<>
                <button type="button" className="btn" onClick={onClose}>{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="submit" form="user-form" className="btn btn-primary">{isNew ? say('Add user', 'जोड़ें', 'जोडा') : say('Save changes', 'बदलाव सहेजें', 'बदल जतन करा')}</button>
            </>}
        >
            <form id="user-form" noValidate className="space-y-4" onSubmit={e => { e.preventDefault(); setWrong(null); void save(); }}>
                <Field label={say('Name', 'नाम', 'नाव')} htmlFor="user-name" error={error('name')}>
                    <input id="user-name" className="input" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} autoComplete="off" />
                </Field>
                <Field label={say('Staff ID', 'स्टाफ़ आईडी', 'स्टाफ आयडी')} htmlFor="user-staff-id" error={error('staffId')}>
                    <input id="user-staff-id" className="input" value={draft.staffId} onChange={e => setDraft({ ...draft, staffId: e.target.value })} autoComplete="off" autoCapitalize="characters" />
                </Field>
                <Field label={say('Role', 'भूमिका', 'भूमिका')} htmlFor="user-role">
                    <select id="user-role" className="input" value={draft.role} onChange={e => setRole(e.target.value as StaffRole)}>
                        {STAFF_ROLES.map(role => <option key={role} value={role}>{roleName(role, language)}</option>)}
                    </select>
                </Field>
                {levels.length === 0 ? (
                    <p className="text-sm text-ink-2">{say('District-level role. No facility posting.', 'जिला स्तर की भूमिका। किसी केंद्र पर तैनाती नहीं।', 'जिल्हा स्तरावरील भूमिका. संस्थेत नेमणूक नाही.')}</p>
                ) : (
                    <Field label={say('Place of posting', 'तैनाती का स्थान', 'नेमणुकीचे ठिकाण')} htmlFor="user-posting" error={error('posting')}>
                        <select id="user-posting" className="input" value={draft.facilityId ?? ''} onChange={e => setDraft({ ...draft, facilityId: e.target.value })}>
                            {centresFor(draft.role).map(f => <option key={f.id} value={f.id}>{shortName(f, language)}</option>)}
                        </select>
                    </Field>
                )}
                <Field
                    label={isNew ? say('PIN', 'पिन', 'पिन') : say('New PIN (blank: no change)', 'नया पिन (ख़ाली: कोई बदलाव नहीं)', 'नवीन पिन (रिकामे: बदल नाही)')}
                    htmlFor="user-pin"
                    hint={say('4 to 6 digits', '4 से 6 अंक', '4 ते 6 अंक')}
                    error={error('pin')}
                >
                    <input id="user-pin" className="input w-40" type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
                </Field>
                <div>
                    <label className="flex items-center gap-3 py-1">
                        <input type="checkbox" className="h-5 w-5" checked={draft.active} onChange={e => setDraft({ ...draft, active: e.target.checked })} />
                        {say('Active (sign-in permitted)', 'सक्रिय (साइन इन की अनुमति)', 'सक्रिय (साइन इनची परवानगी)')}
                    </label>
                    {error('active') && <p role="alert" className="text-sm font-medium text-red">{error('active')}</p>}
                </div>
                {error('save') && <Notice tone="danger" role="alert">{error('save')}</Notice>}
            </form>
        </Dialog>
    );
}

// ── what each role may do ───────────────────────────────────────────────────

function Roles() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const title = say('Role permissions', 'भूमिकाओं के अधिकार', 'भूमिकांचे अधिकार');
    const seesAll = STAFF_ROLES.filter(role => DISTRICT_WIDE_ROLES.includes(role)).map(role => roleName(role, language)).join(say(' and ', ' और ', ' आणि '));

    return (
        <>
            <Section main title={title}>
                <p className="mb-4 text-sm">
                    {say(
                        `${seesAll}: all facilities. Other roles: own facility only. Permissions cannot be changed here.`,
                        `${seesAll}: सभी केंद्र। अन्य भूमिकाएँ: केवल अपना केंद्र। अधिकार यहाँ बदले नहीं जा सकते।`,
                        `${seesAll}: सर्व संस्था. इतर भूमिका: फक्त स्वतःची संस्था. अधिकार येथे बदलता येत नाहीत.`
                    )}
                </p>
                <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col" className="sticky left-0 z-10">{say('Permission', 'अधिकार', 'अधिकार')}</th>
                                {STAFF_ROLES.map(role => <th key={role} scope="col" className="w-28 !text-center">{roleName(role, language)}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {PERMISSIONS.map(permission => (
                                <tr key={permission}>
                                    <th scope="row" className="sticky left-0 z-10 min-w-[9rem] bg-[inherit] sm:min-w-[14rem]">{permissionWord(permission, language)}</th>
                                    {STAFF_ROLES.map(role => (
                                        <td key={role} className="!text-center">
                                            {can(role, permission) && <><Icon name="check" className="inline h-5 w-5 text-brand" strokeWidth={2.5} /><span className="sr-only">{say('Yes', 'हाँ', 'होय')}</span></>}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Section>
        </>
    );
}

// ── centres ─────────────────────────────────────────────────────────────────

function Centres({ facilities }: { facilities: readonly Facility[] }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const users = useDirectoryStore(s => s.users);
    const [editing, setEditing] = useState<Facility | null>(null);

    return (
        <>
            <Section main title={say('Facilities', 'केंद्र', 'संस्था')}>
                <div className="table-scroll" tabIndex={0} role="region" aria-label={say('Facilities', 'केंद्र', 'संस्था')}>
                    <table className="table table-stack">
                        <thead>
                            <tr>
                                <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>
                                <th scope="col">{say('Officer in charge', 'प्रभारी अधिकारी', 'प्रभारी अधिकारी')}</th>
                                <th scope="col">{say('Phone', 'फ़ोन', 'फोन')}</th>
                                <th scope="col">{say('Users', 'उपयोगकर्ता', 'वापरकर्ते')}</th>
                                <th scope="col" className="w-24">{say('Action', 'कार्रवाई', 'कृती')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {facilities.map(f => {
                                const staff = users.filter(u => u.facilityId === f.id && u.active);
                                return (
                                    <tr key={f.id}>
                                        <th scope="row">
                                            <span className="max-sm:text-lg">{shortName(f, language)}</span>
                                            {!f.isOnline && <span className="block text-sm font-normal text-ink-2">{say('No network connection', 'नेटवर्क कनेक्शन नहीं', 'नेटवर्क जोडणी नाही')}</span>}
                                        </th>
                                        <td><span className="text-ink-2 sm:hidden">{say('Officer in charge', 'प्रभारी अधिकारी', 'प्रभारी अधिकारी')}: </span>{f.medicalOfficerInCharge}</td>
                                        <td className="whitespace-nowrap"><span className="text-ink-2 sm:hidden">{say('Phone', 'फ़ोन', 'फोन')}: </span>{f.contact}</td>
                                        <td>
                                            <span className="text-ink-2 sm:hidden">{say('Users', 'उपयोगकर्ता', 'वापरकर्ते')}: </span>
                                            {staff.length === 0
                                                ? <span className="font-medium text-red">{say('Nil', 'शून्य', 'नाही')}</span>
                                                : staff.map(u => <span key={u.id} className="block">{u.name}, <span className="text-ink-2">{roleName(u.role, language)}</span></span>)}
                                        </td>
                                        <td className="max-sm:mt-2">
                                            <button type="button" className="btn btn-sm" onClick={() => setEditing(f)}>{say('Edit', 'बदलें', 'बदला')}<span className="sr-only"> {shortName(f, language)}</span></button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </Section>
            {editing && <CentreForm key={editing.id} centre={editing} onClose={() => setEditing(null)} />}
        </>
    );
}

function CentreForm({ centre, onClose }: { centre: Facility; onClose: () => void }) {
    const say = useSay();
    const saveFacility = useFacilityStore(s => s.saveFacility);
    const language = useLanguageStore(s => s.language);
    const [draft, setDraft] = useState(centre);
    const [wrong, setWrong] = useState<string | null>(null);

    const save = async () => {
        const name = draft.name.trim();
        if (name.length < 3) return setWrong(say('Name is required.', 'नाम आवश्यक है।', 'नाव आवश्यक आहे.'));
        try {
            await saveFacility({ ...draft, name });
            toast.success(say(`${name} saved`, `${name} सहेजा गया`, `${name} जतन केले`));
            onClose();
        } catch (e) {
            setWrong(say(`Not saved. ${(e as Error).message}`, `सहेजा नहीं गया। ${(e as Error).message}`, `जतन झाले नाही. ${(e as Error).message}`));
        }
    };

    return (
        <Dialog
            title={shortName(centre, language)}
            onClose={onClose}
            footer={<>
                <button type="button" className="btn" onClick={onClose}>{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="submit" form="centre-form" className="btn btn-primary">{say('Save changes', 'बदलाव सहेजें', 'बदल जतन करा')}</button>
            </>}
        >
            <form id="centre-form" noValidate className="space-y-4" onSubmit={e => { e.preventDefault(); setWrong(null); void save(); }}>
                <Field label={say('Full name', 'पूरा नाम', 'पूर्ण नाव')} htmlFor="centre-name" error={wrong}>
                    <input id="centre-name" className="input" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
                </Field>
                <Field label={say('Officer in charge', 'प्रभारी अधिकारी', 'प्रभारी अधिकारी')} htmlFor="centre-officer">
                    <input id="centre-officer" className="input" value={draft.medicalOfficerInCharge} onChange={e => setDraft({ ...draft, medicalOfficerInCharge: e.target.value })} />
                </Field>
                <Field label={say('Phone', 'फ़ोन', 'फोन')} htmlFor="centre-phone">
                    <input id="centre-phone" className="input" type="tel" value={draft.contact} onChange={e => setDraft({ ...draft, contact: e.target.value })} />
                </Field>
                <label className="flex items-center gap-3 py-1">
                    <input type="checkbox" className="h-5 w-5" checked={draft.isOnline} onChange={e => setDraft({ ...draft, isOnline: e.target.checked })} />
                    {say('Network connection available', 'नेटवर्क कनेक्शन उपलब्ध', 'नेटवर्क जोडणी उपलब्ध')}
                </label>
            </form>
        </Dialog>
    );
}
