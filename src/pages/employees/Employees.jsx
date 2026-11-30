/**
 * Employees: everyone who works here, their role, their pay and what they may
 * do in the portal.
 *
 * True to the server (routes/businessOSRoutes.js:400-498, services/businessOS/
 * employeeService.js):
 *   - GET /employees answers `{ employees }`, each with `user { id, username,
 *     email }`; there is no full name or picture, so a person is named by
 *     their username.
 *   - each change has its own right: profile fields `employees.update`; pay
 *     fields (payroll type, salary, hourly rate) also `payroll.process` and
 *     never on your own record; role `employees.permissions` (its own route);
 *     suspend/reactivate and terminate `employees.terminate`; rights
 *     `employees.permissions`. Only changed fields are sent, so changing a
 *     title never asks for the pay right.
 *   - pay is USDC (salary a month, or a rate an hour).
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban, CheckCircle2, Edit2, KeyRound, MoreVertical, Search, Shield, Star, Trash2, UserPlus, Users,
} from 'lucide-react';

import { employeeApi } from '@/lib/marketplaceApi';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, DropdownMenu, DropdownMenuItem, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Switch, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { dateOnly, failure, num, personName, read, said, usdc, useRights } from '@/lib/peopleKit';

// The EmployeeRole enum minus OWNER, which is never assignable (employeeService.js:23-31).
const ROLES = [
  { value: 'MANAGER', label: 'Manager' }, { value: 'SUPERVISOR', label: 'Supervisor' }, { value: 'STAFF', label: 'Staff' },
  { value: 'DRIVER', label: 'Driver' }, { value: 'HOUSEKEEPER', label: 'Housekeeper' }, { value: 'WAITER', label: 'Waiter' },
  { value: 'CHEF', label: 'Chef' }, { value: 'RECEPTIONIST', label: 'Receptionist' }, { value: 'CONCIERGE', label: 'Concierge' },
  { value: 'SECURITY', label: 'Security' },
];
const roleLabel = (r) => ROLES.find((x) => x.value === r)?.label || (r === 'OWNER' ? 'Owner' : r);

// EmployeeStatus.
const STATUSES = [
  { value: 'ACTIVE', label: 'Active', tone: 'go' }, { value: 'ON_LEAVE', label: 'On leave', tone: 'hold' },
  { value: 'SUSPENDED', label: 'Suspended', tone: 'stop' }, { value: 'TERMINATED', label: 'Left', tone: 'neutral' },
];
const statusOf = (s) => STATUSES.find((x) => x.value === s) || { label: s, tone: 'neutral' };

const PAY_TYPES = [{ value: 'HOURLY', label: 'Paid by the hour' }, { value: 'SALARY', label: 'Monthly salary' }];
const PAY_PREFERENCES = { AZAMAN_BALANCE: 'Azaman balance', MOMO: 'Mobile money', WALLET: 'Wallet', SPLIT: 'Split' };

// Rows saved before the dotted keys keep old names; the server reads them as these
// (config/permissionTemplates.js LEGACY_ALIASES). A name it does not know grants nothing.
const LEGACY = {
  manage_employees: ['employees.view', 'employees.create', 'employees.update', 'employees.terminate'],
  view_finance: ['finance.view'], process_payroll: ['payroll.process'], manage_shifts: ['shifts.view', 'shifts.create', 'shifts.update'],
  manage_operations: ['storefront.manage'], approve_swaps: ['shifts.approve_swap'], approve_timeoff: ['shifts.approve_timeoff'],
  view_ledger: ['finance.view'], create_ledger_entry: ['finance.ledger.manage'], view_own_shifts: ['shifts.view'],
  scan_boarding: ['transit.manifests.manage'], update_housekeeping: ['hotel.housekeeping.manage'], take_orders: ['orders.manage'],
  send_kitchen_order: ['orders.manage'], update_kitchen_order: ['restaurant.kitchen.manage'], manage_reservations: ['reservations.manage'],
  check_in_guest: ['hotel.front_desk.manage'], assist_guest: ['hotel.guests.view'], 'team_access.manage': [],
};
const expand = (perms) => [...new Set((perms || []).flatMap((p) => LEGACY[p] || [p]))];

const muted = { font: '400 12.5px/1.45 var(--font)', color: 'var(--text-3)' };
const label = { font: '600 11px/1.2 var(--font)', letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-3)' };

/**
 * Whether this row carries pay. The server sends pay (type, amounts, where it
 * is paid into) only to those holding a payroll right; for anyone else the
 * fields are absent, which is not the same as "no rate set".
 */
const payKnown = (e) => Boolean(e) && Object.prototype.hasOwnProperty.call(e, 'payrollType');

/** What someone is paid, in USDC. */
const payOf = (e) => (!payKnown(e) ? 'Shown to payroll staff only' : e.payrollType === 'SALARY'
  ? (num(e.salaryAmount) != null ? `${usdc(e.salaryAmount)} a month` : 'No salary set')
  : (num(e.hourlyRate) != null ? `${usdc(e.hourlyRate)} an hour` : 'No rate set'));

const blankAdd = () => ({ azmId: '', role: 'STAFF', title: '', department: '', payrollType: 'HOURLY', pay: '' });
const exactAmount = (s) => /^\d+(\.\d{1,8})?$/.test(String(s).trim());

export default function Employees() {
  const queryClient = useQueryClient();
  const { user } = useAuth() || {};
  const { permissions } = usePermission();
  const { can, unresolved, unknown } = useRights();
  // Owners and admins hold '*'; with the rights unknown the server decides what may be granted.
  const unlimited = unknown || (permissions || []).includes('*');

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [viewing, setViewing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [addForm, setAddForm] = useState(blankAdd);
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [granting, setGranting] = useState(null);
  const [grantForm, setGrantForm] = useState([]);
  const [ending, setEnding] = useState(null);

  const may = {
    read: can('employees.view'), create: can('employees.create'), update: can('employees.update'),
    terminate: can('employees.terminate'), rights: can('employees.permissions'), pay: can('payroll.process'),
  };

  const list = useQuery({
    queryKey: ['people', 'employees'],
    queryFn: async () => read(await employeeApi.list(), 'employees', 'array'),
    enabled: may.read && !unresolved, retry: false,
  });
  // The catalogue of rights and each role's defaults. Any signed-in person may read it.
  const templates = useQuery({
    queryKey: ['people', 'permission-templates'],
    queryFn: async () => {
      const res = await employeeApi.permissionTemplates();
      return { keys: read(res, 'permissionKeys', 'object'), roles: read(res, 'employeeTemplates', 'object') };
    },
    enabled: may.read && !unresolved, retry: false, staleTime: 5 * 60_000,
  });

  const catalog = useMemo(() => Object.values(templates.data?.keys || {}).flat().filter((k) => k?.key && k.key !== '*'), [templates.data]);
  const delegable = useMemo(() => new Set(catalog.filter((k) => unlimited || permissions?.includes(k.key)).map((k) => k.key)), [catalog, unlimited, permissions]);
  // A role is offered when its default rights sit within the person's own (the server refuses the rest).
  const assignableRoles = useMemo(() => {
    if (unlimited || !templates.data) return ROLES;
    return ROLES.filter(({ value }) => (templates.data.roles[value] || []).every((p) => permissions?.includes(p)));
  }, [unlimited, templates.data, permissions]);

  const employees = list.data || [];
  const shown = employees.filter((e) => {
    const q = search.trim().toLowerCase();
    const hay = `${e.user?.username || ''} ${e.user?.email || ''} ${e.title || ''} ${e.department || ''}`.toLowerCase();
    return (!q || hay.includes(q)) && (roleFilter === 'ALL' || e.role === roleFilter) && (statusFilter === 'ALL' || e.status === statusFilter);
  });
  const rated = employees.filter((e) => num(e.ratingCount) > 0);
  const avgRating = rated.length ? rated.reduce((s, e) => s + num(e.rating), 0) / rated.length : null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['people', 'employees'] });

  // ── Changes ──────────────────────────────────────────────────────────────
  const add = useMutation({
    // Pay is set only by someone with the payroll right (payroll.process);
    // without it nothing about pay is sent and the server's defaults apply.
    mutationFn: (f) => employeeApi.create({
      azmId: f.azmId.trim(), role: f.role, title: f.title.trim() || undefined, department: f.department.trim() || undefined,
      ...(may.pay
        ? { payrollType: f.payrollType, ...(f.payrollType === 'SALARY' ? { salaryAmount: f.pay.trim() || undefined } : { hourlyRate: f.pay.trim() || undefined }) }
        : {}),
    }),
    onSuccess: (res) => { toast.go(`${personName(res?.employee?.user)} was added`); setAdding(false); setAddForm(blankAdd()); refresh(); },
    onError: (e) => toast.stop(said(e, 'The person was not added.')),
  });

  const save = useMutation({
    mutationFn: async ({ person, form }) => {
      let roleChanged = false;
      if (form.role !== person.role) { await employeeApi.updateRole(person.id, form.role); roleChanged = true; }
      const changes = {};
      if ((form.title || '') !== (person.title || '')) changes.title = form.title.trim();
      if ((form.department || '') !== (person.department || '')) changes.department = form.department.trim();
      // Pay is compared only when the row carried it: a row sent without pay
      // (no payroll right) must not send defaults the server reads as a change.
      if (payKnown(person)) {
        if (form.paymentPreference !== person.paymentPreference) changes.paymentPreference = form.paymentPreference;
        if (form.payrollType !== person.payrollType) changes.payrollType = form.payrollType;
        const was = person.payrollType === 'SALARY' ? person.salaryAmount : person.hourlyRate;
        if (form.pay.trim() !== '' && num(form.pay) !== num(was)) changes[form.payrollType === 'SALARY' ? 'salaryAmount' : 'hourlyRate'] = form.pay.trim();
      }
      if (Object.keys(changes).length === 0) return { roleChanged, changed: false };
      try {
        await employeeApi.update(person.id, changes);
      } catch (e) {
        if (roleChanged) e.roleChanged = true;
        throw e;
      }
      return { roleChanged, changed: true };
    },
    onSuccess: ({ roleChanged, changed }) => {
      toast.go(roleChanged || changed ? 'Saved' : 'Nothing was changed');
      setEditing(null); refresh();
    },
    onError: (e) => {
      toast.stop(e.roleChanged ? 'The role was changed, but the rest was not saved' : 'Not saved', { description: said(e, 'The server refused the change.') });
      refresh();
    },
  });

  const setStatus = useMutation({
    mutationFn: ({ person, to }) => employeeApi.updateStatus(person.id, to),
    onSuccess: (_, { person, to }) => { toast.go(`${personName(person.user)} is ${to === 'SUSPENDED' ? 'suspended' : 'active again'}`); refresh(); },
    onError: (e) => toast.stop(said(e, 'The status was not changed.')),
  });

  const terminate = useMutation({
    mutationFn: (person) => employeeApi.remove(person.id),
    onSuccess: (_, person) => { toast.go(`${personName(person.user)} no longer works here`); setEnding(null); setViewing(null); refresh(); },
    onError: (e) => { setEnding(null); toast.stop(said(e, 'This was not done.')); },
  });

  const grant = useMutation({
    mutationFn: ({ person, keys }) => employeeApi.updatePermissions(person.id, keys),
    onSuccess: () => { toast.go('Rights saved'); setGranting(null); refresh(); },
    onError: (e) => toast.stop('Rights not saved', { description: said(e, 'The server refused the change.') }),
  });

  // ── Opening the dialogs ─────────────────────────────────────────────────
  const openEdit = (person) => {
    setEditing(person);
    setEditForm({
      role: person.role, title: person.title || '', department: person.department || '',
      payrollType: person.payrollType || 'HOURLY', paymentPreference: person.paymentPreference || 'AZAMAN_BALANCE',
      pay: String((person.payrollType === 'SALARY' ? person.salaryAmount : person.hourlyRate) ?? ''),
    });
  };
  const openRights = (person) => {
    const stored = expand(person.permissions);
    setGranting(person);
    setGrantForm(stored.filter((k) => delegable.has(k)));
  };
  const rightsState = granting ? (() => {
    const stored = expand(granting.permissions);
    const known = new Set(catalog.map((k) => k.key));
    return {
      locked: stored.filter((k) => known.has(k) && !delegable.has(k)),
      dropped: (granting.permissions || []).filter((p) => !LEGACY[p] && !known.has(p) && p !== '*'),
    };
  })() : { locked: [], dropped: [] };

  const submitAdd = (ev) => {
    ev.preventDefault();
    if (!addForm.azmId.trim()) { toast.stop('Type their Azaman username or email.'); return; }
    if (addForm.pay.trim() && !exactAmount(addForm.pay)) { toast.stop('Pay is an amount like 3.50, with up to 8 decimal places.'); return; }
    add.mutate(addForm);
  };
  const submitEdit = (ev) => {
    ev.preventDefault();
    if (editForm.pay.trim() && !exactAmount(editForm.pay)) { toast.stop('Pay is an amount like 3.50, with up to 8 decimal places.'); return; }
    save.mutate({ person: editing, form: editForm });
  };

  const menuFor = (person) => {
    const items = [];
    if (may.update) items.push(<DropdownMenuItem key="edit" onClick={() => openEdit(person)}><Edit2 size={14} /> Edit</DropdownMenuItem>);
    if (may.rights && templates.data) items.push(<DropdownMenuItem key="rights" onClick={() => openRights(person)}><KeyRound size={14} /> Rights</DropdownMenuItem>);
    if (may.terminate && (person.status === 'ACTIVE' || person.status === 'ON_LEAVE')) {
      items.push(<DropdownMenuItem key="suspend" onClick={() => setStatus.mutate({ person, to: 'SUSPENDED' })}><Ban size={14} /> Suspend</DropdownMenuItem>);
    }
    if (may.terminate && person.status === 'SUSPENDED') {
      items.push(<DropdownMenuItem key="reactivate" onClick={() => setStatus.mutate({ person, to: 'ACTIVE' })}><CheckCircle2 size={14} /> Reactivate</DropdownMenuItem>);
    }
    if (may.terminate && person.status !== 'TERMINATED') {
      items.push(<DropdownMenuItem key="end" danger onClick={() => setEnding(person)}><Trash2 size={14} /> End employment</DropdownMenuItem>);
    }
    return items;
  };

  // ── States before the list ──────────────────────────────────────────────
  const head = (
    <PageHead
      title="Employees"
      lede="Everyone who works here: their role, their pay, and what they may do in the portal."
      actions={may.read && may.create ? <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)}>Add employee</Button> : null}
    />
  );
  if (unresolved) return <div data-testid="employees">{head}<Skel style={{ height: 160 }} /></div>;
  if (!may.read) {
    return (
      <div data-testid="employees">
        {head}
        <Card><Empty icon={Shield} title="The employee list is not open to you" body="It needs the “employees.view” right. Ask the owner to add it in Settings, under Team Access." /></Card>
      </div>
    );
  }

  return (
    <div data-testid="employees" style={{ display: 'grid', gap: 22 }}>
      {head}

      <div className="i-stat-row">
        <StatCard label="People" icon={Users} loading={list.isLoading} failed={list.isError} value={employees.length} hint="Everyone on the list, past and present" />
        <StatCard label="Active" icon={CheckCircle2} loading={list.isLoading} failed={list.isError} value={employees.filter((e) => e.status === 'ACTIVE').length} tone="go" />
        <StatCard label="On leave or suspended" icon={Ban} loading={list.isLoading} failed={list.isError}
          value={employees.filter((e) => e.status === 'ON_LEAVE' || e.status === 'SUSPENDED').length} />
        <StatCard label="Average rating" icon={Star} loading={list.isLoading} failed={list.isError}
          value={avgRating == null ? 'No reviews yet' : `${avgRating.toFixed(1)} / 5`} hint={rated.length ? `From ${rated.length} reviewed ${rated.length === 1 ? 'person' : 'people'}` : null} />
      </div>

      <section className="i-section">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 240px' }}><Input icon={Search} placeholder="Search by username, email or title" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employees" /></div>
          <div style={{ width: 180 }}><Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} options={[{ value: 'ALL', label: 'Every role' }, ...ROLES]} aria-label="Role" /></div>
          <div style={{ width: 180 }}><Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={[{ value: 'ALL', label: 'Every status' }, ...STATUSES]} aria-label="Status" /></div>
        </div>

        {list.isLoading ? <Skel style={{ height: 260 }} />
          : list.isError ? <Card><Failed {...failure(list.error, { what: 'the employee list', right: 'employees.view' })} onRetry={() => list.refetch()} /></Card>
            : employees.length === 0 ? (
              <Card><Empty icon={Users} title="No one works here yet" body="Add the people who work with you by their Azaman username or email."
                action={may.create ? <Button size="sm" icon={UserPlus} onClick={() => setAdding(true)}>Add employee</Button> : null} /></Card>
            ) : shown.length === 0 ? (
              <Card><Empty icon={Search} title="No one matches" body="Try another search, role or status." /></Card>
            ) : (
              <Card flush>
                <table className="i-table" data-testid="employees-table">
                  <thead>
                    <tr><th>Person</th><th>Role</th><th>Status</th><th data-numeric>Pay (USDC)</th><th data-numeric>Rating</th><th data-numeric>Worked</th><th /></tr>
                  </thead>
                  <tbody>
                    {shown.map((e) => {
                      const st = statusOf(e.status);
                      const items = menuFor(e);
                      return (
                        <tr key={e.id} data-testid="employee-row" onClick={() => setViewing(e)} style={{ cursor: 'pointer' }}>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                              <Avatar name={personName(e.user)} size={30} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ color: 'var(--text)', fontWeight: 600, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{personName(e.user)}</div>
                                <div style={{ ...muted, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.user?.email || ''}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div style={{ color: 'var(--text)' }}>{roleLabel(e.role)}</div>
                            <div style={{ ...muted, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[e.title, e.department].filter(Boolean).join(' · ') || 'No title'}</div>
                          </td>
                          <td><Tag tone={st.tone}>{st.label}</Tag></td>
                          <td data-numeric>{payOf(e)}</td>
                          <td data-numeric>{num(e.ratingCount) > 0 ? `${num(e.rating).toFixed(1)} (${e.ratingCount})` : '—'}</td>
                          <td data-numeric>{`${num(e.totalShifts) ?? 0} shifts · ${num(e.totalHours) ?? 0} h`}</td>
                          <td style={{ textAlign: 'right' }} onClick={(ev) => ev.stopPropagation()}>
                            {items.length > 0 && (
                              <DropdownMenu trigger={<Button size="xs" variant="ghost" iconOnly icon={MoreVertical} aria-label={`Actions for ${personName(e.user)}`} />}>
                                {items}
                              </DropdownMenu>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )}
        {templates.isError && may.rights && (
          <Failed inline title="The list of rights could not be loaded just now, so rights cannot be changed here." onRetry={() => templates.refetch()} />
        )}
      </section>

      {/* ── One person ── */}
      <Dialog open={Boolean(viewing)} onClose={() => setViewing(null)} title={viewing ? personName(viewing.user) : ''} width={560}>
        {viewing && (
          <div style={{ display: 'grid', gap: 16 }} data-testid="employee-details">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Tag tone={statusOf(viewing.status).tone}>{statusOf(viewing.status).label}</Tag>
              <Tag>{roleLabel(viewing.role)}</Tag>
              {viewing.department && <Tag>{viewing.department}</Tag>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 14 }}>
              <div><div style={label}>Title</div><div style={{ color: 'var(--text)' }}>{viewing.title || '—'}</div></div>
              <div><div style={label}>Email</div><div style={{ color: 'var(--text)', overflowWrap: 'anywhere' }}>{viewing.user?.email || '—'}</div></div>
              <div><div style={label}>Pay</div><div style={{ color: 'var(--text)' }}>{payOf(viewing)}</div></div>
              <div>
                <div style={label}>Paid into</div>
                <div style={{ color: 'var(--text)' }}>{PAY_PREFERENCES[viewing.paymentPreference] || viewing.paymentPreference}</div>
                {viewing.paymentPreference && viewing.paymentPreference !== 'AZAMAN_BALANCE' && <div style={muted}>Payroll can only pay into an Azaman balance today.</div>}
              </div>
              <div><div style={label}>Joined</div><div style={{ color: 'var(--text)' }}>{dateOnly(viewing.hireDate)}</div></div>
              <div><div style={label}>Rating</div><div style={{ color: 'var(--text)' }}>{num(viewing.ratingCount) > 0 ? `${num(viewing.rating).toFixed(1)} from ${viewing.ratingCount} review${viewing.ratingCount === 1 ? '' : 's'}` : 'No reviews yet'}</div></div>
              <div><div style={label}>Worked</div><div style={{ color: 'var(--text)' }}>{num(viewing.totalShifts) ?? 0} shifts, {num(viewing.totalHours) ?? 0} hours</div></div>
              <div><div style={label}>Late / no-show</div><div style={{ color: 'var(--text)' }}>{num(viewing.lateCount) ?? 0} late · {num(viewing.noShowCount) ?? 0} missed</div></div>
              {viewing.terminationDate && <div><div style={label}>Left on</div><div style={{ color: 'var(--text)' }}>{dateOnly(viewing.terminationDate)}</div></div>}
            </div>
            {viewing.notes && <p style={muted}>{viewing.notes}</p>}
            <div>
              <div style={{ ...label, marginBottom: 6 }}>Rights</div>
              {(viewing.permissions || []).length === 0
                ? <p style={muted}>None. They can use their own worker screens only.</p>
                : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{viewing.permissions.map((p) => <Tag key={p}>{catalog.find((k) => k.key === p)?.label || p}</Tag>)}</div>}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setViewing(null)}>Close</Button>
              {may.update && <Button variant="primary" icon={Edit2} onClick={() => { const p = viewing; setViewing(null); openEdit(p); }}>Edit</Button>}
            </div>
          </div>
        )}
      </Dialog>

      {/* ── Add ── */}
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add an employee" width={520}>
        <form onSubmit={submitAdd} style={{ display: 'grid', gap: 12 }}>
          <Input label="Azaman username or email" placeholder="e.g. ama.owusu" value={addForm.azmId} onChange={(e) => setAddForm({ ...addForm, azmId: e.target.value })} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Select label="Role" value={addForm.role} onChange={(e) => setAddForm({ ...addForm, role: e.target.value })} options={assignableRoles} hint="Sets their starting rights" />
            <Input label="Job title" placeholder="e.g. Head chef" value={addForm.title} onChange={(e) => setAddForm({ ...addForm, title: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Input label="Department" placeholder="e.g. Kitchen" value={addForm.department} onChange={(e) => setAddForm({ ...addForm, department: e.target.value })} />
            {may.pay && <Select label="Pay" value={addForm.payrollType} onChange={(e) => setAddForm({ ...addForm, payrollType: e.target.value })} options={PAY_TYPES} />}
          </div>
          {may.pay
            ? <Input label={addForm.payrollType === 'SALARY' ? 'Salary a month (USDC)' : 'Rate an hour (USDC)'} inputMode="decimal" placeholder="0.00" value={addForm.pay} onChange={(e) => setAddForm({ ...addForm, pay: e.target.value })} />
            : <p style={muted} data-testid="add-pay-no-right">Pay is set by someone with the payroll right (“payroll.process”).</p>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={add.isPending}>Add employee</Button>
          </div>
        </form>
      </Dialog>

      {/* ── Edit ── */}
      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `Edit ${personName(editing.user)}` : ''} width={520}>
        {editing && editForm && (
          <form onSubmit={submitEdit} style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {may.rights
                ? <Select label="Role" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                    options={assignableRoles.some((r) => r.value === editing.role) ? assignableRoles : [{ value: editing.role, label: roleLabel(editing.role) }, ...assignableRoles]}
                    hint="A new role resets their rights to the role's own" />
                : <Input label="Role" value={roleLabel(editing.role)} readOnly hint="Changing a role needs “employees.permissions”" />}
              <Input label="Job title" value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Input label="Department" value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })} />
              {payKnown(editing) && (
                <Select label="Paid into" value={editForm.paymentPreference} onChange={(e) => setEditForm({ ...editForm, paymentPreference: e.target.value })}
                  options={[...new Set(['AZAMAN_BALANCE', editing.paymentPreference || 'AZAMAN_BALANCE'])].map((v) => ({ value: v, label: PAY_PREFERENCES[v] || v }))}
                  hint="Payroll can only pay into an Azaman balance today" />
              )}
            </div>
            {!payKnown(editing) ? (
              <p style={muted}>Pay is shown to payroll staff only.</p>
            ) : may.pay && editing.userId !== user?.id ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Select label="Pay" value={editForm.payrollType} onChange={(e) => setEditForm({ ...editForm, payrollType: e.target.value, pay: '' })} options={PAY_TYPES} />
                <Input label={editForm.payrollType === 'SALARY' ? 'Salary a month (USDC)' : 'Rate an hour (USDC)'} inputMode="decimal" value={editForm.pay} onChange={(e) => setEditForm({ ...editForm, pay: e.target.value })} />
              </div>
            ) : (
              <p style={muted}>Pay: {payOf(editing)}. {editing.userId === user?.id ? 'No one changes their own pay; the owner does.' : 'Changing pay needs the “payroll.process” right.'}</p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={save.isPending}>Save</Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* ── Rights ── */}
      <Dialog open={Boolean(granting)} onClose={() => setGranting(null)} title={granting ? `Rights for ${personName(granting.user)}` : ''} width={620}>
        {granting && (
          <div style={{ display: 'grid', gap: 14 }}>
            {!unlimited && <p style={muted}>You can only give rights you hold yourself.</p>}
            <div style={{ display: 'grid', gap: 14, maxHeight: '52vh', overflowY: 'auto', paddingRight: 4 }}>
              {Object.entries(templates.data?.keys || {}).map(([group, keys]) => {
                const mine = keys.filter((k) => delegable.has(k.key));
                if (mine.length === 0) return null;
                return (
                  <Card key={group}>
                    <CardHead><div style={label}>{keys[0]?.module || group}</div></CardHead>
                    <CardBody style={{ display: 'grid', gap: 8 }}>
                      {mine.map((k) => (
                        <label key={k.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
                          <span><span style={{ color: 'var(--text)', font: '560 13px/1.3 var(--font)' }}>{k.label}</span> <span style={{ ...muted, fontFamily: 'var(--mono)' }}>{k.key}</span></span>
                          <Switch checked={grantForm.includes(k.key)} onChange={(on) => setGrantForm((f) => (on ? [...new Set([...f, k.key])] : f.filter((x) => x !== k.key)))} />
                        </label>
                      ))}
                    </CardBody>
                  </Card>
                );
              })}
            </div>
            {rightsState.locked.length > 0 && (
              <div>
                <div style={{ ...label, marginBottom: 6 }}>Given by the owner, beyond your own rights</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{rightsState.locked.map((p) => <Tag key={p}>{p}</Tag>)}</div>
                <p style={{ ...muted, marginTop: 6 }}>They stay as they are when you save.</p>
              </div>
            )}
            {rightsState.dropped.length > 0 && (
              <p style={muted}>Old names that grant nothing ({rightsState.dropped.join(', ')}) are cleared when you save.</p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setGranting(null)}>Cancel</Button>
              <Button variant="primary" busy={grant.isPending} onClick={() => grant.mutate({ person: granting, keys: [...new Set([...grantForm, ...rightsState.locked])] })}>Save rights</Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* ── End employment ── */}
      <Dialog open={Boolean(ending)} onClose={() => setEnding(null)} title="End this employment?">
        {ending && (
          <div style={{ display: 'grid', gap: 12 }}>
            <p style={muted}>{personName(ending.user)} will be marked as having left and lose every right in the portal. Their record, shifts and pay history stay.</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="ghost" onClick={() => setEnding(null)}>Keep them</Button>
              <Button variant="danger" busy={terminate.isPending} onClick={() => terminate.mutate(ending)}>End employment</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
