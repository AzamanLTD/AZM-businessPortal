// Small stat panels for console pages (Check-in): a titled card with one or
// more stats, and a label/value row for short lists. Check-in rendered
// <KpiCard>, <KpiCardStat> and <KpiCardRow> without defining or importing
// them, so the page crashed on load (Reservations defines its own copies).
import { Card } from '@/components/instrument';

export function KpiCard({ title, icon: Icon, children }) {
  return (
    <div className="i-stat" data-glow>
      <div className="i-stat__top">
        <span className="i-stat__label">{title}</span>
        {Icon && <span className="i-stat__icon"><Icon size={16} strokeWidth={2} /></span>}
      </div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

/** A figure in a panel. Its colour is the panel's business: status tones only. */
export function KpiCardStat({ value, label }) {
  return (
    <div>
      <span className="i-stat__value">{value}</span>
      {label && <p className="i-stat__hint">{label}</p>}
    </div>
  );
}

export function KpiCardRow({ label, value, badge }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-[var(--line)] last:border-0">
      <span className="text-sm font-medium text-[var(--text)] truncate">{label}</span>
      <span className="flex items-center gap-2 text-xs text-[var(--text-3)] flex-shrink-0">
        {badge}
        {value}
      </span>
    </div>
  );
}
