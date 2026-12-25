/**
 * An invoice as a sheet of paper: folded, ruled, in the shop's own colour, with
 * a stamp when the server says it is paid or voided. Used for an invoice that
 * exists (InvoiceDetailDialog) and for one being written (CreateInvoiceDialog).
 *
 * It draws and knows nothing else: every figure arrives as text, already in
 * cedis, and "—" stands for one that is not known.
 *
 * Full has the paper's grain, folds and the falling stamp. Lite keeps the sheet
 * and a short fade. Still moves nothing. The grain and the stamp's worn ink are
 * two small pictures: an SVG noise filter over a sheet this size stalls a browser.
 */
import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/lib/theme';
import { useAzTier } from '@/stage/useAzTier';
import { safeImageUrl } from '@/lib/safeUrl';
import { formatDate } from '@/lib/utils';
import grain from '@/assets/invoice/paper-grain.png';
// Inline, so the stamp is never waiting for (or hidden by) a picture that did not load.
import wear from '@/assets/invoice/stamp-wear.png?inline';
import { TORN_EDGE, bareCedi, paperColours, stampFor } from './invoicePaperLook';
import './invoice-paper.css';

function Logo({ name, src }) {
  const [broken, setBroken] = useState(false);
  const safe = safeImageUrl(src);
  if (safe && !broken) return <img className="inv-logo" src={safe} alt="" onError={() => setBroken(true)} />;
  return <div className="inv-logo" aria-hidden="true">{(String(name || '').trim()[0] || 'A').toUpperCase()}</div>;
}

/** Read as one figure by a screen reader, drawn with a small GH₵. */
function Total({ text }) {
  const known = text.includes('GH₵');
  return (
    <strong>
      <span className="inv-sr">{text}</span>
      <span aria-hidden="true">{known && <small>GH₵</small>}{bareCedi(text)}</span>
    </strong>
  );
}

/**
 * @param {object} props
 * @param {{ name: string, logoUrl?: string, place?: string, colour?: string|null }} props.shop
 * @param {string} [props.reference]        the invoice number, once there is one
 * @param {string} props.billedTo
 * @param {[string, string]} props.date     what the date is, and the date: ['Sent', '22 Dec 2026']
 * @param {string} [props.due]              the day to pay by
 * @param {{ key: string|number, quantity: any, description: string, each: string, amount: string }[]} props.lines
 * @param {{ key: string, name: string, value: string }[]} props.sums
 * @param {{ label: string, value: string }} props.total
 * @param {string} [props.note]
 * @param {string} [props.status]           the server's status; only it stamps the paper
 * @param {string} [props.stampedAt]
 */
export default function InvoicePaper({ shop, reference, billedTo, date, due, lines, sums, total, note, status, stampedAt }) {
  const { theme } = useTheme();
  const [tier] = useAzTier();
  const dark = theme === 'dark';
  const colours = paperColours(shop.colour, dark);
  const stamp = stampFor(status);

  // The stamp falls only when the server's answer changes while the paper is
  // open. An invoice that was already paid opens with it in place.
  const [opened] = useState(status);
  const [changed, setChanged] = useState(false);
  if (!changed && status !== opened) setChanged(true);
  const falls = changed && Boolean(stamp);
  const stampRef = useRef(null);
  useEffect(() => { if (falls) stampRef.current?.scrollIntoView?.({ block: 'center' }); }, [falls, stamp]);

  return (
    <div
      className="inv-desk" data-tier={tier} data-night={dark || undefined} data-testid="invoice-paper"
      style={{
        '--inv-shop': colours.shop, '--inv-on': colours.on, '--inv-ink-shop': colours.ink,
        '--inv-grain': `url("${grain}")`, '--inv-wear': `url("${wear}")`,
      }}
    >
      <div className="inv-lift" data-falls={falls || undefined}>
        <article
          className="inv-paper" data-void={stamp === 'VOID' || undefined}
          data-torn={stamp === 'PAID' || undefined} style={stamp === 'PAID' ? { clipPath: TORN_EDGE } : undefined}
          aria-label={reference ? `Invoice ${reference}` : 'The invoice so far'}
        >
          <div className="inv-crease" style={{ top: '33%' }} aria-hidden="true" />
          <div className="inv-crease" style={{ top: '67%' }} aria-hidden="true" />

          <header className="inv-head">
            <Logo key={shop.logoUrl || 'none'} name={shop.name} src={shop.logoUrl} />
            <div><b>{shop.name}</b>{shop.place && <span>{shop.place}</span>}</div>
          </header>

          <div className="inv-title">
            <h3>Invoice</h3>
            {reference && <div className="inv-no"><span>No.</span> {reference}</div>}
          </div>

          <dl className="inv-meta">
            <div><dt>Billed to</dt><dd>{billedTo}</dd></div>
            <div><dt>{date[0]}</dt><dd>{date[1]}</dd></div>
            {due && <div><dt>Pay by</dt><dd>{due}</dd></div>}
          </dl>

          <table className="inv-lines">
            <thead><tr><th scope="col">Qty</th><th scope="col">Item</th><th scope="col" aria-label="Amount in cedis">GH₵</th></tr></thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.key}>
                  <td>{line.quantity}</td>
                  <td><span className="inv-item">{line.description}</span>{line.each && <span className="inv-each">{bareCedi(line.each)} each</span>}</td>
                  <td>{bareCedi(line.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="inv-sums" data-stamped={stamp ? true : undefined}>
            {stamp && (
              <div ref={stampRef} className="inv-stamp" data-kind={stamp} role="img" data-testid="invoice-stamp"
                aria-label={`${stamp === 'PAID' ? 'Paid' : 'Voided'}${stampedAt ? ` ${formatDate(stampedAt)}` : ''}`}>
                <b>{stamp}</b>{stampedAt && <i>{formatDate(stampedAt)}</i>}
              </div>
            )}
            <dl>
              {sums.map((row) => <div key={row.key}><dt>{row.name}</dt><dd>{bareCedi(row.value)}</dd></div>)}
            </dl>
          </div>

          <div className="inv-grand"><span>{total.label}</span><Total text={total.value} /></div>

          {note && <div className="inv-memo"><span>Note from the shop</span><p>{note}</p></div>}
        </article>
      </div>
    </div>
  );
}
