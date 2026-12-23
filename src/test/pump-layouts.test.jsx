// The two Fuel layouts, pump_board and pump_ticket: a customer names a pump, a
// fuel and an amount, and ends at a ticket that is not paid. The earlier Fuel
// layouts stay as saved and are never offered.
import '@testing-library/jest-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LayoutPreview from '@/components/storefront/layouts/LayoutPreview';
import ExperienceStudio from '@/pages/ExperienceStudio';
import { AuthContext } from '@/lib/AuthContext';
import { ownAmount, pumpDigits } from '@/lib/pumpRequest';
import { layoutOf, layoutsFor, newPresentation, presentationDifferences } from '@/lib/storefrontPresentation';
import { fitStyling, stylingFits } from '@/lib/storefrontStyling';
import { normalizeExperience, presentationProblem } from '../../e2e/standin/experience';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const PUMPS = ['pump_board', 'pump_ticket'];
const EARLIER = [['station', 'Station board'], ['services', 'Services'], ['finder', 'Find a branch']];
const STATIONS = [
  { id: 'osu', label: 'Osu', address: 'Oxford Street', city: 'Accra', latitude: 5.5, longitude: -0.1, phoneNumber: '+233 302 123 456' },
  { id: 'adum', label: 'Adum', address: 'Harper Road', city: 'Kumasi' },
];
const STYLE = { version: 1, price: 'aligned', heading: 'bold', label: 'plain', photo: 'original' };
const show = (template, { stations = STATIONS, ...more } = {}) => {
  render(<LayoutPreview presentation={{ ...newPresentation(template), ...more }} category="FUEL" business={{ businessName: 'Test station' }} content={{ stations }} />);
  return within(screen.getByTestId('layout-preview'));
};
const press = (phone, ...names) => names.forEach((name) => fireEvent.click(phone.getByRole('button', { name })));
const review = (phone) => phone.getByTestId('pump-review');

describe('what is offered and saved', () => {
  it('is the two pump layouts, complete, with nothing selected', () => {
    expect(layoutsFor('FUEL').map((l) => l.key)).toEqual(PUMPS);
    for (const key of PUMPS) {
      expect(newPresentation(key)).toMatchObject({ version: 1, template: key, palette: 'forest', selection: [] });
      expect(presentationProblem(newPresentation(key), 'FUEL')).toBeNull();
      expect(fitStyling(STYLE, key)).toBeNull();
      expect(stylingFits(STYLE, key)).toBe(false);
    }
  });
  it('still knows the earlier layouts by name, for Fuel only', () => {
    for (const [key, title] of EARLIER) {
      expect(layoutOf('FUEL', key).title).toBe(title);
      expect(layoutOf('RETAIL', key)).toBeNull();
      expect(presentationDifferences(newPresentation('pump_board'), newPresentation(key), 'FUEL')[0]).toEqual(['Storefront layout', title, 'Pump board']);
    }
  });
  it('takes a pump number of up to three digits, above zero, and a real cedi amount', () => {
    expect(['0', '007', '1234', '1a2', '', '-5'].map(pumpDigits)).toEqual(['', '7', '123', '12', '', '5']);
    expect(['50', '75.5', '0.05', ' 20 '].map(ownAmount)).toEqual([50, 75.5, 0.05, 20]);
    for (const bad of ['', '0', '0.00', '-5', '1.234', '1e3', 'ten', '1,000']) expect(ownAmount(bad)).toBeNull();
  });
});

describe('Pump board', () => {
  it('goes from the keypad, to fuel and amount, to an unpaid ticket, and back with nothing lost', () => {
    const phone = show('pump_board');
    const go = phone.getByRole('button', { name: 'Continue' });
    press(phone, '0');
    expect(go).toBeDisabled();
    expect(go).toHaveAccessibleDescription('Still needed: pump number.');
    press(phone, '1', '2', '3', '4');
    expect(phone.getByLabelText('Pump number')).toHaveTextContent(/^123$/);
    press(phone, 'Delete');
    expect(phone.getByLabelText('Pump number')).toHaveTextContent(/^12$/);
    press(phone, 'Clear', '1', '0', 'Continue');
    expect(phone.getByRole('heading', { name: 'Pump 10' })).toHaveFocus();
    expect(phone.getByRole('button', { name: 'Review request' })).toBeDisabled();
    press(phone, 'LPG', 'GH₵ 100', 'Review request');
    for (const words of ['Not paid', 'Osu', 'Pump number10', 'FuelLPG', 'AmountGH₵ 100.00', 'No money has been taken']) expect(review(phone)).toHaveTextContent(words);
    press(phone, 'Change request');
    expect(phone.getByRole('button', { name: 'LPG' })).toHaveAttribute('aria-pressed', 'true');
    press(phone, 'Change pump');
    expect(phone.getByLabelText('Pump number')).toHaveTextContent('10');
  });
});

describe('Pump ticket', () => {
  it('asks everything on one page and refuses an amount that is not one', () => {
    const phone = show('pump_ticket');
    fireEvent.change(phone.getByLabelText('Pump number'), { target: { value: '07' } });
    press(phone, 'Diesel', 'Own amount');
    const own = phone.getByLabelText(/^Amount in GH₵/);
    fireEvent.change(own, { target: { value: '0' } });
    expect(own).toBeInvalid();
    expect(phone.getByRole('button', { name: 'Review request' })).toHaveAccessibleDescription('Still needed: amount.');
    fireEvent.change(own, { target: { value: '75.5' } });
    press(phone, 'Review request');
    for (const words of ['Not paid', 'Pump number7', 'FuelDiesel', 'AmountGH₵ 75.50']) expect(review(phone)).toHaveTextContent(words);
  });
});

describe.each(PUMPS)('%s', (template) => {
  it('names the branch, switches it, and carries it to the ticket', () => {
    const phone = show(template);
    press(phone, 'Switch branch', /^Adum/);
    expect(phone.queryByRole('group', { name: 'Choose your branch' })).not.toBeInTheDocument();
    if (template === 'pump_board') press(phone, '4', 'Continue');
    else fireEvent.change(phone.getByLabelText('Pump number'), { target: { value: '4' } });
    press(phone, 'Petrol', 'GH₵ 50', 'Review request');
    expect(review(phone)).toHaveTextContent('Adum');
    expect(review(phone)).toHaveTextContent('Harper Road, Kumasi');
    expect(review(phone)).not.toHaveTextContent('Osu');
    press(phone, 'Switch branch', /^Osu/);
    expect(phone.queryByTestId('pump-review')).not.toBeInTheDocument();
    if (template === 'pump_board') expect(phone.getByRole('button', { name: 'Continue' })).toBeDisabled();
    else {
      expect(phone.getByLabelText('Pump number')).toHaveValue('');
      expect(phone.getByRole('button', { name: 'Review request' })).toBeDisabled();
    }
  });
  it('offers no directions or calls and claims no price, stock or free pump', () => {
    const phone = show(template);
    expect(phone.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByTestId('layout-preview').textContent).not.toMatch(/direction|call|302 123|per litre|in stock|available|GH₵ 0/i);
  });
  it('has no switch for one branch, and invents none when there are none', () => {
    expect(show(template, { stations: STATIONS.slice(0, 1) }).queryByRole('button', { name: 'Switch branch' })).not.toBeInTheDocument();
    cleanup();
    const phone = show(template, { stations: [] });
    expect(phone.getByText(/^No stations are published yet/)).toBeInTheDocument();
    expect(phone.queryByRole('button')).not.toBeInTheDocument();
  });
  it('uses the station’s own heading and hides the address when asked', () => {
    const phone = show(template, { heading: 'Akwaaba', showDescription: false });
    expect(phone.getByRole('heading', { name: 'Akwaaba' })).toBeInTheDocument();
    expect(phone.queryByText(/Oxford Street/)).not.toBeInTheDocument();
  });
});

// ── The page over one draft row, answering as the server does ────────────────
function studio(experience = {}) {
  const server = { blueprint: normalizeExperience(experience, 'FUEL'), version: 1, puts: [], paths: [] };
  const stamp = () => new Date(Date.UTC(2026, 11, 22, 9, 0, server.version)).toISOString();
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url, options = {}) => {
    const path = new URL(url).pathname;
    server.paths.push(path);
    if (path === '/api/storefront/me/experience') {
      if (options.method === 'PUT') {
        const { expectedUpdatedAt, ...sent } = JSON.parse(options.body);
        server.puts.push(sent);
        if (expectedUpdatedAt !== stamp()) return json({ success: false, code: 'STOREFRONT_DRAFT_STALE', message: 'Stale.' }, 409);
        const next = { ...sent };
        for (const part of ['presentation', 'styling']) if (next[part] === undefined) next[part] = server.blueprint[part];
        server.blueprint = normalizeExperience(next, 'FUEL');
        server.version += 1;
        return json({ success: true, data: server.blueprint, draftUpdatedAt: stamp() });
      }
      return json({ success: true, data: { category: 'FUEL', blueprint: server.blueprint, draftUpdatedAt: stamp(), navigationModes: ['CONTEXTUAL'], detailPresentations: ['MORPH'], motionTempos: ['BALANCED', 'QUICK'], commitStyles: ['MATERIAL'] } });
    }
    if (path.includes('locations')) return json({ success: true, locations: STATIONS });
    if (path.includes('product')) return json({ success: true, products: [], hasMore: false });
    return json({ success: true });
  });
  server.open = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })}>
    <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'fuel', bizId: 'BIZ-FUEL', businessName: 'Test station' } }}><ExperienceStudio /></AuthContext.Provider>
  </QueryClientProvider>);
  server.open();
  return server;
}
const radio = (name) => screen.findByRole('radio', { name });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save experience' }));
const saved = () => screen.findByText(/Saved as a storefront draft/);

describe('in Experience Studio', () => {
  it.each([['pump_board', /^Pump board/], ['pump_ticket', /^Pump ticket/]])('%s is picked, saved and there when the page is opened again', async (template, title) => {
    const server = studio();
    fireEvent.click(await radio(title));
    expect(screen.queryByRole('radio', { name: /^(Station board|Services|Find a branch)/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('style-controls')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Shown first|^Picture shape/)).not.toBeInTheDocument();
    expect(await screen.findByText(/what you enter is not sent or saved/)).toBeInTheDocument();
    save();
    await saved();
    expect(server.puts[0].presentation).toEqual(newPresentation(template));
    expect(server.puts[0].styling ?? null).toBeNull();
    cleanup();
    server.open();
    expect(await radio(title)).toBeChecked();
    expect(screen.getByTestId('layout-preview')).toHaveAttribute('data-template', template);
    expect(server.paths.some((path) => path.includes('product'))).toBe(false);
  });

  it.each(EARLIER)('%s stays as saved while something else is changed', async (template, title) => {
    const stored = { presentation: { ...newPresentation(template), heading: 'Ours' }, styling: STYLE };
    const server = studio(stored);
    expect(await radio(new RegExp(`^${title}`))).toBeChecked();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Quick' }));
    save();
    await saved();
    expect(server.blueprint).toMatchObject(stored);
  });

  it('replaces an earlier layout only when one is chosen, clears its styling, and can go back to it', async () => {
    const server = studio({ presentation: newPresentation('finder'), styling: STYLE });
    fireEvent.change(await screen.findByLabelText('Compare with'), { target: { value: 'pump_board' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this one' }));
    expect(screen.getByRole('radio', { name: /^Pump board/ })).toBeChecked();
    expect(screen.getByLabelText('Compare with')).toHaveDisplayValue('Find a branch');
    expect(server.puts).toHaveLength(0);
    save();
    await saved();
    expect(server.puts[0]).toMatchObject({ presentation: { template: 'pump_board', selection: [] }, styling: null });
    expect(server.blueprint).not.toHaveProperty('styling');
  });

  it('shows a competing choice before either is kept', async () => {
    const server = studio({ presentation: newPresentation('station') });
    fireEvent.click(await radio(/^Pump board/));
    server.blueprint = { ...server.blueprint, presentation: newPresentation('pump_ticket') };
    server.version += 1;
    save();
    const notice = await screen.findByTestId('experience-conflict');
    expect(notice).toHaveTextContent('Storefront layout: Pump ticket in the newer version, Pump board in yours');
    fireEvent.click(within(notice).getByRole('button', { name: /Save mine/ }));
    await waitFor(() => expect(server.blueprint.presentation.template).toBe('pump_board'));
  });
});
