import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Input } from '@/components/instrument';
import { Pair, Row, Rows, Who } from '@/components/rows/Rows';
import { fmtCount } from '@/lib/commerceMoney';
import QueryFailed from './QueryFailed';
import { trimSerial, validSerial } from './receiptSerials';
import { useRetailClient } from './retailQueries';

const target = { minHeight: 48 };
const count = value => Number.isSafeInteger(value) && value >= 0;
const cursorToken = value => typeof value === 'string' && /^[\w-]{1,3072}$/.test(value);

export function stockPage(data, businessId, trail) {
  const rows = data?.items;
  const next = data?.nextCursor;
  if (data?.success !== true || data.businessProfileId !== businessId ||
      !Array.isArray(rows) || rows.length > 25 ||
      rows.some(row => typeof row?.id !== 'string' || !row.id.trim() ||
        typeof row.name !== 'string' || !row.name.trim() ||
        (row.sku != null && typeof row.sku !== 'string') ||
        [row.stockQty, row.reservedQty].some(n => n !== null && !count(n))) ||
      new Set(rows.map(row => row.id)).size !== rows.length ||
      (next !== null && (!cursorToken(next) || !rows.length || trail.includes(next)))) {
    throw new Error('The stock response could not be verified.');
  }
  return { rows, next };
}

// Only submitted quantities are on order. The server total includes drafts.
// Keep a valid shelf count when delivery details are missing or inconsistent.
export function deliveryDetail(row) {
  const { incomingQty: all, draftIncomingQty: draft, overdueIncomingQty: late, undatedIncomingQty: undated } = row;
  if (!count(all) || !count(draft) || draft > all) return 'On order —';
  const submitted = all - draft;
  const parts = [fmtCount(submitted) + ' on order'];
  if (draft) parts.push(fmtCount(draft) + ' in draft');
  if (count(late) && count(undated) && late <= submitted && undated <= submitted - late) {
    if (late) parts.push(fmtCount(late) + ' overdue');
    if (undated) parts.push(fmtCount(undated) + ' without a delivery date');
  }
  return parts.join(' · ');
}

export function shelfCount(row) {
  if (!count(row.stockQty) || !count(row.reservedQty)) return '—';
  const total = row.stockQty + row.reservedQty;
  return count(total) ? fmtCount(total) : '—';
}

function receiptDate(iso) {
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }) + ' GMT';
}

function SerialReceipt() {
  const { businessId, retailApi } = useRetailClient();
  const [input, setInput] = useState('');
  const [result, setResult] = useState(null);
  const request = useRef(0);
  const serial = trimSerial(input);
  const valid = validSerial(serial);

  // No query key, URL, persistent cache or automatic retry contains a serial.
  // Editing the field retires even a late reply for the same serial.
  async function lookup(event) {
    event.preventDefault();
    if (!valid || result?.loading) return;
    const turn = ++request.current;
    setResult({ loading: true });
    try {
      const data = await retailApi.lookupReceivedSerial(serial);
      if (turn !== request.current) return;
      const row = data?.receipt;
      if (data?.success !== true || data.businessProfileId !== businessId ||
          !validSerial(row?.serialNumber) || row.serialNumber.toUpperCase() !== serial.toUpperCase() ||
          ![row.productId, row.productName, row.locationId, row.locationName, row.poNumber, row.receivedAt]
            .every(value => typeof value === 'string' && value.trim()) || !Number.isFinite(Date.parse(row.receivedAt))) {
        setResult({ message: 'The receipt could not be verified. Check again.' });
        return;
      }
      setResult({ row });
    } catch (error) {
      if (turn !== request.current) return;
      const message = error?.statusCode === 404 && error.code === 'SERIAL_NOT_FOUND'
        ? 'No receipt for this serial number in this shop.'
        : [401, 403].includes(error?.statusCode) ? 'Shop-wide stock access is required to check serial numbers.'
          : 'Serial lookup is unavailable. Try again later.';
      setResult({ message });
    }
  }
  const row = result?.row;
  return (
    <>
      <form onSubmit={lookup} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 8 }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <Input style={target} label="Serial number" placeholder="Type or scan a serial number"
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
            value={input} onChange={event => { request.current++; setResult(null); setInput(event.target.value); }} />
        </div>
        <Button style={target} type="submit" disabled={!valid || result?.loading}>Find receipt</Button>
      </form>
      {serial && !valid && <p role="status">Use up to 64 printable ASCII characters.</p>}
      {result?.loading && <p role="status">Checking receipts…</p>}
      {result?.message && <p role="status">{result.message}</p>}
      {row && <div className="i-well" style={{ padding: 12, overflowWrap: 'anywhere' }} role="status">
        <strong>{row.productName}</strong>
        <div className="i-code" style={{ whiteSpace: 'pre-wrap' }}>{row.serialNumber}</div>
        <p>Received at {row.locationName} · {row.poNumber} · {receiptDate(row.receivedAt)}</p>
        <div className="i-small">Original delivery only. Stock and ownership may have changed.</div>
      </div>}
    </>
  );
}

export default function RetailAvailability() {
  const [serial, setSerial] = useState(false);
  return (
    <section className="i-section" aria-label="Product availability">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        <Button style={target} variant={serial ? 'ghost' : 'default'} aria-pressed={!serial}
          onClick={() => setSerial(false)}>Stock levels</Button>
        <Button style={target} variant={serial ? 'default' : 'ghost'} aria-pressed={serial}
          onClick={() => setSerial(true)}>Serial receipt</Button>
      </div>
      {serial ? <SerialReceipt /> : <StockSearch />}
    </section>
  );
}

function StockSearch() {
  const { businessId, userId, retailApi } = useRetailClient();
  const [input, setInput] = useState('');
  const [search, setSearch] = useState(null);
  const { q, trail = [] } = search ?? {};
  const cursor = trail.at(-1);
  const page = useQuery({
    queryKey: ['retail', 'stock-overview', businessId, userId, q, cursor],
    enabled: !!q, gcTime: 0, retry: false, placeholderData: () => undefined,
    queryFn: async () => stockPage(await retailApi.stockOverview({ q, cursor }), businessId, trail),
  });
  const lookup = event => {
    event.preventDefault();
    const term = input.trim();
    if (!term) return;
    if (term === q && !cursor) page.refetch();
    else setSearch({ q: term, trail: [] });
  };
  return (
    <>
      <form onSubmit={lookup} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 8 }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <Input style={target} label="Product, SKU or barcode" placeholder="Type a name or scan a code" maxLength={100}
            value={input} onChange={event => { setInput(event.target.value); setSearch(null); }} />
        </div>
        <Button style={target} type="submit" disabled={!input.trim() || page.isFetching}>Check stock</Button>
      </form>
      {q && (page.isFetching || page.isPending ? <p role="status">Checking stock…</p> :
        page.isError ? <QueryFailed query={page} what="shop-wide stock" right="retail.view" /> :
        <>
          {!page.data.rows.length ? <p role="status">No matching tracked products on this page.</p> :
            <Rows name="Shop stock" dots={false} head={['Product', 'Available', 'Set aside']}>
              {page.data.rows.map(row => (
                <Row key={row.id}>
                  <Who name={row.name} detail={<><span>{shelfCount(row)} on shelf</span>
                    {row.sku && <> · <span className="i-code">{row.sku}</span></>}
                    <span style={{ display: 'block' }}>{deliveryDetail(row)}</span></>} />
                  <Pair figure main={fmtCount(row.stockQty)} sub="to sell" />
                  <Pair figure main={fmtCount(row.reservedQty)} sub="set aside" />
                </Row>
              ))}
            </Rows>}
          {(cursor || page.data.next) && <div style={{ display: 'flex', gap: 8 }}>
            {cursor && <Button style={target} onClick={() => setSearch({ q, trail: trail.slice(0, -1) })}>Previous products</Button>}
            {page.data.next && <Button style={target} onClick={() => setSearch({ q, trail: [...trail, page.data.next] })}>Next products</Button>}
          </div>}
        </>)}
    </>
  );
}
