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
 *   - pay is agreed in cedis and kept as typed: `salaryAmountGhs` a month or `hourlyRateGhs` an
 *     hour. Somebody added before that has only the USDC figure, shown as about so many cedis.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban, CheckCircle2, Edit2, KeyRound, MoreVertical, Search, Shield, Star, Trash2, UserPlus, Users,
} from '@/components/icons';

import { employeeApi } from '@/lib/marketplaceApi';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import {
  Avatar, Button, Card, CardBody, CardHead, Dialog, DropdownMenu, DropdownMenuItem, Empty, Failed, Input, PageHead, Select, Skel, StatCard, Switch, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { dateOnly, failure, ghs, num, personName, read, said, usdc, useRights } from '@/lib/peopleKit';
import { useCediRate } from '@/lib/CediRate';
import { cediInput, isCediInput } from '@/lib/cedi';
import { LEGACY_RIGHTS, expandRights } from '@/lib/teamAuthority';
import { businessTypeOf } from '@/lib/capabilities';
import { mayManage } from '@/lib/teamAuthority';

// The EmployeeRole enum minus OWNER, which is never assignable (employeeService.js:23-31).
const ROLES = [
  { value: 'MANAGER', label: 'Manager' }, { value: 'SUPERVISOR', label: 'Supervisor' }, { value: 'STAFF', label: 'Staff' },
  { value: 'DRIVER', label: 'Driver' }, { value: 'HOUSEKEEPER', label: 'Housekeeper' }, { value: 'WAITER', label: 'Waiter' },
  { value: 'CHEF', label: 'Chef' }, { value: 'RECEPTIONIST', label: 'Receptionist' }, { value: 'CONCIERGE', label: 'Concierge' },
  { value: 'SECURITY', label: 'Security' }, { value: 'CASHIER', label: 'Cashier' },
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

// Rows saved before the dotted keys keep old names; the server reads them as
// the dotted keys (src/lib/teamAuthority.js, one copy for the portal).
const LEGACY = LEGACY_RIGHTS;
const expand = expandRights;

// One line that stops at the cell's edge.
const clip = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const actions = { display: 'flex', justifyContent: 'flex-end', gap: 8 };
const pair = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 };

/**
 * Whether this row carries pay. The server sends pay (type, amounts, where it
 * is paid into) only to those holding a payroll right; for anyone else the
 * fields are absent, which is not the same as "no rate set".
 */
const payKnown = (e) => Boolean(e) && Object.prototype.hasOwnProperty.call(e, 'payrollType');

/** What someone is paid: the cedis agreed, else the older USDC figure at `rate`. */
const payOf = (e, rate) => {
  if (!payKnown(e)) return 'Shown to payroll staff only';
  const salary = e.payrollType === 'SALARY';
  const [agreed, older] = salary ? [e.salaryAmountGhs, e.salaryAmount] : [e.hourlyRateGhs, e.hourlyRate];
  if (num(agreed) == null && num(older) == null) return salary ? 'No salary set' : 'No rate set';
  return `${num(agreed) != null ? ghs(agreed) : usdc(older, rate)} ${salary ? 'a month' : 'an hour'}`;
};
/** The same pay as the field of the form: exact when it was agreed in cedis. */
const payInField = (e, rate) => {
  if (!payKnown(e)) return '';
  const salary = e.payrollType === 'SALARY';
  const agreed = num(salary ? e.salaryAmountGhs : e.hourlyRateGhs);
  return agreed != null ? agreed.toFixed(2) : cediInput(salary ? e.salaryAmount : e.hourlyRate, rate);
};

const blankAdd = () => ({ azmId: '', role: 'STAFF', title: '', department: '', payrollType: 'HOURLY', pay: '' });
const payField = (type) => (type === 'SALARY' ? 'salaryGhs' : 'hourlyRateGhs');
const PAY_FORMAT = 'Give the pay in cedis, like 25 or 25.50.';
/** Whether the server says it took the pay sent in cedis. One that does not know the fields says nothing. */
const payTaken = (res, sent) => ['salaryGhs', 'hourlyRateGhs'].every((k) => sent[k] === undefined || Number(res?.entered?.[k] ?? NaN) === Number(sent[k]));

/** Pay typed in cedis, and kept in cedis as typed. */
function PayInput({ type, ...rest }) {
  return <Input label={type === 'SALARY' ? 'Salary a month (GH₵)' : 'Rate an hour (GH₵)'} inputMode="decimal" placeholder="0.00" {...rest} />;
}

export default function Employees() {
  const queryClient = useQueryClient();
  const { rate } = useCediRate();
  const { user, bizProfile } = useAuth() || {};
  const kind = businessTypeOf(bizProfile);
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
    return ROLES.filter(({ value }) => {
      const defaults = templates.data?.roles?.[value];
      // Old servers have no cashier role. Never infer empty rights for a missing template.
      if (value === 'CASHIER' && !Array.isArray(defaults)) return false;
      return unlimited || (Array.isArray(defaults) && defaults.every((p) => permissions?.includes(p)));
    });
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
    mutationFn: async (f) => {
      const body = {
        azmId: f.azmId.trim(), role: f.role, title: f.title.trim() || undefined, department: f.department.trim() || undefined,
        ...(may.pay ? { payrollType: f.payrollType, [payField(f.payrollType)]: f.pay.trim() || undefined } : {}),
      };
      const res = await employeeApi.create(body);
      return { res, paySaved: payTaken(res, body) };
    },
    onSuccess: ({ res, paySaved }) => {
      const who = personName(res?.employee?.user);
      if (paySaved) toast.go(`${who} was added`);
      else toast.stop(`${who} was added, but their pay was not saved`, { description: 'Open them and set the pay again.' });
      setAdding(false); setAddForm(blankAdd()); refresh();
    },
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
        // Compared with the cedis the form opened with, so a moved rate is not a change of pay.
        if (form.pay.trim() !== '' && (form.payrollType !== person.payrollType || num(form.pay) !== num(form.payWas))) changes[payField(form.payrollType)] = form.pay.trim();
      }
      if (Object.keys(changes).length === 0) return { roleChanged, changed: false };
      let paySaved;
      try {
        paySaved = payTaken(await employeeApi.update(person.id, changes), changes);
      } catch (e) {
        if (roleChanged) e.roleChanged = true;
        throw e;
      }
      return { roleChanged, changed: true, paySaved };
    },
    onSuccess: ({ roleChanged, changed, paySaved = true }) => {
      if (!paySaved) toast.stop('The pay was not saved', { description: 'Everything else was. Try the pay again later.' });
      else toast.go(roleChanged || changed ? 'Saved' : 'Nothing was changed');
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
    const pay = payInField(person, rate);
    setEditForm({
      role: person.role, title: person.title || '', department: person.department || '',
      payrollType: person.payrollType || 'HOURLY', paymentPreference: person.paymentPreference || 'AZAMAN_BALANCE',
      pay, payWas: pay,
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

  // Describe incomplete tool access without granting anything automatically.
  const proposed = new Set([...grantForm, ...rightsState.locked]);
  const advice = [];
  if (kind === 'TRANSIT' && proposed.has('transit.manifests.view') && !proposed.has('transit.trips.view')) {
    advice.push('To choose a trip in Manifests, also give View trips (transit.trips.view).');
  }
  if (['RETAIL', 'RESTAURANT', 'FUEL'].includes(kind) && proposed.has('orders.manage') &&
      !['retail.view', 'retail.manage', 'restaurant.menu.view', 'restaurant.menu.manage'].some((key) => proposed.has(key))) {
    advice.push(kind === 'RESTAURANT'
      ? 'To load dishes at the till, also give View menu (restaurant.menu.view).'
      : 'To load products at the till, also give View retail (retail.view). This includes stock and supplier information.');
  }
  if (kind === 'HOTEL' && proposed.has('hotel.front_desk.manage') && !proposed.has('hotel.rooms.view')) {
    advice.push('To load rooms at the front desk, also give View rooms (hotel.rooms.view).');
  }

  const submitAdd = (ev) => {
    ev.preventDefault();
    if (!addForm.azmId.trim()) { toast.stop('Type their Azaman username or email.'); return; }
    if (addForm.pay.trim() && !isCediInput(addForm.pay)) { toast.stop(PAY_FORMAT); return; }
    add.mutate(addForm);
  };
  const submitEdit = (ev) => {
    ev.preventDefault();
    if (editForm.pay.trim() && !isCediInput(editForm.pay)) { toast.stop(PAY_FORMAT); return; }
    save.mutate({ person: editing, form: editForm });
  };

  // Whom this person may act on, as the server decides it (assertMayManage):
  // not anyone holding a right they lack, and never their own role, rights or
  // status. Their own record they may edit (pay excepted). The server refuses
  // the rest, so it is not offered.
  const actor = { userId: user?.id, rights: permissions || [], unknown };
  const menuFor = (person) => {
    const own = person.userId != null && user?.id != null && String(person.userId) === String(user.id);
    const manageable = mayManage(person, actor);
    if (!manageable && !own) return [];
    const items = [];
    if (may.update) items.push(<DropdownMenuItem key="edit" onClick={() => openEdit(person)}><Edit2 size={16} strokeWidth={1.75} /> Edit</DropdownMenuItem>);
    if (manageable && may.rights && templates.data) items.push(<DropdownMenuItem key="rights" onClick={() => openRights(person)}><KeyRound size={16} strokeWidth={1.75} /> Rights</DropdownMenuItem>);
    if (manageable && may.terminate && (person.status === 'ACTIVE' || person.status === 'ON_LEAVE')) {
      items.push(<DropdownMenuItem key="suspend" onClick={() => setStatus.mutate({ person, to: 'SUSPENDED' })}><Ban size={16} strokeWidth={1.75} /> Suspend</DropdownMenuItem>);
    }
    if (manageable && may.terminate && person.status === 'SUSPENDED') {
      items.push(<DropdownMenuItem key="reactivate" onClick={() => setStatus.mutate({ person, to: 'ACTIVE' })}><CheckCircle2 size={16} strokeWidth={1.75} /> Reactivate</DropdownMenuItem>);
    }
    if (manageable && may.terminate && person.status !== 'TERMINATED') {
      items.push(<DropdownMenuItem key="end" danger onClick={() => setEnding(person)}><Trash2 size={16} strokeWidth={1.75} /> End employment</DropdownMenuItem>);
    }
    return items;
  };

  // ── States before the list ──────────────────────────────────────────────
  const head = (
    <PageHead
      title="Employees"
      lede="Everyone who works here: their role, their pay, and what they may do in the portal."
      actions={may.read && may.create ? <Button variant="primary" style={{ minHeight: 48 }} icon={UserPlus} onClick={() => setAdding(true)}>Add employee</Button> : null}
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
    <div data-testid="employees">
      {head}

      <div className="i-stack i-stack--lg">
        <div className="i-stat-row">
          <StatCard label="People" icon={Users} loading={list.isLoading} failed={list.isError} value={employees.length} hint="Everyone on the list, past and present" />
          <StatCard label="Active" icon={CheckCircle2} loading={list.isLoading} failed={list.isError} value={employees.filter((e) => e.status === 'ACTIVE').length} tone="go" />
          <StatCard label="On leave or suspended" icon={Ban} loading={list.isLoading} failed={list.isError}
            value={employees.filter((e) => e.status === 'ON_LEAVE' || e.status === 'SUSPENDED').length} />
          <StatCard label="Average rating" icon={Star} loading={list.isLoading} failed={list.isError}
            value={avgRating == null ? 'No reviews yet' : `${avgRating.toFixed(1)} / 5`} hint={rated.length ? `From ${rated.length} reviewed ${rated.length === 1 ? 'person' : 'people'}` : null} />
        </div>

        {/* One column no wider than the page: a wide table scrolls inside its card. */}
        <section className="i-section" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="i-toolbar">
            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
              <Input label="Search" icon={Search} placeholder="Search by username, email or title" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search employees" />
            </div>
            <div style={{ flex: '0 1 200px', minWidth: 150 }}>
              <Select label="Role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} options={[{ value: 'ALL', label: 'Every role' }, ...ROLES]} aria-label="Role" />
            </div>
            <div style={{ flex: '0 1 200px', minWidth: 150 }}>
              <Select label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={[{ value: 'ALL', label: 'Every status' }, ...STATUSES]} aria-label="Status" />
            </div>
          </div>

          {list.isLoading ? <Skel style={{ height: 260 }} />
            : list.isError ? <Card><Failed {...failure(list.error, { what: 'the employee list', right: 'employees.view' })} onRetry={() => list.refetch()} /></Card>
              : employees.length === 0 ? (
                <Card><Empty icon={Users} title="No one works here yet" body="Add the people who work with you by their Azaman username or email."
                  action={may.create ? <Button icon={UserPlus} onClick={() => setAdding(true)}>Add employee</Button> : null} /></Card>
              ) : shown.length === 0 ? (
                <Card><Empty icon={Search} title="No one matches" body="Try another search, role or status." /></Card>
              ) : (
                <Card>
                  <div className="i-table-wrap">
                    <table className="i-table" data-testid="employees-table">
                      <thead>
                        <tr><th>Person</th><th>Role</th><th>Status</th><th data-numeric>Pay</th><th data-numeric>Rating</th><th data-numeric>Worked</th><th style={{ right: 0, zIndex: 3 }}>Actions</th></tr>
                      </thead>
                      <tbody>
                        {shown.map((e) => {
                          const st = statusOf(e.status);
                          const items = menuFor(e);
                          return (
                            <tr key={e.id} data-testid="employee-row" onClick={() => setViewing(e)} style={{ cursor: 'pointer' }}>
                              <td style={{ paddingBlock: 10 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                  <Avatar name={personName(e.user)} size={32} />
                                  <div style={{ minWidth: 0 }}>
                                    <button type="button" className="i-row-button" style={{ maxWidth: 240, ...clip }} onClick={(ev) => { ev.stopPropagation(); setViewing(e); }}>{personName(e.user)}</button>
                                    <div className="i-small" style={{ maxWidth: 240, ...clip }}>{e.user?.email || ''}</div>
                                  </div>
                                </div>
                              </td>
                              <td style={{ paddingBlock: 10 }}>
                                <div style={{ color: 'var(--text)' }}>{roleLabel(e.role)}</div>
                                <div className="i-small" style={{ maxWidth: 220, ...clip }}>{[e.title, e.department].filter(Boolean).join(' · ') || 'No title'}</div>
                              </td>
                              <td><Tag tone={st.tone}>{st.label}</Tag></td>
                              <td data-numeric>{payOf(e, rate)}</td>
                              <td data-numeric>{num(e.ratingCount) > 0 ? `${num(e.rating).toFixed(1)} (${e.ratingCount})` : '—'}</td>
                              <td data-numeric style={{ whiteSpace: 'nowrap' }}>{`${num(e.totalShifts) ?? '—'} shifts · ${num(e.totalHours) ?? '—'} h`}</td>
                              <td style={{ textAlign: 'right', width: 1, position: 'sticky', right: 0, background: 'var(--surface)' }} onClick={(ev) => ev.stopPropagation()}>
                                {items.length > 0 && (
                                  <DropdownMenu trigger={<Button size="sm" variant="ghost" iconOnly style={{ width: 48, height: 48 }} icon={MoreVertical} aria-label={`Actions for ${personName(e.user)}`} />}>
                                    {items}
                                  </DropdownMenu>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
          {templates.isError && may.rights && (
            <Failed inline title="The list of rights could not be loaded just now, so rights cannot be changed here." onRetry={() => templates.refetch()} />
          )}
        </section>
      </div>

      {/* ── One person ── */}
      <Dialog open={Boolean(viewing)} onClose={() => setViewing(null)} title={viewing ? personName(viewing.user) : ''} width={560}>
        {viewing && (
          <div className="i-stack" style={{ gap: 20 }} data-testid="employee-details">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Tag tone={statusOf(viewing.status).tone}>{statusOf(viewing.status).label}</Tag>
              <Tag>{roleLabel(viewing.role)}</Tag>
              {viewing.department && <Tag>{viewing.department}</Tag>}
            </div>
            <dl className="i-kv">
              <dt>Title</dt><dd>{viewing.title || '—'}</dd>
              <dt>Email</dt><dd>{viewing.user?.email || '—'}</dd>
              <dt>Pay</dt><dd className="i-num">{payOf(viewing, rate)}</dd>
              <dt>Paid into</dt>
              <dd>
                {PAY_PREFERENCES[viewing.paymentPreference] || viewing.paymentPreference}
                {viewing.paymentPreference && viewing.paymentPreference !== 'AZAMAN_BALANCE' && <div className="i-small">Payroll can only pay into an Azaman balance today.</div>}
              </dd>
              <dt>Joined</dt><dd>{dateOnly(viewing.hireDate)}</dd>
              <dt>Rating</dt><dd className="i-num">{num(viewing.ratingCount) > 0 ? `${num(viewing.rating).toFixed(1)} from ${viewing.ratingCount} review${viewing.ratingCount === 1 ? '' : 's'}` : 'No reviews yet'}</dd>
              <dt>Worked</dt><dd className="i-num">{num(viewing.totalShifts) ?? '—'} shifts, {num(viewing.totalHours) ?? '—'} hours</dd>
              <dt>Late / no-show</dt><dd className="i-num">{num(viewing.lateCount) ?? '—'} late · {num(viewing.noShowCount) ?? '—'} missed</dd>
              {viewing.terminationDate && <><dt>Left on</dt><dd>{dateOnly(viewing.terminationDate)}</dd></>}
            </dl>
            {viewing.notes && <p className="i-text">{viewing.notes}</p>}
            <div style={{ display: 'grid', gap: 8 }}>
              <p className="i-caption">Rights</p>
              {(viewing.permissions || []).length === 0
                ? <p className="i-muted">None. They can use their own worker screens only.</p>
                : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{viewing.permissions.map((p) => <Tag key={p}>{catalog.find((k) => k.key === p)?.label || p}</Tag>)}</div>}
            </div>
            <div style={actions}>
              <Button variant="ghost" onClick={() => setViewing(null)}>Close</Button>
              {may.update && <Button variant="primary" icon={Edit2} onClick={() => { const p = viewing; setViewing(null); openEdit(p); }}>Edit</Button>}
            </div>
          </div>
        )}
      </Dialog>

      {/* ── Add ── */}
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add an employee" width={520}>
        <form onSubmit={submitAdd} className="i-stack" style={{ gap: 14 }}>
          <Input label="Azaman username or email" placeholder="e.g. ama.owusu" value={addForm.azmId} onChange={(e) => setAddForm({ ...addForm, azmId: e.target.value })} />
          <div style={pair}>
            <Select label="Role" value={addForm.role} onChange={(e) => setAddForm({ ...addForm, role: e.target.value })} options={assignableRoles} hint={addForm.role === 'CASHIER' ? 'Restaurant till rights include menu, kitchen and room charges. Check Rights before assigning shop stock duties.' : 'Sets their starting rights'} />
            <Input label="Job title" placeholder="e.g. Head chef" value={addForm.title} onChange={(e) => setAddForm({ ...addForm, title: e.target.value })} />
          </div>
          <div style={pair}>
            <Input label="Department" placeholder="e.g. Kitchen" value={addForm.department} onChange={(e) => setAddForm({ ...addForm, department: e.target.value })} />
            {may.pay && <Select label="Pay" value={addForm.payrollType} onChange={(e) => setAddForm({ ...addForm, payrollType: e.target.value })} options={PAY_TYPES} />}
          </div>
          {may.pay
            ? <PayInput type={addForm.payrollType} value={addForm.pay} onChange={(e) => setAddForm({ ...addForm, pay: e.target.value })} />
            : <p className="i-small" data-testid="add-pay-no-right">Pay is set by someone with the payroll right (“payroll.process”).</p>}
          <div style={actions}>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={add.isPending}>Add employee</Button>
          </div>
        </form>
      </Dialog>

      {/* ── Edit ── */}
      <Dialog open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `Edit ${personName(editing.user)}` : ''} width={520}>
        {editing && editForm && (
          <form onSubmit={submitEdit} className="i-stack" style={{ gap: 14 }}>
            <div style={pair}>
              {may.rights
                ? <Select label="Role" value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                    options={assignableRoles.some((r) => r.value === editing.role) ? assignableRoles : [{ value: editing.role, label: roleLabel(editing.role) }, ...assignableRoles]}
                    hint="A new role resets their rights to the role's own" />
                : <Input label="Role" value={roleLabel(editing.role)} readOnly hint="Changing a role needs “employees.permissions”" />}
              <Input label="Job title" value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} />
            </div>
            <div style={pair}>
              <Input label="Department" value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })} />
              {payKnown(editing) && (
                <Select label="Paid into" value={editForm.paymentPreference} onChange={(e) => setEditForm({ ...editForm, paymentPreference: e.target.value })}
                  options={[...new Set(['AZAMAN_BALANCE', editing.paymentPreference || 'AZAMAN_BALANCE'])].map((v) => ({ value: v, label: PAY_PREFERENCES[v] || v }))}
                  hint="Payroll can only pay into an Azaman balance today" />
              )}
            </div>
            {!payKnown(editing) ? (
              <p className="i-small">Pay is shown to payroll staff only.</p>
            ) : may.pay && editing.userId !== user?.id ? (
              <div style={pair}>
                <Select label="Pay" value={editForm.payrollType} onChange={(e) => setEditForm({ ...editForm, payrollType: e.target.value, pay: '' })} options={PAY_TYPES} />
                <PayInput type={editForm.payrollType} value={editForm.pay} onChange={(e) => setEditForm({ ...editForm, pay: e.target.value })} />
              </div>
            ) : (
              <p className="i-small">Pay: {payOf(editing, rate)}. {editing.userId === user?.id ? 'No one changes their own pay; the owner does.' : 'Changing pay needs the “payroll.process” right.'}</p>
            )}
            <div style={actions}>
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="primary" busy={save.isPending}>Save</Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* ── Rights ── */}
      <Dialog open={Boolean(granting)} onClose={() => setGranting(null)} title={granting ? `Rights for ${personName(granting.user)}` : ''} width={620}>
        {granting && (
          <div className="i-stack">
            <div role="status">{advice.map((hint) => <p className="i-small" key={hint}>{hint}</p>)}</div>
            {!unlimited && <p className="i-muted">You can only give rights you hold yourself.</p>}
            <div style={{ display: 'grid', gap: 12, maxHeight: '52vh', overflowY: 'auto', paddingRight: 4 }}>
              {Object.entries(templates.data?.keys || {}).map(([group, keys]) => {
                const mine = keys.filter((k) => delegable.has(k.key));
                if (mine.length === 0) return null;
                return (
                  <Card key={group}>
                    <CardHead>{keys[0]?.module || group}</CardHead>
                    <CardBody style={{ paddingBlock: 8 }}>
                      <div className="i-rows">
                        {mine.map((k) => (
                          <label key={k.key} className="i-row" style={{ cursor: 'pointer', minHeight: 52, paddingBlock: 10 }}>
                            <span className="i-row__main">
                              <span className="i-row__title">{k.label}</span>
                              <span className="i-code" style={{ color: 'var(--text-2)' }}>{k.key}</span>
                            </span>
                            <span className="i-row__end">
                              <Switch label={k.label} checked={grantForm.includes(k.key)} onChange={(on) => setGrantForm((f) => (on ? [...new Set([...f, k.key])] : f.filter((x) => x !== k.key)))} />
                            </span>
                          </label>
                        ))}
                      </div>
                    </CardBody>
                  </Card>
                );
              })}
            </div>
            {rightsState.locked.length > 0 && (
              <div style={{ display: 'grid', gap: 8 }}>
                <p className="i-caption">Given by the owner, beyond your own rights</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{rightsState.locked.map((p) => <Tag key={p}><span className="i-code">{p}</span></Tag>)}</div>
                <p className="i-small">They stay as they are when you save.</p>
              </div>
            )}
            {rightsState.dropped.length > 0 && (
              <p className="i-small">Old names that grant nothing ({rightsState.dropped.join(', ')}) are cleared when you save.</p>
            )}
            <div style={actions}>
              <Button variant="ghost" onClick={() => setGranting(null)}>Cancel</Button>
              <Button variant="primary" busy={grant.isPending} onClick={() => grant.mutate({ person: granting, keys: [...new Set([...grantForm, ...rightsState.locked])] })}>Save rights</Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* ── End employment ── */}
      <Dialog open={Boolean(ending)} onClose={() => setEnding(null)} title="End this employment?">
        {ending && (
          <div className="i-stack">
            <p className="i-text">{personName(ending.user)} will be marked as having left and lose every right in the portal. Their record, shifts and pay history stay.</p>
            <div style={actions}>
              <Button variant="ghost" onClick={() => setEnding(null)}>Keep them</Button>
              <Button variant="danger" busy={terminate.isPending} onClick={() => terminate.mutate(ending)}>End employment</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
