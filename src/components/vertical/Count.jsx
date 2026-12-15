/**
 * A figure that is on screen because the server sent it. When the number
 * changes (a refresh brings a new count) it rolls to the new value on the Full
 * tier; on Lite and Still, and for anything that is not a plain count (a
 * rating, a cedi amount, a dash), the text is drawn as it is. It never counts
 * up from 0: a value is mounted as it is, so a figure the server has not sent
 * is never briefly shown as a number.
 */
import { useEffect, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';

const WHOLE = /^\d{1,3}(,\d{3})+$|^\d+$/;

/** The whole number a count's text stands for, or null when the text is anything else. */
export function wholeCount(text) {
  if (typeof text === 'number') return Number.isInteger(text) && text >= 0 ? text : null;
  if (typeof text !== 'string' || !WHOLE.test(text)) return null;
  return Number(text.replace(/,/g, ''));
}

/**
 * Plain text as it arrives; from the first time the server's number changes
 * (a refresh), the digits roll from the old number to the new one.
 * @param {{ value: import('react').ReactNode, tier?: 'full'|'lite'|'still' }} props
 */
export default function Count({ value, tier = 'full' }) {
  const n = wholeCount(value);
  const last = useRef(n);
  const [flow, setFlow] = useState(null);
  useEffect(() => {
    if (tier !== 'full' || n === null) { last.current = n; setFlow(null); return undefined; }
    if (flow !== null) { setFlow(n); last.current = n; return undefined; }
    if (last.current !== null && last.current !== n) {
      setFlow(last.current);
      const frame = requestAnimationFrame(() => setFlow(n));
      last.current = n;
      return () => cancelAnimationFrame(frame);
    }
    last.current = n;
    return undefined;
  }, [n, tier]); // eslint-disable-line react-hooks/exhaustive-deps
  if (n === null || tier !== 'full' || flow === null) return value;
  return <NumberFlow value={flow} locales="en-US" format={{ useGrouping: true, maximumFractionDigits: 0 }} />;
}
