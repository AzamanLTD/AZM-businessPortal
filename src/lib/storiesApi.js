// Stories that sell: the business's own products, room types and trips on a
// story its followers see for 24 hours.
//
// What the server sends (AZM-backend routes/storyRoutes.js):
//   GET  /api/stories/selling  { maxItems }. A server without it would post a
//        photo and drop the items without a word, so it is asked first.
//        With ?businessProfileId= also today: { limit, used, left, opensAt }, how
//        many stories with products are left today (the day in Accra). Null or
//        missing: not known, and nothing is said about it.
//   POST /api/stories  { linkedBizId, offers: [{ kind, id }], picture?, caption? }, or the same
//        as a form with `file`, offers as JSON text. 201 { story: { id, offers: [...] } }.
//        Needs marketing.publish in that business; an admin looking in may not post.
//        409 STORY_LIMIT_REACHED when nothing is left today. Without offers it is an
//        ordinary story, which never counts.
//   GET  /api/marketplace/business/:id/stories  { stories: [{ id, mediaUrl, caption, expiresAt,
//        userId, offers: [{ kind, id, name, imageUrl, priceGhs, state }] | null }] }. The offers
//        are read when the story is, so they carry today's price and stock.
//   DELETE /api/stories/:id  the person who posted it, or the business's owner.
import { request } from './apiCore';

export const STORY_MAX_ITEMS = 5;
const MAX_PAGES = 10;

const https = (urls) => (Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && u.startsWith('https://'));
const roomName = (type) => (type ? `${type[0].toUpperCase()}${type.slice(1).toLowerCase()} room` : 'Room');
const leaves = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Why an item cannot be bought from the story now, or null when it can. */
export const offerNotice = (state) => (state === 'READY' ? null : {
  SOLD_OUT: 'Sold out', NO_PRICE: 'No cedi price', CLOSED: 'Closed now', PAUSED: 'Orders are paused',
}[state] ?? 'Not on sale');

/** The first line of a description, cut as the server cuts it for the story. */
const oneLine = (text) => {
  const line = String(text || '').split(/[\r\n]+/).map((part) => part.replace(/\s+/g, ' ').trim()).find(Boolean) ?? null;
  if (!line || line.length <= 90) return line;
  const cut = line.slice(0, 89);
  const space = cut.lastIndexOf(' ');
  return `${(space > 45 ? cut.slice(0, space) : cut).trimEnd()}…`;
};
const fewLeft = (p) => (p.soldOut ? 'Sold out' : p.stockLeft === 1 ? 'One left' : p.stockLeft > 1 ? `${p.stockLeft} left` : null);

/**
 * What a story shows one after the other: { item, url }. The picture the shop
 * chose leads, with the product it belongs to; its own photo or video leads
 * with the first product. The others follow with their first picture.
 */
export function storySteps(items, picture, own) {
  const lead = (own ? null : items.find((i) => i.pictures.includes(picture))) ?? items[0] ?? null;
  return [
    { item: lead, url: own ?? (lead?.pictures.includes(picture) ? picture : lead?.pictures[0]) ?? null },
    ...items.filter((i) => i !== lead).map((item) => ({ item, url: item.pictures[0] ?? null })),
  ];
}

/** "in about 5 hours", for the time the next one can go up. */
export function untilWords(opensAt, now = Date.now()) {
  const hours = Math.round((new Date(opensAt).getTime() - now) / 3_600_000);
  return hours < 1 ? 'in less than an hour' : `in about ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

const productItem = (p) => ({
  kind: 'PRODUCT', id: p.id, name: p.name, pictures: https(p.imageUrls), priceGhs: p.priceGhs ?? null,
  note: p.soldOut ? 'Sold out' : p.priceGhs == null ? 'No cedi price yet' : null, about: oneLine(p.description), left: fewLeft(p),
});

/** What this business can put on a story, as its customers see it. */
async function shelf({ id, bizId, category }) {
  const items = [];
  if (category === 'HOSPITALITY') {
    const { data } = await request(`/api/marketplace/business/${encodeURIComponent(bizId)}`);
    const types = new Set();
    for (const room of data?.hotelRooms || []) {
      if (types.has(room.roomType)) continue; // one room stands for its type
      types.add(room.roomType);
      items.push({
        kind: 'ROOM', id: room.id, name: roomName(room.roomType), pictures: https(room.imageUrls), priceGhs: room.priceGhs ?? null,
        note: room.priceGhs == null ? 'No cedi price yet' : null,
        about: room.capacity > 0 ? `For ${room.capacity} ${room.capacity === 1 ? 'guest' : 'guests'}` : null,
      });
    }
  }
  if (category === 'LOGISTICS') {
    const { trips } = await request(`/api/marketplace/transit/trips?businessProfileId=${encodeURIComponent(id)}`);
    for (const trip of trips || []) {
      if (!(new Date(trip.departureAt) > new Date())) continue;
      items.push({
        kind: 'TRIP', id: trip.id, name: `${trip.origin} to ${trip.destination}`, pictures: https([trip.vehicle?.imageUrl]),
        priceGhs: trip.fareGhs ?? null, note: `Leaves ${leaves(trip.departureAt)}`, about: `Leaves ${leaves(trip.departureAt)}`,
      });
    }
  }
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const qs = new URLSearchParams({ limit: '50', ...(cursor ? { cursor } : {}) });
    const answer = await request(`/api/business/${encodeURIComponent(bizId)}/products?${qs}`);
    if (!Array.isArray(answer?.products)) throw new Error('The server answered the shelf in a shape this page does not recognise.');
    items.push(...answer.products.map(productItem));
    cursor = answer.hasMore ? answer.nextCursor : null;
    if (!cursor) break;
  }
  return items;
}

export const storiesApi = {
  /** True when the server takes items on a story; false when it is too old to. */
  selling: async () => {
    try {
      return Number.isInteger((await request('/api/stories/selling'))?.maxItems);
    } catch (e) {
      if ((e?.statusCode ?? e?.status) === 404) return false;
      throw e;
    }
  },
  /** { limit, used, left, opensAt } for this business today, or null when the server does not say. */
  today: async (businessId) => {
    const today = (await request(`/api/stories/selling?businessProfileId=${encodeURIComponent(businessId)}`))?.today;
    const known = today && Number.isInteger(today.limit) && Number.isInteger(today.left) && !Number.isNaN(Date.parse(today.opensAt));
    return known ? today : null;
  },
  shelf,
  running: async (businessId) => {
    const { stories } = await request(`/api/marketplace/business/${encodeURIComponent(businessId)}/stories`);
    if (!Array.isArray(stories)) throw new Error('The server answered the stories in a shape this page does not recognise.');
    return stories;
  },
  post: ({ businessId, items, picture, file, caption }) => {
    const offers = items.map(({ kind, id }) => ({ kind, id }));
    const words = caption?.trim();
    if (!file) {
      return request('/api/stories', {
        method: 'POST',
        body: JSON.stringify({ linkedBizId: businessId, ...(offers.length ? { offers } : {}), ...(picture ? { picture } : {}), ...(words ? { caption: words } : {}) }),
      });
    }
    const body = new FormData();
    body.append('linkedBizId', businessId);
    if (offers.length) body.append('offers', JSON.stringify(offers));
    if (words) body.append('caption', words);
    body.append('file', file, 'story'); // the name the file has on this device stays here
    return request('/api/stories', { method: 'POST', body, timeoutMs: 120_000 });
  },
  remove: (id) => request(`/api/stories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
