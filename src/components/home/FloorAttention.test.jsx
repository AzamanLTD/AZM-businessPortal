// Floor alerts on Home. Nothing mocks the portal's own API client: each request
// goes all the way down to fetch, answered as the backend answers it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { PaneActiveContext } from '@/lib/paneActive';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { FLOOR_NOTES, spokenFor } from '@/lib/floorAlertSound';
import { ALERT_KINDS, floorAttentionApi, readAttention } from '@/lib/floorAttentionApi';
import FloorAttention, { POLL_EVERY, tablesOf } from './FloorAttention';

const live = vi.hoisted(() => ({ socket: null }));
vi.mock('@/lib/socket', async (original) => ({ ...(await original()), getSocket: () => live.socket }));

const alertOf = (over = {}) => ({ tabId: 't1', tableName: 'T4', kind: 'BILL', mine: true, ...over });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const later = () => { let answer; const promise = new Promise((r) => { answer = r; }); return { promise, answer }; };

let job;
let floor;    // what the attention route answers, or a function that answers instead
let claimed;  // what the claim route answers
let offers;
let calls;
let visibility;
let client;
let notes;    // the notes started, in order
let audio;    // the state a new AudioContext wakes into
let spoken;

const reads = () => calls.filter((c) => c.path === '/api/dine-in/floor/attention');
const claims = () => calls.filter((c) => c.path.endsWith('/claim'));
const chimes = () => notes.length / FLOOR_NOTES.length;
const wait = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
// Each answer can lead to the next request once the page has redrawn.
const settle = async () => { for (let i = 0; i < 4; i += 1) await wait(5); };
const poll = () => (async () => { await wait(POLL_EVERY); await settle(); })();
const tap = async (name) => { fireEvent.click(screen.getByRole('button', { name })); await settle(); };
const card = () => screen.queryByTestId('floor-attention');
const look = async (state) => { visibility = state; act(() => { document.dispatchEvent(new Event('visibilitychange')); }); await settle(); };

beforeEach(() => {
  vi.useFakeTimers();
  live.socket = null;
  offers = [];
  job = { id: 'e1', businessProfileId: 'biz-1', userId: 77, status: 'ACTIVE', role: 'WAITER', effectivePermissions: ['restaurant.floor.serve'] };
  floor = { success: true, onDuty: true, alerts: [alertOf()] };
  claimed = (tabId) => {
    floor = { ...floor, alerts: floor.alerts.map((a) => (a.tabId === tabId ? { ...a, mine: true } : a)) };
    return json(200, { success: true, table: { tabId, mine: true } });
  };
  calls = []; notes = []; spoken = []; audio = 'running'; visibility = 'visible';
  localStorage.clear();
  invalidatePermissionCache();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.stubGlobal('AudioContext', class {
    state = 'suspended'; currentTime = 0; destination = {};
    async resume() { this.state = audio; }
    async close() { this.state = 'closed'; }
    createOscillator() { const o = { frequency: {}, connect() {}, stop() {}, start: () => notes.push(o.frequency.value) }; return o; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  });
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  vi.stubGlobal('speechSynthesis', { speak: (words) => spoken.push(words.text), cancel: vi.fn() });
  vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
    const path = String(input).replace(/^https?:\/\/[^/]+/, '');
    const business = new Headers(init.headers).get('x-azaman-business');
    calls.push({ method: init.method || 'GET', path, business });
    if (path === '/api/business-os/employees/me') return json(200, { success: true, employee: job && { ...job, businessProfileId: business || 'biz-1' } });
    if (path === '/api/dine-in/floor/handovers') return json(200, { success: true, offers, eligible: [], review: [] });
    if (path === '/api/dine-in/floor/attention') return typeof floor === 'function' ? floor(business) : json(200, floor);
    const claim = /^\/api\/dine-in\/floor\/tabs\/([^/]+)\/claim$/.exec(path);
    if (claim && init.method === 'POST') return claimed(decodeURIComponent(claim[1]));
    return json(404, { success: false, message: 'Not found' });
  }));
});
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

function page({ active = true, business = {}, user = {}, ...auth } = {}) {
  const value = {
    user: { id: 77, role: 'USER', ...user }, isAdmin: false, isAdminView: false,
    bizProfile: { id: 'biz-1', userId: 20, business_type: 'RESTAURANT', ...business }, ...auth,
  };
  return (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={value}>
        <PaneActiveContext.Provider value={active}><FloorAttention /></PaneActiveContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}
async function open(options) {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  const view = render(page(options));
  await settle();
  return { ...view, show: async (next) => { view.rerender(page(next)); await settle(); } };
}

describe('who sees it', () => {
  it('shows the table name for a handover only while on duty at this workplace', async () => {
    offers = [{ id: 'offer1', tabId: 't1', direction: 'IN', peer: { id: 88, username: 'Ama' },
      expiresAt: new Date(Date.now() + 600000).toISOString() }];
    await open();
    expect(screen.getByText('Ama offered you T4')).toBeTruthy();
    expect(calls.filter((r) => r.path.endsWith('/handovers'))).toEqual([
      { method: 'GET', path: '/api/dine-in/floor/handovers', business: 'biz-1' },
    ]);
    floor = { success: true, onDuty: false, alerts: [] };
    await poll();
    expect(screen.queryByText('Ama offered you T4')).toBeNull();
  });

  it.each(['restaurant.floor.serve', 'restaurant.dinein.manage'])('active staff on duty with %s, asked for this workplace', async (right) => {
    job.effectivePermissions = [right];
    await open();
    expect(card()).toHaveTextContent('T4');
    expect(card()).toHaveTextContent('Bill asked for');
    expect(reads()).toEqual([{ method: 'GET', path: '/api/dine-in/floor/attention', business: 'biz-1' }]);
  });
  it.each([
    ['the owner', { user: { id: 20 } }],
    ['an admin', { isAdmin: true, isAdminView: true }],
    ['staff of a shop', { business: { business_type: 'RETAIL' } }],
  ])('not %s, and the floor is not asked', async (_, who) => {
    await open(who);
    await poll();
    expect(card()).toBeNull();
    expect(reads()).toHaveLength(0);
  });
  it.each([
    ['a cook', () => { job.effectivePermissions = ['restaurant.kitchen.view']; }],
    ['someone suspended', () => { job.status = 'SUSPENDED'; }],
    ['someone who left', () => { job = null; }],
  ])('not %s, and the floor is not asked', async (_, change) => {
    change();
    await open();
    expect(card()).toBeNull();
    expect(reads()).toHaveLength(0);
  });
  it('goes when the server refuses, stops asking, and reads the rights again', async () => {
    await open();
    floor = () => json(403, { success: false, requiredPermission: 'restaurant.floor.serve' });
    job.effectivePermissions = [];
    await poll();
    expect(card()).toBeNull();
    const asked = reads().length;
    await poll();
    expect(reads()).toHaveLength(asked);
  });
});

describe('what is on screen', () => {
  it('is one row for each table with every reason, and says so when no table needs anyone', async () => {
    floor.alerts = [alertOf(), alertOf({ kind: 'READY' }), alertOf({ tabId: 't2', tableName: null, kind: 'ARRIVAL', mine: false })];
    await open();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/T4.*Bill asked for.*Food is ready.*Your table/);
    expect(rows[1]).toHaveTextContent('Table without a name');
    expect(screen.getAllByRole('button', { name: /^Take/ })).toHaveLength(1);
    floor = { ...floor, alerts: [] };
    await poll();
    expect(card()).toHaveTextContent('No table needs you right now.');
  });
  it('is cleared by a failed check, which never reads as a quiet floor, and comes back', async () => {
    const good = floor;
    await open();
    floor = () => json(500, { success: false });
    await poll();
    expect(card()).not.toHaveTextContent('T4');
    expect(card()).not.toHaveTextContent('No table needs you');
    expect(screen.getByTestId('floor-attention-failed')).toBeInTheDocument();
    floor = good;
    await tap('Try again');
    expect(card()).toHaveTextContent('T4');
  });
  it('is cleared when a check is not answered in time', async () => {
    await open();
    fetch.mockImplementation((_, init) => new Promise((_done, fail) => { init.signal.addEventListener('abort', () => fail(new Error('aborted'))); }));
    await wait(POLL_EVERY + 10_050);
    expect(screen.queryByText('T4')).toBeNull();
    expect(screen.getByTestId('floor-attention-failed')).toBeInTheDocument();
  });
  it('goes when the shift ends, even if the answer still lists alerts', async () => {
    await open();
    floor = { ...floor, onDuty: false };
    await poll();
    expect(card()).toBeNull();
  });
  it('never carries one job into another, even when the old answer is late', async () => {
    const { show } = await open();
    const slow = later();
    floor = (business) => (business === 'biz-1' ? slow.promise : json(200, { success: true, onDuty: true, alerts: [alertOf({ tabId: 'x', tableName: 'Patio 1' })] }));
    await poll();
    await show({ business: { id: 'biz-2' } });
    slow.answer(json(200, { success: true, onDuty: true, alerts: [alertOf({ tableName: 'T9' })] }));
    await settle();
    expect(card()).toHaveTextContent('Patio 1');
    expect(card()).not.toHaveTextContent(/T4|T9/);
    expect(reads().at(-1).business).toBe('biz-2');
  });
});

describe('when it asks', () => {
  it('every 15 seconds', async () => {
    await open();
    await wait(POLL_EVERY - 1000);
    expect(reads()).toHaveLength(1);
    await wait(1005);
    expect(reads()).toHaveLength(2);
  });
  it('not while the window is hidden, and at once on return without the old answer', async () => {
    await open();
    await look('hidden');
    await wait(POLL_EVERY * 4);
    expect(reads()).toHaveLength(1);
    const slow = later();
    floor = () => slow.promise;
    await look('visible');
    expect(reads()).toHaveLength(2);
    expect(card()).toBeNull();
    slow.answer(json(200, { success: true, onDuty: true, alerts: [alertOf({ tableName: 'T7' })] }));
    await settle();
    expect(card()).toHaveTextContent('T7');
  });
  it('not while the page is folded on the desk', async () => {
    const { show } = await open();
    await show({ active: false });
    await wait(POLL_EVERY * 3);
    expect(reads()).toHaveLength(1);
    expect(card()).toBeNull();
  });
});

describe('taking a table nobody has', () => {
  beforeEach(() => { floor.alerts = [alertOf({ mine: false })]; });

  it('shows it as taken only once the server confirms, then reads the floor and the tabs again', async () => {
    const slow = later();
    const confirm = claimed;
    claimed = (tabId) => slow.promise.then(() => confirm(tabId));
    await open();
    const again = vi.spyOn(client, 'invalidateQueries');
    await tap('Take T4');
    expect(card()).not.toHaveTextContent('Your table');
    expect(screen.getByRole('button', { name: 'Take T4' })).toBeDisabled();
    slow.answer();
    await settle();
    expect(claims()).toEqual([{ method: 'POST', path: '/api/dine-in/floor/tabs/t1/claim', business: 'biz-1' }]);
    expect(reads()).toHaveLength(2);
    expect(again.mock.calls.map(([q]) => q.queryKey)).toEqual([['openTabs'], ['dineInTab', 't1'], ['home-today', 'tabs']]);
    expect(card()).toHaveTextContent('Your table');
    expect(screen.getByTestId('floor-attention-note')).toHaveTextContent('You have taken T4.');
    expect(screen.getByTestId('floor-attention-note')).toHaveFocus();
  });
  it('says so when someone else was first', async () => {
    claimed = () => { floor = { ...floor, alerts: [] }; return json(409, { success: false, code: 'TAB_HAS_WAITER', message: 'This table already has a waiter.' }); };
    await open();
    await tap('Take T4');
    expect(screen.getByRole('alert')).toHaveTextContent('This table already has a waiter.');
    expect(card()).toHaveTextContent('No table needs you right now.');
  });
  it('lets the server decide when the answer is lost', async () => {
    const confirm = claimed;
    claimed = (tabId) => { confirm(tabId); throw new TypeError('Failed to fetch'); };
    await open();
    await tap('Take T4');
    expect(screen.getByTestId('floor-attention-note')).toHaveTextContent('You have taken T4.');
  });
  it('does not claim to know when neither answer arrives', async () => {
    claimed = () => { floor = () => json(500, {}); throw new TypeError('Failed to fetch'); };
    await open();
    await tap('Take T4');
    expect(screen.getByRole('alert')).toHaveTextContent('We do not know if you took T4');
  });
  it('does not accept an answer about another table', async () => {
    claimed = () => json(200, { success: true, table: { tabId: 't9', mine: true } });
    await open();
    await tap('Take T4');
    expect(screen.getByRole('alert')).toHaveTextContent('Azaman has no record of you taking T4.');
  });
});

describe('sound and voice', () => {
  const second = alertOf({ tabId: 't2', tableName: 'Ama Mensah', kind: 'READY' });

  it('stay off until turned on', async () => {
    await open();
    floor = { ...floor, alerts: [alertOf(), second] };
    await poll();
    expect(notes).toEqual([]);
    expect(spoken).toEqual([]);
  });
  it('play three different notes once for each new alert, not for repeats or after a failed check', async () => {
    await open();
    await tap('Turn sound on');
    expect(notes).toEqual(FLOOR_NOTES.map((n) => n.hz));
    expect(new Set(notes).size).toBe(3);
    await poll();
    expect(chimes()).toBe(1);
    floor = { ...floor, alerts: [alertOf(), second] };
    await poll();
    expect(chimes()).toBe(2);
    expect(screen.getByTestId('floor-attention-heard')).toHaveTextContent('Ama Mensah: Food is ready.');
    const good = floor;
    floor = () => json(500, {});
    await poll();
    floor = good;
    await poll();
    await look('hidden');
    await look('visible');
    expect(card()).toHaveTextContent('T4');
    expect(chimes()).toBe(2);
    floor = { ...floor, alerts: [second] };
    await poll();
    floor = { ...floor, alerts: [alertOf(), second] };
    await poll();
    expect(chimes()).toBe(3);
    await tap('Turn sound off');
    floor = { ...floor, alerts: [alertOf({ tabId: 't3' })] };
    await poll();
    expect(chimes()).toBe(3);
  });
  it('say so when the browser blocks sound, and stay off', async () => {
    audio = 'suspended';
    await open();
    await tap('Turn sound on');
    expect(screen.getByRole('alert')).toHaveTextContent('did not play the sound');
    expect(screen.getByRole('button', { name: 'Turn sound on' })).toBeEnabled();
    expect(notes).toEqual([]);
  });
  it('never say a table, a name or an amount aloud', async () => {
    await open();
    await tap('Turn spoken alerts on');
    floor = { ...floor, alerts: [alertOf(), second, alertOf({ tabId: 't3', kind: 'READY' })] };
    await poll();
    expect(spoken).toEqual(['Spoken alerts are on.', 'Food is ready to serve.']);
    expect(ALERT_KINDS.every((kind) => spokenFor([{ kind }]))).toBe(true);
  });
  it('are not offered where the browser has neither', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('speechSynthesis', undefined);
    await open();
    expect(card()).toHaveTextContent('T4');
    expect(screen.queryByRole('button', { name: /Turn/ })).toBeNull();
  });
});

describe('reading the answer', () => {
  it.each([
    ['no duty', { success: true, alerts: [] }],
    ['no list', { success: true, onDuty: true }],
    ['an unknown reason', { success: true, onDuty: true, alerts: [alertOf({ kind: 'PARTY' })] }],
    ['no table id', { success: true, onDuty: true, alerts: [alertOf({ tabId: '' })] }],
    ['no owner', { success: true, onDuty: true, alerts: [alertOf({ mine: undefined })] }],
    ['a failure', { success: false, onDuty: true, alerts: [] }],
  ])('refuses one with %s', (_, answer) => { expect(() => readAttention(answer)).toThrow(); });
  it('lists a repeated alert once and groups by table in the server\'s order', () => {
    const { alerts } = readAttention({ success: true, onDuty: true, alerts: [alertOf({ tabId: 'b' }), alertOf(), alertOf(), alertOf({ kind: 'ORDER' })] });
    expect(alerts).toHaveLength(3);
    expect(tablesOf(alerts).map((t) => [t.tabId, t.kinds])).toEqual([['b', ['BILL']], ['t1', ['BILL', 'ORDER']]]);
  });
  it('refuses a job at another workplace', async () => {
    vi.stubGlobal('fetch', async () => json(200, { success: true, employee: job }));
    await expect(floorAttentionApi.mayServe({ businessId: 'biz-2', userId: 77 })).rejects.toThrow();
  });
});

describe('Kitchen estimates at the assigned table', () => {
  const estimate = (seconds) => ({
    tabId: 't1', tableName: 'T4', ticketId: 'ticket', ticketNumber: 3,
    readyBy: new Date(Date.now() + seconds * 1000).toISOString(),
  });

  function wire() {
    const listeners = new Map();
    live.socket = {
      // The session bridge also owns listeners on this same socket.
      on: (name, handler) => {
        if (name !== 'connect' && !name.startsWith('waiter_')) return;
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(handler);
      },
      off: (name, handler) => {
        listeners.get(name)?.delete(handler);
        if (listeners.get(name)?.size === 0) listeners.delete(name);
      },
    };
    return {
      listeners,
      tell: (name, businessProfileId = 'biz-1') =>
        act(() => {
          for (const handler of listeners.get(name) || []) handler({ businessProfileId, text: 'Do not show this message' });
        }),
    };
  }

  it('reads fresh times once for the active workplace, stops when hidden and removes listeners', async () => {
    const { listeners, tell } = wire();
    const view = await open();
    expect(reads()).toHaveLength(1);
    expect([...listeners.keys()].sort()).toEqual(['connect', 'waiter_confirm_needed', 'waiter_estimate_changed', 'waiter_pass_ready']);
    tell('waiter_estimate_changed', 'other');
    await wait(250);
    expect(reads()).toHaveLength(1);
    floor = { ...floor, estimates: [estimate(120)] };
    tell('waiter_estimate_changed');
    tell('waiter_estimate_changed');
    expect(card()).not.toHaveTextContent('Ticket 3');
    await wait(250);
    expect(reads()).toHaveLength(2);
    expect(card()).toHaveTextContent('Ticket 3 · Estimated ready');
    expect(card()).not.toHaveTextContent('Do not show this message');
    floor = { ...floor, estimates: [], alerts: [alertOf({ kind: 'READY' })] };
    tell('waiter_pass_ready');
    await wait(250);
    expect(card()).toHaveTextContent('Food is ready');
    expect(card()).not.toHaveTextContent('Ticket 3');
    tell('waiter_confirm_needed');
    await look('hidden');
    expect(listeners.size).toBe(0);
    await wait(250);
    expect(reads()).toHaveLength(3);
    await look('visible');
    expect(reads()).toHaveLength(4);
    await view.show({ business: { id: 'biz-2' } });
    tell('waiter_estimate_changed');
    await wait(250);
    expect(reads()).toHaveLength(5);
    expect(listeners.has('connect')).toBe(true);
    tell('connect');
    await wait(250);
    await settle();
    expect(reads().slice(4).map(r => r.business)).toEqual(['biz-2', 'biz-2']);
    view.unmount();
    expect(listeners.size).toBe(0);
  });

  it('pairs the right dishes with each estimate and drops the details when the kitchen changes them', async () => {
    const { tell } = wire();
    await open();
    await tap('Turn sound on');
    await tap('Turn spoken alerts on');
    const first = { ...estimate(90), dishes: [
      { name: ' Jollof ', quantity: 2, modifiers: ['Private note'] }, { name: 'Suya', quantity: 1 },
      { name: 'Kelewele', quantity: 3 }, { name: 'Waakye', quantity: 1 },
    ] };
    const second = { ...estimate(180), ticketId: 'second', ticketNumber: 7, dishes: [{ name: 'Banku', quantity: 1 }] };
    floor = { ...floor, estimates: [first, second] };
    tell('waiter_estimate_changed');
    await wait(250);
    expect(screen.getByText('2 × Jollof · 1 × Suya · +2 more').parentElement).toHaveTextContent('Ticket 3 · Estimated ready');
    expect(screen.getByText('1 × Banku').parentElement).toHaveTextContent('Ticket 7 · Estimated ready');
    expect(card()).not.toHaveTextContent(/Kelewele|Waakye|Private note/);
    expect(card()).toHaveTextContent('Bill asked for');
    const heard = screen.getByTestId('floor-attention-heard');
    expect(heard).toHaveTextContent('Ticket 3');
    expect(heard).toHaveTextContent('Ticket 7');
    const previousChimes = chimes();
    expect(spoken.join(' ')).not.toMatch(/Jollof|Suya|Banku/);
    floor = { ...floor, estimates: [{ ...second, dishes: [{ name: 'Banku', quantity: 2 }] }] };
    tell('waiter_estimate_changed');
    await wait(250);
    expect(card()).not.toHaveTextContent(/Jollof|Ticket 3|1 × Banku/);
    expect(card()).toHaveTextContent('2 × Banku');
    expect(heard).toBeEmptyDOMElement();
    expect(chimes()).toBe(previousChimes);
    await look('hidden');
    expect(screen.queryByText('2 × Banku')).toBeNull();
  });

  it('keeps the time without a misleading partial summary if a line is malformed or missing', () => {
    const good = { name: 'Jollof', quantity: 1 };
    for (const dishes of [undefined, null, {}, [], [good, null], [good, { ...good, quantity: 0 }],
      [{ ...good, name: '  ' }], [{ ...good, quantity: '2' }]]) {
      const row = { ...estimate(300), dishes };
      expect(readAttention({ ...floor, estimates: [row] }).alerts).toMatchObject([
        { kind: 'BILL' }, { ticketNumber: 3, readyBy: row.readyBy, dishSummary: null },
      ]);
    }
  });

  it('an older poll cannot announce superseded details and off-duty staff stop listening', async () => {
    const { listeners, tell } = wire();
    const old = later();
    floor = () => old.promise;
    await open();
    tell('waiter_estimate_changed');
    floor = { success: true, onDuty: true, alerts: [alertOf({ tableName: 'New' })] };
    await wait(250);
    expect(card()).toHaveTextContent('New');
    old.answer(json(200, { ...floor, alerts: [alertOf({ tableName: 'Old' })] }));
    await settle();
    expect(card()).not.toHaveTextContent('Old');
    floor = { ...floor, onDuty: false };
    tell('waiter_estimate_changed');
    await wait(250);
    expect(card()).toBeNull();
    expect(listeners.size).toBe(0);
  });

  it('keeps urgent alerts, announces a revision once and shows an overdue estimate without claiming the food is ready', async () => {
    await open();
    await tap('Turn sound on');
    await tap('Turn spoken alerts on');
    floor = { ...floor, estimates: [estimate(75)] };
    await poll();
    expect(card()).toHaveTextContent('Bill asked for');
    expect(card()).toHaveTextContent('Ticket 3 · Estimated ready');
    expect(chimes()).toBe(2);
    expect(spoken).toEqual(['Spoken alerts are on.', 'The kitchen has updated a ready time.']);
    await poll();
    expect(chimes()).toBe(2);
    floor = { ...floor, estimates: [estimate(20)] };
    await poll();
    expect(chimes()).toBe(3);
    await poll();
    expect(card()).toHaveTextContent('Ticket 3 · Estimate passed');
    expect(card()).not.toHaveTextContent('Food is ready');
    expect(chimes()).toBe(3);
    floor = { ...floor, estimates: [], alerts: [alertOf({ kind: 'READY' })] };
    await poll();
    expect(card()).toHaveTextContent('Food is ready');
    expect(card()).not.toHaveTextContent('Ticket 3');
  });

  it('ignores unassigned, off-duty, repeated or unreadable estimates without losing other alerts', () => {
    const row = estimate(300);
    const answer = { ...floor, estimates: [row, row, null, { ...row, ticketId: 'bad', readyBy: 'invalid' }] };
    expect(readAttention(answer).alerts.map((a) => a.kind)).toEqual(['BILL', 'ESTIMATE']);
    expect(readAttention({ ...answer, alerts: [alertOf({ mine: false })] }).alerts).toEqual([alertOf({ mine: false })]);
    expect(readAttention({ ...answer, onDuty: false }).alerts).toEqual([]);
    expect(readAttention({ ...answer, alerts: [] }).alerts[0]).toMatchObject({ kind: 'ESTIMATE', mine: true });
  });
});
