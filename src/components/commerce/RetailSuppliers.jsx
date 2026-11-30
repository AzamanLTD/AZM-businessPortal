/**
 * The Suppliers tab: who you buy from. Seeing them needs retail.view; adding,
 * changing and removing them needs retail.manage.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react';

import { retailApi } from '@/lib/marketplaceApi';
import { Button, Card, Dialog, Empty, Input, Select, Skel, Tag, Textarea } from '@/components/instrument';
import { toast } from '@/lib/toast';
import QueryFailed from './QueryFailed';
import { asList, plainMessage } from './retailModel';

const BLANK = { name: '', contactName: '', email: '', phone: '', address: '', notes: '', isActive: 'true' };
const fromSupplier = (s) => ({
  name: s.name || '', contactName: s.contactName || '', email: s.email || '', phone: s.phone || '',
  address: s.address || '', notes: s.notes || '', isActive: s.isActive === false ? 'false' : 'true',
});

function SupplierForm({ supplier, onClose }) {
  const queryClient = useQueryClient();
  const editing = Boolean(supplier);
  const [form, setForm] = useState(() => (supplier ? fromSupplier(supplier) : BLANK));
  const [problem, setProblem] = useState(null);
  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  const save = useMutation({
    mutationFn: (body) => (editing ? retailApi.updateSupplier(supplier.id, body) : retailApi.createSupplier(body)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      toast.go(editing ? 'Supplier updated' : 'Supplier added');
      onClose();
    },
    onError: (error) => setProblem(plainMessage(error, editing ? 'The supplier was not updated.' : 'The supplier was not added.')),
  });

  const submit = (event) => {
    event.preventDefault();
    setProblem(null);
    const clean = (v) => v.trim();
    // Only the fields the server stores. Editing sends an emptied field as null, so it can be cleared.
    const pick = (v) => (editing ? clean(v) || null : clean(v) || undefined);
    save.mutate({
      name: clean(form.name),
      contactName: pick(form.contactName), email: pick(form.email), phone: pick(form.phone),
      address: pick(form.address), notes: pick(form.notes),
      ...(editing ? { isActive: form.isActive === 'true' } : {}),
    });
  };

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
      <Input label="Name" required value={form.name} onChange={set('name')} maxLength={200} placeholder="Acme Supplies Ltd" />
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Input label="Contact person" value={form.contactName} onChange={set('contactName')} maxLength={200} />
        <Input label="Phone" value={form.phone} onChange={set('phone')} maxLength={50} placeholder="+233 20 000 0000" />
      </div>
      <Input label="Email" type="email" value={form.email} onChange={set('email')} maxLength={200} placeholder="orders@example.com" />
      <Input label="Address" value={form.address} onChange={set('address')} maxLength={500} />
      <Textarea label="Notes" value={form.notes} onChange={set('notes')} maxLength={1000} rows={2} placeholder="Payment terms, delivery days" />
      {editing && (
        <Select label="Status" value={form.isActive} onChange={set('isActive')}>
          <option value="true">Active: can be chosen on a new purchase order</option>
          <option value="false">Inactive</option>
        </Select>
      )}
      {problem && <div className="i-failed i-failed--inline" role="alert" data-testid="supplier-error">{problem}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" busy={save.isPending} disabled={!form.name.trim()}>
          {editing ? 'Save changes' : 'Add supplier'}
        </Button>
      </div>
    </form>
  );
}

function RemoveForm({ supplier, onClose }) {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState(null);
  const remove = useMutation({
    mutationFn: () => retailApi.deleteSupplier(supplier.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['retail'] });
      toast.go('Supplier deleted');
      onClose();
    },
    onError: (error) => setProblem(plainMessage(error, 'The supplier was not deleted. If it has purchase orders, mark it inactive instead (Edit, then Status).')),
  });
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0, font: '400 13px/1.5 var(--font)', color: 'var(--text-2)' }}>
        Delete <strong style={{ color: 'var(--text)' }}>{supplier.name}</strong>? This cannot be undone.
      </p>
      {problem && <div className="i-failed i-failed--inline" role="alert" data-testid="supplier-error">{problem}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button variant="ghost" onClick={onClose}>Keep it</Button>
        <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Delete supplier</Button>
      </div>
    </div>
  );
}

export default function RetailSuppliers({ query, canManage }) {
  const [form, setForm] = useState({ open: false, supplier: null });
  const [removing, setRemoving] = useState(null);
  const suppliers = useMemo(() => asList(query.data?.suppliers), [query.data]);
  const closeForm = () => setForm((f) => ({ ...f, open: false }));

  let body;
  if (query.isPending) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 14 }}><Skel h={14} /><Skel h={34} /><Skel h={34} /></div></Card>;
  } else if (query.isError) {
    body = <Card><QueryFailed query={query} what="the suppliers" right="retail.view" /></Card>;
  } else if (suppliers.length === 0) {
    body = (
      <Card>
        <Empty
          icon={Building2} title="No suppliers yet" body="Add the people you buy from, then order stock from them with a purchase order."
          action={canManage && <Button variant="primary" icon={Plus} onClick={() => setForm({ open: true, supplier: null })}>Add a supplier</Button>}
        />
      </Card>
    );
  } else {
    body = (
      <Card flush>
        <div style={{ overflowX: 'auto' }}>
          <table className="i-table" data-testid="retail-suppliers">
            <thead>
              <tr>
                <th>Supplier</th><th>Reach them</th><th>Status</th>
                {canManage && <th data-numeric><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td style={{ whiteSpace: 'normal', minWidth: 200, padding: '8px 10px' }}>
                    <div style={{ color: 'var(--text)', fontWeight: 560 }}>{s.name}</div>
                    {s.contactName && <div style={{ font: '400 12px/1.4 var(--font)', color: 'var(--text-3)' }}>{s.contactName}</div>}
                    {s.notes && <div style={{ font: '400 12px/1.4 var(--font)', color: 'var(--text-3)', marginTop: 2 }}>{s.notes}</div>}
                  </td>
                  <td style={{ whiteSpace: 'normal', minWidth: 200, padding: '8px 10px', font: '400 12.5px/1.5 var(--font)' }}>
                    {s.email && <div>{s.email}</div>}
                    {s.phone && <div>{s.phone}</div>}
                    {s.address && <div style={{ color: 'var(--text-3)' }}>{s.address}</div>}
                    {!s.email && !s.phone && !s.address && '—'}
                  </td>
                  <td><Tag tone={s.isActive === false ? 'neutral' : 'go'}>{s.isActive === false ? 'Inactive' : 'Active'}</Tag></td>
                  {canManage && (
                    <td data-numeric>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <Button size="xs" variant="outline" icon={Pencil} onClick={() => setForm({ open: true, supplier: s })} aria-label={`Edit ${s.name}`}>Edit</Button>
                        <Button size="xs" variant="ghost" icon={Trash2} onClick={() => setRemoving(s)} aria-label={`Delete ${s.name}`}>Delete</Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    );
  }

  return (
    <section className="i-section" aria-label="Suppliers">
      <div className="i-section__head">
        <div>
          <h2 className="i-h2">Suppliers</h2>
          <p className="i-section__lede">The people and companies you buy stock from.</p>
        </div>
        {canManage && query.isSuccess && suppliers.length > 0 && (
          <Button variant="primary" size="sm" icon={Plus} onClick={() => setForm({ open: true, supplier: null })}>Add supplier</Button>
        )}
      </div>
      {body}
      <Dialog open={form.open} onClose={closeForm} title={form.supplier ? 'Edit supplier' : 'Add supplier'} width={480}>
        {form.open && <SupplierForm key={form.supplier?.id || 'new'} supplier={form.supplier} onClose={closeForm} />}
      </Dialog>
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title="Delete supplier" width={420}>
        {removing && <RemoveForm key={removing.id} supplier={removing} onClose={() => setRemoving(null)} />}
      </Dialog>
    </section>
  );
}
