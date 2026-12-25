import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { CommandProvider, useCommandPalette } from '@/lib/command';
import { resolveNav } from '@/lib/nav';
import { Jump } from './Jump';

function Desk({ type, rights, refusal }) {
  const palette = useCommandPalette();
  const nav = resolveNav({ businessType: type, isOwner: !rights, hasPermission: key => [key].flat().some(k => rights?.includes(k)) });
  return <>
    <button onClick={palette.open}>Search</button>
    <output>{useLocation().pathname}</output>
    <Jump nav={nav} businessType={type} refusal={refusal} />
  </>;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete Element.prototype.scrollIntoView;
});

async function findTask(type, phrase, rights, refusal) {
  render(<MemoryRouter initialEntries={['/team-chat']}><CommandProvider><Desk type={type} rights={rights} refusal={refusal} /></CommandProvider></MemoryRouter>);
  const open = screen.getByRole('button', { name: 'Search' });
  open.focus();
  fireEvent.click(open);
  const input = await screen.findByRole('combobox');
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: phrase } });
  return { input, open };
}

it.each([
  ['RESTAURANT', 'takeaway till', '/pos'],
  ['RESTAURANT', 'table bill', '/dine-in'],
  ['RETAIL', 'stock count', '/retail-inventory'],
  ['HOTEL', 'check in a guest', '/hotel-front-desk'],
  ['TRANSIT', 'reprint a ticket', '/transit-counter'],
  ['FUEL', 'station hours', '/locations'],
  ['RESTAURANT', 'table bookings', '/table-bookings'],
  ['HOTEL', 'room bookings', '/reservations'],
  ['RETAIL', 'receive delivery', '/retail-inventory'],
  ['HOTEL', 'room rack', '/hotel-front-desk'],
  ['TRANSIT', 'board by ticket', '/transit-manifests'],
  ['TRANSIT', 'parcels', '/transit-cargo'],
  ['FUEL', 'station directions', '/'],
  ['RETAIL', 'business logo', '/settings'],
  ['RESTAURANT', 'discount codes', '/marketing'],
])('finds a %s task by keyboard using %s', async (type, phrase, path) => {
  const { input } = await findTask(type, phrase);
  await waitFor(() => expect(document.querySelector('[cmdk-item][data-selected="true"]')?.dataset.value?.endsWith(' ' + path)).toBe(true));
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByRole('status').textContent).toBe(path);
});
it('keeps restricted tools out and returns focus to Search on Escape', async () => {
  const { input, open } = await findTask('TRANSIT', 'reprint a ticket', ['transit.trips.view']);
  expect(await screen.findByText(/No matching tools/)).toBeTruthy();
  fireEvent.keyDown(input, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(open));
});
it('leaves an admin refusal disabled even when the page name matches', async () => {
  await findTask('TRANSIT', 'Ticket counter', null, to => to === '/transit-counter' && 'Unavailable');
  expect(screen.getByText('Ticket counter').closest('[cmdk-item]').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
