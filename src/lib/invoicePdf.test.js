import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateInvoicePDF, NOT_AVAILABLE } from './invoicePdf';

function printWindow() {
  const written = [];
  const win = { document: { write: (html) => written.push(html), close: () => {} } };
  const open = vi.spyOn(window, 'open').mockImplementation(() => win);
  return { open, html: () => written.join('') };
}

const invoice = (over = {}) => ({
  id: 'inv-1', invoiceRef: 'INV-1', status: 'SENT', currency: null,
  subtotalUsdc: 12, billTotalUsdc: 12.6, taxLines: [{ label: 'VAT', computedAmount: 0.6 }],
  lineItems: [{ description: 'Jollof', quantity: 2, unitPrice: 6, lineTotal: 12 }],
  customer: { username: 'ama' }, ...over,
});

afterEach(() => { vi.restoreAllMocks(); });

describe('the invoice PDF', () => {
  it('prints an in-app invoice in cedis at the rate, marked approximate, never in dollars', () => {
    const { html } = printWindow();
    expect(generateInvoicePDF(invoice(), {}, { rate: 10 })).toBe(true);
    expect(html()).toContain('≈ GH₵ 126.00');
    expect(html()).toContain('≈ GH₵ 60.00');
    expect(html()).not.toMatch(/\$\d|USDC|crypto/);
  });

  it('prints a cedi invoice exactly', () => {
    const { html } = printWindow();
    generateInvoicePDF(invoice({ currency: 'GHS', billTotalGhs: '150.00', subtotalGhs: '150.00', lineItems: [{ description: 'Jollof', quantity: 1, unitPriceGhs: '150.00', lineTotalGhs: '150.00' }] }));
    expect(html()).toContain('GH₵ 150.00');
    expect(html()).not.toContain('≈');
  });

  it('prints a missing amount as not available, never as 0', () => {
    const { html } = printWindow();
    generateInvoicePDF(invoice({ lineItems: [{ description: 'Jollof', quantity: 2, unitPrice: null, lineTotal: undefined }], subtotalUsdc: null }), {}, { rate: 10 });
    expect(html()).toContain(NOT_AVAILABLE);
    expect(html()).not.toContain('GH₵ 0.00');
  });

  it('has a plain print button and card: no glow, no lift, no drop shadow', () => {
    const { html } = printWindow();
    generateInvoicePDF(invoice(), {}, { rate: 10 });
    const css = html().match(/<style>([\s\S]*?)<\/style>/)[1];
    const button = css.match(/\.print-btn \{[^}]*\}/)[0];
    expect(button).not.toMatch(/box-shadow|transition|00d97e|rgba\(0,217,126/);
    expect(css).not.toMatch(/\.print-btn:hover[^}]*transform/);
    const card = css.match(/\.invoice-container \{[^}]*\}/)[0];
    expect(card).not.toContain('box-shadow');
    expect(card).toContain('border: 1px solid');
  });

  it('makes no PDF for an invoice without a total', () => {
    const { open } = printWindow();
    expect(() => generateInvoicePDF(invoice({ billTotalUsdc: null }), {}, { rate: 10 })).toThrow(/no total/);
    expect(() => generateInvoicePDF(invoice())).toThrow(/Rate unavailable/);
    expect(() => generateInvoicePDF(invoice({ currency: 'GHS', billTotalGhs: undefined }))).toThrow(/no total/);
    expect(open).not.toHaveBeenCalled();
  });
});
