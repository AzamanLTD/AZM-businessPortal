import { useQuery } from '@tanstack/react-query';
import { request } from '@/lib/apiCore';
import { BedDouble, Bus, Calendar, Fuel, MapPin, Package, ShoppingBag, Store, Truck, Utensils } from '@/components/icons';

const destinations = {
  FOOD_BEVERAGE: ['How are you eating?', 'Browse the menu', 'Today’s menu', 'Explore dishes before choosing how to order.'],
  RETAIL: ['How should it reach you?', 'Browse the collection', 'New arrivals', 'View the full collection.'],
  HOSPITALITY: ['What brings you here?', 'Explore the hotel', 'Hotel information', 'View facilities and directions.'],
  LOGISTICS: ['Plan your journey', 'View the operator', 'Operator details', 'View routes and contact details.'],
  FUEL: ['At the station?', 'Browse stations', 'Station locations', 'View stations and services.'],
};

export const supportsWelcome = (category) => Object.hasOwn(destinations, category);

function availabilityPath(category, id, day) {
  if (category === 'FOOD_BEVERAGE' || category === 'RETAIL') return '/api/storefront/' + encodeURIComponent(id) + '/fulfilment-options';
  if (category === 'HOSPITALITY') return '/api/marketplace/business/' + encodeURIComponent(id) + '/stories';
  if (category === 'LOGISTICS') return '/api/marketplace/transit/search?' + new URLSearchParams({ businessProfileId: id, date: day });
  return null;
}

// Only the open preview needs these customer-facing reads. These answers
// describe this outlet today. Nothing about availability enters the draft.
export function useWelcomeServices({ business, scope, category, content, dineOnly }) {
  const day = new Date().toISOString().slice(0, 10);
  const path = availabilityPath(category, business.id, day);
  const query = useQuery({
    queryKey: ['experience-studio', scope, 'welcome', path],
    enabled: Boolean(path),
    placeholderData: () => undefined,
    queryFn: async ({ signal }) => {
      const answer = await request(path, { signal });
      if (answer?.success !== true) throw new Error('Availability could not be confirmed.');
      return answer;
    },
  });
  const data = query.isError ? null : query.data;
  const [heading, browse, title, description] = destinations[category];
  const paused = business.isSuspended === true || business.isPausedByOwner === true;
  const choices = [];
  function choice(icon, name, available, hint, next, detail, unavailable = 'Not available here') {
    const disabled = paused || available !== true;
    const reason = paused ? 'Service paused' : available === false ? unavailable : 'Availability unconfirmed';
    choices.push({ icon, name, disabled, hint: disabled ? reason : hint, title: next, description: detail });
  }

  const { pickup, delivery } = data?.options || {};
  if (category === 'FOOD_BEVERAGE') {
    const dine = business.selfServiceDineIn;
    const ahead = typeof pickup === 'boolean' && typeof delivery === 'boolean' ? pickup || delivery : null;
    const method = pickup === true && delivery === true ? 'Pickup or delivery' : pickup === true ? 'Pickup' : 'Delivery';
    choice(Utensils, 'Dine in', dine, 'Join your table', 'Scan a table code', 'Have a seat, then scan the code on your table to join.');
    choice(ShoppingBag, 'Order ahead', dineOnly ? false : ahead, method, 'Choose ' + method.toLowerCase(),
      'Confirm how to receive your order before checkout.', dine === true ? 'Only dine-in is available here' : 'Not available here');
  } else if (category === 'RETAIL') {
    choice(Store, 'Collect in store', typeof delivery === 'boolean' ? pickup : null, 'Choose a pickup location', 'Collect in store', 'Browse items available for collection.');
    choice(Truck, 'Delivery', typeof pickup === 'boolean' ? delivery : null, 'Check your area at checkout', 'Delivery selected', 'Choose an address at checkout.');
  } else if (category === 'HOSPITALITY') {
    const rooms = Array.isArray(content.rooms) && content.rooms.some((room) => room?.id && room.status !== 'MAINTENANCE');
    const events = Array.isArray(data?.stories) ? data.stories.some((story) =>
      story?.businessProfileId === business.id && String(story.id ?? '').trim()
        && typeof story.mediaUrl === 'string' && story.mediaUrl.trim()
        && /(^|\s)#event(?=\s|$)/i.test(story.caption)
        && (story.eventStartsAt == null || Date.parse(story.eventStartsAt) < Date.parse(story.expiresAt))
        && Date.parse(story.expiresAt) > Date.now()) : null;
    choice(BedDouble, 'Find a room', content.rooms ? rooms : null, 'View rooms and dates', 'Rooms and suites', 'Select dates to check room availability.');
    choice(Calendar, 'Events', events, 'See what’s on at the hotel', 'Upcoming events', 'Explore events at this venue.', 'No current events');
  } else if (category === 'LOGISTICS') {
    const parcel = data?.date === day && Array.isArray(data.departures) ? data.departures.some((trip) =>
      trip?.businessProfileId === business.id && String(trip.id ?? '').trim()
        && ['SCHEDULED', 'ACTIVE', 'DELAYED', 'BOARDING'].includes(trip.status)
        && trip.parcelRequestsOpen === true && Date.parse(trip.departureAt) > Date.now()) : null;
    choice(Bus, 'Find a bus', true, 'Choose a route and departure', 'Next departures', 'Choose a destination to see available seats.');
    choice(Package, 'Send a parcel', parcel, 'See supported routes', 'Parcel routes', 'Select a route to see supported parcel sizes.', 'No eligible routes today');
  } else if (category === 'FUEL') {
    const stations = content.stations?.filter((station) => station?.id && station.isActive !== false);
    const active = stations && stations.length > 0;
    choice(Fuel, 'Request fuel', active, 'Pay at the station', stations?.length > 1 ? 'Choose a station' : 'Choose a fuel grade', 'Confirm your station before entering an amount.');
    choice(MapPin, 'Station details', active, 'Services, hours and directions', 'Opening hours', 'Check the opening hours for this branch.');
  }
  return { heading, choices, browse: { name: browse, title, description }, retry: query.isError ? query.refetch : null };
}
