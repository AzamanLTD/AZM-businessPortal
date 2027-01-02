// These are the uses offered by the property, independent of any public poster.
export const venueTypes = {
  WEDDING: 'Weddings',
  CONFERENCE: 'Conferences',
  MEETING: 'Meetings',
  PARTY: 'Parties',
  POOL_PARTY: 'Pool parties',
  GATHERING: 'Gatherings',
  FUNERAL: 'Funerals',
  OTHER: 'Other events',
};

export function readStayVenue(business) {
  const value = business?.businessMeta?.stayVenue;
  if (value?.enabled !== true || !Array.isArray(value.types)) return null;
  const types = Object.keys(venueTypes).filter((type) => value.types.includes(type));
  if (!types.length || types.length !== value.types.length) return null;
  const capacity = value.capacity ?? null;
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000000)) return null;
  return { enabled: true, types, capacity };
}
