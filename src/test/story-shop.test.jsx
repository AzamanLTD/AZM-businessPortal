// Selling from a story in the portal: the real Campaigns page and a product card,
// with only `fetch` replaced by a stand-in that answers as AZM-backend
// routes/storyRoutes.js does.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { CediRateProvider } from '@/lib/CediRate';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { offerNotice, storySteps, untilWords } from '@/lib/storiesApi';
import { toast } from '@/lib/toast';
import Marketing from '@/pages/Marketing';
import ProductCard from '@/components/commerce/ProductCard';
import { homeStandIn } from '../../e2e/standin/home';
import { growthStandIn } from '../../e2e/standin/growth';
import { serve } from '../../e2e/standin/serve';

vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));

const product = (id, over = {}) => ({ id, name: `Item ${id}`, imageUrls: [`https://cdn.example/${id}.jpg`], priceGhs: '45.50', soldOut: false, ...over });
let world;
let posted;

function mount({ category = 'RETAIL', as = 'owner', rights, at = '/marketing', admin = false } = {}) {
  invalidatePermissionCache();
  const q = new URLSearchParams();
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  const home = homeStandIn(q);
  const route = (verb, pattern, answer) => ({ verb, pattern, answer });
  serve([
    { verb: 'GET', full: true, pattern: /^\/api\/stories\/selling(\?businessProfileId=(.+))?$/, answer: (m) => {
      if (!world.takes) return { status: 404, body: { message: 'Not found' } };
      if (m[1] && world.today === 'fails') return { status: 500, body: { message: 'x' } };
      return { status: 200, body: { success: true, maxItems: 5, ...(m[1] ? { today: world.today } : {}) } };
    } },
    { verb: 'GET', full: true, pattern: /^\/api\/business\/BIZ-1\/products\?(.*)$/, answer: (m) => {
      if (world.shelfFails) return { status: 500, body: { message: 'x' } };
      const second = new URLSearchParams(m[1]).get('cursor') === 'next';
      return { status: 200, body: { success: true, products: second ? world.products.slice(3) : world.products.slice(0, 3), hasMore: !second && world.products.length > 3, nextCursor: second ? null : 'next' } };
    } },
    route('GET', /^\/api\/marketplace\/business\/[^/]+\/stories$/, () => ({ status: 200, body: { success: true, stories: world.stories } })),
    route('POST', /^\/api\/stories$/, (_m, body) => { posted.push(body); return world.answer(); }),
    route('PUT', /^\/api\/stories\/(\d+)\/schedule$/, (m, body) => {
      world.change = body;
      const event = world.stories.find(s => String(s.id) === m[1]);
      world.stories = world.stories.filter(s => s !== event);
      return { status: 200, body: { success: true, storyId: m[1], cancelled: body.cancel, eventStartsAt: event.eventStartsAt, eventEndsAt: event.eventEndsAt } };
    }),
    route('DELETE', /^\/api\/stories\/(\d+)$/, (m) => { world.stories = world.stories.filter((s) => String(s.id) !== m[1]); return { status: 200, body: { success: true, alreadyGone: false } }; }),
    ...home.routes, ...growthStandIn(q, home.who).routes,
  ]);
  const auth = {
    user: home.user, bizProfile: { ...home.bizProfile, bizId: 'BIZ-1', category },
    isAdmin: admin, isAdminView: admin, isOwner: home.isOwner, selectedBusinessId: null, adminBusinesses: [], selectBusiness: () => {},
    refreshProfile: vi.fn(), isAuthenticated: true, authed: true, loading: false, logout: () => {},
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <CediRateProvider rate={12.5}><MemoryRouter initialEntries={[at]}><Marketing /></MemoryRouter></CediRateProvider>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return auth;
}
const openTab = async () => fireEvent.click(await screen.findByRole('tab', { name: 'Stories' }));
const postButton = () => screen.getByRole('button', { name: 'Post the story' });

beforeEach(() => {
  if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  URL.createObjectURL = vi.fn(() => 'blob:story'); URL.revokeObjectURL = vi.fn();
  posted = [];
  world = {
    takes: true, today: null, shelfFails: false, stories: [], products: ['mug', 'cap', 'bag', 'pen', 'hat', 'tie'].map((id) => product(id)),
    answer: () => ({ status: 201, body: { success: true, story: { id: 9, offers: [] } } }),
  };
  vi.clearAllMocks();
});
afterEach(() => { cleanup(); });

describe('posting', () => {
  it('posts the chosen products with one of their own pictures', async () => {
    const auth = mount();
    await openTab();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Item mug/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Item cap/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Use picture 2' }));
    fireEvent.change(screen.getByLabelText('A few words'), { target: { value: ' New in ' } });
    fireEvent.click(postButton());
    await waitFor(() => expect(toast.go).toHaveBeenCalledWith('Story posted for the next 24 hours'));
    expect(posted).toEqual([{
      linkedBizId: auth.bizProfile.id, offers: [{ kind: 'PRODUCT', id: 'mug' }, { kind: 'PRODUCT', id: 'cap' }],
      picture: 'https://cdn.example/cap.jpg', caption: 'New in',
    }]);
    expect(screen.getByLabelText('A few words').value).toBe('');
  });

  it('allows five from the whole shelf and no sixth', async () => {
    mount();
    await openTab();
    for (const id of ['mug', 'cap', 'bag', 'pen', 'hat']) fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(`Item ${id}`) }));
    expect(screen.getByRole('checkbox', { name: /Item tie/ }).disabled).toBe(true);
    expect(postButton().disabled).toBe(false);
  });

  it('sends a photo of its own as a form, without its name on this device', async () => {
    mount();
    await openTab();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Item mug/ }));
    fireEvent.change(screen.getByLabelText('Photo or video for the story'), { target: { files: [new File(['x'], 'private name.png', { type: 'image/png' })] } });
    fireEvent.click(postButton());
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(JSON.parse(posted[0].get('offers'))).toEqual([{ kind: 'PRODUCT', id: 'mug' }]);
    expect(posted[0].get('file').name).toBe('story');
  });

  it('needs a photo when nothing chosen has a picture', async () => {
    world.products = [product('mug', { imageUrls: [] })];
    mount();
    await openTab();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Item mug/ }));
    expect(screen.getByText(/has no picture/)).toBeTruthy();
    expect(postButton().disabled).toBe(true);
  });

  it.each([
    ['a refusal is said in the server\'s words', () => ({ status: 409, body: { success: false, code: 'OFFER_NOT_AVAILABLE', message: 'Something you chose is no longer offered by this business. Choose again.' } }), /no longer offered/],
    ['a fault is not called refused', () => ({ status: 500, body: { success: false, message: 'x' } }), /could not be confirmed/],
    ['an answer without a story is not called posted', () => ({ status: 201, body: { success: true } }), /could not be confirmed/],
  ])('%s, and the work stays', async (_what, answer, words) => {
    world.answer = answer;
    mount();
    await openTab();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Item mug/ }));
    fireEvent.change(screen.getByLabelText('A few words'), { target: { value: 'New in' } });
    fireEvent.click(postButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(words);
    expect(screen.getByLabelText('A few words').value).toBe('New in');
    expect(toast.go).not.toHaveBeenCalled();
  });

  const preview = () => within(screen.getByTestId('story-preview'));
  const choose = async (id) => fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(`Item ${id}`) }));
  const addFile = (name, type) => fireEvent.change(screen.getByLabelText('Photo or video for the story'), { target: { files: [new File(['x'], name, { type })] } });

  it.each([
    ['marketing.publish', false],
    ['marketing.publish,hotel.events.admit', true],
  ])('shows Stay scheduling separately from the door scanner with %s', async (rights, admit) => {
    mount({ category: 'HOSPITALITY', as: 'staff', rights });
    await openTab();
    expect(await screen.findByRole('button', { name: 'Upcoming events' })).toBeTruthy();
    expect(Boolean(screen.queryByRole('button', { name: 'Check-in & attendance' }))).toBe(admit);
  });

  it('posts a hotel event photo without a room and keeps caption and preview in sync', async () => {
    const auth = mount({ category: 'HOSPITALITY' });
    await openTab();
    const mark = await screen.findByLabelText('Show in Stay Events');
    expect(screen.getByRole('button', { name: 'Check-in & attendance' })).toBeTruthy();
    const words = screen.getByLabelText('A few words');
    expect(screen.getByText(/Keep #event/).textContent).toContain('24 hours');
    fireEvent.change(words, { target: { value: 'Jazz #events' } });
    expect(mark.checked).toBe(false);
    fireEvent.click(mark);
    expect(words.value).toBe('Jazz #events #event');
    expect(postButton().disabled).toBe(true);
    addFile('a.png', 'image/png');
    expect(preview().getByText('Jazz #events #event')).toBeTruthy();
    fireEvent.click(mark);
    expect(words.value).toBe('Jazz #events');
    expect(postButton().disabled).toBe(true);
    fireEvent.change(words, { target: { value: 'Live jazz #EVENT Friday' } });
    expect(mark.checked).toBe(true);
    fireEvent.click(postButton());
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].get('linkedBizId')).toBe(auth.bizProfile.id);
    expect(posted[0].has('offers')).toBe(false);
    expect(posted[0].get('caption')).toBe('Live jazz #EVENT Friday');
    expect(posted[0].has('eventStartsAt')).toBe(false);
    await waitFor(() => expect(mark.checked).toBe(false));
  });

  const time = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 16);
  const setTime = (field, value) => fireEvent.change(screen.getByLabelText(field + ' (Ghana time)'), { target: { value } });
  const prepare = async () => {
    mount({ category: 'HOSPITALITY' });
    await openTab();
    fireEvent.click(await screen.findByLabelText('Show in Stay Events'));
    fireEvent.click(screen.getByLabelText('List until the event ends'));
    addFile('night.jpg', 'image/jpeg');
    return screen.getByRole('button', { name: 'List event' });
  };

  it('publishes Ghana times only with server confirmation and removes an event after confirmation', async () => {
    const button = await prepare();
    const start = time(3), end = time(4);
    const dates = { eventStartsAt: start + ':00.000Z', eventEndsAt: end + ':00.000Z' };
    world.answer = () => {
      const event = { ...dates, expiresAt: dates.eventEndsAt, id: 14, caption: 'Show #event', offers: [] };
      world.stories = [event];
      return { status: 201, body: { success: true, story: event } };
    };
    setTime('Starts', start);
    setTime('Ends', end);
    fireEvent.change(screen.getByLabelText('A few words'), { target: { value: 'Show #event' } });
    fireEvent.click(button);
    const row = within(await screen.findByTestId('story-14'));
    expect(posted[0].get('eventStartsAt')).toBe(dates.eventStartsAt);
    expect(posted[0].get('eventEndsAt')).toBe(dates.eventEndsAt);
    expect(posted[0].has('offers')).toBe(false);
    expect(row.getByText(/Ghana time/)).toBeTruthy();
    expect(toast.go).toHaveBeenCalledWith(expect.stringMatching(/Event listed until/));
    const cancel = row.getByRole('button', { name: /Cancel event listing/ });
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(cancel);
    expect(world.stories).toHaveLength(1);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByTestId('story-14')).toBeNull());
    expect(world.change).toEqual({ businessProfileId: 'biz-1', expectedStartsAt: dates.eventStartsAt, expectedEndsAt: dates.eventEndsAt, cancel: true });
    expect(toast.go).toHaveBeenCalledWith('Event listing removed');
  });

  it('validates the RSVP limit and keeps the draft when venue details are missing from the answer', async () => {
    const button = await prepare();
    const start = time(2), end = time(3);
    setTime('Starts', start);
    setTime('Ends', end);
    const limit = screen.getByLabelText('RSVP limit (optional)');
    for (const value of ['-1', '0', '1.2', '1e3', '100001']) {
      fireEvent.change(limit, { target: { value } });
      expect(button.disabled).toBe(true);
    }
    fireEvent.change(limit, { target: { value: '75' } });
    fireEvent.change(screen.getByLabelText('Venue or meeting point (optional)'), { target: { value: '  Rooftop, Accra  ' } });
    world.answer = () => ({ status: 201, body: { success: true, story: {
      id: 81, eventStartsAt: start + ':00.000Z', eventEndsAt: end + ':00.000Z',
    } } });
    fireEvent.click(button);
    expect(await screen.findByText(/Check the venue and RSVP/)).toBeTruthy();
    expect(posted[0].get('eventLocation')).toBe('Rooftop, Accra');
    expect(posted[0].get('eventCapacity')).toBe('75');
    expect(limit.value).toBe('75');
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('rejects past, inverted, distant and untagged dates without silently posting a short story', async () => {
    const button = await prepare();
    for (const [start, end] of [[-1, 1], [3, 2], [3, 366]]) {
      setTime('Starts', time(start));
      setTime('Ends', time(end));
      expect(button.disabled).toBe(true);
    }
    setTime('Ends', time(4));
    expect(button.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('A few words'), { target: { value: 'Jazz' } });
    expect(button.disabled).toBe(true);
    expect(posted).toHaveLength(0);
  });

  it('keeps a draft when only an ordinary story comes back', async () => {
    const button = await prepare();
    const start = time(3);
    setTime('Starts', start);
    setTime('Ends', time(4));
    fireEvent.click(button);
    expect(await screen.findByText(/event times were not confirmed/)).toBeTruthy();
    expect(screen.getByLabelText('Starts (Ghana time)').value).toBe(start);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('does not truncate the caption to add an event tag', async () => {
    mount({ category: 'HOSPITALITY' });
    await openTab();
    const mark = await screen.findByLabelText('Show in Stay Events');
    const words = screen.getByLabelText('A few words');
    fireEvent.change(words, { target: { value: 'x'.repeat(494) } });
    fireEvent.click(mark);
    expect(screen.getByText(/Shorten the caption/)).toBeTruthy();
    expect(mark.checked).toBe(false);
    expect(words.value).toHaveLength(494);
    fireEvent.change(words, { target: { value: 'x'.repeat(493) } });
    fireEvent.click(mark);
    expect(words.value).toHaveLength(500);
  });

  it('keeps Stay Events out of retail stories', async () => {
    mount();
    await openTab();
    await screen.findByLabelText('A few words');
    expect(screen.queryByLabelText('Show in Stay Events')).toBeNull();
  });

  it('shows the product in one box with its name and price, the words under it, and no button', async () => {
    world.products = [product('mug', { description: '\nThrown   by hand\nHolds 300 ml', stockLeft: 3 })];
    mount();
    await openTab();
    expect(screen.queryByTestId('story-preview')).toBeNull();
    await choose('mug');
    expect(preview().getByRole('img', { name: 'Item mug' }).getAttribute('src')).toBe('https://cdn.example/mug.jpg');
    const box = () => within(screen.getByTestId('story-box'));
    expect(box().getByText('Item mug')).toBeTruthy();
    expect(box().getByText('GH₵ 45.50')).toBeTruthy();
    expect(preview().queryByText('Thrown by hand')).toBeNull();
    expect(preview().getByText('3 left')).toBeTruthy();
    expect(screen.getByTestId('story-preview').textContent).not.toMatch(/Buy/);
    fireEvent.change(screen.getByLabelText('A few words'), { target: { value: 'Back in the shop today' } });
    expect(preview().getByText('Back in the shop today')).toBeTruthy();
    expect(box().queryByText('Back in the shop today')).toBeNull();
    expect(box().getByText('Item mug')).toBeTruthy();
  });

  it('says nothing of the stock unless the server says it is few', async () => {
    world.products = [product('mug', { stockState: 'IN_STOCK', stockLeft: null })];
    mount();
    await openTab();
    await choose('mug');
    expect(screen.getByTestId('story-preview').textContent).not.toMatch(/left|stock/);
  });

  it('an ordinary photo has no box: the two are never taken for each other', async () => {
    mount();
    await openTab();
    await choose('mug');
    expect(screen.getByTestId('story-box')).toBeTruthy();
    await choose('mug');
    addFile('a.png', 'image/png');
    expect(screen.getByTestId('story-preview')).toBeTruthy();
    expect(screen.queryByTestId('story-box')).toBeNull();
  });

  it('goes through several products one after the other', async () => {
    mount();
    await openTab();
    await choose('mug');
    expect(preview().queryByRole('button')).toBeNull();
    await choose('cap');
    fireEvent.click(preview().getByRole('button', { name: 'Next product' }));
    expect(preview().getByRole('img', { name: 'Item cap' })).toBeTruthy();
    expect(screen.getByText(/Product 2 of 2/)).toBeTruthy();
    expect(preview().queryByRole('button', { name: 'Next product' })).toBeNull();
    fireEvent.click(preview().getByRole('button', { name: 'Product before' }));
    expect(preview().getByRole('img', { name: 'Item mug' })).toBeTruthy();
  });

  it('leads with a photo or a video of its own', async () => {
    world.products = [product('mug', { imageUrls: [], soldOut: true })];
    mount();
    await openTab();
    await choose('mug');
    addFile('a.png', 'image/png');
    expect(preview().getByRole('img', { name: 'Item mug' }).getAttribute('src')).toBe('blob:story');
    expect(preview().getByText('Sold out')).toBeTruthy();
    addFile('a.mp4', 'video/mp4');
    expect(preview().getByLabelText('Item mug').tagName).toBe('VIDEO');
  });

  describe('the day has room for only so many', () => {
    const soon = () => new Date(Date.now() + 5 * 3_600_000).toISOString();
    const day = (left, over = {}) => ({ limit: 5, used: 5 - left, left, opensAt: soon(), ...over });

    it('says how many are left, and asks again after posting', async () => {
      world.today = day(2);
      world.answer = () => { world.today = day(1); return { status: 201, body: { success: true, story: { id: 9, offers: [] }, today: day(1) } }; };
      mount();
      await openTab();
      expect((await screen.findByTestId('stories-left')).textContent).toBe('2 of 5 left today');
      await choose('mug');
      fireEvent.click(postButton());
      await waitFor(() => expect(screen.getByTestId('stories-left').textContent).toBe('1 of 5 left today'));
    });

    it.each([['the server does not say', null], ['it cannot be read', 'fails'], ['it makes no sense', { limit: 5 }]])('says nothing when %s, and posting still works', async (_what, today) => {
      world.today = today;
      mount();
      await openTab();
      await choose('mug');
      expect(screen.queryByText(/left today/)).toBeNull();
      fireEvent.click(postButton());
      await waitFor(() => expect(posted).toHaveLength(1));
    });

    it('says when the next can go up, and still posts an ordinary story', async () => {
      world.today = day(0);
      const auth = mount();
      await openTab();
      expect((await screen.findByTestId('stories-used-up')).textContent).toMatch(/today’s 5 stories with products.*after midnight, in about 5 hours/);
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(postButton().disabled).toBe(true);
      addFile('a.png', 'image/png');
      fireEvent.change(screen.getByLabelText('A few words'), { target: { value: 'We are open' } });
      expect(preview().getByRole('img', { name: 'Your story' }).style.objectFit).toBe('contain'); // whole on black, as the app shows a photo
      expect(preview().getByText('We are open')).toBeTruthy();
      fireEvent.click(postButton());
      await waitFor(() => expect(posted).toHaveLength(1));
      expect([posted[0].get('linkedBizId'), posted[0].has('offers'), posted[0].get('caption')]).toEqual([auth.bizProfile.id, false, 'We are open']);
    });

    it('another phone took the last place: the server refuses, its words are shown and the choice is kept', async () => {
      world.today = day(1);
      world.answer = () => { world.today = day(0); return { status: 409, body: { success: false, code: 'STORY_LIMIT_REACHED', message: '5 stories with products are allowed in one day.', today: day(0) } }; };
      mount();
      await openTab();
      await choose('mug');
      fireEvent.click(postButton());
      expect((await screen.findByRole('alert')).textContent).toMatch(/5 stories with products are allowed/);
      expect(await screen.findByTestId('stories-used-up')).toBeTruthy();
      expect(toast.go).not.toHaveBeenCalled();
    });
  });

  it('offers to add a product after the shelf', async () => {
    mount();
    await openTab();
    const last = await screen.findByRole('checkbox', { name: /Item tie/ });
    const add = screen.getByRole('link', { name: /add a product/ });
    expect(add.getAttribute('href')).toBe('/products');
    expect(last.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens with the product it was asked for', async () => {
    mount({ at: '/marketing?sell=pen' });
    expect((await screen.findByRole('checkbox', { name: /Item pen/ })).checked).toBe(true);
  });

  it('does not show a shelf that failed as empty', async () => {
    world.shelfFails = true;
    mount();
    await openTab();
    expect(await screen.findByTestId('shelf-failed')).toBeTruthy();
    expect(screen.queryByText(/nothing on your public shelf/)).toBeNull();
  });
});

describe('up now', () => {
  const story = (over = {}) => ({
    id: 5, userId: 1, mediaUrl: 'https://cdn.example/mug.jpg', caption: 'New in', expiresAt: '2099-01-01T00:00:00.000Z',
    offers: [{ kind: 'PRODUCT', id: 'mug', name: 'Mug', priceGhs: '52.00', state: 'READY' }, { kind: 'PRODUCT', id: 'cap', name: 'Cap', priceGhs: null, state: 'SOLD_OUT' }], ...over,
  });

  it('shows today\'s price and what has run out, and deletes', async () => {
    world.stories = [story()];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mount();
    await openTab();
    const row = within(await screen.findByTestId('story-5'));
    expect(row.getByText('GH₵ 52.00')).toBeTruthy();
    expect(row.getByText('Sold out')).toBeTruthy();
    expect(row.getByText('—')).toBeTruthy();
    fireEvent.click(row.getByRole('button', { name: /Delete the story/ }));
    await waitFor(() => expect(screen.queryByTestId('story-5')).toBeNull());
    expect(toast.go).toHaveBeenCalledWith('Story deleted');
  });

  it('says when what it sells is unknown, and offers staff only their own to delete', async () => {
    world.stories = [story({ offers: null, userId: -1 }), story({ id: 6, caption: 'Mine' })];
    const auth = mount({ as: 'staff', rights: 'marketing.publish' });
    world.stories[1].userId = auth.user.id;
    await openTab();
    const others = within(await screen.findByTestId('story-5'));
    expect(others.getByText('What it sells could not be loaded.')).toBeTruthy();
    expect(others.queryByRole('button')).toBeNull();
    expect(within(screen.getByTestId('story-6')).getByRole('button', { name: /Delete/ })).toBeTruthy();
  });
});

describe('who is offered it', () => {
  const tabs = async () => { await screen.findByRole('tab', { name: 'Ads' }); await waitFor(() => expect(window.__harnessRequests.length).toBeGreaterThan(0)); return screen.queryByRole('tab', { name: 'Stories' }); };

  it('nobody on a server that would drop the items', async () => {
    world.takes = false;
    mount();
    await waitFor(() => expect(window.__harnessRequests).toContain('404 GET /api/stories/selling'));
    expect(await tabs()).toBeNull();
  });
  it('not staff without marketing.publish, nor an admin looking in', async () => {
    mount({ as: 'staff', rights: 'marketing.view' });
    expect(await tabs()).toBeNull();
    cleanup();
    mount({ admin: true });
    expect(await tabs()).toBeNull();
  });
});

describe('a product card', () => {
  const card = (props) => render(<ProductCard product={product('mug')} soldOut={false} canEdit onEdit={() => {}} onDuplicate={() => {}} onDeactivate={() => {}} onMark={() => {}} {...props} />);
  it('offers the story only where it can be sold', () => {
    const onSell = vi.fn();
    card({ onSell });
    fireEvent.click(screen.getByRole('button', { name: 'More for Item mug' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sell from a story' }));
    expect(onSell).toHaveBeenCalledWith(expect.objectContaining({ id: 'mug' }));
    cleanup();
    card({});
    fireEvent.click(screen.getByRole('button', { name: 'More for Item mug' }));
    expect(screen.queryByRole('menuitem', { name: /from a story/ })).toBeNull();
    cleanup();
    card({ onSell, product: product('mug', { isActive: false }) });
    fireEvent.click(screen.getByRole('button', { name: 'More for Item mug' }));
    expect(screen.queryByRole('menuitem', { name: /from a story/ })).toBeNull();
  });
  it('says when Azaman hid it, and offers no way to put it back or sell it', () => {
    card({ onSell: vi.fn(), canMark: true, product: product('mug', { isActive: false, hiddenAt: '2026-12-26T09:00:00.000Z' }) });
    expect(screen.getByText('Hidden by Azaman')).toBeTruthy();
    expect(screen.queryByText('Off the menu')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Edit Item mug']);
  });
});

it('leads with the picture the shop chose, then the others in order', () => {
  const [mug, cap, bag] = ['mug', 'cap', 'bag'].map((id) => ({ id, pictures: [`${id}1`, `${id}2`] }));
  const seen = (...args) => storySteps(...args).map(({ item, url }) => [item?.id, url]);
  expect(seen([mug, cap, bag], 'cap2')).toEqual([['cap', 'cap2'], ['mug', 'mug1'], ['bag', 'bag1']]);
  expect(seen([mug, cap], 'cap2', 'mine')).toEqual([['mug', 'mine'], ['cap', 'cap1']]);
  expect(seen([{ id: 'bare', pictures: [] }], null)).toEqual([['bare', null]]);
  expect(seen([], null, 'mine')).toEqual([[undefined, 'mine']]);
});

it.each([[20, 'in less than an hour'], [65, 'in about 1 hour'], [300, 'in about 5 hours']])('%i minutes is said as "%s"', (minutes, words) => {
  expect(untilWords(new Date(minutes * 60_000).toISOString(), 0)).toBe(words);
});

it('names every state the server sends, and promises nothing for one it does not know', () => {
  expect(offerNotice('READY')).toBeNull();
  expect(['SOLD_OUT', 'NO_PRICE', 'CLOSED', 'PAUSED', 'LATER'].map(offerNotice)).toEqual(['Sold out', 'No cedi price', 'Closed now', 'Orders are paused', 'Not on sale']);
});
