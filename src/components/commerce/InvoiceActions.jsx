/**
 * The small questions an invoice asks before it acts: "void it?", "email it
 * where?" and "how were you paid?". They are drawn the same inside a dialog on the list and
 * inline inside an invoice's own details (a dialog never opens over a dialog).
 *
 * Voiding takes no reason: the server neither reads nor keeps one
 * (businessInvoiceController.voidInvoice).
 */
import { useState } from 'react';
import { Ban, Banknote, Building2, Mail, Smartphone } from '@/components/icons';
import { Button, Input } from '@/components/instrument';
import { PAID_BY } from './invoiceModel';
import './invoice-paper.css';

/** `refs` are the invoice references about to be voided. */
export function VoidConfirm({ refs = [], busy = false, onConfirm, onCancel }) {
  const many = refs.length > 1;
  return (
    <div data-testid="void-confirm" style={{ display: 'grid', gap: 16 }}>
      <p className="i-text" style={{ margin: 0 }}>
        {many
          ? `${refs.length} invoices will be voided. `
          : `${refs[0] || 'This invoice'} will be voided. `}
        A voided invoice can no longer be sent or paid, and this cannot be undone.
      </p>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>Keep {many ? 'them' : 'it'}</Button>
        <Button variant="danger" icon={Ban} onClick={onConfirm} busy={busy}>
          {many ? `Void ${refs.length} invoices` : 'Void invoice'}
        </Button>
      </div>
    </div>
  );
}

/** `onSend(email)` gets the typed address, or undefined to use the customer's own. */
export function EmailForm({ busy = false, onSend, onCancel }) {
  const [email, setEmail] = useState('');
  const typed = email.trim();
  const looksRight = !typed || /^\S+@\S+\.\S+$/.test(typed);
  return (
    <form
      data-testid="email-form"
      style={{ display: 'grid', gap: 16 }}
      onSubmit={(e) => { e.preventDefault(); if (looksRight) onSend(typed || undefined); }}
    >
      <Input
        label="Send to"
        type="email"
        placeholder="Leave blank to use the customer's own email"
        hint={looksRight ? "The customer's email on their Azaman account is used when this is blank." : 'That does not look like an email address.'}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoFocus
      />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" icon={Mail} busy={busy} disabled={!looksRight}>Send email</Button>
      </div>
    </form>
  );
}

const WAY_ICON = { CASH: Banknote, MOMO: Smartphone, BANK: Building2 };

/**
 * One tap on how the customer paid records it. `methods` are the server's;
 * `onPaid({ method, note })`. There is no second question, because the shop can
 * take it back afterwards.
 */
export function MarkPaidForm({ amount, methods = [], busy = false, onPaid, onCancel }) {
  const [note, setNote] = useState(null); // null until a note is asked for
  const [chosen, setChosen] = useState(null);
  const known = methods.filter((method) => PAID_BY[method]);
  return (
    <div data-testid="mark-paid" style={{ display: 'grid', gap: 12 }}>
      <p className="i-text" style={{ margin: 0 }}>How were you paid {amount}? Your customer is told at once.</p>
      {note !== null && (
        <Input label="Note for your shop only" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} autoFocus />
      )}
      <div className="inv-ways" role="group" aria-label="How the customer paid">
        {known.map((method) => (
          <Button
            key={method} icon={WAY_ICON[method]} disabled={busy} busy={busy && chosen === method}
            onClick={() => { setChosen(method); onPaid({ method, note: (note || '').trim() || undefined }); }}
          >{PAID_BY[method]}</Button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        {note === null ? <Button variant="ghost" onClick={() => setNote('')} disabled={busy}>Add a note</Button> : <span />}
        <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}
