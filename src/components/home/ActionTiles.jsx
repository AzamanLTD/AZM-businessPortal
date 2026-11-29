/**
 * "Jump to": the handful of places this person goes most, as large tiles.
 *
 * Which tiles appear depends on the kind of business (a restaurant gets the
 * floor and the kitchen, a hotel the front desk) and on what this person is
 * allowed to do: a tile whose page they cannot open is not shown.
 */
import { Link } from 'react-router-dom';
import {
  Bus, Route, QrCode, Utensils, ChefHat, ConciergeBell, Hotel, Sparkles, Users,
  Package, CalendarPlus, UserPlus, Megaphone, Receipt, ArrowUpRight,
} from 'lucide-react';

/** Every tile the home page can offer. `perm` is any-of; `ownerOnly` needs the owner. */
export const HOME_TILES = {
  TRANSIT: [
    { to: '/transit', label: 'Trips', desc: 'Departures and seats sold', icon: Route, perm: ['transit.trips.view', 'transit.trips.manage'] },
    { to: '/transit-manifests', label: 'Manifests', desc: 'Who is on each trip', icon: Bus, perm: ['transit.manifests.view', 'transit.manifests.manage'] },
    { to: '/checkin', label: 'Board passengers', desc: 'Scan a ticket or find a passenger', icon: QrCode, perm: ['transit.manifests.manage', 'reservations.manage'] },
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
    { to: '/guests', label: 'Guests', desc: 'Stay history and preferences', icon: Users, perm: ['hotel.guests.view'] },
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

/**
 * The tiles for one person: their business type's tiles first, then the
 * general ones, each only if they may open it, at most `limit`.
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
    if (!available(path)) continue;
    seen.add(path);
    out.push(tile);
    if (out.length >= limit) break;
  }
  return out;
}

export default function ActionTiles({ tiles }) {
  if (!tiles?.length) return null;
  return (
    <nav aria-label="Jump to" data-testid="home-tiles"
      // 136px is narrow enough for two tiles side by side on a 320px phone;
      // auto-fit lets a short row of tiles stretch instead of leaving a gap.
      style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(136px, 100%), 1fr))', gap: 12 }}>
      {tiles.map(({ to, label, desc, icon: Icon }) => (
        <Link key={to} to={to} data-testid={`home-tile-${to.split('?')[0].slice(1)}`}
          className="i-home-tile"
          style={{
            // Top-aligned, so titles line up across tiles whatever the
            // length of the description under them.
            display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', gap: 18,
            minHeight: 132, padding: 14, borderRadius: 'var(--r4)', textDecoration: 'none',
          }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <span style={{
              width: 38, height: 38, borderRadius: 'var(--r3)', display: 'grid', placeItems: 'center',
              background: 'var(--surface-sunk)', color: 'var(--text)',
            }}>
              <Icon size={18} strokeWidth={1.75} />
            </span>
            <ArrowUpRight size={15} color="var(--text-3)" />
          </div>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>{label}</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 3, lineHeight: 1.35 }}>{desc}</div>
          </div>
        </Link>
      ))}
    </nav>
  );
}
