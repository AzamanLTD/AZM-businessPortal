// @vitest-environment jsdom
// ── A long page on a phone ────────────────────────────────────────────────
// Opens on boxes, one for each of its parts. A box opens its part alone, the
// bar over it leads back, and a page somebody is working in never folds up.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import { OUT, SUMMARY, partsOf, reveal } from './pageParts';
import { PartsBar, PartsFront, usePageParts } from './PartsBar';
import { TONES, looksOf } from './partLooks';
import { wayBetween } from './phoneFeel';

/** This browser lays nothing out, so a page is as tall as it says it is. */
let tall = 4000;
beforeEach(() => {
  tall = 4000;
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => tall);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height() { return Number(this.dataset.tall) || 200; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const Section = ({ name, count, children }) => (
  <section><h2>{name}{count ? <span>{count}</span> : null}</h2><p>What {name} is about. And more.</p>{children}</section>
);

function Page({ on = true, children }) {
  const pageRef = useRef(null);
  const parts = usePageParts({ pageRef, on, location: useLocation() });
  return (
    <>
      <PartsBar {...parts} />
      <div ref={pageRef} data-testid="page"><PartsFront {...parts} />{children}</div>
    </>
  );
}
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 40); }); });
const open = async (page) => { render(<MemoryRouter>{page}</MemoryRouter>); await settle(); };
const outOfSight = (words) => !!screen.getByText(words).closest(`[${OUT}]`);

describe('a long page on a phone', () => {
  const page = (
    <Page>
      <Section name="Orders" count="12"><button type="button">Take one</button></Section>
      <Section name="Staff"><em>Ama</em></Section>
      <Section name="Hours"><em>Monday</em></Section>
    </Page>
  );

  it('opens on a box for each part, with how many there are', async () => {
    await open(page);
    expect(screen.getByTestId('page-front').querySelectorAll('button')).toHaveLength(3);
    expect(screen.getByRole('button', { name: /^12\s*Orders/ })).toBeTruthy();
    expect(outOfSight('Ama')).toBe(true);
  });

  it('shows one part alone, and leads back to the boxes', async () => {
    await open(page);
    fireEvent.click(screen.getByRole('button', { name: /Staff/ }));
    await settle();
    expect(outOfSight('Ama')).toBe(false);
    expect(outOfSight('Monday')).toBe(true);
    expect(screen.queryByTestId('page-front')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to all parts' }));
    await settle();
    expect(screen.getByTestId('page-front')).toBeTruthy();
  });

  it('opens the part that holds what somebody was sent to', async () => {
    await open(page);
    act(() => { reveal(screen.getByText('Monday')); });
    await settle();
    expect(outOfSight('Monday')).toBe(false);
    expect(outOfSight('Ama')).toBe(true);
  });

  it('stays whole on a wide screen', async () => {
    await open(<Page on={false}><Section name="Orders" /><Section name="Staff" /></Page>);
    expect(screen.queryByTestId('page-front')).toBeNull();
    expect(document.querySelector(`[${OUT}]`)).toBeNull();
  });

  it('stays whole while it is short', async () => {
    tall = 700;
    await open(page);
    expect(screen.queryByTestId('page-front')).toBeNull();
  });

  it('does not fold up when it grows under the hands of somebody working in it', async () => {
    function Growing() {
      const [more, setMore] = useState(false);
      return (
        <Page>
          <Section name="Design"><button type="button" onClick={() => { tall = 4000; setMore(true); }}>Add a block</button></Section>
          <Section name="Colours">{more ? <em>A new block</em> : null}</Section>
        </Page>
      );
    }
    tall = 700;
    await open(<Growing />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a block' }));
    await settle();
    expect(screen.getByText('A new block')).toBeTruthy();
    expect(screen.queryByTestId('page-front')).toBeNull();
    expect(outOfSight('A new block')).toBe(false);
  });
});

describe('what a page is divided into', () => {
  const partsIn = (html) => {
    document.body.innerHTML = `<main>${html}</main>`;
    return partsOf(document.querySelector('main')).map((p) => p.name);
  };
  afterEach(() => { document.body.innerHTML = ''; });

  it('never divides a form: it is sent together', () => {
    expect(partsIn('<form><section><h2>Name</h2></section><section><h2>Price</h2></section></form>')).toEqual([]);
  });
  it('takes the outermost sections only', () => {
    expect(partsIn('<section><h2>Money</h2><section><h2>Fees</h2></section></section><section><h2>People</h2></section>')).toEqual(['Money', 'People']);
  });
  it('gives the figures before the first part a box when they fill a screen', () => {
    expect(partsIn('<div data-tall="900">Figures</div><section><h2>Money</h2></section>')).toEqual([SUMMARY, 'Money']);
    expect(partsIn('<div data-tall="90">Figures</div><section><h2>Money</h2></section>')).toEqual(['Money']);
  });
});

describe('the look of a part', () => {
  it('gives no two boxes one colour while colours are left', () => {
    const tones = looksOf(['Orders', 'Bills', 'Staff', 'Customers', 'Payouts', 'Settings']).map((l) => l.tone);
    expect(new Set(tones).size).toBe(TONES.length);
  });
});

describe('which way a page comes in', () => {
  const at = (key, path, step, order = ['a', 'b']) => ({ key, path, step, order });
  it('goes back the way it came', () => {
    expect(wayBetween(at('b', '/b', 3), at('a', '/a', 2), true)).toBe(-1);
    expect(wayBetween(at('a', '/a', 2), at('b', '/b', 3), true)).toBe(1);
  });
  it('goes deeper from a list to one of it, and out again', () => {
    expect(wayBetween(at('a', '/users', 1), at('a', '/users/7', 2), false)).toBe(1);
    expect(wayBetween(at('a', '/users/7', 2), at('a', '/users', 3), false)).toBe(-1);
  });
  it('follows the places of two tabs', () => {
    expect(wayBetween(at('b', '/b', 1), at('a', '/a', 2), false)).toBe(-1);
  });
});
