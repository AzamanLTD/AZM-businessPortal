// Team chat (src/pages/TeamChat.jsx): private messages between colleagues,
// against routes/businessOSTeamChatRoutes.js. Nothing mocks the portal's own
// API client: each request goes all the way down to fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';

import AdminContractGate from '@/components/AdminContractGate';
import { AuthContext } from '@/lib/AuthContext';
import { PaneActiveContext } from '@/lib/paneActive';
import { homeStandIn } from '../../e2e/standin/home.js';
import { peopleStandIn } from '../../e2e/standin/people.js';
import { serve } from '../../e2e/standin/serve.js';
import { TopNav } from '@/components/desk/Bars';
import { useTeamUnread } from '@/hooks/useTeamUnread';
import { resolveNav } from '@/lib/nav';
import TeamChat from '@/pages/TeamChat';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AMA = { id: 'emp-ama', name: 'Ama Serwaa', username: 'ama.s', azamanId: 'AZM-123456789', avatarUrl: 'https://img.example/ama.jpg', role: 'Cashier', onDuty: true, lastMessageAt: '2026-12-20T09:00:00.000Z' };
const OWNER = { id: 'owner', name: 'Yaw Darko', username: 'yaw', azamanId: null, avatarUrl: null, role: 'Owner', onDuty: false, lastMessageAt: null };
const msg = (id, text, mine = false) => ({ id, text, mine, createdAt: '2026-12-20T09:00:00.000Z' });

let sent;
let answers; // what each route answers next; a function gets the request
let client;

const refusal = (status, code, message) => ({ status, body: { success: false, code, message } });
const NOT_HERE = refusal(403, 'BUSINESS_NOT_ALLOWED', 'You do not work at this business.');
const GONE = refusal(404, 'TEAM_MEMBER_NOT_FOUND', 'That team member is not available.');

beforeEach(() => {
  sent = [];
  answers = {
    team: { status: 200, body: { success: true, canChat: true, members: [AMA, OWNER] } },
    thread: { status: 200, body: { success: true, messages: [msg('m1', 'Can you cover Friday?'), msg('m2', 'Yes', true)] } },
    send: (r) => ({ status: 200, body: { success: true, message: msg('m3', r.body.text, true) } }),
    read: { status: 200, body: { success: true, unreadCount: 0 } },
    unread: { status: 200, body: { success: true, canChat: true, unreadCount: 5, businesses: [{ businessId: 'biz-a', unreadCount: 2 }, { businessId: 'biz-b', unreadCount: 3 }] } },
  };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const r = {
      method: init.method || 'GET',
      path: String(url).replace(/^https?:\/\/[^/]+/, ''),
      business: new Headers(init.headers).get('x-azaman-business'),
      body: init.body ? JSON.parse(init.body) : undefined,
    };
    sent.push(r);
    const kind = r.path.endsWith('/read') ? 'read' : r.path.endsWith('/unread') ? 'unread' : r.method === 'POST' ? 'send' : r.path.endsWith('/messages') ? 'thread' : 'team';
    const answer = typeof answers[kind] === 'function' ? await answers[kind](r) : answers[kind];
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } });
  }));
});
afterEach(() => { cleanup(); client?.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const staff = { user: { id: 7, role: 'USER' }, bizProfile: { id: 'biz-a', userId: 1 }, isAdmin: false, isAdminView: false };

function tree(auth, active = true) {
  return (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <PaneActiveContext.Provider value={active}>
          <MemoryRouter initialEntries={['/team-chat']}><TeamChat /></MemoryRouter>
        </PaneActiveContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}
function open(auth = staff, active = true) {
  // The app's own defaults, which keep the previous answer on screen unless a page says otherwise.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000, placeholderData: keepPreviousData } } });
  return render(tree(auth, active));
}
const openAma = async () => {
  fireEvent.click(await screen.findByTestId('member-emp-ama'));
  await screen.findByText('Can you cover Friday?');
};
const box = () => screen.getByRole('textbox');
const write = (text) => fireEvent.change(box(), { target: { value: text } });
const pressSend = () => fireEvent.click(screen.getByRole('button', { name: 'Send' }));
const posts = () => sent.filter((r) => r.method === 'POST');
const cached = () => JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data));

describe('reading', () => {
  it('lists the team and opens a conversation, naming the business on every request', async () => {
    open();
    const row = await screen.findByTestId('member-emp-ama');
    expect(row).toHaveTextContent('Cashier');
    expect(row).toHaveTextContent('On duty');
    expect(screen.getByTestId('member-owner')).not.toHaveTextContent('On duty');
    expect(screen.getByTestId('member-owner')).toHaveTextContent('Off duty');
    await openAma();
    expect(screen.getByText('Yes').closest('[data-mine]')).toHaveAttribute('data-mine', 'true');
    expect(sent.map((r) => r.path)).toEqual(['/api/business-os/employees/team', '/api/business-os/employees/team/emp-ama/messages']);
    expect(sent.every((r) => r.business === 'biz-a')).toBe(true);
  });

  it('never shows one conversation under another person while theirs loads', async () => {
    open();
    await openAma();
    answers.thread = () => new Promise(() => {});
    fireEvent.click(screen.getByTestId('member-owner'));
    expect(screen.queryByText('Can you cover Friday?')).toBeNull();
    await waitFor(() => expect(sent.at(-1).path).toMatch(/team\/owner\/messages$/));
  });

  it('a failure and an unknown shape are failures, not an empty team', async () => {
    answers.team = { status: 200, body: { success: true, employee: null } }; // a server without the route
    open();
    expect(await screen.findByTestId('team-failed')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('Nobody to message yet')).toBeNull();
    answers.team = { status: 200, body: { success: true, canChat: true, members: [] } };
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Nobody to message yet')).toBeTruthy();
  });

  it('checks the open conversation again by itself, and a folded page asks for nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = open();
    await openAma();
    answers.thread = { status: 200, body: { success: true, messages: [msg('m1', 'Can you cover Friday?'), msg('m9', 'Thank you!')] } };
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(await screen.findByText('Thank you!')).toBeTruthy();

    view.rerender(tree(staff, false));
    const before = sent.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sent.length).toBe(before);
  });
});

describe('on duty', () => {
  const OFF = refusal(403, 'NOT_ON_DUTY', 'Clock in at this business to use team chat.');
  const KOFI = { id: 'emp-kofi', name: 'Kofi', username: 'kofi', azamanId: null, avatarUrl: null, role: 'Staff', onDuty: false, lastMessageAt: null };
  const teamIs = (canChat) => { answers.team = { status: 200, body: { success: true, canChat, members: [AMA, KOFI, OWNER] } }; };
  const checkAgain = () => fireEvent.click(screen.getByRole('button', { name: 'Check again' }));

  it('shows who a colleague is: their picture, username and Azaman ID', async () => {
    open();
    const row = await screen.findByTestId('member-emp-ama');
    expect(row).toHaveTextContent('Cashier · @ama.s');
    expect(within(row).getByRole('img')).toHaveAttribute('src', 'https://img.example/ama.jpg');
    await openAma();
    expect(screen.getByText('AZM-123456789')).toBeTruthy();
  });

  it('off duty: the team is shown, no conversation is asked for and nothing can be written', async () => {
    teamIs(false);
    open();
    fireEvent.click(await screen.findByTestId('member-emp-ama'));
    expect(screen.getByTestId('team-chat-off-duty')).toHaveTextContent('You are off duty');
    expect(screen.getByText('Messages open when you clock in')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(sent.some((r) => r.path.endsWith('/messages'))).toBe(false);

    teamIs(true);
    checkAgain();
    expect(await screen.findByText('Can you cover Friday?')).toBeTruthy();
    expect(screen.queryByTestId('team-chat-off-duty')).toBeNull();
  });

  it.each([
    ['reading', async () => { answers.thread = OFF; await act(async () => { await client.refetchQueries({ predicate: (q) => q.queryKey.includes('thread') }); }); }],
    ['the team list', async () => { await act(async () => { await client.refetchQueries({ predicate: (q) => q.queryKey.includes('members') }); }); }],
  ])('clocking out, learned from %s, takes the messages off the screen and out of the cache', async (_, learn) => {
    teamIs(true);
    open();
    await openAma();
    write('Half a thought');
    teamIs(false);
    await learn();
    expect(await screen.findByTestId('team-chat-off-duty')).toBeTruthy();
    expect(screen.queryByText('Can you cover Friday?')).toBeNull();
    expect(screen.getByTestId('member-emp-ama')).toBeTruthy();
    expect(screen.queryByTestId('team-chat-refused')).toBeNull();
    await waitFor(() => expect(cached()).not.toContain('Can you cover Friday'));
  });

  it('a send refused off duty keeps the words and their requestId for the next shift', async () => {
    teamIs(true);
    open();
    await openAma();
    answers.send = OFF;
    write('Running late');
    teamIs(false);
    pressSend();
    expect(await screen.findByTestId('team-chat-off-duty')).toBeTruthy();
    teamIs(true);
    checkAgain();
    await waitFor(() => expect(box()).toHaveValue('Running late'));
    answers.send = (r) => ({ status: 200, body: { success: true, message: msg('m3', r.body.text, true) } });
    pressSend();
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1].body).toEqual(posts()[0].body);
  });

  it('says a colleague who is off duty will see it later, and never says so of the owner', async () => {
    teamIs(true);
    open();
    fireEvent.click(await screen.findByTestId('member-emp-kofi'));
    expect(screen.getByText(/Kofi is off duty and will see this when they are back/)).toBeTruthy();
    expect(box()).toBeTruthy();
    fireEvent.click(screen.getByTestId('member-owner'));
    expect(screen.queryByText(/will see this when they are back/)).toBeNull();
  });
});

describe('sending', () => {
  it('sends trimmed text with a UUID, and shows it only once the server confirms it', async () => {
    let answer;
    answers.send = () => new Promise((resolve) => { answer = resolve; });
    open();
    await openAma();
    write('   ');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    write('  On my way  ');
    pressSend();
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toMatchObject({ business: 'biz-a', path: '/api/business-os/employees/team/emp-ama/messages', body: { text: 'On my way' } });
    expect(posts()[0].body.requestId).toMatch(UUID);
    expect(within(screen.getByRole('log')).queryByText('On my way')).toBeNull();
    expect(box()).toHaveValue('  On my way  ');

    answers.thread = { status: 200, body: { success: true, messages: [msg('m3', 'On my way', true)] } };
    await act(async () => { answer({ status: 200, body: { success: true, message: msg('m3', 'On my way', true) } }); });
    expect(await within(screen.getByRole('log')).findByText('On my way')).toBeTruthy();
    expect(box()).toHaveValue('');
  });

  it('a retry keeps the same requestId; the next message gets its own', async () => {
    answers.send = () => { throw new TypeError('Failed to fetch'); };
    open();
    await openAma();
    write('Running late');
    pressSend();
    expect(await screen.findByRole('alert')).toHaveTextContent('Not confirmed yet');
    expect(box()).toHaveValue('Running late');
    // An answer that is not a confirmation is not one either.
    answers.send = { status: 200, body: { success: true } };
    pressSend();
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not confirmed yet');
    answers.send = (r) => ({ status: 200, body: { success: true, message: msg(`x-${r.body.requestId}`, r.body.text, true) } });
    pressSend();
    await waitFor(() => expect(box()).toHaveValue(''));
    write('Running late');
    pressSend();
    await waitFor(() => expect(posts()).toHaveLength(4));
    const ids = posts().map((r) => r.body.requestId);
    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(ids[3]).not.toBe(ids[0]);
  });

  it('changed words are a new message with a new requestId, and a reused id is replaced', async () => {
    answers.send = { status: 500, body: { success: false, message: 'Team chat is unavailable right now.' } };
    open();
    await openAma();
    write('One');
    pressSend();
    await screen.findByRole('alert');
    answers.send = refusal(409, 'REQUEST_ID_REUSED', 'This requestId was already used for a different message. Nothing was sent.');
    write('Two');
    pressSend();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Nothing was sent'));
    pressSend();
    await waitFor(() => expect(posts()).toHaveLength(3));
    expect(new Set(posts().map((r) => r.body.requestId)).size).toBe(3);
  });

  it('a draft stays with the person it was written to', async () => {
    open();
    await openAma();
    write('For Ama only');
    fireEvent.click(screen.getByTestId('member-owner'));
    expect(box()).toHaveValue('');
    fireEvent.click(screen.getByTestId('member-emp-ama'));
    expect(box()).toHaveValue('For Ama only');
  });
});

describe('nothing private outlives its place', () => {
  it('another business starts empty: no conversation, no draft, nothing kept in the cache', async () => {
    const view = open();
    await openAma();
    write('Secret draft');
    answers.team = { status: 200, body: { success: true, canChat: true, members: [OWNER] } };
    view.rerender(tree({ ...staff, bizProfile: { id: 'biz-b', userId: 2 } }));
    expect(screen.queryByText('Can you cover Friday?')).toBeNull();
    expect(screen.queryByTestId('member-emp-ama')).toBeNull();
    fireEvent.click(await screen.findByTestId('member-owner'));
    expect(box()).toHaveValue('');
    expect(sent.at(-1).business).toBe('biz-b');
    await waitFor(() => expect(cached()).not.toContain('Ama Serwaa'));
  });

  it.each([
    ['reading', async () => { answers.thread = NOT_HERE; await act(async () => { await client.refetchQueries({ predicate: (q) => q.queryKey.includes('thread') }); }); }],
    ['sending', async () => { answers.send = NOT_HERE; write('Hello'); pressSend(); }],
  ])('a refusal while %s clears the team, the conversation and the draft', async (_, refuse) => {
    open();
    await openAma();
    write('Hello');
    await refuse();
    expect(await screen.findByTestId('team-chat-refused')).toBeTruthy();
    expect(screen.queryByText('Can you cover Friday?')).toBeNull();
    expect(screen.queryByText('Ama Serwaa')).toBeNull();
    await waitFor(() => expect(cached()).not.toMatch(/Can you cover Friday|Ama Serwaa/));

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    fireEvent.click(await screen.findByTestId('member-emp-ama'));
    expect(box()).toHaveValue('');
  });

  it('a colleague who can no longer be reached: their conversation goes, the team stays', async () => {
    open();
    await openAma();
    answers.send = GONE;
    write('Hello');
    pressSend();
    expect(await screen.findByText('This conversation is not available')).toBeTruthy();
    expect(screen.queryByText('Can you cover Friday?')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByTestId('member-owner')).toBeTruthy();
  });

  it('an admin looking in is refused before anything is asked', () => {
    const admin = { ...staff, isAdmin: true, isAdminView: true };
    open(admin);
    expect(screen.getByText('Team chat is not open to you')).toBeTruthy();
    cleanup();
    render(
      <AuthContext.Provider value={admin}>
        <MemoryRouter initialEntries={['/team-chat']}><AdminContractGate route="/team-chat"><p>inside</p></AdminContractGate></MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(screen.queryByText('inside')).toBeNull();
    expect(screen.getByText(/private to the people in them/)).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it('an admin working in a testing business writes in it as its owner', async () => {
    open({ ...staff, user: { id: 42, role: 'ADMIN' }, bizProfile: { id: 'biz-a', userId: 900, isTesting: true }, isAdmin: true, actsAsOwner: true });
    await openAma();
    write('Hello');
    pressSend();
    expect(await screen.findByText('Hello')).toBeTruthy();
    expect(posts().some((r) => r.path.endsWith('/team/emp-ama/messages') && r.body.text === 'Hello')).toBe(true);
  });
});

describe('unread messages', () => {
  const reads = () => sent.filter((r) => r.path.endsWith('/read'));
  const teamWith = (unreadCount, canChat = true) => { answers.team = { status: 200, body: { success: true, canChat, members: [{ ...AMA, unreadCount }, OWNER] } }; };
  const refetch = (part) => act(async () => { await client.refetchQueries({ predicate: (q) => q.queryKey.includes(part) }); });
  const windowIs = (state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };
  afterEach(() => { delete document.visibilityState; });

  it('are counted beside a colleague, and a conversation nobody opened is never said to be read', async () => {
    teamWith(3);
    open();
    expect(await screen.findByTestId('unread-emp-ama')).toHaveTextContent('3 unread');
    expect(screen.queryByTestId('unread-owner')).toBeNull();
    expect(reads()).toHaveLength(0);
  });

  it('opening the conversation names the newest incoming message once, and the figure goes only on the answer', async () => {
    teamWith(1);
    let answer;
    answers.read = () => new Promise((resolve) => { answer = resolve; });
    open();
    await openAma();
    await waitFor(() => expect(reads()).toHaveLength(1));
    // 'm2' is the person's own: it is not theirs to have read.
    expect(reads()[0]).toMatchObject({ method: 'POST', business: 'biz-a', path: '/api/business-os/employees/team/emp-ama/read', body: { messageId: 'm1' } });
    expect(screen.getByTestId('unread-emp-ama')).toBeTruthy();
    await act(async () => { answer({ status: 200, body: { success: true, unreadCount: 0 } }); });
    await waitFor(() => expect(screen.queryByTestId('unread-emp-ama')).toBeNull());
    await refetch('thread');
    expect(reads()).toHaveLength(1);
  });

  it('an answer that still counts some does not ask again until a newer message is shown', async () => {
    teamWith(2);
    answers.read = { status: 200, body: { success: true, unreadCount: 1 } };
    open();
    await openAma();
    await waitFor(() => expect(screen.getByTestId('unread-emp-ama')).toHaveTextContent('1 unread'));
    expect(reads()).toHaveLength(1);
    answers.thread = { status: 200, body: { success: true, messages: [msg('m1', 'Can you cover Friday?'), msg('m9', 'Thank you!')] } };
    await refetch('thread');
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(reads()[1].body).toEqual({ messageId: 'm9' });
  });

  it('a refused or unconfirmed one keeps the figure and is tried again after the next look at the team', async () => {
    teamWith(1);
    answers.read = { status: 200, body: { success: true } };
    open();
    await openAma();
    await waitFor(() => expect(reads()).toHaveLength(1));
    expect(screen.getByTestId('unread-emp-ama')).toBeTruthy();
    answers.read = { status: 200, body: { success: true, unreadCount: 0 } };
    await refetch('members');
    await waitFor(() => expect(reads()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByTestId('unread-emp-ama')).toBeNull());
  });

  it('keeps the reader in place until they jump to a new message', async () => {
    teamWith(0);
    open();
    await openAma();
    const log = screen.getByRole('log');
    expect(log.tabIndex).toBe(0);
    Object.defineProperties(log, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
    log.scrollTop = 120;
    fireEvent.scroll(log);
    answers.thread = { status: 200, body: { success: true, messages: [msg('m9', 'Can you help at the till?')] } };
    await refetch('thread');
    teamWith(1);
    await refetch('members');
    const jump = await screen.findByRole('button', { name: 'Jump to new messages' });
    expect(log.scrollTop).toBe(120);
    expect(reads()).toHaveLength(0);
    fireEvent.click(jump);
    await waitFor(() => expect(reads()).toHaveLength(1));
    expect(reads()[0].body.messageId).toBe('m9');
    expect(log.scrollTop).toBe(900);
    expect(document.activeElement).toBe(log);
    expect(jump.isConnected).toBe(false);
  });

  it('requires the incoming bubble to appear in the viewport even at the bottom', async () => {
    const callbacks = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback) { callbacks.push(callback); }
      observe() {}
      disconnect() {}
    });
    try {
      teamWith(1);
      open();
      await openAma();
      await waitFor(() => expect(callbacks.length).toBeGreaterThan(0));
      act(() => callbacks.at(-1)([{ isIntersecting: false, intersectionRatio: 0 }]));
      expect(reads()).toHaveLength(0);
      act(() => callbacks.at(-1)([{ isIntersecting: true, intersectionRatio: 1 }]));
      await waitFor(() => expect(reads()).toHaveLength(1));
      expect(reads()[0].body.messageId).toBe('m1');
    } finally { vi.unstubAllGlobals(); }
  });

  it('resumes following at the end and resets position when switching colleagues', async () => {
    open();
    await openAma();
    const log = screen.getByRole('log');
    Object.defineProperties(log, { scrollHeight: { value: 900 }, clientHeight: { value: 300 } });
    fireEvent.scroll(log);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();
    log.scrollTop = 599.5;
    fireEvent.scroll(log);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    log.scrollTop = 25;
    fireEvent.scroll(log);
    fireEvent.click(screen.getByTestId('member-owner'));
    expect(screen.getByRole('log')).not.toBe(log);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('a hidden window has read nothing until it is seen', async () => {
    teamWith(1);
    windowIs('hidden');
    open();
    await openAma();
    expect(reads()).toHaveLength(0);
    windowIs('visible');
    await waitFor(() => expect(reads()).toHaveLength(1));
  });

  it('off duty shows no figure and says nothing', async () => {
    teamWith(4, false);
    open();
    fireEvent.click(await screen.findByTestId('member-emp-ama'));
    expect(screen.queryByTestId('unread-emp-ama')).toBeNull();
    expect(reads()).toHaveLength(0);
  });

  it('clocking out, learned from the acknowledgement, closes the messages', async () => {
    teamWith(1);
    answers.read = refusal(403, 'NOT_ON_DUTY', 'Clock in at this business to use team chat.');
    open();
    await openAma();
    expect(await screen.findByTestId('team-chat-off-duty')).toBeTruthy();
    expect(screen.queryByText('Can you cover Friday?')).toBeNull();
  });
});

describe('the figure in the menu', () => {
  const Figure = (props) => <output>{String(useTeamUnread(props))}</output>;
  const show = (props = {}) => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, placeholderData: keepPreviousData } } });
    render(<QueryClientProvider client={client}><Figure businessId="biz-a" userId={7} {...props} /></QueryClientProvider>);
  };
  const figure = () => screen.getByRole('status').textContent;

  it('is the count for the business on screen, not of all of them', async () => {
    show();
    await waitFor(() => expect(figure()).toBe('2'));
  });

  it('goes when the person clocks out, and when it can no longer be checked', async () => {
    show();
    await waitFor(() => expect(figure()).toBe('2'));
    const ok = answers.unread;
    answers.unread = { status: 200, body: { success: true, canChat: false, unreadCount: null, businesses: [] } };
    await act(async () => { await client.refetchQueries(); });
    await waitFor(() => expect(figure()).toBe('undefined'));
    answers.unread = ok;
    await act(async () => { await client.refetchQueries(); });
    await waitFor(() => expect(figure()).toBe('2'));
    answers.unread = { status: 500, body: { success: false } };
    await act(async () => { await client.refetchQueries(); });
    await waitFor(() => expect(figure()).toBe('undefined'));
  });

  it('is not asked for when switched off, as for an admin looking in', async () => {
    show({ enabled: false });
    expect(figure()).toBe('undefined');
    expect(sent).toHaveLength(0);
  });

  it('stands beside Team chat in the top bar, in words for a screen reader', () => {
    const nav = (teamCount) => resolveNav({ businessType: 'GENERAL', hasPermission: () => false, isOwner: false, counts: { teamChat: teamCount } });
    const bar = (n) => (
      <MemoryRouter><TopNav category={nav(n).find((c) => c.id === 'home')} sectionId="today" pathname="/" /></MemoryRouter>
    );
    const view = render(bar(2));
    expect(screen.getByRole('link', { name: /Team chat\s*, 2 unread/ })).toBeTruthy();
    for (const none of [0, undefined]) {
      view.rerender(bar(none));
      expect(screen.getByRole('link', { name: 'Team chat' })).toBeTruthy();
    }
  });
});

it('the demo stand-in answers staff with no rights at all', async () => {
  const q = new URLSearchParams('as=staff&rights=');
  const home = homeStandIn(q);
  serve([...home.routes, ...peopleStandIn(q, home.who).routes]);
  vi.stubGlobal('fetch', window.fetch);
  open({ user: home.user, bizProfile: home.bizProfile, isAdmin: false, isAdminView: false });
  fireEvent.click(await screen.findByTestId('member-owner'));
  await screen.findByText('Can you open tomorrow?');
  write('See you then');
  pressSend();
  expect(await within(screen.getByRole('log')).findByText('See you then')).toBeTruthy();
});
