import { describe, expect, it } from 'vitest';
import {
  MOST_PANES, alone, beside, close, hrefOf, initStack, move, neighbourOf, relocate, remember, stackReducer, trim, visit,
} from './paneStack';
import { crumbFor, pageByKey, pageFor } from './pages';

const at = (pathname, search = '') => ({ pathname, search, hash: '', state: null, key: `k${pathname}${search}` });
const keys = (state) => state.panes.map((p) => p.key);
const start = (key = '/', remembered = []) => initStack({ home: '/', key, location: at(key), remembered });

describe('which page an address belongs to', () => {
  it('an address inside a page is that page, not a new one', () => {
    expect(pageFor('/onboarding').key).toBe('/onboarding');
    expect(pageFor('/orders').key).toBe('/orders');
    expect(pageFor('/orders/abc123').key).toBe('/orders');
    expect(pageFor('/orders/').key).toBe('/orders');
  });

  it('home is only home', () => {
    expect(pageFor('/').key).toBe('/');
    expect(pageFor('').key).toBe('/');
    expect(pageFor('/nowhere')).toBe(null);
    expect(pageFor('/login')).toBe(null);
  });

  it('the longest matching page wins', () => {
    expect(pageFor('/settings').key).toBe('/settings');
    expect(pageFor('/settings/appearance').key).toBe('/settings/appearance');
    expect(pageFor('/storefront/experience').key).toBe('/storefront/experience');
    expect(pageFor('/marketing/web-ordering').key).toBe('/marketing/web-ordering');
    expect(pageFor('/transit-fleet').key).toBe('/transit-fleet');
    expect(pageFor('/transit').key).toBe('/transit');
  });

  it('money is one page; its tabs name the crumb', () => {
    for (const path of ['/finance', '/finance/pnl', '/finance/payouts', '/finance/disputes']) {
      expect(pageFor(path).key).toBe('/finance');
    }
    expect(pageByKey('/finance').label).toBe('Money');
    expect(crumbFor(pageByKey('/finance'), '/finance')).toBe(null);
    expect(crumbFor(pageByKey('/finance'), '/finance/pnl')).toBe('Profit and loss');
    expect(crumbFor(pageByKey('/finance'), '/finance/payouts')).toBe('Payouts');
  });

  it('a record inside a page shows the end of its id', () => {
    expect(crumbFor(pageByKey('/orders'), '/orders/42')).toBe('42');
    expect(crumbFor(pageByKey('/orders'), '/orders/clx9abcdefghijklmn')).toBe('…ijklmn');
  });

  it('pages the menu does not list are still pages', () => {
    expect(pageFor('/products').label).toBe('Products');
    expect(pageFor('/transit-manifests').label).toBe('Manifests');
    expect(pageFor('/admin-marketplace').key).toBe('/admin-marketplace');
  });
});

describe('the stack', () => {
  it('begins with home; another address lays its page beside it', () => {
    expect(keys(start('/'))).toEqual(['/']);
    const s = start('/orders');
    expect(keys(s)).toEqual(['/', '/orders']);
    expect(s.activeKey).toBe('/orders');
    // Home is there but has not been drawn or asked for anything.
    expect(s.panes[0].asleep).toBe(true);
    expect(s.panes[1].asleep).toBe(false);
  });

  it('a new page is laid beside the sheet in use, not at the far end', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders'));
    s = visit(s, '/finance', at('/finance'));
    s = visit(s, '/', at('/'));
    s = visit(s, '/messages', at('/messages'));
    expect(keys(s)).toEqual(['/', '/messages', '/orders', '/finance']);
    expect(s.activeKey).toBe('/messages');
  });

  it('a page already open comes forward where it lies and takes the new address', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders'));
    s = visit(s, '/finance', at('/finance'));
    s = visit(s, '/orders', at('/orders/42', '?tab=items'));
    expect(keys(s)).toEqual(['/', '/orders', '/finance']);
    expect(s.activeKey).toBe('/orders');
    expect(hrefOf(s.panes[1].location)).toBe('/orders/42?tab=items');
  });

  it('sheets the address did not touch are the same objects (so their pages do not redraw)', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders'));
    const orders = s.panes[1];
    s = visit(s, '/finance', at('/finance'));
    expect(s.panes[1]).toBe(orders);
  });

  it('closing the sheet in use shows the one to its left', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders'));
    s = visit(s, '/finance', at('/finance'));
    expect(neighbourOf(s, '/finance').key).toBe('/orders');
    s = close(s, '/finance');
    expect(keys(s)).toEqual(['/', '/orders']);
    expect(s.activeKey).toBe('/orders');
  });

  it('closing a folded sheet leaves the one in use alone', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders'));
    s = visit(s, '/finance', at('/finance'));
    s = close(s, '/orders');
    expect(keys(s)).toEqual(['/', '/finance']);
    expect(s.activeKey).toBe('/finance');
  });

  it('home cannot be closed', () => {
    const s = start('/');
    expect(close(s, '/')).toBe(s);
    expect(close(s, '/not-open')).toBe(s);
  });

  it('a folded sheet may move within itself without coming forward', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders'));
    s = visit(s, '/', at('/'));
    s = relocate(s, '/orders', at('/orders/7'));
    expect(s.activeKey).toBe('/');
    expect(s.panes[1].location.pathname).toBe('/orders/7');
    expect(relocate(s, '/not-open', at('/x'))).toBe(s);
  });

  it('when there is no room, the sheet used longest ago goes; home, the one in use and the one before it stay', () => {
    let s = start('/');
    for (const key of ['/orders', '/finance', '/messages', '/reviews']) s = visit(s, key, at(key));
    // In use: reviews. Before it: messages. Room for three.
    s = trim(s, 3);
    expect(keys(s)).toEqual(['/', '/messages', '/reviews']);
    // Room for one: only the sheet in use and home can be meant; home always stays.
    expect(keys(trim(s, 1)).includes('/')).toBe(true);
    expect(keys(trim(s, 1)).includes('/reviews')).toBe(true);
  });

  it('never holds more than the most a desk can', () => {
    let s = start('/');
    const many = ['/orders', '/finance', '/messages', '/reviews', '/employees', '/payroll', '/analytics', '/marketing', '/groups', '/locations'];
    for (const key of many) s = visit(s, key, at(key));
    expect(s.panes.length).toBe(MOST_PANES);
    expect(keys(s)).toContain('/');
    expect(s.activeKey).toBe('/locations');
  });

  it('remembers the open sheets and brings them back asleep', () => {
    let s = start('/');
    s = visit(s, '/orders', at('/orders/42', '?tab=items'));
    s = visit(s, '/finance', at('/finance/pnl'));
    const kept = remember(s);
    expect(kept).toEqual([{ key: '/orders', href: '/orders/42?tab=items' }, { key: '/finance', href: '/finance/pnl' }]);

    const again = initStack({ home: '/', key: '/', location: at('/'), remembered: kept });
    expect(keys(again)).toEqual(['/', '/orders', '/finance']);
    expect(again.activeKey).toBe('/');
    expect(again.panes[1].asleep).toBe(true);
    expect(again.panes[1].location).toMatchObject({ pathname: '/orders/42', search: '?tab=items' });
    // Opening one wakes it.
    expect(visit(again, '/orders', again.panes[1].location).panes[1].asleep).toBe(false);
  });

  it('the reducer speaks the same rules', () => {
    let s = start('/');
    s = stackReducer(s, { type: 'visit', key: '/orders', location: at('/orders') });
    s = stackReducer(s, { type: 'relocate', key: '/orders', location: at('/orders/9') });
    expect(s.panes[1].location.pathname).toBe('/orders/9');
    s = stackReducer(s, { type: 'close', key: '/orders' });
    expect(keys(s)).toEqual(['/']);
    expect(stackReducer(s, { type: 'unknown' })).toBe(s);
  });
});

describe('two pages side by side, and the order of the tabs', () => {
  const three = () => ['/orders', '/finance'].reduce((s, key) => visit(s, key, at(key)), start('/'));

  it('the page put aside lies beside the one in use, and is woken', () => {
    const s = beside(three(), '/', 'left');
    expect(s.split).toEqual({ key: '/', side: 'left' });
    expect(s.activeKey).toBe('/finance');
    expect(s.panes[0].asleep).toBe(false);
  });

  it('putting the page in use aside gives the other half to the page before it', () => {
    expect(beside(three(), '/finance', 'right').split).toEqual({ key: '/orders', side: 'left' });
    const only = start('/');
    expect(beside(only, '/', 'right')).toBe(only);
  });

  it('turning to the page beside swaps the parts, not the places; a third page takes the half in use', () => {
    let s = beside(three(), '/orders', 'right');
    s = visit(s, '/orders', at('/orders'));
    expect(s.activeKey).toBe('/orders');
    expect(s.split).toEqual({ key: '/finance', side: 'left' });
    s = visit(s, '/reviews', at('/reviews'));
    expect(s.split).toEqual({ key: '/finance', side: 'left' });
  });

  it('two become one when either closes, and when asked', () => {
    const s = beside(three(), '/orders', 'right');
    expect(close(s, '/orders').split).toBe(null);
    expect(close(s, '/finance')).toMatchObject({ activeKey: '/orders', split: null });
    expect(alone(s).split).toBe(null);
  });

  it('a page beside is never the one closed for room', () => {
    const s = beside(three(), '/orders', 'right');
    const later = visit({ ...s, panes: s.panes.map((p) => (p.key === '/orders' ? { ...p, used: 0 } : p)) }, '/reviews', at('/reviews'));
    expect(keys(trim(later, 3))).toContain('/orders');
  });

  it('a tab moves among the others; home stays first', () => {
    const s = three();
    expect(keys(move(s, '/finance', 1))).toEqual(['/', '/finance', '/orders']);
    expect(keys(move(s, '/finance', 0))).toEqual(['/', '/finance', '/orders']);
    expect(keys(move(s, '/orders', 3))).toEqual(['/', '/finance', '/orders']);
    expect(move(s, '/orders', 2)).toBe(s);
    expect(move(s, '/', 2)).toBe(s);
  });
});
