// The Invoices page, mounted for real behind the stand-in servers
// (e2e/standin: commerce.js answers the invoice routes as the server does,
// home.js the figures, counter.js the tax presets and locations).
//
//   import { registerInvoicesTests } from './invoices.cases';
//   registerInvoicesTests();
//
// commerce.js's invoices (INV_SPECS), by customer:
//   ama.owusu      PAID, $132.00 (20 x 5.50 + VAT 15% + service 5%)
//   efua.mensah    PAID, $16.00, no taxes
//   akua.frimpong  PAID in CEDIS: currency 'GHS', billTotalGhs 95, billTotalUsdc 0
//   nana.agyeman   VOIDED ("Wedding tasting")
//   adwoa.sarpong  DRAFT; kwesi.amoah DRAFT; abena.ofori SENT
import React from 'react';
import { describe, it, expect, beforeAll } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import Invoices from '@/pages/Invoices';
import { asked, askedWith, mountPage, requests, stubBrowser } from './harness';

const LIST = '/api/business/invoices';

async function rows() {
  await waitFor(() => expect(screen.getAllByTestId('invoice-row').length).toBeGreaterThan(0));
  return screen.getAllByTestId('invoice-row');
}
async function rowOf(username) {
  const all = await rows();
  const row = all.find((r) => r.textContent.includes(username));
  if (!row) throw new Error(`No invoice row for ${username}`);
  return row;
}
const refIn = (row) => (row.textContent.match(/INV-\d{6}-[0-9A-F]{4}/) || [])[0];

/** Wraps the stand-in's fetch to keep what was sent (the stand-in logs only the path). */
function recordBodies() {
  const sent = [];
  const inner = window.fetch;
  window.fetch = (input, init = {}) => {
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = null; }
    sent.push({ url: typeof input === 'string' ? input : input.url, method: (init.method || 'GET').toUpperCase(), body });
    return inner(input, init);
  };
  return sent;
}

export function registerInvoicesTests() {
  describe('Invoices (commerce)', () => {
    beforeAll(() => stubBrowser());

    // ── (a) real data ───────────────────────────────────────────────────────
    describe('shows what the server sent', () => {
      it('names the invoice, the customer and the bill, in dollars or in cedis', async () => {
        mountPage(Invoices, { route: '/invoices' });
        const all = await rows();
        expect(all).toHaveLength(16);
        // The server gives 50 at most; the page asks for 50 and walks the cursor.
        expect(requests().some((line) => line.includes(`${LIST}?limit=50`))).toBe(true);
        expect(screen.queryByText(/limit=100/)).toBeNull();

        const usdc = await rowOf('ama.owusu');
        expect(refIn(usdc)).toBeTruthy();
        expect(within(usdc).getByText('≈ GH₵ 1,320.00')).toBeTruthy(); // billed in the app, shown in cedis
        expect(within(usdc).getByText('Paid')).toBeTruthy();
        // The list carries no AZM ID: none is printed, and no empty "()" either.
        expect(usdc.textContent).not.toMatch(/\(\s*\)/);

        const cedi = await rowOf('akua.frimpong');
        expect(within(cedi).getByText('GH₵ 95.00')).toBeTruthy();
        expect(cedi.textContent).not.toContain('$0.00');
      });

      it('reaches a voided invoice on the Voided tab, labelled Voided', async () => {
        mountPage(Invoices, { route: '/invoices' });
        await rows();
        fireEvent.click(screen.getByRole('tab', { name: 'Voided' }));
        await waitFor(() => expect(askedWith('GET', `${LIST}?limit=50&status=VOIDED`)).toBe(true));
        await waitFor(() => expect(screen.getAllByTestId('invoice-row')).toHaveLength(2));
        const wedding = await rowOf('nana.agyeman');
        expect(within(wedding).getByText('Voided')).toBeTruthy();
        expect(within(wedding).queryByText('Draft')).toBeNull();
        for (const row of screen.getAllByTestId('invoice-row')) expect(within(row).getByText('Voided')).toBeTruthy();
      });

      it('searches by reference and by username', async () => {
        mountPage(Invoices, { route: '/invoices' });
        const cedi = await rowOf('akua.frimpong');
        const ref = refIn(cedi);
        fireEvent.change(screen.getByLabelText('Search invoices'), { target: { value: 'AKUA.FRIM' } });
        await waitFor(() => expect(screen.getAllByTestId('invoice-row')).toHaveLength(1));
        fireEvent.change(screen.getByLabelText('Search invoices'), { target: { value: ref.toLowerCase() } });
        await waitFor(() => expect(screen.getAllByTestId('invoice-row')).toHaveLength(1));
        expect(screen.getByTestId('invoice-row').textContent).toContain('akua.frimpong');
      });

      it('opens a cedi invoice in cedis, lines and total', async () => {
        mountPage(Invoices, { route: '/invoices' });
        const cedi = await rowOf('akua.frimpong');
        fireEvent.click(within(cedi).getByRole('button', { name: /^View / }));
        await waitFor(() => expect(screen.getByText('Total paid')).toBeTruthy());
        expect(screen.getAllByText('GH₵ 95.00').length).toBeGreaterThanOrEqual(2);
        expect(screen.getByText('Dine-in tab, Table 6 (cash at counter)')).toBeTruthy();
        // A cedi invoice is not offered a repeat the server cannot make.
        expect(screen.queryByRole('button', { name: 'Repeat this invoice' })).toBeNull();
      });
    });

    // ── (b) failures are failures ───────────────────────────────────────────
    describe('a failure is never a zero or an empty list', () => {
      it('says the list could not be loaded, not "No invoices"', async () => {
        mountPage(Invoices, { route: '/invoices', fail: 'invoice-list' });
        const failed = await screen.findByTestId('invoices-failed');
        expect(failed.textContent).toMatch(/could not be loaded just now/i);
        expect(within(failed).getByRole('button', { name: /try again/i })).toBeTruthy();
        expect(screen.queryByText(/No invoices/i)).toBeNull();
        expect(screen.queryAllByTestId('invoice-row')).toHaveLength(0);
      });

      it('shows the figures as failed, not as 0 and $0.00', async () => {
        mountPage(Invoices, { route: '/invoices', fail: 'invoices' });
        await waitFor(() => expect(screen.getByTestId('invoice-stat-draft').getAttribute('data-state')).toBe('failed'));
        for (const id of ['draft', 'sent', 'paid', 'voided', 'revenue']) {
          const tile = screen.getByTestId(`invoice-stat-${id}`);
          expect(tile.getAttribute('data-state')).toBe('failed');
          expect(tile.textContent).toMatch(/Could not be loaded just now/);
          expect(tile.textContent).not.toMatch(/\$0\.00|^0$/);
        }
        // The list is a different request and still loads.
        expect((await rows()).length).toBe(16);
      });

      it('shows paid invoices in cedis: the cedi total as it is plus the USDC total converted', async () => {
        mountPage(Invoices, { route: '/invoices' });
        await waitFor(() => expect(screen.getByTestId('invoice-stat-revenue').getAttribute('data-state')).toBe('ready'));
        const tile = screen.getByTestId('invoice-stat-revenue');
        expect(tile.textContent).toContain('Paid invoices');
        // billTotalUsdc over the seven paid USDC invoices (400.56 at 10) plus the paid cedi ones'
        // billTotalGhs: the server's two figures (e2e/standin/invoiceRows.js), added in cedis.
        expect(tile.textContent).toMatch(/≈ GH₵ 4,\d{3}\.\d\d/);
        expect(tile.textContent).not.toMatch(/\$|USDC/);
      });

      it('says repeating invoices are not available yet, not "No recurring invoices"', async () => {
        mountPage(Invoices, { route: '/invoices' });
        await rows();
        fireEvent.click(screen.getByRole('tab', { name: 'Recurring' }));
        const notYet = await screen.findByTestId('recurring-not-available');
        expect(notYet.textContent).toContain('This is not available yet.');
        expect(screen.queryByText(/No recurring invoices|No repeating invoices/i)).toBeNull();
        expect(askedWith('GET', '/api/business-os/invoices/recurring')).toBe(true);
      });
    });

    // ── (c) rights ──────────────────────────────────────────────────────────
    describe('asks only for what the person may read, and offers only what they may do', () => {
      it('does not ask for the list without invoices.view or invoices.manage, and names the right', async () => {
        mountPage(Invoices, { as: 'staff', route: '/invoices' }); // orders.view, restaurant.kitchen.view, reservations.manage
        const refused = await screen.findByTestId('invoices-refused');
        expect(refused.textContent).toContain('invoices.view or invoices.manage');
        expect(refused.textContent).not.toMatch(/network|connection/i);
        await new Promise((r) => setTimeout(r, 60));
        expect(asked(LIST)).toBe(false);
        expect(asked('/api/business-os/invoices/stats')).toBe(false);
        expect(screen.queryByRole('button', { name: /Create an invoice/i })).toBeNull();
      });

      it('shows a viewer the invoices but no Send, Void, Email or Create an invoice', async () => {
        mountPage(Invoices, { as: 'staff', rights: 'invoices.view', route: '/invoices' });
        expect((await rows()).length).toBe(16);
        await waitFor(() => expect(screen.getByTestId('invoice-stat-paid').getAttribute('data-state')).toBe('ready'));
        expect(screen.queryByRole('button', { name: /Create an invoice/i })).toBeNull();
        expect(screen.queryAllByRole('button', { name: /^Send/ })).toHaveLength(0);
        expect(screen.queryAllByRole('button', { name: /^Void/ })).toHaveLength(0);
        expect(screen.queryAllByRole('button', { name: /^Email/ })).toHaveLength(0);
        expect(screen.queryByRole('button', { name: /Tax presets/i })).toBeNull();
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      });

      it('does not ask a manager without invoices.view for the figures', async () => {
        mountPage(Invoices, { as: 'staff', rights: 'invoices.manage', route: '/invoices' });
        expect((await rows()).length).toBe(16);
        expect(asked('/api/business-os/invoices/stats')).toBe(false);
        expect(screen.queryByTestId('invoice-figures')).toBeNull();
        expect(screen.getByRole('button', { name: /Create an invoice/i })).toBeTruthy();
        // Voiding is its own right.
        expect(screen.queryAllByRole('button', { name: /^Void/ })).toHaveLength(0);
      });
    });

    // ── (d) tax presets ─────────────────────────────────────────────────────
    describe('tax presets', () => {
      it('opens without crashing and lists the saved preset', async () => {
        mountPage(Invoices, { route: '/invoices' });
        await rows();
        fireEvent.click(screen.getByRole('button', { name: /Tax presets/i }));
        const panel = await screen.findByTestId('tax-presets');
        await waitFor(() => expect(within(panel).getByText('Levies')).toBeTruthy());
        expect(within(panel).getByText('2.5%')).toBeTruthy();
        expect(within(panel).getByText('Default')).toBeTruthy();
        expect(within(panel).queryByText(/No saved taxes/i)).toBeNull();
      });

      it('puts the default preset on a new invoice and sends exact figures', async () => {
        mountPage(Invoices, { route: '/invoices' });
        await rows();
        const sent = recordBodies();
        fireEvent.click(screen.getByRole('button', { name: /Create an invoice/i }));
        await waitFor(() => expect(screen.getByLabelText('Tax 1 name').value).toBe('Levies'));
        fireEvent.change(screen.getByLabelText('Customer AZM ID'), { target: { value: 'azm-ama-301' } });
        fireEvent.click(screen.getByRole('button', { name: 'Find' }));
        await screen.findByTestId('invoice-customer');
        fireEvent.change(screen.getByLabelText('Item 1 description'), { target: { value: 'Office lunch' } });
        fireEvent.change(screen.getByLabelText('Item 1 quantity'), { target: { value: '3' } });
        fireEvent.change(screen.getByLabelText('Item 1 price'), { target: { value: '12.50' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
        await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.url.endsWith(LIST))).toBe(true));
        const create = sent.find((s) => s.method === 'POST' && s.url.endsWith(LIST)).body;
        expect(create.customerId).toBe(301);
        expect(create.lineItems).toEqual([{ description: 'Office lunch', quantity: 3, unitPrice: '12.50' }]);
        expect(create.taxLines).toEqual([{ name: 'Levies', type: 'PERCENTAGE', value: '2.5' }]);
      });

      it('voids at once an invoice the server did not keep in cedis, and never sends it', async () => {
        // controllers/businessInvoiceController.js createInvoice does not pass `currency` on, so the
        // server answers a USDC invoice; the stand-in answers the same.
        mountPage(Invoices, { route: '/invoices' });
        await rows();
        const sent = recordBodies();
        fireEvent.click(screen.getByRole('button', { name: /Create an invoice/i }));
        fireEvent.change(await screen.findByLabelText('Customer AZM ID'), { target: { value: 'azm-ama-301' } });
        fireEvent.click(screen.getByRole('button', { name: 'Find' }));
        await screen.findByTestId('invoice-customer');
        fireEvent.change(screen.getByLabelText('Item 1 description'), { target: { value: 'Office lunch' } });
        fireEvent.change(screen.getByLabelText('Item 1 price'), { target: { value: '12.50' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create and send' }));
        await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.url.endsWith('/void'))).toBe(true));
        expect(sent.find((s) => s.method === 'POST' && s.url.endsWith(LIST)).body.currency).toBe('GHS');
        expect(sent.some((s) => s.method === 'POST' && s.url.endsWith('/send'))).toBe(false);
      });

      it('leaves the taxes to the server for someone who cannot read the presets, and says so', async () => {
        mountPage(Invoices, { as: 'staff', rights: 'invoices.manage', route: '/invoices' });
        await rows();
        const sent = recordBodies();
        fireEvent.click(screen.getByRole('button', { name: /Create an invoice/i }));
        expect((await screen.findByTestId('tax-default-note')).textContent).toMatch(/default tax/i);
        expect(asked('/api/business-os/tax-presets')).toBe(false);
        expect(asked('/api/business/locations')).toBe(false);
        fireEvent.change(screen.getByLabelText('Customer AZM ID'), { target: { value: 'AZM-AMA-301' } });
        fireEvent.click(screen.getByRole('button', { name: 'Find' }));
        await screen.findByTestId('invoice-customer');
        fireEvent.change(screen.getByLabelText('Item 1 description'), { target: { value: 'Catering' } });
        fireEvent.change(screen.getByLabelText('Item 1 price'), { target: { value: '40' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save as draft' }));
        await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.url.endsWith(LIST))).toBe(true));
        expect('taxLines' in sent.find((s) => s.method === 'POST' && s.url.endsWith(LIST)).body).toBe(false);
      });

      it('says a lookup that found nobody, and only then', async () => {
        mountPage(Invoices, { route: '/invoices' });
        await rows();
        fireEvent.click(screen.getByRole('button', { name: /Create an invoice/i }));
        fireEvent.change(await screen.findByLabelText('Customer AZM ID'), { target: { value: 'AZM-000000000' } });
        fireEvent.click(screen.getByRole('button', { name: 'Find' }));
        expect((await screen.findByRole('alert')).textContent).toBe('No customer has that AZM ID.');
      });
    });

    // ── (e) voiding ─────────────────────────────────────────────────────────
    describe('voiding', () => {
      it('asks no reason, posts to /void, and the row then reads Voided', async () => {
        mountPage(Invoices, { route: '/invoices' });
        const draft = await rowOf('adwoa.sarpong');
        const ref = refIn(draft);
        const sent = recordBodies();
        fireEvent.click(within(draft).getByRole('button', { name: `Void ${ref}` }));
        const confirm = await screen.findByTestId('void-confirm');
        expect(within(confirm).queryByRole('textbox')).toBeNull();
        expect(screen.queryByPlaceholderText(/reason/i)).toBeNull();
        fireEvent.click(within(confirm).getByRole('button', { name: 'Void invoice' }));
        await waitFor(() => expect(askedWith('POST', '/void')).toBe(true));
        const call = sent.find((s) => s.method === 'POST' && s.url.endsWith('/void'));
        expect(call.body).toBeNull();
        await waitFor(async () => expect(within(await rowOf('adwoa.sarpong')).getByText('Voided')).toBeTruthy());
      });
    });

    // ── (f) admin view ──────────────────────────────────────────────────────
    describe('admin view', () => {
      it('shows the owner-only refusal and never asks for the list', async () => {
        mountPage(Invoices, { as: 'admin', route: '/invoices' });
        const refusal = await screen.findByTestId('invoices-owner-only');
        expect(refusal.textContent).toMatch(/owner-only/i);
        await new Promise((r) => setTimeout(r, 60));
        expect(asked(LIST)).toBe(false);
        expect(screen.queryByRole('button', { name: /Create an invoice/i })).toBeNull();
        // The figures are open to an admin.
        await waitFor(() => expect(screen.getByTestId('invoice-stat-paid').getAttribute('data-state')).toBe('ready'));
      });
    });
  });
}
