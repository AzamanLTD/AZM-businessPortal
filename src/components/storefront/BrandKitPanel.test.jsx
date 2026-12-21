import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrandKitPanel from './BrandKitPanel';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  refreshProfile: vi.fn(),
  may: vi.fn(() => true),
  pixels: vi.fn(),
  auth: { bizProfile: { adAccentColor: null }, isAdminView: false },
}));

vi.mock('@/lib/api', () => ({ business: { update: (...a) => mocks.update(...a) } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ ...mocks.auth, refreshProfile: mocks.refreshProfile }) }));
vi.mock('@/lib/growthShared', () => ({
  useMay: () => ({ ready: true, unknown: false, may: mocks.may, isOwner: false }),
  plainError: (e, fb) => e?.message || fb,
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn() } }));
vi.mock('@/lib/brandKit', async (orig) => ({ ...(await orig()), readLogoPixels: (...a) => mocks.pixels(...a) }));
vi.mock('@/components/instrument', () => ({
  // eslint-disable-next-line no-unused-vars
  Button: ({ icon, iconOnly, variant, size, children, ...p }) => <button type="button" {...p}>{children}</button>,
  Tag: ({ children }) => <span>{children}</span>,
  Dialog: ({ children, title }) => <div role="dialog" aria-label={title}>{children}</div>,
}));

function picture(runs) {
  const px = [];
  for (const [hex, n] of runs) {
    const v = parseInt(hex.slice(1), 16);
    for (let i = 0; i < n; i += 1) px.push((v >> 16) & 255, (v >> 8) & 255, v & 255, 255);
  }
  return { data: Uint8ClampedArray.from(px), width: px.length / 4, height: 1 };
}
const choose = async () => {
  fireEvent.change(screen.getByTestId('brand-logo-input'), { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } });
  await screen.findByTestId('brand-checks');
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.may.mockReturnValue(true);
  mocks.auth = { bizProfile: { adAccentColor: null }, isAdminView: false };
});

describe('BrandKitPanel', () => {
  it('proposes colours from the logo and checks them, before anything is saved', async () => {
    mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#f5c400', 300]]));
    render(<BrandKitPanel onClose={() => {}} />);
    expect(screen.getByTestId('brand-current')).toHaveTextContent('—');
    await choose();
    expect(screen.getByTestId('brand-primary')).toHaveTextContent('#f5c400');
    expect(screen.getByTestId('check-primary-text-light')).toHaveAttribute('data-pass', 'false');
    expect(screen.getByTestId('brand-flagged')).toBeInTheDocument();
    expect(screen.queryByTestId('brand-saved')).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('saves only adAccentColor and says saved once the server holds it', async () => {
    mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#1f5fd0', 300]]));
    mocks.update.mockResolvedValue({});
    mocks.refreshProfile.mockResolvedValue({ business: { adAccentColor: '#1F5FD0' } });
    render(<BrandKitPanel onClose={() => {}} />);
    await choose();
    fireEvent.click(screen.getByTestId('brand-save'));
    await screen.findByTestId('brand-saved');
    expect(mocks.update).toHaveBeenCalledWith({ adAccentColor: '#1f5fd0' });
  });

  it('does not say saved when the server refuses', async () => {
    mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#1f5fd0', 300]]));
    mocks.update.mockRejectedValue(new Error('Not allowed.'));
    render(<BrandKitPanel onClose={() => {}} />);
    await choose();
    fireEvent.click(screen.getByTestId('brand-save'));
    expect(await screen.findByTestId('brand-save-error')).toHaveTextContent('Not allowed.');
    expect(screen.queryByTestId('brand-saved')).toBeNull();
  });

  it('does not say saved when the profile read back does not hold the colour', async () => {
    mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#1f5fd0', 300]]));
    mocks.update.mockResolvedValue({});
    mocks.refreshProfile.mockResolvedValue({ business: { adAccentColor: null } });
    render(<BrandKitPanel onClose={() => {}} />);
    await choose();
    fireEvent.click(screen.getByTestId('brand-save'));
    await screen.findByTestId('brand-save-error');
    expect(screen.queryByTestId('brand-saved')).toBeNull();
  });

  it('refuses a colour nothing can be read on, and offers a readable one', async () => {
    mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#777777', 300]]));
    render(<BrandKitPanel onClose={() => {}} />);
    await choose();
    // A grey logo has no colour to take; the owner picks one by hand.
    fireEvent.change(screen.getByLabelText('Primary colour'), { target: { value: '#777777' } });
    expect(screen.getByTestId('brand-refused')).toBeInTheDocument();
    expect(screen.getByTestId('brand-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('brand-use-readable'));
    await waitFor(() => expect(screen.getByTestId('brand-save')).not.toBeDisabled());
  });

  it('cannot save without the right to manage settings', async () => {
    mocks.may.mockReturnValue(false);
    mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#1f5fd0', 300]]));
    render(<BrandKitPanel onClose={() => {}} />);
    await choose();
    expect(screen.getByTestId('brand-save')).toBeDisabled();
    expect(screen.getByTestId('brand-locked')).toBeInTheDocument();
    expect(mocks.may).toHaveBeenCalledWith('settings.manage');
  });

  it('shows the reason when the picture cannot be read', async () => {
    mocks.pixels.mockRejectedValue(new Error('That picture could not be opened.'));
    render(<BrandKitPanel onClose={() => {}} />);
    fireEvent.change(screen.getByTestId('brand-logo-input'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
    expect(await screen.findByText('That picture could not be opened.')).toBeInTheDocument();
  });
});

it.each([true, false])('requires all three brand colours to match on readback (%s)', async matches => {
  mocks.pixels.mockResolvedValue(picture([['#ffffff', 700], ['#1f5fd0', 300]]));
  let submitted;
  mocks.update.mockImplementation(async patch => { submitted = patch; });
  mocks.refreshProfile.mockImplementation(async () => ({ business: matches ? submitted : { ...submitted, brandNeutralColor: null } }));
  render(<BrandKitPanel onClose={() => {}} />);
  await choose();
  fireEvent.click(screen.getByTestId('brand-save-all'));
  await screen.findByTestId(matches ? 'brand-saved' : 'brand-save-error');
  expect(submitted).toEqual({ adAccentColor: '#1f5fd0', brandAccentColor: expect.stringMatching(/^#[a-f0-9]{6}$/), brandNeutralColor: expect.stringMatching(/^#[a-f0-9]{6}$/) });
  if (!matches) expect(screen.queryByTestId('brand-saved')).toBeNull();
});

describe('Ride vehicle livery', () => {
  it('keeps vehicle settings out of the restaurant brand kit', () => {
    mocks.auth.bizProfile = { category: 'FOOD_BEVERAGE', businessName: 'The Kitchen' };
    render(<BrandKitPanel onClose={() => {}} />);
    expect(screen.queryByTestId('livery')).toBeNull();
  });
  it('previews the saved brand accent and the business name, and follows the typed name', () => {
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun', brandAccentColor: '#126495' };
    render(<BrandKitPanel onClose={() => {}} />);
    expect(screen.getByTestId('livery-color')).toHaveTextContent('#126495');
    expect(screen.getByTestId('livery-printed-name')).toHaveTextContent('VIP JEOUN');
    fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: 'Jeoun' } });
    expect(screen.getByTestId('livery-printed-name')).toHaveTextContent('JEOUN');
    expect(screen.getByTestId('livery-count')).toHaveTextContent('5/24');
  });

  it('shows no livery colour when neither brand accent nor ad tint is set', () => {
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun' };
    render(<BrandKitPanel onClose={() => {}} />);
    expect(screen.getByTestId('livery-color')).toHaveTextContent('—');
  });

  it('saves the livery name and says saved once the server confirms it', async () => {
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun', brandAccentColor: '#126495' };
    mocks.update.mockResolvedValue({});
    mocks.refreshProfile.mockResolvedValue({ business: { rideLiveryName: 'Jeoun' } });
    render(<BrandKitPanel onClose={() => {}} />);
    fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: 'Jeoun' } });
    fireEvent.click(screen.getByTestId('livery-save'));
    await screen.findByTestId('livery-saved');
    expect(mocks.update).toHaveBeenCalledWith({ rideLiveryName: 'Jeoun' });
  });

  it('clears the name by sending null when the field is emptied', async () => {
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun', brandAccentColor: '#126495', rideLiveryName: 'Old' };
    mocks.update.mockResolvedValue({});
    mocks.refreshProfile.mockResolvedValue({ business: { rideLiveryName: null } });
    render(<BrandKitPanel onClose={() => {}} />);
    expect(screen.getByTestId('livery-name-input')).toHaveValue('Old');
    fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('livery-save'));
    await screen.findByTestId('livery-saved');
    expect(mocks.update).toHaveBeenCalledWith({ rideLiveryName: null });
  });

  it('does not say saved when the server does not confirm the name', async () => {
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun', brandAccentColor: '#126495' };
    mocks.update.mockResolvedValue({});
    mocks.refreshProfile.mockResolvedValue({ business: { rideLiveryName: 'something else' } });
    render(<BrandKitPanel onClose={() => {}} />);
    fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: 'Jeoun' } });
    fireEvent.click(screen.getByTestId('livery-save'));
    await screen.findByTestId('livery-error');
    expect(screen.queryByTestId('livery-saved')).toBeNull();
  });

  it('cannot save the livery name without the right to manage settings', () => {
    mocks.may.mockReturnValue(false);
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun', brandAccentColor: '#126495' };
    render(<BrandKitPanel onClose={() => {}} />);
    fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: 'Jeoun' } });
    expect(screen.getByTestId('livery-name-input')).toBeDisabled();
    expect(screen.getByTestId('livery-save')).toBeDisabled();
  });

  it('disables save until the name actually changes', () => {
    mocks.auth.bizProfile = { category: 'LOGISTICS', businessName: 'VIP Jeoun', brandAccentColor: '#126495', rideLiveryName: 'Jeoun' };
    render(<BrandKitPanel onClose={() => {}} />);
    expect(screen.getByTestId('livery-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: 'Jeoun Lines' } });
    expect(screen.getByTestId('livery-save')).not.toBeDisabled();
  });
});

it('lets a shop edit an existing palette without uploading a logo', async () => {
  mocks.auth.bizProfile = { adAccentColor: '#003948', brandAccentColor: '#248055', brandNeutralColor: '#ffeedd' };
  render(<BrandKitPanel onClose={() => {}} />);
  fireEvent.click(screen.getByTestId('brand-manual'));
  expect(screen.getByLabelText('Neutral colour')).toHaveValue('#ffeedd');
  expect(screen.getByLabelText('Primary colour')).toHaveValue('#003948');
  fireEvent.change(screen.getByLabelText('Accent colour'), { target: { value: '#014327' } });
  expect(screen.getByLabelText('Accent colour')).toHaveValue('#014327');
  fireEvent.click(screen.getByTestId('brand-manual'));
  expect(screen.getByLabelText('Accent colour')).toHaveValue('#248055');
  expect(mocks.pixels).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it('previews the retained accent and the proposed accent separately before saving exact colours', async () => {
  mocks.auth.bizProfile = { id: 'shop', businessName: 'Accra Market', adAccentColor: '#003948', brandAccentColor: '#248055', brandNeutralColor: '#ffeedd' };
  render(<BrandKitPanel onClose={() => {}} />);
  fireEvent.click(screen.getByTestId('brand-manual'));
  const accent = screen.getByLabelText('Accent hex code');
  fireEvent.change(accent, { target: { value: '#FF' } });
  expect(accent).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByTestId('brand-save-all')).toBeDisabled();
  fireEvent.change(accent, { target: { value: 'Fc0' } });
  const preview = screen.getByRole('group', { name: 'Brand colour preview' });
  expect(preview).toHaveTextContent('#248055');
  expect(preview).toHaveTextContent('#ffcc00');
  expect(screen.getByLabelText('Accent colour')).toHaveValue('#ffcc00');
  expect(mocks.update).not.toHaveBeenCalled();
  const patch = { adAccentColor: '#003948', brandAccentColor: '#ffcc00', brandNeutralColor: '#ffeedd' };
  mocks.update.mockResolvedValueOnce({});
  mocks.refreshProfile.mockResolvedValueOnce({ business: { id: 'other', ...patch } });
  fireEvent.click(screen.getByTestId('brand-save-all'));
  await screen.findByTestId('brand-save-error');
  expect(mocks.update).toHaveBeenCalledWith(patch);
  expect(screen.queryByTestId('brand-saved')).toBeNull();
});

it('never confirms a cleared vehicle name when the profile read failed', async () => {
  mocks.auth.bizProfile = { category: 'LOGISTICS', rideLiveryName: 'A Line' };
  mocks.update.mockResolvedValueOnce({});
  mocks.refreshProfile.mockRejectedValueOnce(new Error('offline'));
  render(<BrandKitPanel onClose={() => {}} />);
  fireEvent.change(screen.getByTestId('livery-name-input'), { target: { value: '' } });
  fireEvent.click(screen.getByTestId('livery-save'));
  await screen.findByText(/could not be confirmed/);
  expect(screen.queryByTestId('livery-saved')).toBeNull();
});

it('matches the public renderer when a saved accent overrides the draft theme', async () => {
  const { default: Preview } = await import('./StorefrontPhonePreview');
  const theme = { tokenSet: { accent: '#003948' } };
  const preview = (hex) => <Preview editorMode theme={theme} draft={{ layoutJson: { tiles: [] } }} widgets={[]} business={{ businessName: 'Fresh', brandAccentColor: hex }} />;
  const { rerender } = render(preview('#ffcc00'));
  expect(screen.getByText('9:41').parentElement).toHaveStyle({ background: '#ffcc00', color: '#000000' });
  rerender(preview('bad colour'));
  expect(screen.getByText('9:41').parentElement).toHaveStyle({ background: '#003948', color: '#ffffff' });
  expect(theme.tokenSet.accent).toBe('#003948');
});
