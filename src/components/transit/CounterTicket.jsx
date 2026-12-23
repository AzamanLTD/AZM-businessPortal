// src/components/transit/CounterTicket.jsx
// A counter ticket exactly as the server issued it (readTicket in
// lib/transitCounterModel.js): the booking reference and six-letter code the
// conductor types, and the QR they scan, drawn only when the server's QR
// names this ticket's own reference and code.

import { QRCodeSVG } from 'qrcode.react';
import { Printer, Send } from '@/components/icons';
import { Button, Card, CardBody, Tag } from '@/components/instrument';
import { Code } from '@/components/transit/TransitBits';
import { ghs, when } from '@/lib/transitView';

const ROW = { display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline' };

export default function CounterTicket({ ticket, smsLine, maySms, smsBusy, onSms, onDone }) {
  const t = ticket;
  const confirmed = t.status === 'CONFIRMED';
  return (
    <Card>
      <CardBody className="az-issued-ticket" style={{ display: 'grid', gap: 14 }} data-testid="counter-ticket" data-counter-print="ticket">
        <div style={{ ...ROW, alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}>
            <div className="i-caption">{t.businessName || 'Ticket'}</div>
            <div className="i-h3" style={{ overflowWrap: 'anywhere' }}>{t.origin || '—'} to {t.destination || '—'}</div>
            {t.routeName && <div className="i-small">{t.routeName}</div>}
          </div>
          <Tag tone={confirmed ? 'go' : t.status === 'IN_PROGRESS' ? 'cool' : 'hold'}>
            {confirmed ? 'Sold' : t.status === 'IN_PROGRESS' ? 'Boarded' : String(t.status || 'Unknown').toLowerCase()}
          </Tag>
        </div>
        <div className="az-issued-ticket__detail" style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'center' }}>
          {t.qr
            ? <div style={{ background: '#fff', padding: 8, borderRadius: 'var(--r2)', lineHeight: 0 }}><QRCodeSVG value={t.qr} size={132} aria-label="Ticket QR code" /></div>
            : <div className="i-small" style={{ maxWidth: 180 }} data-testid="ticket-no-qr">No QR to scan: board by the reference and code.</div>}
          <div style={{ display: 'grid', gap: 8, minWidth: 200, flex: 1 }}>
            <div style={ROW}><span className="i-small">Reference</span><Code>{t.bookingRef}</Code></div>
            <div style={ROW}><span className="i-small">Code</span><span className="i-strong" data-testid="ticket-code" style={{ letterSpacing: '0.12em' }}>{t.code || '—'}</span></div>
            <div style={ROW}><span className="i-small">Leaves</span><span>{when(t.departureAt)}</span></div>
            <div style={ROW}><span className="i-small">Seats</span><span className="i-num" data-testid="ticket-seats">{t.seats.length ? t.seats.map((s) => s.seatId).join(', ') : '—'}</span></div>
            <div style={ROW}><span className="i-small">Buyer</span><span>{t.buyerName || '—'}</span></div>
            <div style={ROW}><span className="i-small">Paid</span><span className="i-num i-strong" data-testid="ticket-total">{ghs(t.totalGhs)}{t.paidBy === 'CASH' ? ' cash' : ''}</span></div>
          </div>
        </div>
        {smsLine && <p className="i-small" role="status" style={{ margin: 0 }} data-testid="ticket-sms">{smsLine}</p>}
        <div className="az-issued-ticket__actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
          {maySms && <Button variant="ghost" icon={Send} busy={smsBusy} onClick={onSms}>Send by SMS again</Button>}
          <Button style={{ minHeight: 48 }} icon={Printer} onClick={() => window.print()}>Print ticket</Button>
          <Button style={{ minHeight: 48 }} variant="primary" onClick={onDone}>Done</Button>
        </div>
      </CardBody>
    </Card>
  );
}
