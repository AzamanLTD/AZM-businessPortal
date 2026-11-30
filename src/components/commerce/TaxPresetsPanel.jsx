/**
 * The business's saved taxes (routes/businessTaxPresetCanonicalRoutes.js).
 *
 *   GET    /api/business-os/tax-presets      { success, presets: [{ id, name, type, value, isDefault }] }
 *          answered from the OWNER's profile: staff get 404 BUSINESS_NOT_FOUND
 *          ("No business profile found."), which is a server limit, said as one.
 *   POST / PATCH / DELETE                    settings.manage; { success, preset } or { success, message }
 *
 * `type` is PERCENTAGE or FLAT. A flat tax on an invoice written here is
 * dollars (USDC), so a flat preset is shown as one. `value` arrives as a
 * number (a Decimal column), or as a string; both are read.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Percent, Plus, Trash2 } from 'lucide-react';

import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Button, Card, CardBody, CardHead, Empty, Failed, Input, Select, Skel, Tag } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { fmtDollar, toNumber } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import { parseTaxValue, whyFailed } from './invoiceModel';

const words = (preset) => (preset.type === 'FLAT' ? fmtDollar(preset.value) : `${toNumber(preset.value) ?? '—'}%`);

export default function TaxPresetsPanel({ canWrite }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['tax-presets'], queryFn: () => bookingOpsApi.taxPresets(), retry: false });
  const presets = query.data?.presets || [];

  const [editing, setEditing] = useState(null); // null | 'new' | preset
  const [name, setName] = useState('');
  const [type, setType] = useState('PERCENTAGE');
  const [value, setValue] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [problem, setProblem] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['tax-presets'] });
  const close = () => { setEditing(null); setName(''); setType('PERCENTAGE'); setValue(''); setIsDefault(false); setProblem(null); };
  const open = (preset) => {
    setProblem(null);
    setEditing(preset || 'new');
    setName(preset?.name || '');
    setType(preset?.type === 'FLAT' ? 'FLAT' : 'PERCENTAGE');
    setValue(preset ? String(toNumber(preset.value) ?? '') : '');
    setIsDefault(Boolean(preset?.isDefault));
  };

  const save = useMutation({
    mutationFn: (payload) => (editing && editing !== 'new'
      ? bookingOpsApi.updateTaxPreset(editing.id, payload)
      : bookingOpsApi.createTaxPreset(payload)),
    onSuccess: () => { toast.go(editing === 'new' ? 'Tax saved.' : 'Changes saved.'); close(); refresh(); },
    onError: (e) => setProblem(whyFailed(e, 'The tax was not saved.')),
  });
  const remove = useMutation({
    mutationFn: (id) => bookingOpsApi.deleteTaxPreset(id),
    onSuccess: () => { toast.go('Tax deleted.'); setDeleting(null); refresh(); },
    onError: (e) => { setDeleting(null); toast.stop('The tax was not deleted', { description: whyFailed(e) }); },
  });

  const submit = (e) => {
    e.preventDefault();
    setProblem(null);
    if (!name.trim()) { setProblem('Give the tax a name.'); return; }
    if (name.trim().length > 100) { setProblem('The name can be at most 100 characters.'); return; }
    const parsed = parseTaxValue(value);
    if (parsed === null) { setProblem('The value must be a number with at most 4 decimals.'); return; }
    save.mutate({ name: name.trim(), type, value: Number(parsed), isDefault });
  };

  const ownerOnlyList = query.isError && query.error?.statusCode === 404 && query.error?.code === 'BUSINESS_NOT_FOUND';

  return (
    <Card data-testid="tax-presets">
      <CardHead style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span>Saved taxes</span>
        {canWrite && !editing && query.isSuccess && <Button size="sm" icon={Plus} onClick={() => open(null)}>Add a tax</Button>}
      </CardHead>
      <CardBody>
        <div style={{ display: 'grid', gap: 12 }}>
          {editing && (
            <form onSubmit={submit} style={{ display: 'grid', gap: 12, padding: 14, borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface-sunk)' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                <Input label="Name" placeholder="For example VAT" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
                <Select label="Kind" value={type} onChange={(e) => setType(e.target.value)} options={[{ value: 'PERCENTAGE', label: 'Percentage (%)' }, { value: 'FLAT', label: 'Flat amount (USDC)' }]} />
                <Input label="Value" inputMode="decimal" placeholder="0" value={value} onChange={(e) => setValue(e.target.value)} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 13px/1.4 var(--font)', color: 'var(--text-2)', cursor: 'pointer' }}>
                <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
                Add this tax to every new invoice by default
              </label>
              {problem && <div role="alert" style={{ font: '500 12.5px/1.4 var(--font)', color: 'var(--stop)' }}>{problem}</div>}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <Button type="button" variant="ghost" onClick={close} disabled={save.isPending}>Cancel</Button>
                <Button type="submit" variant="primary" busy={save.isPending}>Save tax</Button>
              </div>
            </form>
          )}

          {query.isLoading ? (
            <Skel h={56} />
          ) : ownerOnlyList ? (
            <Failed inline testId="tax-presets-owner-only" title="Saved taxes are only listed to the owner's account for now. The server does not show them to staff." />
          ) : query.isError ? (
            <QueryFailed inline query={query} what="the saved taxes" right="settings.manage" />
          ) : presets.length === 0 ? (
            <Empty icon={Percent} title="No saved taxes yet" body="Save a tax once and add it to an invoice in a click." />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
              {presets.map((preset) => (
                <div key={preset.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ font: '620 13.5px/1.3 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>{preset.name}</span>
                      {preset.isDefault && <Tag tone="cool">Default</Tag>}
                    </div>
                    <div style={{ font: '500 12.5px/1.4 var(--mono)', color: 'var(--text-3)' }}>{words(preset)}</div>
                  </div>
                  {canWrite && (
                    deleting === preset.id ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <Button size="xs" variant="danger" busy={remove.isPending} onClick={() => remove.mutate(preset.id)}>Delete</Button>
                        <Button size="xs" variant="ghost" onClick={() => setDeleting(null)}>Keep</Button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 2 }}>
                        <Button size="xs" variant="ghost" iconOnly icon={Pencil} aria-label={`Edit ${preset.name}`} onClick={() => open(preset)} />
                        <Button size="xs" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete ${preset.name}`} onClick={() => setDeleting(preset.id)} />
                      </div>
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
