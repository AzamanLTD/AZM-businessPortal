/**
 * The counter's two dialogs: opening a tab, and taking cash to close one.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Banknote, CheckCircle2, Smartphone, UserRound } from '@/components/icons';

import { Button, Dialog, Select } from '@/components/instrument';
import { cashSuggestions } from '@/lib/cashAmounts';
import { changeDue, money, minorToString, toMinor } from '@/lib/counterModel';

const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, font: '400 14px/1.45 var(--font)' };
const figure = { color: 'var(--text)', flex: 'none', whiteSpace: 'nowrap' };

/**
 * Open a tab. The server opens a tab for a person with an Azaman account,
 * named by their AZM-ID, and holds one open tab per guest per business; or a
 * walk-in tab for a guest without the app, named by a name or by its table.
 * Every new tab is a cedi tab, priced from the cedi prices and closed here
 * with cash: the business works in cedis only. (A tab opened before this,
 * priced for paying in the app, is still shown, with a dash for its money.)
 */
export function OpenTabDialog({ open, onClose, onOpen, busy, error, pastGuests, locations, locationsRefused, tables, tablesLoading, onLocation }) {
  const [who, setWho] = useState('APP');
  const [azamanId, setAzamanId] = useState('');
  const [guestLabel, setGuestLabel] = useState('');
  const [locationId, setLocationId] = useState('');
  const [tableId, setTableId] = useState('');
  const currency = 'GHS';

  useEffect(() => {
    if (open) { setWho('APP'); setAzamanId(''); setGuestLabel(''); setLocationId(''); setTableId(''); }
  }, [open]);

  // One branch is no choice: it is taken, and only its table is asked for.
  const only = locations.length === 1 ? locations[0].id : null;
  useEffect(() => {
    if (open && only && !locationId) { setLocationId(only); onLocation(only); }
  }, [open, only, locationId, onLocation]);

  const id = azamanId.trim();
  const label = guestLabel.trim();
  const walkIn = who === 'WALK_IN';
  // The server names a walk-in tab by the name given, else by its table's label.
  const ready = walkIn ? !!(label || tableId) : !!id;
  const choice = (group, value, current, set, Icon, title, body) => {
    const active = current === value;
    return (
      <button type="button" role="radio" aria-checked={active} data-testid={`${group}-${value}`} onClick={() => set(value)}
        style={{
          flex: '1 1 180px', textAlign: 'left', padding: 14, borderRadius: 'var(--r4)', cursor: 'pointer', font: 'inherit',
          border: `1px solid ${active ? 'var(--accent-ink)' : 'var(--line-firm)'}`,
          outline: active ? '1px solid var(--accent-ink)' : 'none', outlineOffset: -2,
          background: active ? 'var(--accent-soft)' : 'var(--surface)',
        }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>
          <Icon size={16} strokeWidth={1.75} />{title}
        </div>
        <div className="i-small" style={{ marginTop: 4 }}>{body}</div>
      </button>
    );
  };

  const submit = (e) => {
    e.preventDefault();
    if (!ready) return;
    if (walkIn) onOpen({ walkIn: true, guestLabel: label, locationId, tableId, currency: 'GHS' });
    else onOpen({ customerAzamanId: id, locationId, tableId, currency });
  };

  return (
    <Dialog open={open} onClose={onClose} title="Open a tab" width={540}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div className="i-field">
          <span className="i-label">Who is it for?</span>
          <div role="radiogroup" aria-label="Who is it for?" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {choice('who', 'APP', who, setWho, Smartphone, 'A guest with the app', 'Found by the AZM-ID in their Azaman app.')}
            {choice('who', 'WALK_IN', who, setWho, UserRound, 'A walk-in guest', 'No app needed. Paid in cash, in cedis.')}
          </div>
        </div>

        {walkIn ? (
          <div className="i-field">
            <label className="i-label" htmlFor="tab-walk-in">Guest's name</label>
            <input id="tab-walk-in" className="i-input" value={guestLabel} onChange={(e) => setGuestLabel(e.target.value)} maxLength={100}
              placeholder="A name to call out, or leave it for the table's" autoComplete="off" style={{ height: 'var(--h-lg)' }} />
            <div className="i-small">Give a name, or pick a table below: the tab is called by one of them.</div>
          </div>
        ) : (
          <>
            <div className="i-field">
              <label className="i-label" htmlFor="tab-guest">Guest's AZM-ID</label>
              <input id="tab-guest" className="i-input" value={azamanId} onChange={(e) => setAzamanId(e.target.value)}
                placeholder="As shown in their Azaman app" autoComplete="off" style={{ height: 'var(--h-lg)' }} />
              {pastGuests.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }} aria-label="Guests who have been here before">
                  {pastGuests.slice(0, 8).map((g) => (
                    <button key={g.id} type="button" data-testid={`past-guest-${g.id}`} onClick={() => setAzamanId(g.azamanId || '')}
                      style={{ height: 'var(--h-sm)', padding: '0 12px', borderRadius: 'var(--rp)', border: '1px solid var(--line-firm)', background: 'var(--surface)', font: '500 13px/1 var(--font)', cursor: 'pointer', color: 'var(--text-2)' }}>
                      @{g.username}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="i-field" data-testid="pay-GHS">
              <span className="i-label">How will they pay?</span>
              <div className="i-small" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Banknote size={16} strokeWidth={1.75} />
                Cash, in cedis. Priced from your cedi prices; you close it here when they pay.
              </div>
            </div>
          </>
        )}

        {!locationsRefused && locations.length > 0 && (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {!only && <div className="i-field" style={{ flex: '1 1 180px' }}>
              <label className="i-label" htmlFor="tab-location">Branch</label>
              <Select id="tab-location" value={locationId} style={{ height: 'var(--h-lg)' }}
                onChange={(e) => { setLocationId(e.target.value); setTableId(''); onLocation(e.target.value); }}
                options={[{ value: '', label: 'No branch' }, ...locations.map((l) => ({ value: l.id, label: l.name || l.label || l.address || 'Branch' }))]} />
            </div>}
            <div className="i-field" style={{ flex: '1 1 180px' }}>
              <label className="i-label" htmlFor="tab-table">Table</label>
              <Select id="tab-table" value={tableId} disabled={!locationId || tablesLoading} style={{ height: 'var(--h-lg)' }}
                onChange={(e) => setTableId(e.target.value)}
                options={[{ value: '', label: !locationId ? 'Pick a branch first' : tablesLoading ? 'Loading…' : 'No table' },
                  ...tables.map((t) => ({ value: t.id, label: t.label || 'Table' }))]} />
            </div>
          </div>
        )}

        {locationsRefused && (
          <div data-testid="tables-not-allowed" className="i-small">
            This tab will have no table: choosing a branch and table needs the tables right. Ask the owner to add it in Settings, under Team Access.
          </div>
        )}

        {error && (
          <div role="alert" data-testid="open-tab-error" className="i-banner i-banner--stop">
            <AlertCircle size={16} strokeWidth={1.75} />
            <div className="i-banner__body">{error}</div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" size="lg" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" size="lg" busy={busy} disabled={!ready} data-testid="open-tab-submit">Open the tab</Button>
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
  const big = { ...figure, fontSize: 24, fontWeight: 600, letterSpacing: '-0.015em' };

  return (
    <Dialog open={open} onClose={busy ? () => {} : onClose} title={result ? 'Paid' : 'Take cash and close'} width={440}>
      {result ? (
        <div data-testid="cash-result" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '600 15px/1.3 var(--font)', color: 'var(--text)' }}>
            <CheckCircle2 size={18} strokeWidth={1.75} color="var(--go)" /> Recorded
          </div>
          <div style={row}><span className="i-text">Items</span><span className="i-num" style={figure}>{money(toMinor(result.subtotal, 'GHS'), 'GHS')}</span></div>
          <div style={row}><span className="i-text">Tax</span><span className="i-num" style={figure}>{money(toMinor(result.taxTotal, 'GHS'), 'GHS')}</span></div>
          <div style={{ ...row, alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--line)' }}>
            <span className="i-h3">Total</span><span className="i-num" style={{ ...figure, fontSize: 15, fontWeight: 600 }} data-testid="cash-result-total">{money(toMinor(result.grandTotal, 'GHS'), 'GHS')}</span>
          </div>
          <div style={{ ...row, alignItems: 'center', padding: '14px 16px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
            <span className="i-h3">Change to give</span><span className="i-num" style={big} data-testid="cash-result-change">{money(toMinor(result.change, 'GHS'), 'GHS')}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="primary" size="lg" onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={row}><span className="i-text">On the tab</span><span className="i-num" style={figure}>{money(onTab, 'GHS')}</span></div>
          <div style={row}>
            <span className="i-text">Tax</span>
            <span className="i-num" style={figure}>{tax == null ? 'added by the till' : money(tax, 'GHS')}</span>
          </div>
          <div style={{ ...row, alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--line)' }}>
            <span className="i-h3">{tax == null ? 'Due before tax' : 'Due'}</span><span className="i-num" style={big} data-testid="cash-due">{money(due, 'GHS')}</span>
          </div>
          <div className="i-field">
            <label htmlFor="cash-received" className="i-label">Cash received (GH₵)</label>
            <input id="cash-received" className="i-input i-num" inputMode="decimal" autoFocus value={cash}
              onChange={(e) => setCash(e.target.value)} placeholder="0.00" style={{ height: 'var(--h-xl)', fontSize: 20, fontWeight: 600 }} />
            {tax != null && cashSuggestions(due).length > 0 && (
              <div role="group" aria-label="Quick cash amounts" className="pos-pay__quick">
                {cashSuggestions(due).map((p, i) => (
                  <button key={p} type="button" className="pos-pay__amount i-num" aria-pressed={exact && toMinor(cash, 'GHS') === p} onClick={() => setCash(minorToString(p, 'GHS'))}>
                    {i === 0 ? `Exact ${money(p, 'GHS')}` : money(p, 'GHS')}
                  </button>
                ))}
              </div>
            )}
            {cash.trim() !== '' && !exact && <div className="i-small" style={{ color: 'var(--stop)' }}>Enter an amount in cedis, like 120 or 120.50.</div>}
            {exact && given.ok && <div data-testid="cash-change" className="i-small">Change{tax == null ? ' before tax' : ''}: <strong className="i-num" style={{ fontWeight: 600, color: 'var(--text)' }}>{money(given.change, 'GHS')}</strong></div>}
            {exact && !given.ok && <div data-testid="cash-short" className="i-small" style={{ color: 'var(--stop)' }}>That is less than what is due.</div>}
          </div>
          {problem && (
            <div role="alert" data-testid="cash-problem" className="i-banner i-banner--stop">
              <AlertCircle size={16} strokeWidth={1.75} />
              <div className="i-banner__body">{problem}</div>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="ghost" size="lg" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="primary" size="lg" busy={busy} disabled={!exact || !given.ok} data-testid="cash-confirm">Record the payment</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
