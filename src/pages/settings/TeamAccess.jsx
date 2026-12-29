// src/pages/settings/TeamAccess.jsx
// Settings, Team access: who works for the business, what each person may do,
// and (with the right) adding people, changing roles and removing access.
//
// GET /api/business-os/employees (employees.view) answers each row with the
// employee's own columns and `user: { id, username, displayName, azamanId }`; the row has no
// name or email of its own. Roles are the EmployeeRole enum (MANAGER, SUPERVISOR,
// STAFF, WAITER...); statuses ACTIVE, SUSPENDED, ON_LEAVE, TERMINATED. Removing
// someone marks them TERMINATED; they stay on the list. A role change needs
// employees.permissions (PATCH .../role), as does editing rights; a grant of '*'
// is always refused for an employee.
//
// A role change resets the person's rights to the new role's own (the server
// reseeds them), so it is confirmed first, naming the rights that would be
// lost. Only what the person making the change may grant is offered: roles
// whose rights they hold, and rights they hold (the server refuses the rest).
// Nobody is added until the roles and their rights are known: a failed read
// would otherwise add the person with no rights at all. Nor is anyone told
// they cannot add people while their own rights are still loading.
//
// A role change, removal, or someone else's rights need the right to manage
// that person, as the server checks it (src/lib/teamAuthority.js): never the
// editor's own role, and nothing for someone holding a right the editor lacks.
// The editor may still narrow their own rights (the server allows it).
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Pencil, Trash2, UserPlus, Users } from '@/components/icons';
import { businessOSEmployees, businessOS } from '@/lib/api';
import { Avatar, Card, Button, Input, Tag, Dialog, Empty, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useMay, plainError } from '@/lib/growthShared';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { mayManage } from '@/lib/teamAuthority';
import { personDetail, personName } from '@/lib/peopleKit';

// Employee roles as the server names them (MANAGER, WAITER...): shown in words.
export const roleLabel = (role) => String(role || '')
  .toLowerCase().split('_').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');

const STATUS_TONE = { SUSPENDED: 'hold', ON_LEAVE: 'neutral', TERMINATED: 'stop' };
const STATUS_WORDS = { SUSPENDED: 'Suspended', ON_LEAVE: 'On leave', TERMINATED: 'No longer on the team' };
const MANAGEMENT = new Set(['OWNER', 'MANAGER', 'SUPERVISOR']);

const nameOf = (emp) => (emp.user?.username ? personName(emp.user) : 'this person');
// A group of rights as the server keys it ("hotel_rooms"), said in words ("Hotel rooms").
const groupWords = (group) => { const s = String(group || '').replace(/[_.]/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };

function Row({
  emp, canRole, canRemove, canRights, roles, onRole, onRemove, expanded, onExpand, catalog, templates, onSave, savingId, grantable, manageable, mine,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState([]);
  const [reviewedVersion, setReviewedVersion] = useState();
  const [conflict, setConflict] = useState(false);
  const stale = conflict || (editing && reviewedVersion !== emp.rightsVersion);
  const [error, setError] = useState(null);
  const name = nameOf(emp);
  const gone = emp.status === 'TERMINATED';
  const rights = emp.permissions || [];
  const saving = savingId === emp.id;

  const startEdit = () => {
    setDraft([...rights]);
    setReviewedVersion(emp.rightsVersion);
    setConflict(false);
    setError(null);
    setEditing(true);
  };
  const save = async () => {
    if (stale || saving) return;
    setError(null);
    try { await onSave(emp.id, draft, reviewedVersion); setEditing(false); }
    catch (e) {
      if (e?.code === 'RIGHTS_CHANGED') setConflict(true);
      else setError(plainError(e, 'Azaman refused this change.'));
    }
  };

  return (
    <div className="i-row" style={{ display: 'block', padding: '14px 20px', opacity: gone ? 0.65 : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Avatar name={name} size={36} />
        <div style={{ flex: 1, minWidth: 160, display: 'grid', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="i-row__title">{name}</span>
            <Tag>{roleLabel(emp.role)}</Tag>
            {STATUS_WORDS[emp.status] && <Tag tone={STATUS_TONE[emp.status]}>{STATUS_WORDS[emp.status]}</Tag>}
          </div>
          <div className="i-row__meta" style={{ overflowWrap: 'anywhere' }}>{[personDetail(emp.user), emp.title].filter(Boolean).join(' · ')}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {rights.length > 0 && <Button size="sm" variant="ghost" onClick={() => onExpand(emp.id)}>{expanded ? 'Hide rights' : `${rights.length} rights`}</Button>}
          {/* Rights: of anyone the editor may manage, and their own (the server lets them narrow those). */}
          {canRights && (manageable || mine) && emp.role !== 'OWNER' && !gone && !editing && (
            <Button size="sm" variant="ghost" iconOnly icon={Pencil} onClick={startEdit} aria-label={`Edit permissions for ${name}`} title="Edit rights (needs employees.permissions)" />
          )}
          {/* Role and removal: never their own record, nor anyone holding a right they do not. */}
          {canRole && manageable && emp.role !== 'OWNER' && !gone && (
            <select
              className="i-input" value={emp.role} onChange={(e) => onRole(emp.id, e.target.value)} aria-label={`Role of ${name}`}
              style={{ width: 'auto', height: 32, fontSize: 13, cursor: 'pointer', appearance: 'auto' }}
            >
              {roles.includes(emp.role) ? null : <option value={emp.role} disabled>{roleLabel(emp.role)}</option>}
              {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
          )}
          {canRemove && manageable && emp.role !== 'OWNER' && !gone && <Button size="sm" variant="ghost" iconOnly icon={Trash2} onClick={() => onRemove(emp)} aria-label={`Remove ${name}`} />}
        </div>
      </div>

      {expanded && !editing && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {rights.map((p) => <Tag key={p}><span className="i-code">{p}</span></Tag>)}
        </div>
      )}

      {editing && (
        <div data-testid={`perms-editor-${emp.id}`} style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--line)', display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <span className="i-h3">Edit rights for {name}</span>
            <span className="i-small i-num">{draft.length} rights</span>
          </div>
          {Object.keys(templates).length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span className="i-small" style={{ marginRight: 2 }}>Start from</span>
              {Object.entries(templates).filter(([role]) => roles.includes(role)).map(([role, list]) => (
                <Button key={role} size="sm" disabled={saving} onClick={() => { setDraft([...list]); setError(null); }}>{roleLabel(role)}</Button>
              ))}
            </div>
          )}
          <div style={{ display: 'grid', gap: 14, maxHeight: 280, overflowY: 'auto', paddingRight: 4 }}>
            {Object.entries(catalog).map(([group, keys]) => (
              <div key={group} style={{ display: 'grid', gap: 6 }}>
                <p className="i-caption">{groupWords(group)}</p>
                <div style={{ display: 'grid', gap: '6px 12px', gridTemplateColumns: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))' }}>
                  {keys.map((k) => {
                    // A right the person editing does not hold is shown, never offered.
                    const mine = grantable(k.key);
                    return (
                      <label key={k.key} className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)', opacity: mine ? 1 : 0.55, cursor: mine ? 'pointer' : 'default' }}
                        title={mine ? k.key : `${k.key}: you do not hold this right, so you cannot give or take it`}>
                        <input
                          type="checkbox" checked={draft.includes(k.key)} disabled={saving || stale || !mine}
                          onChange={() => setDraft((d) => (d.includes(k.key) ? d.filter((x) => x !== k.key) : [...d, k.key]))}
                          style={{ width: 16, height: 16, flex: 'none', accentColor: 'var(--accent-ink)' }}
                        />
                        <span>{k.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {draft.includes('hotel.events.admit') && <p className="i-small">Event entry needs a venue-wide grant. It covers attendance and scanning passes. Publishing and rescheduling need separate access.</p>}
          {stale && <p role="alert">This person’s rights changed. Cancel and reopen the editor to review the latest rights.</p>}
          {error && <p data-testid={`perms-error-${emp.id}`} className="i-small" style={{ color: 'var(--stop)' }}>{error}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <Button size="sm" onClick={save} disabled={saving || stale}>{saving ? 'Saving…' : 'Save permissions'}</Button>
            <Button variant="ghost" size="sm" onClick={() => { setEditing(false); setError(null); }} disabled={saving}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TeamAccess() {
  const { ready, may } = useMay();
  const qc = useQueryClient();
  const canView = may('employees.view');
  const canInvite = may('employees.create');
  const canRole = may('employees.permissions');
  const canRemove = may('employees.terminate');
  const canRights = may('employees.permissions');
  // What this person may grant: the rights they hold (all, for the owner).
  // While their rights are unknown the server decides, and its refusal is shown.
  const { permissions: myRights = [], status: rightsStatus } = usePermission() || {};
  const unlimited = myRights.includes('*') || rightsStatus === 'unavailable';
  const grantable = (key) => (key !== 'hotel.events.admit' || rightsStatus === 'resolved') &&
    (unlimited || myRights.includes(key));
  // Whom this person may act on, by the server's own rule (assertMayManage):
  // not their own record, nor anyone holding a right they do not hold.
  const { user, bizProfile } = useAuth() || {};
  const actor = { userId: user?.id, rights: myRights, unknown: rightsStatus === 'unavailable' };
  const isMine = (emp) => emp.userId != null && user?.id != null && String(emp.userId) === String(user.id);

  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ handle: '', role: '' });
  const [open, setOpen] = useState({});
  const [roleChange, setRoleChange] = useState(null); // { emp, role } waiting for a yes

  const teamQ = useQuery({ queryKey: ['business-employees'], queryFn: () => businessOSEmployees.list(), enabled: ready && canView });
  const templatesQ = useQuery({ queryKey: ['permission-templates'], queryFn: businessOS.getPermissionTemplates, enabled: ready });
  const employees = teamQ.data?.employees || [];
  const rolesKnown = Boolean(templatesQ.data && templatesQ.data.employeeTemplates && typeof templatesQ.data.employeeTemplates === 'object');
  const catalog = Object.fromEntries(Object.entries(templatesQ.data?.permissionKeys || {})
    .map(([group, keys]) => [group, keys.filter(k => k.key !== 'hotel.events.admit' || bizProfile?.category === 'HOSPITALITY')])
    .filter(([, keys]) => keys.length));
  const roleTemplates = rolesKnown ? templatesQ.data.employeeTemplates : {};
  // A role is offered when every right it starts with is one this person holds.
  const roles = useMemo(
    () => Object.keys(roleTemplates).filter((r) => (roleTemplates[r] || []).every((k) => unlimited || myRights.includes(k))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleTemplates, unlimited, myRights],
  );
  const labelOf = (key) => Object.values(catalog).flat().find((k) => k?.key === key)?.label || key;
  const addRole = roles.includes(form.role) ? form.role : (roles.includes('STAFF') ? 'STAFF' : roles[0] || '');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['business-employees'] });
    qc.invalidateQueries({ queryKey: ['people', 'employees'] });
  };
  const rightsError = (error, fallback) => {
    if (error?.code === 'RIGHTS_CHANGED') refresh();
    toast.stop(plainError(error, fallback));
  };

  const add = useMutation({
    mutationFn: (data) => businessOSEmployees.create(data),
    onSuccess: () => { toast.go('Team member added'); refresh(); setAdding(false); setForm({ handle: '', role: 'STAFF' }); },
    onError: (e) => toast.stop(plainError(e, 'The person could not be added.')),
  });
  const changeRole = useMutation({
    mutationFn: ({ id, role, rightsVersion }) => businessOSEmployees.updateRole(id, role, rightsVersion),
    onSuccess: () => { toast.go('Role updated'); refresh(); },
    onError: (e) => rightsError(e, 'The role could not be changed.'),
  });
  const remove = useMutation({
    mutationFn: (id) => businessOSEmployees.remove(id),
    onSuccess: () => { toast.go('Access removed. They stay on the list as no longer on the team.'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'Access could not be removed.')),
  });
  const setRights = useMutation({
    mutationFn: ({ id, permissions, rightsVersion }) => businessOSEmployees.setPermissions(id, permissions, rightsVersion),
    onSuccess: () => { toast.go('Permissions updated'); refresh(); },
    onError: (e) => rightsError(e, 'The rights could not be changed.'),
  });

  if (ready && !canView) return <NoRight what="the team" right="employees.view" inline={false} testId="team-no-right" />;

  const current = employees.filter((e) => e.status !== 'TERMINATED');
  const management = current.filter((e) => MANAGEMENT.has(e.role));
  const team = current.filter((e) => !MANAGEMENT.has(e.role));
  const gone = employees.filter((e) => e.status === 'TERMINATED');
  const rowProps = {
    canRole: canRole && rolesKnown, canRemove, canRights, roles, templates: roleTemplates, catalog, grantable,
    savingId: setRights.isPending ? setRights.variables?.id : null,
    // Nothing changes until the person says yes (see the dialog below).
    onRole: (id, role) => { const emp = employees.find((e) => e.id === id); if (emp && role !== emp.role) setRoleChange({ emp, role }); },
    onRemove: (emp) => { if (window.confirm(`Remove ${nameOf(emp)}? They lose access to the portal.`)) remove.mutate(emp.id); },
    onSave: (id, permissions, rightsVersion) => setRights.mutateAsync({ id, permissions, rightsVersion }),
    onExpand: (id) => setOpen((o) => ({ ...o, [id]: !o[id] })),
  };
  const group = (title, list) => list.length > 0 && (
    <section key={title} style={{ display: 'grid', gap: 10 }}>
      <h3 className="i-h3">{title}</h3>
      <Card>
        <div className="i-rows">{list.map((e) => (
          <Row key={e.id} emp={e} expanded={!!open[e.id]} manageable={mayManage(e, actor)} mine={isMine(e)} {...rowProps} />
        ))}</div>
      </Card>
    </section>
  );

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div className="i-section__head">
        <div><h2 className="i-h2">Team access</h2><p className="i-section__lede">Who can use the portal, and what each person may do</p></div>
        {canInvite && <Button variant="primary" icon={UserPlus} onClick={() => setAdding(true)}>Add member</Button>}
      </div>

      {teamQ.isLoading || !ready ? <Skel h={160} />
        : teamQ.isError ? <Problem error={teamQ.error} what="the team" right="employees.view" onRetry={() => teamQ.refetch()} testId="team-failed" />
          : employees.length === 0 ? <Card><Empty icon={Users} title="No team members yet" body="Add the first person to give them access to the portal." /></Card>
            : (
              <div style={{ display: 'grid', gap: 28 }}>
                {group('Management', management)}
                {group('Team', team)}
                {group('No longer on the team', gone)}
              </div>
            )}

      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a team member" width={440}>
        <div className="i-stack">
          <p className="i-text">They need an Azaman account. Enter their username, their Azaman number or the email on it.</p>
          <Input label="Azaman username, number or email" placeholder="ama.owusu or AZM-000012345" value={form.handle} onChange={(e) => setForm((f) => ({ ...f, handle: e.target.value }))} />
          {!ready ? (
            // Which roles this person may give depends on their own rights:
            // until those are known, nothing is said about what they cannot do.
            <div data-testid="team-rights-loading" role="status" aria-busy="true" style={{ display: 'grid', gap: 6 }}>
              <Skel h={56} />
              <span className="i-small">Checking which roles you can give…</span>
            </div>
          ) : templatesQ.isError || (templatesQ.isSuccess && !rolesKnown) ? (
            <Problem error={templatesQ.error || new Error('The roles came back in a shape this page does not know.')} what="the roles and their rights"
              onRetry={() => templatesQ.refetch()} testId="team-roles-failed" />
          ) : !rolesKnown ? (
            <Skel h={56} />
          ) : roles.length === 0 ? (
            <p data-testid="team-no-grantable-role" className="i-muted">
              Every role starts with rights you do not hold, so you cannot add anyone. The owner can.
            </p>
          ) : (
            <div className="i-field">
              <label className="i-label" htmlFor="team-role">Role</label>
              <select id="team-role" className="i-input" style={{ cursor: 'pointer', appearance: 'auto' }} value={addRole} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
                {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
              <div className="i-field__hint">{(roleTemplates[addRole] || []).length} rights to start with</div>
            </div>
          )}
          <Button
            variant="primary" icon={Mail} busy={add.isPending} disabled={!ready || !rolesKnown || !addRole}
            onClick={() => {
              if (!ready || !rolesKnown || !addRole) return toast.stop('The roles are not known yet, so no one can be added.');
              if (!form.handle.trim()) return toast.stop('Enter their Azaman username, number or email.');
              add.mutate({ azmId: form.handle.trim(), role: addRole, permissions: roleTemplates[addRole] });
            }}
          >
            Add to the team
          </Button>
        </div>
      </Dialog>

      <Dialog open={Boolean(roleChange)} onClose={() => setRoleChange(null)} title="Change role" width={460}>
        {roleChange && (() => {
          const { emp, role } = roleChange;
          const next = roleTemplates[role] || [];
          const lost = (emp.permissions || []).filter((k) => !next.includes(k));
          return (
            <div data-testid="role-change-confirm" className="i-stack">
              <p className="i-text">
                Change {nameOf(emp)} from {roleLabel(emp.role)} to {roleLabel(role)}? Their rights are reset to
                the {roleLabel(role)} role's own {next.length} right{next.length === 1 ? '' : 's'}.
              </p>
              {lost.length > 0 ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  <p className="i-caption">They lose {lost.length} right{lost.length === 1 ? '' : 's'}:</p>
                  <div data-testid="role-change-lost" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {lost.map((k) => <Tag key={k} tone="stop">{labelOf(k)}</Tag>)}
                  </div>
                </div>
              ) : (
                <p className="i-muted">They lose none of the rights they hold now.</p>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                <Button variant="ghost" onClick={() => setRoleChange(null)}>Keep {roleLabel(emp.role)}</Button>
                <Button variant="primary" busy={changeRole.isPending}
                  onClick={() => { changeRole.mutate({ id: emp.id, role, rightsVersion: emp.rightsVersion }); setRoleChange(null); }}>
                  Change to {roleLabel(role)}
                </Button>
              </div>
            </div>
          );
        })()}
      </Dialog>
    </div>
  );
}
