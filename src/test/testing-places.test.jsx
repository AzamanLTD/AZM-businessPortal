import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api', () => ({ request }));
import TestingPlaces from '@/components/desk/TestingPlaces';

const KINDS = [['EAT', 'FOOD_BEVERAGE'], ['SHOP', 'RETAIL'], ['STAY', 'HOSPITALITY'], ['RIDE', 'LOGISTICS'], ['FUEL', 'FUEL']];
let made;
const list = () => ({ success: true, verticals: KINDS.map(([vertical, category]) => ({
  vertical, category, available: true, suggestedName: `Azaman Test ${vertical}`, takenDown: null,
  business: made[vertical] ? { id: `id-${vertical}`, bizId: `BIZ-${vertical}`, businessName: `Azaman Test ${vertical}` } : null,
})) });

beforeEach(() => { made = {}; request.mockReset(); });

describe('the testing businesses on the administrator\'s first page', () => {
  it('makes the five one after another; one refused does not stop the rest and is not called ready', async () => {
    request.mockImplementation(async (path, options) => {
      if (options?.method !== 'POST') return list();
      const { vertical } = JSON.parse(options.body);
      if (vertical === 'STAY') throw Object.assign(new Error('The rooms are closed.'), { status: 409 });
      made[vertical] = true;
      return { success: true, business: { bizId: `BIZ-${vertical}` }, starter: { made: [], missing: vertical === 'RIDE' ? ['trips'] : [] } };
    });
    const onMade = vi.fn();
    render(<TestingPlaces onOpen={vi.fn()} onMade={onMade} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make all five' }));
    await waitFor(() => expect(onMade).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText('Ready')).toHaveLength(4);
    expect(screen.getByRole('alert')).toHaveTextContent('The rooms are closed.');
    expect(screen.getByTestId('testing-place-RIDE')).toHaveTextContent('Still to add: trips.');
  });

  it('opens one that stands', async () => {
    made.STAY = true;
    request.mockResolvedValue(list());
    const onOpen = vi.fn();
    render(<TestingPlaces onOpen={onOpen} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Azaman Test STAY' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'id-STAY' }));
  });

  it('is not shown to a role without the right', async () => {
    request.mockRejectedValue(Object.assign(new Error('No.'), { status: 403 }));
    const { container } = render(<TestingPlaces onOpen={vi.fn()} />);
    await waitFor(() => expect(request).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
