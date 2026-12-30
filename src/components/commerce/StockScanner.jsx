import { useCallback, useEffect, useRef, useState } from 'react';
import CameraScan from '@/components/CameraScan';
import { Button, Input } from '@/components/instrument';
import { usePaneActive } from '@/lib/paneActive';
import { unitCountText } from './retailModel';

const buttons = { display: 'flex', gap: 8, flexWrap: 'wrap' };
const hit = { minHeight: 48 };
const code = value => typeof value === 'string' && value.length > 0 && value.length <= 100 &&
  value.trim() === value && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);

// Compare every line, including those deliberately left at zero. A status
// alone cannot tell the clerk whether the server applied their short count.
export function confirmsCount(receipt, businessId, lines, body) {
  if (receipt?.businessProfileId !== businessId || !Array.isArray(receipt.items) ||
      receipt.items.length !== lines.length || !lines.length) return false;
  const saved = new Map(receipt.items.map(item => [item?.id, item]));
  return lines.every(line => {
    const row = saved.get(line.id);
    return row && row.productId === line.productId && row.quantity === line.quantity &&
      (row.unitsPerPack ?? null) === (line.unitsPerPack ?? null) &&
      row.receivedQty === (body.came?.[line.id] ?? line.quantity);
  });
}

// A barcode identifies a unit, never a pack. Match the product on this
// order rather than guessing a branch from a barcode shared by outlets.
export function scanLines(lines, products, businessId) {
  if (!businessId || !lines.length || new Set(lines.map(l => l.id)).size !== lines.length) return [];
  const catalogue = new Map();
  for (const product of products) {
    if (catalogue.has(product.id)) return [];
    catalogue.set(product.id, product);
  }
  const seen = new Set();
  const unique = new Map();
  for (const line of lines) {
    if (!line.productId) continue;
    const product = catalogue.get(line.productId);
    if (!product) return [];
    const { barcode } = product;
    if (!code(barcode)) continue;
    if (seen.has(barcode)) {
      unique.delete(barcode);
      continue;
    }
    seen.add(barcode);
    if (product.businessProfileId !== businessId || product.isActive === false ||
        (product.locationId ?? null) !== (line.receiptTrace?.locationId ?? null) ||
        (line.sku && line.sku !== product.sku) || line.unitsPerPack ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1) continue;
    unique.set(barcode, {
      id: line.id, barcode, limit: line.quantity,
      label: [line.productName, line.receiptTrace?.locationName, product.sku].filter(Boolean).join(' · '),
    });
  }
  return [...unique.values()];
}

// Only this field listens for a scanner's Enter key. A scan changes the
// local count, never a stock record. Do not retain a history of raw scans.
export default function StockScanner({ rows, cancel, apply, purchase = false }) {
  const active = usePaneActive();
  const input = useRef(null);
  const [camera, setCamera] = useState(false);
  const [raw, setRaw] = useState('');
  const [counts, setCounts] = useState({});
  const [problem, setProblem] = useState('');
  const [last, setLast] = useState(null);
  useEffect(() => {
    if (!active) {
      setCamera(false);
      setRaw('');
    }
  }, [active]);

  const read = useCallback(value => {
    setCamera(false);
    setRaw('');
    if (!active || document.hidden) return;
    if (value === null) return setProblem('Show one barcode at a time. No unit was added.');
    const item = code(value) && rows.find(row => row.barcode === value);
    if (!item) return setProblem('No matching unit here. Check the barcode or count by hand.');
    const count = counts[item.id] ?? 0;
    if (count >= item.limit) return setProblem('Already counted the full quantity for ' + item.label + '.');
    setProblem('');
    setLast(item.id);
    setCounts({ ...counts, [item.id]: count + 1 });
  }, [active, counts, rows]);

  function add() {
    read(raw);
    input.current?.querySelector('input')?.focus();
  }

  if (!active) return null;
  const counted = rows.filter(row => counts[row.id]);
  const latest = counted.find(row => row.id === last);
  return <div style={{ display: 'grid', gap: 10 }} ref={input}>
    <div className="i-small">Scan one unit at a time. Check the size on each label.
      {purchase && ' Unscanned lines start at zero. Enter packs and sizes by hand after scanning.'}</div>
    {camera ? <CameraScan stock onRead={read} onClose={() => setCamera(false)} /> : <>
      <Input label="Unit barcode" autoFocus={!window.matchMedia?.('(pointer: coarse)').matches}
        autoComplete="off" value={raw}
        onChange={e => { setRaw(e.target.value); setProblem(''); }}
        onKeyDown={e => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat && !e.nativeEvent.isComposing && raw) add();
        }} />
      <div style={buttons}>
        <Button type="button" style={hit} disabled={!raw} onClick={add}>Count unit</Button>
        <Button type="button" style={hit} onClick={() => { setRaw(''); setProblem(''); setCamera(true); }}>Scan with camera</Button>
      </div>
    </>}
    {problem && <div role="alert">{problem}</div>}
    <div role="status">{latest && latest.label + ' · ' + unitCountText(counts[last]) + ' counted'}</div>
    {counted.map(row => <div key={row.id} style={{ ...buttons, alignItems: 'center', overflowWrap: 'anywhere' }}>
      <span>{row.label} · {counts[row.id]} of {row.limit}</span>
      <Button type="button" variant="ghost" style={hit} disabled={camera}
        aria-label={'Remove one ' + row.label} onClick={() => {
          setProblem('');
          setCounts({ ...counts, [row.id]: counts[row.id] - 1 });
        }}>Remove one</Button>
    </div>)}
    <div style={buttons}>
      <Button type="button" variant="ghost" style={hit} onClick={cancel}>Discard scans</Button>
      <Button type="button" style={hit} variant="primary" disabled={camera || !!raw || !counted.length}
        onClick={() => apply(counts)}>Review count</Button>
    </div>
  </div>;
}
