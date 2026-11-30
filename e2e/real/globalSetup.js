// e2e/real/globalSetup.js
// Before the real-backend suite: check the server is local and up, sign the
// owner in, and give each business the staff the tests sign in as, through
// the owner's own employee routes. Nothing runs without REAL_API_URL.

import {
  API, ADMIN, OWNER, STAFF, HOTEL, RESTAURANT, TRANSIT,
  assertLocal, enabled, forgetAll, mustApi, ownerActsFor, remember, session,
} from './accounts.js';

/** Add a person to the owner's current business with exactly these rights, or set them if already there. */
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
  const health = await fetch(`${API}/health`).then((r) => r.json()).catch(() => null);
  if (!health || health.database !== 'connected') throw new Error(`No backend answering at ${API} (GET /health).`);

  forgetAll();
  const businesses = {};
  for (const category of [HOTEL, RESTAURANT, TRANSIT]) {
    const { session: owner, business } = await ownerActsFor(category);
    businesses[category] = { id: business.id, name: business.businessName };
    for (const person of Object.values(STAFF).filter((p) => p.business === category)) {
      const employee = await ensureStaff(owner, person);
      remember(`employee:${person.key}`, { id: employee.id, businessProfileId: business.id });
    }
  }
  remember('businesses', businesses);

  // Sign everyone in now, in one place (five sign-ins a minute per address).
  await session(OWNER);
  if (ADMIN) await session(ADMIN);
}
