// My shift on Home, against the server as it answers (backend
// routes/businessOSRoutes.js /employees/me, /employees/my-shifts and
// /employees/shifts/:id/clock-in|clock-out). Nothing mocks the portal's own API
// client: each request goes all the way down to fetch. The clock is pinned.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { shiftView } from '@/lib/myShiftApi';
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
  await endIt();
  expect(await screen.findByTestId('my-shift-ended')).toHaveTextContent('3 h 0 min after it started');
});
