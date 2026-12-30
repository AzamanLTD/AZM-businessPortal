// e2e/standin/transit.js
// =============================================================================
// A stand-in server for the transit pages: trips, fleet, drivers, cargo and
// manifests. It keeps its data in memory and answers AS THE SERVER DOES: the
// real routes' envelopes, field names, enum values and refusals, each named
// beside the route. When a route changes, change it here. Test infrastructure
// only.
//
// What the pages call, and who answers it:
//   Ride uses tripList before the generic home schedule.
//   everything else the five pages call is answered below.
//
// Notes on fidelity:
//   - Decimal columns reach the client as JSON numbers (Decimal.toJSON gives a
//     number), like Float and Int; dates as ISO strings.
//   - Where the server's text is Prisma's own validation message, the status
//     and the { success: false, message } envelope are the server's (wrap() in
//     routes/businessOSRoutes.js) and the message text is an approximation.
//   - ?qronly=1 makes the business board by QR only (policy.allowIdCheck false).
//   - ?reservations=1 answers as a server that takes direct payments for reserved seats
//     (services/transitReservationService.js); without it those routes are 404, as before it.
//   - ?countertickets=1 adds two walk-up cash sales (no account, a ticket code) to
//     the trip that is boarding.
// =============================================================================

import { ok, created, refused, notFound, invalid, daysAgo, hoursAgo, inHours, minutesAgo, PEOPLE } from './kit.js';

export function transitStandIn(q, who) {
  const { isOwner, isAdmin, holds, empty } = who;
  const BP = (who.bizProfile && who.bizProfile.id) || 'biz-1';
  const OWNER_ID = who.OWNER_ID ?? 20;
  const policy = { allowIdCheck: !q.has('qronly') };
  const reserving = q.has('reservations');

  // ── small helpers ───────────────────────────────────────────────────────────
  const hex = (n, len) => Math.abs(Math.trunc(n)).toString(16).padStart(len, '0').slice(-len);
  const uid = (kind, n) => `${hex(kind * 7919 + n * 104729, 8)}-${hex(n * 31 + kind, 4)}-4${hex(n * 17 + kind, 3)}-8${hex(kind * 131 + n, 3)}-${hex(kind * 1_000_003 + n * 7, 12)}`;
  let seq = 1000;
  const fresh = (kind) => uid(kind, seq++);
  // A Prisma Decimal reaches the client as a JSON NUMBER (Decimal.toJSON returns a number).
  const usdc = (n) => Number(Number(n).toFixed(8));   // Decimal(20,8)
  const dec2 = (n) => Number(Number(n).toFixed(2));   // Decimal(x,2)
  const iso = (d) => new Date(d).toISOString();
  const nowIso = () => new Date().toISOString();
  const search = (url) => new URL(url, 'http://localhost').searchParams;
  const img = (hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><rect width='160' height='160' fill='hsl(${hue} 45% 82%)'/><circle cx='80' cy='80' r='46' fill='hsl(${hue} 55% 62%)'/></svg>`)}`;

  // The refusal of middleware/requirePermission.js, for a caller holding none of the keys.
  const need = (...keys) => {
    if (holds(...keys)) return null;
    const r = refused(`You do not have permission to perform this action. Required: ${keys.join(' or ')}`);
    return { status: r.status, body: { ...r.body, requiredPermission: keys.length === 1 ? keys[0] : keys } };
  };
  const gated = (keys, fn) => (match, body, url) => need(...keys) || fn(match, body, url);
  // controllers/marketplaceController.js: services/businessActor.js actorProfile finds the business
  // from the caller's OWN user (owner, or ACTIVE staff holding one of the rights). An admin looking
  // in has no business of their own, so is answered "not found", like staff without the right.
  const actorOk = (...keys) => isOwner || (!isAdmin && holds(...keys));
  const noProfile = () => notFound('Business profile not found.');
  const conflict = (message, extra = {}) => ({ status: 409, body: { success: false, ...extra, message } });
  const prismaInvalid = (call, detail) => invalid(`\nInvalid \`prisma.${call}()\` invocation:\n\n\n${detail}`);

  // ── the passengers (Users) ──────────────────────────────────────────────────
  const PAX = PEOPLE.map((name, i) => ({
    id: 300 + i,
    azamanId: `AZM-${String(100000412 + i * 1739).padStart(9, '0')}`,
    username: name.toLowerCase().replace(/[^a-z]+/g, '.'),
    name,
    displayName: i % 5 === 4 ? null : name,                              // some have no display name
    legalName: i % 4 === 1 ? `${name} Jnr` : (i % 7 === 6 ? null : name), // the name on their ID
    profilePictureUrl: i % 3 === 0 ? null : img(i * 23),
    kycStatus: ['VERIFIED', 'UNVERIFIED', 'PENDING', 'VERIFIED'][i % 4],
  }));
  const paxById = (id) => PAX.find((p) => p.id === id) || null;

  // ── seat grids ──────────────────────────────────────────────────────────────
  const LETTERS = 'ABCDEFGH';
  const grid = (rows, cols, { none = [], vip = [], standard = [], blocked = [], plain = false } = {}) => {
    const cells = [];
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        const seatId = `${r}${LETTERS[c - 1]}`;
        const base = { seatId, row: r, col: c, type: none.includes(seatId) ? 'NONE' : (c === 1 || c === cols ? 'WINDOW' : 'AISLE') };
        cells.push(plain ? base : {
          ...base,
          tier: vip.includes(seatId) ? 'VIP' : standard.includes(seatId) ? 'STANDARD' : 'ECONOMY',
          status: blocked.includes(seatId) ? 'BLOCKED' : 'AVAILABLE',
        });
      }
    }
    return cells;
  };
  // services/transitSeatLayout.js
  const NON_SEAT_TYPES = ['NONE', 'EMPTY'];
  const SEAT_TIERS = ['VIP', 'STANDARD', 'ECONOMY'];
  const ACTIVE_BOOKING_STATUSES = ['PENDING', 'CONFIRMED', 'IN_PROGRESS'];
  const CLOSED_TRIP_STATUSES = ['CANCELLED', 'DEPARTED', 'COMPLETED'];
  const isSeatCell = (c) => Boolean(c && c.seatId != null && !NON_SEAT_TYPES.includes(String(c.type || '').toUpperCase()));
  const isBlockedCell = (c) => String((c && c.status) || '').toUpperCase() === 'BLOCKED';
  const bookableSeats = (layout) => (Array.isArray(layout) ? layout.filter((c) => isSeatCell(c) && !isBlockedCell(c)) : []);

  // ── the fleet ───────────────────────────────────────────────────────────────
  const vehicles = [];
  const seatMaps = new Map(); // vehicleId -> TransitSeatMap row
  const addVehicle = (o) => {
    const n = vehicles.length + 1;
    const v = {
      id: uid(1, n), businessProfileId: BP, type: o.type, make: o.make ?? null, model: o.model ?? null, year: o.year ?? null,
      color: o.color ?? null, licensePlate: o.plate ?? null, capacity: o.capacity, imageUrl: o.image ?? null,
      isActive: o.isActive !== false, driverName: o.driver ?? null, driverPhone: o.phone ?? null, driverPhotoUrl: null,
      metadata: null, createdAt: daysAgo(400 - n * 20), updatedAt: daysAgo(10 + n),
    };
    vehicles.push(v);
    if (o.map) seatMaps.set(v.id, { id: uid(9, n), vehicleId: v.id, layout: o.map.layout, rows: o.map.rows, cols: o.map.cols, createdAt: daysAgo(200), updatedAt: daysAgo(30 + n) });
    return v;
  };
  const vehicleById = (id) => vehicles.find((v) => v.id === id) || null;

  // ── employees (the drivers) ─────────────────────────────────────────────────
  const employees = [];
  const addEmployee = (name, userId, role, title, status = 'ACTIVE') => {
    const n = employees.length + 1;
    const username = name.toLowerCase().replace(/[^a-z]+/g, '_');
    employees.push({
      id: uid(6, n), businessProfileId: BP, userId, role, status, title, department: 'Driving',
      payrollType: 'SALARY', salaryAmount: usdc(180 + n * 15), hourlyRate: null, paymentPreference: 'AZAMAN_BALANCE', smartRouteId: null,
      permissions: [], totalShifts: 40 + n * 6, totalHours: dec2(320 + n * 41), lateCount: n % 3, noShowCount: n % 2,
      rating: dec2(4.2 + (n % 4) * 0.2), ratingCount: 10 + n * 3, accruedWages: usdc(40 + n * 3), withdrawnEarly: usdc(0), ewaEligible: true,
      hireDate: daysAgo(300 - n * 30), terminationDate: null, emergencyContact: null, notes: null, pinCode: null,
      createdAt: daysAgo(300 - n * 30), updatedAt: daysAgo(n),
      _user: { username, email: `${username}@chefabby.example` },
    });
  };
  const employeeById = (id) => employees.find((e) => e.id === id) || null;

  // ── trips, bookings, cargo, templates, assignments, maintenance ─────────────
  const trips = [];
  const tripById = (id) => trips.find((t) => t.id === id) || null;
  const tripNo = {};
  // parseTierFaresGhs (services/transitFares): { VIP: '180' } -> { VIP: '180.00' }; an empty tier is left out (it pays the trip fare).
  const tierFaresOk = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
    && Object.values(v).every((x) => x === null || x === '' || (/^\d+(\.\d{1,2})?$/.test(String(x).trim()) && Number(x) > 0));
  const tierFaresText = (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== '').map(([k, x]) => [k, Number(x).toFixed(2)]));
  // A trip priced in cedis carries fareGhs (a fixture: ten cedis to a fixture dollar, typed by the operator); an older dollar trip has none (null).
  const addTrip = (key, vehicle, routeName, origin, destination, depHours, durMins, fare, status, metadata = null, legacy = false) => {
    const n = trips.length + 1;
    const dep = inHours(depHours);
    const t = {
      id: uid(2, n), businessProfileId: BP, vehicleId: vehicle.id, routeName, origin, destination, departureAt: dep,
      arrivalAt: durMins ? iso(new Date(dep).getTime() + durMins * 60_000) : null, fareUsdc: usdc(fare), fareGhs: legacy ? null : (fare * 10).toFixed(2),
      availableSeats: 0, status, metadata, createdAt: daysAgo(30 + n), updatedAt: daysAgo(1),
    };
    trips.push(t);
    tripNo[key] = t;
    return t;
  };

  const bookings = [];
  const bookingById = (id) => bookings.find((b) => b.id === id) || null;
  const addBooking = (tripKey, pax, seatIds, status, escrowStatus, extra = {}) => {
    const t = tripNo[tripKey];
    const n = bookings.length + 1;
    bookings.push({
      id: uid(3, n), tripId: t.id, customerId: pax === null ? null : PAX[pax].id, status, escrowStatus,
      seats: seatIds.map((seatId, i) => ({ seatId, passengerName: i === 0 ? (pax === null ? null : PAX[pax].name) : (extra.companions && extra.companions[i - 1]) || null })),
      amount: extra.amount ?? Number(t.fareUsdc) * seatIds.length,
      amountGhs: extra.amountGhs ?? (t.fareGhs == null ? null : ((extra.amount ?? Number(t.fareUsdc) * seatIds.length) * 10).toFixed(2)),
      bookingRef: extra.bookingRef ?? `TRN-${String(new Date(t.departureAt).getUTCMonth() + 1).padStart(2, '0')}${String(new Date(t.departureAt).getUTCDate()).padStart(2, '0')}-${hex(n * 40503, 4).toUpperCase()}`,
      createdAt: hoursAgo(120 - n), updatedAt: hoursAgo(60 - n), metadata: extra.metadata ?? null,
      checkedInAt: extra.checkedInAt ?? null, pickupTime: extra.checkedInAt ?? null,
      expiresAt: extra.heldUntil ?? null, customerNote: extra.customerNote ?? null,
    });
  };

  const cargo = [];
  const parcelById = (id) => cargo.find((c) => c.id === id) || null;
  const addParcel = (tripKey, status, sender, receiver, description, kg, price, o = {}) => {
    const n = cargo.length + 1;
    cargo.push({
      id: uid(7, n), transitTripId: tripNo[tripKey].id, businessProfileId: BP,
      senderName: PAX[sender].name, senderPhone: o.noSenderPhone ? null : `+23324${String(5100000 + sender * 7311).slice(0, 7)}`,
      receiverName: PAX[receiver].name, receiverPhone: `+23355${String(2200000 + receiver * 4177).slice(0, 7)}`,
      receiverAddress: o.noAddress ? null : (o.address || `House ${10 + n}, ${['Adum', 'Osu', 'Kaneshie', 'Takoradi Market Circle', 'Tamale Central'][n % 5]}`),
      description, weightKg: kg, priceUsdc: usdc(price), priceGhs: null, fragile: Boolean(o.fragile), notes: o.notes ?? null, status,
      // The two oldest parcels were taken in before parcels had a number and a code.
      waybillNumber: n <= 2 ? null : `W-${String(n * 7919).padStart(6, '2').slice(-6)}`, code: n <= 2 ? null : '482913', tries: 0,
      loadedAt: o.loadedAt ?? null, deliveredAt: o.deliveredAt ?? null, proofOfDeliveryUrl: o.proof ?? null,
      createdAt: hoursAgo(90 - n * 3), updatedAt: hoursAgo(20 - n),
    });
  };

  const templates = [];
  const addTemplate = (name, origin, destination, fare, mins, vehicle, times, notes = null) => {
    const n = templates.length + 1;
    templates.push({
      id: uid(8, n), businessProfileId: BP, name, origin, destination, typicalFareUsdc: usdc(fare), typicalFareGhs: (fare * 10).toFixed(2), typicalDurationMins: mins,
      vehicleId: vehicle ? vehicle.id : null, defaultDepartureTimes: times, notes, isActive: true,
      createdAt: daysAgo(90 - n * 8), updatedAt: daysAgo(5 + n),
    });
  };

  const maint = [];
  const addMaint = (vehicle, type, status, schedDays, description, cost, o = {}) => {
    const n = maint.length + 1;
    maint.push({
      id: uid(4, n), businessProfileId: BP, vehicleId: vehicle.id, type, status, scheduledDate: daysAgo(-schedDays, 9),
      completedDate: o.completedDate ?? null, description, cost: usdc(cost), costGhs: o.costGhs ?? null, serviceProvider: o.provider ?? null,
      odometerAtService: o.odometer ?? null, nextServiceDue: o.nextDue ?? null, partsCost: usdc(o.parts ?? 0), laborCost: usdc(o.labor ?? 0),
      notes: o.notes ?? null, createdAt: daysAgo(40 - n), updatedAt: daysAgo(3),
    });
  };

  const assignments = [];
  const addAssignment = (emp, trip, vehicle, dateOffsetDays, role, shift, status, o = {}) => {
    const n = assignments.length + 1;
    const day = new Date();
    // A calendar date, as the portal sends it ('YYYY-MM-DD' in the person's own day): stored at UTC midnight.
    const date = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate() + dateOffsetDays));
    assignments.push({
      id: uid(5, n), businessProfileId: BP, tripId: trip ? trip.id : null, vehicleId: vehicle ? vehicle.id : null,
      employeeId: employees[emp].id, userId: employees[emp].userId, assignmentDate: date.toISOString(), role, shiftLabel: shift ?? null,
      status, checkedInAt: o.checkedInAt ?? null, startedAt: o.startedAt ?? null, completedAt: o.completedAt ?? null,
      routeName: null, departureTime: null, createdAt: daysAgo(3), updatedAt: daysAgo(1),
    });
  };

  if (!empty) {
    // Vehicles. A Decimal-free table; seat maps as the seat editors save them.
    const bus = addVehicle({ type: 'BUS', make: 'Yutong', model: 'ZK6122H9', year: 2022, color: 'White / Green stripe', plate: 'GR-4471-22', capacity: 45, driver: 'Kofi Boateng', phone: '+233 24 412 8801', image: img(150),
      map: { rows: 12, cols: 4, layout: grid(12, 4, { none: ['1C', '1D', '12B'], vip: ['2A', '2B', '2C', '2D'], standard: ['3A', '3B', '3C', '3D'] }) } });
    const tour = addVehicle({ type: 'BUS', make: 'Mercedes-Benz', model: 'Tourismo RHD', year: 2020, color: 'Silver', plate: 'AS-2290-20', capacity: 50, driver: 'Yaw Darko', phone: '+233 20 118 4466', image: img(210),
      map: { rows: 13, cols: 4, layout: grid(13, 4, { none: ['1C', '1D'], vip: ['2A', '2B', '2C', '2D'] }) } });
    const coaster = addVehicle({ type: 'BUS', make: 'Toyota', model: 'Coaster', year: 2021, color: 'White / Blue stripe', plate: 'GT-2208-21', capacity: 30, driver: 'Kwesi Amoah', phone: '+233 54 903 2217', image: img(30),
      map: { rows: 8, cols: 4, layout: grid(8, 4, { none: ['1C', '1D'] }) } });
    const hiace = addVehicle({ type: 'VAN', make: 'Toyota', model: 'HiAce', year: 2018, color: 'White', plate: 'AS-9013-18', capacity: 15, driver: 'Kojo Appiah', phone: '+233 24 770 9150',
      map: { rows: 4, cols: 4, layout: grid(4, 4, { none: ['1C'], plain: true }) } });
    const h1 = addVehicle({ type: 'VAN', make: 'Hyundai', model: 'H1', year: 2020, color: 'Grey', plate: 'WR-1175-20', capacity: 12, image: img(260) });
    const truck = addVehicle({ type: 'TRUCK', make: 'Isuzu', model: 'NPR', year: 2017, color: 'Red', plate: 'ER-5560-17', capacity: 2, driver: 'Fiifi Ansah', phone: '+233 27 334 8820' });
    const car = addVehicle({ type: 'CAR', make: 'Toyota', model: 'Corolla', year: 2016, color: 'Black', plate: 'GN-3321-16', capacity: 4, isActive: false });
    const coach = addVehicle({ type: 'BUS', make: "MAN Lion's Coach Executive Edition Intercity Express", model: 'R07 Executive Sleeper (Long Wheelbase)', capacity: 40,
      map: { rows: 10, cols: 4, layout: grid(10, 4, { vip: ['2A', '2B', '2C', '2D'], blocked: ['10A'] }) } });   // no plate, colour, year or driver

    addEmployee('Kofi Boateng', 401, 'DRIVER', 'Senior driver');
    addEmployee('Yaw Darko', 402, 'DRIVER', 'Driver');
    addEmployee('Kwesi Amoah', 403, 'DRIVER', 'Driver');
    addEmployee('Kojo Appiah', 404, 'DRIVER', 'Relief driver');
    addEmployee('Fiifi Ansah', 405, 'MANAGER', 'Depot manager');
    addEmployee('Nana Kwabena Owusu-Ansah Agyeman-Badu', 406, 'DRIVER', 'Long-distance driver');
    addEmployee('Selorm Agbeko', 407, 'DRIVER', 'Driver', 'SUSPENDED');
    addEmployee('Dela Kumah', 408, 'STAFF', 'Loader');

    // Trips: [key, vehicle, route, from, to, hours from now, minutes, fare, status]
    addTrip('t1', bus, 'Accra - Kumasi Express', 'Accra Neoplan Station', 'Kumasi Asafo Terminal', 0.5, 270, 12, 'BOARDING', { tierFares: { VIP: 18, STANDARD: 14 }, tierFaresGhs: { VIP: '180.00', STANDARD: '140.00' } });
    addTrip('t2', coaster, 'Accra - Cape Coast Shuttle', 'Accra Kaneshie', 'Cape Coast Pedu', 3, 165, 9, 'SCHEDULED');
    addTrip('t3', tour, 'Kumasi - Tamale Overnight', 'Kumasi Kejetia', 'Tamale Central', 20, 420, 22.5, 'SCHEDULED');
    addTrip('t4', hiace, 'Accra - Takoradi Daily', 'Accra Circle', 'Takoradi Market Circle', 26, null, 14, 'SCHEDULED', null, true);
    addTrip('t5', h1, 'Accra - Ho Weekend (Delayed 30m)', 'Accra Madina', 'Ho Bankoe', 30, 240, 10, 'DELAYED');
    addTrip('t6', bus, 'Accra - Tema Commuter', 'Accra Circle', 'Tema Station', -2, 60, 3, 'DEPARTED');
    addTrip('t7', tour, 'Accra - Kumasi Express', 'Accra Neoplan Station', 'Kumasi Asafo Terminal', -26, 270, 12, 'COMPLETED');
    addTrip('t8', bus, 'Kumasi - Accra Express', 'Kumasi Asafo Terminal', 'Accra Neoplan Station', -50, 270, 12, 'COMPLETED');
    addTrip('t9', hiace, 'Accra - Koforidua Shuttle', 'Accra Madina', 'Koforidua Station', 50, 150, 7.5, 'SCHEDULED');
    addTrip('t10', coaster, 'Takoradi - Accra Daily', 'Takoradi Market Circle', 'Accra Circle', 74, 300, 14, 'CANCELLED');
    addTrip('t11', coach, 'Accra Kaneshie Terminal to Tamale Central Executive Overnight Sleeper Service', 'Accra Kaneshie Terminal', 'Tamale Central Bus Terminal', 98, null, 35, 'SCHEDULED');
    addTrip('t12', bus, 'Accra - Kumasi Express', 'Accra Neoplan Station', 'Kumasi Asafo Terminal', 122, 270, 12, 'SCHEDULED');
    addTrip('t13', coaster, 'Cape Coast - Accra Shuttle', 'Cape Coast Pedu', 'Accra Kaneshie', 146, 165, 9, 'SCHEDULED');
    addTrip('t14', tour, 'Accra - Kumasi Express [REPLACEMENT]', 'Accra Neoplan Station', 'Kumasi Asafo Terminal', 8, 270, 12, 'ACTIVE');
    addTrip('t15', coach, 'Accra - Sunyani Overnight', 'Accra Kaneshie Terminal', 'Sunyani Station', -5, 390, 18, 'SCHEDULED');   // departure passed, still SCHEDULED

    const board = (method, minsAgo, extra = {}) => ({ boarding: { method, at: minutesAgo(minsAgo), passengerConfirmedAt: null, ...extra } });
    // t1: boarding opens an hour before, so the "Board by ID" button shows for the waiting ones
    addBooking('t1', 0, ['1A', '1B'], 'CONFIRMED', 'FUNDED', { companions: ['Kwabena Owusu'] });
    addBooking('t1', 1, ['2A'], 'CONFIRMED', 'FUNDED', { amount: 18 });
    addBooking('t1', 2, ['2D'], 'CONFIRMED', 'FUNDED', { amount: 18 });
    addBooking('t1', 3, ['3A'], 'CONFIRMED', null);                                      // reserved, not paid
    addBooking('t1', 4, ['3B'], 'IN_PROGRESS', 'FUNDED', { metadata: board('QR_TOKEN', 12), checkedInAt: minutesAgo(12) });
    addBooking('t1', 5, ['4A', '4B'], 'IN_PROGRESS', 'FUNDED', { metadata: board('ID_CHECK', 8, { by: OWNER_ID, azamanId: PAX[5].azamanId }), checkedInAt: minutesAgo(8) });
    addBooking('t1', 6, ['5C'], 'IN_PROGRESS', 'FUNDED', { metadata: board('QR_TOKEN', 5), checkedInAt: minutesAgo(5) });
    addBooking('t1', 7, ['6A'], 'CONFIRMED', 'FUNDED');
    addBooking('t1', 8, ['6D'], 'CANCELLED', 'REFUNDED');
    addBooking('t1', 9, ['7A', '7B', '7C'], 'CONFIRMED', 'FUNDED', { companions: ['Esi Boateng', 'Kojo Boateng'] });
    addBooking('t1', 10, ['8B'], 'PENDING', null);
    if (reserving) {
      addBooking('t2', 11, ['5A', '5B'], 'PENDING', null, { companions: ['Akosua Frimpong'], heldUntil: inHours(1), customerNote: 'Two bags' });
      addBooking('t3', 13, ['7A'], 'PENDING', null, { heldUntil: inHours(4) });
    }
    if (q.has('countertickets')) {
      // As services/transitCounterSaleService.js sellForCash writes them: no customer, no escrow, no USDC.
      const counterSale = (name, code) => ({ channel: 'COUNTER', paidBy: 'CASH', soldBy: OWNER_ID, soldAt: minutesAgo(50), buyer: { name, phone: null }, ticket: { code } });
      addBooking('t1', null, ['9A', '9B'], 'CONFIRMED', null, { amount: 0, amountGhs: '240.00', bookingRef: 'TRN-0A1B2C3D', metadata: counterSale('Efua Sarpong', 'ABC234') });
      addBooking('t1', null, ['9C'], 'CONFIRMED', null, { amount: 0, amountGhs: '120.00', bookingRef: 'TRN-4E5F6A7B', metadata: counterSale('Yaw Mensah', 'XYZ789') });
    }
    // t6: on the road
    addBooking('t6', 11, ['9A'], 'COMPLETED', 'RELEASED', { metadata: board('QR_TOKEN', 130) });
    addBooking('t6', 12, ['9B'], 'IN_PROGRESS', 'FUNDED', { metadata: board('QR_TOKEN', 118), checkedInAt: minutesAgo(118) });
    addBooking('t6', 13, ['9C', '9D'], 'IN_PROGRESS', 'FUNDED', { metadata: board('ID_CHECK', 110, { by: OWNER_ID, azamanId: PAX[13].azamanId, passengerConfirmedAt: minutesAgo(100) }), checkedInAt: minutesAgo(110) });
    addBooking('t6', 14, ['10A'], 'NO_SHOW', 'RELEASED');
    addBooking('t6', 15, ['10B'], 'NO_SHOW', null);
    addBooking('t6', 0, ['10C'], 'CONFIRMED', 'FUNDED');                                  // never boarded; the window has closed
    addBooking('t6', 2, ['10D'], 'COMPLETED', 'DISPUTED', { metadata: board('ID_CHECK', 125, { by: OWNER_ID, azamanId: PAX[2].azamanId }) });
    addBooking('t2', 3, ['1A'], 'CONFIRMED', 'FUNDED');
    addBooking('t2', 4, ['1B'], 'CONFIRMED', 'FUNDED');
    addBooking('t2', 5, ['2A', '2B'], 'CONFIRMED', 'FUNDED');
    addBooking('t2', 6, ['2C'], 'CONFIRMED', null);
    addBooking('t2', 7, ['3A'], 'CONFIRMED', 'FUNDED');
    addBooking('t2', 8, ['4D'], 'CONFIRMED', 'FUNDED');
    addBooking('t3', 9, ['2A', '2B'], 'CONFIRMED', 'FUNDED', { amount: 60 });
    addBooking('t3', 10, ['3A'], 'CONFIRMED', 'FUNDED');
    addBooking('t3', 11, ['5C'], 'CONFIRMED', 'FUNDED');
    addBooking('t3', 12, ['6D'], 'CONFIRMED', null);
    addBooking('t4', 13, ['1A'], 'CONFIRMED', 'FUNDED');
    addBooking('t4', 14, ['2A', '2B'], 'CONFIRMED', 'FUNDED');
    addBooking('t9', 15, ['3A'], 'CONFIRMED', 'FUNDED');
    addBooking('t14', 0, ['3A', '3B'], 'CONFIRMED', 'FUNDED');
    addBooking('t14', 1, ['4A'], 'CONFIRMED', 'FUNDED');
    addBooking('t14', 2, ['4D'], 'CONFIRMED', 'FUNDED');
    addBooking('t15', 3, ['3A'], 'CONFIRMED', 'FUNDED');
    addBooking('t15', 4, ['3B'], 'CONFIRMED', 'FUNDED');
    for (const [i, seat] of [['2A'], ['2B'], ['3A'], ['3B'], ['4C']].entries()) addBooking('t7', 5 + i, seat, 'COMPLETED', 'RELEASED', { metadata: board('QR_TOKEN', 26 * 60 + 40 - i) });
    addBooking('t7', 11, ['5A'], 'COMPLETED', 'DISPUTED', { metadata: board('ID_CHECK', 26 * 60 + 35, { by: OWNER_ID, azamanId: PAX[11].azamanId }) });
    for (const [i, seat] of [['1A'], ['1B'], ['2A']].entries()) addBooking('t8', 12 + i, seat, 'COMPLETED', 'RELEASED', { metadata: board('QR_TOKEN', 50 * 60 + 20 - i) });
    addBooking('t10', 14, ['2A'], 'CANCELLED', 'REFUNDED');
    addBooking('t10', 15, ['2B', '2C'], 'CANCELLED', 'REFUNDED');

    // Cargo parcels on those trips
    addParcel('t1', 'PENDING', 0, 9, 'Carton of Kente cloth (6 pieces)', 14.5, 18);
    addParcel('t1', 'LOADED', 3, 10, 'Laptop in padded case', 3.2, 25, { fragile: true, loadedAt: minutesAgo(25), notes: 'Hand to the receiver only' });
    addParcel('t2', 'PENDING', 4, 6, 'Crate of bottled water (24)', 28, 9);
    addParcel('t2', 'PENDING', 5, 7, 'Documents envelope', 0.4, 4, { noAddress: true });
    addParcel('t3', 'PENDING', 12, 1, 'Assorted school uniforms, exercise books and a sealed envelope of admission documents for Presec Legon', 19, 30, { address: 'Plot 14, Block C, Education Ridge, Tamale Central, behind the Regional Library' });
    addParcel('t4', 'LOADED', 13, 14, 'Box of dried fish', 11, 12, { loadedAt: hoursAgo(1) });
    addParcel('t5', 'PENDING', 8, 2, 'Bag of shea butter', 25, 20, { noSenderPhone: true });
    addParcel('t6', 'IN_TRANSIT', 1, 5, 'Sacks of garri (2)', 100, 35, { loadedAt: hoursAgo(3) });
    addParcel('t6', 'IN_TRANSIT', 6, 7, 'Medical supplies box', 8, 40, { fragile: true, loadedAt: hoursAgo(3) });
    addParcel('t6', 'IN_TRANSIT', 11, 12, 'Spare tyres (2)', 36, 22, { loadedAt: hoursAgo(3), proof: 'https://res.cloudinary.com/azaman/image/upload/proofs/tema-tyres.jpg' });
    // ?proof=unsafe: a proof link saved as a script link (the server keeps the string it is sent).
    addParcel('t7', 'DELIVERED', 2, 4, 'Bag of shea butter', 25, 20, { loadedAt: hoursAgo(28), deliveredAt: hoursAgo(21), proof: q.get('proof') === 'unsafe' ? 'javascript:alert(1)' : 'https://res.cloudinary.com/azaman/image/upload/proofs/shea-0042.jpg' });
    addParcel('t7', 'DELIVERED', 7, 3, 'Parcel of textbooks', 9.5, 10, { loadedAt: hoursAgo(28), deliveredAt: hoursAgo(21) });
    addParcel('t8', 'RETURNED', 9, 10, 'Spare parts for tro-tro (returned: wrong consignee)', 22, 15, { loadedAt: hoursAgo(52) });
    addParcel('t8', 'LOST', 13, 0, 'Parcel of documents', 0.5, 5, { loadedAt: hoursAgo(52) });

    // Route templates (one with no vehicle, one with no times)
    addTemplate('Accra - Kumasi Daily', 'Accra', 'Kumasi', 12, 270, bus, ['06:00', '13:00', '19:30']);
    addTemplate('Accra - Cape Coast Shuttle', 'Accra', 'Cape Coast', 9, 165, coaster, ['07:00', '15:00']);
    addTemplate('Kumasi - Tamale Overnight', 'Kumasi', 'Tamale', 22.5, 420, tour, ['20:00'], 'Rest stop at Techiman');
    addTemplate('Accra - Ho Weekend', 'Accra', 'Ho', 10, 180, null, null);
    addTemplate('Takoradi - Accra', 'Takoradi', 'Accra', 14, null, hiace, ['08:30']);

    // Maintenance
    addMaint(bus, 'SCHEDULED', 'SCHEDULED', 5, 'Oil change, filters and brake inspection', 180, { provider: 'Kwik Motors, Spintex' });
    addMaint(coaster, 'SCHEDULED', 'SCHEDULED', -6, 'Gearbox service and clutch adjustment', 640, { provider: 'Anamon Auto Works', odometer: 182400, costGhs: '6400.00' });     // overdue
    addMaint(tour, 'UNSCHEDULED', 'SCHEDULED', 2, 'Air-conditioning compressor repair', 520);
    addMaint(h1, 'EMERGENCY', 'IN_PROGRESS', -1, 'Radiator hose burst: emergency repair', 95, { provider: 'Madina Garage' });
    addMaint(bus, 'SCHEDULED', 'COMPLETED', -30, 'Tyre rotation and alignment', 95, { completedDate: daysAgo(30, 15), provider: 'Kwik Motors, Spintex', parts: 40, labor: 55 });
    addMaint(car, 'SCHEDULED', 'SCHEDULED', -14, 'Annual service', 120);                                  // overdue, but the car is inactive
    addMaint(hiace, 'SCHEDULED', 'SCHEDULED', -2, 'Brake pads and discs, front axle', 260);                // overdue
    addMaint(truck, 'SCHEDULED', 'OVERDUE', -20, 'Suspension overhaul', 900);                              // status OVERDUE, not SCHEDULED

    // Driver assignments: today's board, with a few on other days
    addAssignment(0, tripNo.t1, bus, 0, 'DRIVER', 'Morning', 'CHECKED_IN', { checkedInAt: minutesAgo(40) });
    addAssignment(4, tripNo.t1, bus, 0, 'CONDUCTOR', 'Morning', 'ASSIGNED');
    addAssignment(1, tripNo.t2, coaster, 0, 'DRIVER', 'Midday', 'ASSIGNED');
    addAssignment(3, null, h1, 0, 'DRIVER', null, 'ASSIGNED');                                              // no trip yet
    addAssignment(2, tripNo.t3, tour, 0, 'DRIVER', 'Night', 'CANCELLED');
    addAssignment(5, tripNo.t6, bus, 0, 'DRIVER', 'Commuter', 'ON_DUTY', { checkedInAt: hoursAgo(3), startedAt: hoursAgo(2) });
    addAssignment(1, tripNo.t15, coach, 0, 'DRIVER', 'Night', 'COMPLETED', { checkedInAt: hoursAgo(6), startedAt: hoursAgo(5), completedAt: hoursAgo(1) });
    addAssignment(2, tripNo.t5, h1, 1, 'DRIVER', 'Morning', 'ASSIGNED');
    addAssignment(3, tripNo.t7, tour, -1, 'DRIVER', 'Morning', 'COMPLETED', { checkedInAt: hoursAgo(30), completedAt: hoursAgo(22) });
    addAssignment(0, tripNo.t12, bus, 5, 'DRIVER', 'Morning', 'ASSIGNED');
  }

  // The seat counter each trip holds: the vehicle's bookable seats less the seats booked.
  const heldSeats = (tripId) => bookings.filter((b) => b.tripId === tripId && ACTIVE_BOOKING_STATUSES.includes(b.status)).reduce((s, b) => s + b.seats.length, 0);
  const seatsFor = (vehicleId) => {
    const map = seatMaps.get(vehicleId);
    return map ? bookableSeats(map.layout).length : (vehicleById(vehicleId) || { capacity: 0 }).capacity;
  };
  for (const t of trips) t.availableSeats = Math.max(0, seatsFor(t.vehicleId) - heldSeats(t.id));

  // ── seat map save (services/transitSeatLayout.js) ───────────────────────────
  class SeatMapError extends Error {
    constructor(code, message, httpStatus = 400, detail) { super(message); this.code = code; this.httpStatus = httpStatus; this.detail = detail; }
  }
  const validateLayout = ({ layout, rows, cols, tierFares }) => {
    const r = Number(rows); const c = Number(cols);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 1 || c < 1 || r > 40 || c > 40) throw new SeatMapError('SEAT_MAP_INVALID', 'rows and cols must be whole numbers from 1 to 40.');
    if (!Array.isArray(layout) || layout.length === 0 || layout.length > 400) throw new SeatMapError('SEAT_MAP_INVALID', 'layout must be a list of 1 to 400 cells.');
    const seen = new Set();
    for (const cell of layout) {
      if (!cell || typeof cell !== 'object') throw new SeatMapError('SEAT_MAP_INVALID', 'Each cell must be an object.');
      const id = cell.seatId;
      if (typeof id !== 'string' || !id.trim() || id.length > 16) throw new SeatMapError('SEAT_MAP_INVALID', 'Each cell needs a seatId of at most 16 characters.');
      if (seen.has(id)) throw new SeatMapError('SEAT_MAP_INVALID', `Seat ${id} appears twice.`);
      seen.add(id);
      if (cell.tier != null && !SEAT_TIERS.includes(cell.tier)) throw new SeatMapError('SEAT_MAP_INVALID', `Invalid seat tier "${cell.tier}". Must be one of ${SEAT_TIERS.join(', ')}.`);
    }
    let fares;
    if (tierFares != null) {
      if (typeof tierFares !== 'object' || Array.isArray(tierFares)) throw new SeatMapError('SEAT_MAP_INVALID', 'tierFares must be an object.');
      fares = {};
      for (const [k, v] of Object.entries(tierFares)) {
        if (!SEAT_TIERS.includes(k)) throw new SeatMapError('SEAT_MAP_INVALID', `Invalid tier fare key "${k}". Must be one of ${SEAT_TIERS.join(', ')}.`);
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0 || n > 10000) throw new SeatMapError('SEAT_MAP_INVALID', `The ${k} fare must be more than 0 and at most 10000 USDC.`);
        fares[k] = n;
      }
    }
    return { layout, rows: r, cols: c, tierFares: fares };
  };
  const saveVehicleSeatMap = ({ vehicleId, layout, rows, cols, tierFares = undefined, tripId = null, expectedUpdatedAt, expectedVehicleId }) => {
    const clean = validateLayout({ layout, rows, cols, tierFares });
    const old = seatMaps.get(vehicleId);
    if (expectedUpdatedAt != null && (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt))
        || new Date(expectedUpdatedAt).toISOString() !== expectedUpdatedAt)) {
      throw new SeatMapError('SEAT_MAP_INVALID', 'expectedUpdatedAt must be the seat map timestamp or null.');
    }
    if (expectedVehicleId !== undefined && (typeof expectedVehicleId !== 'string' || !expectedVehicleId.trim())) {
      throw new SeatMapError('SEAT_MAP_INVALID', 'expectedVehicleId must be a vehicle ID.');
    }
    if ((expectedUpdatedAt !== undefined && expectedUpdatedAt !== (old?.updatedAt ?? null)) ||
        (expectedVehicleId !== undefined && expectedVehicleId !== vehicleId)) {
      throw new SeatMapError('SEAT_MAP_CHANGED', 'The seat map or vehicle changed. Reload it before saving.', 409);
    }
    const keep = new Set(bookableSeats(clean.layout).map((c) => c.seatId));
    const lost = [...new Set(bookings
      .filter((b) => ACTIVE_BOOKING_STATUSES.includes(b.status) && (tripById(b.tripId) || {}).vehicleId === vehicleId)
      .flatMap((b) => b.seats.map((s) => s.seatId))
      .filter((id) => !keep.has(id)))].sort();
    if (lost.length) {
      throw new SeatMapError('SEAT_MAP_BOOKED_SEATS',
        `Seats ${lost.join(', ')} have active bookings. Move or cancel those bookings before removing or blocking them.`, 409, { seats: lost });
    }
    const updatedAt = new Date(old ? Math.max(Date.now(), Date.parse(old.updatedAt) + 1) : Date.now()).toISOString();
    const seatMap = { id: old ? old.id : fresh(9), vehicleId, layout: clean.layout, rows: clean.rows, cols: clean.cols, createdAt: old ? old.createdAt : nowIso(), updatedAt };
    seatMaps.set(vehicleId, seatMap);
    const bookable = keep.size;
    for (const t of trips.filter((x) => x.vehicleId === vehicleId && !CLOSED_TRIP_STATUSES.includes(x.status))) {
      t.availableSeats = Math.max(0, bookable - heldSeats(t.id));
    }
    let fares = null;
    if (tripId) {
      const trip = tripById(tripId);
      const metadata = trip && trip.metadata && typeof trip.metadata === 'object' ? trip.metadata : {};
      if (clean.tierFares) { trip.metadata = { ...metadata, tierFares: clean.tierFares }; fares = clean.tierFares; } else { fares = metadata.tierFares || {}; }
    }
    return { seatMap, tierFares: fares };
  };

  // ── cancellation (services/transitTripCancellationService.js) ───────────────
  const CLAIMABLE = ['FUNDED', 'IN_PROGRESS', 'PENDING_SETTLEMENT'];
  const cancelTripWithRefunds = (tripId) => {
    const trip = tripById(tripId);
    if (!trip) return { notFound: true };
    const outcomes = [];
    for (const b of bookings.filter((x) => x.tripId === tripId && ['PENDING', 'CONFIRMED'].includes(x.status))) {
      b.status = 'CANCELLED';
      const entry = { bookingId: b.id, customerId: b.customerId, amountUsdc: Number(b.amount) };
      if (CLAIMABLE.includes(b.escrowStatus)) {
        b.escrowStatus = 'REFUNDED';
        // feeRefundedUsdc / feeRefundOwedUsdc come from services/feeRefundPolicy (not followed): 0 here.
        outcomes.push({ ...entry, outcome: 'REFUNDED', escrowStatus: 'REFUNDED', refundReference: fresh(10), feeRefundedUsdc: 0, feeRefundOwedUsdc: 0 });
      } else {
        outcomes.push({ ...entry, outcome: 'CANCELLED_NO_ESCROW', escrowStatus: b.escrowStatus ?? null });
      }
    }
    trip.status = 'CANCELLED';
    trip.updatedAt = nowIso();
    const by = (o) => outcomes.filter((x) => x.outcome === o).length;
    return {
      cancelled: true, tripId, tripStatus: 'CANCELLED',
      summary: { refunded: by('REFUNDED'), cancelledWithoutEscrow: by('CANCELLED_NO_ESCROW'), escrowAlreadyFinalized: 0, escrowDisputed: 0, alreadyResolved: 0, failed: 0 },
      bookings: outcomes,
    };
  };

  // ── manifests (services/transitBoardingService.js) ─────────────────────────
  const WINDOW_MS = 60 * 60 * 1000;
  const paymentOf = (escrowStatus) => {
    if (!escrowStatus || escrowStatus === 'DRAFT') return 'UNPAID';
    if (CLAIMABLE.includes(escrowStatus)) return 'HELD';
    if (escrowStatus === 'SETTLED' || escrowStatus === 'RELEASED') return 'PAID_OUT';
    if (escrowStatus === 'DISPUTED' || escrowStatus === 'ADMIN_REVIEW') return 'REPORTED';
    return 'REFUNDED';
  };
  const passengerCard = (p) => (p ? {
    id: p.id, azamanId: p.azamanId || null, username: p.username || null, displayName: p.displayName || null,
    legalName: p.legalName || null, profilePictureUrl: p.profilePictureUrl || null, idVerified: p.kycStatus === 'VERIFIED',
  } : null);
  const bookingView = (b, trip, nowMs) => {
    const dep = new Date(trip.departureAt).getTime();
    const meta = b.metadata && typeof b.metadata === 'object' ? b.metadata : {};
    const boarding = meta.boarding || null;
    const payout = meta.payout || null;
    const inWindow = nowMs >= dep - WINDOW_MS && nowMs <= dep + WINDOW_MS;
    const counterCash = meta.channel === 'COUNTER' && meta.paidBy === 'CASH';
    const direct = reserving && !b.escrowStatus && !counterCash && Boolean(meta.directPayment);
    const payment = counterCash ? 'CASH' : direct ? 'PAID_DIRECT' : paymentOf(b.escrowStatus);
    return {
      id: b.id, bookingRef: b.bookingRef, status: b.status, tripId: b.tripId, origin: trip.origin, destination: trip.destination,
      departureAt: iso(dep), seats: b.seats.map((s) => ({ seatId: s.seatId, passengerName: s.passengerName || null })),
      amountUsdc: Number(b.amount), amountGhs: b.amountGhs ?? null, payment, paid: payment === 'HELD' || payment === 'PAID_OUT' || payment === 'REPORTED' || payment === 'CASH' || direct,
      ...(reserving ? { heldUntil: b.status === 'PENDING' ? b.expiresAt : null } : {}),
      channel: meta.channel === 'COUNTER' ? 'COUNTER' : 'APP', buyerName: b.customerId == null ? (meta.buyer?.name || null) : null,
      passenger: passengerCard(paxById(b.customerId)),
      boarding: boarding ? { method: boarding.method || null, at: boarding.at || null, passengerConfirmedAt: boarding.passengerConfirmedAt || null } : null,
      payout: payout ? { heldUntil: payout.heldUntil || null, releasedAt: payout.releasedAt || null } : null,
      boardingWindow: { opensAt: iso(dep - WINDOW_MS), closesAt: iso(dep + WINDOW_MS) },
      canBoardById: b.status === 'CONFIRMED' && inWindow && policy.allowIdCheck && b.customerId != null,
      canBoardByTicket: b.status === 'CONFIRMED' && inWindow && counterCash,
    };
  };
  const buildManifest = (trip) => {
    const nowMs = Date.now();
    const list = bookings.filter((b) => b.tripId === trip.id && ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].includes(b.status))
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const passengers = list.map((b) => bookingView(b, trip, nowMs));
    const seats = passengers.flatMap((p) => p.seats.map((s) => ({
      seatId: s.seatId, passengerName: s.passengerName, bookingId: p.id, bookingRef: p.bookingRef, status: p.status,
      azamanId: p.passenger ? p.passenger.azamanId : null, displayName: p.passenger ? (p.passenger.displayName || p.passenger.username) : (p.buyerName || null), channel: p.channel,
    }))).sort((a, b) => a.seatId.localeCompare(b.seatId, undefined, { numeric: true }));
    const count = (...st) => passengers.filter((p) => st.includes(p.status)).length;
    const dep = new Date(trip.departureAt).getTime();
    return {
      trip: { id: trip.id, routeName: trip.routeName || null, origin: trip.origin, destination: trip.destination, departureAt: trip.departureAt, status: trip.status },
      policy,
      boardingWindow: { opensAt: iso(dep - WINDOW_MS), closesAt: iso(dep + WINDOW_MS) },
      counts: { booked: count('CONFIRMED', 'IN_PROGRESS', 'COMPLETED'), boarded: count('IN_PROGRESS', 'COMPLETED'), waiting: count('CONFIRMED'), noShow: count('NO_SHOW') },
      passengers, seats,
    };
  };
  const normalizeAzamanId = (value) => {
    if (typeof value !== 'string') return '';
    const v = value.trim().toUpperCase().replace(/\s+/g, '');
    const m = /^(?:AZM-?)?(\d{1,9})$/.exec(v);
    return m ? `AZM-${m[1].padStart(9, '0')}` : v;
  };
  // The raw TransitBooking row, as the board route answers it.
  const bookingRow = (b) => {
    const t = tripById(b.tripId) || {};
    return {
      id: b.id, businessProfileId: BP, vehicleId: t.vehicleId ?? null, customerId: b.customerId, status: b.status,
      pickupAddress: t.origin ?? '', dropoffAddress: t.destination ?? '', pickupLatitude: null, pickupLongitude: null, dropoffLatitude: null, dropoffLongitude: null,
      scheduledAt: t.departureAt ?? null, pickupTime: b.pickupTime, dropoffTime: null, amountUsdc: usdc(b.amount), feeUsdc: usdc(0),
      customerNote: null, driverNote: null, rating: null, reviewComment: null, bookingRef: b.bookingRef, metadata: b.metadata,
      createdAt: b.createdAt, updatedAt: b.updatedAt, checkedInAt: b.checkedInAt, escrowId: b.escrowStatus ? uid(10, bookings.indexOf(b) + 1) : null,
      noShowPenaltyPct: null, noShowPenaltyUsdc: null, penaltyAmountUsdc: null, penaltyChargedAt: null, reminderSentAt: null, ticketId: null, tripId: b.tripId,
    };
  };

  // ── view helpers ────────────────────────────────────────────────────────────
  // TransitOpsService.getFleetOverview
  const fleetCard = (v) => {
    const map = seatMaps.get(v.id);
    const pending = maint.filter((m) => m.vehicleId === v.id && ['SCHEDULED', 'IN_PROGRESS', 'OVERDUE'].includes(m.status))
      .sort((a, b) => new Date(a.scheduledDate) - new Date(b.scheduledDate));
    return {
      id: v.id, type: v.type, make: v.make, model: v.model, year: v.year, color: v.color, licensePlate: v.licensePlate, capacity: v.capacity,
      isActive: v.isActive, driverName: v.driverName, driverPhone: v.driverPhone, imageUrl: v.imageUrl,
      currentStatus: v.isActive ? 'ACTIVE' : 'INACTIVE',
      activeAssignment: assignments.find((a) => a.vehicleId === v.id && ['ASSIGNED', 'CHECKED_IN', 'ON_DUTY'].includes(a.status)) || null,
      pendingMaintenance: pending, needsMaintenance: pending.length > 0,
      seatMap: map ? { layout: map.layout, rows: map.rows, cols: map.cols, updatedAt: map.updatedAt } : null,
    };
  };
  // services/businessOS/employeeFields.js EMPLOYEE_PEER_SELECT: who it is, never pay, contacts or an email.
  const withEmployee = (a) => {
    const e = employeeById(a.employeeId);
    const peer = e && { id: e.id, role: e.role, title: e.title, department: e.department, status: e.status, userId: e.userId, user: { id: e.userId, username: e._user.username } };
    return { ...a, employee: peer, trip: a.tripId ? tripById(a.tripId) : null, vehicle: a.vehicleId ? vehicleById(a.vehicleId) : null };
  };
  // services/businessOS/cargoService.js: NEXT, parcelView. The code is never in a list.
  const PARCEL_NEXT = { PENDING: ['LOADED', 'RETURNED', 'LOST'], LOADED: ['IN_TRANSIT', 'PENDING', 'RETURNED', 'LOST'], IN_TRANSIT: ['DELIVERED', 'RETURNED', 'LOST'], LOST: ['RETURNED', 'DELIVERED'], DELIVERED: [], RETURNED: [] };
  const parcelRow = ({ code, tries, ...c }) => {
    const trip = tripById(c.transitTripId) || {};
    return {
      ...c, nextSteps: PARCEL_NEXT[c.status], hasCode: Boolean(code), codeBlocked: Boolean(code) && tries >= 5,
      needsTrip: ['PENDING', 'LOADED'].includes(c.status) && (trip.status === 'CANCELLED' || (c.status === 'PENDING' && ['DEPARTED', 'ARRIVED', 'COMPLETED'].includes(trip.status))),
      transitTrip: (({ id, origin, destination, departureAt, routeName, status }) => ({ id, origin, destination, departureAt, routeName, status }))(trip),
    };
  };

  // ── the routes ──────────────────────────────────────────────────────────────
  const routes = [];
  const add = (verb, pattern, feed, answer) => routes.push({ verb, pattern, feed, answer });

  // The browser harness uses a small, isolated departure so cash and reprints
  // can be exercised without a payment provider or a real passenger.
  const tickets = [];
  const station = (verb, path, fn) => add(verb, new RegExp('^/api/business-os/transit/counter/' + path + '$'), 'counter', gated(['transit.counter.sell'], fn));
  const departure = { id: 'desk-trip', origin: 'Accra', destination: 'Kumasi', routeName: 'Accra Express',
    status: 'SCHEDULED', fareGhs: '30.00', capacity: 8, vehicle: { licensePlate: 'GR-1234-20', type: 'BUS' }, sellable: true };
  const counterSeats = () => Array.from({length: 8}, (_, i) => {
    const row = Math.floor(i / 2) + 1;
    const seatId = row + (i % 2 ? 'B' : 'A');
    const sold = tickets.some(t => t.seats.some(s => s.seatId === seatId));
    return {seatId, row, col: 1 + i % 2, type: i % 2 ? 'AISLE' : 'WINDOW', fareGhs: '30.00', status: sold ? 'OCCUPIED' : 'AVAILABLE'};
  });
  station('GET', 'setup', () => ok({success:true, currency:'GHS', paidBy:['CASH'], sms:{available:false}}));
  station('GET', 'trips', (m,b,url) => {
    const day = search(url).get('date');
    departure.departureAt = day + 'T23:59:00.000Z';
    return ok({success:true, trips:empty || day !== nowIso().slice(0,10) ? [] : [{...departure, availableSeats:counterSeats().filter(s=>s.status==='AVAILABLE').length}]});
  });
  station('GET', 'trips/desk-trip/seats', () => {
    const seats = counterSeats();
    return ok({success:true, tripId:departure.id, seats, totalSeats:8, availableCount:seats.filter(s=>s.status==='AVAILABLE').length});
  });
  station('POST', 'sales', (m,b) => {
    const free = counterSeats().filter(s => s.status === 'AVAILABLE');
    if (b.tripId !== departure.id || !b.seatIds.length || b.seatIds.some(id => !free.some(s => s.seatId === id))) return conflict('Read the seats again.', {code:'SEATS_TAKEN'});
    const totalGhs = (30*b.seatIds.length).toFixed(2);
    if (b.expectedTotalGhs !== totalGhs) return conflict('The fare changed.', {code:'PRICE_CHANGED'});
    const bookingRef = 'TRN-' + hex(seq,8).toUpperCase();
    const ticket = {...departure, bookingId:fresh(40), bookingRef, code:'ABC234', qr:'AZT1.' + bookingRef + '.ABC234',
      seats:b.seatIds.map(seatId => ({seatId})), buyerName:b.buyerName, status:'CONFIRMED', currency:'GHS', totalGhs, paidBy:'CASH', soldAt:nowIso(), businessName:who.bizProfile.businessName};
    tickets.push(ticket);
    return {status:201,body:{success:true,booking:{id:ticket.bookingId,bookingRef,status:ticket.status},ticket,sms:{status:'NOT_ASKED'}}};
  });
  station('GET', 'sales/([^/]+)/ticket', m => {
    const ticket = tickets.find(t => t.bookingId === m[1]);
    return ticket ? ok({success:true,ticket}) : notFound('Ticket not found.');
  });
  add('GET', /^\/api\/business-os\/transit\/manifests\/desk-trip$/, 'manifest', gated(['transit.manifests.view'], () =>
    ok({success:true,manifest:{passengers:tickets.map(t=>({id:t.bookingId,bookingRef:t.bookingRef,buyerName:t.buyerName,status:t.status,seats:t.seats,channel:'COUNTER'}))}})));

  // ═══ Fleet ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/fleet — requirePermission('transit.fleet.view'); { success, fleet: [...] } (TransitOpsService.getFleetOverview)
  add('GET', /^\/api\/business-os\/transit\/fleet$/, 'fleet', gated(['transit.fleet.view'], () => ok({ success: true, fleet: vehicles.map(fleetCard) })));

  // routes/businessOSRoutes.js POST /api/business-os/transit/fleet — requirePermission('transit.fleet.manage'); 201 { success, vehicle }. Reads only type, make, model, year, color, licensePlate, capacity, imageUrl, driverName, driverPhone, driverPhotoUrl; status and isActive are ignored (always active)
  add('POST', /^\/api\/business-os\/transit\/fleet$/, 'fleet-write', gated(['transit.fleet.manage'], (m, b) => {
    const v = {
      id: fresh(1), businessProfileId: BP, type: b.type || 'CAR', make: b.make ?? null, model: b.model ?? null, year: b.year ?? null, color: b.color ?? null,
      licensePlate: b.licensePlate ?? null, capacity: b.capacity || 4, imageUrl: b.imageUrl ?? null, isActive: true, driverName: b.driverName ?? null,
      driverPhone: b.driverPhone ?? null, driverPhotoUrl: b.driverPhotoUrl ?? null, metadata: null, createdAt: nowIso(), updatedAt: nowIso(),
    };
    vehicles.push(v);
    return created({ success: true, vehicle: v });
  }));

  // routes/businessOSRoutes.js PUT /api/business-os/transit/vehicles/:id/seat-map — requirePermission('transit.fleet.manage').
  add('PUT', /^\/api\/business-os\/transit\/vehicles\/([^/]+)\/seat-map$/, 'fleet-write', gated(['transit.fleet.manage'], (m, b) => {
    const v = vehicleById(m[1]);
    if (!v) return notFound('Vehicle not found.');
    try {
      const { seatMap } = saveVehicleSeatMap({ vehicleId: v.id, layout: b.layout, rows: b.rows, cols: b.cols, expectedUpdatedAt: b.expectedUpdatedAt });
      return ok({ success: true, seatMap });
    } catch (e) {
      if (e instanceof SeatMapError) return { status: e.httpStatus, body: { success: false, code: e.code, message: e.message } };
      throw e;
    }
  }));

  // routes/businessOSRoutes.js PATCH /api/business-os/transit/vehicles/:id/status — requirePermission('transit.fleet.manage'); { success, vehicle }; 400 'Status required'; 404 'Vehicle not found'; ACTIVE (or "active") puts it in service, any other word takes it out
  add('PATCH', /^\/api\/business-os\/transit\/vehicles\/([^/]+)\/status$/, 'fleet-write', gated(['transit.fleet.manage'], (m, b) => {
    if (!b.status) return invalid('Status required');
    const v = vehicleById(m[1]);
    if (!v) return notFound('Vehicle not found');
    v.isActive = b.status === 'ACTIVE' || b.status === 'active';
    v.updatedAt = nowIso();
    return ok({ success: true, vehicle: v });
  }));

  // ═══ Maintenance ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/fleet/maintenance — requirePermission('transit.maintenance.manage'); { success, records: [...with vehicle] }; honours vehicleId, status, type; newest scheduledDate first
  add('GET', /^\/api\/business-os\/transit\/fleet\/maintenance$/, 'maintenance', gated(['transit.maintenance.manage'], (m, b, url) => {
    const s = search(url);
    const rows = maint
      .filter((r) => (!s.get('vehicleId') || r.vehicleId === s.get('vehicleId')) && (!s.get('status') || r.status === s.get('status')) && (!s.get('type') || r.type === s.get('type')))
      .sort((x, y) => new Date(y.scheduledDate) - new Date(x.scheduledDate));
    return ok({ success: true, records: rows.map((r) => ({ ...r, vehicle: vehicleById(r.vehicleId) })) });
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/fleet/maintenance — requirePermission('transit.maintenance.manage'); 201 { success, record }. type is the MaintenanceType enum (SCHEDULED, UNSCHEDULED, EMERGENCY); the cost field is `cost`, not costUsdc. Errors are wrap(): 400 { success:false, message }
  add('POST', /^\/api\/business-os\/transit\/fleet\/maintenance$/, 'maintenance-write', gated(['transit.maintenance.manage'], (m, b) => {
    const v = vehicleById(b.vehicleId);
    if (!v) return invalid('Vehicle not found for this business.');
    if (b.type !== undefined && !['SCHEDULED', 'UNSCHEDULED', 'EMERGENCY'].includes(b.type)) {
      return prismaInvalid('vehicleMaintenance.create', 'Invalid value for argument `type`. Expected MaintenanceType.');
    }
    const description = b.description || b.notes;
    if (!description) return prismaInvalid('vehicleMaintenance.create', 'Argument `description` is missing.');
    const when = new Date(b.scheduledDate);
    if (Number.isNaN(when.getTime())) return prismaInvalid('vehicleMaintenance.create', 'Invalid value for argument `scheduledDate`: Provided Date object is invalid. Expected Date.');
    const record = {
      id: fresh(4), businessProfileId: BP, vehicleId: v.id, type: b.type ?? 'SCHEDULED', status: 'SCHEDULED', scheduledDate: when.toISOString(), completedDate: null,
      description, cost: usdc(parseFloat(b.cost) || 0), costGhs: null, serviceProvider: b.serviceProvider ?? null,
      odometerAtService: b.odometer ? parseInt(b.odometer, 10) : null, nextServiceDue: null, partsCost: usdc(0), laborCost: usdc(0), notes: null,
      createdAt: nowIso(), updatedAt: nowIso(),
    };
    maint.push(record);
    return created({ success: true, record });
  }));

  // routes/businessOSRoutes.js PATCH /api/business-os/transit/fleet/maintenance/:id — requirePermission('transit.maintenance.manage'); { success, record }; unknown id is 400 'Maintenance record not found.' (a plain Error through wrap())
  add('PATCH', /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)$/, 'maintenance-write', gated(['transit.maintenance.manage'], (m, b) => {
    const r = maint.find((x) => x.id === m[1]);
    if (!r) return invalid('Maintenance record not found.');
    if (b.status !== undefined && !['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE'].includes(b.status)) {
      return prismaInvalid('vehicleMaintenance.update', 'Invalid value for argument `status`. Expected MaintenanceStatus.');
    }
    if (journals.has(r.id)) return { status: 409, body: { success: false, message: 'This service has a journal. Complete it from the journal.' } };
    if (b.status !== undefined) r.status = b.status;
    if (b.status === 'COMPLETED') {
      r.completedDate = b.completedDate ? iso(b.completedDate) : nowIso();
      if (b.actualCost) r.cost = usdc(parseFloat(b.actualCost));
    }
    if (b.notes) r.description = b.notes;
    r.updatedAt = nowIso();
    return ok({ success: true, record: r });
  }));

  // GET and POST /api/business-os/transit/fleet/maintenance/:id/journal — requirePermission('transit.maintenance.manage'); { success, journal }. Approve and decline are the owner's; a step made on an older version is refused.
  const journals = new Map(); // record id -> { version, status, events, actualGhs }, once there is an entry
  const receipts = new Map(); // 'record id:revision' -> [{ mime, image, actor, at, reason }], the first receipt and then each correction, in memory only
  const journalOf = (r) => {
    const kept = journals.get(r.id) || { version: 0, status: r.status === 'COMPLETED' ? 'COMPLETED' : 'OPEN', events: [], actualGhs: null };
    return {
      recordId: r.id, owner: Boolean(isOwner), ...kept,
      events: kept.events.map((e) => {
        const all = receipts.get(`${r.id}:${e.revision}`) || [];
        return {
          ...e, hasReceipt: all.length > 0, receiptVersion: all.length || null,
          receiptCorrections: all.slice(1).map(({ actor, at, reason }, i) => ({ version: i + 2, actor, at, reason })),
        };
      }),
    };
  };
  const JOURNAL_STEPS = {
    QUOTE: { from: ['OPEN', 'QUOTED', 'DECLINED'], to: 'QUOTED' }, APPROVE: { from: ['QUOTED'], to: 'APPROVED' },
    DECLINE: { from: ['QUOTED'], to: 'DECLINED' }, COMPLETE: { from: ['OPEN', 'APPROVED'], to: 'COMPLETED' },
  };
  add('GET', /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)\/journal$/, 'maintenance-journal', gated(['transit.maintenance.manage'], (m) => {
    const r = maint.find((x) => x.id === m[1]);
    return r ? ok({ success: true, journal: journalOf(r) }) : invalid('Maintenance record not found.');
  }));
  add('POST', /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)\/journal$/, 'maintenance-journal-write', gated(['transit.maintenance.manage'], (m, b) => {
    const r = maint.find((x) => x.id === m[1]);
    if (!r) return invalid('Maintenance record not found.');
    const now = journalOf(r);
    const step = JOURNAL_STEPS[b.action];
    if (!step) return invalid('Unknown journal action.');
    if (['APPROVE', 'DECLINE'].includes(b.action) && !isOwner) return { status: 403, body: { success: false, message: 'Only the owner can decide on a quote.' } };
    if (b.version !== now.version || !step.from.includes(now.status)) return { status: 409, body: { success: false, message: 'The journal changed. Read it again.' } };
    const priced = ['QUOTE', 'COMPLETE'].includes(b.action);
    if (priced && (!/^\d+(\.\d{1,2})?$/.test(b.amountGhs) || (b.action === 'QUOTE' && !(Number(b.amountGhs) > 0)))) return invalid('The amount is not valid.');
    if (b.action === 'QUOTE' && !b.workshop) return invalid('The workshop is required.');
    const event = { revision: now.version + 1, action: b.action, actor: isOwner ? 'Owner' : 'Staff', at: nowIso(), amountGhs: priced ? b.amountGhs : null, workshop: b.workshop ?? null, note: b.note ?? null };
    r.journalVersion = now.version + 1;
    journals.set(r.id, { version: now.version + 1, status: step.to, events: [...now.events, event], actualGhs: b.action === 'COMPLETE' ? b.amountGhs : null });
    if (b.action === 'COMPLETE') Object.assign(r, { status: 'COMPLETED', completedDate: nowIso(), costGhs: b.amountGhs, updatedAt: nowIso() });
    return ok({ success: true, journal: journalOf(r) });
  }));

  // routes/repairReceiptRoutes.js GET and POST /api/business-os/transit/fleet/maintenance/:id/journal/:revision/receipt — an admin looking in is refused, then requirePermission('transit.maintenance.manage'). One receipt for a QUOTE or COMPLETE entry; POST .../receipt/correction is the owner's, adds the right one with a reason and keeps the earlier ones, which only the owner can open (?version=). The server also decodes and re-encodes the picture; here only its first bytes are checked.
  const RECEIPT = /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)\/journal\/([^/]+)\/receipt$/;
  const CORRECTION = /^\/api\/business-os\/transit\/fleet\/maintenance\/([^/]+)\/journal\/([^/]+)\/receipt\/correction$/;
  const receiptRefusal = (status, code, message) => ({ status, body: { success: false, code, message } });
  const workplaceOnly = (fn) => (m, b, url) => (isAdmin
    ? { status: 403, body: { success: false, message: 'Use a workplace account.' } }
    : gated(['transit.maintenance.manage'], fn)(m, b, url));
  const receiptEntry = (m) => {
    if (!/^[1-9]\d{0,9}$/.test(m[2])) return { refusal: receiptRefusal(400, 'INVALID_REVISION', 'Choose a service entry.') };
    const event = journals.get(m[1])?.events.find((e) => e.revision === Number(m[2]) && ['QUOTE', 'COMPLETE'].includes(e.action));
    return event ? { key: `${m[1]}:${m[2]}` } : { refusal: receiptRefusal(404, 'RECEIPT_UNAVAILABLE', 'This receipt is unavailable.') };
  };
  const base64Of = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  add('GET', RECEIPT, 'maintenance-receipt', workplaceOnly((m, b, url) => {
    const { key, refusal } = receiptEntry(m);
    if (refusal) return refusal;
    const all = receipts.get(key) || [];
    const asked = search(url).get('version');
    if (asked !== null && !/^[1-9]\d{0,9}$/.test(asked)) return receiptRefusal(400, 'INVALID_VERSION', 'Choose a receipt version.');
    const version = asked === null ? all.length : Number(asked);
    const kept = all[version - 1];
    if (!kept) return receiptRefusal(404, 'RECEIPT_UNAVAILABLE', 'This receipt is unavailable.');
    if (version < all.length && !isOwner) return receiptRefusal(403, 'OWNER_REQUIRED', 'Only the business owner can open a corrected receipt.');
    return ok({ success: true, revision: Number(m[2]), version, mime: kept.mime, image: kept.image });
  }));
  const receiptWrite = (keep) => workplaceOnly(async (m, b) => {
    const files = b instanceof FormData ? b.getAll('receipt') : [];
    const file = files.length === 1 && typeof files[0] !== 'string' ? files[0] : null;
    const bad = (status) => receiptRefusal(status, 'INVALID_RECEIPT', 'Choose a JPEG or PNG receipt up to 3 MB.');
    if (file && file.size > 3 * 1024 * 1024) return bad(413);
    const image = file ? await base64Of(file) : '';
    const starts = { 'image/jpeg': '/9j/', 'image/png': 'iVBORw0KGgo' }[file?.type];
    if (!starts || !image.startsWith(starts)) return bad(400);
    const { key, refusal } = receiptEntry(m);
    if (refusal) return refusal;
    return keep(key, { mime: file.type, image, actor: isOwner ? 'Owner' : 'Staff', at: nowIso() }, Number(m[2]), b);
  });
  add('POST', RECEIPT, 'maintenance-receipt-write', receiptWrite((key, picture, revision) => {
    if (receipts.has(key)) return receiptRefusal(409, 'RECEIPT_EXISTS', 'This entry already has a receipt. Refresh the journal.');
    receipts.set(key, [picture]);
    return ok({ success: true, revision, hasReceipt: true });
  }));
  add('POST', CORRECTION, 'maintenance-receipt-correction', receiptWrite((key, picture, revision, b) => {
    const all = receipts.get(key) || [];
    const expected = String(b.get('expectedVersion') ?? '');
    const reason = String(b.get('reason') ?? '').trim();
    if (!isOwner) return receiptRefusal(403, 'OWNER_REQUIRED', 'Only the business owner can correct a receipt.');
    if (!/^[1-9]\d{0,9}$/.test(expected)) return receiptRefusal(400, 'INVALID_VERSION', 'Open the current receipt before correcting it.');
    if (!reason || reason.length > 300) return receiptRefusal(400, 'INVALID_REASON', 'Say why this receipt is being corrected, in at most 300 characters.');
    if (!all.length) return receiptRefusal(404, 'RECEIPT_UNAVAILABLE', 'This receipt is unavailable.');
    if (Number(expected) !== all.length) return receiptRefusal(409, 'RECEIPT_CHANGED', 'This receipt was corrected meanwhile. Refresh the journal and open it again.');
    receipts.set(key, [...all, { ...picture, reason }]);
    return ok({ success: true, revision, version: all.length + 1, hasReceipt: true });
  }));

  // routes/businessOSRoutes.js GET /api/business-os/transit/maintenance/overdue — requirePermission('transit.maintenance.manage'); { success, overdue: [{ id (the VEHICLE's id), make, model, licensePlate, overdueSince }] }; active vehicles with a SCHEDULED record dated in the past
  add('GET', /^\/api\/business-os\/transit\/maintenance\/overdue$/, 'maintenance', gated(['transit.maintenance.manage'], () => {
    const now = new Date();
    const overdue = vehicles.filter((v) => v.isActive).map((v) => {
      const first = maint.filter((r) => r.vehicleId === v.id && r.status === 'SCHEDULED')
        .sort((a, b) => new Date(a.scheduledDate) - new Date(b.scheduledDate)).find((r) => new Date(r.scheduledDate) < now);
      return first ? { id: v.id, make: v.make, model: v.model, licensePlate: v.licensePlate, overdueSince: first.scheduledDate } : null;
    }).filter(Boolean);
    return ok({ success: true, overdue });
  }));

  // ═══ Drivers ═══
  // The staff harness with driver=1 uses the first driver's active assignments.
  add('GET', /^\/api\/business-os\/transit\/drivers\/my-schedule$/, 'my-schedule', () => {
    const schedule = assignments.filter(a => q.get('driver') === '1' && a.employeeId === employees[0].id
      && ['ASSIGNED', 'CHECKED_IN', 'ON_DUTY'].includes(a.status)).map(a => {
      const t = tripById(a.tripId);
      const v = vehicleById(a.vehicleId);
      return {
        id: a.id, businessProfileId: BP, status: a.status, role: a.role, assignmentDate: a.assignmentDate,
        trip: t ? { id: t.id, routeName: t.routeName, origin: t.origin, destination: t.destination,
          departureAt: t.departureAt, arrivalAt: t.arrivalAt ?? null, status: t.status } : null,
        vehicle: v ? { licensePlate: v.licensePlate ?? null } : null,
      };
    }).filter(a => !['CANCELLED', 'ARRIVED', 'COMPLETED'].includes(a.trip?.status));
    return ok({ success: true, schedule });
  });

  // routes/businessOSRoutes.js GET /api/business-os/transit/drivers — requirePermission('transit.drivers.manage'); { success, roster: [assignments with employee (EMPLOYEE_PEER_SELECT), trip, vehicle] } (TransitOpsService.getDriverRoster); honours startDate+endDate, employeeId, vehicleId; ?month= is ignored
  add('GET', /^\/api\/business-os\/transit\/drivers$/, 'drivers', gated(['transit.drivers.manage'], (m, b, url) => {
    const s = search(url);
    const start = s.get('startDate'); const end = s.get('endDate');
    const roster = assignments
      .filter((a) => (!(start && end) || (new Date(a.assignmentDate) >= new Date(start) && new Date(a.assignmentDate) <= new Date(end)))
        && (!s.get('employeeId') || a.employeeId === s.get('employeeId')) && (!s.get('vehicleId') || a.vehicleId === s.get('vehicleId')))
      .sort((x, y) => new Date(x.assignmentDate) - new Date(y.assignmentDate))
      .map(withEmployee);
    return ok({ success: true, roster });
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/drivers/assign — requirePermission('transit.drivers.manage'); 201 { success, assignment } with employee, trip and vehicle (TransitOpsService.assignDriver). A plain Error is 400; a closed trip or an overlapping one is 409. As there: the employee's status is not checked, a driver already on the trip is not mentioned, and a trip without an arrival time is never a clash
  add('POST', /^\/api\/business-os\/transit\/drivers\/assign$/, 'drivers-assign', gated(['transit.drivers.manage'], (m, b) => {
    const closed = ['CANCELLED', 'ARRIVED', 'COMPLETED'];
    if (!b.employeeId) return prismaInvalid('businessEmployee.findUnique', 'Argument `where` needs at least one of `id` arguments.');
    const e = employeeById(b.employeeId);
    if (!e) return invalid('Employee not found.');
    if (!['DRIVER', 'MANAGER'].includes(e.role)) return invalid('Only drivers or managers can be assigned to trips.');
    const trip = b.tripId ? tripById(b.tripId) : null;
    if (b.tripId && !trip) return invalid('Trip not found for this business.');
    if (trip && closed.includes(trip.status)) return conflict('Cannot assign a driver to a closed trip.');
    if (b.vehicleId && !vehicleById(b.vehicleId)) return invalid('Vehicle not found for this business.');
    if (trip && trip.arrivalAt && assignments.some((a) => {
      const t = a.employeeId === e.id && ['ASSIGNED', 'CHECKED_IN', 'ON_DUTY'].includes(a.status) ? tripById(a.tripId) : null;
      return t && t.arrivalAt && !closed.includes(t.status) && new Date(t.departureAt) < new Date(trip.arrivalAt) && new Date(t.arrivalAt) > new Date(trip.departureAt);
    })) return conflict('Driver has a conflicting trip at this time.');
    const date = new Date(b.assignmentDate);
    if (Number.isNaN(date.getTime())) return prismaInvalid('driverAssignment.create', 'Invalid value for argument `assignmentDate`: Provided Date object is invalid. Expected Date.');
    const row = {
      id: fresh(5), businessProfileId: BP, tripId: trip ? trip.id : null, vehicleId: b.vehicleId ?? null, employeeId: e.id, userId: e.userId,
      assignmentDate: date.toISOString(), role: b.role ?? 'DRIVER', shiftLabel: null, status: 'ASSIGNED', checkedInAt: null, startedAt: null, completedAt: null,
      routeName: null, departureTime: null, createdAt: nowIso(), updatedAt: nowIso(),
    };
    assignments.push(row);
    return created({ success: true, assignment: withEmployee(row) });
  }));

  // routes/businessOSRoutes.js GET /api/business-os/employees?status=ACTIVE — requirePermission('employees.view'); { success, employees: [BusinessEmployee + user { id, username, email }] }, no PIN hash, pay only with a payroll right (left out here).
  // Only this exact question, which the driver dialog asks, is answered here: the team page's list is growth.js's.
  routes.push({
    verb: 'GET', pattern: /^\/api\/business-os\/employees\?status=ACTIVE$/, full: true, feed: 'transit-team',
    answer: gated(['employees.view'], () => ok({
      success: true,
      employees: employees.filter((e) => e.status === 'ACTIVE').map(({ _user, payrollType, salaryAmount, hourlyRate, paymentPreference, accruedWages, withdrawnEarly, ewaEligible, pinCode, ...e }) => ({ ...e, user: { id: e.userId, ..._user } })),
    })),
  });

  // routes/businessOSRoutes.js PATCH /api/business-os/transit/drivers/:id/status — requirePermission('transit.drivers.manage'); { success, assignment } (the bare row); unknown id is 400 'Assignment not found.'; any status string is stored
  add('PATCH', /^\/api\/business-os\/transit\/drivers\/([^/]+)\/status$/, 'drivers-write', gated(['transit.drivers.manage'], (m, b) => {
    const a = assignments.find((x) => x.id === m[1]);
    if (!a) return invalid('Assignment not found.');
    a.status = b.status;
    if (b.status === 'CHECKED_IN') a.checkedInAt = nowIso();
    if (b.status === 'COMPLETED') a.completedAt = nowIso();
    a.updatedAt = nowIso();
    return ok({ success: true, assignment: a });
  }));

  // ═══ Trips (the business-os list the manifests page reads) ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/trips — requirePermission('transit.trips.view'); a BARE ARRAY of TransitTrip rows (no envelope, no vehicle), departureAt newest first, 100 at most
  add('GET', /^\/api\/business-os\/transit\/trips$/, 'ops-trips', gated(['transit.trips.view'], () => ok(
    [...trips].sort((a, b) => new Date(b.departureAt) - new Date(a.departureAt)).slice(0, 100),
  )));

  // routes/businessOSRoutes.js POST /api/business-os/transit/trips/:id/status — requirePermission(['transit.trips.manage',
  // 'transit.manifests.manage']); services/transitTripStatusService.js: { status: BOARDING|DELAYED|DEPARTED|ARRIVED, minutes, reason,
  // eventId }. A delay needs whole minutes 1..720 and a reason. Order: BOARDING from SCHEDULED/ACTIVE/DELAYED/BOARDING;
  // DEPARTED from those; DELAYED from those or DEPARTED (on the road the status stays DEPARTED); ARRIVED only from DEPARTED.
  // 409 STATUS_NOT_ALLOWED with { trip: { id, status } }; a repeated eventId is { replayed: true } and tells nobody.
  // 200 { success, replayed, passengersTold, settlement, trip: { ...row, delay, boardingAt, departedAt, arrivedAt, settleAfter } }.
  // ARRIVED is 409 ARRIVED_TOO_SOON { earliestAt } sooner than GlobalSettings.rideArrivalMinMinutes after departure. It settles at
  // once for someone who manages trips (settlement { settled, failed, money }); a conductor's arrival is settlement
  // { scheduled: true, settleAfter } and settles at trip.settleAfter (GlobalSettings.rideSettleDelayMinutes) unless settled sooner.
  // routes/businessOSRoutes.js GET /api/business-os/transit/trips/:id/report — requirePermission(['transit.trips.view',
  // 'transit.trips.manage']); services/transitTripSettlement.js tripReport: { success, report: { trip{...settledAt}, seats{capacity,
  // sold, app, counter, boarded, notBoarded, cancelled}, bookings{...}, money{currency:'GHS', sold, released, held, counterCash,
  // amountUnknown} } }. A booking with no cedi amount makes every total it belongs to null (amountUnknown counts them); counter
  // figures are null until counter sales are recorded. trip.settleAfter is when a conductor's arrival settles.
  // 404 'Trip not found.' for another business's trip.
  const settledAt = {};
  const reportOf = (t) => {
    const live = bookings.filter((b) => b.tripId === t.id && ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'].includes(b.status));
    const seatsOf = (rows) => rows.reduce((n, b) => n + b.seats.length, 0);
    const counter = live.filter((b) => b.metadata?.channel === 'COUNTER');
    const boarded = live.filter((b) => b.status === 'IN_PROGRESS' || b.status === 'COMPLETED');
    const fare = t.fareGhs == null ? null : Number(t.fareGhs);
    // A trip from before cedi fares: its bookings have no cedi amount, so its totals are unknown (null), never 0.
    const cash = (rows) => (rows.length && fare == null ? null : rows.reduce((n, b) => n + fare * b.seats.length, 0).toFixed(2));
    const paidOut = live.filter((b) => b.status === 'COMPLETED');
    const direct = live.filter((b) => !b.escrowStatus && b.metadata?.paidBy !== 'CASH');
    return {
      ...(reserving ? { direct: { currency: 'GHS', paid: cash(direct.filter((b) => b.metadata?.directPayment)), toCollect: cash(direct.filter((b) => !b.metadata?.directPayment && b.status !== 'NO_SHOW')) } } : {}),
      trip: { id: t.id, routeName: t.routeName, origin: t.origin, destination: t.destination, departureAt: t.departureAt, status: t.status, settledAt: settledAt[t.id] || null, settleAfter: t.metadata?.settleAfter || null },
      seats: { capacity: (vehicleById(t.vehicleId) || {}).capacity ?? null, sold: seatsOf(live), app: seatsOf(live) - seatsOf(counter), counter: null, boarded: seatsOf(boarded), notBoarded: seatsOf(live) - seatsOf(boarded), cancelled: seatsOf(bookings.filter((b) => b.tripId === t.id && b.status === 'CANCELLED')) },
      bookings: { sold: live.length, app: live.length - counter.length, counter: null, noShow: live.filter((b) => b.status === 'NO_SHOW').length },
      money: { currency: 'GHS', sold: cash(live), released: cash(paidOut), held: cash(live.filter((b) => b.status !== 'COMPLETED')), counterCash: null, amountUnknown: fare == null ? live.length : 0 },
    };
  };
  add('GET', /^\/api\/business-os\/transit\/trips\/([^/]+)\/report$/, 'trips-report', gated(['transit.trips.view', 'transit.trips.manage'], (m) => {
    const t = tripById(m[1]);
    return t ? ok({ success: true, report: reportOf(t) }) : notFound('Trip not found.');
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/trips/:id/settle — requirePermission('transit.trips.manage'); 409
  // NOT_ARRIVED before arrival; { success, tripId, settled: [{ bookingId, bookingRef, outcome: RELEASED|HELD|NOT_RELEASED|COMPLETED|FAILED }], report }.
  // Boarded (IN_PROGRESS) bookings complete; safe to repeat.
  add('POST', /^\/api\/business-os\/transit\/trips\/([^/]+)\/settle$/, 'trips-settle', gated(['transit.trips.manage'], (m) => {
    const t = tripById(m[1]);
    if (!t) return notFound('Trip not found.');
    if (!['ARRIVED', 'COMPLETED'].includes(t.status)) return conflict('A trip is settled when it has arrived.', { code: 'NOT_ARRIVED' });
    const settled = bookings.filter((b) => b.tripId === t.id && b.status === 'IN_PROGRESS').map((b) => {
      b.status = 'COMPLETED';
      return { bookingId: b.id, bookingRef: b.bookingRef, outcome: 'RELEASED' };
    });
    settledAt[t.id] = nowIso();
    return ok({ success: true, tripId: t.id, settled, report: reportOf(t) });
  }));

  // routes/businessOSRoutes.js GET /api/business-os/transit/manifests/:tripId/export — requirePermission('transit.manifests.view');
  // text/csv, a row per seat: Seat, Passenger, Booked by, AZM-ID, Booking, Status, Paid, Boarded at.
  add('GET', /^\/api\/business-os\/transit\/manifests\/([^/]+)\/export$/, 'manifest-export', gated(['transit.manifests.view'], (m) => {
    const t = tripById(m[1]);
    if (!t) return notFound('Trip not found.');
    const rows = [['Seat', 'Passenger', 'Booked by', 'AZM-ID', 'Booking', 'Status', 'Paid', 'Boarded at']];
    for (const b of bookings.filter((x) => x.tripId === t.id)) for (const s of b.seats) rows.push([s.seatId, s.passengerName || '', '', '', b.bookingRef, b.status, '', '']);
    return { status: 200, text: `${rows.map((r) => r.join(',')).join('\r\n')}\r\n`, contentType: 'text/csv; charset=utf-8' };
  }));

  const tapsSeen = new Set();
  add('POST', /^\/api\/business-os\/transit\/trips\/([^/]+)\/status$/, 'trips-status', gated(['transit.trips.manage', 'transit.manifests.manage'], (m, b) => {
    const event = String(b.status || '').toUpperCase();
    const before = ['SCHEDULED', 'ACTIVE', 'DELAYED', 'BOARDING'];
    const from = { BOARDING: before, DEPARTED: before, DELAYED: [...before, 'DEPARTED'], ARRIVED: ['DEPARTED'] }[event];
    if (!from) return invalid('status must be one of BOARDING, DELAYED, DEPARTED, ARRIVED.', { code: 'STATUS_INVALID' });
    const reason = b.reason == null ? '' : String(b.reason).trim().slice(0, 200);
    if (event === 'DELAYED') {
      const mins = Number(b.minutes);
      if (!Number.isInteger(mins) || mins < 1 || mins > 720) return invalid('minutes must be a whole number from 1 to 720.', { code: 'DELAY_MINUTES_INVALID' });
      if (!reason) return invalid('Say why the coach is late: every passenger is told.', { code: 'DELAY_REASON_REQUIRED' });
    }
    const t = tripById(m[1]);
    if (!t) return notFound('Trip not found.');
    const view = () => ({ ...t, delay: t.metadata?.delay || null, boardingAt: t.metadata?.boardingAt || null, departedAt: t.metadata?.departedAt || null, arrivedAt: t.metadata?.arrivedAt || null, settleAfter: t.metadata?.settleAfter || null });
    if (b.eventId && tapsSeen.has(b.eventId)) return ok({ success: true, replayed: true, passengersTold: 0, trip: view() });
    if (!from.includes(t.status)) return conflict(`This trip is ${t.status.toLowerCase()}; it cannot be marked ${event.toLowerCase()} now.`, { code: 'STATUS_NOT_ALLOWED', trip: { id: t.id, status: t.status } });
    if (b.eventId) tapsSeen.add(b.eventId);
    const meta = { ...(t.metadata || {}) };
    if (event === 'DELAYED') {
      meta.delay = { reason, minutes: Number(b.minutes), onRoad: t.status === 'DEPARTED', at: nowIso() };
      if (t.status !== 'DEPARTED' && t.status !== 'BOARDING') t.status = 'DELAYED';
    } else {
      t.status = event;
      meta[{ BOARDING: 'boardingAt', DEPARTED: 'departedAt', ARRIVED: 'arrivedAt' }[event]] = nowIso();
      if (event === 'ARRIVED') meta.settleAfter = new Date(Date.now() + 60 * 60000).toISOString();
    }
    t.metadata = meta;
    t.updatedAt = nowIso();
    const live = ['PENDING', 'CONFIRMED', 'IN_PROGRESS'];
    const passengersTold = bookings.filter((x) => x.tripId === t.id && live.includes(x.status)).length;
    let settlement = null;
    if (event === 'ARRIVED' && (isOwner || holds('transit.trips.manage'))) {
      const settled = bookings.filter((x) => x.tripId === t.id && x.status === 'IN_PROGRESS');
      settled.forEach((x) => { x.status = 'COMPLETED'; });
      settledAt[t.id] = nowIso();
      settlement = { settled: settled.length, failed: 0, money: reportOf(t).money };
    } else if (event === 'ARRIVED') {
      settlement = { scheduled: true, settleAfter: meta.settleAfter };
    }
    return ok({ success: true, replayed: false, passengersTold, settlement, trip: view() });
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/trips/:id/cancel — requirePermission('transit.trips.manage'); cancels AT ONCE and refunds (services/transitTripCancellationService.js): { success, message, cancelled, tripId, tripStatus, summary{...}, bookings:[{ bookingId, customerId, amountUsdc, outcome, escrowStatus }] }; 404 'Trip not found'
  add('POST', /^\/api\/business-os\/transit\/trips\/([^/]+)\/cancel$/, 'trips-write', gated(['transit.trips.manage'], (m) => {
    const result = cancelTripWithRefunds(m[1]);
    if (result.notFound) return notFound('Trip not found');
    return ok({
      success: true,
      message: `Trip ${result.cancelled ? 'cancelled' : 'already cancelled'}. ${result.summary.refunded} booking(s) refunded, ${result.summary.cancelledWithoutEscrow} cancelled without escrow.`,
      ...result,
    });
  }));

  // ═══ Route templates ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/routes — requirePermission('transit.trips.view'); { success, templates: [... with vehicle] }; the columns are typicalDurationMins and defaultDepartureTimes (a JSON array)
  add('GET', /^\/api\/business-os\/transit\/routes$/, 'templates', gated(['transit.trips.view'], () => ok({
    success: true, templates: [...templates].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map((t) => ({ ...t, vehicle: t.vehicleId ? vehicleById(t.vehicleId) : null })),
  })));

  // routes/businessOSRoutes.js POST /api/business-os/transit/routes — requirePermission('transit.trips.manage'); 201 { success, template }. Reads name, origin, destination, typicalFareUsdc, typicalDurationMins, vehicleId, defaultDepartureTimes, notes (NOT durationMins / departureTimes)
  add('POST', /^\/api\/business-os\/transit\/routes$/, 'templates-write', gated(['transit.trips.manage'], (m, b) => {
    for (const k of ['name', 'origin', 'destination']) {
      if (b[k] === undefined) return prismaInvalid('transitRouteTemplate.create', `Argument \`${k}\` is missing.`);
    }
    if (b.vehicleId && !vehicleById(b.vehicleId)) return invalid('Foreign key constraint violated on the constraint: `TransitRouteTemplate_vehicleId_fkey`');
    const tpl = {
      id: fresh(8), businessProfileId: BP, name: b.name, origin: b.origin, destination: b.destination, typicalFareUsdc: usdc(b.typicalFareUsdc || 0), typicalFareGhs: b.typicalFareGhs == null || b.typicalFareGhs === '' ? null : Number(b.typicalFareGhs).toFixed(2),
      typicalDurationMins: b.typicalDurationMins || null, vehicleId: b.vehicleId || null, defaultDepartureTimes: b.defaultDepartureTimes || null,
      notes: b.notes || null, isActive: true, createdAt: nowIso(), updatedAt: nowIso(),
    };
    templates.unshift(tpl);
    return created({ success: true, template: { ...tpl, vehicle: tpl.vehicleId ? vehicleById(tpl.vehicleId) : null } });
  }));

  // routes/businessOSRoutes.js DELETE /api/business-os/transit/routes/:id — requirePermission('transit.trips.manage'); { success: true }; 404 'Route template not found'
  add('DELETE', /^\/api\/business-os\/transit\/routes\/([^/]+)$/, 'templates-write', gated(['transit.trips.manage'], (m) => {
    const i = templates.findIndex((t) => t.id === m[1]);
    if (i < 0) return notFound('Route template not found');
    templates.splice(i, 1);
    return ok({ success: true });
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/routes/generate-trips — requirePermission('transit.trips.manage'); 201 { success, count, trips }; one trip per departure time per day (a template with no times gets 07:00); a template with no vehicle cannot make trips (vehicleId is required on TransitTrip)
  add('POST', /^\/api\/business-os\/transit\/routes\/generate-trips$/, 'trips-write', gated(['transit.trips.manage'], (m, b) => {
    if (!b.templateId || !b.startDate) return invalid('templateId and startDate are required');
    const tpl = templates.find((t) => t.id === b.templateId);
    if (!tpl) return notFound('Route template not found');
    if (!tpl.vehicleId) return prismaInvalid('transitTrip.create', 'Argument `vehicle` is missing.');
    const start = new Date(b.startDate);
    if (Number.isNaN(start.getTime())) return prismaInvalid('transitTrip.create', 'Invalid value for argument `departureAt`: Provided Date object is invalid. Expected Date.');
    const days = b.daysAhead || 30;
    const times = tpl.defaultDepartureTimes || ['07:00'];
    const made = [];
    for (let d = 0; d < days; d++) {
      for (const timeStr of times) {
        const [hh, mm] = timeStr.split(':').map(Number);
        const dep = new Date(start);
        dep.setUTCDate(dep.getUTCDate() + d);
        dep.setUTCHours(hh, mm || 0, 0, 0);
        const trip = {
          id: fresh(2), businessProfileId: BP, vehicleId: tpl.vehicleId, routeName: tpl.name, origin: tpl.origin, destination: tpl.destination,
          departureAt: dep.toISOString(), arrivalAt: tpl.typicalDurationMins ? new Date(dep.getTime() + tpl.typicalDurationMins * 60_000).toISOString() : null,
          fareUsdc: tpl.typicalFareUsdc, fareGhs: tpl.typicalFareGhs, availableSeats: (vehicleById(tpl.vehicleId) || {}).capacity || 0, status: 'SCHEDULED', metadata: null,
          createdAt: nowIso(), updatedAt: nowIso(),
        };
        trips.push(trip);
        made.push(trip);
      }
    }
    return created({ success: true, count: made.length, trips: made });
  }));

  // ═══ Trips: create, edit, delete (controllers/marketplaceController.js, owner or staff holding the right) ═══
  // controllers/marketplaceController.js createTransitTrip POST /api/marketplace/business/trips — owner or staff with transit.trips.manage, else 404 'Business profile not found.'; 400 'Missing required fields.'; 403 vehicle not this business's; 201 { success, trip }. status is ignored (a new trip is SCHEDULED)
  add('POST', /^\/api\/marketplace\/business\/trips$/, 'trips-write', (m, b) => {
    if (!actorOk('transit.trips.manage')) return noProfile();
    if (!b.vehicleId || !b.routeName || !b.origin || !b.destination || !b.departureAt || (b.fareGhs == null && !b.fareUsdc)) return invalid('Missing required fields.');
    if (b.fareGhs != null && !(/^\d+(\.\d{1,2})?$/.test(String(b.fareGhs).trim()) && Number(b.fareGhs) > 0)) return invalid('The fare must be an amount in cedis with at most 2 decimals, e.g. 120 or 120.50.', { code: 'FARE_INVALID' });
    if (b.tierFaresGhs != null && !tierFaresOk(b.tierFaresGhs)) return invalid('A tier fare must be an amount in cedis with at most 2 decimals.', { code: 'FARE_INVALID' });
    const v = vehicleById(b.vehicleId);
    if (!v) return refused('Vehicle not found for this business.');
    const trip = {
      id: fresh(2), businessProfileId: BP, vehicleId: v.id, routeName: b.routeName, origin: b.origin, destination: b.destination,
      departureAt: iso(b.departureAt), arrivalAt: b.arrivalAt ? iso(b.arrivalAt) : null, fareUsdc: usdc(parseFloat(b.fareUsdc) || 0), fareGhs: b.fareGhs != null ? Number(b.fareGhs).toFixed(2) : null,
      availableSeats: seatsFor(v.id), status: 'SCHEDULED', metadata: b.tierFaresGhs ? { tierFaresGhs: tierFaresText(b.tierFaresGhs) } : null, createdAt: nowIso(), updatedAt: nowIso(),
    };
    trips.push(trip);
    return created({ success: true, trip });
  });

  // controllers/marketplaceController.js updateTransitTrip PATCH /api/marketplace/business/trips/:id — owner or staff with transit.trips.manage, else 404 'Business profile not found.'; 404 'Trip not found.'; { success, trip }; status CANCELLED refunds like the cancel route and answers { success, trip, summary }; a changed departure may not be in the past (400 DEPARTURE_IN_PAST) nor earlier once passengers are aboard (409 TRIP_UNDERWAY)
  add('PATCH', /^\/api\/marketplace\/business\/trips\/([^/]+)$/, 'trips-write', (m, b) => {
    if (!actorOk('transit.trips.manage')) return noProfile();
    const trip = tripById(m[1]);
    if (!trip) return notFound('Trip not found.');
    const status = b.status !== undefined ? String(b.status).trim().toUpperCase() : undefined;
    const cancelling = status === 'CANCELLED';
    const data = {};
    if (b.routeName !== undefined) data.routeName = b.routeName;
    if (b.origin !== undefined) data.origin = b.origin;
    if (b.destination !== undefined) data.destination = b.destination;
    if (b.departureAt !== undefined) data.departureAt = new Date(b.departureAt);
    if (b.arrivalAt !== undefined) data.arrivalAt = b.arrivalAt ? new Date(b.arrivalAt) : null;
    if (b.fareUsdc !== undefined) data.fareUsdc = parseFloat(b.fareUsdc);
    if (b.fareGhs !== undefined) {
      if (!(/^\d+(\.\d{1,2})?$/.test(String(b.fareGhs).trim()) && Number(b.fareGhs) > 0)) return invalid('The fare must be an amount in cedis with at most 2 decimals, e.g. 120 or 120.50.', { code: 'FARE_INVALID' });
      data.fareGhs = Number(b.fareGhs).toFixed(2);
    }
    if (b.tierFaresGhs !== undefined) {
      if (!tierFaresOk(b.tierFaresGhs)) return invalid('A tier fare must be an amount in cedis with at most 2 decimals.', { code: 'FARE_INVALID' });
      data.metadata = { ...(trip.metadata || {}), tierFaresGhs: tierFaresText(b.tierFaresGhs) };
    }
    if (status !== undefined && !cancelling) data.status = status;
    if (data.departureAt && data.departureAt.getTime() !== new Date(trip.departureAt).getTime()) {
      if (Number.isNaN(data.departureAt.getTime())) return invalid('departureAt is not a valid date.', { code: 'DEPARTURE_INVALID' });
      if (data.departureAt.getTime() < Date.now() - 5 * 60 * 1000) return invalid('A departure cannot be moved into the past.', { code: 'DEPARTURE_IN_PAST' });
      if (data.departureAt.getTime() < new Date(trip.departureAt).getTime()
        && bookings.some((x) => x.tripId === trip.id && ['IN_PROGRESS', 'COMPLETED'].includes(x.status))) {
        return conflict('Passengers are already on board. The departure can only move later.', { code: 'TRIP_UNDERWAY' });
      }
    }
    if (data.departureAt) data.departureAt = data.departureAt.toISOString();
    if (data.arrivalAt) data.arrivalAt = data.arrivalAt.toISOString();
    if (data.fareUsdc !== undefined) data.fareUsdc = usdc(data.fareUsdc);
    Object.assign(trip, data, { updatedAt: nowIso() });
    if (cancelling) {
      const result = cancelTripWithRefunds(trip.id);
      return ok({ success: true, trip, summary: result.summary });
    }
    return ok({ success: true, trip });
  });

  // controllers/marketplaceController.js deleteTransitTrip DELETE /api/marketplace/business/trips/:id — owner or staff with transit.trips.manage, else 404 'Business profile not found.'; 404 'Trip not found.'; 400 when any seat was ever booked; { success: true }
  add('DELETE', /^\/api\/marketplace\/business\/trips\/([^/]+)$/, 'trips-write', (m) => {
    if (!actorOk('transit.trips.manage')) return noProfile();
    const i = trips.findIndex((t) => t.id === m[1]);
    if (i < 0) return notFound('Trip not found.');
    if (bookings.some((b) => b.tripId === m[1] && b.seats.length > 0)) return invalid('This trip has existing bookings — cancel it instead of deleting.');
    trips.splice(i, 1);
    for (let k = cargo.length - 1; k >= 0; k--) if (cargo[k].transitTripId === m[1]) cargo.splice(k, 1);
    for (const a of assignments) if (a.tripId === m[1]) a.tripId = null;
    return ok({ success: true });
  });

  // ═══ Seat map of a trip ═══
  // controllers/marketplaceSeatMapController.js getSeatMap GET /api/marketplace-seat-map/:tripId — any signed-in user; passenger names only for the owner or staff holding transit.manifests.view / transit.trips.view / transit.fleet.manage; { success, seatMap (the VEHICLE's, or null), bookedSeats, rows, cols, vehicleCapacity, fareUsdc, tierFares, seatTiers, tripId, routeName }
  add('GET', /^\/api\/marketplace-seat-map\/([^/]+)$/, 'seatmap', (m) => {
    const trip = tripById(m[1]);
    if (!trip) return notFound('Trip not found.');
    const v = vehicleById(trip.vehicleId);
    const map = seatMaps.get(trip.vehicleId) || null;
    const showNames = !isAdmin && holds('transit.manifests.view', 'transit.trips.view', 'transit.fleet.manage');
    const booked = bookings.filter((b) => b.tripId === trip.id && !['CANCELLED', 'NO_SHOW'].includes(b.status)).flatMap((b) => b.seats);
    return ok({
      success: true, vehicleId: trip.vehicleId, seatMap: map, bookedSeats: showNames ? booked.map((s) => ({ seatId: s.seatId, passengerName: s.passengerName })) : booked.map((s) => ({ seatId: s.seatId })),
      rows: map ? map.rows : 0, cols: map ? map.cols : 0, vehicleCapacity: v ? v.capacity : 0, fareUsdc: trip.fareUsdc,
      tierFares: (trip.metadata && trip.metadata.tierFares) || {},
      fareGhs: trip.fareGhs ?? null, tierFaresGhs: (trip.metadata && trip.metadata.tierFaresGhs) || {}, seatTiers: SEAT_TIERS, tripId: trip.id, routeName: trip.routeName,
    });
  });

  // controllers/marketplaceSeatMapController.js saveSeatMap PUT /api/marketplace-seat-map/:tripId — the owner or staff with transit.fleet.manage, else 403 SEAT_MAP_FORBIDDEN; saves the VEHICLE's layout and the trip's tierFares; { success, seatMap, tierFares }; 400 SEAT_MAP_INVALID / 409 SEAT_MAP_BOOKED_SEATS carry { code, message, seats }
  add('PUT', /^\/api\/marketplace-seat-map\/([^/]+)$/, 'seatmap-write', (m, b) => {
    const trip = tripById(m[1]);
    if (!trip) return notFound('Trip not found.');
    if (!(isOwner || (!isAdmin && holds('transit.fleet.manage')))) {
      return { status: 403, body: { success: false, code: 'SEAT_MAP_FORBIDDEN', message: 'Only this business can change its seat map.' } };
    }
    try {
      const out = saveVehicleSeatMap({ vehicleId: trip.vehicleId, layout: b.layout, rows: b.rows, cols: b.cols, tierFares: b.tierFares, tripId: trip.id,
        expectedUpdatedAt: b.expectedUpdatedAt, expectedVehicleId: b.expectedVehicleId });
      return ok({ success: true, seatMap: out.seatMap, tierFares: out.tierFares || {} });
    } catch (e) {
      if (e instanceof SeatMapError) return { status: e.httpStatus, body: { success: false, code: e.code, message: e.message, ...(e.detail || {}) } };
      throw e;
    }
  });

  // ═══ Reservations paid to the operator (services/transitReservationService.js) ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/reservations — any of transit.counter.sell, transit.trips.manage,
  // transit.manifests.view; POST .../:id/confirm — transit.counter.sell or transit.trips.manage; refusals { success:false, code, message }.
  // controllers/transitController.js PATCH /api/transit/bookings/:id/status — the business's owner (or the passenger) only.
  if (reserving) {
    const refuse = (status, code, message) => ({ status, body: { success: false, code, message } });
    add('GET', /^\/api\/business-os\/transit\/reservations$/, 'reservations', gated(['transit.counter.sell', 'transit.trips.manage', 'transit.manifests.view'], (m, b, url) => {
      const only = search(url).get('tripId');
      const rows = bookings.filter((x) => x.status === 'PENDING' && !x.escrowStatus && x.expiresAt && (!only || x.tripId === only))
        .sort((x, y) => new Date(x.expiresAt) - new Date(y.expiresAt));
      return ok({ success: true, currency: 'GHS', reservations: rows.map((x) => {
        const t = tripById(x.tripId);
        const p = paxById(x.customerId);
        return {
          id: x.id, bookingRef: x.bookingRef, status: x.status, payment: 'UNPAID',
          trip: { id: t.id, origin: t.origin, destination: t.destination, departureAt: t.departureAt, status: t.status },
          seats: x.seats, passenger: p ? { azamanId: p.azamanId, name: p.displayName || p.username } : null, customerNote: x.customerNote,
          amountGhs: x.amountGhs, heldUntil: x.expiresAt, overdue: new Date(x.expiresAt) <= new Date(), createdAt: x.createdAt,
        };
      }) });
    }));
    add('POST', /^\/api\/business-os\/transit\/reservations\/([^/]+)\/confirm$/, 'reservations-confirm', gated(['transit.counter.sell', 'transit.trips.manage'], (m, b) => {
      if (typeof b.paid !== 'boolean') return refuse(400, 'PAID_REQUIRED', 'Say whether the passenger has paid you (paid: true or false).');
      if (!b.paid && b.method != null) return refuse(400, 'METHOD_WITHOUT_PAYMENT', 'A payment method is recorded only with a payment.');
      if (b.paid && !['CASH', 'MOMO', 'BANK', 'CARD', 'OTHER'].includes(b.method)) return refuse(400, 'METHOD_REQUIRED', 'Say how you were paid: CASH, MOMO, BANK, CARD, OTHER.');
      const x = bookingById(m[1]);
      if (!x) return refuse(404, 'NOT_FOUND', 'Reservation not found.');
      if (x.escrowStatus) return refuse(409, 'PAID_IN_APP', 'This booking is paid in Azaman, not directly.');
      if (x.status === 'CANCELLED') return refuse(409, 'RESERVATION_RELEASED', 'These seats were already released. Sell them again from the counter.');
      if (!['PENDING', 'CONFIRMED'].includes(x.status)) return refuse(409, 'NOT_CONFIRMABLE', `This booking is ${x.status.toLowerCase().replace('_', ' ')}.`);
      const already = Boolean(x.metadata?.directPayment);
      const confirmed = x.status === 'PENDING';
      x.status = 'CONFIRMED';
      if (b.paid && !already) x.metadata = { ...x.metadata, directPayment: { method: b.method, by: OWNER_ID, at: nowIso(), amountGhs: x.amountGhs } };
      return ok({ success: true, booking: { id: x.id, bookingRef: x.bookingRef, status: x.status, tripId: x.tripId }, payment: b.paid || already ? 'PAID_DIRECT' : 'UNPAID', confirmed, paymentRecorded: b.paid && !already });
    }));
    add('PATCH', /^\/api\/transit\/bookings\/([^/]+)\/status$/, 'booking-status', (m, b) => {
      const x = bookingById(m[1]);
      if (!x) return notFound('Booking not found.');
      if (!isOwner) return refused('Not authorized.');
      if (b.status !== 'CANCELLED' || !['PENDING', 'CONFIRMED'].includes(x.status)) return conflict(`Cannot transition from ${x.status} to ${b.status}.`);
      x.status = 'CANCELLED';
      return ok({ success: true, booking: bookingRow(x), refund: null, alreadyCancelled: false });
    });
  }

  // ═══ Manifests ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/manifests/:tripId — requirePermission('transit.manifests.view'); { success, manifest: { trip, policy, boardingWindow, counts, passengers, seats } } (transitBoardingService.buildTripManifest, found through the owner's id so staff are served); 404 'Trip not found.'
  add('GET', /^\/api\/business-os\/transit\/manifests\/([^/]+)$/, 'manifest', gated(['transit.manifests.view'], (m) => {
    const trip = tripById(m[1]);
    if (!trip) return notFound('Trip not found.');
    return ok({ success: true, manifest: buildManifest(trip) });
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/manifests/board — requirePermission('transit.manifests.manage'); { success, booking, method, paid, payoutHoldHours, payoutHeldUntil, businessName, trip }; 400/404/409 { success:false, message } (TransitOpsService.boardPassenger -> transitBoardingService.boardByIdCheck)
  add('POST', /^\/api\/business-os\/transit\/manifests\/board$/, 'boarding', gated(['transit.manifests.manage'], (m, b) => {
    if (!b.bookingId) return invalid('bookingId is required.');
    const booking = bookingById(b.bookingId);
    if (!booking) return notFound('Booking not found.');
    const given = normalizeAzamanId(b.azamanId);
    if (!given) return invalid("Enter the passenger's AZM-ID.");
    if (!policy.allowIdCheck) return conflict('Your business boards by QR code only. You can change this in boarding settings.');
    if (booking.customerId == null) return conflict('This ticket was sold at the counter. Board it by scanning the ticket code.');
    const customer = paxById(booking.customerId);
    if (!customer || normalizeAzamanId(customer.azamanId || '') !== given) return conflict('That AZM-ID is not the passenger on this booking.');
    if (booking.status === 'IN_PROGRESS') return conflict('This passenger is already boarded.');
    if (booking.status !== 'CONFIRMED') return conflict(`Booking is ${booking.status}, cannot board.`);
    const trip = tripById(booking.tripId);
    if (trip && ['CANCELLED', 'COMPLETED'].includes(String(trip.status || '').toUpperCase())) return conflict(`This trip is ${String(trip.status).toLowerCase()}.`);
    const dep = new Date(trip.departureAt).getTime();
    const nowMs = Date.now();
    if (nowMs < dep - WINDOW_MS) return conflict('Boarding opens an hour before departure.');
    if (nowMs > dep + WINDOW_MS) return conflict('The boarding window for this trip has closed.');
    const at = new Date(nowMs).toISOString();
    const holdUntil = new Date(Math.max(nowMs, dep) + 24 * 3600 * 1000).toISOString();
    booking.status = 'IN_PROGRESS';
    booking.checkedInAt = at;
    booking.pickupTime = at;
    booking.updatedAt = at;
    booking.metadata = { ...(booking.metadata || {}), boarding: { method: 'ID_CHECK', at, by: OWNER_ID, azamanId: given, holdUntil } };
    const paid = CLAIMABLE.includes(booking.escrowStatus);
    return ok({
      success: true, booking: bookingRow(booking), method: 'ID_CHECK', paid, payoutHoldHours: paid ? 24 : 0, payoutHeldUntil: paid ? holdUntil : null,
      businessName: who.bizProfile.businessName || null, trip: { departureAt: trip.departureAt },
    });
  }));

  // routes/businessOSRoutes.js POST /api/business-os/transit/manifests/board-ticket — requirePermission('transit.manifests.manage'); { ticket } or { bookingRef, code }; { success, method, booking: { id, bookingRef, status, tripId, checkedInAt }, seats, buyerName, paidBy }; refusals { success:false, code, message } (transitCounterSaleService.boardCounterTicket). An unknown reference and a wrong code read the same. scannedAt (a phone's offline scan) is not followed, and the desk-trip's own tickets are not boarded here
  add('POST', /^\/api\/business-os\/transit\/manifests\/board-ticket$/, 'boarding', gated(['transit.manifests.manage'], (m, b) => {
    const text = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : '');
    const qr = b.ticket ? /^AZT1\.(TRN-[0-9A-F]{8})\.([A-Z0-9]{6})$/.exec(text(b.ticket)) : [null, text(b.bookingRef), text(b.code)];
    if (!qr || !qr[1] || !qr[2]) return invalid('That is not a counter ticket.', { code: 'BAD_TICKET' });
    const booking = bookings.find((x) => x.bookingRef === qr[1] && x.metadata?.channel === 'COUNTER');
    if (!booking || booking.metadata.ticket?.code !== qr[2]) return { status: 404, body: { success: false, code: 'TICKET_NOT_FOUND', message: 'No ticket matches that code.' } };
    if (booking.status === 'IN_PROGRESS') return conflict('This passenger is already boarded.', { code: 'ALREADY_BOARDED' });
    if (booking.status !== 'CONFIRMED') return conflict(`This ticket is ${booking.status.toLowerCase()}.`, { code: 'NOT_BOARDABLE' });
    const trip = tripById(booking.tripId);
    if (['CANCELLED', 'COMPLETED', 'ARRIVED'].includes(trip.status)) return conflict(`This trip is ${trip.status.toLowerCase()}.`, { code: 'TRIP_UNAVAILABLE' });
    const dep = new Date(trip.departureAt).getTime();
    if (Date.now() < dep - WINDOW_MS) return conflict('Boarding opens an hour before departure.', { code: 'BOARDING_NOT_OPEN' });
    if (Date.now() > dep + WINDOW_MS) return conflict('The boarding window for this trip has closed.', { code: 'BOARDING_CLOSED' });
    const at = nowIso();
    Object.assign(booking, { status: 'IN_PROGRESS', checkedInAt: at, pickupTime: at, updatedAt: at, metadata: { ...booking.metadata, boarding: { method: 'COUNTER_TICKET', at, by: OWNER_ID } } });
    return ok({
      success: true, method: 'COUNTER_TICKET', booking: { id: booking.id, bookingRef: booking.bookingRef, status: 'IN_PROGRESS', tripId: booking.tripId, checkedInAt: at },
      seats: booking.seats, buyerName: booking.metadata.buyer?.name || null, paidBy: booking.metadata.paidBy || null,
    });
  }));

  // ═══ Cargo ═══
  // routes/businessOSRoutes.js GET /api/business-os/transit/cargo — requirePermission('transit.cargo.view'); { success, parcels: [... with transitTrip{origin,destination,departureAt,routeName}] }, newest first; honours tripId and status. The key is `parcels`
  add('GET', /^\/api\/business-os\/transit\/cargo$/, 'cargo', gated(['transit.cargo.view'], (m, b, url) => {
    const s = search(url);
    const parcels = cargo
      .filter((c) => (!s.get('tripId') || c.transitTripId === s.get('tripId')) && (!s.get('status') || c.status === s.get('status')))
      .sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt)).map(parcelRow);
    return ok({ success: true, parcels });
  }));

  // The desk reconciles an uncertain result through the parcel record.
  add('GET', /^\/api\/business-os\/transit\/cargo\/([^/]+)$/, 'cargo', gated(['transit.cargo.view'], (m) => {
    const parcel = parcelById(m[1]);
    if (!parcel) return notFound('Parcel not found');
    return ok({ success: true, parcel: parcelRow(parcel), history: [] });
  }));

  // routes/businessOSRideRoutes.js POST /api/business-os/transit/cargo — requirePermission('transit.cargo.manage'); { success, parcel, handoverCode }: the code is answered here and nowhere else
  add('POST', /^\/api\/business-os\/transit\/cargo$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    const trip = b.transitTripId ? tripById(b.transitTripId) || tripNo[b.transitTripId] : null; // the home trip list names them t1, t2
    if (b.priceGhs === undefined && b.priceUsdc === undefined) return invalid('The parcel price is required, in cedis.', { code: 'CEDI_AMOUNT_INVALID' });
    if (!trip) return notFound('Trip not found');
    if (['DEPARTED', 'ARRIVED', 'COMPLETED', 'CANCELLED'].includes(trip.status)) return conflict('This trip has left or was cancelled. Choose another one.', { code: 'TRIP_CLOSED' });
    const weight = Number(b.weightKg);
    if (!Number.isFinite(weight) || weight <= 0) return invalid('Type the weight in kilos.', { code: 'WEIGHT_INVALID' });
    for (const [k, what] of [['receiverPhone', "the receiver's phone"], ['senderName', "the sender's name"], ['receiverName', "the receiver's name"], ['description', 'what it is']]) {
      if (!String(b[k] ?? '').trim()) return invalid(`Type ${what}.`, { code: 'PARCEL_FIELD_REQUIRED' });
    }
    const parcel = {
      id: fresh(7), transitTripId: trip.id, businessProfileId: BP, senderName: b.senderName, senderPhone: b.senderPhone ?? null, receiverName: b.receiverName,
      receiverPhone: b.receiverPhone, receiverAddress: b.receiverAddress ?? null, description: b.description, weightKg: weight, priceUsdc: null, priceGhs: b.priceGhs ?? null,
      fragile: b.fragile === true || b.fragile === 'true', notes: b.notes ?? null, status: 'PENDING', loadedAt: null, deliveredAt: null,
      proofOfDeliveryUrl: null, waybillNumber: 'W-7K3M9P', code: '482913', tries: 0, createdAt: nowIso(), updatedAt: nowIso(),
    };
    cargo.push(parcel);
    // The home list and request fixtures can use a public trip alias. Echo
    // the exact ID they selected, as the real intake endpoint does.
    return ok({ success: true, parcel: { ...parcelRow(parcel), transitTripId: b.transitTripId }, handoverCode: parcel.code });
  }));

  // One step, as setStatus does: the same step again changes nothing, a step out of order is a 409, sent back and lost need a reason.
  const parcelStep = (c, status, extra = {}) => {
    if (c.status === status) return ok({ success: true, parcel: parcelRow(c), changed: false });
    if (!PARCEL_NEXT[c.status].includes(status)) return conflict('That step does not come next.', { code: 'PARCEL_STEP', parcelStatus: c.status, nextSteps: PARCEL_NEXT[c.status] });
    Object.assign(c, extra, { status, updatedAt: nowIso() });
    if (status === 'LOADED') c.loadedAt = nowIso();
    if (status === 'PENDING') c.loadedAt = null;
    if (status === 'DELIVERED') c.deliveredAt = nowIso();
    return ok({ success: true, parcel: parcelRow(c), changed: true });
  };

  // routes/businessOSRideRoutes.js PATCH /api/business-os/transit/cargo/:id/status { status, reason }
  add('PATCH', /^\/api\/business-os\/transit\/cargo\/([^/]+)\/status$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    if (!PARCEL_NEXT[b.status]) return invalid('Invalid status', { code: 'STATUS_INVALID' });
    const c = parcelById(m[1]);
    if (!c) return notFound('Parcel not found');
    if (['RETURNED', 'LOST'].includes(b.status) && String(b.reason ?? '').trim().length < 3) return invalid('Say what happened, in at most 300 letters.', { code: 'REASON_REQUIRED' });
    return parcelStep(c, b.status);
  }));

  // routes/businessOSRideRoutes.js POST .../cargo/:id/handover { code } — a wrong code is counted, the fifth blocks it
  add('POST', /^\/api\/business-os\/transit\/cargo\/([^/]+)\/handover$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    const c = parcelById(m[1]);
    if (!c) return notFound('Parcel not found');
    if (c.status === 'DELIVERED' || !PARCEL_NEXT[c.status].includes('DELIVERED')) return parcelStep(c, 'DELIVERED');
    if (!c.code) return conflict('This parcel has no code. Make one, or hand it over without.', { code: 'NO_CODE' });
    if (c.tries >= 5) return conflict('Too many wrong codes. Make a new code for the receiver.', { code: 'CODE_BLOCKED' });
    if (String(b.code ?? '').replace(/\D/g, '') !== c.code) {
      c.tries += 1;
      return conflict('That code is not right.', { code: 'CODE_WRONG', triesLeft: 5 - c.tries });
    }
    return parcelStep(c, 'DELIVERED');
  }));

  // routes/businessOSRideRoutes.js POST .../cargo/:id/code — a new code, answered once; a parcel from before gets its number too
  add('POST', /^\/api\/business-os\/transit\/cargo\/([^/]+)\/code$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    const c = parcelById(m[1]);
    if (!c) return notFound('Parcel not found');
    if (PARCEL_NEXT[c.status].length === 0) return conflict('That step does not come next.', { code: 'PARCEL_STEP' });
    if (b.expectedTripId !== c.transitTripId || b.expectedUpdatedAt !== c.updatedAt) {
      return conflict('The parcel changed.', { code: 'PARCEL_CHANGED' });
    }
    Object.assign(c, { code: '730264', tries: 0, waybillNumber: c.waybillNumber || 'W-4H8TQX', updatedAt: nowIso() });
    return ok({ success: true, changed: true, parcel: parcelRow(c), handoverCode: c.code });
  }));

  // routes/businessOSRideRoutes.js POST .../cargo/move { parcelIds, tripId }
  add('POST', /^\/api\/business-os\/transit\/cargo\/move$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    const trip = tripById(b.tripId);
    if (!trip) return notFound('Trip not found');
    const rows = (b.parcelIds || []).map(parcelById).filter(Boolean);
    if (b.expectedDepartureAt !== trip.departureAt || b.origin !== trip.origin || b.destination !== trip.destination) {
      return conflict('The departure changed.', { code: 'TRIP_CHANGED' });
    }
    if (rows.some(c => !b.expectedParcels?.some(p => p.id === c.id && p.expectedTripId === c.transitTripId && p.expectedUpdatedAt === c.updatedAt))) {
      return conflict('The parcel changed.', { code: 'PARCEL_CHANGED' });
    }
    rows.forEach((c) => Object.assign(c, { transitTripId: trip.id, status: 'PENDING', loadedAt: null, updatedAt: nowIso() }));
    return ok({ success: true, moved: rows.length, trip, parcels: rows.map(parcelRow) });
  }));

  // routes/businessOSRideRoutes.js PATCH .../cargo/:id { priceGhs }
  add('PATCH', /^\/api\/business-os\/transit\/cargo\/([^/]+)$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    const c = parcelById(m[1]);
    if (!c) return notFound('Parcel not found');
    if (b.expectedTripId !== c.transitTripId || b.expectedUpdatedAt !== c.updatedAt) {
      return conflict('The parcel changed.', { code: 'PARCEL_CHANGED' });
    }
    c.priceGhs = b.priceGhs;
    c.updatedAt = new Date(Math.max(Date.now(), Date.parse(c.updatedAt) + 1)).toISOString();
    return ok({ success: true, parcel: parcelRow(c) });
  }));

  // routes/businessOSRideRoutes.js PATCH .../cargo/:id/proof — an IN_TRANSIT parcel becomes DELIVERED; { success, parcel, cargo }
  add('PATCH', /^\/api\/business-os\/transit\/cargo\/([^/]+)\/proof$/, 'cargo-write', gated(['transit.cargo.manage'], (m, b) => {
    const c = parcelById(m[1]);
    if (!c) return notFound('Parcel not found');
    if (!/^https?:\/\/\S+$/i.test(String(b.proofOfDeliveryUrl))) return invalid('Add the photo of the handover.', { code: 'PROOF_INVALID' });
    const changed = c.status === 'IN_TRANSIT';
    if (changed) parcelStep(c, 'DELIVERED');
    c.proofOfDeliveryUrl = b.proofOfDeliveryUrl;
    return ok({ success: true, changed, parcel: parcelRow(c), cargo: parcelRow(c) });
  }));

  // routes/businessOSRoutes.js DELETE /api/business-os/transit/cargo/:id — requirePermission('transit.cargo.manage'); { success: true }; only a PENDING parcel: 404 'Parcel not found or already loaded'
  add('DELETE', /^\/api\/business-os\/transit\/cargo\/([^/]+)$/, 'cargo-write', gated(['transit.cargo.manage'], (m) => {
    const i = cargo.findIndex((c) => c.id === m[1] && c.status === 'PENDING');
    if (i < 0) return notFound('Parcel not found or already loaded');
    cargo.splice(i, 1);
    return ok({ success: true });
  }));

  // ═══ Emergency reassignment ═══
  // routes/businessOSRoutes.js POST /api/business-os/transit/irops/reassign — requirePermission('transit.trips.manage'); { success, message, newTripId, passengerCount, cargoCount }; 400 both ids required; 404 source trip / target vehicle (active only)
  add('POST', /^\/api\/business-os\/transit\/irops\/reassign$/, 'irops', gated(['transit.trips.manage'], (m, b) => {
    if (!b.sourceTripId || !b.targetVehicleId) return invalid('sourceTripId and targetVehicleId are required');
    if (b.departureAt !== undefined && b.departureAt !== null) {
      const at = new Date(b.departureAt);
      if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() - 5 * 60 * 1000) return invalid('departureAt must be a valid time that has not passed.', { code: 'DEPARTURE_IN_PAST' });
    }
    const source = tripById(b.sourceTripId);
    if (!source) return notFound('Source trip not found');
    const target = vehicleById(b.targetVehicleId);
    if (!target || !target.isActive) return notFound('Target vehicle not found or not active');
    const next = {
      id: fresh(2), businessProfileId: BP, vehicleId: target.id, routeName: `${source.routeName} [REPLACEMENT]`, origin: source.origin, destination: source.destination,
      departureAt: b.departureAt ? iso(b.departureAt) : source.departureAt, arrivalAt: null, fareUsdc: source.fareUsdc,
      availableSeats: target.capacity ?? source.availableSeats, status: 'ACTIVE', metadata: null, createdAt: nowIso(), updatedAt: nowIso(),
    };
    trips.push(next);
    source.status = 'CANCELLED';
    let passengerCount = 0; let cargoCount = 0;
    for (const x of bookings) if (x.tripId === source.id && x.status === 'CONFIRMED') { x.tripId = next.id; passengerCount++; }
    for (const c of cargo) if (c.transitTripId === source.id && ['PENDING', 'LOADED'].includes(c.status)) { c.transitTripId = next.id; cargoCount++; }
    return ok({ success: true, message: `Reassigned ${passengerCount} passengers and ${cargoCount} cargo items to replacement vehicle`, newTripId: next.id, passengerCount, cargoCount });
  }));

  // The marketplace list and dispatch operations must refer to the same trip IDs.
  const tripList = {
    verb: 'GET', pattern: /^\/api\/marketplace\/business\/trips$/, feed: 'trips',
    answer: (_, __, url) => {
      if (!actorOk('transit.trips.view', 'transit.trips.manage')) return noProfile();
      const status = new URL(url || '/', 'http://localhost').searchParams.get('status');
      return ok({ success: true, trips: trips.filter((t) => !status || t.status === status).map((t) => ({
        ...t, vehicle: vehicleById(t.vehicleId),
        _count: { bookings: bookings.filter((b) => b.tripId === t.id).length, seats: heldSeats(t.id) },
      })), nextCursor: null });
    },
  };
  return { routes, tripList };
}
