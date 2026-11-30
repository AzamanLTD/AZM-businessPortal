/**
 * New invoice: find the customer by their AZM ID, write the lines and taxes,
 * and either keep it as a draft or send it to the customer's app.
 *
 * What the server does with it (businessInvoiceController.createInvoice,
 * businessInvoiceService.createInvoice):
 *   - an invoice written here is a USDC bill; a cedi bill is only ever made by
 *     closing a cedi dine-in tab with cash, so the figures here are dollars;
 *   - quantities are whole numbers of at least 1, a price has at most 8
 *     decimals, a tax value at most 4, and the server works out the totals;
 *   - when no `taxLines` are sent at all, the server adds the business's
 *     default tax preset itself. When the presets can be read the default is
 *     put on the form where it can be seen and removed; when they cannot, the
 *     form says so and leaves `taxLines` out, so the default still applies.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search, Send, Trash2, X } from 'lucide-react';

import { invoices as invoicesApi, locations as locApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Avatar, Button, Dialog, Input, Select, Textarea } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { fmtDollar, toNumber } from '@/lib/commerceMoney';
import { isRefused } from './QueryFailed';
import {
  parsePrice, parseQuantity, parseTaxValue, previewTotals, taxLineFromPreset, whyFailed,
} from './invoiceModel';
import { useInvoiceRights } from './useInvoiceRights';

const BLANK_LINE = { description: '', quantity: '1', unitPrice: '' };
const BLANK_TAX = { name: '', type: 'PERCENTAGE', value: '' };

const heading = { margin: 0, font: '620 11px/1.3 var(--font)', letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-3)' };
const small = { font: '400 12.5px/1.45 var(--font)', color: 'var(--text-3)' };
const rowStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 };
const amountStyle = { flex: '0 0 92px', textAlign: 'right', paddingTop: 9, font: '600 13px/1.2 var(--mono)', color: 'var(--text)' };

// ── Customer lookup ─────────────────────────────────────────────────────────
function CustomerLookup({ customer, onSelect, onClear }) {
  const [azamanId, setAzamanId] = useState('');
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);

  const find = async () => {
    const id = azamanId.trim().toUpperCase();
    setProblem(null);
    if (!id.startsWith('AZM-')) { setProblem('Enter an AZM ID that starts with AZM-, for example AZM-123456789.'); return; }
    setBusy(true);
    try {
      const answer = await invoicesApi.lookupCustomer(id);
      if (!answer?.customer) throw Object.assign(new Error('No customer in the answer.'), { statusCode: 404 });
      onSelect(answer.customer);
    } catch (error) {
      // Only a 404 means there is no such person; anything else is a different failure.
      setProblem(error?.statusCode === 404
        ? 'No customer has that AZM ID.'
        : isRefused(error)
          ? 'Looking up customers needs the invoices.manage right.'
          : 'The lookup could not be completed just now. Try again.');
    } finally { setBusy(false); }
  };

  if (customer) {
    return (
      <div data-testid="invoice-customer" style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 'var(--r3)',
        border: '1px solid var(--go-edge)', background: 'var(--go-bg)',
      }}>
        <Avatar name={customer.username} src={customer.profilePictureUrl} size={36} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ font: '620 13.5px/1.3 var(--font)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{customer.username}</div>
          {customer.azamanId && <div style={{ font: '500 11.5px/1.3 var(--mono)', color: 'var(--text-3)' }}>{customer.azamanId}</div>}
        </div>
        <Button variant="ghost" size="xs" iconOnly icon={X} aria-label="Choose a different customer" onClick={onClear} />
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); find(); }}>
        <div style={{ flex: 1 }}>
          <Input
            aria-label="Customer AZM ID"
            placeholder="Customer AZM ID, for example AZM-123456789"
            value={azamanId}
            onChange={(e) => { setAzamanId(e.target.value); setProblem(null); }}
          />
        </div>
        <Button type="submit" icon={Search} busy={busy}>Find</Button>
      </form>
      {problem && <div role="alert" style={{ font: '500 12.5px/1.4 var(--font)', color: 'var(--stop)' }}>{problem}</div>}
    </div>
  );
}

// ── The form ────────────────────────────────────────────────────────────────
export default function CreateInvoiceDialog({ onClose, onSaved }) {
  const rights = useInvoiceRights();
  const [customer, setCustomer] = useState(null);
  const [lines, setLines] = useState([{ ...BLANK_LINE }]);
  const [taxes, setTaxes] = useState([]);
  const [taxTouched, setTaxTouched] = useState(false);
  const [defaultApplied, setDefaultApplied] = useState(false);
  const [locationId, setLocationId] = useState('');
  const [tableId, setTableId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // null | 'save' | 'send'

  const locationsQuery = useQuery({
    queryKey: ['biz-locations'],
    queryFn: () => locApi.list(),
    enabled: rights.locations,
  });
  const locations = (locationsQuery.data?.locations || []).filter((l) => l.isActive !== false);
  const chosenLocation = locations.find((l) => l.id === locationId);
  const tables = chosenLocation?.tables || [];

  const presetsQuery = useQuery({
    queryKey: ['tax-presets'],
    queryFn: () => bookingOpsApi.taxPresets(),
    enabled: rights.presets,
    retry: false,
  });
  const presets = presetsQuery.data?.presets || [];
  const presetsUnreadable = !rights.presets || presetsQuery.isError;

  // The business's default tax goes on the form once, where it can be seen and removed.
  useEffect(() => {
    if (defaultApplied || !presetsQuery.isSuccess) return;
    setDefaultApplied(true);
    const preset = (presetsQuery.data?.presets || []).find((p) => p.isDefault);
    if (preset) setTaxes((rows) => (rows.length ? rows : [taxLineFromPreset(preset)]));
  }, [defaultApplied, presetsQuery.isSuccess, presetsQuery.data]);

  const dirty = Boolean(customer || note.trim() || taxTouched || lines.some((l) => l.description.trim() || l.unitPrice.trim()));

  // ── Lines and taxes ──────────────────────────────────────────────────────
  const setLine = (i, key, value) => setLines((rows) => rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  const addLine = () => setLines((rows) => [...rows, { ...BLANK_LINE }]);
  const removeLine = (i) => setLines((rows) => (rows.length > 1 ? rows.filter((_, j) => j !== i) : rows));
  const setTax = (i, key, value) => { setTaxTouched(true); setTaxes((rows) => rows.map((r, j) => (j === i ? { ...r, [key]: value } : r))); };
  const addTax = () => { setTaxTouched(true); setTaxes((rows) => [...rows, { ...BLANK_TAX }]); };
  const removeTax = (i) => { setTaxTouched(true); setTaxes((rows) => rows.filter((_, j) => j !== i)); };
  const addPreset = (id) => {
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setTaxTouched(true);
    setTaxes((rows) => [...rows, taxLineFromPreset(preset)]);
  };

  const totals = previewTotals(lines, taxes);

  // ── What is sent ─────────────────────────────────────────────────────────
  const build = () => {
    if (!customer) return { error: 'Find the customer by their AZM ID first.' };
    const lineItems = [];
    for (const [i, line] of lines.entries()) {
      const description = line.description.trim();
      if (!description && !line.unitPrice.trim() && lines.length > 1) continue; // an empty extra row
      const n = i + 1;
      if (!description) return { error: `Line ${n} needs a description.` };
      const quantity = parseQuantity(line.quantity);
      if (quantity === null) return { error: `Line ${n}: the quantity must be a whole number, 1 or more.` };
      const unitPrice = parsePrice(line.unitPrice);
      if (unitPrice === null) return { error: `Line ${n}: the price must be a number with at most 8 decimals, for example 12.50.` };
      lineItems.push({ description, quantity, unitPrice });
    }
    if (lineItems.length === 0) return { error: 'Add at least one line with a description and a price.' };

    const taxLines = [];
    for (const tax of taxes) {
      const name = tax.name.trim();
      if (!name && !tax.value.trim()) continue;
      if (!name) return { error: 'Every tax needs a name.' };
      const value = parseTaxValue(tax.value);
      if (value === null) return { error: `The value of "${name}" must be a number with at most 4 decimals.` };
      taxLines.push({ name, type: tax.type === 'FLAT' ? 'FLAT' : 'PERCENTAGE', value });
    }
    // With nothing written, and no way to see the presets, leave taxLines out: the server then adds the default one.
    const leaveTaxesToServer = presetsUnreadable && !taxTouched && taxes.length === 0;
    return {
      payload: {
        customerId: customer.id,
        locationId: locationId || undefined,
        tableId: tableId || undefined,
        lineItems,
        ...(leaveTaxesToServer ? {} : { taxLines }),
        businessNote: note.trim() || undefined,
      },
    };
  };

  const submit = async (andSend) => {
    setError(null);
    const built = build();
    if (built.error) { setError(built.error); return; }
    setBusy(andSend ? 'send' : 'save');
    let invoice;
    try {
      invoice = (await invoicesApi.create(built.payload))?.invoice;
      if (!invoice?.id) throw new Error('The server did not return the invoice.');
    } catch (e) {
      setError(`The invoice was not saved. ${whyFailed(e)}`);
      setBusy(null);
      return;
    }
    if (!andSend) {
      toast.go(`${invoice.invoiceRef} saved as a draft.`);
      setBusy(null);
      onSaved(invoice);
      return;
    }
    try {
      await invoicesApi.send(invoice.id);
      toast.go(`${invoice.invoiceRef} sent to ${customer.username}.`);
    } catch (e) {
      // The draft exists now, so the dialog does not stay open to make a second one.
      toast.stop(`${invoice.invoiceRef} was saved as a draft but could not be sent`, { description: whyFailed(e) });
    }
    setBusy(null);
    onSaved(invoice);
  };

  const blocked = Boolean(busy) || (rights.presets && presetsQuery.isLoading);

  return (
    <Dialog open onClose={() => { if (!busy && !dirty) onClose(); }} title="New invoice" width={700}>
      <div style={{ display: 'grid', gap: 20, maxHeight: '66vh', overflowY: 'auto', paddingRight: 2 }}>
        <section style={{ display: 'grid', gap: 8 }} aria-label="Customer">
          <h3 style={heading}>Customer</h3>
          <CustomerLookup customer={customer} onSelect={setCustomer} onClear={() => setCustomer(null)} />
        </section>

        <section style={{ display: 'grid', gap: 8 }} aria-label="Items">
          <h3 style={heading}>Items</h3>
          {lines.map((line, i) => (
            <div key={i} style={rowStyle}>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <Input aria-label={`Item ${i + 1} description`} maxLength={200} placeholder="Description" value={line.description} onChange={(e) => setLine(i, 'description', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 68px' }}>
                <Input aria-label={`Item ${i + 1} quantity`} inputMode="numeric" placeholder="Qty" value={line.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 104px' }}>
                <Input aria-label={`Item ${i + 1} price`} inputMode="decimal" placeholder="Price" value={line.unitPrice} onChange={(e) => setLine(i, 'unitPrice', e.target.value)} />
              </div>
              <div style={amountStyle}>{fmtDollar(totals.lineTotals[i])}</div>
              <Button variant="ghost" size="xs" iconOnly icon={Trash2} aria-label={`Remove item ${i + 1}`} disabled={lines.length === 1} onClick={() => removeLine(i)} style={{ marginTop: 6 }} />
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Button variant="ghost" size="sm" icon={Plus} onClick={addLine}>Add an item</Button>
            <span style={small}>Subtotal <strong style={{ font: '620 13px/1 var(--mono)', color: 'var(--text)' }}>{fmtDollar(totals.subtotal)}</strong></span>
          </div>
        </section>

        <section style={{ display: 'grid', gap: 8 }} aria-label="Taxes and charges">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h3 style={heading}>Taxes and charges</h3>
            {presets.length > 0 && (
              <div style={{ minWidth: 200 }}>
                <Select
                  aria-label="Add a saved tax"
                  value=""
                  onChange={(e) => addPreset(e.target.value)}
                  options={[{ value: '', label: 'Add a saved tax' }, ...presets.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.type === 'PERCENTAGE' ? `${toNumber(p.value) ?? ''}%` : fmtDollar(p.value)})`,
                  }))]}
                />
              </div>
            )}
          </div>
          {presetsUnreadable && taxes.length === 0 && (
            <div style={small} data-testid="tax-default-note">
              {presetsQuery.isError
                ? 'Your saved taxes could not be loaded just now. '
                : 'Saved taxes are not shown to you. '}
              Unless you add taxes here, the default tax saved for this business, if there is one, is added when the invoice is saved.
            </div>
          )}
          {taxes.map((tax, i) => (
            <div key={i} style={rowStyle}>
              <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                <Input aria-label={`Tax ${i + 1} name`} maxLength={100} placeholder="For example VAT" value={tax.name} onChange={(e) => setTax(i, 'name', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 92px' }}>
                <Select aria-label={`Tax ${i + 1} type`} value={tax.type} onChange={(e) => setTax(i, 'type', e.target.value)} options={[{ value: 'PERCENTAGE', label: '%' }, { value: 'FLAT', label: 'Flat $' }]} />
              </div>
              <div style={{ flex: '0 0 96px' }}>
                <Input aria-label={`Tax ${i + 1} value`} inputMode="decimal" placeholder="Value" value={tax.value} onChange={(e) => setTax(i, 'value', e.target.value)} />
              </div>
              <div style={amountStyle}>{fmtDollar(totals.taxAmounts[i])}</div>
              <Button variant="ghost" size="xs" iconOnly icon={Trash2} aria-label={`Remove tax ${i + 1}`} onClick={() => removeTax(i)} style={{ marginTop: 6 }} />
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Button variant="ghost" size="sm" icon={Plus} onClick={addTax}>Add a tax</Button>
            {totals.taxTotal > 0 && <span style={small}>Taxes <strong style={{ font: '620 13px/1 var(--mono)', color: 'var(--text)' }}>{fmtDollar(totals.taxTotal)}</strong></span>}
          </div>
        </section>

        <section style={{ display: 'grid', gap: 8 }} aria-label="Place">
          <h3 style={heading}>Place</h3>
          {!rights.locations ? (
            <div style={small}>Choosing a location needs the locations, tables or reservations right. The invoice can be saved without one.</div>
          ) : locationsQuery.isLoading ? (
            <div style={small}>Loading your locations.</div>
          ) : locationsQuery.isError ? (
            <div role="status" style={{ ...small, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Your locations could not be loaded just now. The invoice can be saved without one.</span>
              <Button variant="ghost" size="xs" onClick={() => locationsQuery.refetch()}>Try again</Button>
            </div>
          ) : locations.length === 0 ? (
            <div style={small}>No locations are set up for this business, so the invoice carries none.</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
              <Select
                label="Location (optional)"
                value={locationId}
                onChange={(e) => { setLocationId(e.target.value); setTableId(''); }}
                options={[{ value: '', label: 'No location' }, ...locations.map((l) => ({ value: l.id, label: l.label }))]}
              />
              <Select
                label="Table (optional)"
                value={tableId}
                onChange={(e) => setTableId(e.target.value)}
                disabled={!chosenLocation || tables.length === 0}
                options={[{ value: '', label: tables.length ? 'No table' : 'None' }, ...tables.map((t) => ({ value: t.id, label: t.label }))]}
              />
            </div>
          )}
        </section>

        <Textarea
          label="Note for the customer (optional)"
          placeholder="Shown to the customer on this invoice"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />

        <div style={{ display: 'grid', gap: 6, padding: '12px 14px', borderRadius: 'var(--r3)', background: 'var(--surface-sunk)', border: '1px solid var(--line)' }}>
          <PreviewRow label="Subtotal" value={fmtDollar(totals.subtotal)} />
          {taxes.map((tax, i) => ((tax.name.trim() || tax.value.trim()) ? (
            <PreviewRow key={i} label={`${tax.name.trim() || 'Tax'}${tax.type === 'PERCENTAGE' && tax.value.trim() ? ` (${tax.value.trim()}%)` : ''}`} value={fmtDollar(totals.taxAmounts[i])} />
          ) : null))}
          <div style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
            <PreviewRow label="Bill total (preview)" value={fmtDollar(totals.billTotal)} strong />
          </div>
          <div style={small}>In USDC. The server works out the final amounts when the invoice is saved.</div>
        </div>
      </div>

      {error && <div role="alert" style={{ marginTop: 12, font: '500 12.5px/1.45 var(--font)', color: 'var(--stop)' }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>Cancel</Button>
        <Button onClick={() => submit(false)} busy={busy === 'save'} disabled={blocked}>Save as draft</Button>
        <Button variant="primary" icon={Send} onClick={() => submit(true)} busy={busy === 'send'} disabled={blocked}>Create and send</Button>
      </div>
    </Dialog>
  );
}

function PreviewRow({ label, value, strong }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, font: `${strong ? 640 : 480} 13px/1.3 var(--font)`, color: strong ? 'var(--text)' : 'var(--text-2)' }}>
      <span>{label}</span>
      <span style={{ font: `${strong ? 660 : 520} 13px/1.3 var(--mono)`, color: 'var(--text)' }}>{value}</span>
    </div>
  );
}
