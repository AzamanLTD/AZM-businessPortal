/**
 * The home page's first card: the business's money, then what to do next.
 *
 * It shows only figures the portal really has for this business:
 *   - what it earned in the last 30 days (its ledger), against the 30
 *     before, in cedis: the cedi entries as they are (`nativeGhs.revenue`)
 *     plus the older entries the server keeps in USDC at the current rate,
 *     marked "≈" (src/lib/cedi.js). With no rate it is a dash, never 0;
 *   - what is held for open orders (released as each order is completed),
 *     converted the same way;
 *   - how many invoices are still unpaid.
 * It does not show a wallet balance: the business is paid into its owner's
 * Azaman wallet, which also holds the owner's own money, and that is not a
 * business figure to put in front of staff.
 *
 * Who sees what:
 *   - someone with the finance right: the figures;
 *   - staff without it: no figures, a plain sentence, and their own actions.
 * An admin looking in is shown the figures: GET /finance/dashboard answers an
 * admin scoped to the business.
 */
import { Link } from 'react-router-dom';
import { TrendingUp, TrendingDown } from 'lucide-react';

import { toNumber } from '@/lib/commerceMoney';
import { RATE_UNAVAILABLE } from '@/lib/cedi';
import { useCedi } from '@/lib/CediRate';

/** "+12%" against the 30 days before, or null when there is nothing to compare with. */
export function earnedChange(earned, previous) {
  const now = Number(earned) || 0;
  const before = Number(previous) || 0;
  if (before <= 0) return null;
  const pct = ((now - before) / before) * 100;
  const rounded = Math.abs(pct) >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
  if (rounded === 0) return { label: 'Level with the 30 days before', direction: 'flat' };
  return {
    label: `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}% on the 30 days before`,
    direction: rounded > 0 ? 'up' : 'down',
  };
}

/**
 * The finance dashboard answers either bare or wrapped in `data`.
 *
 * `held` is null until the held-money answer has arrived (or if it never
 * does): the card then draws no figure, where 0 would say "nothing is
 * waiting on an order" about a business it has not heard from.
 */
export function readMoney(dashboard, escrow) {
  const d = dashboard?.data ?? dashboard ?? {};
  const e = escrow?.data ?? escrow ?? null;
  const cedis = d.nativeGhs?.revenue;
  return {
    earned: Number(d.revenue ?? d.totalRevenue ?? 0) || 0,
    earnedBefore: Number(d.revenuePrevious ?? 0) || 0,
    // The cedi entries of the same windows; null from a server that does not send them.
    earnedGhs: cedis ? toNumber(cedis.current) : null,
    earnedGhsBefore: cedis ? toNumber(cedis.previous) : null,
    // An answer without the held figure is not "nothing held": no figure.
    held: e ? toNumber(e.totalHeld) : null,
    heldOrders: e ? (toNumber(e.escrowCount) ?? 0) : 0,
  };
}

const shell = {
  position: 'relative',
  overflow: 'hidden',
  borderRadius: 'var(--r5)',
  padding: '16px 20px',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  gap: 16,
  // One flat ink card, the same in light and dark.
  background: 'var(--ink)',
};

const dim = 'var(--ink-lo)';

function Stat({ label, value, hint, testId }) {
  return (
    <div data-testid={testId} style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 500, color: dim }}>{label}</div>
      <div className="i-num" style={{ fontSize: 18, fontWeight: 600, marginTop: 2, color: 'var(--ink-hi)' }}>{value}</div>
      {hint && <div style={{ fontSize: 12, lineHeight: 1.4, color: dim, marginTop: 2 }}>{hint}</div>}
    </div>
  );
}

function Action({ to, label, primary }) {
  return (
    <Link to={to} className={primary ? 'i-ink__btn i-ink__btn--sm i-ink__btn--primary' : 'i-ink__btn i-ink__btn--sm'}>
      {label}
    </Link>
  );
}

/**
 * @param {object} props
 * @param {'figures'|'staff'} props.view
 * @param {boolean} props.loading
 * @param {boolean} props.failed
 * @param {{earned:number, earnedBefore:number, earnedGhs?:number|null, earnedGhsBefore?:number|null, held:number|null, heldOrders:number}} props.money
 * @param {number|null} props.unpaidInvoices  null when not known (not asked, or not answered)
 * @param {Array<{to:string,label:string}>} props.actions  first is the main one
 * @param {string} props.businessName
 * @param {boolean} [props.nothingOpen]  staff whose rights are known and open nothing on this page
 */
export default function MoneyHero({ view, loading, failed, money, unpaidInvoices = null, actions = [], businessName, nothingOpen = false }) {
  const c = useCedi();
  const earned = c.figure({ ghs: money.earnedGhs ?? null, usdc: money.earned });
  const earnedBefore = c.figure({ ghs: money.earnedGhsBefore ?? null, usdc: money.earnedBefore });
  const change = view === 'figures' && !loading && !failed && earned.amount !== null && earnedBefore.amount !== null
    ? earnedChange(earned.amount, earnedBefore.amount) : null;
  const ChangeIcon = change?.direction === 'down' ? TrendingDown : TrendingUp;

  return (
    <section data-testid="money-hero" aria-label="Money" className="i-ink" style={shell}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px 32px' }}>
      <div style={{ minWidth: 0, flex: '1 1 260px' }}>
        {view === 'figures' && (
          <>
            <div style={{ fontSize: 13, fontWeight: 500, color: dim }}>Earned in the last 30 days</div>
            {loading ? (
              <div aria-busy="true" style={{ height: 34, width: 200, marginTop: 6, borderRadius: 'var(--r2)', background: 'var(--ink-wash)' }} />
            ) : failed ? (
              <div data-testid="money-hero-failed" style={{ marginTop: 6, fontSize: 13, lineHeight: 1.45, maxWidth: 420 }}>
                The money figures could not be loaded just now. Your money is not affected. Open Money to try again.
              </div>
            ) : (
              <>
                <div className="i-num" data-testid="money-hero-earned"
                  style={{ fontSize: 'clamp(28px, 3vw, 34px)', fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.1, marginTop: 4 }}>
                  {c.show(earned)}
                </div>
                {change && (
                  <div data-testid="money-hero-change"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 13,
                      color: change.direction === 'down' ? 'var(--ink-down)' : change.direction === 'up' ? 'var(--ink-up)' : dim }}>
                    {change.direction !== 'flat' && <ChangeIcon size={16} strokeWidth={1.75} aria-hidden />}
                    {change.label}
                  </div>
                )}
                {(earned.approx || earned.unavailable) && (
                  <div data-testid="money-hero-cedis" style={{ fontSize: 12, color: dim, marginTop: 4 }}>
                    {earned.unavailable ? `${RATE_UNAVAILABLE}: the figure is shown once the rate is back.` : '≈ Part of it is converted to cedis at the current rate.'}
                  </div>
                )}
              </>
            )}
          </>
        )}
        {view === 'staff' && !nothingOpen && (
          <>
            <div style={{ fontSize: 13, color: dim }}>{businessName || 'Your workplace'}</div>
            <div data-testid="money-hero-staff" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', marginTop: 4, lineHeight: 1.25, maxWidth: 440 }}>
              Here is your work for today.
            </div>
            <div style={{ fontSize: 13, color: dim, marginTop: 4, maxWidth: 440 }}>
              The business's money figures are shown to people the owner has given the finance right.
            </div>
          </>
        )}
        {/* Someone on the team with no right to anything: say so, and who can change it,
            rather than promise "your work for today" above an empty page. */}
        {view === 'staff' && nothingOpen && (
          <>
            <div style={{ fontSize: 13, color: dim }}>{businessName || 'Your workplace'}</div>
            <div data-testid="money-hero-nothing-open" style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', marginTop: 4, lineHeight: 1.25, maxWidth: 440 }}>
              Nothing has been opened to you here yet.
            </div>
            <div style={{ fontSize: 13, color: dim, marginTop: 4, maxWidth: 440 }}>
              The owner chooses what each person on the team can see and do. Ask them to set yours in Settings, under Team Access.
            </div>
          </>
        )}
      </div>

      {/* Each figure is drawn only once it is known: null is "not heard", not 0. */}
      {view === 'figures' && !loading && !failed && (money.held != null || unpaidInvoices != null) && (
        <div style={{ flex: '1 1 300px', maxWidth: 420, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 16, paddingTop: 2 }}>
          {money.held != null && (
            <Stat
              testId="money-hero-held"
              label="Held for open orders"
              value={c.usdc(money.held)}
              hint={money.held > 0
                ? `${money.heldOrders} order${money.heldOrders === 1 ? '' : 's'}. Released as each is completed.`
                : 'Nothing waiting on an order.'}
            />
          )}
          {unpaidInvoices != null && (
            <Stat
              testId="money-hero-invoices"
              label="Invoices unpaid"
              value={String(unpaidInvoices)}
              hint={unpaidInvoices > 0 ? 'Sent and awaiting payment.' : 'All paid, or none sent.'}
            />
          )}
        </div>
      )}
      </div>

      {actions.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {actions.map((a, i) => <Action key={a.to} to={a.to} label={a.label} primary={i === 0} />)}
        </div>
      )}
    </section>
  );
}
