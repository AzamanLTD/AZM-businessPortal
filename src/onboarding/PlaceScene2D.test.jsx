import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import PlaceScene2D from './PlaceScene2D';
import AzamanMark from './AzamanMark';
import { VERTICALS } from './placeModel';

describe('PlaceScene2D', () => {
  it('draws an empty plot before a kind of place is chosen', () => {
    render(<PlaceScene2D />);
    expect(screen.getByTestId('scene-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('scene-sign')).toBeNull();
  });

  it.each(VERTICALS.map((v) => v.value))('draws a place for %s with the name on the sign', (vertical) => {
    render(<PlaceScene2D vertical={vertical} name="Ama's Kitchen" colour="#1F2328" saved={{ name: true }} />);
    expect(screen.getByTestId('place-scene-2d')).toHaveAttribute('data-vertical', vertical);
    expect(screen.getByTestId('scene-sign')).toHaveTextContent("Ama's Kitchen");
  });

  it('shows a placeholder sign, not a made-up name', () => {
    render(<PlaceScene2D vertical="RETAIL" />);
    expect(screen.getByTestId('scene-sign')).toHaveTextContent('Your place');
  });

  it('the fuel price board reads "—", never a price', () => {
    render(<PlaceScene2D vertical="FUEL" name="Star Oil" />);
    expect(screen.getByTestId('scene-price-board')).toHaveTextContent('— —');
    expect(screen.getByTestId('scene-price-board').textContent).not.toMatch(/\d/);
  });

  it('draws a saved logo only when given one', () => {
    const { rerender } = render(<PlaceScene2D vertical="RETAIL" name="K" />);
    expect(screen.queryByTestId('scene-logo')).toBeNull();
    rerender(<PlaceScene2D vertical="RETAIL" name="K" logoUrl="https://res.cloudinary.com/x/logo.png" />);
    expect(screen.getByTestId('scene-logo')).toBeInTheDocument();
  });

  it('draws drafts dashed until the server confirms', () => {
    const { container, rerender } = render(<PlaceScene2D vertical="RETAIL" draftItems={['Rice', 'Beans']} saved={{ items: false }} />);
    expect(container.querySelectorAll('rect[stroke-dasharray]').length).toBeGreaterThan(0);
    rerender(<PlaceScene2D vertical="RETAIL" saved={{ items: true, name: true, colours: true }} itemCount={2} />);
    expect(container.querySelectorAll('rect[stroke-dasharray]').length).toBe(0);
  });
});

describe('AzamanMark', () => {
  it('is the three-tier mark: three paths, drawn as vectors', () => {
    const { container } = render(<AzamanMark />);
    expect(screen.getByTestId('azaman-mark')).toHaveAttribute('aria-label', 'Azaman');
    expect(container.querySelectorAll('path')).toHaveLength(3);
    expect(container.querySelector('image')).toBeNull();
  });
});
