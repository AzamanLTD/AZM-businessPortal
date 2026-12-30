import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { forgetRefusedRead } from '@/lib/liveRead';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import FuelBoard from '@/pages/FuelBoard';
import { toast } from '@/lib/toast';
import { fuelBoardApiFor, fuelAge, fuelState, fuelWords, readFuelBoard, readPrice } from '@/lib/fuelBoard';

// Fuel and prices: what a station has and what it costs, said by its people.
// The two rules that matter: an old word never reads as "Available", and a new
// price never says there is fuel.

const state = vi.hoisted(() => ({ request: vi.fn(), rights: ['fuel.board.manage'], biz: 'b1' }));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn() } }));
vi.mock('@/lib/api', () => ({ request: state.request }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ bizProfile: { id: state.biz }, user: { id: 7 } }) }));
vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ status: 'ready', isOwner: false, hasPermission: (k) => [k].flat().some((x) => state.rights.includes(x)) }),
}));

const ago = (mins) => new Date(Date.now() - mins * 60000).toISOString();
const line = (grade, label, more) => ({ grade, label, unit: 'litre', state: 'AVAILABLE', isAvailable: true, saidAt: ago(20), saidBy: 'Kofi', priceGhs: '15.50', pricedAt: ago(20), ...more });
const answer = (more) => ({
  success: true, freshHours: 12, everyStation: true,
  grades: [{ id: 'PETROL', label: 'Petrol', unit: 'litre' }, { id: 'DIESEL', label: 'Diesel', unit: 'litre' }],
  stations: [
    { id: 's1', label: 'Spintex', address: 'Road 1', city: 'Accra', board: [line('PETROL', 'Petrol')] },
    { id: 's2', label: 'Tema', address: null, city: 'Tema', board: [line('PETROL', 'Petrol', { saidAt: ago(15 * 60) }), line('DIESEL', 'Diesel', { state: 'FINISHED', isAvailable: false, priceGhs: null, pricedAt: null })] },
  ],
  ...more,
});

let board;
const writes = () => state.request.mock.calls.filter(([, o]) => o?.method);
beforeEach(() => {
  board = answer();
  toast.go.mockClear();
  toast.stop.mockClear();
  state.request.mockImplementation(async (path, options) => {
    if (!options?.method) return board;
    const [, id, grade] = path.match(/stations\/([^/]+)\/grades\/(.+)$/) || [];
    const data = JSON.parse(options.body || '{}');
    if (data.expectedStationIds) {
      const fuel = path.split('/').at(-2);
      const stations = board.stations.map(s => ({ ...s, board: s.board.map(l =>
        l.grade === fuel ? { ...l, priceGhs: data.priceGhs } : l) }));
      return { success: true, stations, changed: data.expectedStationIds.length };
    }
    const station = board.stations.find(s => s.id === id);
    if (!station) throw new Error('Unexpected write');
    const lines = station.board.filter(l => l.grade !== grade);
    if (options.method !== 'DELETE') {
      const old = station.board.find(l => l.grade === grade) || line(grade, grade, { priceGhs: null });
      lines.push({ ...old, ...data });
    }
    return { success: true, station: { ...station, board: lines } };
  });
});
afterEach(() => { cleanup(); state.request.mockReset(); state.rights = ['fuel.board.manage']; state.biz = 'b1'; });

function open() {
  const client = new QueryClient({ queryCache: new QueryCache({ onError: forgetRefusedRead }), defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><FuelBoard /></MemoryRouter></QueryClientProvider>);
  return client;
}
const at = (id) => within(screen.getByTestId(id));

describe('the page', () => {
  it('says what each station has, with its age, and an old word is a question', async () => {
    open();
    await screen.findByText('Spintex');
    expect(at('fuel-line-s1-PETROL').getByText('Available')).toBeTruthy();
    expect(at('fuel-line-s1-PETROL').getByText('Said 20 min ago, by Kofi')).toBeTruthy();
    expect(at('fuel-line-s1-PETROL').getByText('GH₵ 15.50')).toBeTruthy();
    // The server still wrote AVAILABLE on this one: the page has been open too long.
    expect(at('fuel-line-s2-PETROL').getByText('Not confirmed')).toBeTruthy();
    expect(at('fuel-line-s2-PETROL').getByText('You had it, 15 hours ago. Is that still so?')).toBeTruthy();
    expect(at('fuel-line-s2-DIESEL').getByText('Add a price')).toBeTruthy();
    expect(screen.getByTestId('fuel-waiting').textContent).toContain('1 station needs a word from you');
    expect(state.request.mock.calls[0]).toEqual(['/api/business-os/fuel/stations', { cache: 'no-store', headers: { 'x-azaman-business': 'b1' } }]);
  });

  it('confirms exactly the reviewed lines, including finished fuel and a missing price', async () => {
    board.stations[1].board[0].priceGhs = '15.5';
    open();
    await screen.findByText('Spintex');
    const station = board.stations[1];
    state.request.mockResolvedValueOnce({ success: true, station: { ...station, board: [...station.board].reverse() } });
    fireEvent.click(at('fuel-station-s2').getByText('All of this is still right'));
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Confirmed just now'));
    expect(writes()[0]).toEqual(['/api/business-os/fuel/stations/s2/still-right', {
      method: 'POST', headers: { 'x-azaman-business': 'b1' }, body: JSON.stringify({ expectedBoard: [
        { grade: 'PETROL', isAvailable: true, priceGhs: '15.50' },
        { grade: 'DIESEL', isAvailable: false, priceGhs: null },
      ] }),
    }]);
  });

  it('reloads a changed board and only submits its new price after a second tap', async () => {
    open();
    await screen.findByText('Spintex');
    board = answer();
    board.stations[0].board[0].priceGhs = '18.00';
    state.request.mockRejectedValueOnce(Object.assign(new Error('Changed'), { statusCode: 409 }));
    const confirm = () => fireEvent.click(at('fuel-station-s1').getByText('All of this is still right'));
    confirm();
    await screen.findByText('GH₵ 18.00');
    expect(writes()).toHaveLength(1);
    expect(toast.go).not.toHaveBeenCalled();
    state.request.mockResolvedValueOnce({ success: true, station: board.stations[0] });
    await waitFor(() => expect(at('fuel-station-s1').getByText('All of this is still right').closest('button')).not.toBeDisabled());
    confirm();
    await waitFor(() => expect(toast.go).toHaveBeenCalledTimes(1));
    expect(writes().map(([, o]) => JSON.parse(o.body).expectedBoard[0].priceGhs)).toEqual(['15.50', '18.00']);
  });

  it('removes stale confirmation controls if the server mismatch is followed by a lost connection', async () => {
    open();
    await screen.findByText('Spintex');
    state.request.mockResolvedValueOnce({ success: true, station: board.stations[1] }).mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(at('fuel-station-s1').getByText('All of this is still right'));
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText('Spintex')).toBeNull());
    expect(toast.go).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(1);
  });

  it('one tap says it is finished, and the page shows what the server then holds', async () => {
    open();
    await screen.findByText('Spintex');
    board = answer();
    board.stations[0].board[0] = line('PETROL', 'Petrol', { state: 'FINISHED', isAvailable: false, saidAt: ago(0) });
    fireEvent.click(screen.getAllByLabelText('Petrol: Finished')[0]);
    await waitFor(() => expect(at('fuel-line-s1-PETROL').getByText('Said just now, by Kofi')).toBeTruthy());
    expect(writes()[0][0]).toBe('/api/business-os/fuel/stations/s1/grades/PETROL');
    expect(JSON.parse(writes()[0][1].body)).toEqual({ isAvailable: false });
  });

  it('a new price sends the price alone', async () => {
    open();
    await screen.findByText('Spintex');
    fireEvent.click(screen.getByLabelText('Price of Petrol at Tema'));
    const box = await screen.findByLabelText('Price of one litre, in cedis');
    fireEvent.change(box, { target: { value: '1620' } });
    fireEvent.click(screen.getByText('Save'));
    expect((await screen.findByRole('alert')).textContent).toContain('more than GH₵ 200');
    expect(writes()).toHaveLength(0);
    fireEvent.change(box, { target: { value: '16.2' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(JSON.parse(writes()[0][1].body)).toEqual({ priceGhs: '16.20' });
  });

  it('adds a fuel, with or without its price', async () => {
    open();
    await screen.findByText('Spintex');
    fireEvent.click(at('fuel-station-s1').getByText('Diesel'));
    fireEvent.click(await screen.findByText('We have it'));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/api/business-os/fuel/stations/s1/grades/DIESEL');
    expect(JSON.parse(writes()[0][1].body)).toEqual({ isAvailable: true });
  });

  it('taking a fuel off is asked first', async () => {
    open();
    await screen.findByText('Spintex');
    fireEvent.click(at('fuel-station-s2').getByLabelText('Take Diesel off the board'));
    expect(await screen.findByText('Take Diesel off?')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByText('Take it off'));
    await waitFor(() => expect(writes()[0]).toEqual(['/api/business-os/fuel/stations/s2/grades/DIESEL', expect.objectContaining({ method: 'DELETE' })]));
  });

  it('one price for every station, only for whoever has them all', async () => {
    open();
    fireEvent.click(await screen.findByText('One price everywhere'));
    fireEvent.change(await screen.findByLabelText('Price of one litre, in cedis'), { target: { value: '15,80' } });
    expect(screen.getByText(/Changes 2 stations that sell it/)).toBeTruthy();
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(writes()[0][0]).toBe('/api/business-os/fuel/grades/PETROL/price'));
    expect(JSON.parse(writes()[0][1].body)).toEqual({ priceGhs: '15.80', expectedStationIds: ['s1', 's2'] });
    cleanup();
    board = answer({ everyStation: false });
    open();
    await screen.findByText('Spintex');
    expect(screen.queryByText('One price everywhere')).toBeNull();
  });

  it('reviews only stations listing the selected fuel, including a finished grade', async () => {
    open();
    fireEvent.click(await screen.findByText('One price everywhere'));
    const input = await screen.findByLabelText('Price of one litre, in cedis');
    fireEvent.change(input, { target: { value: '18' } });
    fireEvent.change(screen.getByLabelText('Which fuel?'), { target: { value: 'DIESEL' } });
    expect(input.value).toBe('');
    const stations = screen.getByLabelText('Stations receiving this price');
    expect(stations.textContent).toBe('Tema');
    fireEvent.change(input, { target: { value: '16' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][0]).toBe('/api/business-os/fuel/grades/DIESEL/price');
    expect(JSON.parse(writes()[0][1].body)).toEqual({ priceGhs: '16.00', expectedStationIds: ['s2'] });
  });

  it('drops the editor when a refresh substitutes another station even at the same count', async () => {
    const client = open();
    fireEvent.click(await screen.findByText('One price everywhere'));
    fireEvent.change(await screen.findByLabelText('Price of one litre, in cedis'), { target: { value: '17' } });
    board = answer({ stations: [board.stations[0], { ...board.stations[1], id: 's3', label: 'Ho' }] });
    await client.invalidateQueries({ queryKey: ['fuelBoard'] });
    await waitFor(() => expect(screen.queryByText('Save')).toBeNull());
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByText('One price everywhere'));
    expect((await screen.findByLabelText('Price of one litre, in cedis')).value).toBe('');
    expect(screen.getByLabelText('Stations receiving this price').textContent).toContain('Ho');
  });

  it('after a station conflict reloads and requires a new review before another write', async () => {
    open();
    fireEvent.click(await screen.findByText('One price everywhere'));
    fireEvent.change(await screen.findByLabelText('Price of one litre, in cedis'), { target: { value: '17' } });
    board = answer({ stations: [board.stations[0], { ...board.stations[1], board: [] }] });
    state.request.mockRejectedValueOnce(Object.assign(new Error('Changed'), {
      statusCode: 409, code: 'STATION_SET_CHANGED',
    }));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.queryByText('Save')).toBeNull());
    await screen.findByText('One price everywhere');
    expect(writes()).toHaveLength(1);
    expect(screen.queryByTestId('fuel-line-s2-PETROL')).toBeNull();
    fireEvent.click(screen.getByText('One price everywhere'));
    const input = await screen.findByLabelText('Price of one litre, in cedis');
    expect(input.value).toBe('');
    expect(screen.getByLabelText('Stations receiving this price').textContent).toBe('Spintex');
    fireEvent.change(input, { target: { value: '17' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(JSON.parse(writes()[1][1].body)).toEqual({ priceGhs: '17.00', expectedStationIds: ['s1'] });
  });

  it('a refused change says why, and nothing on the page says it was done', async () => {
    state.request.mockImplementation(async (path, options) => {
      if (options?.method) throw Object.assign(new Error('You may not change this station.'), { statusCode: 403 });
      return board;
    });
    open();
    await screen.findByText('Spintex');
    fireEvent.click(screen.getAllByLabelText('Petrol: Finished')[0]);
    await waitFor(() => expect(writes()).toHaveLength(1));
    await waitFor(() => expect(screen.getAllByLabelText('Petrol: Finished')[0]).not.toBeDisabled());
    expect(at('fuel-line-s1-PETROL').getByText('Available')).toBeTruthy();
  });

  it.each(['single', 'all'])('drops the %s editor when the next read narrows the station grant', async (scope) => {
    const client = open();
    await screen.findByText('Spintex');
    fireEvent.click(scope === 'single' ? screen.getByLabelText('Price of Petrol at Tema') : screen.getByText('One price everywhere'));
    await screen.findByText('Save');
    board = answer({ everyStation: false, stations: [board.stations[0]] });
    await client.invalidateQueries({ queryKey: ['fuelBoard'] });
    await waitFor(() => expect(screen.queryByText('Save')).toBeNull());
    expect(screen.queryByTestId('fuel-station-s2')).toBeNull();
    expect(screen.getByText('Spintex')).toBeTruthy();
    board = answer();
    await client.invalidateQueries({ queryKey: ['fuelBoard'] });
    await screen.findByTestId('fuel-station-s2');
    expect(screen.queryByText('Save')).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it.each([401, 403, 404, 410])('withdraws a refused board and its dialog after %i, even if the next refresh fails', async (statusCode) => {
    const client = open();
    fireEvent.click(await screen.findByText('One price everywhere'));
    await screen.findByText('Save');
    state.request.mockRejectedValueOnce(Object.assign(new Error('refused'), { statusCode }));
    await client.invalidateQueries({ queryKey: ['fuelBoard'] });
    await waitFor(() => expect(screen.queryByText('Save')).toBeNull());
    state.request.mockRejectedValueOnce(new Error('offline'));
    await client.invalidateQueries({ queryKey: ['fuelBoard'] });
    expect(screen.queryByText('Spintex')).toBeNull();
    expect(screen.queryByText('One price everywhere')).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('forgets the board after a refused save followed by a lost connection', async () => {
    open();
    fireEvent.click(await screen.findByLabelText('Price of Petrol at Tema'));
    state.request.mockRejectedValueOnce(Object.assign(new Error('refused'), { statusCode: 403 }))
      .mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(await screen.findByText('Save'));
    await waitFor(() => expect(state.request).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText('Save')).toBeNull());
    expect(screen.queryByText('Spintex')).toBeNull();
    expect(writes()).toHaveLength(1);
  });

  it('a failed read is said, never "no station"', async () => {
    state.request.mockRejectedValue(Object.assign(new Error('x'), { statusCode: 500 }));
    open();
    expect(await screen.findByText('The fuel board could not be loaded just now.')).toBeTruthy();
    expect(screen.queryByText('No station yet')).toBeNull();
  });

  it('without the right nothing is asked', () => {
    state.rights = [];
    open();
    expect(state.request).not.toHaveBeenCalled();
  });
});

describe('the words', () => {
  const now = Date.parse('2026-12-26T10:00:00Z');
  const said = (iso, more) => ({ saidAt: iso, state: 'AVAILABLE', isAvailable: true, ...more });
  it('an old word is not confirmed, whatever it was', () => {
    expect(fuelState(said('2026-12-25T22:00:00Z'), 12, now)).toBe('AVAILABLE');
    expect(fuelState(said('2026-12-25T21:59:00Z'), 12, now)).toBe('NOT_CONFIRMED');
    expect(fuelState(said('2026-12-26T10:05:00Z'), 12, now)).toBe('NOT_CONFIRMED');
    expect(fuelState(said('nonsense'), 12, now)).toBe('NOT_CONFIRMED');
    expect(fuelWords(said('2026-12-25T10:00:00Z', { isAvailable: false }), 12, now)).toBe('It was finished, yesterday. Is that still so?');
  });
  it('the age is never in the future', () => {
    expect(fuelAge('2026-12-26T10:05:00Z', now)).toBe('just now');
    expect(fuelAge('2026-12-26T09:00:00Z', now)).toBe('1 hour ago');
    expect(fuelAge('2026-12-01T09:00:00Z', now)).toBe('1 Dec');
  });
  it('a price is cedis with two decimals', () => {
    expect(readPrice('15.5')).toEqual({ value: '15.50' });
    for (const bad of ['', '0', '-3', '1.234', 'abc']) expect(readPrice(bad).error).toBeTruthy();
  });
  it('an answer that cannot be read is an error', () => {
    expect(() => readFuelBoard({ success: true })).toThrow();
  });
});

describe('fuel acknowledgements', () => {
  const api = fuelBoardApiFor('b1');
  it.each([
    ['missing station', () => undefined],
    ['other station', s => ({ ...s, id: 's3' })],
    ['missing grade', s => ({ ...s, board: s.board.slice(1) })],
    ['duplicate grade', s => ({ ...s, board: [s.board[0], s.board[0]] })],
    ['changed grade', s => ({ ...s, board: [{ ...s.board[0], grade: 'LPG' }, s.board[1]] })],
    ['changed price', s => ({ ...s, board: [s.board[0], { ...s.board[1], priceGhs: '12.00' }] })],
    ['changed stock', s => ({ ...s, board: [s.board[0], { ...s.board[1], isAvailable: true, state: 'AVAILABLE' }] })],
  ])('rejects %s', async (_, change) => {
    const station = board.stations[1];
    state.request.mockResolvedValueOnce({ success: true, station: change(station) });
    await expect(api.stillRight(station)).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
  });

  it('never submits malformed or missing facts as a fresh confirmation', async () => {
    const station = board.stations[0];
    for (const patch of [{ priceGhs: undefined }, { priceGhs: 'wrong' }, { isAvailable: null }]) {
      const broken = { ...station, board: [{ ...station.board[0], ...patch }] };
      expect(() => readFuelBoard(answer({ stations: [broken] }))).toThrow();
      await expect(api.stillRight(broken)).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
    }
    expect(writes()).toHaveLength(0);
  });

  it('does not accept unchanged details as proof of a price, stock or removal update', async () => {
    const reply = { success: true, station: board.stations[0] };
    state.request.mockResolvedValue(reply);
    await expect(api.say('s1', 'PETROL', false)).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
    await expect(api.price('s1', 'PETROL', null)).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
    await expect(api.drop('s1', 'PETROL')).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
    await expect(api.add('s1', 'DIESEL')).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
  });

  it('checks bulk price receipts against station identities even when the count matches', async () => {
    state.request.mockResolvedValueOnce({ ...answer(), changed: 2 });
    await expect(api.priceEverywhere('PETROL', '15.50', ['s1', 's3'])).rejects.toMatchObject({ code: 'FUEL_UNVERIFIED' });
  });
});
