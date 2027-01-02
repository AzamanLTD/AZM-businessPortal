import { useEffect, useReducer } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readStayVenue, venueTypes } from '@/lib/stayVenue';
import { request } from '@/lib/apiCore';
import { clean, stationClosedAt } from '@/lib/stationHours';
import { stationItems, welcomeSchedule } from '@/lib/storefrontPresentation';
import { BedDouble, Bus, Calendar, Fuel, MapPin, Package, ShoppingBag, Store, Truck, Utensils } from '@/components/icons';

const destinations = {
  FOOD_BEVERAGE: ['How are you eating?', 'Browse the menu', 'Today’s menu', 'Explore dishes before choosing how to order.'],
  RETAIL: ['How should it reach you?', 'Browse the collection', 'New arrivals', 'View the full collection.'],
  HOSPITALITY: ['What brings you here?', 'Explore the hotel', 'Hotel information', 'View facilities and directions.'],
  LOGISTICS: ['Plan your journey', 'View the operator', 'Operator details', 'View routes and contact details.'],
  FUEL: ['At the station?', 'Browse stations', 'Station locations', 'View stations and services.'],
};

export const supportsWelcome = (category) => Object.hasOwn(destinations, category);

// Wake the open preview at its next local boundary. No network polling.
function useRefreshAt(deadline) {
  const [, refresh] = useReducer((tick) => tick + 1, 0);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(refresh, Math.max(0, deadline - Date.now()));
    const resume = () => { if (!document.hidden && Date.now() >= deadline) refresh(); };
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [deadline]);
}

function availabilityPath(category, id, day) {
  if (category === 'FOOD_BEVERAGE' || category === 'RETAIL') return '/api/storefront/' + encodeURIComponent(id) + '/fulfilment-options';
  if (category === 'HOSPITALITY') return '/api/marketplace/business/' + encodeURIComponent(id) + '/stories';
  if (category === 'LOGISTICS') return '/api/marketplace/transit/search?' + new URLSearchParams({ businessProfileId: id, date: day });
  return null;
}

// Only the open preview needs these customer-facing reads. These answers
// describe this outlet today. Nothing about availability enters the draft.
export function useWelcomeServices({ business, scope, category, content, dineOnly, aheadOnly }) {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const midnight = Date.parse(day) + 86400000;
  let refreshAt = Infinity;
  let items;
  const venue = category === 'HOSPITALITY' ? readStayVenue(business) : null;
  const path = category === 'HOSPITALITY' && !venue ? null : availabilityPath(category, business.id, day);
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
    const action = { icon, name, disabled, hint: disabled ? reason : hint, title: next, description: detail };
    choices.push(action);
    return action;
  }

  const { pickup, delivery } = data?.options || {};
  if (category === 'FOOD_BEVERAGE') {
    const dine = aheadOnly ? false : business.selfServiceDineIn;
    const ahead = typeof pickup === 'boolean' && typeof delivery === 'boolean' ? pickup || delivery : null;
    const method = pickup === true && delivery === true ? 'Pickup or delivery' : pickup === true ? 'Pickup' : 'Delivery';
    choice(Utensils, 'Dine in', dine, 'Scan your table code', 'Scan a table code', 'Have a seat, then scan the code on your table to join.');
    const order = choice(ShoppingBag, 'Order ahead', dineOnly ? false : ahead, method, 'Choose ' + method.toLowerCase(),
      'Confirm how to receive your order before checkout.', dine === true ? 'Only dine-in is available here' : 'Not available here');
    if (!order.disabled) {
      const methods = [
        { icon: Store, name: 'Takeaway', disabled: !pickup, hint: pickup ? 'Collect your order here' : 'Not available here', title: 'Pickup', description: 'Collect your order at the restaurant.' },
        { icon: Truck, name: 'Delivery', disabled: !delivery, hint: delivery ? 'Check your area at checkout' : 'Not available here', title: 'Delivery', description: 'Confirm your address at checkout.' },
      ];
      // The real entrance skips a redundant step with only one method.
      // Explicit simulations still expose both buttons to inspect their state.
      if (aheadOnly || (pickup && delivery)) order.options = methods;
      else {
        const only = methods.find((method) => !method.disabled);
        order.hint = method + ' only';
        order.title = only.title;
        order.description = only.description;
      }
    }
  } else if (category === 'RETAIL') {
    choice(Store, 'Collect in store', typeof delivery === 'boolean' ? pickup : null, 'Choose a pickup location', 'Collect in store', 'Browse items available for collection.');
    choice(Truck, 'Delivery', typeof pickup === 'boolean' ? delivery : null, 'Check your area at checkout', 'Delivery selected', 'Choose an address at checkout.');
  } else if (category === 'HOSPITALITY') {
    const events = Array.isArray(data?.stories) ? data.stories.filter((story) =>
      story?.businessProfileId === business.id && String(story.id ?? '').trim()
        && typeof story.mediaUrl === 'string' && story.mediaUrl.trim()
        && typeof story.caption === 'string' && /(^|\s)#event(?=\s|$)/i.test(story.caption)
        && (story.eventStartsAt == null || Date.parse(story.eventStartsAt) < Date.parse(story.expiresAt))
        && Date.parse(story.expiresAt) > now) : null;
    // The inventory snapshot is not a search for the customer's dates.
    choice(BedDouble, 'Find a room', true, 'View rooms and dates', 'Rooms and suites', 'Select dates to check room availability.');
    if (venue) {
      const uses = venue.types.map((type) => venueTypes[type]).join(', ');
      const limit = venue.capacity === 1 ? 'Up to 1 guest' : venue.capacity ? 'Up to ' + venue.capacity.toLocaleString('en-GH') + ' guests' : 'Ask about capacity';
      const hosting = choice(Calendar, 'Host an event', true, limit, 'Event space',
        uses + '. ' + limit + '. Contact the hotel for dates and prices.');
      hosting.items = [];
      const event = choice(Calendar, 'Events', events && events.length > 0, 'See what’s on at the hotel', 'Upcoming events', 'Explore events at this venue.', 'No current events');
      event.items = events?.map((story) => ({
        id: story.id, title: story.caption.replace(/(^|\s)#event(?=\s|$)/ig, ' ').trim() || 'Hotel event',
        images: [story.mediaUrl], ...welcomeSchedule(story.eventStartsAt), note: clean(story.eventLocation),
      }));
      if (events?.length) refreshAt = events.reduce((next, event) => Math.min(next, Date.parse(event.expiresAt)), midnight);
    }
  } else if (category === 'LOGISTICS') {
    const parcel = data?.date === day && Array.isArray(data.departures) ? data.departures.filter((trip) =>
      trip?.businessProfileId === business.id && String(trip.id ?? '').trim()
        && ['SCHEDULED', 'ACTIVE', 'DELAYED', 'BOARDING'].includes(trip.status)
        && trip.parcelRequestsOpen === true && Date.parse(trip.departureAt) > now) : null;
    refreshAt = (parcel || []).reduce((next, trip) => Math.min(next, Date.parse(trip.departureAt)), midnight);
    choice(Bus, 'Find a bus', true, 'Choose a route and departure', 'Next departures', 'Choose a destination to see available seats.');
    const send = choice(Package, 'Send a parcel', parcel && parcel.length > 0, 'See supported routes', 'Parcel routes', 'Select a route to see supported parcel sizes.', 'No eligible routes today');
    send.items = parcel?.map((trip) => ({ id: trip.id, title: [trip.origin, trip.destination].filter(Boolean).join(' → ') || '—', ...welcomeSchedule(trip.departureAt) }));
  } else if (category === 'FUEL') {
    const stations = Array.isArray(content.stations) ? content.stations.filter((station) =>
      clean(station?.id) && clean(station.id) !== 'null' && station.isActive !== false
      && (station.bizId == null || station.bizId === business.bizId)
      && (!station.businessProfileId || station.businessProfileId === business.id)) : null;
    const active = stations && stations.length > 0;
    const closed = active && stations.every((station) => stationClosedAt(station, now));
    const many = stations?.length > 1;
    choice(Fuel, 'Request fuel', active && !closed, many ? 'Choose where to request fuel' : 'Pay at the station',
      many ? 'Choose a station' : 'Choose a fuel grade', 'Confirm your station before entering an amount.',
      closed ? 'Closed now' : 'No station available');
    choice(MapPin, 'Station details', true, 'Services, hours and directions', 'Opening hours', 'Check the opening hours for this branch.');
    items = stationItems(stations, content.products, day);
    if (active) refreshAt = now.getTime() + 60000 - (now.getTime() % 60000);
  }
  useRefreshAt(refreshAt);
  const canOrderAhead = !paused && typeof pickup === 'boolean' && typeof delivery === 'boolean' && (pickup || delivery);
  return { heading, choices, canOrderAhead, items, browse: { name: browse, title, description }, retry: query.isError ? query.refetch : null };
}
