/**
 * System administration — users, roles and facilities (Super Admin).
 *
 * Users: add, re-post, change role, deactivate. Every change goes to the
 * network relay first and is applied (and audited) on this device only once
 * the relay accepts it, so a newly posted Medical Officer starts receiving
 * referrals on every device and a deactivated account stops signing in
 * everywhere — and an edit that did not reach the relay says so. Roles: shown
 * exactly as lib/auth/permissions.ts defines them — roles are edited in that
 * one file, not here, so the matrix on this screen can never disagree with the
 * rules the app enforces. Facilities: directory
 * details (name, contact, officer in charge, online status) — saved on this
 * device only, and the screen says so: no relay route carries a facility edit
 * yet, so other devices keep the details they have.
 */

'use client';

import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import Sidebar from '@/components/shared/Sidebar';
import MobileMenu from '@/components/shared/MobileMenu';
import GovPanel from '@/components/gov/GovPanel';
import { useSession } from '@/lib/auth/session';
import {
    ROLE_FACILITY_TIERS,
    ROLE_LABELS,
    ROLE_PERMISSIONS,
    ROUTE_PERMISSIONS,
    STAFF_ROLES,
    DISTRICT_WIDE_ROLES,
    can,
    type Permission,
    type StaffRole,
} from '@/lib/auth/permissions';
import { editForRelay, useDirectoryStore } from '@/stores/directoryStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useFacilities } from '@/lib/facilities/directory';
import type { StaffUser } from '@/lib/auth/users';
import { hashPin, pinProblem } from '@/lib/auth/pin';
import { wireOf } from '@/lib/referrals/transport';
import type { Facility } from '@/types/facility';
import { useStaffText } from '@/components/shared/useStaffText';

type Tab = 'USERS' | 'ROLES' | 'FACILITIES';

const field = 'px-2 py-1 text-[12px] bg-white border border-slate-300 rounded focus:ring-2 focus:ring-[#1F3A6E] focus:outline-none';
const btn = 'px-2.5 py-1 text-[11px] font-bold rounded border disabled:opacity-50';
const primary = `${btn} bg-[#1F3A6E] text-white border-[#1F3A6E] hover:bg-[#16294E]`;
const secondary = `${btn} bg-white text-[#1F3A6E] border-[#1F3A6E] hover:bg-slate-50`;

const ALL_PERMISSIONS = Array.from(new Set(STAFF_ROLES.flatMap(r => ROLE_PERMISSIONS[r]))) as Permission[];

export default function AdminPage() {
    const session = useSession();
    const users = useDirectoryStore(s => s.users);
    const upsert = useDirectoryStore(s => s.upsert);
    const saveFacility = useFacilityStore(s => s.saveFacility);
    const facilities = useFacilities();

    const [tab, setTab] = useState<Tab>('USERS');
    const [editing, setEditing] = useState<StaffUser | null>(null);
    const [isNew, setIsNew] = useState(false);
    /** A new PIN typed for the user being edited — hashed before it is saved, never stored as typed. */
    const [pinDraft, setPinDraft] = useState('');
    /** Waiting for the relay's answer — a second click would only send the same edit again. */
    const [saving, setSaving] = useState(false);
    const [facilityDraft, setFacilityDraft] = useState<Facility | null>(null);
    const [filter, setFilter] = useState('');
    const tx = useStaffText();
    const roleName = (r: StaffRole) => tx.label('role', r, ROLE_LABELS[r]);

    const sorted = useMemo(
        () => [...users]
            .filter(u => !filter || `${u.name} ${u.staffId} ${u.role} ${u.facilityId ?? ''}`.toLowerCase().includes(filter.toLowerCase()))
            .sort((a, b) => STAFF_ROLES.indexOf(a.role) - STAFF_ROLES.indexOf(b.role) || a.name.localeCompare(b.name)),
        [users, filter]
    );

    if (!session) return null;
    const wire = wireOf(session)!;
    const facilityName = (id: string | null) => (id ? facilities.find(f => f.id === id)?.name ?? id : tx('adm.districtSystem'));

    const saveUser = async () => {
        if (!editing) return;
        const u = { ...editing, name: editing.name.trim(), staffId: editing.staffId.trim() };
        const tiers = ROLE_FACILITY_TIERS[u.role];
        if (u.name.length < 2) return toast.error(tx('adm.errName'));
        if (!u.staffId) return toast.error(tx('adm.errStaffId'));
        if (users.some(x => x.id !== u.id && x.staffId.toLowerCase() === u.staffId.toLowerCase())) return toast.error(tx('adm.errStaffIdUsed'));
        if (tiers.length === 0) u.facilityId = null;
        else {
            const f = facilities.find(x => x.id === u.facilityId);
            if (!f || !tiers.includes(f.type)) return toast.error(tx('adm.errPosting', { role: roleName(u.role), tiers: tiers.join(' / ') }));
        }
        if (!u.active && u.id === session.userId) return toast.error(tx('adm.errSelf'));
        const weak = pinDraft ? pinProblem(pinDraft) : null;
        if (weak) return toast.error(weak);
        // Only a new account needs one. An existing user's PIN hash is often not on
        // this device — devices hold their own facility's hashes only — and the relay
        // keeps the stored PIN when an edit sends none, so deactivating someone or
        // moving their posting must not demand a new PIN.
        if (isNew && !pinDraft) return toast.error(tx('adm.errPin'));
        setSaving(true);
        try {
            // No PIN typed: no hash sent, so the relay keeps its own (editForRelay).
            const result = await upsert(editForRelay(u, pinDraft ? await hashPin(pinDraft) : null), wire);
            // Not confirmed on the relay: the form stays open with what was typed, to try again.
            if (!result.ok) {
                if (result.kind === 'REFUSED') toast.error(tx('adm.notSavedRefused', { reason: result.reason }), { duration: 9000 });
                else if (result.kind === 'NEEDS_SIGN_IN') toast.error(tx('adm.notSavedSignIn'), { duration: 9000 });
                else if (result.kind === 'NO_ANSWER') toast.error(tx('adm.notSavedNoAnswer'), { duration: 9000 });
                else toast.error(tx('adm.notSavedUnreachable'), { duration: 9000 });
                return;
            }
            toast.success(tx('adm.savedOnNetwork', { name: u.name }));
            if (!result.storedHere) toast(tx('adm.savedNotHere'));
            if (u.facilityId && u.active && !users.some(x => x.id !== u.id && x.active && x.role === u.role && x.facilityId === u.facilityId)) {
                toast(tx('adm.onlyActive', { name: u.name, role: roleName(u.role), facility: facilityName(u.facilityId) }));
            }
            const remaining = users.filter(x => x.id !== u.id && x.active && x.role === editing.role && x.facilityId === editing.facilityId);
            if ((!u.active || u.facilityId !== editing.facilityId) && editing.facilityId && remaining.length === 0) {
                toast.error(tx('adm.noneLeft', { role: roleName(editing.role), facility: facilityName(editing.facilityId) }), { duration: 9000 });
            }
            setEditing(null);
            setPinDraft('');
        } catch (e) {
            toast.error(tx('adm.couldNotSave', { message: (e as Error).message }));
        } finally {
            setSaving(false);
        }
    };

    const saveFacilityDraft = async () => {
        if (!facilityDraft) return;
        if (facilityDraft.name.trim().length < 3) return toast.error(tx('adm.errFacilityName'));
        try {
            await saveFacility({ ...facilityDraft, name: facilityDraft.name.trim() });
            toast.success(tx('adm.facilitySaved'), { duration: 8000 });
            setFacilityDraft(null);
        } catch (e) {
            toast.error(tx('adm.couldNotSave', { message: (e as Error).message }));
        }
    };

    const postingOptions = (role: StaffRole) => facilities.filter(f => ROLE_FACILITY_TIERS[role].includes(f.type));

    return (
        <div className="flex bg-bg-page min-h-screen font-sans text-txt-primary">
            <Sidebar />
            <main className="flex-1 p-3 md:p-5 overflow-y-auto min-w-0">
                <MobileMenu />
                <div className="max-w-6xl mx-auto space-y-4">
                    <div className="bg-white border border-slate-300 p-3">
                        <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">{roleName(session.role)} · {session.name}</p>
                        <h1 className="text-xl sm:text-2xl font-black text-[#1F3A6E] tracking-tight">{tx('adm.title')}</h1>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                            {([['USERS', tx('adm.tabUsers', { n: users.length })], ['ROLES', tx('adm.tabRoles')], ['FACILITIES', tx('adm.tabFacilities', { n: facilities.length })]] as const).map(([key, label]) => (
                                <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key}
                                    className={`px-3 py-1 text-[12px] font-bold border rounded ${tab === key ? 'bg-[#1F3A6E] text-white border-[#1F3A6E]' : 'bg-white text-[#1F3A6E] border-[#B9C5D6]'}`}>
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {tab === 'USERS' && (
                        <GovPanel title={tx('adm.directory')} meta={tx('adm.directoryMeta')} flush>
                            <div className="px-3 py-2 flex flex-wrap gap-2 items-center border-b border-slate-200">
                                <input className={`${field} flex-1 min-w-[12rem]`} placeholder={tx('adm.searchPlaceholder')} value={filter} onChange={e => setFilter(e.target.value)} />
                                <button type="button" className={primary} onClick={() => {
                                    setIsNew(true);
                                    setPinDraft('');
                                    setEditing({ id: `u-${Date.now().toString(36)}`, name: '', role: 'ANM', facilityId: postingOptions('ANM')[0]?.id ?? null, staffId: '', active: true });
                                }}>{tx('adm.addUserBtn')}</button>
                            </div>
                            {editing && (
                                <div className="m-3 p-3 border border-[#1F3A6E] bg-[#F8FAFC] grid sm:grid-cols-2 lg:grid-cols-5 gap-2 text-[12px] items-end">
                                    <label className="lg:col-span-2">
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.name')}</span>
                                        <input className={`${field} w-full`} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} />
                                    </label>
                                    <label>
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.staffId')}</span>
                                        <input className={`${field} w-full font-mono`} value={editing.staffId} onChange={e => setEditing({ ...editing, staffId: e.target.value })} />
                                    </label>
                                    <label>
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.role')}</span>
                                        <select className={`${field} w-full`} value={editing.role} onChange={e => {
                                            const role = e.target.value as StaffRole;
                                            const options = postingOptions(role);
                                            setEditing({ ...editing, role, facilityId: ROLE_FACILITY_TIERS[role].length === 0 ? null : options.some(f => f.id === editing.facilityId) ? editing.facilityId : options[0]?.id ?? null });
                                        }}>
                                            {STAFF_ROLES.map(r => <option key={r} value={r}>{roleName(r)}</option>)}
                                        </select>
                                    </label>
                                    <label>
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.posting')}</span>
                                        {ROLE_FACILITY_TIERS[editing.role].length === 0 ? (
                                            <span className="block px-2 py-1 text-[12px] text-slate-600">{tx('adm.allFacilities')}</span>
                                        ) : (
                                            <select className={`${field} w-full`} value={editing.facilityId ?? ''} onChange={e => setEditing({ ...editing, facilityId: e.target.value })}>
                                                {postingOptions(editing.role).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                                            </select>
                                        )}
                                    </label>
                                    <label>
                                        <span className="block text-[11px] font-bold text-slate-600">{isNew ? tx('adm.pinNew') : tx('adm.pinChange')}</span>
                                        <input className={`${field} w-full font-mono`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
                                            value={pinDraft} onChange={e => setPinDraft(e.target.value.replace(/\D/g, ''))} />
                                    </label>
                                    <label className="flex items-center gap-1.5">
                                        <input type="checkbox" checked={editing.active} onChange={e => setEditing({ ...editing, active: e.target.checked })} /> {tx('adm.active')}
                                    </label>
                                    <div className="flex gap-2 lg:col-span-4">
                                        <button type="button" className={primary} disabled={saving} onClick={() => void saveUser()}>{saving ? tx('common.saving') : isNew ? tx('adm.addUser') : tx('adm.saveChanges')}</button>
                                        <button type="button" className={secondary} onClick={() => { setEditing(null); setPinDraft(''); }}>{tx('common.cancel')}</button>
                                    </div>
                                </div>
                            )}
                            <div className="overflow-x-auto">
                                <table className="gov-table w-full text-[12px]">
                                    <thead>
                                        <tr>
                                            <th className="text-left">{tx('adm.name')}</th>
                                            <th className="text-left">{tx('adm.role')}</th>
                                            <th className="text-left">{tx('adm.posting')}</th>
                                            <th className="text-left">{tx('adm.staffId')}</th>
                                            <th className="text-left">{tx('adm.status')}</th>
                                            <th />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {sorted.map(u => (
                                            <tr key={u.id} className={u.active ? '' : 'opacity-60'}>
                                                <td className="font-semibold">{u.name}{u.id === session.userId ? tx('adm.you') : ''}</td>
                                                <td>{roleName(u.role)}</td>
                                                <td>{facilityName(u.facilityId)}</td>
                                                <td className="font-mono">{u.staffId}</td>
                                                <td>{u.active ? tx('adm.active') : tx('adm.deactivated')}</td>
                                                <td className="text-right">
                                                    <button type="button" className={secondary} onClick={() => { setIsNew(false); setPinDraft(''); setEditing(u); }}>{tx('adm.edit')}</button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </GovPanel>
                    )}

                    {tab === 'ROLES' && (
                        <>
                            <GovPanel title={tx('adm.matrix')} meta={tx('adm.matrixMeta')} flush>
                                <p className="px-3 py-2 text-[12px] text-slate-700 border-b border-slate-200">
                                    {tx('adm.matrixText')}
                                </p>
                                <div className="overflow-x-auto">
                                    <table className="gov-table w-full text-[11px]">
                                        <thead>
                                            <tr>
                                                <th className="text-left">{tx('adm.permission')}</th>
                                                {STAFF_ROLES.map(r => (
                                                    <th key={r} className="text-center whitespace-nowrap">{r}{DISTRICT_WIDE_ROLES.includes(r) ? ' ◆' : ''}</th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {ALL_PERMISSIONS.map(p => (
                                                <tr key={p}>
                                                    <td className="font-mono">{p}</td>
                                                    {STAFF_ROLES.map(r => (
                                                        <td key={r} className="text-center">
                                                            {can(r, p) ? <span className="text-emerald-700 font-bold" aria-label={tx('adm.granted')}>✓</span> : <span className="text-slate-300" aria-label={tx('adm.notGranted')}>—</span>}
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </GovPanel>
                            <GovPanel title={tx('adm.protectedPages')} flush>
                                <div className="overflow-x-auto">
                                    <table className="gov-table w-full text-[12px]">
                                        <thead><tr><th className="text-left">{tx('adm.page')}</th><th className="text-left">{tx('adm.needs')}</th><th className="text-left">{tx('adm.openTo')}</th></tr></thead>
                                        <tbody>
                                            {Object.entries(ROUTE_PERMISSIONS).map(([route, perm]) => (
                                                <tr key={route}>
                                                    <td className="font-mono">{route.endsWith('/') ? `${route}…` : route}</td>
                                                    <td className="font-mono">{perm}</td>
                                                    <td>{STAFF_ROLES.filter(r => can(r, perm)).map(r => roleName(r)).join(', ')}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <p className="px-3 py-2 text-[11px] text-slate-600">{tx('adm.publicNote')}</p>
                            </GovPanel>
                        </>
                    )}

                    {tab === 'FACILITIES' && (
                        <GovPanel title={tx('adm.facilityDirectory')} meta={tx('adm.facilityThisDeviceMeta')} flush>
                            <p className="m-3 mb-0 p-2 border border-amber-300 bg-amber-50 text-[12px] text-amber-900">{tx('adm.facilityThisDevice')}</p>
                            {facilityDraft && (
                                <div className="m-3 p-3 border border-[#1F3A6E] bg-[#F8FAFC] grid sm:grid-cols-2 gap-2 text-[12px] items-end">
                                    <label className="sm:col-span-2">
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.name')}</span>
                                        <input className={`${field} w-full`} value={facilityDraft.name} onChange={e => setFacilityDraft({ ...facilityDraft, name: e.target.value })} />
                                    </label>
                                    <label>
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.contact')}</span>
                                        <input className={`${field} w-full`} value={facilityDraft.contact} onChange={e => setFacilityDraft({ ...facilityDraft, contact: e.target.value })} />
                                    </label>
                                    <label>
                                        <span className="block text-[11px] font-bold text-slate-600">{tx('adm.officer')}</span>
                                        <input className={`${field} w-full`} value={facilityDraft.medicalOfficerInCharge} onChange={e => setFacilityDraft({ ...facilityDraft, medicalOfficerInCharge: e.target.value })} />
                                    </label>
                                    <label className="flex items-center gap-1.5">
                                        <input type="checkbox" checked={facilityDraft.isOnline} onChange={e => setFacilityDraft({ ...facilityDraft, isOnline: e.target.checked })} /> {tx('adm.onlineLabel')}
                                    </label>
                                    <div className="flex gap-2">
                                        <button type="button" className={primary} onClick={() => void saveFacilityDraft()}>{tx('common.save')}</button>
                                        <button type="button" className={secondary} onClick={() => setFacilityDraft(null)}>{tx('common.cancel')}</button>
                                    </div>
                                </div>
                            )}
                            <div className="overflow-x-auto">
                                <table className="gov-table w-full text-[12px]">
                                    <thead>
                                        <tr>
                                            <th className="text-left">{tx('adm.facility')}</th>
                                            <th>{tx('adm.tier')}</th>
                                            <th className="text-left">{tx('adm.contact')}</th>
                                            <th className="text-left">{tx('adm.officer')}</th>
                                            <th className="text-left">{tx('adm.staffPosted')}</th>
                                            <th>{tx('adm.online')}</th>
                                            <th />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {facilities.map(f => (
                                            <tr key={f.id}>
                                                <td className="font-semibold">{f.name}<span className="block text-[10px] font-normal text-slate-600">{tx('adm.recordKey')}: <span className="font-mono">{f.id}</span></span></td>
                                                <td className="text-center">{f.type}</td>
                                                <td>{f.contact}</td>
                                                <td>{f.medicalOfficerInCharge}</td>
                                                <td className="text-[11px]">
                                                    {users.filter(u => u.facilityId === f.id && u.active).map(u => `${u.name} (${u.role})`).join(', ') || <span className="text-red-700">{tx('adm.nobody')}</span>}
                                                </td>
                                                <td className="text-center">{f.isOnline ? tx('adm.yes') : tx('adm.no')}</td>
                                                <td className="text-right"><button type="button" className={secondary} onClick={() => setFacilityDraft(f)}>{tx('adm.edit')}</button></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </GovPanel>
                    )}
                </div>
            </main>
        </div>
    );
}
