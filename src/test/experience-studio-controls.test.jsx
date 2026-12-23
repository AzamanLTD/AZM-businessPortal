import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveExperience: vi.fn(),
  getExperience: vi.fn(),
  listProducts: vi.fn(),
}));

vi.mock('@/services/storefrontApi', () => ({
  storefrontApi: {
    getExperience: mocks.getExperience,
    saveExperience: mocks.saveExperience,
  },
}));

vi.mock('@/lib/api', () => ({
  productsFor: () => ({ list: mocks.listProducts }),
}));

import ExperienceStudio from '@/pages/ExperienceStudio';
import { AuthContext } from '@/lib/AuthContext';

const blueprint = {
  preset: 'DINING_JOURNEY',
  navigation: { mode: 'CONTEXTUAL', showProgress: true },
  detail: {
    presentation: 'DISH_DOSSIER',
    showGallery: true,
    showSpecifications: true,
    showOptions: true,
    showQuantity: true,
  },
  customerContext: { enabled: true, tableNumber: true, serviceMode: true, passenger: false },
  commit: { style: 'PAPER_RIP', persistentTray: true },
  motion: { tempo: 'BALANCED', reducedMotionSafe: true },
};

const response = {
  category: 'FOOD_BEVERAGE',
  blueprint,
  draftUpdatedAt: '2026-12-22T09:00:00.000Z',
  navigationModes: ['CONTEXTUAL', 'FLOOR_TRAVERSE', 'AISLE_TRAVERSE', 'JOURNEY_TIMELINE'],
  detailPresentations: ['MORPH', 'DISH_DOSSIER', 'PRODUCT_DOSSIER', 'ROOM_DOSSIER', 'SEAT_DOSSIER', 'SERVICE_DOSSIER'],
  motionTempos: ['RELAXED', 'BALANCED', 'QUICK'],
  commitStyles: ['MATERIAL', 'PAPER_RIP', 'LIFT_INTO_TRAY'],
};

const renderStudio = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={{ isAdminView: false, bizProfile: { id: 'biz-1' } }}>
        <ExperienceStudio />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
};

describe('ExperienceStudio commit controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getExperience.mockResolvedValue(response);
    mocks.saveExperience.mockImplementation(async (sent) => ({ blueprint: sent, draftUpdatedAt: '2026-12-22T09:01:00.000Z' }));
    mocks.listProducts.mockResolvedValue({ products: [] });
  });

  it('saves the room gallery mode used by flats and villas', async () => {
    mocks.getExperience.mockResolvedValueOnce({
      ...response, category: 'HOSPITALITY',
      blueprint: { ...blueprint, preset: 'BUILDING_WALK', navigation: { mode: 'FLOOR_TRAVERSE', showProgress: true } },
    });
    renderStudio();
    const gallery = await screen.findByRole('option', { name: 'Room gallery (flats and villas)' });
    expect(screen.getByRole('option', { name: 'Building by floor' }).selected).toBe(true);
    fireEvent.change(gallery.closest('select'), { target: { value: gallery.value } });
    expect(mocks.saveExperience).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
    await waitFor(() => expect(mocks.saveExperience).toHaveBeenCalledWith(
      expect.objectContaining({ navigation: { mode: 'CONTEXTUAL', showProgress: true } }),
      response.draftUpdatedAt,
    ));
  });

  it('restores the commit metaphor and persistent tray controls for the active preset', async () => {
    renderStudio();
    expect(await screen.findByText('Commit behavior')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Paper rip into tray/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Material commit/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Keep a persistent customer tray / bag')).toBeChecked();
  });

  it('changes the commit metaphor without mutating the backend until save', async () => {
    renderStudio();
    const material = await screen.findByRole('button', { name: /Material commit/i });
    fireEvent.click(material);
    expect(mocks.saveExperience).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
    await waitFor(() => expect(mocks.saveExperience).toHaveBeenCalledWith(
      expect.objectContaining({ commit: { style: 'MATERIAL', persistentTray: true } }),
      response.draftUpdatedAt,
    ));
  });

  it('lets the business turn off the persistent tray while keeping the commit metaphor', async () => {
    renderStudio();
    const tray = await screen.findByLabelText('Keep a persistent customer tray / bag');
    fireEvent.click(tray);
    expect(tray).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
    await waitFor(() => expect(mocks.saveExperience).toHaveBeenCalledWith(
      expect.objectContaining({ commit: { style: 'PAPER_RIP', persistentTray: false } }),
      response.draftUpdatedAt,
    ));
  });

  it('names unsaved changes until the server confirms them, and guards closing the window', async () => {
    const leaving = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    mocks.saveExperience.mockRejectedValueOnce(new Error('Internal server error'));
    renderStudio();
    fireEvent.click(await screen.findByRole('button', { name: /Material commit/i }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(leaving()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
    await screen.findByText(/Saved as a storefront draft/);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(leaving()).toBe(true);
  });

  it('turns off the separate context switches with the main one, keeping their settings', async () => {
    renderStudio();
    fireEvent.click(await screen.findByLabelText('Use contextual information when available'));
    expect(screen.getByLabelText('Offer table number for dine-in customers')).toBeDisabled();
    expect(screen.getByLabelText('Remember service mode (dine-in / takeaway)')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
    await waitFor(() => expect(mocks.saveExperience).toHaveBeenCalledWith(
      expect.objectContaining({ customerContext: { ...blueprint.customerContext, enabled: false } }),
      response.draftUpdatedAt,
    ));
  });
});
