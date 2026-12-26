/**
 * The home page's first card: the business's money, then what to do next.
 *
 * It shows only figures the portal really has for this business:
 *   - what it earned in the last 30 days (its ledger), against the 30
 *     before, in cedis: the cedi entries as they are (`nativeGhs.revenue`)
 *     plus the older entries the server keeps in USDC at the current rate,
 *     marked "≈" (src/lib/cedi.js). With no rate it is a dash, never 0;
 *   - what is held for open orders (released as each order is completed),
 *     converted the same way, and only when something is held: customers
 *     may pay the business directly, and then nothing ever is;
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

import { ArrowDownRight, ArrowUpRight, Wallet } from '@/components/icons';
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

// A box of the board (styles/board.css): money's own colour where the figures
// are shown, paper for somebody who is shown none.
const dim = 'var(--tone-soft)';

function Stat({ label, value, hint, testId }) {
  return (
    <div data-testid={testId} style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 500, color: dim }}>{label}</div>
      <div className="i-num" style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>{value}</div>
      {hint && <div style={{ fontSize: 12, lineHeight: 1.4, color: dim, marginTop: 2 }}>{hint}</div>}
    </div>
  );
}

/** "GH₵ 1,234.50" with its pesewas pale. */
function Pale({ text }) {
  const at = String(text).lastIndexOf('.');
  if (at < 0) return text;
  return <>{text.slice(0, at)}<span className="bd-big__pale">{text.slice(at)}</span></>;
}

function Action({ to, label, primary }) {
  return (
    <Link to={to} className={primary ? 'td-act td-act--first' : 'td-act'}>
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
 * @param {import('react').ReactNode} [props.children]  the days, drawn under the figure
 * @param {boolean} [props.nothingOpen]  staff whose rights are known and open nothing on this page
 */
export default function MoneyHero({ view, loading, failed, money, unpaidInvoices = null, actions = [], businessName, nothingOpen = false, children = null }) {
  const c = useCedi();
  const earned = c.figure({ ghs: money.earnedGhs ?? null, usdc: money.earned });
  const earnedBefore = c.figure({ ghs: money.earnedGhsBefore ?? null, usdc: money.earnedBefore });
  const change = view === 'figures' && !loading && !failed && earned.amount !== null && earnedBefore.amount !== null
    ? earnedChange(earned.amount, earnedBefore.amount) : null;
  const Way = change?.direction === 'down' ? ArrowDownRight : change?.direction === 'up' ? ArrowUpRight : null;

  return (
    <section data-testid="money-hero" aria-label="Money" className="bd-box td-money" data-tone={view === 'figures' ? 'money' : undefined}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px 32px' }}>
      <div style={{ minWidth: 0, flex: '1 1 260px' }}>
        {view === 'figures' && (
          <>
            <div className="bd-box__top">
              <span className="bd-box__icon"><Wallet size={17} strokeWidth={1.75} aria-hidden /></span>
              <span className="bd-box__name">Earned in the last 30 days</span>
            </div>
            {loading ? (
              <div aria-busy="true" style={{ height: 34, width: 200, marginTop: 6, borderRadius: 'var(--r2)', background: 'var(--tone-well)' }} />
            ) : failed ? (
              <div data-testid="money-hero-failed" style={{ color: dim, marginTop: 6, fontSize: 13, lineHeight: 1.45, maxWidth: 420 }}>
                The money figures could not be loaded just now. Your money is not affected. Open Money to try again.
              </div>
            ) : (
              <>
                <div className="bd-box__figure td-money__figure">
                  <span className="bd-big" data-testid="money-hero-earned"><Pale text={c.show(earned)} /></span>
                  {change && <span className="bd-change" data-way={change.direction} data-testid="money-hero-change">{Way ? <Way size={13} strokeWidth={2.2} aria-hidden /> : null}{change.label}</span>}
                </div>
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
            <div data-testid="money-hero-staff" style={{ color: 'var(--text)', fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', marginTop: 4, lineHeight: 1.25, maxWidth: 440 }}>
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
            <div data-testid="money-hero-nothing-open" style={{ color: 'var(--text)', fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', marginTop: 4, lineHeight: 1.25, maxWidth: 440 }}>
              Nothing has been opened to you here yet.
            </div>
            <div style={{ fontSize: 13, color: dim, marginTop: 4, maxWidth: 440 }}>
              The owner chooses what each person on the team can see and do. Ask them to set yours in Settings, under Team Access.
            </div>
          </>
        )}
      </div>

      {/* Each figure is drawn only once it is known: null is "not heard", not 0. */}
      {view === 'figures' && !loading && !failed && (money.held > 0 || unpaidInvoices != null) && (
        <div style={{ flex: '1 1 300px', maxWidth: 420, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 16, paddingTop: 2 }}>
          {money.held > 0 && (
            <Stat
              testId="money-hero-held"
              label="Held for open orders"
              value={c.usdc(money.held)}
              hint={`${money.heldOrders} order${money.heldOrders === 1 ? '' : 's'}. Released as each is completed.`}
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

      {children ? <div className="td-money__days">{children}</div> : null}

      {actions.length > 0 && (
        <div className="td-money__acts">
          {actions.map((a, i) => <Action key={a.to} to={a.to} label={a.label} primary={i === 0} />)}
        </div>
      )}
    </section>
  );
}
