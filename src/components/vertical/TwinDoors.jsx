/**
 * A way into each 3D view from Today, so nobody has to know where it lives:
 *
 *   Stay   the building view, on the Rooms page
 *   Shop   the shelf map, on the Products page
 *   Ride   the route board, on the Trips page
 *
 * (Eat's floor and Fuel's forecourt already have their own cards on Today.)
 * A door is shown only while that twin's build switch is on and the person
 * may open the page behind it; it reads no data and draws no 3D itself, so
 * it never says anything about the business that the page does not.
 */
import { Link } from 'react-router-dom';
import { ChevronRight, Hotel, Package, Route } from '@/components/icons';
import { BUILDING_3D_ENABLED } from '@/components/stay3d/stayTwinSupport';
import { SHELF_3D_ENABLED } from '@/components/shelves/shelvesSupport';
import { RIDE_3D_ENABLED } from '@/components/ride3d/rideSupport';

export const DOORS = {
  HOTEL: { id: 'building', on: () => BUILDING_3D_ENABLED, icon: Hotel, to: '/hotel-rooms', right: 'hotel.rooms.view', title: 'The building', body: 'Every room on its floor, in plan or 3D.' },
  RETAIL: { id: 'shelves', on: () => SHELF_3D_ENABLED, icon: Package, to: '/retail-inventory', right: 'retail.view', title: 'The shelves', body: 'Where stock sits and what is running low.' },
  TRANSIT: { id: 'route-board', on: () => RIDE_3D_ENABLED, icon: Route, to: '/transit', right: ['transit.trips.view', 'transit.trips.manage'], title: 'The route board', body: 'Vehicles and trips by status, in plan or 3D.' },
};

/** The door for a kind of business, or null when there is none or its switch is off. */
export function doorFor(type) {
  const door = DOORS[type];
  return door && door.on() ? door : null;
}

/** @param {{ type: string, may: (keys: string|string[]) => boolean }} props */
export default function TwinDoors({ type, may }) {
  const door = doorFor(type);
  if (!door || !may(door.right)) return null;
  const Icon = door.icon;
  return (
    <section className="td-doors" aria-label="Open the 3D view" data-testid="twin-doors">
      <Link to={door.to} className="td-door" data-testid={`door-${door.id}`}>
        <span className="td-door__mark" aria-hidden><Icon size={20} strokeWidth={1.75} /></span>
        <span className="td-door__main">
          <span className="td-door__title">{door.title}</span>
          <span className="td-door__body">{door.body}</span>
        </span>
        <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
      </Link>
    </section>
  );
}
