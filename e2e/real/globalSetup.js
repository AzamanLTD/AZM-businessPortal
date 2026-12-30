// e2e/real/globalSetup.js
// Before the real-backend suite: check the server is local and up, sign each
// business's owner in (and refuse to go on unless each is answered for their
// own business: the database must be prepared with e2e/real/seed-db.cjs), and
// give each business the staff the tests sign in as, through its owner's own
// employee routes. Nothing runs without REAL_API_URL.

import {
  API, ADMIN, OWNERS, STAFF, HOTEL, RESTAURANT, TRANSIT,
  assertLocal, enabled, forgetAll, mustApi, ownerOf, remember, session,
} from './accounts.js';

/** Add a person to the owner's business with exactly these rights, or set them if already there. */
async function ensureStaff(owner, person) {
  const list = await mustApi(owner, 'GET', '/api/business-os/employees');
  const found = (list.employees || []).find((e) => (e.user?.email || '').toLowerCase() === person.email);
  if (!found) {
    const made = await mustApi(owner, 'POST', '/api/business-os/employees', {
      azmId: person.email, role: person.role, title: person.title, permissions: person.permissions,
    });
    return made.employee;
  }
  if (found.status !== 'ACTIVE') {
    await mustApi(owner, 'PATCH', `/api/business-os/employees/${found.id}/status`, { status: 'ACTIVE' });
  }
  await mustApi(owner, 'POST', `/api/business-os/employees/${found.id}/permissions`, { permissions: person.permissions });
  return found;
}

export default async function setup() {
  if (!enabled) return;
  assertLocal();
  const health = await fetch(`${API}/health`, { redirect: 'error' })
    .then((response) => response.status === 200 ? response.json() : null)
    .catch(() => null);
  if (health?.status !== 'healthy') throw new Error(`Backend at ${API} failed GET /health.`);

  forgetAll();
  const businesses = {};
  for (const category of [HOTEL, RESTAURANT, TRANSIT]) {
    const { session: owner, business } = await ownerOf(category);
    businesses[category] = { id: business.id, name: business.businessName };
    for (const person of Object.values(STAFF).filter((p) => p.business === category)) {
      const employee = await ensureStaff(owner, person);
      remember(`employee:${person.key}`, { id: employee.id, businessProfileId: business.id });
    }
  }
  remember('businesses', businesses);

  // Sign everyone in now, in one place (five sign-ins a minute per address).
  for (const owner of Object.values(OWNERS)) await session(owner);
  if (ADMIN) await session(ADMIN);
}
