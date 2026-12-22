import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import ExperienceLivePreview from '@/components/ExperienceLivePreview';

const blueprint = {
  preset: 'DINING_JOURNEY',
  navigation: { mode: 'CONTEXTUAL', showProgress: true },
  detail: { presentation: 'DISH_DOSSIER', showGallery: true, showSpecifications: true, showOptions: true, showQuantity: true },
  customerContext: { enabled: true, tableNumber: true, serviceMode: true, passenger: false },
  commit: { style: 'PAPER_RIP', persistentTray: true },
  motion: { tempo: 'BALANCED' },
};

const products = [{
  id: 'dish-1',
  name: 'Jollof + grilled fish',
  priceGhs: '140.00',
  priceUsdc: 14,
  imageUrls: ['https://example.com/jollof.jpg'],
  preparationMins: 18,
  calorieCount: 620,
  variants: [{ id: 'large', name: 'Large', priceDeltaGhs: '20.00' }],
  modifierGroups: [{ name: 'Sauce', required: false, options: [{ id: 'pepper', name: 'Pepper', priceDeltaGhs: '10.00' }] }],
  isActive: true,
  isAvailable: true,
}];

describe('ExperienceLivePreview', () => {
  it('uses the merchant record rather than synthetic simulator copy', () => {
    render(<ExperienceLivePreview blueprint={blueprint} category="RESTAURANT" products={products} />);

    expect(screen.getByText('Jollof + grilled fish')).toBeInTheDocument();
    expect(screen.queryByText('Peppered chicken')).not.toBeInTheDocument();
    expect(screen.getByText(/1 live records available/)).toBeInTheDocument();
  });

  it('walks the real item through detail and commit while honoring configured controls', () => {
    render(<ExperienceLivePreview blueprint={blueprint} category="RESTAURANT" products={products} />);

    fireEvent.click(screen.getByRole('button', { name: /Jollof \+ grilled fish/i }));
    expect(screen.getByText('Preparation')).toBeInTheDocument();
    expect(screen.getByText('Options')).toBeInTheDocument();
    expect(screen.getByText('Quantity')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Large/i }));
    fireEvent.click(screen.getByRole('button', { name: /Pepper/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));

    // (140 + 20 + 10) for two, in the server's cedi figures: nothing converted.
    expect(screen.getByText('GH₵ 340.00')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$|USDC|≈/);
    fireEvent.click(screen.getByRole('button', { name: /Preview Tear into tray/i }));
    expect(screen.getByRole('button', { name: /^Tear into tray$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Tear into tray$/i }));
    expect(screen.getByText('Added to the tray')).toBeInTheDocument();
  });

  it('has no total, not a smaller one, when a chosen option has only an unlabelled older price change', () => {
    const older = [{ ...products[0], variants: [{ id: 'large', name: 'Large', priceDelta: 2 }] }];
    render(<ExperienceLivePreview blueprint={blueprint} category="RESTAURANT" products={older} />);

    fireEvent.click(screen.getByRole('button', { name: /Jollof \+ grilled fish/i }));
    fireEvent.click(screen.getByRole('button', { name: /Large/i }));
    expect(screen.getByText(/Large · price change —/)).toBeInTheDocument();
    expect(screen.queryByText(/GH₵ 140\.00/)).not.toBeInTheDocument(); // the decision figure is a dash
    expect(document.body.textContent).not.toMatch(/\$|USDC|≈/);
  });

  it('removes optional detail controls when the blueprint hides them', () => {
    render(
      <ExperienceLivePreview
        blueprint={{ ...blueprint, detail: { ...blueprint.detail, showGallery: false, showSpecifications: false, showOptions: false, showQuantity: false } }}
        category="RESTAURANT"
        products={products}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Jollof \+ grilled fish/i }));
    expect(screen.queryByText('Preparation')).not.toBeInTheDocument();
    expect(screen.queryByText('Options')).not.toBeInTheDocument();
    expect(screen.queryByText('Quantity')).not.toBeInTheDocument();
  });

  it('uses authoritative room records for building previews', () => {
    render(
      <ExperienceLivePreview
        blueprint={{ ...blueprint, preset: 'BUILDING_WALK' }}
        category="HOTEL"
        rooms={[{ id: 'room-7', roomNumber: '407', floor: 4, roomType: 'Executive', status: 'AVAILABLE' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Room 407/i }));
    expect(screen.getByText('Floor')).toBeInTheDocument();
    expect(screen.getByText('Executive')).toBeInTheDocument();
  });

  const open = (change, props = {}) => {
    const next = structuredClone(blueprint);
    change?.(next);
    return <ExperienceLivePreview blueprint={next} category="FOOD_BEVERAGE" products={products} {...props} />;
  };

  it('counts one, at the plain price, once the quantity and options are hidden', () => {
    const view = render(open());
    fireEvent.click(screen.getByRole('button', { name: /Jollof \+ grilled fish/i }));
    fireEvent.click(screen.getByRole('button', { name: /Large/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    expect(screen.getByText('GH₵ 320.00')).toBeInTheDocument();

    view.rerender(open((b) => { b.detail.showQuantity = false; }));
    expect(screen.getByText('GH₵ 160.00')).toBeInTheDocument();
    view.rerender(open((b) => { b.detail.showQuantity = false; b.detail.showOptions = false; }));
    expect(screen.getByText('GH₵ 140.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Tear into tray$/i }));
    expect(screen.getByText('GH₵ 140.00 · 1 item')).toBeInTheDocument();
  });

  it('says the app keeps the choices when a dish cannot be ordered without them', () => {
    const hide = (b) => { b.detail.showOptions = false; };
    const view = render(open(hide));
    fireEvent.click(screen.getByRole('button', { name: /Jollof \+ grilled fish/i }));
    expect(screen.getByText(/Customers still see sizes and choices/)).toBeInTheDocument();
    view.rerender(open(hide, { products: [{ ...products[0], variants: [] }] }));
    expect(screen.queryByText(/Customers still see sizes and choices/)).not.toBeInTheDocument();
  });

  it('shows what the customer is asked, for the switches that are on', () => {
    const view = render(open());
    expect(screen.getByText('Dine-in or takeaway · Table number')).toBeInTheDocument();
    view.rerender(open((b) => { b.customerContext.serviceMode = false; }));
    expect(screen.getByText('Table number')).toBeInTheDocument();
    view.rerender(open((b) => { b.customerContext.enabled = false; }));
    expect(screen.queryByText('Asked of the customer')).not.toBeInTheDocument();
  });

  it('paces the preview by the chosen tempo', () => {
    const view = render(open());
    const pace = () => screen.getByTestId('experience-preview-stage').style.animation;
    const balanced = pace();
    view.rerender(open((b) => { b.motion.tempo = 'QUICK'; }));
    const quick = pace();
    view.rerender(open((b) => { b.motion.tempo = 'RELAXED'; }));
    expect(new Set([balanced, quick, pace()]).size).toBe(3);
  });

  it('tells the two retail commit styles apart', () => {
    const shop = (style) => <ExperienceLivePreview category="RETAIL" products={products} blueprint={{ ...blueprint, preset: 'SHOP_FLOOR', commit: { style, persistentTray: true } }} />;
    const view = render(shop('LIFT_INTO_TRAY'));
    fireEvent.click(screen.getByRole('button', { name: /Jollof/i }));
    expect(screen.getByRole('button', { name: /^Lift into bag$/ })).toBeInTheDocument();
    view.rerender(shop('MATERIAL'));
    expect(screen.getByRole('button', { name: /^Add to bag$/ })).toBeInTheDocument();
  });

  it('names a trip by its route and shows the vehicle the server sent', () => {
    const trip = { id: 'trip-1', origin: 'Accra', destination: 'Kumasi', status: 'SCHEDULED', fareGhs: '90.00', vehicle: { type: 'BUS', make: 'Toyota', model: 'Coaster' } };
    render(<ExperienceLivePreview category="LOGISTICS" trips={[trip]} blueprint={{ ...blueprint, preset: 'TRAVEL_JOURNEY' }} />);
    fireEvent.click(screen.getByRole('button', { name: /Accra → Kumasi/ }));
    expect(screen.getByRole('heading', { name: 'Accra → Kumasi' })).toBeInTheDocument();
    expect(screen.getByText('Toyota Coaster')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Room/);
  });
});
