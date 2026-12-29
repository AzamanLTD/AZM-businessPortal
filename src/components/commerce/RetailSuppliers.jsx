/**
 * The Suppliers tab: who you buy from. Seeing them needs retail.view; adding,
 * changing and removing them needs retail.manage.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Building2, Pencil, Plus, Receipt, Trash2 } from '@/components/icons';

import { useRetailClient } from './retailQueries';
import { Button, Card, Dialog, Empty, Input, Select, Skel, Textarea } from '@/components/instrument';
import { Do, Dots, Pair, Row, Rows, Says, Stands, Who } from '@/components/rows/Rows';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import SupplierStatement from './SupplierStatement';
import { toast } from '@/lib/toast';
import QueryFailed from './QueryFailed';
import { asList, plainMessage } from './retailModel';

const BLANK = { name: '', contactName: '', email: '', phone: '', address: '', notes: '', isActive: 'true' };
/** A refusal from the server, on the form that was refused. */
function Problem({ children }) {
  return (
    <div className="i-banner i-banner--stop" role="alert" data-testid="supplier-error">
      <AlertCircle size={16} strokeWidth={1.75} />
      <div className="i-banner__body">{children}</div>
    </div>
  );
}

const fromSupplier = (s) => ({
  name: s.name || '', contactName: s.contactName || '', email: s.email || '', phone: s.phone || '',
  address: s.address || '', notes: s.notes || '', isActive: s.isActive === false ? 'false' : 'true',
});

function SupplierForm({ supplier, onClose }) {
  const { retailApi } = useRetailClient();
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
    <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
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
      {problem && <Problem>{problem}</Problem>}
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
  const { retailApi } = useRetailClient();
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
    <div style={{ display: 'grid', gap: 16 }}>
      <p className="i-text" style={{ margin: 0 }}>
        Delete <strong className="i-strong">{supplier.name}</strong>? This cannot be undone.
      </p>
      {problem && <Problem>{problem}</Problem>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button variant="ghost" onClick={onClose}>Keep it</Button>
        <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Delete supplier</Button>
      </div>
    </div>
  );
}

export default function RetailSuppliers({ query, canManage }) {
  const { isAdminView, actsAsOwner, user, bizProfile } = useAuth() || {};
  const { status, hasPermission } = usePermission();
  // The statement service rejects all scoped admin sessions, even testing shops.
  const statements = canManage && !isAdminView && !actsAsOwner && user?.id && bizProfile?.id &&
    status === 'resolved' && hasPermission('retail.manage');
  const [statementId, setStatementId] = useState(null);
  const [form, setForm] = useState({ open: false, supplier: null });
  const [removing, setRemoving] = useState(null);
  const suppliers = useMemo(() => asList(query.data?.suppliers), [query.data]);
  const selected = statements && query.isSuccess && statementId && suppliers.find((s) => s.id === statementId);
  const closeForm = () => setForm((f) => ({ ...f, open: false }));

  let body;
  if (query.isPending) {
    body = <Card><div style={{ display: 'grid', gap: 10, padding: 20 }}><Skel h={14} /><Skel h={34} /><Skel h={34} /></div></Card>;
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
      <Rows name="Suppliers" testId="retail-suppliers" dots={canManage} head={['Supplier', 'Reach them', '']}>
        {suppliers.map((s) => (
          <Row key={s.id} quiet={s.isActive === false} onOpen={canManage ? () => setForm({ open: true, supplier: s }) : undefined}>
            <Who name={s.name} detail={s.contactName || s.notes ? <>{s.contactName && <span>{s.contactName}</span>}{s.contactName && s.notes ? ' · ' : null}{s.notes && <span>{s.notes}</span>}</> : null} openLabel={`Edit ${s.name}`} onOpen={canManage ? () => setForm({ open: true, supplier: s }) : undefined} />
            <Pair main={s.phone || s.email || s.address || '—'} sub={[s.phone && s.email, (s.phone || s.email) && s.address].filter(Boolean).join(' · ') || null} />
            <Says>
              {s.isActive === false ? <Stands>Inactive</Stands> : null}
              {statements && s.id && (
                <Do icon={Receipt} label={`Statement for ${s.name}`} onClick={() => setStatementId(s.id)}>Statement</Do>
              )}
            </Says>
            {canManage && (
              <Dots of={s.name} items={[
                { label: 'Edit', icon: Pencil, onClick: () => setForm({ open: true, supplier: s }) },
                { label: 'Delete', icon: Trash2, danger: true, onClick: () => setRemoving(s) },
              ]} />
            )}
          </Row>
        ))}
      </Rows>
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
          <Button variant="primary" icon={Plus} onClick={() => setForm({ open: true, supplier: null })}>Add a supplier</Button>
        )}
      </div>
      {body}
      {selected && (
        <SupplierStatement key={JSON.stringify([bizProfile.id, user.id, selected.id])}
          supplier={selected} businessId={bizProfile.id} userId={user.id} onClose={() => setStatementId(null)} />
      )}
      <Dialog open={form.open} onClose={closeForm} title={form.supplier ? 'Edit supplier' : 'Add a supplier'} width={480}>
        {form.open && <SupplierForm key={form.supplier?.id || 'new'} supplier={form.supplier} onClose={closeForm} />}
      </Dialog>
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title="Delete supplier" width={420}>
        {removing && <RemoveForm key={removing.id} supplier={removing} onClose={() => setRemoving(null)} />}
      </Dialog>
    </section>
  );
}
