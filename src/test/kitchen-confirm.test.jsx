// What stands before the kitchen: a guest's own order waits for a yes or a no,
// a hold keeps new tickets back. Only the server's answer changes the page.
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import KitchenControls from '@/components/kitchen/KitchenControls';
import { WaitingSteps } from '@/components/kitchen/KitchenRail';
import { ToastHost } from '@/lib/toast';

const button = (name) => screen.getByRole('button', { name });

describe('a ticket that is not in the kitchen yet', () => {
  afterEach(cleanup);
  const waits = { id: 't1', ticketNumber: 7, status: 'PENDING' };

  it('yes sends it at once; no asks once more before the dish comes off the tab', () => {
    const act = { confirm: vi.fn(), decline: vi.fn() };
    render(<WaitingSteps ticket={waits} act={act} />);
    fireEvent.click(button('Send to kitchen, ticket 7'));
    expect(act.confirm).toHaveBeenCalledWith(waits);
    fireEvent.click(button('Say no to ticket 7'));
    expect(act.decline).not.toHaveBeenCalled();
    fireEvent.click(button('Back'));
    expect(act.decline).not.toHaveBeenCalled();
    fireEvent.click(button('Say no to ticket 7'));
    fireEvent.click(button('Take it off'));
    expect(act.decline).toHaveBeenCalledWith(waits);
  });

  it('somebody without the right sees no button, and a cooking ticket has none of these', () => {
    const { container, rerender } = render(<WaitingSteps ticket={waits} act={{}} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<WaitingSteps ticket={{ ...waits, status: 'HELD' }} act={{ confirm: vi.fn() }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<WaitingSteps ticket={{ ...waits, status: 'PREPARING' }} act={{ confirm: vi.fn(), decline: vi.fn(), release: vi.fn() }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('a held ticket can be let in', () => {
    const release = vi.fn();
    const held = { ...waits, status: 'HELD' };
    render(<WaitingSteps ticket={held} act={{ release }} />);
    fireEvent.click(button('Let it in'));
    expect(release).toHaveBeenCalledWith(held);
  });
});

describe('what rules the kitchen', () => {
  let settings; let sent; let refuse;
  beforeEach(() => {
    if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    settings = { kitchenRouting: 'CONFIRM', hold: { holdActive: false, holdSetByName: null }, queuedCount: 0, pendingCount: 0 };
    sent = []; refuse = false;
    vi.stubGlobal('fetch', vi.fn(async (input, init = {}) => {
      const path = String(input).replace(/^https?:\/\/[^/]+/, '').replace('/api/business-os/restaurant/kitchen/', '');
      const body = init.body ? JSON.parse(init.body) : null;
      let status = 200;
      if ((init.method || 'GET') !== 'GET') {
        sent.push([init.method, path, body, new Headers(init.headers).get('x-azaman-business')]);
        if (refuse) status = 403;
        else if (path === 'hold') settings = { ...settings, hold: { holdActive: body.on, holdSetByName: body.on ? 'Ama' : null } };
        else settings = { ...settings, ...body };
      }
      return new Response(JSON.stringify(status === 200 ? { success: true, settings } : { success: false, message: 'You may not do this.' }), { status, headers: { 'Content-Type': 'application/json' } });
    }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  const open = (props = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><KitchenControls businessId="biz-1" ask canHold canRoute onChanged={vi.fn()} {...props} /><ToastHost /></QueryClientProvider>);
    return screen.findByTestId('kitchen-controls');
  };

  it('holds, says who holds it and how many wait, and lets them in', async () => {
    const bar = await open();
    expect(bar).toHaveTextContent('The kitchen takes tickets');
    fireEvent.click(button('Hold'));
    await waitFor(() => expect(screen.getByTestId('kitchen-controls')).toHaveTextContent('The kitchen is on hold'));
    expect(screen.getByTestId('kitchen-controls')).toHaveTextContent('held by Ama');
    expect(sent[0]).toEqual(['POST', 'hold', { on: true }, 'biz-1']);
    fireEvent.click(button('Open the kitchen'));
    await waitFor(() => expect(sent[1]).toEqual(['POST', 'hold', { on: false, releaseQueued: true }, 'biz-1']));
  });

  it('a guest’s own order goes straight in once that is chosen', async () => {
    const bar = await open();
    fireEvent.click(within(bar).getByText('Straight to the kitchen'));
    await waitFor(() => expect(sent).toEqual([['PUT', 'settings', { kitchenRouting: 'AUTO' }, 'biz-1']]));
  });

  it('a refusal changes nothing on the page', async () => {
    refuse = true;
    await open();
    fireEvent.click(button('Hold'));
    await screen.findByText(/The kitchen was not changed/);
    expect(screen.getByTestId('kitchen-controls')).toHaveTextContent('The kitchen takes tickets');
  });

  it('somebody who may change nothing sees it only while the kitchen is on hold', async () => {
    settings = { ...settings, hold: { holdActive: true, holdSetByName: 'Ama' }, queuedCount: 2 };
    const bar = await open({ canHold: false, canRoute: false });
    expect(bar).toHaveTextContent('2 tickets waiting');
    expect(within(bar).queryByRole('button')).toBeNull();
  });
});
