// Experience Studio over a draft that others change too: a save names the
// version it was made from, and nobody's settings are replaced unseen. The
// page, its API client and the query cache are real; the server is one draft
// row that answers as routes/storefrontExperienceRoutes.js does.
import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext } from '@/lib/AuthContext';
import { WELCOME_DEFAULTS } from '@/lib/storefrontWelcome';
import { toast } from '@/lib/toast';
import ExperienceStudio from '@/pages/ExperienceStudio';

const ORIGINAL = {
  schemaVersion: 1,
  preset: 'DINING_JOURNEY',
  navigation: { mode: 'CONTEXTUAL', showProgress: true, allowDirectJump: false },
  detail: { presentation: 'DISH_DOSSIER', showGallery: true, showSpecifications: true, showOptions: true, showQuantity: true },
  customerContext: { enabled: true, tableNumber: true, serviceMode: true, passenger: false },
  commit: { style: 'PAPER_RIP', persistentTray: true },
  motion: { tempo: 'BALANCED', reducedMotionSafe: true },
};
const withTempo = (tempo) => ({ ...ORIGINAL, motion: { ...ORIGINAL.motion, tempo } });
const EXPERIENCE = '/api/storefront/me/experience';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setup(blueprint = ORIGINAL) {
  const server = {
    blueprint,
    version: 0,
    puts: [],
    reads: 0,
    beforePut: null, // awaited before a save is judged
    beforeRead: null, // awaited after a read was answered from the row
    afterPut: null, // may replace the answer of a save that was made
    stamp: () => new Date(Date.UTC(2026, 11, 22, 9, 0, 0, server.version)).toISOString(),
    /** Another editor saves: new settings, or only the page. */
    elsewhere: (blueprint = server.blueprint) => { server.blueprint = blueprint; server.version += 1; },
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path !== EXPERIENCE) return json({ success: true, data: { products: [] } });
    if (options.method === 'PUT') {
      const { expectedUpdatedAt, ...blueprint } = JSON.parse(options.body);
      server.puts.push({ expectedUpdatedAt, blueprint });
      await server.beforePut?.();
      if (expectedUpdatedAt !== server.stamp()) {
        return json({ success: false, code: 'STOREFRONT_DRAFT_STALE', message: 'Draft was modified by another editor or is no longer available. Refresh before retrying.' }, 409);
      }
      server.elsewhere(blueprint);
      const lost = server.afterPut?.();
      return lost || json({ success: true, data: blueprint, draftUpdatedAt: server.stamp() });
    }
    server.reads += 1;
    const body = { success: true, data: {
      category: 'FOOD_BEVERAGE', blueprint: server.blueprint, draftUpdatedAt: server.stamp(),
      navigationModes: ['CONTEXTUAL'], detailPresentations: ['MORPH', 'DISH_DOSSIER'],
      motionTempos: ['RELAXED', 'BALANCED', 'QUICK'], commitStyles: ['MATERIAL', 'PAPER_RIP'],
    } };
    await server.beforeRead?.();
    return json(body);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const view = render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: { id: 'shop' } }}><ExperienceStudio /></AuthContext.Provider>
    </QueryClientProvider>,
  );
  const refresh = () => client.refetchQueries({ predicate: (q) => q.queryKey[2] === 'experience' });
  return { server, refresh, view };
}

const gate = () => { let open; const wait = new Promise((resolve) => { open = resolve; }); return { open, wait: () => wait }; };
const loaded = () => screen.findByText('Commit behavior');
const tempo = (name) => screen.getByRole('button', { name });
const isTempo = (name) => expect(tempo(name)).toHaveAttribute('aria-pressed', 'true');
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save experience' }));
const saved = () => screen.findByText(/Saved as a storefront draft/);
const conflict = () => screen.findByTestId('experience-conflict');

describe('saving', () => {
  it('retains a dropped logo placement and recentres the logo without disabling the welcome', async () => {
    const { server } = setup();
    await loaded();
    expect(screen.queryByLabelText('Show welcome')).toBeNull();
    expect(screen.getByLabelText('Entrance')).toHaveValue('signature');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    const placement = screen.getByLabelText('Logo placement');
    expect(placement).toHaveValue('center');
    fireEvent.change(placement, { target: { value: 'left' } });
    server.afterPut = () => {
      delete server.blueprint.welcomePlacement;
      return new Response(JSON.stringify({ success: true, data: server.blueprint, draftUpdatedAt: server.stamp() }));
    };
    save();
    await screen.findByText(/did not keep your business welcome/);
    expect(placement).toHaveValue('left');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    server.afterPut = null;
    save();
    await saved();
    expect(server.blueprint.welcomePlacement).toBe('left');
    expect(server.blueprint.welcome).toEqual({ version: 1, template: 'signature', palette: 'brand', motion: 'settle' });
    fireEvent.change(placement, { target: { value: 'center' } });
    save();
    await saved();
    expect(server.blueprint.welcome).toEqual(WELCOME_DEFAULTS);
    expect(server.blueprint.welcomePlacement).toBe('center');
  });
  it('restores a legacy null welcome without a layout, keeps preview controls local and retries a lost save', async () => {
    const { server } = setup({ ...ORIGINAL, welcome: null });
    await loaded();
    expect(screen.getByLabelText('Entrance')).toHaveValue('signature');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.queryByLabelText('Show welcome')).toBeNull();
    fireEvent.change(screen.getByLabelText('Entrance'), { target: { value: 'curtain' } });
    fireEvent.change(screen.getByLabelText('Colors'), { target: { value: 'logo' } });
    fireEvent.change(screen.getByLabelText('Logo motion'), { target: { value: 'reveal' } });
    fireEvent.change(screen.getByLabelText('Customer motion'), { target: { value: 'still' } });
    fireEvent.click(screen.getByText('Replay welcome'));
    expect(server.puts).toHaveLength(0);
    save();
    await saved();
    expect(server.blueprint).toEqual({ ...ORIGINAL, welcome: { version: 1, template: 'curtain', palette: 'logo', motion: 'reveal' } });
    fireEvent.change(screen.getByLabelText('Entrance'), { target: { value: 'signature' } });
    server.afterPut = () => new Response(JSON.stringify({ message: 'Lost save' }), { status: 502 });
    save();
    await screen.findByText('Lost save');
    server.afterPut = null;
    save();
    await saved();
    expect(server.puts.at(-1).blueprint.welcome).toEqual({ version: 1, template: 'signature', palette: 'logo', motion: 'reveal' });
    expect(server.version).toBe(2);
    expect(screen.queryByLabelText('Show welcome')).toBeNull();
  });

  it('keeps an unknown version visible as unsupported without overwriting the style', async () => {
    const { server } = setup({ ...ORIGINAL, welcome: { ...WELCOME_DEFAULTS, version: 2 } });
    await loaded();
    expect(screen.getByText(/This welcome style is unsupported/)).toBeVisible();
    expect(screen.queryByLabelText('Show welcome')).toBeNull();
    fireEvent.click(tempo('Quick'));
    save();
    await screen.findByText(/This version of the business welcome is unsupported/);
    expect(server.puts).toHaveLength(0);
  });

  it('retains an unconfirmed welcome on screen and retries against the server’s returned version', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.change(screen.getByLabelText('Entrance'), { target: { value: 'curtain' } });
    server.afterPut = () => {
      delete server.blueprint.welcome;
      return new Response(JSON.stringify({ success: true, data: server.blueprint, draftUpdatedAt: server.stamp() }));
    };
    save();
    await screen.findByText(/did not keep your business welcome/);
    expect(screen.queryByText(/Saved as a storefront draft/)).toBeNull();
    expect(screen.getByLabelText('Entrance')).toHaveValue('curtain');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    const latest = server.stamp();
    server.afterPut = null;
    save();
    await saved();
    expect(server.puts.at(-1).expectedUpdatedAt).toBe(latest);
    expect(server.blueprint.welcome.template).toBe('curtain');
  });

  it('shows a newer welcome in the conflict before the merchant replaces it', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    server.elsewhere({ ...ORIGINAL, welcome: { version: 1, template: 'curtain', palette: 'brand', motion: 'settle' } });
    save();
    const notice = await conflict();
    expect(notice).toHaveTextContent('Welcome entrance: Curtain in the newer version');
    expect(server.puts[0].blueprint.welcome).toEqual(WELCOME_DEFAULTS);
    fireEvent.click(within(notice).getByText('Save mine over it'));
    await saved();
    expect(server.blueprint.welcome).toEqual(WELCOME_DEFAULTS);
  });

  it('names the loaded version, then the version its own save made', async () => {
    const { server } = setup();
    await loaded();
    const first = server.stamp();
    fireEvent.click(tempo('Quick'));
    save();
    await saved();
    const second = server.stamp();
    fireEvent.click(tempo('Relaxed'));
    save();
    await saved();
    expect(server.puts.map((p) => p.expectedUpdatedAt)).toEqual([first, second]);
    expect(server.reads).toBe(1);
  });

  it('goes on top of a newer draft when only the storefront page changed', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    server.elsewhere();
    save();
    await saved();
    expect(server.blueprint.motion.tempo).toBe('QUICK');
    expect(server.puts).toHaveLength(2);
    expect(screen.queryByTestId('experience-conflict')).toBeNull();
  });

  it('gives up, keeping the changes, when the page keeps changing', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    server.beforePut = () => server.elsewhere();
    save();
    expect(await screen.findByText(/keeps being changed elsewhere/)).toBeInTheDocument();
    expect(server.puts).toHaveLength(3);
    isTempo('Quick');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('knows its own save when only the answer was lost, even with later edits', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    server.afterPut = () => new Response(JSON.stringify({ message: 'Bad gateway' }), { status: 502 });
    save();
    await screen.findByText('Bad gateway');
    server.afterPut = null;
    fireEvent.click(screen.getByLabelText('Gallery'));
    save();
    await saved();
    expect(server.blueprint).toMatchObject({ motion: { tempo: 'QUICK' }, detail: { showGallery: false } });
  });

  it('keeps the changes when the newer version cannot be read', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    server.elsewhere(withTempo('RELAXED'));
    server.beforeRead = () => { throw new Error('offline'); };
    save();
    expect(await screen.findByText(/newer version could not be loaded/)).toBeInTheDocument();
    isTempo('Quick');
    server.beforeRead = null;
    save();
    await conflict();
    expect(server.blueprint.motion.tempo).toBe('RELAXED');
  });
});

describe('a conflict', () => {
  async function inConflict() {
    const lab = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    lab.server.elsewhere(withTempo('RELAXED'));
    save();
    const notice = await conflict();
    return { ...lab, notice };
  }

  it('sends nothing over the other settings, keeps mine on screen and says what differs', async () => {
    const { server, notice } = await inConflict();
    expect(server.blueprint.motion.tempo).toBe('RELAXED');
    isTempo('Quick');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(within(notice).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Motion: Relaxed in the newer version, Quick in yours']);
    expect(screen.getByRole('button', { name: 'Save experience' })).toBeDisabled();
    expect(screen.queryByText(/Saved as a storefront draft/)).toBeNull();
  });

  it('saves mine over the version that was shown when asked to', async () => {
    const { server } = await inConflict();
    const shown = server.stamp();
    fireEvent.click(screen.getByRole('button', { name: 'Save mine over it' }));
    await saved();
    expect(server.puts.at(-1).expectedUpdatedAt).toBe(shown);
    expect(server.blueprint.motion.tempo).toBe('QUICK');
    expect(screen.queryByTestId('experience-conflict')).toBeNull();
  });

  it('asks again when yet another version came after the one shown', async () => {
    const { server } = await inConflict();
    server.elsewhere({ ...withTempo('RELAXED'), detail: { ...ORIGINAL.detail, showGallery: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Save mine over it' }));
    expect(await screen.findByText('Gallery: Off in the newer version, On in yours')).toBeInTheDocument();
    expect(server.blueprint.motion.tempo).toBe('RELAXED');
  });

  it('takes the newer settings when asked to, and edits go on from there', async () => {
    const { server } = await inConflict();
    fireEvent.click(screen.getByRole('button', { name: /use the newer version/ }));
    isTempo('Relaxed');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.click(screen.getByLabelText('Gallery'));
    save();
    await saved();
    expect(server.blueprint).toMatchObject({ motion: { tempo: 'RELAXED' }, detail: { showGallery: false } });
  });
});

describe('a refresh from the server', () => {
  it('shows newer settings when nothing here is unsaved', async () => {
    const { server, refresh } = setup();
    await loaded();
    server.elsewhere(withTempo('RELAXED'));
    await act(refresh);
    await waitFor(() => isTempo('Relaxed'));
  });

  it('never replaces unsaved changes, and says so before a save is tried', async () => {
    const { server, refresh } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    server.elsewhere(withTempo('RELAXED'));
    await act(refresh);
    await conflict();
    isTempo('Quick');
    expect(server.puts).toHaveLength(0);
  });

  it('sent before a save and answered after it does not bring the old settings back', async () => {
    const { server, refresh } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    const put = gate();
    const read = gate();
    server.beforePut = put.wait;
    server.beforeRead = read.wait;
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    let refreshed;
    act(() => { refreshed = refresh(); });
    await waitFor(() => expect(server.reads).toBe(2));
    await act(async () => put.open());
    await saved();
    await act(async () => { read.open(); await refreshed; });
    isTempo('Quick');
    expect(screen.queryByTestId('experience-conflict')).toBeNull();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });
});

describe('changes made while a save is on its way', () => {
  it('stay, unsaved, and the next save names the new version', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    const put = gate();
    server.beforePut = put.wait;
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    fireEvent.click(screen.getByLabelText('Gallery'));
    await act(async () => put.open());
    await screen.findByText(/Save again to include/);
    expect(server.blueprint.detail.showGallery).toBe(true);
    expect(screen.getByLabelText('Gallery')).not.toBeChecked();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    save();
    await saved();
    expect(server.puts).toHaveLength(2);
    expect(server.blueprint).toMatchObject({ motion: { tempo: 'QUICK' }, detail: { showGallery: false } });
  });

  it('stay on screen when that save turns out to conflict', async () => {
    const { server } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    const put = gate();
    server.beforePut = put.wait;
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    fireEvent.click(screen.getByLabelText('Gallery'));
    server.elsewhere(withTempo('RELAXED'));
    await act(async () => put.open());
    const notice = await conflict();
    expect(within(notice).getAllByRole('listitem')).toHaveLength(2);
    isTempo('Quick');
    expect(screen.getByLabelText('Gallery')).not.toBeChecked();
  });

  it('a save refused after the page was left is told, not lost silently', async () => {
    const stop = vi.spyOn(toast, 'stop').mockImplementation(() => {});
    const { server, view } = setup();
    await loaded();
    fireEvent.click(tempo('Quick'));
    const put = gate();
    server.beforePut = put.wait;
    save();
    await waitFor(() => expect(server.puts).toHaveLength(1));
    server.elsewhere(withTempo('RELAXED'));
    view.unmount();
    put.open();
    await waitFor(() => expect(stop).toHaveBeenCalledWith('Your last Experience settings were not saved', expect.anything()));
    expect(server.blueprint.motion.tempo).toBe('RELAXED');
  });
});
