import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export function fmt(amount, decimals = 2) {
  const n = Number(amount);
  if (isNaN(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function fmtCompact(amount) {
  const n = Number(amount);
  if (isNaN(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (Math.abs(n) >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

export function relativeTime(ts) {
  if (!ts) return null;
  const diff = Date.now() - new Date(ts).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export const KYB_STATUS_META = {
  // Status colours from the kit's tokens, so they hold in light and dark.
  UNVERIFIED: { label: 'Not started',   color: 'var(--text-2)', bg: 'var(--surface-sunk)' },
  PENDING:    { label: 'Under review',  color: 'var(--hold)',   bg: 'var(--hold-bg)' },
  VERIFIED:   { label: 'Verified',      color: 'var(--go)',     bg: 'var(--go-bg)' },
  REJECTED:   { label: 'Rejected',      color: 'var(--stop)',   bg: 'var(--stop-bg)' },
};

/** The day for a list: "26 Dec", with the year only when it is another one. */
export function shortDay(value, now = new Date()) {
  const day = value ? new Date(value) : null;
  if (!day || Number.isNaN(day.getTime())) return '';
  const thisYear = day.getFullYear() === now.getFullYear();
  return day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }) });
}
