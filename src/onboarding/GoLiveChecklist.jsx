import { Button, Tag } from '@/components/instrument';
import { goLiveChecklist } from './placeModel';

const WORDS = { done: 'Done', todo: 'To do', unknown: '—', blocked: 'Blocked' };
const TONES = { done: 'go', todo: 'hold', unknown: 'neutral', blocked: 'stop' };
const GROUPS = [
  { id: 'orders', title: 'Needed before you can take real orders' },
  { id: 'place', title: 'What makes your place worth visiting' },
];

/**
 * "What's left before you can go live", built only from fields the server
 * already sends (see goLiveChecklist). A fact that has not loaded shows "—",
 * and nothing says Done unless the server's own copy says so.
 */
export default function GoLiveChecklist({ profile, locations, products, onGo }) {
  const fuel = profile?.category === 'FUEL';
  const list = goLiveChecklist({ profile, locations, products });
  const groups = fuel ? [{ id: 'orders', title: 'Station account checks' }, GROUPS[1]] : GROUPS;
  return (
    <div style={{ display: 'grid', gap: 18 }} data-testid="golive-checklist">
      <p className="i-muted" style={{ margin: 0 }} role="status">
        {list.anyUnknown ? 'Some answers have not loaded yet, so they show as "—".'
          : list.readyOverall ? 'Everything on the list is done.'
            : `${list.remaining} thing${list.remaining === 1 ? '' : 's'} left.`}
      </p>
      {groups.map((g) => (
        <section key={g.id} style={{ display: 'grid', gap: 8 }} aria-label={g.title}>
          <h3 className="i-caption" style={{ margin: 0 }}>{g.title}</h3>
          {list.items.filter((i) => i.group === g.id).map((i) => (
            <div key={i.id} data-testid={`check-${i.id}`} data-state={i.state}
              style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '6px 12px', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)' }}>{i.label}</div>
                <div className="i-small" style={{ overflowWrap: 'anywhere' }}>{i.detail}</div>
              </div>
              <Tag tone={TONES[i.state]}>{WORDS[i.state]}</Tag>
              {(i.state === 'todo' || i.state === 'blocked') && i.to && (
                <Button style={{ minHeight: 48 }} onClick={() => onGo(i.to)} aria-label={`Open: ${i.label}`}>Open</Button>
              )}
            </div>
          ))}
        </section>
      ))}
      <p className="i-small" style={{ margin: 0 }}>
        {fuel ? 'Customers can find directions. Fuel purchases are unavailable.' : list.readyForOrders ? 'Account checks passed. Confirm your listings and availability before taking orders.' : 'Until the first group is done you can look around and set up, but you will not take real orders.'}
      </p>
    </div>
  );
}
