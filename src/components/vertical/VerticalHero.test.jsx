import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import VerticalHero from './VerticalHero';
import TwinDoors, { DOORS } from './TwinDoors';

describe('the hero', () => {
  it.each(['eat', 'shop', 'stay', 'ride', 'fuel'])('draws a picture for %s, hidden from screen readers', (key) => {
    const { container } = render(<VerticalHero vertical={{ key, label: key }} title="Welcome" lede="Today" />);
    const svg = container.querySelector('svg.vs');
    expect(svg.getAttribute('data-scene')).toBe(key);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByTestId('vh-kicker').textContent).toBe(key);
  });

  it('a business with no vertical gets the plain head: no picture, no mark', () => {
    const { container } = render(<VerticalHero vertical={null} title="Welcome" lede="Today" />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByTestId('vh-kicker')).toBeNull();
    expect(screen.getByText('Welcome')).toBeTruthy();
  });
});

describe('the twin doors', () => {
  it('are only for Stay, Shop and Ride, and need the right behind the page', () => {
    expect(Object.keys(DOORS).sort()).toEqual(['HOTEL', 'RETAIL', 'TRANSIT']);
    // The build switches are off in tests: no door is drawn, whatever the rights.
    const { container } = render(<MemoryRouter><TwinDoors type="HOTEL" may={() => true} /></MemoryRouter>);
    expect(container.textContent).toBe('');
  });
});
