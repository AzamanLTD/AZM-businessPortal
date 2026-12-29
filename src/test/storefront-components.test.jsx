// blueprint.components: a Shop or Eat storefront built from its parts. It sits
// beside blueprint.presentation and draws only what the business has.
import '@testing-library/jest-dom';
import fs from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LayoutPreview from '@/components/storefront/layouts/LayoutPreview';
import ExperienceStudio from '@/pages/ExperienceStudio';
import { AuthContext } from '@/lib/AuthContext';
import { PALETTES, experienceToSend, newPresentation, sameExperience } from '@/lib/storefrontPresentation';
import { COMPONENTS, accentColour, componentsDifferences, componentsFit, componentsKept, newComponents, presetOf, presetsFor, sampleOf } from '@/lib/storefrontComponents';
import { contrast } from '@/lib/look/color';
import { componentsProblem, normalizeExperience } from '../../e2e/standin/experience';

const nativeModal = HTMLDialogElement.prototype.showModal;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (!nativeModal) delete HTMLDialogElement.prototype.showModal;
});

const PHOTO = 'https://photos.test/one.jpg';
const PRODUCTS = [
  { id: 'p1', name: 'Waakye', priceGhs: '70.00', catalogSectionId: 's1', description: 'With shito', imageUrls: [PHOTO] },
  { id: 'p2', name: 'Sobolo', priceGhs: '18.00', catalogSectionId: 's2', stockQty: 0 },
  { id: 'p3', name: 'Kelewele', priceGhs: null, catalogSectionId: 's1', imageUrls: [PHOTO] },
  { id: 'p4', name: 'Water', priceGhs: '5.00' },
  { id: 'off', name: 'Off sale', priceGhs: '1.00', catalogSectionId: 's1', isAvailable: false },
];
const SECTIONS = [{ id: 's1', name: 'Mains', displayOrder: 1 }, { id: 's2', name: 'Drinks', displayOrder: 2 }];
const CONTENT = { products: PRODUCTS, sections: SECTIONS };
const mix = (more = {}) => ({ ...newComponents('FOOD_BEVERAGE'), ...more });
const show = ({ components = mix(), category = 'FOOD_BEVERAGE', content = CONTENT, ...presentation } = {}) => {
  render(<LayoutPreview presentation={{ ...newPresentation('dishbook'), ...presentation }} components={components} category={category} business={{ businessName: 'Test shop' }} content={content} detail={{}} />);
  return screen.getByTestId('layout-preview');
};
const card = (phone, id) => phone.querySelector(`.sfc-card[data-item="${id}"]`);

describe('the choices', () => {
  it('are the server’s own, in every combination of one', () => {
    for (const category of ['RETAIL', 'FOOD_BEVERAGE']) {
      for (const { field, options } of COMPONENTS) {
        for (const value of Object.keys(options)) {
          expect(componentsProblem(mix({ [field]: value }), category), `${field} ${value}`).toBeNull();
          expect(componentsFit(mix({ [field]: value }), category)).toBe(true);
        }
        expect(componentsFit(mix({ [field]: 'constructor' }), category)).toBe(false);
      }
    }
    expect(componentsFit(mix(), 'HOSPITALITY')).toBe(false);
    expect(componentsFit({ ...mix(), css: 'x' }, 'RETAIL')).toBe(false);
    expect(componentsFit(null, 'RETAIL')).toBe(false);
  });

  it('start from the five approved combinations', () => {
    const at = (category) => presetsFor(category).map(({ title, value }) => [title, ...COMPONENTS.map(({ field, options }) => Object.keys(options).indexOf(value[field]))]);
    expect(at('FOOD_BEVERAGE')).toEqual([['Grill house', 2, 3, 1, 1, 1, 1, 0, 1, 2], ['Night menu', 1, 2, 2, 2, 2, 0, 1, 0, 1], ['Quick lunch', 0, 1, 0, 0, 0, 2, 2, 2, 0]]);
    expect(at('RETAIL')).toEqual([['Fashion edit', 1, 2, 1, 0, 2, 0, 0, 1, 0], ['Streetwear', 0, 3, 0, 2, 0, 2, 2, 2, 2]]);
    expect(presetOf(mix(), 'FOOD_BEVERAGE').title).toBe('Grill house');
    expect(presetOf(mix({ body: 'paper' }), 'FOOD_BEVERAGE')).toBeNull();
  });

  it('have a picture on disk, except none, edges and page colours', () => {
    expect(sampleOf('banner', 'none')).toBeNull();
    expect(sampleOf('banner', 'panorama')).toBe('/studio/components/b0.png');
    expect(sampleOf('body', 'cream')).toBeNull();
    const all = COMPONENTS.flatMap(({ field, options }) => Object.keys(options).map((value) => sampleOf(field, value))).filter(Boolean);
    expect(new Set(all).size).toBe(21);
    for (const src of all) expect(fs.existsSync(`public${src}`), src).toBe(true);
  });

  it('take a colour that dark words can be read on', () => {
    for (const palette of Object.keys(PALETTES)) {
      for (const business of [{}, { brandAccentColor: '#000000' }, { brandAccentColor: '#ffff00' }]) {
        expect(contrast(accentColour(palette, business, 'RETAIL'), '#171914'), palette).toBeGreaterThan(4.5);
      }
    }
  });
});

describe('the preview', () => {
  it('draws each choice differently', () => {
    for (const { field, options } of COMPONENTS) {
      const drawn = Object.keys(options).map((value) => { const { outerHTML } = show({ components: mix({ [field]: value }) }); cleanup(); return outerHTML; });
      expect(new Set(drawn).size, field).toBe(drawn.length);
    }
  });

  it('puts the heading on a banner that opens the first item, and names that item when there is none', () => {
    const phone = show({ components: mix({ banner: 'poster' }), selection: ['p3', 'p1'], heading: 'Fire & spice' });
    const banner = () => phone.querySelector('.sfc-banner');
    expect(banner()).toHaveTextContent('Fire & spice');
    expect(banner().dataset.item).toBe('p3');
    fireEvent.click(banner());
    expect(within(phone).getByRole('heading', { name: 'Kelewele' })).toBeInTheDocument();
    cleanup();
    const plain = show({ selection: ['off', 'p3'] });
    expect(plain.querySelector('.sfc-banner strong')).toHaveTextContent('Kelewele');
  });

  it('uses the business’s own categories, and leaves an item outside them under All', () => {
    const phone = show();
    const names = within(within(phone).getByRole('group', { name: 'Categories' })).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['All', 'Mains', 'Drinks']);
    expect(card(phone, 'p4')).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole('button', { name: 'Drinks' }));
    expect([...phone.querySelectorAll('.sfc-card')].map((b) => b.dataset.item)).toEqual(['p2']);
    expect(within(phone).getByRole('heading', { name: 'Drinks' })).toBeInTheDocument();
    cleanup();
    expect(within(show({ content: { products: PRODUCTS, sections: [] } })).queryByRole('group', { name: 'Categories' })).not.toBeInTheDocument();
  });

  it('says what cannot be bought and what has no price, and lists nothing off sale', () => {
    const phone = show({ components: mix({ action: 'circle' }) });
    expect(card(phone, 'p2')).toHaveTextContent('Sold out');
    expect(card(phone, 'p3')).toHaveTextContent('Price unavailable');
    expect(card(phone, 'off')).toBeNull();
    expect(phone).toHaveTextContent('Menu');
    expect(phone.textContent).not.toMatch(/offer|favourite|%/i);
  });

  it('opens a card and comes back to the same card, in the same category', () => {
    const phone = show();
    fireEvent.click(within(phone).getByRole('button', { name: 'Mains' }));
    fireEvent.click(card(phone, 'p1'));
    expect(within(phone).getByRole('heading', { name: 'Waakye' })).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole('button', { name: 'Back to your storefront' }));
    expect(document.activeElement).toBe(card(phone, 'p1'));
    expect(within(phone).getByRole('button', { name: 'Mains' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('searches real items, and says where the cart leads', () => {
    const phone = show();
    fireEvent.click(within(phone).getByRole('button', { name: 'Search products' }));
    expect(phone.querySelector('.sfc-banner')).toBeNull();
    fireEvent.change(within(phone).getByRole('searchbox'), { target: { value: 'sobo' } });
    expect([...phone.querySelectorAll('.sfc-card')].map((b) => b.dataset.item)).toEqual(['p2']);
    fireEvent.change(within(phone).getByRole('searchbox'), { target: { value: 'pizza' } });
    expect(phone).toHaveTextContent('No matching items');
    fireEvent.click(within(phone).getByRole('button', { name: 'Close search' }));
    expect(phone.querySelectorAll('.sfc-card')).toHaveLength(4);
    fireEvent.click(within(phone).getByRole('button', { name: 'Open cart' }));
    expect(phone).toHaveTextContent('Customers open their cart from here.');
  });

  it('names the branch only when there is exactly one', () => {
    const header = (stations) => { const words = show({ content: { ...CONTENT, stations } }).querySelector('.sfc-name').textContent; cleanup(); return words; };
    expect(header([{ id: 'a', label: 'Osu' }])).toBe('Test shopOsu');
    expect(header([{ id: 'a', label: 'Osu' }, { id: 'b', label: 'Adum' }])).toBe('Test shopMenu');
    expect(header(undefined)).toBe('Test shopMenu');
  });

  it('has nothing to show for an empty catalogue, and keeps the layout for parts it does not know', () => {
    expect(show({ content: { products: [], sections: [] } })).toHaveTextContent('No dishes are on the menu yet');
    cleanup();
    expect(show({ components: mix({ version: 2 }) })).not.toHaveAttribute('data-body');
  });
});

describe('what is sent', () => {
  const presentation = newPresentation('drop');
  it('names components only when they are there or must be cleared', () => {
    expect(experienceToSend({ presentation }, { presentation })).toEqual({ presentation });
    expect(experienceToSend({ presentation, components: mix() }, {})).toEqual({ presentation, components: mix() });
    expect(experienceToSend({ presentation }, { presentation, components: mix() })).toEqual({ presentation, components: null });
    expect(experienceToSend({ presentation: null, components: mix() }, {})).toEqual({ presentation: null, components: null });
  });
  it('treats none, cleared and components without a layout alike', () => {
    expect(sameExperience({ presentation, components: null }, { presentation })).toBe(true);
    expect(sameExperience({ presentation, components: mix() }, { presentation })).toBe(false);
    expect(sameExperience({ components: mix() }, {})).toBe(true);
  });
  it('knows components the server dropped, and ones it did not clear', () => {
    expect(componentsKept({ presentation }, { components: mix() })).toBe(true);
    expect(componentsKept({ components: mix() }, {})).toBe(false);
    expect(componentsKept({ components: null }, { components: mix() })).toBe(false);
    expect(componentsKept({ components: null }, {})).toBe(true);
  });
  it('names each part that differs', () => {
    const mine = { presentation, components: mix() };
    expect(componentsDifferences(mine, { presentation, components: mix({ banner: 'none', type: 'bold' }) })).toEqual([['Banner', 'None', 'Collage'], ['Section type', 'Condensed', 'Editorial']]);
    expect(componentsDifferences(mine, { presentation })).toEqual([['Page design', 'Ready-made layout', 'Built from components']]);
    expect(componentsDifferences(mine, {})).toEqual([]);
  });
});

// ── The page over one draft row, answering as the server does ────────────────
function studio({ experience = {}, keeps = true, category = 'RETAIL' } = {}) {
  const server = { blueprint: normalizeExperience(experience, category), version: 1, puts: [] };
  const stamp = () => new Date(Date.UTC(2026, 11, 22, 9, 0, server.version)).toISOString();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === '/api/storefront/me/experience') {
      if (options.method === 'PUT') {
        const { expectedUpdatedAt, ...sent } = JSON.parse(options.body);
        server.puts.push(sent);
        if (expectedUpdatedAt !== stamp()) return json({ success: false, code: 'STOREFRONT_DRAFT_STALE', message: 'Stale.' }, 409);
        const next = { ...sent };
        for (const part of ['presentation', 'styling', 'components']) if (next[part] === undefined) next[part] = server.blueprint[part];
        if (sent.components) expect(componentsProblem(sent.components, category)).toBeNull();
        server.blueprint = normalizeExperience(next, category);
        if (!keeps) delete server.blueprint.components;
        server.version += 1;
        return json({ success: true, data: server.blueprint, draftUpdatedAt: stamp() });
      }
      return json({ success: true, data: { category, blueprint: server.blueprint, draftUpdatedAt: stamp(), navigationModes: ['CONTEXTUAL'], detailPresentations: ['MORPH'], motionTempos: ['BALANCED', 'QUICK'], commitStyles: ['MATERIAL'] } });
    }
    if (path.includes('/me/history')) return json({success:true,data:[{version:7,layoutJson:{experience:{sections:{blocks:[
      {kind:'feature',id:'prior',productId:'deleted',fill:'#efefef',sticker:'pizza',x:50,y:50,size:80,opacity:100,blur:0}
    ]}}}}]});
    if (path.includes('/me/media')) return json({success:true,data:{url:'https://res.cloudinary.com/test/image/upload/v1/azaman/storefronts/shop/01234567-1234-4321-1234-012345678912.webp'}});
    if (path.includes('sections')) return json({ success: true, sections: SECTIONS });
    if (path.includes('product')) return json({ success: true, products: PRODUCTS, hasMore: false });
    return json({ success: true });
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })}>
    <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'shop', businessName: 'Test shop' } }}><ExperienceStudio /></AuthContext.Provider>
  </QueryClientProvider>);
  return server;
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save experience' }));
const pick = async (name) => fireEvent.click(await screen.findByRole('radio', { name }));
const saved = () => screen.findByText(/Saved as a storefront draft/);

describe('product button corners', () => {
  it('is preview-only on loopback, clears a temporary edit on swipe and preserves other edits', async () => {
    vi.stubEnv('VITE_STUDIO_FLUTTER_PREVIEW', 'true');
    vi.stubEnv('VITE_STUDIO_PRODUCT_CORNERS', 'false');
    const server = studio();
    await pick('Build from components');
    const buttons = within(screen.getByRole('group', { name: 'Product button corners' }));
    fireEvent.click(buttons.getByText('Squared'));
    const phone = screen.getByTestId('layout-preview');
    await waitFor(() => expect(phone.querySelector('.sfc-cards')).toHaveAttribute('data-corners', 'square'));
    expect(screen.getByText('Save experience')).toBeDisabled();
    expect(server.puts).toEqual([]);
    fireEvent.click(buttons.getByText('Layout default'));
    expect(screen.getByText('Save experience')).toBeEnabled();
    fireEvent.click(buttons.getByText('Rounded'));
    fireEvent.click(screen.getByText('Swipe mosaic'));
    expect(screen.queryByText('Product button corners')).toBeNull();
    expect(screen.getByText('Save experience')).toBeEnabled();
    save();
    await saved();
    expect(server.puts[0].sections.forms).toEqual({ card: 'swipeMosaic' });
  });

  it.each(['FOOD_BEVERAGE', 'RETAIL'])('can save %s when support is explicitly enabled', async category => {
    vi.stubEnv('VITE_STUDIO_PRODUCT_CORNERS', 'true');
    const server = studio({ category });
    await pick('Build from components');
    const buttons = within(screen.getByRole('group', { name: 'Product button corners' }));
    fireEvent.click(buttons.getByRole('button', { name: 'Soft' }));
    const phone = screen.getByTestId('layout-preview');
    await waitFor(() => expect(phone.querySelector('.sfc-cards[data-corners="soft"] .sfc-act')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Preview screen'), { target: { value: 'checkout' } });
    await waitFor(() => expect(phone.querySelector('[data-page="checkout"]')).toBeInTheDocument());
    expect(phone.querySelector('[data-corners]')).toBeNull();
    save();
    await saved();
    expect(server.puts[0].sections.forms).toEqual({ corners: 'soft' });
  });
});
const puts = (server, n) => waitFor(() => expect(server.puts).toHaveLength(n));

describe('components in Experience Studio', () => {
  it('are offered to a shop and a restaurant only', async () => {
    studio({ category: 'HOSPITALITY' });
    await screen.findByRole('radio', { name: /^Retreat/ });
    expect(screen.queryByRole('radio', { name: 'Build from components' })).not.toBeInTheDocument();
  });

  it('stand on a new layout, are mixed, saved whole, and cleared with it', async () => {
    const server = studio();
    await pick('Build from components');
    expect(screen.getByRole('button', { name: 'Fashion edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('radio', { name: 'Square' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Streetwear' }));
    await pick('None');
    expect(screen.queryByRole('radio', { name: 'Wave' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Streetwear' })).toHaveAttribute('aria-pressed', 'false');
    save();
    await saved();
    expect(server.puts[0].components).toEqual({ ...presetsFor('RETAIL')[1].value, banner: 'none' });
    expect(server.puts[0].presentation).toMatchObject({ version: 1, heading: '', selection: [] });

    await pick('Ready-made layout');
    expect(screen.getByRole('radio', { name: /^No layout/ })).toBeChecked();
    save();
    await puts(server, 2);
    expect(server.puts[1]).toMatchObject({ presentation: null, components: null });
  });

  it('keep a layout already chosen, and return to it without losing the mix', async () => {
    const presentation = { ...newPresentation('drop'), heading: 'Harmattan', selection: ['p3'] };
    const server = studio({ experience: { presentation } });
    await pick('Build from components');
    await pick('Cream');
    await pick('Ready-made layout');
    expect(screen.getByRole('radio', { name: /^Drop/ })).toBeChecked();
    await pick('Build from components');
    expect(screen.getByRole('radio', { name: 'Cream' })).toBeChecked();
    save();
    await saved();
    expect(server.puts[0]).toMatchObject({ presentation, components: { body: 'cream' } });
  });

  it('are left as stored by a change to something else', async () => {
    const experience = { presentation: newPresentation('drop'), components: mix() };
    const server = studio({ experience });
    fireEvent.click(await screen.findByRole('button', { name: 'Quick' }));
    save();
    await saved();
    expect(server.blueprint).toMatchObject(experience);
  });

  it('are never called saved when the server dropped them', async () => {
    studio({ keeps: false });
    await pick('Build from components');
    save();
    expect(await screen.findByText(/did not keep your storefront components/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Build from components' })).toBeChecked();
    expect(screen.queryByText(/Saved as a storefront draft/)).not.toBeInTheDocument();
  });

  it('show a competing change, and take the newer ones when mine are discarded', async () => {
    const server = studio({ experience: { presentation: newPresentation('drop'), components: mix() } });
    await pick('Midnight');
    server.blueprint = { ...server.blueprint, components: mix({ cards: 'shelf' }) };
    server.version += 1;
    save();
    const notice = await screen.findByTestId('experience-conflict');
    expect(notice).toHaveTextContent('Page colour: Cream in the newer version, Midnight in yours');
    expect(notice).toHaveTextContent('Product layout: Shelf in the newer version, Grid in yours');
    fireEvent.click(within(notice).getByRole('button', { name: /Discard mine/ }));
    expect(screen.getByRole('radio', { name: 'Shelf' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Cream' })).toBeChecked();
  });

  it('close an opened item when a part changes, and leave the focus on the choice', async () => {
    studio({ experience: { presentation: newPresentation('drop'), components: mix() } });
    const phone = await screen.findByTestId('layout-preview');
    await waitFor(() => expect(card(phone, 'p1')).toBeInTheDocument());
    fireEvent.click(card(phone, 'p1'));
    const shelf = screen.getByRole('radio', { name: 'Shelf' });
    shelf.focus();
    fireEvent.click(shelf);
    await waitFor(() => expect(phone.querySelector('[data-cards="shelf"]')).toBeInTheDocument());
    expect(document.activeElement).toBe(shelf);
  });
});

it('saves reordered sections, item art and price layout on the existing component page', async () => {
  const server = studio();
  await pick('Build from components');
  const add = screen.getByRole('button', { name: 'Add item banner' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  fireEvent.click(screen.getByRole('button', { name: 'Oval' }));
  fireEvent.change(screen.getByLabelText('Header icon background'), { target: { value: '#143247' } });
  fireEvent.change(screen.getByLabelText('Artwork'), { target: { value: 'running_shoe' } });
  fireEvent.click(screen.getByRole('button', { name: 'Wrap to more rows' }));
  fireEvent.click(screen.getByRole('button', { name: 'Price ticket' }));
  fireEvent.click(screen.getByRole('button', { name: 'Move Item banner up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save artwork' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reuse artwork 1' }));
  expect(screen.getAllByLabelText('Artwork')[0]).toHaveValue('running_shoe');
  fireEvent.click(screen.getByRole('button', { name: 'Undo section edit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Forget 1' }));
  fireEvent.click(screen.getByText('Browse previous banners'));
  fireEvent.click(await screen.findByText('Copy banner 1'));
  expect(screen.getAllByLabelText('Linked item')[0]).toHaveValue('p1');
  fireEvent.click(screen.getByText('Undo section edit'));
  fireEvent.click(screen.getByText('Redo section edit'));
  expect(screen.getAllByLabelText('Artwork')).toHaveLength(2);
  fireEvent.click(screen.getByText('Undo section edit'));
  // jsdom does not decode images or export canvas pixels. Keep the editor,
  // the confirmation and the upload on the real Studio path.
  vi.stubGlobal('Image', class {
    naturalWidth = 640;
    naturalHeight = 480;
    async decode() {}
  });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:artwork'; }
    static revokeObjectURL() {}
  });
  if (!nativeModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    translate:vi.fn(), rotate:vi.fn(), scale:vi.fn(), drawImage:vi.fn(),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done,type)=>done(new Blob(['cropped'],{type})));
  fireEvent.change(screen.getByLabelText('Upload artwork'), {target:{files:[new File(['test'],'logo.png',{type:'image/png'})]}});
  const editor = await screen.findByRole('dialog', {name:'Position your photo'});
  expect(screen.queryByText('Upload 1')).not.toBeInTheDocument();
  fireEvent.click(within(editor).getByRole('button', {name:'Use this crop'}));
  await screen.findByText('Upload 1');
  fireEvent.click(screen.getByText('Customise image'));
  const source = screen.getByLabelText('Layer image');
  fireEvent.change(source, {target:{value:screen.getByRole('option',{name:'Upload 1',hidden:true}).value}});
  expect(source.value).toContain('res.cloudinary.com');
  fireEvent.change(source, {target:{value:''}});
  fireEvent.click(screen.getByText('Add artwork layer'));
  expect(screen.getByText(/Layer 1 ·/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo section edit' }));
  fireEvent.click(screen.getByText('Add text layer'));
  fireEvent.change(screen.getByLabelText('Banner text'), { target: { value:'Weekend edit' } });
  fireEvent.change(screen.getByLabelText('Banner layout'), { target: { value:'poster' } });
  for (const name of ['Poster heading','Action dock','Story rail','Editorial title','Alternating rows', 'Ruled rows', 'Ledger', 'Printed ticket', 'Portrait']) {
    fireEvent.click(screen.getByRole('button', { name }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
  const phone = screen.getByTestId('layout-preview');
  expect(phone.querySelectorAll('.sfc-feature')).toHaveLength(2);
  expect(phone.querySelector('.sfc-stories')).toBeInTheDocument();
  for(const page of ['detail','basket','checkout','receipt','discovery']){
    fireEvent.change(screen.getByLabelText('Preview screen'),{target:{value:page}});
    expect(phone.querySelector('[data-page="'+page+'"]')).toBeInTheDocument();
    expect(within(phone).getByLabelText('Preview item')).toHaveValue('p1');
  }
  fireEvent.change(screen.getByLabelText('Preview screen'),{target:{value:'store'}});
  expect(phone.querySelector('.sfc-feature img')).toHaveAttribute('src', expect.stringContaining('running_shoe'));
  expect(phone.querySelector('.sfc-ticket')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo section edit' }));
  save();
  await saved();
  const { sections } = server.puts[0];
  expect(sections.forms).toEqual({ masthead:'poster',navigation:'dock',hero:'stories',detail:'editorial',card:'alternating', basket:'ruled', checkout:'ledger', receipt:'ticket', discovery:'portrait' });
  expect(sections.categoryArt).toHaveLength(1);
  expect(sections.blocks[0]).toMatchObject({ composition:'poster', layers:[{text:'Weekend edit',face:'poster'}] });
  expect(sections.blocks.map(b => b.kind)).toEqual(['feature', 'banner', 'categories', 'products']);
  expect(sections.blocks[0]).toMatchObject({ sticker: 'running_shoe', productId: 'p1' });
  expect(sections).toMatchObject({ flow: 'wrap', price: 'ticket', frame: 'round', iconFill: '#143247' });
  expect(componentsKept(server.puts[0], { ...server.puts[0], sections: undefined })).toBe(false);
  if (process.env.STUDIO_EXPORT) fs.writeFileSync(process.env.STUDIO_EXPORT, JSON.stringify(server.puts[0]));
});

it('uses the storefront brand before the advertising colour and applies the white wash once', () => {
  expect(accentColour('brand', { brandAccentColor: '#ff0000', adAccentColor: '#00ff00' }, 'RETAIL')).toBe('#ffa6a6');
});

it('shows only declared calories when the restaurant enables them', () => {
  const content = { ...CONTENT, products: [{ ...PRODUCTS[0], calorieCount: 360 }, PRODUCTS[1]] };
  const sections = { version: 1, flow: 'text', price: 'above', calories: true, blocks: [{ kind: 'products', id: 'products' }] };
  render(<LayoutPreview presentation={newPresentation('dishbook')} components={mix()} sections={sections} category="FOOD_BEVERAGE" business={{}} content={content} detail={{}} />);
  expect(screen.getByText('360 kcal')).toBeInTheDocument();
  expect(screen.queryByText('0 kcal')).not.toBeInTheDocument();
});

describe('the swipe banners', () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ id: `n${i + 1}`, name: `Dish ${i + 1}`, priceGhs: i === 1 ? null : `${i + 1}.00`, catalogSectionId: 's1', stockQty: i === 2 ? 0 : undefined, imageUrls: [`https://photos.test/${i + 1}.jpg`] }));
  const drawn = (form, products, category = 'FOOD_BEVERAGE') => {
    const sections = { version: 1, flow: 'rail', price: 'below', forms: { card: form }, blocks: [{ kind: 'products', id: 'products' }] };
    render(<LayoutPreview presentation={newPresentation('dishbook')} components={newComponents(category)} sections={sections} category={category} business={{ businessName: 'Test shop' }} content={{ products, sections: SECTIONS }} detail={{}} />);
    return screen.getByTestId('layout-preview');
  };
  const banner = (phone, n = 0) => phone.querySelectorAll('.sfc-swipe')[n];
  const front = (el) => ({
    words: el.querySelector('.sfc-swipe-words').dataset.item,
    says: el.querySelector('.sfc-swipe-words').textContent,
    photo: el.querySelector('[data-place="0"] img')?.getAttribute('src'),
  });
  const press = (el, name) => fireEvent.click(within(el).getByRole('button', { name }));
  const drag = (el, x, y = 0) => {
    fireEvent(el, new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100, buttons: 1 }));
    fireEvent(el, new MouseEvent('pointermove', { bubbles: true, clientX: 200 + x, clientY: 100 + y, buttons: 1 }));
  };

  it.each(['swipeStack', 'swipeMosaic'])('%s puts six items to a banner in catalogue order, and one alone on an ordinary card', (form) => {
    for (const category of ['FOOD_BEVERAGE', 'RETAIL']) {
      const phone = drawn(form, many, category);
      const groups = [...phone.querySelectorAll('.sfc-swipe')].map((b) => [...b.querySelectorAll('.sfc-swipe-photo')].map((p) => p.dataset.item));
      expect(groups).toEqual([many.slice(0, 6), many.slice(6, 12)].map((g) => g.map((x) => x.id)));
      expect([...phone.querySelectorAll('.sfc-card')].map((b) => b.dataset.item)).toEqual(['n13']);
      expect(banner(phone)).toHaveAttribute('data-form', form);
      expect(banner(phone).querySelector('.sfc-swipe-store')).toHaveTextContent('Test shop');
      expect(banner(phone).querySelectorAll('.sfc-swipe-photo:not([aria-hidden])')).toHaveLength(3);
      cleanup();
    }
  });

  it('changes the name, price and photo together, both ways round, and only its own banner', () => {
    const phone = drawn('swipeStack', many);
    const el = banner(phone);
    expect(front(el)).toEqual({ words: 'n1', says: 'Dish 1GH₵ 1.00', photo: 'https://photos.test/1.jpg' });
    press(el, 'Next item');
    expect(front(el)).toEqual({ words: 'n2', says: 'Dish 2Price unavailable', photo: 'https://photos.test/2.jpg' });
    press(el, 'Next item');
    expect(front(el).says).toBe('Dish 3GH₵ 3.00Sold out');
    for (let i = 0; i < 3; i += 1) press(el, 'Previous item');
    expect(front(el)).toEqual({ words: 'n6', says: 'Dish 6GH₵ 6.00', photo: 'https://photos.test/6.jpg' });
    press(el, 'Next item');
    expect(front(el).words).toBe('n1');
    expect(front(banner(phone, 1)).words).toBe('n7');
  });

  it('holds room for the words of every item, unseen and unread, whichever is in front', () => {
    const el = banner(drawn('swipeStack', many));
    const room = () => [...el.querySelectorAll('.sfc-swipe-room')].map((x) => x.textContent);
    const all = room();
    expect(all).toHaveLength(6);
    expect(all.slice(0, 3)).toEqual(['Dish 1GH₵ 1.00', 'Dish 2Price unavailable', 'Dish 3GH₵ 3.00Sold out']);
    press(el, 'Next item');
    expect(room()).toEqual(all);
    for (const x of el.querySelectorAll('.sfc-swipe-room')) expect(x).toHaveAttribute('aria-hidden', 'true');
    expect(within(el).getAllByRole('button', { name: /^Dish/ })).toHaveLength(1);
  });

  it('turns once for a sideways swipe, and not for a scroll, a small movement or a pointer that is not down', () => {
    const el = banner(drawn('swipeMosaic', many));
    drag(el, -60);
    fireEvent(el, new MouseEvent('pointermove', { bubbles: true, clientX: 40, clientY: 100, buttons: 1 }));
    expect(front(el).words).toBe('n2');
    // The click that ends the swipe opens nothing.
    fireEvent.click(el.querySelector('[data-place="0"]'), { detail: 1 });
    expect(front(el).words).toBe('n2');
    drag(el, 60);
    expect(front(el).words).toBe('n1');
    drag(el, -60, 90);
    drag(el, -10);
    fireEvent(el, new MouseEvent('pointermove', { bubbles: true, clientX: 0, clientY: 100, buttons: 0 }));
    expect(front(el).words).toBe('n1');
  });

  it('brings a photo behind to the front, opens the one in front, and comes back to it', () => {
    const phone = drawn('swipeStack', many);
    press(banner(phone), 'Show Dish 2');
    expect(front(banner(phone)).words).toBe('n2');
    expect(phone.querySelector('.sfl-opened')).toBeNull();
    press(banner(phone), 'Open Dish 2');
    expect(within(phone).getByRole('heading', { name: 'Dish 2' })).toBeInTheDocument();
    press(phone, 'Back to your storefront');
    expect(front(banner(phone)).words).toBe('n2');
    expect(document.activeElement).toBe(banner(phone).querySelector('[data-place="0"]'));
    fireEvent.click(banner(phone).querySelector('.sfc-swipe-words'));
    expect(within(phone).getByRole('heading', { name: 'Dish 2' })).toBeInTheDocument();
  });

  it('never turns by itself, and stands still for reduced motion', () => {
    vi.useFakeTimers();
    try {
      const el = banner(drawn('swipeStack', many));
      vi.advanceTimersByTime(60_000);
      expect(front(el).words).toBe('n1');
    } finally { vi.useRealTimers(); }
    const css = fs.readFileSync('src/components/storefront/layouts/components.css', 'utf8');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{\s*\.sfl-phone \.sfc-swipe-photo \{ transition:none/);
  });

  it.each([['Swipe stack', 'swipeStack'], ['Swipe mosaic', 'swipeMosaic']])('%s is chosen in the Studio, previewed and saved', async (label, form) => {
    const server = studio();
    await pick('Build from components');
    const choice = screen.getByRole('button', { name: label });
    expect(fs.existsSync(`public${choice.querySelector('img').getAttribute('src')}`)).toBe(true);
    fireEvent.click(choice);
    expect(choice).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(banner(screen.getByTestId('layout-preview'))).toHaveAttribute('data-form', form));
    save();
    await saved();
    expect(server.puts[0].sections.forms).toEqual({ card: form });
  });
});
