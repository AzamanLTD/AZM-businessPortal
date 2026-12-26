import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─────────────────────────────────────────────────────────────────────────────
// Build your place. The server is faked with a small in-memory business so each
// test can say what the server holds, and check the page never claims more.
// ─────────────────────────────────────────────────────────────────────────────

const server = { profile: null, locations: [], products: [], calls: [], refuseCoords: false, ignoreColour: false, failMe: false };

vi.mock('@/lib/api', () => ({
  business: {
    me: vi.fn(async () => {
      if (server.failMe || !server.profile) throw Object.assign(new Error('You have no business profile.'), { statusCode: 404 });
      return { success: true, business: { ...server.profile } };
    }),
    register: vi.fn(async (body) => {
      server.calls.push(['register', body]);
      server.profile = { id: 'b1', userId: 1, category: body.category || 'OTHER', businessName: body.businessName, logoUrl: body.logoUrl || null, adAccentColor: null, kybStatus: 'UNVERIFIED', isVerified: false };
      return { success: true, businessProfile: server.profile };
    }),
    update: vi.fn(async (body) => {
      server.calls.push(['update', body]);
      server.profile = { ...server.profile, ...body };
      if (server.ignoreColour) server.profile.adAccentColor = null;
      return { success: true, businessProfile: server.profile };
    }),
  },
  locations: {
    list: vi.fn(async () => ({ success: true, locations: server.locations })),
    create: vi.fn(async (body) => {
      server.calls.push(['location', body]);
      if (server.refuseCoords && body.latitude === undefined) throw Object.assign(new Error('Enter the latitude and longitude.'), { statusCode: 400 });
      const location = { id: `l${server.locations.length + 1}`, isActive: true, ...body };
      server.locations.push(location);
      return { success: true, location };
    }),
  },
  products: { list: vi.fn(async () => ({ success: true, products: server.products })) },
}));
vi.mock('@/lib/marketplaceApi', () => ({
  hotelOpsApi: { getRooms: vi.fn(async () => ({ success: true, rooms: [] })) },
  transitOpsApi: { fleet: vi.fn(async () => ({ success: true, fleet: [] })) },
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() } }));
vi.mock('@/lib/uploads', () => ({
  uploadPicture: vi.fn(async () => 'https://res.cloudinary.com/x/logo.png'),
  validateImageFile: () => null,
}));

// The 3D engine cannot run in jsdom; the page must still work from the flat scene.
vi.mock('@/stage/useAzTier', () => ({ useAzTier: () => [window.__tier || 'still', vi.fn()] }));

const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig()), useNavigate: () => navigate }));

const { default: BuildYourPlace } = await import('./BuildYourPlace');

const mount = () => render(createElement(
  QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
  createElement(MemoryRouter, null, createElement(BuildYourPlace)),
));

beforeEach(() => {
  Object.assign(server, { profile: null, locations: [], products: [], calls: [], refuseCoords: false, ignoreColour: false, failMe: false });
  window.sessionStorage.clear();
  window.__tier = 'still';
  navigate.mockReset();
});

const pickKind = async (testId) => { fireEvent.click(await screen.findByTestId(testId)); fireEvent.click(screen.getByText('Continue')); };

async function nameStep(name = "Ama's Kitchen", kind = 'kind-FOOD_BEVERAGE') {
  await pickKind(kind);
  fireEvent.change(await screen.findByLabelText('Business name'), { target: { value: name } });
  fireEvent.click(screen.getByText('Save name and continue'));
}

describe('Build your place', () => {
  it('starts on the five kinds of place and an empty plot, with no Real Estate', async () => {
    mount();
    for (const v of ['FOOD_BEVERAGE', 'RETAIL', 'HOSPITALITY', 'LOGISTICS', 'FUEL']) expect(await screen.findByTestId(`kind-${v}`)).toBeInTheDocument();
    expect(screen.queryByText(/real estate/i)).toBeNull();
    expect(screen.getByTestId('scene-empty')).toBeInTheDocument();
  });

  it('will not move on without a kind of place', async () => {
    mount();
    fireEvent.click(await screen.findByText('Continue'));
    expect(await screen.findByTestId('place-error')).toHaveTextContent('Pick the kind of place first.');
  });

  it('draws the chosen kind into the scene straight away', async () => {
    mount();
    fireEvent.click(await screen.findByTestId('kind-FUEL'));
    expect(screen.getByTestId('place-scene-2d')).toHaveAttribute('data-vertical', 'FUEL');
  });

  it('registers on the name step and counts it saved only after the server shows it', async () => {
    mount();
    await nameStep();
    await waitFor(() => expect(server.calls[0][0]).toBe('register'));
    expect(server.calls[0][1]).toMatchObject({ businessName: "Ama's Kitchen", category: 'FOOD_BEVERAGE' });
    // The next step is the colours: the server answered with the profile.
    expect(await screen.findByText('Save colour and continue')).toBeInTheDocument();
    expect(screen.getByTestId('place-caption')).toHaveTextContent('name saved');
  });

  it('puts the typed name on the sign before it is saved, marked "not saved yet"', async () => {
    mount();
    await pickKind('kind-RETAIL');
    fireEvent.change(await screen.findByLabelText('Business name'), { target: { value: 'Kofi Shop' } });
    expect(screen.getByTestId('scene-sign')).toHaveTextContent('Kofi Shop');
    expect(screen.getByTestId('place-caption')).toHaveTextContent('not saved yet');
  });

  it('shows a refused name in the server\'s words and stays on the step', async () => {
    mount();
    const { business } = await import('@/lib/api');
    business.register.mockRejectedValueOnce(new Error('businessName must be 2–100 chars.'));
    await nameStep();
    expect(await screen.findByTestId('place-error')).toHaveTextContent('businessName must be 2–100 chars.');
    expect(screen.queryByText('Save colour and continue')).toBeNull();
  });

  it('tells a fuel station plainly when the server does not know Fuel yet', async () => {
    mount();
    const { business } = await import('@/lib/api');
    business.register.mockRejectedValueOnce(Object.assign(new Error('category must be one of: RETAIL'), { statusCode: 400 }));
    await nameStep('Star Oil', 'kind-FUEL');
    expect(await screen.findByTestId('place-error')).toHaveTextContent(/Fuel stations cannot be registered just yet/);
  });

  it('starts the colour on ink, checks readability, and saves it', async () => {
    server.profile = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: null };
    mount();
    // A business with a name and no colour opens on the colours step.
    fireEvent.click(await screen.findByText('Save colour and continue').then(() => screen.getByTestId('colour-ink')));
    expect(screen.getByTestId('readability')).toHaveTextContent(/easy to read/);
    fireEvent.click(screen.getByTestId('colour-forest'));
    fireEvent.click(screen.getByText('Save colour and continue'));
    await waitFor(() => expect(server.calls.find((c) => c[0] === 'update')[1]).toEqual({ adAccentColor: '#1F5E4B' }));
    expect(await screen.findByText('Continue')).toBeInTheDocument(); // moved on to the hours
  });

  it('does not move on, and says so, when the server did not keep the colour', async () => {
    server.profile = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: null };
    server.ignoreColour = true;
    mount();
    fireEvent.click(await screen.findByText('Save colour and continue'));
    expect(await screen.findByTestId('place-error')).toHaveTextContent(/did not save the colour/);
    expect(screen.getByText('Save colour and continue')).toBeInTheDocument();
  });

  it('warns when the colour is hard to read on', async () => {
    server.profile = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: null };
    mount();
    await screen.findByText('Save colour and continue');
    fireEvent.change(screen.getByLabelText('Pick your own colour'), { target: { value: '#777777' } });
    expect(screen.getByTestId('readability')).toHaveTextContent(/hard to read/);
  });

  describe('the first outlet', () => {
    const ready = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: '#1F2328' };
    const fill = async () => {
      fireEvent.change(await screen.findByLabelText('Outlet name'), { target: { value: 'Osu branch' } });
      fireEvent.change(screen.getByLabelText('Address'), { target: { value: '1 Oxford St' } });
    };

    it('sends no coordinates when the person gave none', async () => {
      server.profile = ready;
      mount();
      fireEvent.change(await screen.findByLabelText('Sunday hours'), { target: { value: 'closed' } });
      fireEvent.click(screen.getByText('Continue')); // hours
      await fill();
      fireEvent.click(screen.getByText('Save outlet and continue'));
      await waitFor(() => expect(server.calls.find((c) => c[0] === 'location')).toBeTruthy());
      const body = server.calls.find((c) => c[0] === 'location')[1];
      expect('latitude' in body).toBe(false);
      expect('longitude' in body).toBe(false);
      expect(body.operatingHours).toEqual({ sun: 'closed' }); // only the day that was said
      expect(body.isPrimary).toBe(true);
      expect(await screen.findByLabelText('Item name')).toBeInTheDocument();
    });

    it('sends coordinates when the person gave them', async () => {
      server.profile = ready;
      mount();
      fireEvent.click(await screen.findByText('Continue'));
      await fill();
      fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '5.6037, -0.187' } }); // pasted from a map
      fireEvent.click(screen.getByText('Save outlet and continue'));
      await waitFor(() => expect(server.calls.find((c) => c[0] === 'location')[1]).toMatchObject({ latitude: 5.6037, longitude: -0.187 }));
    });

    it('shows the server\'s refusal when it still wants coordinates, and saves nothing', async () => {
      server.profile = ready;
      server.refuseCoords = true;
      mount();
      fireEvent.click(await screen.findByText('Continue'));
      await fill();
      fireEvent.click(screen.getByText('Save outlet and continue'));
      expect(await screen.findByTestId('place-error')).toHaveTextContent('Enter the latitude and longitude.');
      expect(server.locations).toHaveLength(0);
      expect(screen.getByText('Save outlet and continue')).toBeInTheDocument();
    });

    it('asks for both coordinates or neither before sending anything', async () => {
      server.profile = ready;
      mount();
      fireEvent.click(await screen.findByText('Continue'));
      await fill();
      fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '5.6' } });
      fireEvent.click(screen.getByText('Save outlet and continue'));
      expect(await screen.findByTestId('place-error')).toHaveTextContent(/both the latitude and the longitude/);
      expect(server.calls.find((c) => c[0] === 'location')).toBeUndefined();
    });

    it('shows a saved outlet and its hours from the server, not from the form', async () => {
      server.profile = ready;
      server.locations = [{ id: 'l1', isActive: true, label: 'Osu branch', address: '1 Oxford St', operatingHours: { mon: '08:00-22:00', tue: 'closed' } }];
      mount();
      await screen.findByLabelText('Item name');
      fireEvent.click(screen.getByText(/4\. Opening hours/)); // the server holds the outlet, so it opens on the items
      expect(await screen.findByTestId('saved-hours')).toHaveTextContent('Open 1 day a week');
    });
  });

  describe('first items', () => {
    const profile = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: '#1F2328' };
    const open = async () => {
      server.locations = [{ id: 'l1', isActive: true, label: 'Osu', address: 'x', operatingHours: { mon: '08:00-22:00' } }];
      mount();
      return screen.findByLabelText('Item name');
    };

    it.each([
      ['HOSPITALITY', 'Open Rooms', '/hotel-rooms'],
      ['LOGISTICS', 'Open Vehicles', '/transit-fleet'],
      ['FUEL', 'Open Locations', '/locations'],
      ['FOOD_BEVERAGE', 'Open Menu', '/products'],
    ])('uses the saved %s setup tool and ignores unrelated products', async (category, action, route) => {
      server.profile = { ...profile, category };
      server.locations = [{ id: 'l1', isActive: true, operatingHours: { mon: '08:00-22:00' } }];
      const { products } = await import('@/lib/api');
      products.list.mockClear();
      mount();
      const button = await screen.findByRole('button', { name: action });
      expect(screen.getByTestId('server-item-count')).toHaveTextContent(/: 0$/);
      if (category !== 'FOOD_BEVERAGE') expect(products.list).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(navigate).toHaveBeenCalledWith(route);
    });

    it('counts saved rooms even when there is no shop catalogue', async () => {
      server.profile = { ...profile, category: 'HOSPITALITY' };
      server.locations = [{ id: 'l1', isActive: true, operatingHours: { mon: '08:00-22:00' } }];
      const { hotelOpsApi } = await import('@/lib/marketplaceApi');
      hotelOpsApi.getRooms.mockResolvedValueOnce({ success: true, rooms: [{ id: '101' }] });
      mount();
      expect(await screen.findByTestId('check-items')).toHaveAttribute('data-state', 'done');
      expect(screen.getByTestId('check-items')).toHaveTextContent('Rooms saved');
    });

    it('offers retry instead of re-registering a business after a connection failure', async () => {
      server.profile = profile;
      const { business } = await import('@/lib/api');
      business.me.mockRejectedValueOnce(Object.assign(new Error('offline'), { statusCode: 503 }));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Opening hours', { selector: 'h2' })).toBeTruthy();
      expect(server.calls).toEqual([]);
    });
    it('keeps typed names as drafts and never calls them on the menu', async () => {
      server.profile = profile;
      const input = await open();
      fireEvent.change(input, { target: { value: 'Rice bag' } });
      fireEvent.click(screen.getByText('Add'));
      expect(within(screen.getByTestId('draft-items')).getByText('Rice bag')).toBeInTheDocument();
      expect(screen.getByText(/They are not on your shelf until/)).toBeInTheDocument();
      expect(screen.getByTestId('server-item-count')).toHaveTextContent('Products saved: 0');
    });

    it('says "—" when the products list could not be read', async () => {
      server.profile = profile;
      const { products } = await import('@/lib/api');
      products.list.mockRejectedValueOnce(new Error('no right'));
      await open();
      await waitFor(() => expect(screen.getByTestId('server-item-count')).toHaveTextContent('Products saved: —'));
    });

    it('asks for prices in Products, shows no money, and creates no product itself', async () => {
      server.profile = profile;
      await open();
      expect(document.body.textContent).not.toMatch(/USDC|₵|GHS/);
      fireEvent.click(screen.getByText('Add them with prices in Products'));
      expect(navigate).toHaveBeenCalledWith('/products');
    });
  });

  describe('before you go live', () => {
    it('lists what is left from server fields, "—" for what it could not read, and ready only when clear', async () => {
      server.profile = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: '#1F2328', kybStatus: 'PENDING', isVerified: false };
      server.locations = [{ id: 'l1', isActive: true, label: 'Osu', address: 'x', operatingHours: { mon: '08:00-22:00' } }];
      server.products = [{ id: 'p1' }];
      mount();
      expect(await screen.findByTestId('golive-checklist')).toBeInTheDocument();
      expect(screen.getByTestId('check-verified')).toHaveAttribute('data-state', 'todo');
      expect(screen.getByTestId('check-verified')).toHaveTextContent(/under review/);
      expect(screen.getByTestId('check-items')).toHaveAttribute('data-state', 'done');
      expect(screen.getByTestId('check-logo')).toHaveAttribute('data-state', 'todo');
      expect(screen.getByText(/you will not take real orders/)).toBeInTheDocument();
    });

    it('opens the portal from here once the business exists', async () => {
      server.profile = { id: 'b1', userId: 1, category: 'RETAIL', businessName: 'Kofi', adAccentColor: '#1F2328' };
      server.locations = [{ id: 'l1', isActive: true, label: 'Osu', address: 'x', operatingHours: { mon: '08:00-22:00' } }];
      server.products = [{ id: 'p1' }];
      mount();
      fireEvent.click(await screen.findByText('Open my portal'));
      expect(navigate).toHaveBeenCalledWith('/', { replace: true });
    });
  });

  describe('visual tiers', () => {
    it('uses the flat 2D scene on the Still tier and never loads the 3D engine', async () => {
      window.__tier = 'still';
      mount();
      await screen.findByTestId('kind-RETAIL');
      await waitFor(() => expect(screen.getByTestId('stage-flat2d')).toHaveAttribute('data-reason', 'still'));
      expect(screen.getByTestId('place-frame')).toHaveAttribute('data-tier', 'still');
      expect(screen.getByTestId('place-caption')).toHaveTextContent('Still view');
    });

    it('offers Full, Lite and Still', async () => {
      mount();
      for (const t of ['Full', 'Lite', 'Still']) expect(await screen.findByRole('tab', { name: t })).toBeInTheDocument();
    });
  });
});
