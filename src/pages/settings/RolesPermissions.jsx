// src/pages/settings/RolesPermissions.jsx
// Settings, Roles and rights: what each role template allows, every right
// there is grouped by area, and (settings.manage) a custom template.
//
// GET /api/business-os/permission-templates answers { templates, employeeTemplates,
// permissionKeys, allKeys } to anyone signed in. It lists only the system
// templates: a custom one saved with POST is kept (in businessMeta) but not
// listed, which the page says.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Lock, Save } from '@/components/icons';
import { businessOS } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { Card, CardHead, CardBody, Button, Input, Tag, Switch, Tabs, Skel, Empty } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { Problem } from '@/components/growth/Problem';
import { useMay, plainError } from '@/lib/growthShared';

const groupByModule = (permissionKeys) => {
  const groups = {};
  for (const keys of Object.values(permissionKeys || {})) {
    for (const k of keys) (groups[k.module] = groups[k.module] || []).push(k);
  }
  return groups;
};

export default function RolesPermissions() {
  const { bizProfile } = useAuth() || {};
  const { ready, may } = useMay();
  const qc = useQueryClient();
  const canManage = may('settings.manage');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [chosen, setChosen] = useState(new Set());

  const q = useQuery({
    queryKey: ['permission-templates'], queryFn: businessOS.getPermissionTemplates, enabled: ready && !!bizProfile,
  });
  const templates = q.data?.templates || {};
  const grouped = useMemo(() => groupByModule(q.data?.permissionKeys), [q.data]);
  const modules = Object.keys(grouped);

  const save = useMutation({
    mutationFn: (data) => businessOS.savePermissionTemplate(data),
    onSuccess: () => {
      toast.go('Template saved. It is kept, but the server does not list custom templates yet.');
      qc.invalidateQueries({ queryKey: ['permission-templates'] });
      setName(''); setDescription(''); setChosen(new Set());
    },
    onError: (e) => toast.stop(plainError(e, 'The template could not be saved.')),
  });
  const toggle = (key) => setChosen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const roleCount = Object.keys(templates).length;
  const templatesView = q.isLoading || !ready ? <Skel h={180} />
    : q.isError ? <Problem error={q.error} what="the role templates" onRetry={() => q.refetch()} testId="templates-failed" />
      : (
        // One column that never grows past the panel: the wide table scrolls inside its card.
        <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(240px, 100%), 1fr))' }}>
            {Object.entries(templates).map(([key, tpl]) => (
              <Card key={key}>
                <CardBody style={{ display: 'grid', gap: 6, alignContent: 'start', height: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div className="i-h3">{tpl.label}</div>
                    {tpl.system ? <Tag><Lock size={12} strokeWidth={1.75} aria-hidden /> System</Tag> : <Tag>Custom</Tag>}
                  </div>
                  <p className="i-small">{tpl.description}</p>
                  <p className="i-num" style={{ marginTop: 4, fontWeight: 500, color: 'var(--text)' }}>{tpl.permissions.includes('*') ? 'All rights' : `${tpl.permissions.length} rights`}</p>
                </CardBody>
              </Card>
            ))}
          </div>
          <Card>
            <CardHead>
              <div style={{ display: 'grid', gap: 2 }}>
                <span>Every right, by role</span>
                <span className="i-small">A tick means the role holds it</span>
              </div>
            </CardHead>
            <div className="i-table-wrap">
              <table className="i-table">
                <thead>
                  <tr><th>Right</th>{Object.entries(templates).map(([key, tpl]) => <th key={key} data-numeric>{tpl.label}</th>)}</tr>
                </thead>
                <tbody>
                  {modules.flatMap((mod) => [
                    <tr key={`m-${mod}`}><td colSpan={roleCount + 1} style={{ height: 40, fontWeight: 600, color: 'var(--text)', background: 'var(--surface-sunk)' }}>{mod}</td></tr>,
                    ...grouped[mod].map((perm) => (
                      <tr key={perm.key}>
                        <td style={{ paddingBlock: 8 }}>
                          <div style={{ fontWeight: 500, color: 'var(--text)' }}>{perm.label}</div>
                          <div className="i-code" style={{ color: 'var(--text-2)' }}>{perm.key}</div>
                        </td>
                        {Object.entries(templates).map(([tKey, tpl]) => (
                          <td key={tKey} data-numeric>
                            {tpl.permissions.includes('*') || tpl.permissions.includes(perm.key)
                              ? <><Check size={16} strokeWidth={1.75} aria-hidden style={{ display: 'inline', verticalAlign: 'middle' }} /><span className="sr-only">Holds it</span></>
                              : ''}
                          </td>
                        ))}
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      );

  const customView = !canManage ? (
    <Card><Empty icon={Lock} title="Needs the settings.manage right" body="Only the owner, or someone with settings.manage, can build a template." /></Card>
  ) : (
    <Card>
      <CardHead>
        <div style={{ display: 'grid', gap: 2 }}>
          <span>Build a template</span>
          <span className="i-small">For a position of your own, such as a night supervisor</span>
        </div>
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))' }}>
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Night supervisor" />
            <Input label="What it is for (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {modules.map((mod) => (
            <div key={mod} style={{ border: '1px solid var(--line)', borderRadius: 'var(--r4)', padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                <span className="i-h3">{mod}</span>
                <Switch
                  label={`Everything in ${mod}`}
                  checked={grouped[mod].every((k) => chosen.has(k.key))}
                  onChange={(on) => setChosen((s) => { const n = new Set(s); grouped[mod].forEach((k) => (on ? n.add(k.key) : n.delete(k.key))); return n; })}
                />
              </div>
              <div style={{ display: 'grid', gap: '10px 16px', gridTemplateColumns: 'repeat(auto-fill, minmax(min(210px, 100%), 1fr))' }}>
                {grouped[mod].map((perm) => (
                  <label key={perm.key} className="i-text" style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--text)' }}>
                    <Switch checked={chosen.has(perm.key)} onChange={() => toggle(perm.key)} />
                    <span>{perm.label}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span className="i-small">{chosen.size} right{chosen.size === 1 ? '' : 's'} chosen. The server keeps the template but does not list it yet.</span>
            <Button
              variant="primary" icon={Save} busy={save.isPending} disabled={!name.trim() || save.isPending}
              onClick={() => save.mutate({ name: name.trim(), description: description.trim(), permissions: [...chosen] })}
            >
              Save template
            </Button>
          </div>
        </div>
      </CardBody>
    </Card>
  );

  return (
    <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <div className="i-section__head">
        <div><h2 className="i-h2">Roles and rights</h2><p className="i-section__lede">What each role may do. System templates are fixed.</p></div>
      </div>
      <Tabs tabs={[{ label: 'Role templates', content: templatesView }, ...(canManage ? [{ label: 'Build a template', content: customView }] : [])]} />
    </div>
  );
}
