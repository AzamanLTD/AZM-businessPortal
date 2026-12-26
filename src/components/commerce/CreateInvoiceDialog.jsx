/**
 * New invoice: choose the customer (somebody this shop has dealt with, or
 * anybody by their AZM ID), write the lines and taxes, say by when to pay,
 * and either keep it as a draft or send it to the customer's app.
 *
 * What the server does with it (businessInvoiceController.createInvoice,
 * businessInvoiceService.createInvoice):
 *   - an invoice written here is a cedi bill: it is sent with
 *     `currency: 'GHS'`, and the server keeps its figures in the *Ghs columns
 *     at exact 2 places. The invoice the server answers with must say
 *     `currency: 'GHS'`; if it does not (a server that does not read the
 *     field yet), the invoice is kept as a draft and NOT sent, and the form
 *     says so: cedi figures are never sent out as another currency;
 *   - a cedi invoice cannot be paid inside the Azaman app yet (the server
 *     refuses it, GHS_PAYMENT_RAIL_UNAVAILABLE): the customer pays the shop
 *     directly, and the form says so plainly;
 *   - quantities are whole numbers of at least 1, a price has at most 2
 *     decimals (pesewas), a tax value at most 4, and the server works out
 *     the totals;
 *   - when no `taxLines` are sent at all, the server adds the business's
 *     default tax preset itself. When the presets can be read the default is
 *     put on the form where it can be seen and removed; when they cannot, the
 *     form says so and leaves `taxLines` out, so the default still applies.
 *
 * The invoice is drawn as it is written, on the same paper the customer gets.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search, Send, Trash2, X } from '@/components/icons';

import { invoices as invoicesApi, locations as locApi } from '@/lib/api';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import { Avatar, Button, Dialog, Input, Select, Textarea } from '@/components/instrument';
import { toast } from '@/lib/toast';
import { fmtCedi, toNumber } from '@/lib/commerceMoney';
import { formatDate } from '@/lib/utils';
import { isRefused } from './QueryFailed';
import {
  dayIn, parsePrice, parseQuantity, parseTaxValue, previewTotals, taxLineFromPreset, whyFailed,
} from './invoiceModel';
import { useInvoiceRights } from './useInvoiceRights';
import InvoicePaper from './InvoicePaper';
import { shopColour } from './invoicePaperLook';
import { useAuth } from '@/lib/AuthContext';

const BLANK_LINE = { description: '', quantity: '1', unitPrice: '' };
// A cedi price is kept to the pesewa: at most 2 decimals.
const CEDI_PLACES = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;
const BLANK_TAX = { name: '', type: 'PERCENTAGE', value: '' };

const rowStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 };
// A line's amount, level with the 40px fields beside it.
const amountStyle = { flex: '0 0 92px', textAlign: 'right', font: '500 14px/40px var(--font)', color: 'var(--text)' };
const problemStyle = { margin: 0, font: '400 13px/1.45 var(--font)', color: 'var(--stop)' };

// ── Customer lookup ─────────────────────────────────────────────────────────
function CustomerLookup({ customer, onSelect, onClear }) {
  const [azamanId, setAzamanId] = useState('');
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);

  // Typing asks once it rests. An AZM ID is looked up by Find, for it may be
  // somebody new.
  const [word, setWord] = useState('');
  useEffect(() => {
    const rests = setTimeout(() => setWord(azamanId.trim()), 250);
    return () => clearTimeout(rests);
  }, [azamanId]);
  const known = useQuery({
    queryKey: ['invoice-people', word],
    queryFn: () => invoicesApi.people(word),
    enabled: !customer,
    retry: false,
    placeholderData: (before) => before,
  });
  const people = (known.data?.people || []).slice(0, 6);

  const find = async () => {
    const id = azamanId.trim().toUpperCase();
    setProblem(null);
    if (!id.startsWith('AZM-')) {
      setProblem(people.length ? 'Choose them below, or type their whole AZM ID.' : 'Nobody you have dealt with has that name. Type their AZM ID, for example AZM-123456789.');
      return;
    }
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
        display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 'var(--r4)',
        border: '1px solid var(--line)', background: 'var(--surface-sunk)',
      }}>
        <Avatar name={customer.name || customer.username} src={customer.profilePictureUrl} size={36} />
        <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>
          <div style={{ font: '500 14px/1.4 var(--font)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{customer.name || customer.username}</div>
          {customer.azamanId && <div className="i-small"><span className="i-code" style={{ fontSize: 13, color: 'var(--text-2)' }}>{customer.azamanId}</span></div>}
        </div>
        <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Choose a different customer" onClick={onClear} />
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <form style={{ display: 'flex', gap: 8 }} onSubmit={(e) => { e.preventDefault(); find(); }}>
        <div style={{ flex: 1 }}>
          <Input
            aria-label="Customer name or AZM ID"
            placeholder="Name, or AZM ID"
            value={azamanId}
            onChange={(e) => { setAzamanId(e.target.value); setProblem(null); }}
          />
        </div>
        <Button type="submit" icon={Search} busy={busy}>Find</Button>
      </form>
      {problem && <div role="alert" style={problemStyle}>{problem}</div>}
      {people.length > 0 && (
        <div role="group" aria-label="People you have dealt with" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {people.map((person) => (
            <button
              key={person.id} type="button" data-testid="invoice-person" onClick={() => onSelect(person)}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 40, maxWidth: '100%', padding: '4px 12px 4px 6px', cursor: 'pointer',
                borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', font: '500 13px/1.3 var(--font)',
              }}
            >
              <Avatar name={person.name || person.username} src={person.profilePictureUrl} size={28} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{person.name || person.username}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── By when ─────────────────────────────────────────────────────────────────
const SOON = [['Today', 0], ['In 7 days', 7], ['In 14 days', 14], ['In 30 days', 30]];

function PayBy({ day, onChange }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div role="group" aria-label="Pay by" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {SOON.map(([words, days]) => {
          const value = dayIn(days);
          return <Button key={words} size="sm" variant={day === value ? 'primary' : undefined} aria-pressed={day === value} onClick={() => onChange(day === value ? '' : value)}>{words}</Button>;
        })}
      </div>
      <div style={{ maxWidth: 220 }}>
        <Input label="Another day (optional)" type="date" min={dayIn(0)} max={dayIn(366)} value={day} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}

// ── The form ────────────────────────────────────────────────────────────────
export default function CreateInvoiceDialog({ onClose, onSaved }) {
  const rights = useInvoiceRights();
  const { bizProfile } = useAuth() || {};
  const [customer, setCustomer] = useState(null);
  const [lines, setLines] = useState([{ ...BLANK_LINE }]);
  const [taxes, setTaxes] = useState([]);
  const [taxTouched, setTaxTouched] = useState(false);
  const [defaultApplied, setDefaultApplied] = useState(false);
  const [locationId, setLocationId] = useState('');
  const [tableId, setTableId] = useState('');
  const [note, setNote] = useState('');
  const [dueDate, setDueDate] = useState('');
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

  const dirty = Boolean(customer || dueDate || note.trim() || taxTouched || lines.some((l) => l.description.trim() || l.unitPrice.trim()));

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

  // ── The paper beside the form ────────────────────────────────────────────
  // A line appears once something is written on it; a figure that cannot be
  // worked out yet is a dash, and the total says it is only "so far".
  const written = lines.map((line, i) => ({ line, i })).filter(({ line }) => line.description.trim() || line.unitPrice.trim());
  const priced = ({ line }) => parsePrice(line.unitPrice) !== null && parseQuantity(line.quantity) !== null;
  const anyPriced = written.some(priced);
  const place = [chosenLocation?.label, tables.find((t) => t.id === tableId)?.label].filter(Boolean).join(', ');
  const paper = {
    shop: { name: bizProfile?.businessName || 'Your business', logoUrl: bizProfile?.logoUrl, place, colour: shopColour(null, bizProfile) },
    billedTo: customer?.name || customer?.username || '—',
    date: ['Sent', '—'],
    due: dueDate ? formatDate(dueDate) : null,
    lines: written.length ? written.map((row) => ({
      key: row.i, quantity: parseQuantity(row.line.quantity) ?? '—', description: row.line.description.trim() || '—',
      each: parsePrice(row.line.unitPrice) !== null ? fmtCedi(row.line.unitPrice) : null,
      amount: priced(row) ? fmtCedi(totals.lineTotals[row.i]) : '—',
    })) : [{ key: 'none', quantity: '—', description: 'Your items appear here', each: null, amount: '—' }],
    sums: [
      { key: 'subtotal', name: 'Subtotal', value: anyPriced ? fmtCedi(totals.subtotal) : '—' },
      ...taxes.map((tax, i) => ({
        key: `tax-${i}`, name: `${tax.name.trim() || 'Tax'}${tax.type === 'PERCENTAGE' && tax.value.trim() ? ` ${tax.value.trim()}%` : ''}`,
        value: anyPriced && parseTaxValue(tax.value) !== null ? fmtCedi(totals.taxAmounts[i]) : '—',
      })),
    ],
    total: { label: 'Total so far', value: anyPriced ? fmtCedi(totals.billTotal) : '—' },
    note: note.trim(),
  };

  // ── What is sent ─────────────────────────────────────────────────────────
  const build = () => {
    if (!customer) return { error: 'Choose the customer first.' };
    const lineItems = [];
    for (const [i, line] of lines.entries()) {
      const description = line.description.trim();
      if (!description && !line.unitPrice.trim() && lines.length > 1) continue; // an empty extra row
      const n = i + 1;
      if (!description) return { error: `Line ${n} needs a description.` };
      const quantity = parseQuantity(line.quantity);
      if (quantity === null) return { error: `Line ${n}: the quantity must be a whole number, 1 or more.` };
      const unitPrice = parsePrice(line.unitPrice);
      if (unitPrice === null || !CEDI_PLACES.test(unitPrice)) return { error: `Line ${n}: the price must be an amount in cedis with at most 2 decimals, for example 12.50.` };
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
        currency: 'GHS',
        lineItems,
        ...(leaveTaxesToServer ? {} : { taxLines }),
        businessNote: note.trim() || undefined,
        dueDate: dueDate || undefined,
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
      if (!invoice?.id) throw new Error('Azaman did not return the invoice.');
    } catch (e) {
      setError(`The invoice was not saved. ${whyFailed(e)}`);
      setBusy(null);
      return;
    }
    if (invoice.currency !== 'GHS') {
      // The server kept it in another currency: the cedi figures typed here
      // must not go out to the customer as anything else. The draft holds the
      // cedi figures as another currency, so it is voided at once rather than
      // left in the list where someone could send it. Voiding is its own right
      // (invoices.void); without it the draft stays, and the message says so.
      let voided = false;
      try { await invoicesApi.void(invoice.id); voided = true; } catch { voided = false; }
      toast.stop(`${invoice.invoiceRef} was not sent`, {
        description: voided
          ? 'Azaman did not save it in cedis, so it was voided at once. Nothing reached the customer. Try again later.'
          : 'Azaman did not save it in cedis. Do not send this draft: void it, or ask someone who may void invoices to.',
      });
      setBusy(null);
      onSaved(invoice);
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
      toast.go(`${invoice.invoiceRef} sent to ${customer.name || customer.username}.`);
    } catch (e) {
      // The draft exists now, so the dialog does not stay open to make a second one.
      toast.stop(`${invoice.invoiceRef} was saved as a draft but could not be sent`, { description: whyFailed(e) });
    }
    setBusy(null);
    onSaved(invoice);
  };

  const blocked = Boolean(busy) || (rights.presets && presetsQuery.isLoading);

  return (
    <Dialog open onClose={() => { if (!busy && !dirty) onClose(); }} title="New invoice" width={1080}>
      <div className="inv-write">
      <div style={{ display: 'grid', gap: 20, alignContent: 'start' }}>
        <section style={{ display: 'grid', gap: 10 }} aria-label="Customer">
          <h3 className="i-h3">Customer</h3>
          <CustomerLookup customer={customer} onSelect={setCustomer} onClear={() => setCustomer(null)} />
        </section>

        <section style={{ display: 'grid', gap: 10 }} aria-label="Items">
          <h3 className="i-h3">Items</h3>
          {lines.map((line, i) => (
            <div key={i} className="inv-row" style={rowStyle}>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <Input aria-label={`Item ${i + 1} description`} maxLength={200} placeholder="Description" value={line.description} onChange={(e) => setLine(i, 'description', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 68px' }}>
                <Input aria-label={`Item ${i + 1} quantity`} inputMode="numeric" placeholder="Qty" value={line.quantity} onChange={(e) => setLine(i, 'quantity', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 104px' }}>
                <Input aria-label={`Item ${i + 1} price`} inputMode="decimal" placeholder="Price (GH₵)" value={line.unitPrice} onChange={(e) => setLine(i, 'unitPrice', e.target.value)} />
              </div>
              <div className="i-num" style={amountStyle}>{priced({ line }) ? fmtCedi(totals.lineTotals[i]) : '—'}</div>
              <Button variant="ghost" size="sm" iconOnly icon={Trash2} aria-label={`Remove item ${i + 1}`} disabled={lines.length === 1} onClick={() => removeLine(i)} style={{ marginTop: 4 }} />
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Button variant="ghost" size="sm" icon={Plus} onClick={addLine}>Add an item</Button>
            <span className="i-small">Subtotal <strong className="i-num i-strong">{fmtCedi(totals.subtotal)}</strong></span>
          </div>
        </section>

        <section style={{ display: 'grid', gap: 10 }} aria-label="Taxes and charges">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h3 className="i-h3">Taxes and charges</h3>
            {presets.length > 0 && (
              <div style={{ minWidth: 200 }}>
                <Select
                  aria-label="Add a saved tax"
                  value=""
                  onChange={(e) => addPreset(e.target.value)}
                  options={[{ value: '', label: 'Add a saved tax' }, ...presets.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.type === 'PERCENTAGE' ? `${toNumber(p.value) ?? ''}%` : fmtCedi(p.value)})`,
                  }))]}
                />
              </div>
            )}
          </div>
          {presetsUnreadable && taxes.length === 0 && (
            <div className="i-small" data-testid="tax-default-note">
              {presetsQuery.isError
                ? 'Your saved taxes could not be loaded just now. '
                : 'Saved taxes are not shown to you. '}
              Unless you add taxes here, the default tax saved for this business, if there is one, is added when the invoice is saved.
            </div>
          )}
          {taxes.map((tax, i) => (
            <div key={i} className="inv-row" style={rowStyle}>
              <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                <Input aria-label={`Tax ${i + 1} name`} maxLength={100} placeholder="For example VAT" value={tax.name} onChange={(e) => setTax(i, 'name', e.target.value)} />
              </div>
              <div style={{ flex: '0 0 92px' }}>
                <Select aria-label={`Tax ${i + 1} type`} value={tax.type} onChange={(e) => setTax(i, 'type', e.target.value)} options={[{ value: 'PERCENTAGE', label: '%' }, { value: 'FLAT', label: 'Flat GH₵' }]} />
              </div>
              <div style={{ flex: '0 0 96px' }}>
                <Input aria-label={`Tax ${i + 1} value`} inputMode="decimal" placeholder="Value" value={tax.value} onChange={(e) => setTax(i, 'value', e.target.value)} />
              </div>
              <div className="i-num" style={amountStyle}>{fmtCedi(totals.taxAmounts[i])}</div>
              <Button variant="ghost" size="sm" iconOnly icon={Trash2} aria-label={`Remove tax ${i + 1}`} onClick={() => removeTax(i)} style={{ marginTop: 4 }} />
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Button variant="ghost" size="sm" icon={Plus} onClick={addTax}>Add a tax</Button>
            {totals.taxTotal > 0 && <span className="i-small">Taxes <strong className="i-num i-strong">{fmtCedi(totals.taxTotal)}</strong></span>}
          </div>
        </section>

        <section style={{ display: 'grid', gap: 10 }} aria-label="Pay by">
          <h3 className="i-h3">Pay by</h3>
          <PayBy day={dueDate} onChange={setDueDate} />
        </section>

        <section style={{ display: 'grid', gap: 10 }} aria-label="Place">
          <h3 className="i-h3">Place</h3>
          {!rights.locations ? (
            <div className="i-small">Choosing a location needs the locations, tables or reservations right. The invoice can be saved without one.</div>
          ) : locationsQuery.isLoading ? (
            <div className="i-small">Loading your locations.</div>
          ) : locationsQuery.isError ? (
            <div role="status" className="i-small" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Your locations could not be loaded just now. The invoice can be saved without one.</span>
              <Button variant="ghost" size="sm" onClick={() => locationsQuery.refetch()}>Try again</Button>
            </div>
          ) : locations.length === 0 ? (
            <div className="i-small">No locations are set up for this business, so the invoice carries none.</div>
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
      </div>

      <section className="inv-write__paper" aria-label="The invoice so far" style={{ display: 'grid', gap: 8 }}>
        <InvoicePaper {...paper} />
        <div className="i-small">Azaman works out the final amounts when the invoice is saved.</div>
        <div className="i-small" data-testid="invoice-cedi-pay-note">
          Your customer sees this bill in their Azaman app and pays you directly. Azaman does not take this payment.
        </div>
      </section>
      </div>

      {error && <div role="alert" style={{ ...problemStyle, marginTop: 12 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
        <Button variant="ghost" onClick={onClose} disabled={Boolean(busy)}>Cancel</Button>
        <Button onClick={() => submit(false)} busy={busy === 'save'} disabled={blocked}>Save as draft</Button>
        <Button variant="primary" icon={Send} onClick={() => submit(true)} busy={busy === 'send'} disabled={blocked}>Create and send</Button>
      </div>
    </Dialog>
  );
}
