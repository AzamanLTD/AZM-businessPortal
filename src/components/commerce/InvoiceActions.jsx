/**
 * The two small questions an invoice asks before it acts: "void it?" and
 * "email it where?". They are drawn the same inside a dialog on the list and
 * inline inside an invoice's own details (a dialog never opens over a dialog).
 *
 * Voiding takes no reason: the server neither reads nor keeps one
 * (businessInvoiceController.voidInvoice).
 */
import { useState } from 'react';
import { Ban, Mail } from 'lucide-react';
import { Button, Input } from '@/components/instrument';

const noteStyle = { margin: 0, font: '400 13px/1.5 var(--font)', color: 'var(--text-2)' };

/** `refs` are the invoice references about to be voided. */
export function VoidConfirm({ refs = [], busy = false, onConfirm, onCancel }) {
  const many = refs.length > 1;
  return (
    <div data-testid="void-confirm" style={{ display: 'grid', gap: 14 }}>
      <p style={noteStyle}>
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
      style={{ display: 'grid', gap: 12 }}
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
