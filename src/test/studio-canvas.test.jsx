import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StudioCanvas from '@/components/storefront/layouts/StudioCanvas';
import LayoutEditor from '@/components/storefront/layouts/LayoutEditor';
import { studioDraft } from '@/lib/studioDraft';
import { newPresentation, productItems } from '@/lib/storefrontPresentation';
import { cornerProblem, newComponents } from '@/lib/storefrontComponents';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

function draft(heading = 'For you') {
  const products = [
    { id: 'p', name: 'Coffee', priceGhs: '24.00', costPrice: 'private',
      catalogSectionId: 'drinks', imageUrls: ['https://example.org/track', 'https://res.cloudinary.com/test/image/upload/v1/cup.webp'],
      variants: [{ name: 'Size', options: [{ name: 'Large', priceDeltaGhs: '3.00', internal: 'private' }] }] },
    { id: 'q', name: 'private', isActive: false },
  ];
  return {
    category: 'FOOD_BEVERAGE',
    business: { businessName: 'Market', email: 'private' },
    presentation: { ...newPresentation('counter'), heading, secret: 'private' },
    components: { ...newComponents('FOOD_BEVERAGE'), extra: 'private' },
    sections: { version: 1, flow: 'rail', price: 'below', paper: null, accent: '#123456',
      forms: { card: 'swipeStack', secret: 'private' },
      blocks: ['banner', 'categories', 'products'].map(kind => ({ id: kind, kind, extra: 'private' })) },
    products, items: productItems(products, [{ id: 'drinks', name: 'Drinks' }]),
  };
}

const editor = heading => <StudioCanvas draft={draft(heading)}>Editor preview</StudioCanvas>;

const marker = '<meta name="azaman-studio-canvas" content="1">';
const preview = '<head><base href="/studio-flutter/">' + marker +
  '</head><body><script src="flutter_bootstrap.js" async></script></body>';

function start(html = preview) {
  const load = vi.fn(async () => ({ ok: true, text: async () => html }));
  vi.stubGlobal('fetch', load);
  const view = render(editor());
  expect(load).not.toHaveBeenCalled();
  expect(screen.getByText('Editor preview')).toBeVisible();
  fireEvent.click(screen.getByText('Try app preview'));
  return view;
}

describe('local Flutter storefront window', () => {
  it('allows only the agreed corner choices through the draft bridge', () => {
    const source = draft();
    for (const value of ['classic', 'soft', 'square', 'round']) {
      source.sections.forms.corners = value;
      expect(studioDraft(source).experience.sections.forms.corners).toBe(value);
      expect(cornerProblem(source, source)).toBeNull();
    }
    for (const value of ['constructor', 'toString', 4, {}, null]) {
      source.sections.forms.corners = value;
      expect(() => studioDraft(source)).toThrow();
      expect(cornerProblem(source, source)).toMatch(/valid product/);
    }
  });
  it('only offers the opt-in window on a single, loaded catalogue', () => {
    const { category, products, presentation, business } = draft();
    const page = <LayoutEditor category={category} business={business} value={presentation}
      source={{ content: { products }, state: '' }} />;
    const view = render(page);
    expect(screen.queryByText('Try app preview')).toBeNull();
    vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
    view.rerender(<LayoutEditor {...page.props} />);
    expect(screen.getByText('Try app preview')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'dishbook' } });
    expect(screen.queryByText('Try app preview')).toBeNull();
  });

  it.each([
    ['HOSPITALITY', 'tower', { rooms: [{ id: 'r', roomNumber: '101', floor: 1, roomType: 'STANDARD' }] }],
    ['LOGISTICS', 'departures', { trips: [{ id: 't', origin: 'Accra', destination: 'Tamale',
      departureAt: new Date(Date.now() + 86400000).toISOString(), status: 'SCHEDULED' }] }],
    ['FUEL', 'services', { stations: [{ id: 's', label: 'Osu', city: 'Accra' }] }],
  ])('keeps %s in the regular editor when the local flag is enabled', (category, template, content) => {
    vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
    render(<LayoutEditor category={category} business={draft().business} value={newPresentation(template)}
      source={{ content, state: '' }} />);
    expect(screen.getByLabelText('Compare with')).toBeVisible();
    expect(screen.queryByText('Try app preview')).toBeNull();
    expect(() => studioDraft({ ...draft(), category })).toThrow('Unsupported catalogue');
  });

  it('returns to the editor if loading stalls', () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    render(editor());
    fireEvent.click(screen.getByText('Try app preview'));
    act(() => vi.advanceTimersByTime(20000));
    expect(screen.getByText('Editor preview')).toBeVisible();
  });

  it('passes only public display fields and supported customer items', () => {
    const data = studioDraft(draft());
    expect(JSON.stringify(data)).not.toContain('private');
    expect(data.products).toHaveLength(1);
    expect(data.products[0]).toMatchObject({
      name: 'Coffee', group: 'Drinks', priceGhs: '24.00',
      variants: [{ name: 'Size', options: [{ name: 'Large', priceDeltaGhs: '3.00' }] }],
      imageUrls: ['https://res.cloudinary.com/test/image/upload/v1/cup.webp'],
    });
    expect(data.experience.sections.forms).toEqual({ card: 'swipeStack' });
    expect(() => studioDraft({ ...draft(), category: 'FUEL' })).toThrow();
  });

  it('keeps the original preview if Vite replies with the portal page', async () => {
    start('<div id="root"></div>');
    expect(await screen.findByText('Editor preview')).toBeVisible();
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
  });

  it.each([
    ['the ordinary Flutter application', preview.replace(marker, '')],
    ['a marker in a comment', preview.replace(marker, '<!--' + marker + '-->')],
    ['a marker outside the head', preview.replace(marker, '').replace('<body>', '<body>' + marker)],
    ['a newer preview protocol', preview.replace('content="1"', 'content="2"')],
    ['multiple preview markers', preview.replace(marker, marker + marker)],
    ['the wrong base path', preview.replace('/studio-flutter/', '/')],
    ['a missing bootstrap', preview.replace('flutter_bootstrap.js', 'main.dart.js')],
  ])('does not mount a frame for %s', async (_, html) => {
    start(html);
    expect(await screen.findByText('Editor preview')).toBeVisible();
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('App preview unavailable');
  });

  it('requires a matching window, origin and session, then updates without rebuilding the frame', async () => {
    const view = start();
    const frame = await screen.findByTitle('Flutter storefront preview');
    const session = frame.src.split('#')[1];
    const post = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {});
    const event = (type, options, overrides) => fireEvent(window, new MessageEvent('message', {
      origin: window.location.origin, source: frame.contentWindow,
      data: JSON.stringify({ type: 'azaman.studio.' + type, session, ...options }), ...overrides,
    }));
    event('ready', {}, { source: window });
    event('ready', {}, { origin: 'https://example.org' });
    event('ready', { session: 'expired' });
    expect(post).not.toHaveBeenCalled();
    event('ready');
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0][1]).toBe(window.location.origin);
    expect(JSON.parse(post.mock.calls[0][0])).toMatchObject({ session, revision: 1, type: 'azaman.studio.render' });
    view.rerender(editor('Changed'));
    expect(JSON.parse(post.mock.calls[1][0])).toMatchObject({ revision: 2, experience: { presentation: { heading: 'Changed' } } });
    event('painted', { revision: 1 });
    expect(screen.queryByLabelText('Zoom in')).toBeNull();
    event('painted', { revision: 2 });
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(screen.getByLabelText('Reset zoom')).toHaveTextContent('125%');
    expect(screen.getByTitle('Flutter storefront preview')).toBe(frame);
    expect(post).toHaveBeenCalledTimes(2);
    event('rejected');
    expect(screen.getByText('Editor preview')).toBeVisible();
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
  });
});
