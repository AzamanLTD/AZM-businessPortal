import '@testing-library/jest-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StayVenueCard from '@/components/hotel/StayVenueCard';
import { readStayVenue } from '@/lib/stayVenue';
import { request } from '@/lib/api';

const auth = vi.hoisted(() => ({ refreshProfile: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api', () => ({ request: vi.fn() }));

const venue = { enabled: true, types: ['WEDDING', 'POOL_PARTY'], capacity: 150 };
const profile = (stayVenue) => ({ id: 'west', category: 'HOSPITALITY', businessMeta: { stayVenue } });
const save = () => screen.getByRole('button', { name: 'Save event hosting' });
const toggle = () => fireEvent.click(screen.getByRole('switch'));

beforeEach(() => {
  auth.isOwner = true;
  auth.isAdminView = false;
  auth.bizProfile = profile(null);
  request.mockResolvedValue({ success: true });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('only the owner can opt a hotel in', () => {
  auth.isOwner = false;
  const page = render(<StayVenueCard />);
  expect(screen.queryByRole('switch')).toBeNull();
  auth.isOwner = true;
  auth.isAdminView = true;
  page.rerender(<StayVenueCard />);
  expect(screen.queryByRole('switch')).toBeNull();
  auth.isAdminView = false;
  auth.bizProfile.category = 'RETAIL';
  page.rerender(<StayVenueCard />);
  expect(screen.queryByRole('switch')).toBeNull();
});

it('validates types and capacity, then confirms the selected property before showing success', async () => {
  auth.refreshProfile.mockResolvedValue({ business: profile(venue) });
  render(<StayVenueCard />);
  toggle();
  expect(save()).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Pool parties'));
  fireEvent.click(screen.getByLabelText('Weddings'));
  const input = screen.getByLabelText('Maximum guests (optional)');
  expect(save()).toBeEnabled();
  for (const value of ['1.5', '-1', '0', '1000001', '4e2']) {
    fireEvent.change(input, { target: { value } });
    expect(save()).toBeDisabled();
  }
  fireEvent.change(input, { target: { value: '150' } });
  fireEvent.click(save());
  expect(screen.queryByText('Event hosting saved.')).toBeNull();
  expect(await screen.findByText('Event hosting saved.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/api/business/profile', {
    method: 'PATCH', headers: { 'x-azaman-business': 'west' },
    body: JSON.stringify({ stayVenue: venue }),
  });
});

it('explicitly opts out without publishing old event types', async () => {
  auth.bizProfile = profile(venue);
  auth.refreshProfile.mockResolvedValue({ business: profile({ enabled: false }) });
  render(<StayVenueCard />);
  toggle();
  fireEvent.click(save());
  expect(await screen.findByText('Event hosting saved.')).toBeVisible();
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ stayVenue: { enabled: false } });
});

it('does not confirm another business or discard an unsaved edit', async () => {
  auth.refreshProfile.mockResolvedValue({ business: { ...profile(null), id: 'east' } });
  auth.bizProfile = profile(venue);
  const page = render(<StayVenueCard />);
  expect(screen.getByLabelText('Pool parties')).toBeChecked();
  expect(save()).toBeDisabled();
  toggle();
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('Event hosting saved.')).toBeNull();
  expect(save()).toBeEnabled();
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ stayVenue: { enabled: false } });
  auth.bizProfile = { ...profile(venue), id: 'east' };
  page.rerender(<StayVenueCard />);
  expect(screen.getByLabelText('Pool parties')).toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('never advertises a malformed venue or guesses its capacity', () => {
  expect(readStayVenue(profile({ enabled: true, types: ['unknown'] }))).toBeNull();
  expect(readStayVenue(profile({ ...venue, enabled: false }))).toBeNull();
  expect(readStayVenue(profile({ ...venue, capacity: -1 }))).toBeNull();
  expect(readStayVenue(profile({ ...venue, types: ['WEDDING', 'WEDDING'] }))).toBeNull();
  expect(readStayVenue(profile({ enabled: true, types: venue.types }))).toEqual({ ...venue, capacity: null });
});
