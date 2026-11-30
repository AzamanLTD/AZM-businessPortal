// e2e/real/writes.test.jsx
// Safe writes, one per area, against the real server: sent through the
// portal's own API client exactly as its page sends them (or by clicking the
// page itself), then checked on the server and on the page.

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { enabled, HOTEL, RESTAURANT, TRANSIT, STAFF, ADMIN, mustApi, recall, session } from './accounts.js';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast, ToastHost: () => null, useToast: () => toast, ToastProvider: ({ children }) => children }));

const { asOwner, asStaff, openPage, settle, expectHonestPage, asked, pageText } = await import('./kit.jsx');
const { setAccessToken } = await import('@/lib/apiCore');
const { products: productsApi, invoices: invoicesApi, businessOS } = await import('@/lib/api');
const { restaurantOpsApi, transit: transitApi, transitOpsApi } = await import('@/lib/marketplaceApi');
const { productBody, formFrom } = await import('@/lib/productsModel');
const { kitchenTicket } = await import('@/lib/counterModel');

const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(4, 14);
const as = (ctx) => setAccessToken(ctx.token);

describe.skipIf(!enabled)('writes, as the pages send them', () => {
  it('adds a product, and the products page shows it', async () => {
    const kitchen = await asStaff(STAFF.kitchen);
    as(kitchen);
    const name = `Kontomire stew ${stamp()}`;
    const built = productBody({ ...formFrom(null), name, priceUsdc: '7.25', category: 'FOOD_BEVERAGE', description: 'Added by the real-backend suite' });
    expect(built.error).toBeUndefined();
    const answer = await productsApi.create(built.body ?? built);
    const id = answer?.product?.id;
    expect(id).toBeTruthy();
    expect(Number(answer.product.priceUsdc)).toBe(7.25);

    await openPage('/products', kitchen);
    expectHonestPage('products after adding');
    expect(pageText()).toContain(name);
  });

  it('a manager without the payroll right changes a title, and no pay is sent', async () => {
    const manager = await asStaff(STAFF.manager);
    await openPage('/employees', manager);
    expectHonestPage('employees for the manager');
    // A colleague's row (not the manager's own): Yaw, the seeded housekeeper.
    const row = screen.getAllByTestId('employee-row').find((r) => /demo-emp2@azm\.azm/.test(r.textContent));
    expect(row, 'the housekeeper is listed').toBeTruthy();
    fireEvent.click(row);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit$/ }));
    const title = `Housekeeping lead ${stamp()}`;
    fireEvent.change(await screen.findByLabelText('Job title'), { target: { value: title } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    await settle();

    const patch = asked('PATCH', /^\/api\/business-os\/employees\/[^/]+$/);
    expect(patch).toHaveLength(1);
    expect(patch[0].status).toBe(200);
    expect(patch[0].sent).toEqual({ title });
    const id = patch[0].path.split('/').pop();
    const after = await mustApi(await session(STAFF.manager), 'GET', `/api/business-os/employees/${id}`);
    expect(after.employee.title).toBe(title);
    // The manager is not shown pay (employeeFields.js holdsPayRight).
    expect(after.employee.salaryAmount).toBeUndefined();
  });

  it('creates an invoice and sends it, and the invoices page shows it sent', async () => {
    const money = await asStaff(STAFF.money);
    const existing = await mustApi(await session(STAFF.money), 'GET', '/api/business/invoices?limit=50');
    const customerId = (existing.invoices || []).map((i) => i.customerId).find(Boolean);
    expect(customerId, 'a customer of the restaurant').toBeTruthy();
    as(money);
    const created = await invoicesApi.create({
      customerId,
      lineItems: [{ description: `Catering for the suite ${stamp()}`, quantity: 2, unitPrice: 4.5 }],
      taxLines: [],
    });
    const invoice = created?.invoice;
    expect(invoice?.id).toBeTruthy();
    await invoicesApi.send(invoice.id);
    const after = await mustApi(await session(STAFF.money), 'GET', `/api/business/invoices/${invoice.id}`);
    expect((after.invoice || after).status).toBe('SENT');

    await openPage('/invoices', money);
    expectHonestPage('invoices after sending');
    const ref = invoice.invoiceRef || invoice.invoiceNumber;
    expect(pageText()).toContain(ref);
  });

  it('moves a kitchen ticket forward from the kitchen page', async () => {
    const kitchen = await asStaff(STAFF.kitchen);
    as(kitchen);
    const menu = await productsApi.list({ limit: 50 });
    const dish = (menu.products || []).find((p) => p.isActive !== false);
    const payload = kitchenTicket({ tableNumber: 'Table 9' }, [{ productId: dish.id, quantity: 1 }], { serverName: kitchen.user.username });
    const ticket = (await restaurantOpsApi.createKitchenOrder(payload))?.order;
    expect(ticket?.status).toBe('NEW');

    await openPage('/restaurant-kitchen', kitchen);
    expectHonestPage('kitchen');
    const card = screen.getByTestId(`ticket-${ticket.ticketNumber}`);
    fireEvent.click(within(card).getByRole('button', { name: /Start cooking/ }));
    await settle();
    const board = await mustApi(await session(STAFF.kitchen), 'GET', '/api/business-os/restaurant/kds');
    const now = board.board.allOrders.find((o) => o.id === ticket.id);
    expect(now?.status).toBe('PREPARING');
  });

  it('checks a guest out from the front desk', async (t) => {
    const desk = await asStaff(STAFF.frontDesk);
    await openPage('/hotel-front-desk', desk);
    expectHonestPage('front desk');
    const rows = screen.queryAllByTestId(/^(house-row|departure-row)$/);
    if (rows.length === 0) { t.skip(); return; }
    fireEvent.click(within(rows[0]).getByRole('button', { name: /Check out/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Check out/ }));
    await settle();
    const out = asked('PATCH', /^\/api\/reservations\/[^/]+\/checkout$/);
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe(200);
    expect(out[0].answer?.reservation?.status ?? out[0].answer?.status ?? 'CHECKED_OUT').toMatch(/CHECKED_OUT|COMPLETED/);
  });

  it('creates a trip, and the trips page shows it', async () => {
    // A vehicle first, as the fleet page adds one (transit.fleet.manage: the owner).
    const owner = await asOwner(TRANSIT);
    as(owner);
    let fleet = (await transitOpsApi.getVehicles()).fleet || [];
    if (fleet.length === 0) {
      await transitOpsApi.createVehicle({ type: 'BUS', make: 'Yutong', model: 'ZK6122', year: 2022, licensePlate: `GR-${stamp().slice(-4)}-26`, capacity: 45 });
      fleet = (await transitOpsApi.getVehicles()).fleet || [];
    }
    const vehicle = fleet[0];
    expect(vehicle?.id).toBeTruthy();

    const ops = await asStaff(STAFF.transitOps);
    as(ops);
    const routeName = `Accra - Ho ${stamp()}`;
    const leaves = new Date(Date.now() + 3 * 86_400_000);
    const arrives = new Date(leaves.getTime() + 4 * 3_600_000);
    const made = await transitApi.create({ vehicleId: vehicle.id, routeName, origin: 'Accra', destination: 'Ho', departureAt: leaves.toISOString(), arrivalAt: arrives.toISOString(), fareUsdc: 11 });
    expect(made?.trip?.id || made?.id).toBeTruthy();

    await openPage('/transit', ops);
    expectHonestPage('trips after creating');
    expect(pageText()).toContain(routeName);
  });

  it.skipIf(!ADMIN)("saves the hotel's look, and the server keeps it on the hotel", async () => {
    const owner = await asOwner(HOTEL);
    as(owner);
    const look = { preset: null, accent: '#7a3e9d', paper: 'cool', rail: 'tint', shape: 'round', backdrop: 'glow', weave: true };
    const answer = await businessOS.savePortalLook(look);
    expect(answer.look).toEqual(look);
    const hotel = await mustApi(await session(ADMIN), 'GET', `/api/admin/marketplace-businesses/${recall('businesses')[HOTEL].id}`);
    expect(hotel.business.businessMeta.portalLook).toEqual(look);
  });
});
