import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DutyHandovers from '../components/DutyHandovers';

const { request, session } = vi.hoisted(() => ({ request: vi.fn(), session: {} }));
vi.mock('@/lib/apiCore', async original => ({ ...await original(), request }));
const events = vi.hoisted(() => new Map());
vi.mock('@/lib/socket', () => ({
  getSocket: () => ({ on: (key, cb) => events.set(key, cb), off: key => events.delete(key) }),
}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => session }));

const duty = '/api/business-os/duty-handovers';
const floor = '/api/dine-in/floor/handovers';
const peer = { id: 2, username: 'Esi' };
const empty = { success: true, offers: [], eligible: [], review: [] };
const jobs = {
  ROOM: { jobId: 'job-1', label: 'Room 1' },
  STOCK: { jobId: 'job-1', label: 'Count 3' },
  TABLE: { tabId: 't1' },
};

function list(kind, direction) {
  return {
    ...empty,
    offers: [{
      ...jobs[kind], id: 'offer-1', direction, peer,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    }],
  };
}

function panel(kind = 'ROOM', onChanged = vi.fn()) {
  return <DutyHandovers businessId={session.bizProfile.id} kind={kind}
    tableLabels={{ t1: 'T1' }} onChanged={onChanged} />;
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

const reads = () => request.mock.calls.filter(([, options]) => !options?.method || options.method === 'GET');
const writes = () => request.mock.calls.filter(([, options]) => options?.method === 'POST');
const button = name => screen.findByRole('button', { name });
const workplace = options => options.headers['x-azaman-business'];

beforeEach(() => {
  session.user = { id: 1 };
  session.bizProfile = { id: 'east' };
  request.mockReset().mockResolvedValue(empty);
});
afterEach(cleanup);

describe('worker handovers', () => {
  it.each(['ROOM', 'STOCK', 'TABLE'])('shows the next %s deadline first and submits the matching offer', async kind => {
    const later = list(kind, 'OUT').offers[0];
    later.expiresAt = '2099-05-03T23:59:00Z';
    const sooner = {
      ...later, id: 'urgent', label: 'Urgent task', direction: 'IN',
      [kind === 'TABLE' ? 'tabId' : 'jobId']: 'next',
      expiresAt: '2099-05-04T00:15:00+01:00',
    };
    request.mockResolvedValueOnce({ ...empty, offers: [later, sooner] })
      .mockResolvedValueOnce({ success: true, id: 'urgent', status: 'ACCEPTED' });
    render(panel(kind));
    const accept = await button('Accept');
    const times = screen.getAllByText(/Expires /);
    expect(times.map(node => node.dateTime)).toEqual([sooner.expiresAt, later.expiresAt]);
    expect(times[0]).toHaveTextContent(/3 May.*23:15.*GMT/);
    expect(times[1]).toHaveTextContent(/3 May.*23:59.*GMT/);
    fireEvent.click(accept);
    await screen.findByText('Handover accepted.');
    expect(writes()[0][0]).toBe((kind === 'TABLE' ? floor : duty) + '/urgent');
  });

  it.each(['online', 'connect'])('rechecks after a failed read on %s without repeating an uncertain decision', async signal => {
    const changed = vi.fn();
    request.mockResolvedValueOnce(list('ROOM', 'IN'))
      .mockRejectedValueOnce(new Error('connection lost during acceptance'))
      .mockRejectedValueOnce(new Error('offline'));
    const view = render(panel('ROOM', changed));
    fireEvent.click(await button('Accept'));
    await screen.findByText(/Could not check handovers/);
    expect(screen.queryByText(/Room 1/)).toBeNull();
    await act(async () => {
      if (signal === 'connect') events.get('connect')?.();
      else window.dispatchEvent(new Event('online'));
    });
    expect(reads().map(([, options]) => workplace(options))).toEqual(['east', 'east', 'east']);
    expect(writes()).toHaveLength(1);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Handover accepted.')).toBeNull();
    view.unmount();
    window.dispatchEvent(new Event('online'));
    expect(reads()).toHaveLength(3);
  });

  it('coalesces browser and socket recovery after starting offline', async () => {
    request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(list('STOCK', 'IN'));
    render(panel('STOCK'));
    await screen.findByText(/Could not check handovers/);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      events.get('connect')?.();
    });
    await button('Accept');
    expect(reads()).toHaveLength(2);
    expect(writes()).toHaveLength(0);
  });

  it.each([
    ['ROOM', 'Offer a room task', 'Room 1'],
    ['STOCK', 'Offer a stock count', 'Count 3'],
    ['TABLE', 'Offer a table', 'T1'],
  ])('offers a %s assignment to a server-listed colleague without an optimistic handoff', async (kind, label, name) => {
    const pending = deferred();
    const changed = vi.fn();
    request.mockResolvedValueOnce({ ...empty, eligible: [{ ...jobs[kind], peers: [peer] }] })
      .mockReturnValueOnce(pending.promise);
    render(panel(kind, changed));
    fireEvent.click(await button(label));
    expect(reads()[0][0]).toBe(kind === 'TABLE' ? floor : duty + '?kind=' + kind);
    expect(workplace(reads()[0][1])).toBe('east');
    const send = await button('Offer ' + name + ' to Esi');
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [[path, options]] = writes();
    expect(path).toBe(kind === 'TABLE' ? floor : duty);
    expect(workplace(options)).toBe('east');
    expect(JSON.parse(options.body)).toEqual(kind === 'TABLE'
      ? { tabId: 't1', toUserId: 2 }
      : { kind, jobId: 'job-1', toUserId: 2 });
    expect(changed).not.toHaveBeenCalled();
    expect(reads()).toHaveLength(1);
    await act(async () => pending.resolve({ success: true, id: 'offer-1', status: 'PENDING' }));
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(writes()).toHaveLength(1);
  });

  it.each([
    ['ROOM', 'IN', 'Accept', 'ACCEPT', 'ACCEPTED'],
    ['STOCK', 'IN', 'Decline', 'DECLINE', 'DECLINED'],
    ['STOCK', 'OUT', 'Cancel request', 'CANCEL', 'CANCELLED'],
    ['TABLE', 'IN', 'Accept', 'ACCEPT', 'ACCEPTED'],
  ])('sends only the permitted %s %s decision %s', async (kind, direction, label, decision, status) => {
    const changed = vi.fn();
    request.mockResolvedValueOnce(list(kind, direction))
      .mockResolvedValueOnce({ success: true, id: 'offer-1', status });
    render(panel(kind, changed));
    const action = await button(label);
    const forbidden = direction === 'IN' ? ['Cancel request'] : ['Accept', 'Decline'];
    for (const name of forbidden) expect(screen.queryByRole('button', { name })).toBeNull();
    fireEvent.click(action);
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(writes()).toHaveLength(1);
    const [[path, options]] = writes();
    expect(path).toBe((kind === 'TABLE' ? floor : duty) + '/offer-1');
    expect(workplace(options)).toBe('east');
    expect(JSON.parse(options.body)).toEqual(kind === 'TABLE' ? { decision } : { kind, decision });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it.each([
    { success: false, id: 'offer-1', status: 'ACCEPTED' },
    { success: true, id: 'another', status: 'ACCEPTED' },
    { success: true, id: 'offer-1', status: 'DECLINED' },
  ])('cannot confirm an unrelated or refused answer %#', async reply => {
    const changed = vi.fn();
    request.mockResolvedValueOnce(list('ROOM', 'IN')).mockResolvedValueOnce(reply);
    render(panel('ROOM', changed));
    fireEvent.click(await button('Accept'));
    expect(await screen.findByText(/Handover not confirmed/)).toBeInTheDocument();
    expect(writes()).toHaveLength(1);
    expect(changed).not.toHaveBeenCalled();
    expect(screen.queryByText('Handover accepted.')).toBeNull();
  });

  it.each([403, 404, 503])('hides the worker actions after an unavailable read (%i)', async statusCode => {
    request.mockResolvedValueOnce(list('STOCK', 'IN'))
      .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { statusCode }));
    render(panel('STOCK'));
    await button('Accept');
    fireEvent.click(await button('Refresh handovers'));
    await waitFor(() => expect(reads()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Refresh handovers' })).toBeNull());
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      events.get('connect')?.();
    });
    expect(reads()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByText(/Count 3/)).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('does not forward a previous workplace decision to the current worker', async () => {
    const pending = deferred();
    const changed = vi.fn();
    request.mockResolvedValueOnce(list('ROOM', 'IN'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(list('ROOM', 'OUT'));
    const view = render(panel('ROOM', changed));
    fireEvent.click(await button('Accept'));
    await waitFor(() => expect(writes()).toHaveLength(1));
    session.bizProfile = { id: 'west' };
    view.rerender(panel('ROOM', changed));
    await button('Cancel request');
    await act(async () => pending.resolve({ success: true, id: 'offer-1', status: 'ACCEPTED' }));
    expect(changed).not.toHaveBeenCalled();
    expect(reads().map(([, options]) => workplace(options))).toEqual(['east', 'west']);
    expect(screen.queryByText('Handover accepted.')).toBeNull();
  });

  it('ignores a late offer list from a previous workplace', async () => {
    const stale = deferred();
    request.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(list('ROOM', 'OUT'));
    const view = render(panel());
    await waitFor(() => expect(reads()).toHaveLength(1));
    session.bizProfile = { id: 'west' };
    view.rerender(panel());
    await button('Cancel request');
    await act(async () => stale.resolve(list('ROOM', 'IN')));
    expect(reads().map(([, options]) => workplace(options))).toEqual(['east', 'west']);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });
});

describe('handover visibility', () => {
  it.each([
    ['ROOM', 'SUPERVISOR', 'DECLINED', 'Declined'],
    ['STOCK', 'MANAGER', 'EXPIRED', 'Expired'],
    ['STOCK', 'SUPERVISOR', 'SHIFT_UNAVAILABLE', 'Shift ended or eligibility changed'],
    ['TABLE', 'MANAGER', 'SHIFT_UNAVAILABLE', 'Shift ended or eligibility changed'],
  ])('shows a scoped %s review to a %s for %s without granting actions', async (kind, role, reason, label) => {
    session.user.role = role;
    request.mockResolvedValueOnce({ ...empty, review: [{ ...jobs[kind], reason, peer }] });
    render(panel(kind));
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText('Review cover for ' + (jobs[kind].label || 'T1') + '.')).toBeInTheDocument();
    expect(workplace(reads()[0][1])).toBe('east');
    expect(screen.queryByText(/Esi|No handovers waiting/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Accept|Decline|Offer/ })).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('keeps older and unfamiliar reviews useful without echoing unrecognised details', async () => {
    request.mockResolvedValueOnce({ ...empty, review: [
      { ...jobs.ROOM }, { jobId: 'job-2', label: 'Room 2', reason: 'private note' },
    ] });
    render(panel());
    expect(await screen.findByText('Review cover for Room 1.')).toBeInTheDocument();
    expect(screen.getByText('Review cover for Room 2.')).toBeInTheDocument();
    expect(screen.queryByText(/private note|No handovers waiting/)).toBeNull();
  });

  it('never reports a clear queue when review details are incomplete', async () => {
    request.mockResolvedValueOnce({ ...empty, review: [{ jobId: 'job-1', reason: 'EXPIRED' }] });
    render(panel());
    expect(await screen.findByText(/Some cover details are unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/No handovers waiting/)).toBeNull();
  });

  it('a mismatched workplace, admin view or missing worker never fetches duties', () => {
    const view = render(<DutyHandovers businessId="west" kind="ROOM" />);
    session.isAdminView = true;
    try {
      view.rerender(panel('ROOM'));
      session.isAdminView = false;
      session.user = null;
      view.rerender(panel('STOCK'));
      expect(request).not.toHaveBeenCalled();
      expect(screen.queryByText('Handovers')).toBeNull();
    } finally {
      delete session.isAdminView;
    }
  });

  it('expired offers and self-assignment do not provide actions, but review remains visible', async () => {
    const stale = list('STOCK', 'IN');
    stale.offers[0].expiresAt = '2001-01-01T00:00:00.000Z';
    stale.eligible = [{ ...jobs.STOCK, peers: [{ id: 1, username: 'Self' }] }];
    stale.review = [jobs.STOCK];
    request.mockResolvedValueOnce(stale);
    render(panel('STOCK'));
    expect(await screen.findByText('Review cover for Count 3.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Offer a stock count' })).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('an unidentified floor tab never offers an ambiguous handover', async () => {
    request.mockResolvedValueOnce(list('TABLE', 'IN'));
    render(<DutyHandovers businessId="east" kind="TABLE" tableLabels={{}} />);
    expect(await screen.findByText('No handovers waiting.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(writes()).toHaveLength(0);
  });
});

it('an offer that expires between rendering and tapping triggers a read, never an acceptance', async () => {
  const offer = list('TABLE', 'IN');
  offer.offers[0].label = 'Terrace 2';
  request.mockResolvedValueOnce(offer);
  render(<DutyHandovers businessId="east" kind="TABLE" tableLabels={{}} />);
  expect(await screen.findByText('Esi offered you Terrace 2')).toBeInTheDocument();
  const current = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(offer.offers[0].expiresAt));
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
  } finally {
    current.mockRestore();
  }
  expect(await screen.findByText('No handovers waiting.')).toBeInTheDocument();
  expect(reads()).toHaveLength(2);
  expect(writes()).toHaveLength(0);
});

it.each(['ROOM', 'TABLE', 'STOCK'])('refreshes only the selected %s workplace and cleans up on exit', async kind => {
  const view = render(panel(kind));
  const event = kind === 'TABLE' ? 'floor_tab_updated' : 'duty_handover_changed';
  await waitFor(() => expect(events.has(event)).toBe(true));
  await act(async () => {
    events.get(event)({ businessProfileId: 'west', kind });
    if (kind !== 'TABLE') events.get(event)({ businessProfileId: 'east', kind: 'OTHER' });
  });
  expect(reads()).toHaveLength(1);
  await act(async () => events.get(event)({ businessProfileId: 'east', kind }));
  await act(async () => events.get('connect')());
  expect(reads()).toHaveLength(3);
  expect(writes()).toHaveLength(0);
  view.unmount();
  expect(events.size).toBe(0);
});

it('reloads the original assignment when a teammate resolves an offer without guessing the outcome', async () => {
  const refreshBoard = vi.fn();
  request.mockResolvedValueOnce(list('ROOM', 'OUT'));
  render(panel('ROOM', refreshBoard));
  await button('Cancel request');
  expect(refreshBoard).not.toHaveBeenCalled();
  await act(async () => events.get('duty_handover_changed')({ businessProfileId: 'east', kind: 'ROOM' }));
  expect(refreshBoard).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/handover accepted/i)).toBeNull();
  expect(writes()).toHaveLength(0);
});
