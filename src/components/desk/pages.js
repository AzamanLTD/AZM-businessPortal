/**
 * The pages that can lie on the desk.
 *
 * Built from the one navigation list (src/lib/nav.js), so a page added there
 * is a page here. An address belongs to the page whose own address it starts
 * with: /orders/42 is the Orders page, and opening it does not open a second
 * sheet. Money is one page with several addresses (its tabs).
 */
import { LayoutGrid, Package } from '@/components/icons';
import { DOMAINS } from '@/lib/nav';

/** Pages the bars do not list but the portal has. */
const UNLISTED = [
  { to: '/products', label: 'Products', icon: Package, area: 'operations' },
  { to: '/admin-marketplace', label: 'Marketplace', icon: LayoutGrid, area: 'home' },
];

/** What a sheet is called when the bar's word reads oddly on a tab. */
// /products is the restaurant's Menu in its bar and everyone else's Products; the page is titled Products.
const TAB_LABEL = { '/': 'Home', '/finance': 'Money', '/storefront': 'Storefront editor', '/transit-fleet': 'Fleet', '/products': 'Products' };

const MONEY = '/finance';
const isMoney = (path) => path === MONEY || path.startsWith(`${MONEY}/`);

function build() {
  const pages = [];
  const crumbs = {};
  const add = (item, domain) => {
    if (isMoney(item.to)) {
      // The tabs of the money page name the crumb, not a page of their own.
      if (item.to !== MONEY) { crumbs[item.to] = item.label; return; }
    }
    if (pages.some((p) => p.key === item.to)) return;
    pages.push({
      key: item.to,
      label: TAB_LABEL[item.to] || item.label,
      icon: item.icon,
      area: domain.id,
      areaLabel: domain.label,
    });
  };
  DOMAINS.forEach((domain) => domain.groups.forEach((group) => group.items.forEach((item) => add(item, domain))));
  UNLISTED.forEach((item) => add(item, DOMAINS.find((d) => d.id === item.area) || DOMAINS[0]));
  return { pages, crumbs };
}

const { pages: PAGES, crumbs: CRUMBS } = build();
const BY_KEY = Object.fromEntries(PAGES.map((p) => [p.key, p]));

const tidy = (pathname) => (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname) || '/';

/** The page an address belongs to, or null when the portal has no such page. */
export function pageFor(pathname) {
  const path = tidy(String(pathname || '/'));
  if (isMoney(path)) return BY_KEY[MONEY];
  let best = null;
  PAGES.forEach((page) => {
    const within = path === page.key || (page.key !== '/' && path.startsWith(`${page.key}/`));
    if (within && (!best || page.key.length > best.key.length)) best = page;
  });
  return best;
}

export const pageByKey = (key, kind) => {
  const page = BY_KEY[key] || null;
  return kind === 'FUEL' && key === '/pos' ? { ...page, label: 'Station desk' } : page;
};

/** What to write after a sheet's name when it is showing something inside the page. */
export function crumbFor(page, pathname) {
  const path = tidy(String(pathname || '/'));
  if (!page || path === page.key) return null;
  if (CRUMBS[path]) return CRUMBS[path];
  const rest = path.slice(page.key.length).replace(/^\//, '');
  if (!rest) return null;
  const raw = rest.split('/').pop();
  let last = raw;
  try { last = decodeURIComponent(raw); } catch { /* a malformed address: show it as it is */ }
  // A record's id is long and means nothing to read: show its tail.
  return last.length > 12 ? `…${last.slice(-6)}` : last;
}

export const ALL_PAGES = PAGES;
