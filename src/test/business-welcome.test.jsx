import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BusinessWelcome from '@/components/storefront/BusinessWelcome';
import { request } from '@/lib/apiCore';
import { contrast } from '@/lib/look/color';
import { sameExperience } from '@/lib/storefrontPresentation';
import { readStations, stationClosedAt } from '@/lib/stationHours';
import { WELCOME_DEFAULTS, PAPER, edgeTone, validWelcome, welcomeInk, welcomeKept, welcomeLogo } from '@/lib/storefrontWelcome';

vi.mock('@/lib/apiCore', async (original) => ({ ...await original(), request: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

function preview(category, content = {}, overrides = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onChange = vi.fn();
  const view = (id) => (
    <QueryClientProvider client={client}>
      <BusinessWelcome key={id} category={category} content={content} scope={id}
        business={{ id, businessName: 'Outlet ' + id, ...overrides }} value={WELCOME_DEFAULTS} onChange={onChange} />
    </QueryClientProvider>
  );
  const page = render(view('a'));
  return { onChange, switchBusiness: () => page.rerender(view('b')) };
}
const venue = { businessMeta: { stayVenue: { enabled: true, types: ['WEDDING', 'POOL_PARTY'], capacity: 120 } } };
const button = (name) => screen.getByRole('button', { name });

describe('Business welcome preview', () => {
  it('uses the current banner and catalogue, keeps one logo through scroll and reopens the welcome', () => {
    const coverPhotoUrl = 'https://example.invalid/cover.jpg';
    const { onChange } = preview('RETAIL', { products: [{ id: 'one', name: 'Indigo cotton', priceGhs: '85.00' }] }, { coverPhotoUrl });
    const stage = screen.getByRole('region');
    const mark = stage.querySelector('.bw-mark');
    expect(stage.querySelector('.bw-art img')).toHaveAttribute('src', coverPhotoUrl);
    expect(stage.querySelectorAll('.bw-sea path')).toHaveLength(2);
    expect(stage).toHaveAttribute('data-placement', 'center');
    fireEvent.click(button('Browse the collection'));
    expect(screen.getByText('Indigo cotton')).toBeVisible();
    const feed = screen.getByLabelText('Scroll the storefront preview');
    fireEvent.scroll(feed, { target: { scrollTop: 240 } });
    expect(stage).toHaveAttribute('data-compact', 'true');
    expect(stage.querySelector('.bw-mark')).toBe(mark);
    expect(stage.querySelector('.bw-pill')).toHaveTextContent('Outlet a');
    fireEvent.scroll(feed, { target: { scrollTop: 0 } });
    expect(stage).toHaveAttribute('data-compact', 'false');
    fireEvent.click(button('+ Follow'));
    expect(button('Following')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Reopen welcome'));
    expect(button('Browse the collection')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([true, false])('goes straight through for a single method, pickup=%s', async (pickup) => {
    request.mockResolvedValue({ success: true, options: { pickup, delivery: !pickup } });
    preview('FOOD_BEVERAGE');
    await waitFor(() => expect(button(/^Order ahead/)).toBeEnabled());
    fireEvent.click(button(/^Order ahead/));
    expect(screen.getByText(pickup ? 'Collect your order at the restaurant.' : 'Confirm your address at checkout.')).toBeVisible();
  });

  it('keeps a real choice when both order methods are supported', async () => {
    request.mockResolvedValue({ success: true, options: { pickup: true, delivery: true } });
    preview('FOOD_BEVERAGE');
    await waitFor(() => expect(button(/^Order ahead/)).toBeEnabled());
    fireEvent.click(button(/^Order ahead/));
    expect(button(/^Takeaway/)).toBeEnabled();
    expect(button(/^Delivery/)).toBeEnabled();
  });

  it('offers only confirmed order-ahead methods and keeps the preview separate from service settings', async () => {
    request.mockResolvedValue({ success: true, options: { pickup: false, delivery: true } });
    const { onChange } = preview('FOOD_BEVERAGE', {}, { selfServiceDineIn: true, coverPhotoUrl: 'data:image/svg+xml,<svg/>' });
    fireEvent.click(await screen.findByLabelText('Order ahead only in preview'));
    expect(button(/^Dine in/)).toBeDisabled();
    expect(screen.getByRole('region').querySelector('.bw-art img')).toBeNull();
    fireEvent.click(button(/^Order ahead/));
    expect(button(/^Takeaway/)).toBeDisabled();
    fireEvent.click(button(/^Delivery/));
    expect(screen.getByText('Confirm your address at checkout.')).toBeVisible();
    expect(onChange).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('keeps dine-in independent of ordering, prevents unavailable actions and keeps all simulation local', async () => {
    request.mockResolvedValue({ success: true, options: { pickup: true, delivery: false } });
    const { onChange } = preview('FOOD_BEVERAGE', {}, { selfServiceDineIn: true });
    await waitFor(() => expect(button(/^Order ahead/)).toBeEnabled());
    expect(button(/^Order ahead/)).toHaveTextContent('Pickup');
    fireEvent.click(screen.getByLabelText('Dine-in only in preview'));
    expect(button(/^Order ahead/)).toBeDisabled();
    expect(screen.getByText('Only dine-in is available here')).toBeInTheDocument();
    fireEvent.click(button(/^Dine in/));
    expect(screen.getByText('Scan a table code')).toBeInTheDocument();
    fireEvent.click(button('Return to preview'));
    fireEvent.click(button('Browse the menu'));
    expect(screen.getByText('Today’s menu')).toBeInTheDocument();
    fireEvent.click(button('Replay welcome'));
    for (const value of ['lite', 'still', 'full']) {
      fireEvent.change(screen.getByLabelText('Customer motion'), { target: { value } });
      expect(screen.getByRole('region')).toHaveAttribute('data-tier', value);
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('/api/storefront/a/fulfilment-options', expect.anything());
  });

  it('does not infer dine-in from an enabled table prompt or delivery when both switches are off', async () => {
    request.mockResolvedValue({ success: true, options: { pickup: false, delivery: false } });
    preview('FOOD_BEVERAGE', {}, { selfServiceDineIn: false });
    await waitFor(() => expect(button(/^Order ahead/)).toHaveTextContent('Not available here'));
    expect(button(/^Dine in/)).toBeDisabled();
    expect(button(/^Order ahead/)).toBeDisabled();
    expect(button('Browse the menu')).toBeEnabled();
    expect(screen.queryByLabelText('Dine-in only in preview')).toBeNull();
  });

  it('clears shop availability when changing business and permits a retry on an unconfirmed response', async () => {
    request.mockResolvedValueOnce({ success: true, options: { pickup: true, delivery: false } })
      .mockResolvedValueOnce({ success: false, options: { delivery: true } })
      .mockResolvedValueOnce({ success: true, options: { pickup: false, delivery: true } });
    const { switchBusiness } = preview('RETAIL');
    await waitFor(() => expect(button(/^Collect in store/)).toBeEnabled());
    expect(button(/^Delivery/)).toBeDisabled();
    switchBusiness();
    const retry = await screen.findByRole('button', { name: 'Retry availability' });
    expect(screen.getByText('Outlet b')).toBeInTheDocument();
    expect(button(/^Collect in store/)).toBeDisabled();
    expect(button(/^Delivery/)).toBeDisabled();
    fireEvent.click(retry);
    await waitFor(() => expect(button(/^Delivery/)).toBeEnabled());
    expect(button(/^Collect in store/)).toBeDisabled();
    expect(request).toHaveBeenLastCalledWith('/api/storefront/b/fulfilment-options', expect.anything());
  });

  it('does not read or offer event services for a hotel without venue settings', () => {
    preview('HOSPITALITY', { rooms: [] });
    expect(button(/^Find a room/)).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Events|^Host an event/ })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('describes venue options even when no poster has been published', async () => {
    request.mockResolvedValue({ success: true, stories: [] });
    preview('HOSPITALITY', { rooms: [] }, venue);
    await screen.findByText('No current events');
    fireEvent.click(button(/^Host an event/));
    expect(screen.getByText('Weddings, Pool parties. Up to 120 guests. Contact the hotel for dates and prices.')).toBeVisible();
  });

  it('uses scheduled public events at this venue only and leaves dates to room search', async () => {
    const now = Date.now();
    const event = { id: 'event1', caption: 'Dance #event', mediaUrl: '/poster.jpg', businessProfileId: 'b', eventStartsAt: new Date(now + 10000).toISOString(), expiresAt: new Date(now + 20000).toISOString() };
    request.mockResolvedValue({ success: true, stories: [event, { ...event, businessProfileId: 'a', caption: 'An update' }, { ...event, businessProfileId: 'a', expiresAt: new Date(now - 1).toISOString() }] });
    const { switchBusiness } = preview('HOSPITALITY', { rooms: [{ id: 'suite', status: 'RESERVED' }] }, venue);
    await screen.findByText('No current events');
    expect(button(/^Events/)).toBeDisabled();
    fireEvent.click(button(/^Find a room/));
    expect(screen.getByText('Select dates to check room availability.')).toBeInTheDocument();
    switchBusiness();
    await waitFor(() => expect(button(/^Events/)).toBeEnabled());
  });

  it('allows seat search but requires a confirmed parcel departure for this operator today', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const trip = { id: 'bus1', status: 'SCHEDULED', businessProfileId: 'b', departureAt: new Date(Date.now() + 60000).toISOString(), parcelRequestsOpen: true };
    request.mockResolvedValue({ success: true, date: today, departures: [trip, { ...trip, businessProfileId: 'a', status: 'CANCELLED' }, { ...trip, businessProfileId: 'a', parcelRequestsOpen: false }] });
    const { switchBusiness } = preview('LOGISTICS');
    await screen.findByText('No eligible routes today');
    expect(button(/^Find a bus/)).toBeEnabled();
    expect(button(/^Send a parcel/)).toBeDisabled();
    switchBusiness();
    await waitFor(() => expect(button(/^Send a parcel/)).toBeEnabled());
    expect(request).toHaveBeenLastCalledWith('/api/marketplace/transit/search?businessProfileId=b&date=' + today, expect.anything());
  });

  it('keeps date search available and retires the selected hotel event when its listing ends', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T09:00:00Z') });
    request.mockResolvedValue({ success: true, stories: [{
      id: 'event1', caption: '#event Jazz #eventful', mediaUrl: '/jazz.jpg', businessProfileId: 'a',
      eventLocation: 'Ballroom', eventStartsAt: '2027-01-01T08:00:00Z', expiresAt: '2027-01-01T09:00:03Z',
    }] });
    preview('HOSPITALITY', { rooms: [] }, venue);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(button(/^Find a room/)).toBeEnabled();
    fireEvent.click(button(/^Events/));
    expect(screen.getByText('Jazz #eventful')).toBeVisible();
    expect(screen.getByText(/08:00 · Ballroom/)).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(2950));
    expect(button(/^Events/)).toBeDisabled();
    expect(screen.queryByText('Jazz #eventful')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retires a parcel at departure, then reads the new Ghana day once at midnight', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T23:59:55Z') });
    request.mockResolvedValueOnce({ success: true, date: '2027-01-01', departures: [{
      id: 'bus1', status: 'BOARDING', origin: 'Accra', destination: 'Kumasi', businessProfileId: 'a',
      departureAt: '2027-01-01T23:59:57Z', parcelRequestsOpen: true,
    }] }).mockResolvedValueOnce({ success: true, date: '2027-01-02', departures: [] });
    preview('LOGISTICS');
    await act(() => vi.advanceTimersByTimeAsync(50));
    fireEvent.click(button(/^Send a parcel/));
    expect(screen.getByText('Accra → Kumasi')).toBeVisible();
    expect(screen.getByText(/23:59/)).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(1950));
    expect(button(/^Send a parcel/)).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith('/api/marketplace/transit/search?businessProfileId=a&date=2027-01-02', expect.anything());
  });

  it('keeps only this business’s active stations in the preview and respects opening and closing times', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T08:59:59Z') });
    const station = { id: 'one', label: 'East Legon', bizId: 'BIZ-1', businessProfileId: 'a',
      operatingHours: { fri: '00:00-24:00' },
      upcomingHoursExceptions: [{ date: '2027-01-01', isClosed: false, openTime: '09:00', closeTime: '09:01' }] };
    preview('FUEL', { stations: [station, { id: 'two', businessProfileId: 'b', label: 'Other profile' },
      { id: 'three', bizId: 'BIZ-2', label: 'Other branch' }, { id: 'four', isActive: false, label: 'Inactive' }] }, { bizId: 'BIZ-1' });
    expect(button(/^Request fuel/)).toBeDisabled();
    expect(screen.getByText('Closed now')).toBeVisible();
    fireEvent.click(button(/^Station details/));
    expect(screen.getByText('East Legon')).toBeVisible();
    expect(screen.queryByText(/Other profile|Other branch|Inactive/)).toBeNull();
    fireEvent.click(button('Back to welcome'));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    fireEvent.click(button(/^Request fuel/));
    expect(screen.getByText('Choose a fuel grade')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(button(/^Request fuel/)).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });

  it('requests the previous Ghana day for overnight shifts and leaves uncertain hours unconfirmed', async () => {
    const station = { previousHoursException: { date: '2026-12-31', isClosed: false, openTime: '22:00', closeTime: '01:00' },
      upcomingHoursExceptions: [{ date: '2027-01-01', isClosed: true }] };
    request.mockResolvedValue({ success: true, locations: [{ ...station, id: 'one' }] });
    const [result] = await readStations('BIZ-1');
    expect(request).toHaveBeenCalledWith('/api/business/BIZ-1/locations?includePreviousDay=1');
    expect(stationClosedAt(result, new Date('2027-01-01T00:59:00Z'))).toBe(false);
    const end = new Date('2027-01-01T01:00:00Z');
    expect(stationClosedAt(station, end)).toBe(true);
    expect(stationClosedAt({ ...station, country: 'NG' }, end)).toBe(false);
    expect(stationClosedAt({ operatingHours: { fri: 'closed' } }, end)).toBe(false);
  });

  it('reuses active fuel stations without a second read and previews station choice before payment', () => {
    preview('FUEL', { stations: [{ id: 'one' }, { id: 'two' }] });
    fireEvent.click(button(/^Request fuel/));
    expect(screen.getByText('Choose a station')).toBeInTheDocument();
    fireEvent.click(button('Back to welcome'));
    expect(button(/^Station details/)).toBeEnabled();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps paused or inactive stations from accepting preview requests', () => {
    preview('FUEL', { stations: [{ id: 'one', isActive: false }] });
    expect(button(/^Request fuel/)).toBeDisabled();
    expect(button('Browse stations')).toBeEnabled();
  });
});

describe('Business welcome settings and artwork', () => {
  it('keeps old centred welcomes compatible and detects a missing or unexpected placement', () => {
    const old = { welcome: WELCOME_DEFAULTS };
    const left = { ...old, welcomePlacement: 'left' };
    expect(sameExperience(old, { ...old, welcomePlacement: 'center' })).toBe(true);
    expect(sameExperience(old, left)).toBe(false);
    expect(welcomeKept(old, left, left)).toBe(true);
    expect(welcomeKept(left, old, old)).toBe(false);
    expect(welcomeKept(old, { ...old, welcomePlacement: 'other' }, old)).toBe(false);
    expect(welcomeKept({ welcome: null }, { welcomePlacement: 'left' }, left)).toBe(false);
  });
  it('refuses unknown versions, extra fields, missing fields and incorrect saved values', () => {
    for (const bad of [{ version: 2 }, { template: 'custom' }, { palette: ['brand'] }, { url: 'https://example.invalid' }, { motion: undefined }]) {
      expect(validWelcome({ ...WELCOME_DEFAULTS, ...bad })).toBe(false);
    }
    expect(validWelcome(WELCOME_DEFAULTS, 2)).toBe(false);
    const saved = { welcome: WELCOME_DEFAULTS };
    expect(welcomeKept({}, saved, saved)).toBe(true);
    expect(welcomeKept({ welcome: null }, saved, saved)).toBe(false);
    expect(welcomeKept({ welcome: null }, {}, saved)).toBe(true);
    expect(welcomeKept(saved, { welcome: { ...WELCOME_DEFAULTS, motion: 'reveal' } }, {})).toBe(false);
    expect(welcomeKept(saved, { welcome: { ...WELCOME_DEFAULTS, script: 'unsafe' } }, {})).toBe(false);
  });

  it('uses only raster uploads from the business logo path', () => {
    const base = 'https://res.cloudinary.com/shop/image/upload/v123/azaman/business/logos/owner.';
    expect(welcomeLogo(base + 'png')).toBe(base.replace('/upload/', '/upload/c_limit,w_212,h_212,f_png/') + 'png');
    expect(welcomeLogo(base + 'png', true)).toBe(base.replace('/upload/', '/upload/c_scale,w_32,h_32,f_png/') + 'png');
    for (const bad of ['data:image/svg+xml,<svg/>', base + 'svg', base + 'png?x=1', base.replace('/logos/', '/products/') + 'jpg']) {
      expect(welcomeLogo(bad)).toBeNull();
    }
  });

  it('samples edges past padding and neutral pixels, ignoring a larger interior and matching mobile contrast', () => {
    const pixels = new Uint8ClampedArray(32 * 32 * 4);
    expect(edgeTone(pixels)).toBeNull();
    for (let y = 1; y < 31; y += 1) {
      for (let x = 1; x < 31; x += 1) {
        const edge = Math.min(x, y, 31 - x, 31 - y);
        const color = edge === 1 ? [249, 249, 246] : edge === 2 ? [9, 9, 8] : edge === 3 ? [250, 40, 40] : [100, 230, 80];
        pixels.set([...color, 255], (x + y * 32) * 4);
      }
    }
    expect(edgeTone(pixels)).toBe('#fa2828');
    expect(welcomeInk({}, edgeTone(pixels))).toBe('#d52222');
    expect(welcomeInk({ brandAccentColor: '#ffdc28' })).toBe('#7d6c14');
    expect(welcomeInk({})).toBe('#193b36');
    expect(contrast(welcomeInk({ brandAccentColor: '#fff' }), PAPER)).toBeGreaterThanOrEqual(4.5);
  });
});
