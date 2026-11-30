// src/pages/settings/TeamAccess.jsx
// Settings, Team access: who works for the business, what each person may do,
// and (with the right) adding people, changing roles and removing access.
//
// GET /api/business-os/employees (employees.view) answers each row with the
// employee's own columns and `user: { id, username, email }`; the row has no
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
import { Mail, Pencil, Trash2, UserPlus, Users } from 'lucide-react';
import { businessOSEmployees, businessOS } from '@/lib/api';
import { Card, CardBody, Button, Input, Tag, Dialog, Empty, Skel } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Problem, NoRight } from '@/components/growth/Problem';
import { useMay, plainError } from '@/lib/growthShared';
import { usePermission } from '@/hooks/usePermission';
import { useAuth } from '@/lib/AuthContext';
import { mayManage } from '@/lib/teamAuthority';

// Employee roles as the server names them (MANAGER, WAITER...): shown in words.
export const roleLabel = (role) => String(role || '')
  .toLowerCase().split('_').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');

const STATUS_TONE = { SUSPENDED: 'hold', ON_LEAVE: 'neutral', TERMINATED: 'stop' };
const STATUS_WORDS = { SUSPENDED: 'Suspended', ON_LEAVE: 'On leave', TERMINATED: 'No longer on the team' };
const MANAGEMENT = new Set(['OWNER', 'MANAGER', 'SUPERVISOR']);

const nameOf = (emp) => emp.user?.username || emp.user?.email || 'this person';

function Row({
  emp, canRole, canRemove, canRights, roles, onRole, onRemove, expanded, onExpand, catalog, templates, onSave, savingId, grantable, manageable, mine,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState([]);
  const [error, setError] = useState(null);
  const name = nameOf(emp);
  const gone = emp.status === 'TERMINATED';
  const rights = emp.permissions || [];
  const saving = savingId === emp.id;

  const startEdit = () => { setDraft([...rights]); setError(null); setEditing(true); };
  const save = async () => {
    setError(null);
    try { await onSave(emp.id, draft); setEditing(false); }
    catch (e) { setError(plainError(e, 'The server refused this change.')); }
  };

  return (
    <Card style={gone ? { opacity: 0.65 } : undefined}>
      <CardBody>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ width: 36, height: 36, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'var(--accent-soft)', color: 'var(--accent-ink)', fontWeight: 700 }}>{name.charAt(0).toUpperCase()}</span>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 650, fontSize: 13.5 }}>{name}</span>
              <Tag>{roleLabel(emp.role)}</Tag>
              {STATUS_WORDS[emp.status] && <Tag tone={STATUS_TONE[emp.status]}>{STATUS_WORDS[emp.status]}</Tag>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{[emp.user?.email, emp.title].filter(Boolean).join(' · ')}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {rights.length > 0 && <Button size="xs" variant="ghost" onClick={() => onExpand(emp.id)}>{expanded ? 'Hide rights' : `${rights.length} rights`}</Button>}
            {/* Rights: of anyone the editor may manage, and their own (the server lets them narrow those). */}
            {canRights && (manageable || mine) && emp.role !== 'OWNER' && !gone && !editing && (
              <Button size="xs" variant="ghost" iconOnly icon={Pencil} onClick={startEdit} aria-label={`Edit permissions for ${name}`} title="Edit rights (needs employees.permissions)" />
            )}
            {/* Role and removal: never their own record, nor anyone holding a right they do not. */}
            {canRole && manageable && emp.role !== 'OWNER' && !gone && (
              <select
                className="i-input" value={emp.role} onChange={(e) => onRole(emp.id, e.target.value)} aria-label={`Role of ${name}`}
                style={{ width: 'auto', height: 28, fontSize: 12.5 }}
              >
                {roles.includes(emp.role) ? null : <option value={emp.role} disabled>{roleLabel(emp.role)}</option>}
                {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
            )}
            {canRemove && manageable && emp.role !== 'OWNER' && !gone && <Button size="xs" variant="ghost" iconOnly icon={Trash2} onClick={() => onRemove(emp)} aria-label={`Remove ${name}`} />}
          </div>
        </div>

        {expanded && !editing && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {rights.map((p) => <Tag key={p}><span style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>{p}</span></Tag>)}
          </div>
        )}

        {editing && (
          <div data-testid={`perms-editor-${emp.id}`} style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)', display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ fontWeight: 650 }}>Edit rights for {name}</span>
              <span style={{ color: 'var(--text-3)' }}>{draft.length} rights</span>
            </div>
            {Object.keys(templates).length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Start from</span>
                {Object.entries(templates).filter(([role]) => roles.includes(role)).map(([role, list]) => (
                  <Button key={role} size="xs" variant="outline" disabled={saving} onClick={() => { setDraft([...list]); setError(null); }}>{roleLabel(role)}</Button>
                ))}
              </div>
            )}
            <div style={{ display: 'grid', gap: 10, maxHeight: 240, overflowY: 'auto', paddingRight: 4 }}>
              {Object.entries(catalog).map(([group, keys]) => (
                <div key={group}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-3)', marginBottom: 4 }}>{group}</div>
                  <div style={{ display: 'grid', gap: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
                    {keys.map((k) => {
                      // A right the person editing does not hold is shown, never offered.
                      const mine = grantable(k.key);
                      return (
                        <label key={k.key} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, opacity: mine ? 1 : 0.55 }}
                          title={mine ? k.key : `${k.key}: you do not hold this right, so you cannot give or take it`}>
                          <input
                            type="checkbox" checked={draft.includes(k.key)} disabled={saving || !mine}
                            onChange={() => setDraft((d) => (d.includes(k.key) ? d.filter((x) => x !== k.key) : [...d, k.key]))}
                          />
                          <span>{k.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {error && <p data-testid={`perms-error-${emp.id}`} style={{ margin: 0, fontSize: 12.5, color: 'var(--stop)' }}>{error}</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="primary" size="sm" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save permissions'}</Button>
              <Button variant="ghost" size="sm" onClick={() => { setEditing(false); setError(null); }} disabled={saving}>Cancel</Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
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
  const grantable = (key) => unlimited || myRights.includes(key);
  // Whom this person may act on, by the server's own rule (assertMayManage):
  // not their own record, nor anyone holding a right they do not hold.
  const { user } = useAuth() || {};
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
  const catalog = templatesQ.data?.permissionKeys || {};
  const roleTemplates = rolesKnown ? templatesQ.data.employeeTemplates : {};
  // A role is offered when every right it starts with is one this person holds.
  const roles = useMemo(
    () => Object.keys(roleTemplates).filter((r) => (roleTemplates[r] || []).every((k) => unlimited || myRights.includes(k))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleTemplates, unlimited, myRights],
  );
  const labelOf = (key) => Object.values(catalog).flat().find((k) => k?.key === key)?.label || key;
  const addRole = roles.includes(form.role) ? form.role : (roles.includes('STAFF') ? 'STAFF' : roles[0] || '');
  const refresh = () => qc.invalidateQueries({ queryKey: ['business-employees'] });

  const add = useMutation({
    mutationFn: (data) => businessOSEmployees.create(data),
    onSuccess: () => { toast.go('Team member added'); refresh(); setAdding(false); setForm({ handle: '', role: 'STAFF' }); },
    onError: (e) => toast.stop(plainError(e, 'The person could not be added.')),
  });
  const changeRole = useMutation({
    mutationFn: ({ id, role }) => businessOSEmployees.updateRole(id, role),
    onSuccess: () => { toast.go('Role updated'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The role could not be changed.')),
  });
  const remove = useMutation({
    mutationFn: (id) => businessOSEmployees.remove(id),
    onSuccess: () => { toast.go('Access removed. They stay on the list as no longer on the team.'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'Access could not be removed.')),
  });
  const setRights = useMutation({
    mutationFn: ({ id, permissions }) => businessOSEmployees.setPermissions(id, permissions),
    onSuccess: () => { toast.go('Permissions updated'); refresh(); },
    onError: (e) => toast.stop(plainError(e, 'The rights could not be changed.')),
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
    onSave: (id, permissions) => setRights.mutateAsync({ id, permissions }),
    onExpand: (id) => setOpen((o) => ({ ...o, [id]: !o[id] })),
  };
  const group = (title, list) => list.length > 0 && (
    <section className="i-section" key={title}>
      <div className="i-section__head"><h3 className="i-h2">{title}</h3></div>
      <div style={{ display: 'grid', gap: 8 }}>{list.map((e) => (
        <Row key={e.id} emp={e} expanded={!!open[e.id]} manageable={mayManage(e, actor)} mine={isMine(e)} {...rowProps} />
      ))}</div>
    </section>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="i-section__head">
        <div><h2 className="i-h2">Team access</h2><p className="i-section__lede">Who can use the portal, and what each person may do</p></div>
        {canInvite && <Button variant="primary" size="sm" icon={UserPlus} onClick={() => setAdding(true)}>Add member</Button>}
      </div>

      {teamQ.isLoading || !ready ? <Skel h={160} />
        : teamQ.isError ? <Problem error={teamQ.error} what="the team" right="employees.view" onRetry={() => teamQ.refetch()} testId="team-failed" />
          : employees.length === 0 ? <Empty icon={Users} title="No team members yet" body="Add the first person to give them access to the portal." />
            : (
              <div style={{ display: 'grid', gap: 20 }}>
                {group('Management', management)}
                {group('Team', team)}
                {group('No longer on the team', gone)}
              </div>
            )}

      <Dialog open={adding} onClose={() => setAdding(false)} title="Add a team member" width={440}>
        <div style={{ display: 'grid', gap: 14 }}>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>They need an Azaman account. Enter their username or the email on it.</p>
          <Input label="Azaman username or email" placeholder="ama.owusu or ama@example.com" value={form.handle} onChange={(e) => setForm((f) => ({ ...f, handle: e.target.value }))} />
          {!ready ? (
            // Which roles this person may give depends on their own rights:
            // until those are known, nothing is said about what they cannot do.
            <div data-testid="team-rights-loading" role="status" aria-busy="true" style={{ display: 'grid', gap: 6 }}>
              <Skel h={56} />
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Checking which roles you can give…</span>
            </div>
          ) : templatesQ.isError || (templatesQ.isSuccess && !rolesKnown) ? (
            <Problem error={templatesQ.error || new Error('The roles came back in a shape this page does not know.')} what="the roles and their rights"
              onRetry={() => templatesQ.refetch()} testId="team-roles-failed" />
          ) : !rolesKnown ? (
            <Skel h={56} />
          ) : roles.length === 0 ? (
            <p data-testid="team-no-grantable-role" style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>
              Every role starts with rights you do not hold, so you cannot add anyone. The owner can.
            </p>
          ) : (
            <div className="i-field">
              <label className="i-label" htmlFor="team-role">Role</label>
              <select id="team-role" className="i-input" value={addRole} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>
                {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </select>
              <div className="i-field__hint">{(roleTemplates[addRole] || []).length} rights to start with</div>
            </div>
          )}
          <Button
            variant="primary" icon={Mail} busy={add.isPending} disabled={!ready || !rolesKnown || !addRole}
            onClick={() => {
              if (!ready || !rolesKnown || !addRole) return toast.stop('The roles are not known yet, so no one can be added.');
              if (!form.handle.trim()) return toast.stop('Enter their Azaman username or email.');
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
            <div data-testid="role-change-confirm" style={{ display: 'grid', gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13 }}>
                Change {nameOf(emp)} from {roleLabel(emp.role)} to {roleLabel(role)}? Their rights are reset to
                the {roleLabel(role)} role's own {next.length} right{next.length === 1 ? '' : 's'}.
              </p>
              {lost.length > 0 ? (
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>They lose {lost.length} right{lost.length === 1 ? '' : 's'}:</div>
                  <div data-testid="role-change-lost" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {lost.map((k) => <Tag key={k} tone="stop">{labelOf(k)}</Tag>)}
                  </div>
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>They lose none of the rights they hold now.</p>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button variant="ghost" size="sm" onClick={() => setRoleChange(null)}>Keep {roleLabel(emp.role)}</Button>
                <Button variant="primary" size="sm" busy={changeRole.isPending}
                  onClick={() => { changeRole.mutate({ id: emp.id, role }); setRoleChange(null); }}>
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
