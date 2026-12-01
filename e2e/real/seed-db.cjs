// e2e/real/seed-db.cjs
// =============================================================================
// Prepares a LOCAL copy of the backend's database, after the demo seed
// (prisma/seed-demo.js), for the real-backend suite (npm run test:real).
// Test infrastructure only.
//
//   SEED_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres?sslmode=disable \
//   BACKEND_DIR=<a backend checkout with node_modules and a generated client> \
//     node e2e/real/seed-db.cjs
//
// It refuses any database that is not on this machine. It uses the backend's
// own generated Prisma client (and its bcryptjs, as the demo seed does), so
// the rows have the shapes the server reads. Running it twice changes nothing.
//
// Why: the demo seed gives one owner, demo-owner@azm.azm, all three of its
// businesses. The server answers an owner of several businesses for the
// OLDEST of them, always (backend services/ownedBusiness.js), and offers no
// way to choose another. So the suite gives each kind of business its own
// owner:
//   - the hotel (Royal Acacia Hotel) stays with demo-owner@azm.azm;
//   - the restaurant (Binta's Kitchen) moves to demo-owner-restaurant@azm.azm;
//   - the transit company (Accra Express Transit) moves to
//     demo-owner-transit@azm.azm.
// The new owners sign in with the demo password, like every demo account.
// Each business keeps everything it had (its products, orders, invoices,
// staff, trips): those hang off the business, not off its owner.
//
// And so that the suite can check the rule for an owner of several
// businesses, the hotel's owner is given a second, NEWER business
// (REAL_E2E_SECOND_BUSINESS below): they must keep being answered for the
// hotel, whatever is written to either business.
//
// The accounts are read back by e2e/real/accounts.js (OWNERS,
// SECOND_BUSINESS): keep the two in step.
//
// On the local single-session database (local-stack/pglite-server.mjs) run
// this while the backend is stopped, then start the backend.
// =============================================================================
'use strict';

const path = require('node:path');

const DEMO_PASSWORD = 'Demo1234!';
const HOTEL_OWNER = 'demo-owner@azm.azm';

/** The businesses that move, by the category the server keeps, and who to. */
const MOVES = [
  {
    category: 'FOOD_BEVERAGE', businessName: "Binta's Kitchen",
    owner: { email: 'demo-owner-restaurant@azm.azm', username: 'DemoRestaurantOwner', phoneHash: 'demo-owner-restaurant-hash' },
  },
  {
    category: 'LOGISTICS', businessName: 'Accra Express Transit',
    owner: { email: 'demo-owner-transit@azm.azm', username: 'DemoTransitOwner', phoneHash: 'demo-owner-transit-hash' },
  },
];

/** The hotel owner's second business: newer than the hotel, so never the one they are answered for. */
const REAL_E2E_SECOND_BUSINESS = {
  bizId: 'BIZ-778000001',
  businessName: "Real E2E: the hotel owner's newer business",
  category: 'LOGISTICS',
};

function refuseUnlessLocal(url) {
  let host;
  try { host = new URL(url).hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to seed ${host || 'an unparseable URL'}: only a database on this machine.`);
  }
}

async function main() {
  const url = process.env.SEED_DATABASE_URL;
  const backend = process.env.BACKEND_DIR;
  if (!url || !backend) throw new Error('Set SEED_DATABASE_URL and BACKEND_DIR.');
  refuseUnlessLocal(url);

  const fromBackend = (name) => require(path.join(backend, 'node_modules', name));
  const { PrismaClient } = fromBackend('@prisma/client');
  const bcrypt = fromBackend('bcryptjs');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const done = [];
  try {
    const hotelOwner = await prisma.user.findUnique({ where: { email: HOTEL_OWNER } });
    if (!hotelOwner) throw new Error(`The demo account ${HOTEL_OWNER} is missing: seed the demo data first (prisma/seed-demo.js).`);
    const hotel = await prisma.businessProfile.findFirst({
      where: { userId: hotelOwner.id, category: 'HOSPITALITY', businessName: 'Royal Acacia Hotel' },
    });
    if (!hotel) throw new Error(`${HOTEL_OWNER} owns no Royal Acacia Hotel: seed the demo data first (prisma/seed-demo.js).`);

    // ── an owner for the restaurant, and one for the transit company ────────
    for (const move of MOVES) {
      const business = await prisma.businessProfile.findFirst({
        where: { category: move.category, businessName: move.businessName },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      if (!business) throw new Error(`The demo business ${move.businessName} is missing: seed the demo data first (prisma/seed-demo.js).`);

      let owner = await prisma.user.findUnique({ where: { email: move.owner.email } });
      if (!owner) {
        owner = await prisma.user.create({ data: {
          username: move.owner.username,
          email: move.owner.email,
          password: bcrypt.hashSync(DEMO_PASSWORD, 12),
          role: 'VENDOR',
          phoneHash: move.owner.phoneHash,
        } });
        done.push(`the owner ${owner.email}`);
      }
      if (business.userId !== owner.id) {
        if (business.userId !== hotelOwner.id) {
          throw new Error(`${move.businessName} belongs to neither ${HOTEL_OWNER} nor ${owner.email}: not moving it.`);
        }
        await prisma.businessProfile.update({ where: { id: business.id }, data: { userId: owner.id } });
        done.push(`${move.businessName} moved to ${owner.email}`);
      }
    }

    // ── the hotel owner's newer business ────────────────────────────────────
    const second = await prisma.businessProfile.findUnique({ where: { bizId: REAL_E2E_SECOND_BUSINESS.bizId } });
    if (!second) {
      await prisma.businessProfile.create({ data: {
        userId: hotelOwner.id,
        bizId: REAL_E2E_SECOND_BUSINESS.bizId,
        businessName: REAL_E2E_SECOND_BUSINESS.businessName,
        category: REAL_E2E_SECOND_BUSINESS.category,
        description: 'Local test database only: a second business for the real-backend suite.',
        // Newer than the hotel by construction, whatever the clock says.
        createdAt: new Date(Math.max(Date.now(), hotel.createdAt.getTime() + 60_000)),
      } });
      done.push(`${REAL_E2E_SECOND_BUSINESS.businessName} for ${HOTEL_OWNER}`);
    } else if (second.userId !== hotelOwner.id) {
      throw new Error(`${REAL_E2E_SECOND_BUSINESS.bizId} belongs to someone other than ${HOTEL_OWNER}.`);
    }

    console.log(done.length ? `Seeded: ${done.join('; ')}.` : 'Already seeded: nothing changed.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
