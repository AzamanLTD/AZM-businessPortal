// My shift on Home, against the server as it answers (backend
// routes/businessOSRoutes.js /employees/me, /employees/my-shifts and
// /employees/shifts/:id/clock-in|clock-out). Nothing mocks the portal's own API
// client: each request goes all the way down to fetch. The clock is pinned.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { shiftView } from '@/lib/myShiftApi';
import { PaneActiveContext } from '@/lib/paneActive';
import MyShift from '@/components/home/MyShift';
import TodayHome from '@/pages/TodayHome';
import Dashboard from '@/pages/Dashboard';
import { homeStandIn } from '../../e2e/standin/home.js';
import { peopleStandIn } from '../../e2e/standin/people.js';

vi.mock('@/stage/useWebGL2', () => ({ detectWebGL2: () => true, useWebGL2: () => true }));

const NOW = new Date(2026, 11, 22, 10, 0);
const time = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const shiftOf = (over = {}) => ({
  id: 's1', businessProfileId: 'biz-1', employeeId: 'e1', userId: 77, status: 'SCHEDULED', shiftLabel: null,
  startTime: time(22, 9), endTime: time(22, 17), clockInTime: null, clockOutTime: null, actualMinutes: null, ...over,
});
const onShift = (over = {}) => shiftOf({ status: 'CLOCKED_IN', clockInTime: time(22, 9), ...over });

let shifts;
let job;
let calls;
let answers; // 'me' | 'list' | 'clock-in' | 'clock-out' → an answer that replaces the server's own

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const move = (id, over) => { shifts = shifts.map((s) => (s.id === id ? { ...s, ...over } : s)); return shifts.find((s) => s.id === id); };
const clockIn = (id) => move(id, { status: 'LATE', clockInTime: NOW.toISOString(), isLate: true });
const clockOut = (id) => move(id, { status: 'CLOCKED_OUT', clockOutTime: NOW.toISOString(), actualMinutes: 60 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  calls = [];
  answers = {};
  shifts = [shiftOf()];
  job = { id: 'e1', businessProfileId: 'biz-1', userId: 77, status: 'ACTIVE', role: 'STAFF', effectivePermissions: ['shifts.view'] };
  window.localStorage.clear();
  invalidatePermissionCache();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    calls.push({ method: init.method || 'GET', path, business: new Headers(init.headers).get('x-azaman-business') });
    if (path.endsWith('/employees/me')) return answers.me ? answers.me() : json(200, { success: true, employee: job });
    if (path.endsWith('/employees/work/brief') && answers.brief) {
      return answers.brief(new URL(String(input), 'https://example.test').searchParams.get('shiftId'));
    }
    if (path.endsWith('/employees/my-shifts')) return answers.list ? answers.list() : json(200, { success: true, shifts });
    const act = /\/employees\/shifts\/([^/]+)\/(clock-in|clock-out)$/.exec(path);
    if (act) {
      if (answers[act[2]]) return answers[act[2]](act[1]);
      return act[2] === 'clock-in'
        ? json(200, { success: true, shift: clockIn(act[1]) })
        : json(200, { success: true, shift: { shift: clockOut(act[1]), workedHours: 0.5, accruedThisShift: 2 } });
    }
    return json(404, { success: false, message: 'Not found' });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const sent = (end) => calls.filter((c) => c.path.endsWith(end));
const button = (name) => screen.findByRole('button', { name });

function open({ client, ui = <MyShift />, userId = 77, business = {}, ...auth } = {}) {
  const bizProfile = { id: 'biz-1', userId: 20, businessName: 'Osu Station', business_type: 'FUEL', kybStatus: 'VERIFIED', ...business };
  const value = { user: { id: userId, role: 'USER' }, bizProfile, isAdmin: false, isAdminView: false, authed: true, loading: false, ...auth };
  return render(
    <QueryClientProvider client={client || new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}>
        <CediRateProvider rate={12.5}><MemoryRouter>{ui}</MemoryRouter></CediRateProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
async function endIt() {
  fireEvent.click(await button('End shift'));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'End your shift?' })).getByRole('button', { name: 'End shift now' }));
}

describe('which shift can be started (the app\'s rule)', () => {
  const at = (...rows) => shiftView(rows, NOW.getTime());
  it('is one that has begun or begins later today, and is not over', () => {
    expect(at(shiftOf()).startable.id).toBe('s1');
    expect(at(shiftOf({ startTime: time(22, 20), endTime: time(23, 6) })).startable.id).toBe('s1');
    expect(at(shiftOf({ startTime: time(21, 20), endTime: time(22, 11) })).startable.id).toBe('s1');
    expect(at(shiftOf({ startTime: time(21, 20), endTime: time(22, 6) })).startable).toBeNull();
    const tomorrow = at(shiftOf({ startTime: time(23, 0, 30), endTime: time(23, 8) }));
    expect(tomorrow.startable).toBeNull();
    expect(tomorrow.next.id).toBe('s1');
    expect(at(shiftOf({ status: 'NO_SHOW' })).startable).toBeNull();
  });
  it('is none while another shift is open, however old', () => {
    const view = at(shiftOf(), onShift({ id: 'old', status: 'LATE', startTime: time(12, 9), endTime: time(12, 17), clockInTime: time(12, 9, 5) }));
    expect(view.open.id).toBe('old');
    expect(view.startable).toBeNull();
  });
});

describe('who sees it', () => {
  it.each([
    ['the owner', { userId: 20 }],
    ['an admin', { isAdmin: true, isAdminView: true }],
    ['an admin known only by role', { user: { id: 77, role: 'ADMIN' } }],
  ])('not %s, and the server is asked for no shifts', async (_, who) => {
    open(who);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('my-shift')).toBeNull();
    expect(sent('/my-shifts')).toHaveLength(0);
  });
  it.each([['no longer works here', null], ['suspended', 'SUSPENDED']])('not someone %s', async (_, status) => {
    if (status) job.status = status; else job = null;
    open();
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/employees/me') && c.business === 'biz-1')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('my-shift')).toBeNull();
    expect(sent('/my-shifts')).toHaveLength(0);
  });
  it('an employment at another workplace is not taken for this one', async () => {
    job.businessProfileId = 'biz-2';
    open();
    expect(await screen.findByTestId('my-shift-failed')).toBeInTheDocument();
    expect(sent('/my-shifts')).toHaveLength(0);
  });

  const kinds = ['RESTAURANT', 'RETAIL', 'HOTEL', 'TRANSIT', 'FUEL'];
  it.each([['today', TodayHome], ['classic', Dashboard]].flatMap(([name, Page]) => kinds.map((kind) => [name, kind, Page])))(
    'staff on the %s home of a %s business, who are not told nothing is open to them', async (_, kind, Page) => {
      open({ ui: <Page />, business: { business_type: kind } });
      expect(await button('Start shift')).toBeEnabled();
      expect(screen.getAllByTestId('my-shift')).toHaveLength(1);
      expect(screen.queryByTestId('money-hero-nothing-open')).toBeNull();
    });
});

describe('starting and ending', () => {
  it('starts the shift once, names the workplace, and shows a late start from the server\'s answer', async () => {
    let release;
    answers['clock-in'] = (id) => new Promise((r) => { release = () => r(json(200, { success: true, shift: clockIn(id) })); });
    open();
    const start = await button('Start shift');
    fireEvent.click(start);
    fireEvent.click(start);
    expect(await button('Starting shift')).toBeDisabled();
    expect(screen.queryByText(/On shift/)).toBeNull();
    release();
    expect(await screen.findByText('On shift, started late')).toBeInTheDocument();
    expect(screen.getByTestId('my-shift-title')).toHaveTextContent('On shift since 10:00');
    expect(screen.getByTestId('my-shift-note')).toHaveFocus();
    expect(sent('/shifts/s1/clock-in')).toEqual([{ method: 'POST', path: '/api/business-os/employees/shifts/s1/clock-in', business: 'biz-1' }]);
    expect(sent('/my-shifts').every((c) => c.business === 'biz-1')).toBe(true);
  });

  it('ends only after it is confirmed, and reads the nested answer', async () => {
    shifts = [onShift()];
    open();
    fireEvent.click(await button('End shift'));
    const dialog = await screen.findByRole('dialog', { name: 'End your shift?' });
    expect(dialog).toHaveTextContent('scheduled until 17:00');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay on shift' }));
    expect(sent('/clock-out')).toHaveLength(0);
    await endIt();
    expect(await screen.findByTestId('my-shift-ended')).toHaveTextContent('ended at 10:00, 1 h 0 min after it started');
    expect(sent('/shifts/s1/clock-out')).toHaveLength(1);
    expect(sent('/shifts/s1/clock-out')[0].business).toBe('biz-1');
  });

  it('clock-out hides work chat immediately and keeps another workplace intact', async () => {
    const client = new QueryClient();
    shifts = [onShift()];
    const members = ['team-chat', 'biz-1', 77, 'members'];
    const thread = ['team-chat', 'biz-1', 77, 'thread', 'emp-2'];
    const unread = ['team-unread', 77];
    client.setQueryData(members, { canChat: true, members: [{ unreadCount: 1 }] });
    client.setQueryData(thread, { messages: [{ text: 'work' }] });
    client.setQueryData(unread, [{ businessId: 'biz-1', unreadCount: 1 }, { businessId: 'biz-2', unreadCount: 2 }]);
    open({ client });
    await endIt();
    await waitFor(() => expect(client.getQueryData(thread)).toBeUndefined());
    expect(client.getQueryData(members)).toEqual({ canChat: false, members: [{ unreadCount: null }] });
    expect(client.getQueryData(unread)).toEqual([{ businessId: 'biz-2', unreadCount: 2 }]);
  });

  it('an overnight shift from yesterday can be ended today', async () => {
    shifts = [onShift({ status: 'LATE', startTime: time(21, 20), endTime: time(22, 11), clockInTime: time(21, 20, 9) })];
    open();
    expect(await screen.findByTestId('my-shift-title')).toHaveTextContent('On shift since 20:09 on Monday');
    await endIt();
    expect(await screen.findByTestId('my-shift-ended')).toBeInTheDocument();
  });

  it('a shift that ended while the page was open is not started', async () => {
    open();
    const start = await button('Start shift');
    vi.setSystemTime(new Date(2026, 11, 22, 18));
    fireEvent.click(start);
    expect(await screen.findByText('No shift is scheduled for you')).toBeInTheDocument();
    expect(sent('/clock-in')).toHaveLength(0);
  });
});

describe('an answer that does not settle it', () => {
  it.each([
    ['is lost', () => { throw new TypeError('Failed to fetch'); }],
    ['is a server error', () => json(502, { message: 'Bad gateway' })],
    ['names another shift', () => json(200, { success: true, shift: onShift({ id: 's9' }) })],
    ['names another workplace', () => json(200, { success: true, shift: onShift({ businessProfileId: 'biz-2' }) })],
    ['names no state', () => json(200, { success: true })],
    ['says it is already done', () => json(400, { success: false, message: 'Already clocked in.' })],
  ])('that %s after the start landed: the schedule decides', async (_, reply) => {
    answers['clock-in'] = (id) => { clockIn(id); return reply(); };
    open();
    fireEvent.click(await button('Start shift'));
    expect(await button('End shift')).toBeEnabled();
    expect(screen.getByTestId('my-shift-note')).toHaveTextContent('Shift started at 10:00.');
    expect(sent('/clock-in')).toHaveLength(1);
  });

  it('an unwrapped clock-out answer is not taken as an end the server recorded', async () => {
    shifts = [onShift()];
    answers['clock-out'] = () => json(200, { success: true, shift: onShift({ status: 'CLOCKED_OUT', clockOutTime: time(22, 10) }) });
    open();
    await endIt();
    expect(await screen.findByRole('alert')).toHaveTextContent('your shift has not ended');
    expect(await button('End shift')).toBeEnabled();
  });

  it('a refusal is said in the server\'s words and the shift stays as it was', async () => {
    answers['clock-in'] = () => json(400, { success: false, message: 'This shift does not belong to you.' });
    open();
    fireEvent.click(await button('Start shift'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This shift does not belong to you.');
    expect(await button('Start shift')).toBeEnabled();
  });

  it('with no answer and no schedule, offers neither action until the schedule is read', async () => {
    answers['clock-in'] = (id) => { clockIn(id); answers.list = () => json(503, {}); throw new TypeError('Failed to fetch'); };
    open();
    fireEvent.click(await button('Start shift'));
    expect(await screen.findByTestId('my-shift-unsure')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start shift|End shift/ })).toBeNull();
    fireEvent.click(await button('Check my shift'));
    await waitFor(() => expect(sent('/my-shifts')).toHaveLength(3));
    expect(screen.getByTestId('my-shift-unsure')).toBeInTheDocument();
    answers.list = null;
    fireEvent.click(await button('Check my shift'));
    expect(await button('End shift')).toBeEnabled();
    expect(sent('/clock-in')).toHaveLength(1);
  });
});

describe('left, hidden, offline and moved', () => {
  const lost = () => { throw new TypeError('Failed to fetch'); };
  const held = (kind, landed) => {
    const wait = {};
    answers[kind] = (id) => new Promise((r) => { wait.release = () => r(json(200, landed(id))); });
    return wait;
  };
  const started = (id) => ({ success: true, shift: clockIn(id) });
  // One tree that can be given another workplace or folded, as the desk does.
  function desk(client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })) {
    const tree = ({ biz = 'biz-1', active = true, shown = true } = {}) => (
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={{ user: { id: 77, role: 'USER' }, bizProfile: { id: biz, userId: 20, businessName: biz } }}>
          <PaneActiveContext.Provider value={active}>{shown && <MyShift />}</PaneActiveContext.Provider>
          <input aria-label="Elsewhere" />
        </AuthContext.Provider>
      </QueryClientProvider>
    );
    const view = render(tree());
    return { client, show: (over) => view.rerender(tree(over)) };
  }
  const snapshot = (patch = {}) => ({
    success: true, businessProfileId: 'biz-1', shiftId: 's1',
    metrics: [
      { label: 'Later today', value: 1 }, { label: 'Cover requests', value: 0 },
      { label: 'Open tabs', value: 2 }, { label: 'Kitchen tickets', value: 7 },
    ],
    checked: ['Pending cover requests', 'Open tabs', 'Kitchen tickets'],
    items: [{ text: 'Open tabs: 2' }, { text: 'Kitchen tickets: 7' }], ...patch,
  });

  it('shows both personal queues, then reads again before the final clock-out decision', async () => {
    shifts = [onShift({ id: 's & 1' })];
    const read = vi.fn(id => json(200, snapshot({ shiftId: id })));
    answers.brief = read;
    desk();
    const counts = await screen.findByRole('group', { name: 'Shift summary' });
    expect(read).toHaveBeenCalledWith('s & 1');
    expect(sent('/work/brief')[0].business).toBe('biz-1');
    expect(counts).toHaveTextContent('Open tabs2Kitchen tickets7');
    expect(counts).toHaveTextContent('Ending your shift does not transfer work.');
    answers.brief = () => json(503, { success: false });
    fireEvent.click(await button('End shift'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/Shift summary unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('Open tabs')).toBeNull();
    expect(dialog.getByRole('button', { name: 'End shift now' })).toBeEnabled();
    expect(sent('/clock-out')).toHaveLength(0);
    answers.brief = read;
    fireEvent.click(dialog.getByRole('button', { name: 'Retry summary' }));
    expect(await dialog.findByText('Kitchen tickets')).toBeInTheDocument();
  });

  it.each(['Stock counts', 'Active trips'])('shows the confirmed %s for this shift', async label => {
    shifts = [onShift()];
    answers.brief = () => json(200, snapshot({
      metrics: [
        { label: 'Later today', value: 0 }, { label: 'Cover requests', value: 1 }, { label, value: 9 },
      ],
      checked: ['Pending cover requests', label], items: [{ text: 'Pending cover requests: 1' }, { text: label + ': 9' }],
    }));
    desk();
    const counts = await screen.findByRole('group', { name: 'Shift summary' });
    expect(counts).toHaveTextContent('Cover requests1' + label + '9');
    expect(counts).toHaveTextContent('Check cover with your team.');
  });

  it('keeps the two station counts separate from personal duties and never describes a sale', async () => {
    shifts = [onShift()];
    answers.brief = () => json(200, snapshot({
      metrics: [
        { label: 'Later today', value: 0 }, { label: 'Cover requests', value: 0 },
        { label: 'Waiting at station', value: 8 }, { label: 'You acknowledged', value: 4 },
      ],
      checked: ['Pending cover requests'], items: [],
    }));
    desk();
    const counts = await screen.findByRole('group', { name: 'Shift summary' });
    expect(counts).toHaveTextContent('Waiting at station8You acknowledged4');
    expect(counts).toHaveTextContent('The waiting queue is shared.');
    expect(counts).not.toHaveTextContent('Check cover with your team.');
  });

  it.each([
    { businessProfileId: 'another' }, { shiftId: 's2' }, { success: false },
    { metrics: [] }, { checked: [] }, { items: [] },
    { metrics: [{ label: 'Later today', value: -1 }, { label: 'Cover requests', value: 0 }] },
  ])('does not show incomplete or foreign counts %j', async patch => {
    shifts = [onShift()];
    answers.brief = () => json(200, snapshot(patch));
    desk();
    expect(await screen.findByText(/Shift summary unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('Open tabs')).toBeNull();
    expect(screen.getByRole('button', { name: 'End shift' })).toBeEnabled();
  });

  it('retires a late brief when the workplace changes, even on matching shift IDs', async () => {
    shifts = [onShift()];
    const late = held('brief', () => snapshot());
    const { show } = desk();
    await waitFor(() => expect(late.release).toBeTruthy());
    job.businessProfileId = 'biz-2';
    shifts = [onShift({ businessProfileId: 'biz-2' })];
    answers.brief = () => json(200, snapshot({ businessProfileId: 'biz-2',
      metrics: [{ label: 'Later today', value: 1 }, { label: 'Cover requests', value: 0 }, { label: 'Room tasks', value: 3 }],
      checked: ['Pending cover requests', 'Room tasks'], items: [{ text: 'Room tasks: 3' }],
    }));
    show({ biz: 'biz-2' });
    expect(await screen.findByText('Room tasks')).toBeInTheDocument();
    await act(async () => late.release());
    expect(screen.queryByText('Kitchen tickets')).toBeNull();
    expect(screen.getByText('Room tasks')).toBeInTheDocument();
    expect(sent('/work/brief').map(c => c.business)).toEqual(['biz-1', 'biz-2']);
  });

  const offline = (value) => vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(!value);
  afterEach(() => { vi.restoreAllMocks(); onlineManager.setOnline(true); });

  it('a start on its way cannot be sent again after leaving the page and coming back', async () => {
    const wait = held('clock-in', started);
    const { show } = desk();
    fireEvent.click(await button('Start shift'));
    await waitFor(() => expect(sent('/clock-in')).toHaveLength(1));
    show({ shown: false });
    show();
    const again = await button('Starting shift');
    expect(again).toBeDisabled();
    wait.release();
    expect(await button('End shift')).toBeEnabled();
    expect(sent('/clock-in')).toHaveLength(1);
  });

  it('two cards for one person send one start', async () => {
    const wait = held('clock-in', started);
    open({ ui: <><MyShift /><MyShift /></> });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Start shift' })).toHaveLength(2));
    const both = screen.getAllByRole('button', { name: 'Start shift' });
    act(() => { both[0].click(); both[1].click(); });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Starting shift' })).toHaveLength(2));
    wait.release();
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'End shift' })).toHaveLength(2));
    expect(sent('/clock-in')).toHaveLength(1);
  });

  it('two taps on the confirmation send one end', async () => {
    shifts = [onShift()];
    open();
    fireEvent.click(await button('End shift'));
    const sure = within(await screen.findByRole('dialog')).getByRole('button', { name: 'End shift now' });
    act(() => { sure.click(); sure.click(); });
    expect(await screen.findByTestId('my-shift-ended')).toBeInTheDocument();
    expect(sent('/clock-out')).toHaveLength(1);
  });

  it('a lost answer is still not known after leaving and coming back', async () => {
    answers['clock-in'] = () => { answers.list = () => json(503, {}); return lost(); };
    const { show } = desk();
    fireEvent.click(await button('Start shift'));
    await screen.findByTestId('my-shift-unsure');
    show({ shown: false });
    show();
    expect(await screen.findByTestId('my-shift-unsure')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start shift|End shift/ })).toBeNull();
  });

  it('a lost answer keeps its warning when the schedule is refused', async () => {
    answers['clock-in'] = () => { answers.list = () => json(403, { message: 'No' }); return lost(); };
    open();
    fireEvent.click(await button('Start shift'));
    const alert = await screen.findByTestId('my-shift-unsure');
    await waitFor(() => expect(alert).toHaveFocus());
    fireEvent.click(await button('Check my shift'));
    await waitFor(() => expect(alert).toHaveTextContent('There is still no answer.'));
    answers.list = null;
    fireEvent.click(await button('Check my shift'));
    await waitFor(() => expect(screen.getByTestId('my-shift-title')).toHaveFocus());
  });

  it('offline sends nothing and says so, until the connection is back', async () => {
    open();
    const start = await button('Start shift');
    offline(true);
    fireEvent.click(start);
    expect(await screen.findByRole('alert')).toHaveTextContent('You are offline, so nothing was sent and your shift has not started.');
    expect(sent('/clock-in')).toHaveLength(0);
    offline(false);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(await button('Start shift'));
    expect(await button('End shift')).toBeEnabled();
    expect(sent('/clock-in')).toHaveLength(1);
  });

  it('a lost answer settles by itself on reconnecting', async () => {
    answers['clock-in'] = (id) => { clockIn(id); answers.list = lost; return lost(); };
    desk();
    fireEvent.click(await button('Start shift'));
    await screen.findByTestId('my-shift-unsure');
    act(() => onlineManager.setOnline(false));
    answers.list = null;
    act(() => onlineManager.setOnline(true));
    expect(await button('End shift')).toBeEnabled();
    expect(sent('/clock-in')).toHaveLength(1);
  });

  it('a tab shown again reads the clock at once', async () => {
    open();
    await button('Start shift');
    vi.setSystemTime(new Date(2026, 11, 22, 18));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(screen.getByText('No shift is scheduled for you')).toBeInTheDocument();
  });

  it('a page brought forward asks again, and has put its question away', async () => {
    shifts = [onShift()];
    const { show } = desk();
    fireEvent.click(await button('End shift'));
    await screen.findByRole('dialog');
    show({ active: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    clockOut('s1');
    show({ active: true });
    expect(await screen.findByTestId('my-shift-ended')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('someone taken off the staff loses the card when a page is brought forward', async () => {
    const { show } = desk();
    await button('Start shift');
    show({ active: false });
    job = null;
    show({ active: true });
    await waitFor(() => expect(screen.queryByTestId('my-shift')).toBeNull());
  });

  it('a refused start checks whether the person still works here', async () => {
    answers['clock-in'] = () => { job.status = 'SUSPENDED'; return json(400, { success: false, message: 'Business scope is required for this mutation.' }); };
    open();
    fireEvent.click(await button('Start shift'));
    await waitFor(() => expect(screen.queryByTestId('my-shift')).toBeNull());
  });

  it.each([
    ['the job is refused', 'me', () => json(403, { message: 'No' })],
    ['the job names another workplace', 'me', () => json(200, { success: true, employee: { ...job, businessProfileId: 'biz-2' } })],
    ['the schedule is refused', 'list', () => json(403, { message: 'No' })],
    ['the schedule cannot be read', 'list', () => json(200, { success: true })],
  ])('an earlier answer is not acted on once %s', async (_, which, reply) => {
    const { client } = desk();
    await button('Start shift');
    answers[which] = reply;
    await act(async () => { await client.refetchQueries({ queryKey: ['my-shift'] }); });
    expect(await screen.findByTestId('my-shift-failed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start shift' })).toBeNull();
  });

  it('names what was sent when the schedule moves on before the answer', async () => {
    const wait = held('clock-in', (id) => ({ success: true, shift: shifts.find((s) => s.id === id) }));
    const { client } = desk();
    fireEvent.click(await button('Start shift'));
    await waitFor(() => expect(wait.release).toBeTruthy());
    clockIn('s1');
    await act(async () => { await client.refetchQueries({ queryKey: ['my-shift', 'biz-1', 77, 'shifts'] }); });
    expect(await button('Starting shift')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Ending shift' })).toBeNull();
    wait.release();
    expect(await button('End shift')).toBeEnabled();
  });

  it('an answer for the workplace just left changes only that workplace', async () => {
    const wait = held('clock-in', started);
    const { client, show } = desk();
    fireEvent.click(await button('Start shift'));
    await waitFor(() => expect(wait.release).toBeTruthy());
    const first = shifts;
    job = { ...job, businessProfileId: 'biz-2' };
    shifts = [shiftOf({ id: 's2', businessProfileId: 'biz-2' })];
    show({ biz: 'biz-2' });
    expect(await button('Start shift')).toBeEnabled();
    const second = shifts;
    shifts = first;
    wait.release();
    await waitFor(() => expect(client.getQueryData(['my-shift', 'biz-1', 77, 'shifts'])[0].status).toBe('LATE'));
    shifts = second;
    expect(screen.getByRole('button', { name: 'Start shift' })).toBeEnabled();
    expect(screen.queryByTestId('my-shift-note')).toBeNull();
    expect(sent('/clock-in')).toEqual([expect.objectContaining({ path: expect.stringContaining('/s1/'), business: 'biz-1' })]);
  });

  it('the outcome does not take the focus from another field', async () => {
    const wait = held('clock-in', started);
    desk();
    fireEvent.click(await button('Start shift'));
    await waitFor(() => expect(wait.release).toBeTruthy());
    screen.getByLabelText('Elsewhere').focus();
    wait.release();
    expect(await screen.findByTestId('my-shift-note')).toHaveTextContent('Shift started');
    expect(await button('End shift')).toBeEnabled();
    expect(screen.getByLabelText('Elsewhere')).toHaveFocus();
  });
});

describe('nothing scheduled', () => {
  it('is said only when the server sent an empty schedule', async () => {
    shifts = [];
    open();
    expect(await screen.findByText('No shift is scheduled for you')).toBeInTheDocument();
  });
  it.each([
    ['a failed read', () => json(500, { success: false })],
    ['a list that is missing', () => json(200, { success: true })],
    ['a row from another workplace', () => json(200, { success: true, shifts: [shiftOf({ businessProfileId: 'biz-2' })] })],
    ['a row of another person', () => json(200, { success: true, shifts: [shiftOf({ userId: 78 })] })],
    ['a status this page does not know', () => json(200, { success: true, shifts: [shiftOf({ status: 'PAUSED' })] })],
  ])('never for %s, which can be tried again', async (_, reply) => {
    answers.list = reply;
    open();
    const failed = await screen.findByTestId('my-shift-failed');
    expect(screen.queryByText('No shift is scheduled for you')).toBeNull();
    answers.list = null;
    fireEvent.click(within(failed).getByRole('button', { name: 'Try again' }));
    expect(await button('Start shift')).toBeEnabled();
  });
});

it('the stand-in server\'s own shift can be ended through the card', async () => {
  const { who } = homeStandIn(new URLSearchParams('as=staff'));
  const { routes } = peopleStandIn(new URLSearchParams('as=staff'), who);
  const inner = window.fetch;
  job = { ...job, businessProfileId: who.bizProfile.id, userId: who.user.id };
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    const route = path.endsWith('/employees/me') ? null : routes.find((r) => r.verb === (init.method || 'GET') && r.pattern.test(path));
    if (!route) return inner(input, init);
    const { status, body } = route.answer(route.pattern.exec(path), {}, String(input), init.headers);
    return json(status, body);
  });
  open({ userId: who.user.id, business: { id: who.bizProfile.id } });
  expect(await screen.findByRole('group', { name: 'Shift summary' })).toHaveTextContent('Cover requests');
  await endIt();
  expect(await screen.findByTestId('my-shift-ended')).toHaveTextContent('3 h 0 min after it started');
});
