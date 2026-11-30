/**
 * "Jump to": the handful of places this person goes most, as large tiles.
 *
 * Which tiles appear depends on the kind of business (a restaurant gets the
 * floor and the kitchen, a hotel the front desk) and on what this person is
 * allowed to do: a tile whose page they cannot open is not shown.
 */
import { Link } from 'react-router-dom';
import { gateFor } from '@/lib/routeGates';
import {
  Bus, Route, QrCode, Utensils, ChefHat, ConciergeBell, Hotel, Sparkles, Users,
  Package, CalendarPlus, UserPlus, Megaphone, Receipt, ArrowUpRight,
} from 'lucide-react';

/** Every tile the home page can offer. `perm` is any-of; `ownerOnly` needs the owner. */
export const HOME_TILES = {
  TRANSIT: [
    { to: '/transit', label: 'Trips', desc: 'Departures and seats sold', icon: Route, perm: ['transit.trips.view', 'transit.trips.manage'] },
    { to: '/transit-manifests', label: 'Manifests', desc: 'Who is on each trip', icon: Bus, perm: ['transit.manifests.view', 'transit.manifests.manage'] },
    // Staff check in for the business only with reservations.manage
    // (marketplaceController _checkInActor); a manifest right alone does not.
    { to: '/checkin', label: 'Board passengers', desc: 'Scan a ticket or find a passenger', icon: QrCode, perm: ['reservations.manage'] },
  ],
  RESTAURANT: [
    // The counter's own right: the page is gated on it, so a tile shown for
    // any other right would lead to a page that person cannot open.
    { to: '/dine-in', label: 'Counter', desc: 'Take orders, send them to the kitchen, take payment', icon: ConciergeBell, perm: ['restaurant.dinein.manage'] },
    { to: '/restaurant-kitchen', label: 'Kitchen', desc: 'Tickets waiting to be cooked', icon: ChefHat, perm: ['restaurant.kitchen.view', 'restaurant.kitchen.manage'] },
    { to: '/restaurant-tables', label: 'Floor plan', desc: 'Which tables are free', icon: Utensils, perm: ['restaurant.tables.manage'] },
  ],
  HOTEL: [
    { to: '/hotel-front-desk', label: 'Front desk', desc: 'Arrivals, departures and keys', icon: Hotel, perm: ['hotel.front_desk.manage'] },
    { to: '/hotel-housekeeping', label: 'Housekeeping', desc: 'Rooms to clean and inspect', icon: Sparkles, perm: ['hotel.housekeeping.manage', 'hotel.housekeeping.inspect'] },
    // The guest book is the counter's (dineInController getGuests: restaurant.dinein.manage).
    { to: '/guests', label: 'Guests', desc: 'Who has had a tab here', icon: Users, perm: ['restaurant.dinein.manage'] },
  ],
  // The till (/pos) is left out on purpose. The server refuses every new
  // point-of-sale order today (POS_SETTLEMENT_NOT_ENABLED), so a tile saying
  // "Take a payment" led to a sale that could not be completed. It comes
  // back when the server can record a till sale.
  ALL: [
    { to: '/products?new=true', label: 'Add a product', desc: 'Name, price and photo', icon: Package, perm: ['restaurant.menu.manage', 'retail.manage'] },
    { to: '/reservations?new=true', label: 'New reservation', desc: 'Book a guest in', icon: CalendarPlus, perm: ['reservations.manage'] },
    { to: '/invoices', label: 'Send an invoice', desc: 'Bill a customer and get paid', icon: Receipt, ownerOnly: true },
    { to: '/employees?invite=true', label: 'Invite staff', desc: 'Add someone and choose what they can do', icon: UserPlus, perm: ['employees.create'] },
    { to: '/marketing?new_promo=true', label: 'Run a promotion', desc: 'A discount or an offer', icon: Megaphone, perm: ['marketing.promotions.manage'] },
  ],
};

/** Whether the page's own gate (routeGates.js) lets this person in. */
function gateLetsIn(path, can, isOwner) {
  const gate = gateFor(path);
  if (!gate) return true;
  if (gate.ownerOnly) return isOwner;
  return !gate.permission || isOwner || can(gate.permission);
}

/**
 * The tiles for one person: their business type's tiles first, then the
 * general ones, each only if they may open it (the tile's own right AND the
 * page's gate, so no tile leads to "No access"), at most `limit`.
 *
 * @param {string} type                        business type (TRANSIT, RESTAURANT, HOTEL, …)
 * @param {(keys: string|string[]) => boolean} can   permission check
 * @param {boolean} isOwner
 * @param {(to: string) => boolean} [available]  whether the page exists for this business
 */
export function tilesFor(type, can, isOwner, available = () => true, limit = 6) {
  const pool = [...(HOME_TILES[type] || []), ...HOME_TILES.ALL];
  const seen = new Set();
  const out = [];
  for (const tile of pool) {
    const path = tile.to.split('?')[0];
    if (seen.has(path)) continue;
    if (tile.ownerOnly ? !isOwner : !(isOwner || can(tile.perm))) continue;
    if (!gateLetsIn(path, can, isOwner)) continue;
    if (!available(path)) continue;
    seen.add(path);
    out.push(tile);
    if (out.length >= limit) break;
  }
  return out;
}

/** Where each folder's cover light sits, so no two neighbours look alike. */
const COVERS = [[22, 38], [70, 30], [36, 72], [60, 58], [16, 20], [82, 64]];

/**
 * The tiles as folders lying on the desk (after the folder-tab card in the
 * owner's references): a cover in the business's colours, an ink folder over
 * it with the place's name on its tab.
 */
export default function ActionTiles({ tiles }) {
  if (!tiles?.length) return null;
  return (
    <nav aria-label="Jump to" data-testid="home-tiles" className="i-folder-grid">
      {tiles.map(({ to, label, desc, icon: Icon }, i) => {
        const [fx, fy] = COVERS[i % COVERS.length];
        return (
          <Link key={to} to={to} data-testid={`home-tile-${to.split('?')[0].slice(1)}`}
            className="i-folder" data-glow
            style={/** @type {any} */ ({ '--fx': `${fx}%`, '--fy': `${fy}%` })}>
            <span className="i-folder__cover" aria-hidden>
              <span className="i-folder__icon"><Icon size={17} strokeWidth={1.9} /></span>
            </span>
            <span className="i-folder__body">
              <span className="i-folder__tab" aria-hidden />
              <span className="i-folder__title">{label}</span>
              <span className="i-folder__desc">{desc}</span>
              <span className="i-folder__foot">
                <span className="i-folder__num" aria-hidden>{String(i + 1).padStart(2, '0')}</span>
                <span className="i-folder__go">Open <ArrowUpRight size={14} /></span>
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
