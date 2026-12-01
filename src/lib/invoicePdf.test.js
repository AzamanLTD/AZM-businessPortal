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
  it('prints the amounts it has in the invoice\'s currency', () => {
    const { html } = printWindow();
    expect(generateInvoicePDF(invoice())).toBe(true);
    expect(html()).toContain('$12.60');
    expect(html()).toContain('$6.00');
  });

  it('prints a missing amount as not available, never as 0', () => {
    const { html } = printWindow();
    generateInvoicePDF(invoice({ lineItems: [{ description: 'Jollof', quantity: 2, unitPrice: null, lineTotal: undefined }], subtotalUsdc: null }));
    expect(html()).toContain(NOT_AVAILABLE);
    expect(html()).not.toContain('$0.00');
  });

  it('makes no PDF for an invoice without a total', () => {
    const { open } = printWindow();
    expect(() => generateInvoicePDF(invoice({ billTotalUsdc: null }))).toThrow(/no USDC total/);
    expect(() => generateInvoicePDF(invoice({ currency: 'GHS', billTotalGhs: undefined }))).toThrow(/no cedi total/);
    expect(open).not.toHaveBeenCalled();
  });
});
