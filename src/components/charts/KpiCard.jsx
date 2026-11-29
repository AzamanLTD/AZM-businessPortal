import React from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { AnimatedNumber } from '@/components/instrument';
import { useFxRate } from '@/hooks/useFxRate';

/**
 * A chart page's stat tile, drawn as the kit's tile (.i-stat). A dollar amount
 * carries its cedi equivalent at the current rate, or says it is unavailable.
 * `failed` says the figure could not be loaded; it is never drawn as $0.
 */
export function KpiCard({ label, value, delta, deltaType = 'positive', sparkData, icon: Icon, color, loading, failed }) {
  const fx = useFxRate();

  if (loading) {
    return (
      <div className="i-stat" data-state="loading">
        <span className="i-stat__label">{label}</span>
        <div className="i-skel" style={{ height: 28, width: 96, marginTop: 4 }} />
      </div>
    );
  }
  if (failed) {
    return (
      <div className="i-stat" data-state="failed" data-glow>
        <div className="i-stat__top">
          <span className="i-stat__label">{label}</span>
          {Icon && <span className="i-stat__icon"><Icon size={16} strokeWidth={2} /></span>}
        </div>
        <div className="i-stat__failed" role="status">Could not be loaded just now.</div>
      </div>
    );
  }

  const DeltaIcon = deltaType === 'positive' ? TrendingUp : TrendingDown;
  const isPositive = deltaType === 'positive';

  const numericValue = typeof value === 'string' ? parseFloat(value.replace(/[^0-9.-]/g, '')) : value;
  const hasNumber = !isNaN(numericValue) && numericValue !== null;
  const isDollarAmount = typeof value === 'string' && value.trim().startsWith('$') && Number.isFinite(Number(numericValue));
  const stringPrefix = typeof value === 'string'
    ? (isDollarAmount ? '$' : value.split(/[0-9]/)[0])
    : '';
  const stringSuffix = typeof value === 'string'
    ? (isDollarAmount ? '' : value.replace(/[0-9.,-]/g, '').trim())
    : '';
  const ghsEquivalent = isDollarAmount && fx.isUsable
    ? Number(numericValue) * Number(fx.ghsPerUsdc)
    : null;

  return (
    <div className="i-stat" data-glow data-state="ready">
      <div className="i-stat__top">
        <span className="i-stat__label">{label}</span>
        {Icon && <span className="i-stat__icon"><Icon size={16} strokeWidth={2} /></span>}
      </div>
      <div className="i-stat__value">
        {AnimatedNumber && hasNumber ? (
          <>
            {stringPrefix}
            <AnimatedNumber value={numericValue} format={(n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 })} />
            {stringSuffix && ` ${stringSuffix}`}
          </>
        ) : (
          value
        )}
      </div>
      {isDollarAmount && (
        <p
          className="i-stat__hint"
          title={fx.isUsable ? `Current indicative rate: 1 USDC ≈ GH₵ ${Number(fx.ghsPerUsdc).toFixed(2)} · ${fx.source}` : 'Live GHS rate temporarily unavailable'}
        >
          {ghsEquivalent != null
            ? `≈ GH₵ ${ghsEquivalent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · GHS current equivalent`
            : 'GHS equivalent unavailable'}
        </p>
      )}
      {delta && (
        <span className="i-stat__delta" data-way={isPositive ? 'up' : 'down'}>
          <DeltaIcon size={12} strokeWidth={2.4} />
          {delta}
          <span style={{ fontWeight: 500, opacity: 0.8 }}>vs last period</span>
        </span>
      )}
    </div>
  );
}
