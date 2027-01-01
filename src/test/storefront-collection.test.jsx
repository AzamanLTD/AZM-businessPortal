// A product collection: its settings, its preview and the rules both share
// with the app. The catalogue is the business's own; only `fetch` is replaced.
import '@testing-library/jest-dom';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LazyMotion, domAnimation } from 'motion/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import TileConfigPanel from '@/components/storefront/TileConfigPanel';
import StorefrontPhonePreview from '@/components/storefront/StorefrontPhonePreview';
import { patchLegacyTile } from '@/lib/storefrontStudioModel';
import { contrast } from '@/lib/look/color';
import { MAX_PICKS, PALETTES, appCatalogue, cardStyleOf, collectionPrice, collectionProducts, paletteOf, pickNote, picksOf } from '@/lib/storefrontCollection';

const item = (id, name, over = {}) => ({ id, name, priceGhs: '85.00', imageUrls: [], isActive: true, isAvailable: true, stockQty: null, outOfStockDisplay: 'SHOW_SOLD_OUT', catalogSectionId: 's1', ...over });
const ITEMS = [
  item('tee', 'Everyday cotton tee'),
  item('bag', 'Raffia bag', { priceGhs: null }),
  item('cap', 'Canvas cap', { stockQty: 0 }),
  item('hid', 'Hidden scarf', { stockQty: 0, outOfStockDisplay: 'HIDE' }),
  item('off', 'Old season shirt', { isActive: false }),
];
const WIDGET = { widgetType: 'product_grid', displayName: 'Product Grid', configSchema: { properties: { title: { type: 'string' }, maxItems: { type: 'integer', minimum: 1, maximum: 12, default: 6 }, columns: { type: 'integer', enum: [2, 3], default: 2 }, showPrice: { type: 'boolean', default: true } } } };
const START = { id: 'tile_grid', widgetType: 'product_grid', position: { row: 0, col: 0, rowSpan: 3, colSpan: 4 }, props: { title: 'Featured Products', maxItems: 6, columns: 2, showPrice: true } };

let answer;
let asked;
let latest;
beforeEach(() => {
  answer = () => [200, { success: true, products: ITEMS, hasMore: false, nextCursor: null }];
  asked = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    asked.push({ url: String(url), business: new Headers(init.headers).get('x-azaman-business') });
    const [status, body] = answer(String(url));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// The panel and the preview side by side over one section, as the editor has them.
function Both({ start = START, business = { id: 'biz-1', businessName: 'Sunday Goods' } }) {
  const [tile, setTile] = useState(start);
  latest = tile;
  return (
    <LazyMotion features={domAnimation}>
      <TileConfigPanel tile={tile} widget={WIDGET} businessId={business.id} onRemove={() => {}} onUpdate={(props) => { setTile((t) => patchLegacyTile(t, { props })); return true; }} />
      <StorefrontPhonePreview draft={{ layoutJson: { tiles: [tile] } }} business={business} theme={{ name: 'Classic', tokenSet: { accent: '#224466' } }} />
    </LazyMotion>
  );
}
const preview = () => screen.getByTestId('collection-preview');
const cards = () => within(preview()).getAllByTestId('collection-card');
const ready = () => screen.findByRole('button', { name: 'Recommend Everyday cotton tee' });

describe('collection settings', () => {
  it('saves the heading, colours, layout and picks in the section, and the preview follows', async () => {
    render(<Both />);
    await ready();
    fireEvent.change(screen.getByLabelText('Collection heading'), { target: { value: 'The weekend edit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clay' }));
    fireEvent.click(screen.getByRole('button', { name: 'Feature' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recommend Raffia bag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recommend Everyday cotton tee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move Everyday cotton tee up' }));

    expect(latest.props).toEqual({ title: 'The weekend edit', maxItems: 6, columns: 2, showPrice: true, palette: 'clay', cardStyle: 'feature', productIds: ['tee', 'bag'] });
    expect(within(preview()).getByText('The weekend edit')).toBeInTheDocument();
    expect(preview()).toHaveAttribute('data-palette', 'clay');
    expect(cards().map((c) => c.dataset.shape)).toEqual(['feature', 'tile']);
    expect(cards()[0]).toHaveTextContent('Everyday cotton teeGH₵ 85.00');
    expect(cards()[1]).toHaveTextContent('Raffia bagPrice unavailable');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Raffia bag from picks' }));
    expect(latest.props.productIds).toEqual(['tee']);
  });

  it('reads the catalogue of the business on screen', async () => {
    render(<Both />);
    await ready();
    expect(asked.length).toBeGreaterThan(0);
    for (const call of asked) expect(call).toEqual({ url: expect.stringContaining('/api/business/products?'), business: 'biz-1' });
  });

  it('offers only settings that change something', async () => {
    render(<Both />);
    await ready();
    expect(screen.getByLabelText('Columns')).toBeInTheDocument();
    expect(screen.getByLabelText('Max items')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(screen.queryByLabelText('Columns')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Recommend Raffia bag' }));
    expect(screen.queryByLabelText('Max items')).toBeNull();
    expect(screen.getByLabelText('Show price')).toBeInTheDocument();
  });

  it('does not offer an item customers cannot see, and explains a pick that went away', async () => {
    render(<Both start={{ ...START, props: { ...START.props, productIds: ['tee', 'off', 'gone', 'cap'] } }} />);
    await screen.findByText('No longer in your catalogue');
    expect(screen.queryByRole('button', { name: 'Recommend Old season shirt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recommend Hidden scarf' })).toBeNull();
    expect(screen.getByText('Not on sale, so customers do not see it')).toBeInTheDocument();
    expect(cards()).toHaveLength(2);
    expect(cards()[1]).toHaveTextContent('Canvas capGH₵ 85.00Sold out');
  });

  it('says a failed read failed, keeps the picks, and reads again when asked', async () => {
    answer = () => [500, { success: false, message: 'Internal error' }];
    render(<Both start={{ ...START, props: { ...START.props, productIds: ['tee'] } }} />);
    await screen.findByRole('alert');
    expect(within(preview()).getByText('Your items could not be loaded')).toBeInTheDocument();
    expect(screen.queryByText('No longer in your catalogue')).toBeNull();
    answer = () => [200, { success: true, products: ITEMS, hasMore: false, nextCursor: null }];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Chosen picks' })).getByText('Everyday cotton tee')).toBeInTheDocument());
    expect(latest.props.productIds).toEqual(['tee']);
  });

  it('an empty catalogue shows no item at all', async () => {
    answer = () => [200, { success: true, products: [], hasMore: false, nextCursor: null }];
    render(<Both />);
    await screen.findByText(/Your catalogue is empty/);
    await waitFor(() => expect(within(preview()).getByText('No products available yet')).toBeInTheDocument());
    expect(within(preview()).queryAllByTestId('collection-card')).toHaveLength(0);
  });
});

describe('collection rules shared with the app', () => {
  it('a section saved before these settings keeps its grid, theme and catalogue order', () => {
    expect([cardStyleOf(START.props), paletteOf(START.props), picksOf(START.props)]).toEqual(['grid', null, []]);
    expect(collectionProducts(START.props, ITEMS).map((p) => p.id)).toEqual(['cap', 'tee', 'bag']);
    expect(collectionProducts({ maxItems: 1 }, ITEMS)).toHaveLength(1);
  });

  it('unknown values fall back, and picks are unique and bounded', () => {
    expect([cardStyleOf({ cardStyle: 'wall' }), paletteOf({ palette: 'toString' }), paletteOf({ palette: 'neon' })]).toEqual(['grid', null, null]);
    expect(picksOf({ productIds: ['a', 'a', null, 7, 'b'] })).toEqual(['a', 'b']);
    expect(picksOf({ productIds: Array.from({ length: 30 }, (_, i) => `p${i}`) })).toHaveLength(MAX_PICKS);
  });

  it('says so when a pick is past what the app loads, or was not read', () => {
    const many = Array.from({ length: 51 }, (_, i) => item(`n${i}`, `Item ${String(i).padStart(2, '0')}`));
    expect(appCatalogue(many)).toHaveLength(50);
    expect(pickNote('n49', many)).toBeNull();
    expect(pickNote('n50', many)).toMatch(/Past the first 50/);
    expect(collectionProducts({ productIds: ['n50', 'n49'] }, many).map(p => p.id)).toEqual(['n50', 'n49']);
    expect(pickNote('elsewhere', many, false)).toBe('Could not be checked');
  });

  it('never prices an item at zero', () => {
    for (const priceGhs of [null, undefined, '', '0.00', 'x']) expect(collectionPrice({ priceGhs })).toBe('Price unavailable');
  });

  it('every palette is readable on both of its tones', () => {
    for (const p of Object.values(PALETTES)) {
      expect(contrast(p.ink, p.wash)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.ink, p.paper)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p.text, p.paper)).toBeGreaterThanOrEqual(7);
    }
  });
});
