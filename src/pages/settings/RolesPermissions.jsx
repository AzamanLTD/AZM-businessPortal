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
import { Lock, Save, Shield } from 'lucide-react';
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

  const templatesView = q.isLoading || !ready ? <Skel h={180} />
    : q.isError ? <Problem error={q.error} what="the role templates" onRetry={() => q.refetch()} testId="templates-failed" />
      : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(240px, 100%), 1fr))' }}>
            {Object.entries(templates).map(([key, tpl]) => (
              <Card key={key}>
                <CardBody>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div style={{ fontWeight: 650, fontSize: 13.5 }}>{tpl.label}</div>
                    {tpl.system ? <Tag><Lock size={10} /> System</Tag> : <Tag>Custom</Tag>}
                  </div>
                  <p style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--text-3)' }}>{tpl.description}</p>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{tpl.permissions.includes('*') ? 'All rights' : `${tpl.permissions.length} rights`}</div>
                </CardBody>
              </Card>
            ))}
          </div>
          <Card flush>
            <CardHead><div><h3 className="i-h2">Every right, by role</h3><p className="i-section__lede">A tick means the role holds it</p></div></CardHead>
            <div style={{ overflowX: 'auto' }}>
              <table className="i-table">
                <thead>
                  <tr><th>Right</th>{Object.entries(templates).map(([key, tpl]) => <th key={key} data-numeric>{tpl.label}</th>)}</tr>
                </thead>
                <tbody>
                  {modules.flatMap((mod) => [
                    <tr key={`m-${mod}`}><td colSpan={Object.keys(templates).length + 1} style={{ fontWeight: 700, fontSize: 11.5, color: 'var(--accent-ink)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{mod}</td></tr>,
                    ...grouped[mod].map((perm) => (
                      <tr key={perm.key}>
                        <td><div style={{ fontWeight: 600 }}>{perm.label}</div><div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text-3)' }}>{perm.key}</div></td>
                        {Object.entries(templates).map(([tKey, tpl]) => (
                          <td key={tKey} data-numeric>{tpl.permissions.includes('*') || tpl.permissions.includes(perm.key) ? '✓' : ''}</td>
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
    <Empty icon={Lock} title="Needs the settings.manage right" body="Only the owner, or someone with settings.manage, can build a template." />
  ) : (
    <Card>
      <CardHead><div><h3 className="i-h2">Build a template</h3><p className="i-section__lede">For a position of your own, such as a night supervisor</p></div></CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Night supervisor" />
            <Input label="What it is for (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {modules.map((mod) => (
            <div key={mod} style={{ border: '1px solid var(--line)', borderRadius: 'var(--r3)', padding: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 11.5, color: 'var(--accent-ink)', textTransform: 'uppercase' }}>{mod}</span>
                <Switch
                  checked={grouped[mod].every((k) => chosen.has(k.key))}
                  onChange={(on) => setChosen((s) => { const n = new Set(s); grouped[mod].forEach((k) => (on ? n.add(k.key) : n.delete(k.key))); return n; })}
                />
              </div>
              <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
                {grouped[mod].map((perm) => (
                  <label key={perm.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <Switch checked={chosen.has(perm.key)} onChange={() => toggle(perm.key)} />
                    <span>{perm.label}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, color: 'var(--text-3)' }}>{chosen.size} right{chosen.size === 1 ? '' : 's'} chosen. The server keeps the template but does not list it yet.</span>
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
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="i-section__head">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Shield size={18} color="var(--accent-ink)" />
          <div><h2 className="i-h2">Roles and rights</h2><p className="i-section__lede">What each role may do. System templates are fixed.</p></div>
        </div>
      </div>
      <Tabs tabs={[{ label: 'Role templates', content: templatesView }, ...(canManage ? [{ label: 'Build a template', content: customView }] : [])]} />
    </div>
  );
}
