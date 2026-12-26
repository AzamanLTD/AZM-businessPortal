// Azaman's own testing businesses, one for each kind, on the first page an
// administrator sees. Those that stand are opened from here; those that are
// missing are made from here.
//
//   GET  /api/admin/testing-businesses   business.manage   the five kinds and the business each has
//   POST /api/admin/testing-businesses   business.manage   { vertical, businessName } → what was made and what was not
//
// Nothing is called made before the server says so, and one that fails does
// not stop the others. A role without the right is not shown the panel.
import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '@/lib/api';
import { Button, Card, Tag } from '@/components/instrument';
import { BedDouble, BusFront, Fuel, Plus, ShoppingBag, UtensilsCrossed } from '@/components/icons';

const KIND = { EAT: 'Eat', SHOP: 'Shop', STAY: 'Stay', RIDE: 'Ride', FUEL: 'Fuel' };
const ICON = { EAT: UtensilsCrossed, SHOP: ShoppingBag, STAY: BedDouble, RIDE: BusFront, FUEL: Fuel };
const PIECE = { branch: 'a branch', tables: 'tables', products: 'products', rooms: 'rooms', trips: 'trips', storefront: 'a page' };
const pieces = (list) => list.map((p) => PIECE[p] || p).join(', ');

export default function TestingPlaces({ onOpen, onMade, busy }) {
  const [kinds, setKinds] = useState(null); // null until the server answered
  const [refused, setRefused] = useState(false);
  const [problem, setProblem] = useState('');
  const [steps, setSteps] = useState({});
  const [running, setRunning] = useState(false);
  const lock = useRef(false);

  const load = useCallback(async () => {
    setProblem('');
    try {
      const data = await request('/api/admin/testing-businesses');
      if (!Array.isArray(data?.verticals)) throw new Error('The server did not send the list.');
      setKinds(data.verticals);
    } catch (e) {
      if (e?.status === 403 || e?.status === 404) setRefused(true);
      else setProblem(e?.message || 'The list could not be read.');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const make = async (wanted) => {
    if (lock.current) return;
    lock.current = true;
    setRunning(true);
    const put = (vertical, step) => setSteps((s) => ({ ...s, [vertical]: step }));
    wanted.forEach((k) => put(k.vertical, { state: 'waiting' }));
    for (const k of wanted) {
      put(k.vertical, { state: 'making' });
      try {
        const data = await request('/api/admin/testing-businesses', {
          method: 'POST',
          body: JSON.stringify({ vertical: k.vertical, businessName: k.suggestedName }),
        });
        if (!data?.business?.bizId) throw new Error('The server answered without confirming it.');
        put(k.vertical, { state: 'made', missing: data.starter?.missing || [] });
      } catch (e) {
        put(k.vertical, { state: 'failed', message: e?.message || 'It was not made.' });
      }
    }
    await load();
    await Promise.resolve(onMade?.()).catch(() => {});
    setRunning(false);
    lock.current = false;
  };

  if (refused) return null;
  if (problem && !kinds) {
    return (
      <div className="i-banner" data-testid="testing-places-problem">
        <div className="i-banner__body">The testing businesses could not be read. {problem}</div>
        <Button size="sm" onClick={load}>Try again</Button>
      </div>
    );
  }
  if (!kinds) return null;

  // One that was taken down can be brought back, so another is not made unasked.
  const free = kinds.filter((k) => k.available && !k.business && !k.takenDown);
  return (
    <section className="i-section" data-testid="testing-places">
      <div className="i-section__head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'grid', gap: 2, minWidth: 0 }}>
          <h2 className="i-h2">Azaman's testing businesses</h2>
          <p className="i-small" style={{ margin: 0 }}>One of each kind. You run them as their owner would. No real money moves in them.</p>
        </div>
        {free.length > 1 && (
          <Button variant="primary" icon={Plus} loading={running} disabled={running} onClick={() => make(free)}>
            {free.length === 5 ? 'Make all five' : `Make the ${free.length} missing`}
          </Button>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
        {kinds.map((k) => {
          const Icon = ICON[k.vertical];
          const step = steps[k.vertical];
          const label = KIND[k.vertical] || k.vertical;
          return (
            <Card key={k.vertical} data-testid={`testing-place-${k.vertical}`}>
              <div style={{ padding: 16, display: 'grid', gap: 12, alignContent: 'space-between', height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  {Icon ? <Icon size={28} strokeWidth={1.5} /> : <span />}
                  {k.business ? <Tag tone="go">Ready</Tag> : <Tag tone="neutral">{k.takenDown ? 'Taken down' : 'Not made'}</Tag>}
                </div>
                <div style={{ display: 'grid', gap: 2, minWidth: 0 }}>
                  <div className="i-h3">{label}</div>
                  <div className="i-small">{k.business?.businessName || k.takenDown?.businessName || k.suggestedName}</div>
                  {!k.available && <div className="i-small">The server cannot hold this kind yet.</div>}
                  {step?.state === 'waiting' && <div className="i-small">Waiting</div>}
                  {step?.state === 'failed' && <div className="i-small" role="alert">Not made. {step.message}</div>}
                  {step?.missing?.length > 0 && <div className="i-small" role="status">Still to add: {pieces(step.missing)}.</div>}
                </div>
                {k.business && (
                  <Button disabled={busy || running} onClick={() => onOpen(k.business)} aria-label={`Open ${k.business.businessName}`}>Open</Button>
                )}
                {!k.business && !k.takenDown && k.available && (
                  <Button disabled={running} loading={step?.state === 'making'} onClick={() => make([k])} aria-label={`Make the ${label} testing business`}>Make it</Button>
                )}
                {k.takenDown && !k.business && <div className="i-small">Bring it back in the admin portal.</div>}
              </div>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
