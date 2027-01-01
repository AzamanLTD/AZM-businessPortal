import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StudioCanvas from '@/components/storefront/layouts/StudioCanvas';
import LayoutEditor from '@/components/storefront/layouts/LayoutEditor';
import { studioBranch, studioDraft } from '@/lib/studioDraft';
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

const single = [{ id: 'private-id', label: '  Osu East  ', address: 'private-address', phoneNumber: 'private-number' }];
function splitPage(category, flags = {}, content = {}) {
  const { products, business } = draft();
  return <LayoutEditor category={category} business={business}
    value={newPresentation(category === 'RETAIL' ? 'catalogue' : 'counter')}
    components={{ ...newComponents(category), header: 'split' }}
    source={{ state: '', fitPending: false, ...flags,
      content: { complete: true, products, sections: [], stations: single, ...content } }} />;
}

async function activate(page) {
  vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => preview })));
  const view = render(page);
  fireEvent.click(screen.getByText('Try app preview'));
  const frame = await screen.findByTitle('Flutter storefront preview');
  return { view, frame, ...channel(frame) };
}

function channel(frame) {
  const post = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {});
  const source = frame.contentWindow;
  const session = frame.dataset.session;
  const send = (type, fields = {}) => fireEvent(window, new MessageEvent('message', {
    source, origin: window.location.origin,
    data: JSON.stringify({ session, canvas: 'azaman-studio-preview-v1', type: 'azaman.studio.' + type, ...fields }),
  }));
  return { post, send };
}

describe('local Flutter storefront window', () => {
  it('keeps the same phone detail centred when zooming or resetting without resending the draft', async () => {
    const { send, post, view } = await activate(editor());
    send('ready');
    send('painted', { revision: 1 });
    const box = screen.getByRole('region', { name: 'Storefront preview window' });
    Object.defineProperties(box, { clientWidth: { value: 320 }, clientHeight: { value: 400 } });
    box.scrollLeft = 40;
    box.scrollTop = 300;
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect([box.scrollLeft, box.scrollTop]).toEqual([90, 425]);
    fireEvent.click(screen.getByLabelText('Reset zoom'));
    expect([box.scrollLeft, box.scrollTop]).toEqual([40, 300]);
    fireEvent.click(screen.getByLabelText('Zoom out'));
    expect([box.scrollLeft, box.scrollTop]).toEqual([0, 175]);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect([box.scrollLeft, box.scrollTop]).toEqual([35, 300]);
    expect(post).toHaveBeenCalledOnce();
    view.rerender(editor('New heading'));
    expect(screen.getByLabelText('Zoom in')).toBeDisabled();
    send('painted', { revision: 2 });
    expect(screen.getByLabelText('Zoom in')).toBeEnabled();
  });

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
      source={{ content: { products, complete: true, sections: [] }, fitPending: false, state: '' }} />;
    const view = render(page);
    expect(screen.queryByText('Try app preview')).toBeNull();
    vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
    view.rerender(<LayoutEditor {...page.props} />);
    expect(screen.getByText('Try app preview')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Compare with'), { target: { value: 'dishbook' } });
    expect(screen.queryByText('Try app preview')).toBeNull();
  });

  it.each(['RETAIL', 'FOOD_BEVERAGE'])('sends only the single public branch name and clears a stale %s frame', async category => {
    const { view, frame, post, send } = await activate(splitPage(category));
    send('ready', { branchLabel: true });
    expect(post).toHaveBeenCalledOnce();
    const [first, origin] = post.mock.calls[0];
    expect(origin).toBe(window.location.origin);
    expect(first).not.toContain('private');
    expect(JSON.parse(first)).toMatchObject({ branchLabel: 'Osu East', category, revision: 1 });
    send('painted', { revision: 1 });
    expect(frame).toBeVisible();
    view.rerender(splitPage(category, {}, { stations: [{ ...single[0], phoneNumber: 'private-changed' }] }));
    expect(post).toHaveBeenCalledOnce();
    view.rerender(splitPage(category, {}, { stations: [...single, { label: 'Accra' }] }));
    expect(JSON.parse(post.mock.calls[1][0])).not.toHaveProperty('branchLabel');
    expect(frame).not.toBeVisible();
    send('painted', { revision: 1 });
    send('rejected', { revision: 1 });
    expect(frame).not.toBeVisible();
    send('painted', { revision: 2 });
    expect(frame).toBeVisible();
    view.rerender(splitPage(category, { fitPending: true }));
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
    expect(screen.queryByText('Try app preview')).toBeNull();
    send('ready', { branchLabel: true });
    expect(post).toHaveBeenCalledTimes(2);
    view.rerender(splitPage(category));
    expect(screen.getByText('Try app preview')).toBeVisible();
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
  });

  it('sends nothing to an older marked build that lacks branch labels', async () => {
    const { post, send } = await activate(splitPage('FOOD_BEVERAGE'));
    send('ready');
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
    expect(screen.getByText(/App preview unavailable/)).toBeVisible();
    expect(screen.getByText('Osu East')).toBeVisible();
  });

  it('still uses a compatible marked build when the store has no public branches', async () => {
    const { post, frame, send } = await activate(splitPage('RETAIL', {}, { stations: [] }));
    send('ready');
    expect(post).toHaveBeenCalledOnce();
    expect(JSON.parse(post.mock.calls[0][0])).not.toHaveProperty('branchLabel');
    send('painted', { revision: 1 });
    expect(frame).toBeVisible();
  });

  it('requires an advertised capability for a branch and rejects it after a renderer downgrade', async () => {
    const { post, frame, send } = await activate(splitPage('RETAIL'));
    send('ready', { branchLabel: true });
    send('painted', { revision: 1 });
    expect(frame).toBeVisible();
    send('ready', { branchLabel: 'true' });
    expect(post).toHaveBeenCalledOnce();
    expect(screen.queryByTitle('Flutter storefront preview')).toBeNull();
    expect(screen.getByText(/App preview unavailable/)).toBeVisible();
    expect(screen.getByText('Osu East')).toBeVisible();
  });

  it('keeps the editor while locations, section fit, or the full catalogue are unavailable', () => {
    vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
    const view = render(splitPage('RETAIL'));
    expect(screen.getByText('Try app preview')).toBeVisible();
    for (const [flags, content] of [
      [{ branchError: true }], [{ fitPending: true }], [{ fitPending: undefined }],
      [{}, { complete: false }], [{}, { complete: undefined }], [{}, { stations: undefined }], [{}, { sections: undefined }],
      ...[null, 2, ' ', 'A\nB', 'A\u0000B', 'A\u0085B', 'A\u2028B', 'a'.repeat(121)].map(label =>
        [{}, { stations: [{ label }] }]),
    ]) {
      view.rerender(splitPage('RETAIL', flags, content));
      expect(screen.queryByText('Try app preview')).toBeNull();
      expect(screen.getByText('Your storefront')).toBeVisible();
    }
  });

  it('rejects malformed branch drafts and never transmits locations for another header', () => {
    const source = draft();
    source.components.header = 'split';
    expect(studioBranch('split', [])).toBeUndefined();
    expect(studioBranch('split', [{ label: 'a'.repeat(120) }])).toHaveLength(120);
    for (const branchLabel of [null, {}, ['Osu'], 'x'.repeat(121), 'x\u0001y']) {
      expect(() => studioDraft({ ...source, branchLabel })).toThrow('Unsupported branch label');
    }
    source.components.header = 'compact';
    expect(studioDraft({ ...source, branchLabel: 'private', stations: single })).not.toHaveProperty('branchLabel');
  });

  it.each([
    ['HOSPITALITY', 'tower', { rooms: [{ id: 'r', roomNumber: '101', floor: 1, roomType: 'STANDARD' }] }],
    ['LOGISTICS', 'departures', { trips: [{ id: 't', origin: 'Accra', destination: 'Tamale',
      departureAt: new Date(Date.now() + 86400000).toISOString(), status: 'SCHEDULED' }] }],
    ['FUEL', 'services', { stations: [{ id: 's', label: 'Osu', city: 'Accra' }] }],
  ])('keeps %s in the regular editor when the local flag is enabled', (category, template, content) => {
    vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
    render(<LayoutEditor category={category} business={draft().business} value={newPresentation(template)}
      source={{ content: { ...content, complete: true, sections: [] }, fitPending: false, state: '' }} />);
    expect(screen.getByLabelText('Compare with')).toBeVisible();
    expect(screen.queryByText('Try app preview')).toBeNull();
    expect(() => studioDraft({ ...draft(), category })).toThrow('Unsupported catalogue');
  });

  it.each(['RETAIL', 'FOOD_BEVERAGE'])('keeps the %s editor visible and retries a rejected preview in one tap', async category => {
    const { frame, send, post } = await activate(splitPage(category));
    expect(screen.getByText('Osu East')).toBeVisible();
    expect(frame).not.toBeVisible();
    send('ready', { branchLabel: true });
    send('rejected', { revision: 1 });
    expect(screen.getByText('Osu East')).toBeVisible();
    expect(frame).not.toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry app preview' });
    expect(retry).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(retry);
    const fresh = await screen.findByTitle('Flutter storefront preview');
    const next = channel(fresh);
    expect(fresh.dataset.session).not.toBe(frame.dataset.session);
    send('ready', { branchLabel: true });
    send('painted', { revision: 1 });
    expect(fresh).not.toBeVisible();
    expect(post).toHaveBeenCalledOnce();
    expect(screen.getByText('Osu East')).toBeVisible();
    next.send('ready', { branchLabel: true });
    expect(next.post).toHaveBeenCalledOnce();
    next.send('painted', { revision: 1 });
    expect(fresh).toBeVisible();
    expect(screen.queryByText('Osu East')).toBeNull();
    fireEvent.click(screen.getByText('Use editor preview'));
    expect(fresh).not.toBeInTheDocument();
  });

  it.each(['RETAIL', 'FOOD_BEVERAGE'])('never sends an unsupported %s button shape over a painted draft', async category => {
    const source = { ...draft(), category };
    const page = () => <StudioCanvas draft={{ ...source }}>Original editor</StudioCanvas>;
    const { view, frame, send, post } = await activate(page());
    send('ready');
    send('painted', { revision: 1 });
    expect(frame).toBeVisible();
    source.sections.forms.corners = 'future-shape';
    view.rerender(page());
    expect(post).toHaveBeenCalledOnce();
    expect(frame).not.toBeInTheDocument();
    expect(screen.getByText('Original editor')).toBeVisible();
    expect(screen.getByText('Retry app preview')).toBeVisible();
  });

  for (const category of ['RETAIL', 'FOOD_BEVERAGE']) {
    it.each([
      ['section option', d => { d.sections.futureSetting = true; }],
      ['null section option', d => { d.sections.futureSetting = null; }],
      ['card', d => { d.sections.forms.card = { style: 'future' }; }],
      ['calories', d => { d.sections.calories = []; }],
      ['forms', d => { d.sections.forms = []; }],
      ['category art', d => { d.sections.categoryArt = false; }],
      ['selection', d => { d.presentation.selection = ['p', { id: 'q' }]; }],
      ['position', d => { d.sections.blocks[0].x = Infinity; }],
      ['header', d => { d.components.header = ['split']; }],
    ])(`${category} discards the previous painting for a malformed %s`, async (_, change) => {
      const source = { ...draft(), category };
      const page = () => <StudioCanvas draft={{ ...source }}>Original editor</StudioCanvas>;
      const { view, frame, send, post } = await activate(page());
      send('ready');
      send('painted', { revision: 1 });
      expect(frame).toBeVisible();
      change(source);
      view.rerender(page());
      expect(post).toHaveBeenCalledOnce();
      expect(frame).not.toBeInTheDocument();
      expect(screen.getByText('Original editor')).toBeVisible();
      expect(screen.getByText('Retry app preview')).toBeVisible();
    });
  }

  it.each(['RETAIL', 'FOOD_BEVERAGE'])('keeps the %s base section draft and its optional display fields', category => {
    const source = { ...draft(), category };
    source.sections = {
      version: 1, flow: 'rail', price: 'below', paper: null, accent: null,
      blocks: ['banner', 'categories', 'products'].map(kind => ({ kind, id: kind })),
    };
    const base = studioDraft(source).experience.sections;
    expect(base).toEqual(source.sections);
    const options = { iconFill: '#fffabc', calories: false, frame: 'square', forms: { corners: 'soft' }, categoryArt: [] };
    source.sections = { ...base, ...options, futureSetting: undefined };
    expect(studioDraft(source).experience.sections).toStrictEqual({ ...base, ...options });
  });

  it('retains explicit false and zero values without passing through private objects', () => {
    const source = draft();
    source.sections.calories = false;
    source.sections.forms.private = { data: 'private' };
    source.sections.blocks[0].x = 0;
    const { experience } = studioDraft(source);
    expect(experience.sections.calories).toBe(false);
    expect(experience.sections.blocks[0].x).toBe(0);
    expect(JSON.stringify(experience)).not.toContain('private');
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
      data: JSON.stringify({ type: 'azaman.studio.' + type, session, canvas: 'azaman-studio-preview-v1', ...options }), ...overrides,
    }));
    event('ready', {}, { source: window });
    event('ready', {}, { origin: 'https://example.org' });
    event('ready', { session: 'expired' });
    event('ready', { canvas: 'something else' });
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
