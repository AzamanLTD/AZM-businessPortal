/**
 * The counter's two dialogs: opening a tab, and taking cash to close one.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, CheckCircle2, Smartphone } from 'lucide-react';

import { Button, Dialog, Select } from '@/components/instrument';
import { changeDue, money, minorToString, toMinor } from '@/lib/counterModel';

const label = { fontSize: 12, fontWeight: 600, color: 'var(--text-2)', display: 'block', marginBottom: 6 };
const hint = { fontSize: 12, color: 'var(--text-3)', lineHeight: 1.45 };

/**
 * Open a tab. The server opens a tab for a person with an Azaman account,
 * named by their AZM-ID, and holds one open tab per guest per business. How
 * the tab will be paid is chosen now, because it decides the price list.
 */
export function OpenTabDialog({ open, onClose, onOpen, busy, error, pastGuests, locations, locationsRefused, tables, tablesLoading, onLocation }) {
  const [azamanId, setAzamanId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [tableId, setTableId] = useState('');
  const [currency, setCurrency] = useState('GHS');

  useEffect(() => {
    if (open) { setAzamanId(''); setLocationId(''); setTableId(''); setCurrency('GHS'); }
  }, [open]);

  const id = azamanId.trim();
  const choice = (value, Icon, title, body) => {
    const active = currency === value;
    return (
      <button type="button" role="radio" aria-checked={active} data-testid={`pay-${value}`} onClick={() => setCurrency(value)}
        style={{
          flex: '1 1 180px', textAlign: 'left', padding: 12, borderRadius: 'var(--r4)', cursor: 'pointer',
          border: active ? '1.5px solid var(--text)' : '1px solid var(--line)', background: 'var(--surface)',
        }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 650, color: 'var(--text)' }}><Icon size={15} />{title}</div>
        <div style={{ ...hint, marginTop: 4 }}>{body}</div>
      </button>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} title="Open a tab" width={520}>
      <form onSubmit={(e) => { e.preventDefault(); if (id) onOpen({ customerAzamanId: id, locationId, tableId, currency }); }}
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <label style={label} htmlFor="tab-guest">Guest's AZM-ID</label>
          <input id="tab-guest" className="i-input" value={azamanId} onChange={(e) => setAzamanId(e.target.value)}
            placeholder="As shown in their Azaman app" autoComplete="off" style={{ height: 'var(--h-lg)' }} />
          {pastGuests.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }} aria-label="Guests who have been here before">
              {pastGuests.slice(0, 8).map((g) => (
                <button key={g.id} type="button" data-testid={`past-guest-${g.id}`} onClick={() => setAzamanId(g.azamanId || '')}
                  style={{ padding: '5px 10px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 12, cursor: 'pointer', color: 'var(--text-2)' }}>
                  @{g.username}
                </button>
              ))}
            </div>
          )}
          <div style={{ ...hint, marginTop: 8 }}>
            A tab is opened for someone with the Azaman app. A guest without the app cannot have a tab yet.
          </div>
        </div>

        <div>
          <span style={label}>How will they pay?</span>
          <div role="radiogroup" aria-label="How will they pay?" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {choice('GHS', Banknote, 'Cash, in cedis', 'Priced from your cedi prices. You close it here when they pay cash.')}
            {choice('USDC', Smartphone, 'In the Azaman app', 'Priced in USDC. You send the bill and they pay it in the app.')}
          </div>
          <div style={{ ...hint, marginTop: 8 }}>This cannot be changed once the tab is open.</div>
        </div>

        {!locationsRefused && locations.length > 0 && (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 180px' }}>
              <label style={label} htmlFor="tab-location">Branch</label>
              <Select id="tab-location" value={locationId} style={{ height: 'var(--h-lg)' }}
                onChange={(e) => { setLocationId(e.target.value); setTableId(''); onLocation(e.target.value); }}
                options={[{ value: '', label: 'No branch' }, ...locations.map((l) => ({ value: l.id, label: l.name || l.label || l.address || 'Branch' }))]} />
            </div>
            <div style={{ flex: '1 1 180px' }}>
              <label style={label} htmlFor="tab-table">Table</label>
              <Select id="tab-table" value={tableId} disabled={!locationId || tablesLoading} style={{ height: 'var(--h-lg)' }}
                onChange={(e) => setTableId(e.target.value)}
                options={[{ value: '', label: !locationId ? 'Pick a branch first' : tablesLoading ? 'Loading…' : 'No table' },
                  ...tables.map((t) => ({ value: t.id, label: t.label || 'Table' }))]} />
            </div>
          </div>
        )}

        {locationsRefused && (
          <div data-testid="tables-not-allowed" style={hint}>
            This tab will have no table: choosing a branch and table needs the tables right. Ask the owner to add it in Settings, under Team Access.
          </div>
        )}

        {error && <div role="alert" data-testid="open-tab-error" style={{ fontSize: 13, color: 'var(--stop)' }}>{error}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!id} data-testid="open-tab-submit">Open the tab</Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Take cash and close a cedi tab.
 *
 * The server decides the total (it adds the business's tax) and records the
 * payment and the business's income together. This dialog shows what is due
 * as far as it is known here, takes the cash, and then shows the server's
 * own figures. One key per tab and cash amount: asking twice with the same
 * cash replays the first answer and never records a second payment.
 */
export function CashCloseDialog({ open, onClose, tab, onTab, tax, close, onDone }) {
  const [cash, setCash] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [result, setResult] = useState(null);
  const keys = useRef(new Map());

  useEffect(() => {
    if (open) { setCash(''); setBusy(false); setProblem(null); setResult(null); }
  }, [open, tab?.id]);

  const due = tax == null ? onTab : onTab + tax;
  const given = useMemo(() => changeDue(cash, due), [cash, due]);
  const exact = /^\d+(\.\d{1,2})?$/.test(cash.trim());

  const submit = async (e) => {
    e.preventDefault();
    if (!exact || busy) return;
    const cashReceived = minorToString(toMinor(cash, 'GHS'), 'GHS');
    const slot = `${tab.id}:${cashReceived}`;
    if (!keys.current.has(slot)) keys.current.set(slot, crypto.randomUUID());
    setBusy(true); setProblem(null);
    try {
      const answer = await close({ tabId: tab.id, cashReceived, idempotencyKey: keys.current.get(slot) });
      setResult(answer);
      onDone(answer);
    } catch (err) {
      if (err?.statusCode == null) {
        setProblem('We did not hear back, so this may or may not have been recorded. Press the button again with the same amount: it will show the first answer and never record twice.');
      } else if (/insufficient cash/i.test(err.message || '')) {
        setProblem('That is not enough for this bill with tax. Nothing was recorded.');
      } else {
        setProblem(`${err.message || 'The tab could not be closed.'} Nothing was recorded.`);
      }
    } finally { setBusy(false); }
  };

  if (!tab) return null;
  const row = { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 };

  return (
    <Dialog open={open} onClose={busy ? () => {} : onClose} title={result ? 'Paid' : 'Take cash and close'} width={420}>
      {result ? (
        <div data-testid="cash-result" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 650, color: 'var(--text)' }}>
            <CheckCircle2 size={18} color="var(--go)" /> Recorded
          </div>
          <div style={row}><span style={{ color: 'var(--text-2)' }}>Items</span><span className="i-num">{money(toMinor(result.subtotal, 'GHS'), 'GHS')}</span></div>
          <div style={row}><span style={{ color: 'var(--text-2)' }}>Tax</span><span className="i-num">{money(toMinor(result.taxTotal, 'GHS'), 'GHS')}</span></div>
          <div style={{ ...row, fontWeight: 700, fontSize: 15 }}><span>Total</span><span className="i-num" data-testid="cash-result-total">{money(toMinor(result.grandTotal, 'GHS'), 'GHS')}</span></div>
          <div style={{ ...row, padding: 12, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', fontWeight: 700, fontSize: 16 }}>
            <span>Change to give</span><span className="i-num" data-testid="cash-result-change">{money(toMinor(result.change, 'GHS'), 'GHS')}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="primary" onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={row}><span style={{ color: 'var(--text-2)' }}>On the tab</span><span className="i-num">{money(onTab, 'GHS')}</span></div>
          <div style={row}>
            <span style={{ color: 'var(--text-2)' }}>Tax</span>
            <span className="i-num">{tax == null ? 'added by the till' : money(tax, 'GHS')}</span>
          </div>
          <div style={{ ...row, fontWeight: 700, fontSize: 17, color: 'var(--text)' }}>
            <span>{tax == null ? 'Due before tax' : 'Due'}</span><span className="i-num" data-testid="cash-due">{money(due, 'GHS')}</span>
          </div>
          <div>
            <label htmlFor="cash-received" style={label}>Cash received (GH₵)</label>
            <input id="cash-received" className="i-input i-num" inputMode="decimal" autoFocus value={cash}
              onChange={(e) => setCash(e.target.value)} placeholder="0.00" style={{ height: 'var(--h-xl)', fontSize: 18, fontWeight: 650 }} />
            {cash.trim() !== '' && !exact && <div style={{ ...hint, color: 'var(--stop)', marginTop: 6 }}>Enter an amount in cedis, like 120 or 120.50.</div>}
            {exact && given.ok && <div data-testid="cash-change" style={{ ...hint, marginTop: 6 }}>Change{tax == null ? ' before tax' : ''}: <strong className="i-num" style={{ color: 'var(--text)' }}>{money(given.change, 'GHS')}</strong></div>}
            {exact && !given.ok && <div data-testid="cash-short" style={{ ...hint, color: 'var(--stop)', marginTop: 6 }}>That is less than what is due.</div>}
          </div>
          {problem && <div role="alert" data-testid="cash-problem" style={{ fontSize: 13, color: 'var(--stop)', lineHeight: 1.45 }}>{problem}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy} disabled={!exact || !given.ok} data-testid="cash-confirm">Record the payment</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
