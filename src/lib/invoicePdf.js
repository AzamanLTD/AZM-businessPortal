/**
 * Invoice PDF Generator — uses the browser's native print-to-PDF.
 *
 * Opens a new window with a print-optimized invoice layout and auto-triggers
 * the print dialog. The user can "Save as PDF" from there. No external
 * dependencies required — works on all browsers, produces high-quality vector PDF.
 *
 * The layout is the paper the invoice is shown on (components/commerce/InvoicePaper):
 * the shop's own colour, a ruled Qty / Item / GH₵ table, a double rule under the
 * total, and the PAID or VOID stamp of the invoice's own status. On screen the
 * sheet is tinted; printed, it is left white.
 *
 * Usage:
 *   import { generateInvoicePDF } from '@/lib/invoicePdf';
 *   generateInvoicePDF(invoice, businessProfile, { rate });
 */
import { safeUrl } from './safeUrl';
import { fmtGhs, fromUsdc } from './cedi';
import { bareCedi, paperColours, shopColour, stampFor } from '@/components/commerce/invoicePaperLook';
import wear from '@/assets/invoice/stamp-wear.png';

// Every amount is printed in cedis. A cedi invoice (currency 'GHS') keeps its
// money in the *Ghs columns of the invoice, its lines and its taxes: printed
// as they are. An invoice billed in the app keeps dollar figures: each is
// printed as its cedi value at the server rate (`rate`, cedis per dollar),
// marked "≈". It is never printed as dollars.
//
// An amount the invoice does not carry (or cannot be converted without a
// rate) is null here, never 0: the copy says "Not available" for it, and
// without a total no PDF is made at all.
export const NOT_AVAILABLE = 'Not available';
function fmtMoney(n, cedi, rate) {
  if (n == null || n === '') return null;
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  if (cedi) return fmtGhs(v);
  const text = fromUsdc(v, rate);
  return text === '—' ? null : text;
}

// Every text below comes from people (line descriptions, notes, names) and is
// written into a page that shares this portal's origin: it is escaped.
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// A logo is loaded only from what the portal's one URL check accepts, and is
// then escaped for the attribute it goes in.
const logoSrc = (url) => {
  const safe = safeUrl(url);
  return safe ? esc(safe) : '';
};

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function generateInvoicePDF(invoice, bizProfile = {}, { rate = null } = {}) {
  const bizName = esc(bizProfile.businessName || 'Business');
  const bizAddress = esc(bizProfile.address || '');
  const bizPhone = esc(bizProfile.phoneNumber || '');
  const bizEmail = esc(bizProfile.contactEmail || '');
  const bizLogo = logoSrc(bizProfile.logoUrl);
  const bizId = esc(bizProfile.bizId || '');

  const customerName = esc(invoice.customer?.username || 'Customer');
  const customerId = esc(invoice.customer?.azamanId || '');
  const invRef = esc(invoice.invoiceRef || `INV-${invoice.id}`);
  const dates = [
    ['Written', invoice.createdAt], ['Sent', invoice.sentAt], ['Due', invoice.dueDate],
    ...(invoice.status === 'PAID' ? [['Paid', invoice.paidAt]] : []),
    ...(invoice.status === 'VOIDED' ? [['Voided', invoice.voidedAt]] : []),
  ].filter(([, when]) => when);
  const stamp = stampFor(invoice.status);
  const stampedAt = invoice.status === 'PAID' ? invoice.paidAt : invoice.voidedAt;
  const colours = paperColours(shopColour(invoice, bizProfile));

  const locationLabel = esc(invoice.location?.label || '');
  const locationAddress = esc(invoice.location?.address || '');
  const tableLabel = esc(invoice.table?.label || '');

  const lineItems = invoice.lineItems || [];
  const taxLines = invoice.taxLines || [];

  const cedi = invoice.currency === 'GHS';
  const money = (usdc, ghs) => fmtMoney(cedi ? ghs : usdc, cedi, rate) ?? NOT_AVAILABLE;
  // The total is what the customer is asked to pay: without it there is no invoice to print.
  const rawTotal = cedi ? invoice.billTotalGhs : invoice.billTotalUsdc;
  const billTotal = fmtMoney(rawTotal, cedi, rate);
  if (billTotal == null) {
    if (!cedi && rawTotal != null && rawTotal !== '' && Number.isFinite(Number(rawTotal))) {
      throw new Error('Rate unavailable: the cedi value of this invoice cannot be worked out just now, so no PDF was made. Try again shortly.');
    }
    throw new Error('This invoice has no total, so no PDF was made: a missing amount is never printed as 0.');
  }
  const subtotal = money(invoice.subtotalUsdc, invoice.subtotalGhs);
  const paidFigure = cedi ? invoice.customerPaidGhs : invoice.customerPaidUsdc;
  const paidAmount = invoice.status === 'PAID' && paidFigure != null
    ? (fmtMoney(paidFigure, cedi, rate) ?? NOT_AVAILABLE)
    : billTotal;

  const tipFigure = cedi ? invoice.tipGhs : invoice.tipUsdc;
  const tip = invoice.status === 'PAID' && Number(tipFigure) > 0
    ? fmtMoney(tipFigure, cedi, rate) : null;
  // The platform fee is kept in dollars (converted like the rest); a cedi invoice has none.
  const fee = !cedi && invoice.status === 'PAID' && Number(invoice.feeUsdc) > 0
    ? fmtMoney(invoice.feeUsdc, false, rate) : null;

  const businessNote = esc(invoice.businessNote || '');
  const customerNote = esc(invoice.customerNote || '');

  const place = [locationLabel, locationAddress, tableLabel].filter(Boolean).join(', ');
  const contact = [bizAddress, bizPhone, bizEmail, bizId ? `ID: ${bizId}` : ''].filter(Boolean).join('<br>');
  const totalLabel = invoice.status === 'PAID' ? 'Total paid' : invoice.status === 'VOIDED' ? 'Total' : 'Total to pay';
  // A cedi invoice is paid to the shop itself: the copy says how, and what to write on a MoMo.
  // A table's invoice is settled at the till, so it carries no such line.
  const payLine = cedi && invoice.status === 'SENT' && !tableLabel
    ? `<div class="pay"><b>How to pay</b><p>Pay ${bizName} directly, in cash or by MoMo, and write <strong>${invRef}</strong> on the MoMo. Azaman does not take this payment.</p></div>` : '';
  const sum = (name, value) => `<div><dt>${name}</dt><dd>${bareCedi(value)}</dd></div>`;
  const wornInk = esc(new URL(wear, window.location.href).href);

  // Build the HTML for print
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Invoice ${invRef}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font: 400 14px/1.45 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    color: #1d1f22; background: #eceae4; padding: 72px 16px 32px;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .invoice-container { max-width: 720px; margin: 0 auto; background: #fbf8f1; border-radius: 5px; border: 1px solid #d9d3c6; }
  .invoice-inner { padding: 44px 48px 40px; }
  .soft { color: #66645e; }
  h1, .logo { font-family: 'DM Serif Display', Georgia, 'Times New Roman', serif; font-weight: 400; }

  .head { display: flex; justify-content: space-between; gap: 24px; }
  .shop { display: flex; gap: 14px; align-items: center; min-width: 0; }
  .logo { flex: none; width: 56px; height: 56px; border-radius: 18px; object-fit: cover; background: ${colours.shop}; color: ${colours.on}; font-size: 31px; line-height: 56px; text-align: center; }
  .shop b { display: block; font-size: 18px; }
  .contact { font-size: 12px; text-align: right; }
  .title { display: flex; align-items: baseline; justify-content: space-between; gap: 24px; margin-top: 32px; }
  h1 { font-size: 46px; line-height: 1; color: ${colours.ink}; }
  .no { font-weight: 600; font-variant-numeric: tabular-nums; }
  .no span { font-weight: 400; }
  .meta { display: flex; flex-wrap: wrap; gap: 12px 36px; margin: 20px 0 24px; }
  .meta div:first-child { margin-right: auto; }
  .meta dt { font-size: 12px; color: #66645e; }
  .meta dd { font-weight: 600; }

  table { width: 100%; border-collapse: collapse; border-top: 2px solid ${colours.ink}; }
  th { padding: 8px 0; font-size: 12px; font-weight: 400; color: #66645e; text-align: left; border-bottom: 1px solid #d9d3c6; }
  td { padding: 11px 0; vertical-align: top; border-bottom: 1px solid #d9d3c6; overflow-wrap: anywhere; }
  tr { break-inside: avoid; }
  th:first-child, td:first-child { width: 48px; padding-right: 12px; color: #66645e; font-variant-numeric: tabular-nums; }
  th:last-child, td:last-child { padding-left: 16px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  td b { font-weight: 500; }
  td small { display: block; font-size: 12px; color: #66645e; }
  td:last-child { font-weight: 600; }

  .end { break-inside: avoid; }
  .sums { position: relative; padding: 14px 0 10px; }
  .sums.stamped { min-height: 118px; }
  .sums dl { width: 50%; margin-left: auto; }
  .sums dl div { display: flex; justify-content: space-between; gap: 16px; padding: 3px 0; color: #66645e; font-variant-numeric: tabular-nums; }
  .sums dd { white-space: nowrap; }
  .grand { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 12px 0 11px; border-top: 1px solid #1d1f22; border-bottom: 4px double #1d1f22; font-weight: 600; }
  .grand strong { font-size: 28px; line-height: 1.2; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .stamp { position: absolute; left: 0; top: 20px; padding: 7px 15px 8px; border: 4px solid; border-radius: 11px; outline: 1px solid; outline-offset: 2px; text-align: center; transform: rotate(-11deg); opacity: .88;
    -webkit-mask: url("${wornInk}") center / 100% 100%; mask: url("${wornInk}") center / 100% 100%; }
  .stamp b { display: block; font-size: 32px; line-height: 1; font-weight: 800; letter-spacing: .06em; }
  .stamp i { font-size: 11px; font-style: normal; font-weight: 700; text-transform: uppercase; }
  .stamp-PAID { color: #1c7a4c; }
  .stamp-VOID { color: #a5352b; }
  .void .title, .void .meta, .void table, .void .sums dl, .void .grand { opacity: .55; }
  .void .grand strong { text-decoration: line-through; }

  .memo { margin-top: 18px; break-inside: avoid; }
  .memo span { display: block; font-size: 12px; color: #66645e; }
  .memo p { white-space: pre-line; overflow-wrap: anywhere; }
  .pay { margin-top: 24px; padding-top: 18px; border-top: 2px dotted #a9a294; break-inside: avoid; }
  .foot { margin-top: 28px; font-size: 11px; color: #66645e; }

  @media (max-width: 560px) {
    .invoice-inner { padding: 24px 20px; }
    .head { display: block; }
    .contact { text-align: left; margin-top: 10px; }
    .sums dl { width: 58%; }
  }
  @media print {
    body { background: #fff; padding: 0; }
    .invoice-container { border: 0; border-radius: 0; max-width: 100%; background: #fff; }
    .invoice-inner { padding: 0; }
    @page { margin: 0.6in; size: A4; }
    .no-print { display: none; }
  }
  .print-btn {
    position: fixed; top: 16px; right: 16px; z-index: 100;
    height: 44px; padding: 0 20px; background: #1d1f22; color: #fff; border: none;
    border-radius: 12px; font-family: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
  }
  .print-btn:hover { background: #3a3d42; }
  .print-btn:focus-visible { outline: 2px solid #1d1f22; outline-offset: 2px; }
</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">Print or save as PDF</button>
  <div class="invoice-container${stamp === 'VOID' ? ' void' : ''}">
    <div class="invoice-inner">
      <div class="head">
        <div class="shop">
          ${bizLogo ? `<img class="logo" src="${bizLogo}" alt="" />` : `<div class="logo">${bizName.charAt(0).toUpperCase()}</div>`}
          <div><b>${bizName}</b>${place ? `<span class="soft">${place}</span>` : ''}</div>
        </div>
        ${contact ? `<div class="contact soft">${contact}</div>` : ''}
      </div>

      <div class="title"><h1>Invoice</h1><div class="no"><span class="soft">No.</span> ${invRef}</div></div>
      <dl class="meta">
        <div><dt>Billed to</dt><dd>${customerName}</dd>${customerId ? `<dd class="soft" style="font-weight:400">${customerId}</dd>` : ''}</div>
        ${dates.map(([name, when]) => `<div><dt>${name}</dt><dd>${formatDate(when)}</dd></div>`).join('')}
      </dl>

      <table>
        <thead><tr><th>Qty</th><th>Item</th><th>GH₵</th></tr></thead>
        <tbody>
          ${lineItems.map((li) => {
            const each = fmtMoney(cedi ? li.unitPriceGhs : li.unitPrice, cedi, rate);
            return `<tr>
              <td>${esc(li.quantity ?? '—')}</td>
              <td><b>${esc(li.description || '—')}</b>${each ? `<small>${each} each</small>` : ''}</td>
              <td>${bareCedi(money(li.lineTotal, li.lineTotalGhs))}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>

      <div class="end">
        <div class="sums${stamp ? ' stamped' : ''}">
          ${stamp ? `<div class="stamp stamp-${stamp}"><b>${stamp}</b>${stampedAt ? `<i>${formatDate(stampedAt)}</i>` : ''}</div>` : ''}
          <dl>
            ${sum('Subtotal', subtotal)}
            ${taxLines.map((t) => sum(`${esc(t.name || 'Tax')}${t.type === 'PERCENTAGE' ? ` ${esc(Number(t.value))}%` : ''}`, money(t.computedAmount, t.computedAmountGhs))).join('')}
            ${tip ? sum('Tip', tip) : ''}
            ${fee ? sum('Platform fee', fee) : ''}
          </dl>
        </div>
        <div class="grand"><span>${totalLabel}</span><strong>${paidAmount}</strong></div>
      </div>

      ${businessNote ? `<div class="memo"><span>Note from the shop</span><p>${businessNote}</p></div>` : ''}
      ${customerNote ? `<div class="memo"><span>Note from the customer</span><p>${customerNote}</p></div>` : ''}
      ${payLine}
      <div class="foot">${cedi ? '' : 'Amounts marked ≈ are approximate cedi values at the current rate. '}Made with Azaman</div>
    </div>
  </div>
  <script>
    // Auto-trigger print dialog after a brief delay
    window.onload = function() {
      setTimeout(function() { window.print(); }, 500);
    };
  </script>
</body>
</html>`;

  // Open in a new window
  // false when the browser blocked the window; the caller says so.
  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) return false;
  printWindow.document.write(html);
  printWindow.document.close();
  return true;
}
