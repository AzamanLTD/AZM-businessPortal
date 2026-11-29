/**
 * The home page's first card: the business's money, then what to do next.
 *
 * It shows only figures the portal really has for this business:
 *   - what it earned in the last 30 days (its ledger), against the 30 before;
 *   - what is held for open orders (released as each order is completed);
 *   - how many invoices are still unpaid.
 * It does not show a wallet balance: the business is paid into its owner's
 * Azaman wallet, which also holds the owner's own money, and that is not a
 * business figure to put in front of staff.
 *
 * Who sees what:
 *   - someone with the finance right: the figures;
 *   - staff without it: no figures, a plain sentence, and their own actions;
 *   - an Azaman admin looking in: a refusal (the server does not serve these
 *     to admin view), never zeros.
 */
import { Link } from 'react-router-dom';
import { ArrowUpRight, TrendingUp, TrendingDown } from 'lucide-react';

import { fmtUSDC } from '@/lib/utils';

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
  return {
    earned: Number(d.revenue ?? d.totalRevenue ?? 0) || 0,
    earnedBefore: Number(d.revenuePrevious ?? 0) || 0,
    held: e ? Number(e.totalHeld ?? 0) || 0 : null,
    heldOrders: e ? Number(e.escrowCount ?? 0) || 0 : 0,
  };
}

const shell = {
  position: 'relative',
  overflow: 'hidden',
  borderRadius: 'var(--r5)',
  padding: '22px 22px 18px',
  minHeight: 212,
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  gap: 18,
  color: '#f4f5f6',
  // Ink, lit from two corners in the business's own colours.
  background:
    'radial-gradient(70% 120% at 100% 0%, color-mix(in oklch, var(--accent) 62%, transparent) 0%, transparent 62%),' +
    'radial-gradient(60% 90% at 0% 100%, color-mix(in oklch, var(--accent-2) 26%, transparent) 0%, transparent 70%),' +
    'linear-gradient(160deg, #101214 0%, #17191d 100%)',
  position: 'relative',
  overflow: 'hidden',
  // the light that follows the mouse (components/desk/glow.js)
  '--glow-r': '280px',
  '--glow-a': '26%',
  boxShadow: '0 1px 0 rgba(255,255,255,0.06) inset, 0 18px 40px -24px rgba(0,0,0,0.55)',
};

const dim = 'rgba(244,245,246,0.66)';

function Stat({ label, value, hint, testId }) {
  return (
    <div data-testid={testId} style={{ minWidth: 0 }}>
      <div style={{ fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', color: dim }}>{label}</div>
      <div className="i-num" style={{ fontSize: 17, fontWeight: 600, marginTop: 4, color: '#f4f5f6' }}>{value}</div>
      {hint && <div style={{ fontSize: 11.5, color: dim, marginTop: 2 }}>{hint}</div>}
    </div>
  );
}

function Action({ to, label, primary }) {
  return (
    <Link
      to={to}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '9px 14px', borderRadius: 'var(--rp)', textDecoration: 'none',
        fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
        color: primary ? '#101214' : '#f4f5f6',
        background: primary ? '#f4f5f6' : 'rgba(255,255,255,0.10)',
        border: primary ? '1px solid transparent' : '1px solid rgba(255,255,255,0.14)',
      }}
    >
      {label}
      <ArrowUpRight size={14} strokeWidth={2} />
    </Link>
  );
}

/**
 * @param {object} props
 * @param {'figures'|'staff'|'admin'} props.view
 * @param {boolean} props.loading
 * @param {boolean} props.failed
 * @param {{earned:number, earnedBefore:number, held:number|null, heldOrders:number}} props.money
 * @param {number|null} props.unpaidInvoices  null when not known (not asked, or not answered)
 * @param {Array<{to:string,label:string}>} props.actions  first is the main one
 * @param {string} props.businessName
 * @param {boolean} [props.nothingOpen]  staff whose rights are known and open nothing on this page
 */
export default function MoneyHero({ view, loading, failed, money, unpaidInvoices = null, actions = [], businessName, nothingOpen = false }) {
  const change = view === 'figures' && !loading && !failed ? earnedChange(money.earned, money.earnedBefore) : null;
  const ChangeIcon = change?.direction === 'down' ? TrendingDown : TrendingUp;

  return (
    <section data-testid="money-hero" aria-label="Money" style={shell} data-glow>
      <div>
        {view === 'figures' && (
          <>
            <div style={{ fontSize: 12.5, color: dim }}>Earned in the last 30 days</div>
            {loading ? (
              <div aria-busy="true" style={{ height: 44, width: 220, marginTop: 10, borderRadius: 10, background: 'rgba(255,255,255,0.10)' }} />
            ) : failed ? (
              <div data-testid="money-hero-failed" style={{ marginTop: 10, fontSize: 14, lineHeight: 1.45, maxWidth: 420 }}>
                The money figures could not be loaded just now. Your money is not affected. Open Money to try again.
              </div>
            ) : (
              <>
                <div className="i-num" data-testid="money-hero-earned"
                  style={{ fontSize: 'clamp(30px, 4.2vw, 44px)', fontWeight: 650, letterSpacing: '-0.03em', lineHeight: 1.05, marginTop: 8 }}>
                  {fmtUSDC(money.earned)}
                </div>
                {change && (
                  <div data-testid="money-hero-change"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 12.5,
                      color: change.direction === 'down' ? '#ffb4a8' : change.direction === 'up' ? '#9be7b5' : dim }}>
                    {change.direction !== 'flat' && <ChangeIcon size={14} strokeWidth={2} />}
                    {change.label}
                  </div>
                )}
              </>
            )}
          </>
        )}
        {view === 'staff' && !nothingOpen && (
          <>
            <div style={{ fontSize: 12.5, color: dim }}>{businessName || 'Your workplace'}</div>
            <div data-testid="money-hero-staff" style={{ fontSize: 20, fontWeight: 650, letterSpacing: '-0.02em', marginTop: 8, lineHeight: 1.25, maxWidth: 440 }}>
              Here is your work for today.
            </div>
            <div style={{ fontSize: 12.5, color: dim, marginTop: 8, maxWidth: 440 }}>
              The business's money figures are shown to people the owner has given the finance right.
            </div>
          </>
        )}
        {/* Someone on the team with no right to anything: say so, and who can change it,
            rather than promise "your work for today" above an empty page. */}
        {view === 'staff' && nothingOpen && (
          <>
            <div style={{ fontSize: 12.5, color: dim }}>{businessName || 'Your workplace'}</div>
            <div data-testid="money-hero-nothing-open" style={{ fontSize: 20, fontWeight: 650, letterSpacing: '-0.02em', marginTop: 8, lineHeight: 1.25, maxWidth: 440 }}>
              Nothing has been opened to you here yet.
            </div>
            <div style={{ fontSize: 12.5, color: dim, marginTop: 8, maxWidth: 440 }}>
              The owner chooses what each person on the team can see and do. Ask them to set yours in Settings, under Team Access.
            </div>
          </>
        )}
        {view === 'admin' && (
          <>
            <div style={{ fontSize: 12.5, color: dim }}>Admin view</div>
            <div data-testid="money-hero-admin" style={{ fontSize: 14, marginTop: 8, lineHeight: 1.45, maxWidth: 460 }}>
              Money figures are served to the business's own people only. In admin view the server refuses them, so none are shown here. This is a refusal, not an empty business.
            </div>
          </>
        )}
      </div>

      {/* Each figure is drawn only once it is known: null is "not heard", not 0. */}
      {view === 'figures' && !loading && !failed && (money.held != null || unpaidInvoices != null) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 16 }}>
          {money.held != null && (
            <Stat
              testId="money-hero-held"
              label="Held for open orders"
              value={fmtUSDC(money.held)}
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

      {actions.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {actions.map((a, i) => <Action key={a.to} to={a.to} label={a.label} primary={i === 0} />)}
        </div>
      )}
    </section>
  );
}
