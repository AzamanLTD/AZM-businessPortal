/**
 * The cedi rate the merchant screens convert with, read once for the app.
 *
 * CediRateProvider reads the server's rate (GET /api/oracle/rates, the same
 * read as src/hooks/useFxRate.js) and hands every screen the cedis per USDC
 * to convert with, or null when there is none to trust (see usableRate in
 * src/lib/cedi.js). A screen asks with useCedi(), which gives it formatters
 * bound to that rate, or renders <Cedi>.
 *
 * Without a provider (a test that mounts one page) there is no rate: a
 * converted figure is a dash with "Rate unavailable", never a made-up value.
 * A test that wants figures passes a fixed rate: <CediRateProvider rate={12.5}>.
 */
import { createContext, useContext, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { request } from './apiCore';
import { unwrapRatePayload } from '@/hooks/useFxRate';
import {
  DASH, RATE_UNAVAILABLE, cediFigure, cediText, fmtGhs, fromUsdc, inCurrency, showCedi, sumFigures, usableRate,
} from './cedi';

const NO_RATE = { rate: null, loading: false };
const CediRateContext = createContext(NO_RATE);

function LiveRate({ enabled, children }) {
  const query = useQuery({
    enabled,
    queryKey: ['fx-rate', 'USDC', 'GHS'],
    queryFn: async () => unwrapRatePayload(await request('/api/oracle/rates')),
    staleTime: 60_000,
    refetchInterval: 10 * 60_000,
    retry: (count, error) => count < 1 && !(error?.statusCode >= 400 && error.statusCode < 500),
  });
  const value = useMemo(() => !enabled ? NO_RATE : ({
    rate: query.data ? usableRate({ ghsPerUsdc: query.data.ghsPerUsdc, lastSync: query.data.lastSync, failed: query.isError }) : null,
    loading: query.isPending,
  }), [enabled, query.data, query.isError, query.isPending]);
  return <CediRateContext.Provider value={value}>{children}</CediRateContext.Provider>;
}

/**
 * @param {object} props
 * @param {boolean} [props.enabled] whether this screen may read conversions
 * @param {number|null} [props.rate]  a fixed rate (tests); left out, the server's is read
 */
export function CediRateProvider({ rate, children, enabled = true }) {
  const fixed = useMemo(() => ({ rate: rate ?? null, loading: false }), [rate]);
  if (rate !== undefined) return <CediRateContext.Provider value={fixed}>{children}</CediRateContext.Provider>;
  return <LiveRate enabled={enabled}>{children}</LiveRate>;
}

/** { rate, loading }: the cedis per USDC to convert with, or null. */
export const useCediRate = () => useContext(CediRateContext);

/**
 * Formatters bound to the current rate:
 *   c.ghs(v)              real cedis
 *   c.usdc(v)             a USDC-only figure, converted: "≈ GH₵ …" or a dash
 *   c.money(v, currency)  either, by the currency the server named
 *   c.of({ ghs, usdc })   a figure with both parts
 *   c.figure(parts)       the figure itself ({ amount, approx, unavailable })
 *   c.sum(figures)        figures added (≈ if any part was converted)
 *   c.show(figure)        a figure as text
 *   c.rate                the rate, or null
 */
export function useCedi() {
  const { rate, loading } = useCediRate();
  return useMemo(() => ({
    rate,
    loading,
    ghs: fmtGhs,
    usdc: (v) => fromUsdc(v, rate),
    money: (v, currency) => inCurrency(v, currency, rate),
    of: (parts) => cediText(parts, rate),
    figure: (parts) => cediFigure(parts, rate),
    sum: sumFigures,
    show: showCedi,
  }), [rate, loading]);
}

/**
 * A figure in cedis. Pass `ghs` (real cedis), `usdc` (kept in USDC, to
 * convert), or both; or a ready `figure`. With no rate for a part that needs
 * one it is a dash with "Rate unavailable" beside it (`note={false}` leaves
 * the note to the caller, which then says it once for the screen).
 */
export function Cedi({ ghs = null, usdc = null, figure, note = true, className, style, testId }) {
  const { rate } = useCediRate();
  const f = figure || cediFigure({ ghs, usdc }, rate);
  const text = showCedi(f);
  return (
    <span className={className} style={style} data-testid={testId}
      title={f.approx && !f.unavailable ? 'Approximate: converted to cedis at the current rate' : undefined}>
      {text}
      {f.unavailable && note && (
        <span className="cedi-note" style={{ marginLeft: 6, fontSize: '0.75em', fontWeight: 400, opacity: 0.75 }}>{RATE_UNAVAILABLE}</span>
      )}
    </span>
  );
}

/** "Rate unavailable", said once under a group of converted figures, when there is no rate. */
export function RateNote({ show = true, style }) {
  const { rate } = useCediRate();
  if (rate !== null || !show) return null;
  return <div role="note" data-testid="rate-unavailable" style={{ fontSize: 12, color: 'var(--text-3)', ...style }}>{RATE_UNAVAILABLE}: cedi figures that need converting are shown as {DASH}.</div>;
}
