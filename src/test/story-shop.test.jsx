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
import { offerNotice } from '@/lib/storiesApi';
import { storyTones } from '@/lib/storyFrame';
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

function mount({ as = 'owner', rights, at = '/marketing', admin = false } = {}) {
  invalidatePermissionCache();
  const q = new URLSearchParams();
  if (as !== 'owner') q.set('as', as);
  if (rights !== undefined) q.set('rights', rights);
  const home = homeStandIn(q);
  const route = (verb, pattern, answer) => ({ verb, pattern, answer });
  serve([
    route('GET', /^\/api\/stories\/selling$/, () => (world.takes ? { status: 200, body: { success: true, maxItems: 5 } } : { status: 404, body: { message: 'Not found' } })),
    { verb: 'GET', full: true, pattern: /^\/api\/business\/BIZ-1\/products\?(.*)$/, answer: (m) => {
      if (world.shelfFails) return { status: 500, body: { message: 'x' } };
      const second = new URLSearchParams(m[1]).get('cursor') === 'next';
      return { status: 200, body: { success: true, products: second ? world.products.slice(3) : world.products.slice(0, 3), hasMore: !second && world.products.length > 3, nextCursor: second ? null : 'next' } };
    } },
    route('GET', /^\/api\/marketplace\/business\/[^/]+\/stories$/, () => ({ status: 200, body: { success: true, stories: world.stories } })),
    route('POST', /^\/api\/stories$/, (_m, body) => { posted.push(body); return world.answer(); }),
    route('DELETE', /^\/api\/stories\/(\d+)$/, (m) => { world.stories = world.stories.filter((s) => String(s.id) !== m[1]); return { status: 200, body: { success: true, alreadyGone: false } }; }),
    ...home.routes, ...growthStandIn(q, home.who).routes,
  ]);
  const auth = {
    user: home.user, bizProfile: { ...home.bizProfile, bizId: 'BIZ-1', category: 'RETAIL' },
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
    takes: true, shelfFails: false, stories: [], products: ['mug', 'cap', 'bag', 'pen', 'hat', 'tie'].map((id) => product(id)),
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

  it('shows the product in its frame, and which one when there are several', async () => {
    mount();
    await openTab();
    expect(screen.queryByTestId('story-frame')).toBeNull();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Item mug/ }));
    const frame = within(screen.getByTestId('story-frame'));
    expect(frame.getByText('Item mug')).toBeTruthy();
    expect(frame.getByText('GH₵ 45.50')).toBeTruthy();
    expect(frame.getByRole('img', { name: 'Item mug' }).getAttribute('src')).toBe('https://cdn.example/mug.jpg');
    fireEvent.click(screen.getByRole('checkbox', { name: /Item cap/ }));
    fireEvent.click(frame.getByRole('button', { name: 'Show Item cap' }));
    expect(frame.getByRole('img', { name: 'Item cap' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use picture 1' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('leads the frame with a photo of its own, and shows a video by itself', async () => {
    world.products = [product('mug', { imageUrls: [], soldOut: true })];
    mount();
    await openTab();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Item mug/ }));
    const input = screen.getByLabelText('Photo or video for the story');
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
    const frame = within(screen.getByTestId('story-frame'));
    expect(frame.getByRole('img', { name: 'Item mug' }).getAttribute('src')).toBe('blob:story');
    expect(frame.getByText('Sold out')).toBeTruthy();
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.mp4', { type: 'video/mp4' })] } });
    expect(screen.queryByTestId('story-frame')).toBeNull();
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
    fireEvent.click(screen.getByRole('button', { name: 'Sell Item mug from a story' }));
    expect(onSell).toHaveBeenCalledWith(expect.objectContaining({ id: 'mug' }));
    cleanup();
    card({});
    expect(screen.queryByRole('button', { name: /from a story/ })).toBeNull();
    cleanup();
    card({ onSell, product: product('mug', { isActive: false }) });
    expect(screen.queryByRole('button', { name: /from a story/ })).toBeNull();
  });
});

it('keeps the words on the frame readable on any shop colour', () => {
  const light = (hex) => { const [r, g, b] = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return r * 0.2126 + g * 0.7152 + b * 0.0722 + 0.05; };
  const contrast = (a, b) => Math.max(light(a), light(b)) / Math.min(light(a), light(b));
  for (const brandAccentColor of ['#14513F', '#FFFFFF', '#000000', '#FFE600', '#808080', null, 'red']) {
    const { shop, ink, ground } = storyTones({ brandAccentColor, category: 'RETAIL' });
    expect(contrast(shop, ink)).toBeGreaterThan(4.5);
    expect(contrast(ground, '#ffffff')).toBeGreaterThan(4.5);
    expect(contrast(shop, '#ffffff')).toBeGreaterThan(1.25);
  }
  expect(storyTones({ category: 'RETAIL' }).shop).toBe('#7B5CD6');
  expect(storyTones({}).shop).toBe('#4A4A4F');
});

it('names every state the server sends, and promises nothing for one it does not know', () => {
  expect(offerNotice('READY')).toBeNull();
  expect(['SOLD_OUT', 'NO_PRICE', 'CLOSED', 'PAUSED', 'LATER'].map(offerNotice)).toEqual(['Sold out', 'No cedi price', 'Closed now', 'Orders are paused', 'Not on sale']);
});
