/**
 * What needs you now, as a deck: what waits lies over the rest, the urgent
 * first, one card out whole with what to do about it. Under the deck, in one
 * line each, what was asked and is at rest (0), still on its way, refused or
 * not loaded: a figure that did not arrive is "—" and says so, and "nothing
 * needs you" is said only when every figure arrived and every one is 0.
 */
import { Deck } from '@/components/board/Board';
import {
  AlertTriangle, BedDouble, Bus, CalendarDays, Package, Receipt, ShoppingBag, Sparkles, Undo2, Wallet,
} from '@/components/icons';
import { Tag } from '@/components/instrument';
import { TwinStateFrame } from '@/stage';
import Count from '@/components/vertical/Count';
import { fmtCount } from '@/lib/commerceMoney';
import Figure from './Figure';
import { needsYouSummary } from './verticals';

const ICONS = {
  'rooms-to-check': BedDouble, 'returned-cleans': Undo2, 'inspect-cleans': Sparkles, 'boarding-now': Bus, 'payments-to-check': Wallet,
  'orders-waiting': ShoppingBag, 'orders-disputed': AlertTriangle, 'invoices-unpaid': Receipt, 'tabs-to-pay': Receipt, 'reservations-pending': CalendarDays, 'low-stock': Package,
};

/** Urgent before the rest; otherwise in the order they were given. */
const urgentFirst = (a, b) => Number(b.tone === 'stop') - Number(a.tone === 'stop');

/**
 * @param {object} props
 * @param {ReturnType<typeof import('./verticals').needsYouItems>} props.items
 * @param {'full'|'lite'|'still'} props.tier
 * @param {import('react').ReactNode} [props.note]
 */
export function NeedsYou({ items, tier, note = null }) {
  const summary = needsYouSummary(items);
  if (summary.kind === 'none' && !note) return null;
  const waits = items.filter((it) => it.state === 'ready' && it.value > 0).sort(urgentFirst);
  const rest = items.filter((it) => !waits.includes(it));
  return (
    <section className="td-wait" aria-label="What needs you now" data-testid="td-needs">
      <h2 className="td-cap">
        <span>What needs you now</span>
        <span className="td-cap__say" data-kind={summary.kind} data-testid="td-needs-summary">{summary.text}</span>
      </h2>
      {waits.length > 0 && (
        <TwinStateFrame serverState={waits.map((it) => `${it.id} ${it.value}`).join(', ')} tier={tier} className="td-frame">
          <div data-tone="wait">
            <Deck label="What needs you now" cards={waits.map((it) => ({
              key: it.id, name: it.label, icon: ICONS[it.id], says: `${it.hint}.`, act: it.act, to: it.to, tone: it.tone, testId: `td-${it.id}`,
              tag: it.tone === 'stop' ? <Tag tone="stop">Urgent</Tag> : null,
              count: <span data-testid={`td-${it.id}-value`}><Count value={fmtCount(it.value)} tier={tier} /></span>,
            }))} />
          </div>
        </TwinStateFrame>
      )}
      {summary.kind === 'clear' && (
        <div className="bd-clear"><b>All caught up</b><span>Every list was read and nothing is waiting.</span></div>
      )}
      {rest.length > 0 && (
        <div className="td-rest">
          {rest.map((it, i) => (
            <Figure key={it.id} id={it.id} kind="line" to={it.to} label={it.label} icon={ICONS[it.id]} state={it.state}
              value={fmtCount(it.value)} right={it.right} error={it.error} tier={tier} index={i} />
          ))}
        </div>
      )}
      {note}
    </section>
  );
}
