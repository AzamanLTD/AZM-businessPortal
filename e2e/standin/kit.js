// e2e/standin/kit.js
// What every stand-in server answers with. Test infrastructure only.
//
// An area's stand-in is a module exporting `<area>StandIn(q, who)` that returns
// `{ routes }`, each route `{ verb, pattern, feed, full?, answer }`:
//   verb     'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
//   pattern  a RegExp tested against the path WITHOUT the query string (or
//            with it, when `full: true`); its groups reach `answer` as `match`
//   feed     a name that `?fail=<name>` turns into a 500, or null
//   answer   (match, body, url) => { status, body }
// `who` is the caller and the business (see home.js): { isOwner, isAdmin,
// holds(...rights), empty, type, bizProfile, user, OWNER_ID }.

export const ok = (body) => ({ status: 200, body });
export const created = (body) => ({ status: 201, body });
export const refused = (message = 'You do not have permission for this.') => ({ status: 403, body: { success: false, message } });
export const notFound = (message = 'Not found') => ({ status: 404, body: { success: false, message } });
export const invalid = (message, extra = {}) => ({ status: 400, body: { success: false, message, ...extra } });
export const broken = () => ({ status: 500, body: { success: false, message: 'Internal error' } });

const DAY = 86_400_000;
export const daysAgo = (n, hour = 12) => {
  const d = new Date(Date.now() - n * DAY);
  d.setHours(hour, (n * 17) % 60, 0, 0);
  return d.toISOString();
};
export const inDays = (n, hour = 12) => daysAgo(-n, hour);
export const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
export const inHours = (h) => hoursAgo(-h);
export const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();
/** YYYY-MM-DD in local time, as the portal sends dates. */
export const localDay = (offset = 0) => {
  const d = new Date(Date.now() + offset * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A deterministic pick, so the same page shows the same data on every load. */
export const pick = (list, i) => list[((i % list.length) + list.length) % list.length];

/** A uuid-shaped id that is the same on every load: `ns` names the kind of row, `n` the row. */
export const uid = (ns, n) => {
  const h = (k) => (Math.imul(ns * 1009 + n * 7919 + k * 104729, 2654435761) >>> 0).toString(16).padStart(8, '0');
  return `${h(1)}-${h(2).slice(0, 4)}-4${h(3).slice(0, 3)}-a${h(4).slice(0, 3)}-${h(5)}${h(6).slice(0, 4)}`;
};

/** Names that read as the people and places a Ghanaian business deals with. */
export const PEOPLE = [
  'Ama Owusu', 'Kofi Boateng', 'Efua Mensah', 'Yaw Darko', 'Akosua Asante', 'Kwame Nkansah',
  'Abena Ofori', 'Kojo Appiah', 'Adwoa Sarpong', 'Kwesi Amoah', 'Esi Quaye', 'Nana Agyeman',
  'Afia Badu', 'Fiifi Ansah', 'Akua Frimpong', 'Kobby Tetteh',
];
export const PLACES = ['Accra', 'Kumasi', 'Takoradi', 'Cape Coast', 'Tamale', 'Ho', 'Koforidua', 'Tema'];
